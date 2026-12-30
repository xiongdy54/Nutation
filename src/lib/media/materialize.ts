// v49.237 / D409 §4.2：落库统一固化 materializeMedia(markdown, ownerKey) → { markdown, failures[] }。
// 所有「用户长期内容」落库前经此把草稿期媒体固化为本地资产（bookasset://）：
//   · nuitts://c/<file>  → ttsAPI.pin → bookasset://，title 写回来源 nuispeak:
//   · nuispeak:<lang>/…  → 在线词典音频（dictAudioSource="online" 且词典词条有 audio → dict:fetchAudio）
//                          否则 ensureClip（云端 TTS）→ pin；失败保留 nuispeak: 并记 failures
//   · nuiimg://g/<hash>  → genuiImageAPI.toAsset → bookasset://；失败去图留 alt
//   · data: / blob:      → 渲染层取字节 → assetsAPI.saveImage / saveAudio
//   · http(s)            → 主进程 assets:fetchRemote（仅 HTTPS 公网、≤10MB、禁重定向）
//   · bookasset://       → 不动
// 去重：同一 URI 在同一 ownerKey 下只固化一次（成功结果按 ownerKey|uri 缓存；失败不缓存，可重试）。
// 离线：nuispeak: 保留虚拟令牌（复习时系统语音朗读），不阻塞落库（不变量 1）。
import { settingsStore } from "../settings";
import { ensureClip, pinClip } from "../tts/client";
import { detectLang } from "../tts/accents";
import {
  BOOKASSET_AUDIO_RE,
  NUIDICT_AUDIO_RE,
  NUIDICT_IMAGE_RE,
  NUIIMG_RE,
  NUITTS_AUDIO_RE,
  buildAudioMarkdown,
  buildNuispeakHref,
  isBookassetAsset,
  matchMarkdownLinks,
  parseNuispeakHref,
  splitAudioLabel
} from "./audioToken";
import { applyAudioRedirects, hasAudioRedirect } from "./audioRedirects";

export type MediaFailureKind = "audio" | "image";
export interface MediaFailure {
  kind: MediaFailureKind;
  src: string;
  label?: string;
  reason: string;
}
export interface MaterializeResult {
  markdown: string;
  failures: MediaFailure[];
}
export interface MaterializeOptions {
  /** 词典词条提供的在线真人音频 URL（dictJson.audio）；仅在线模式使用 */
  dictAudio?: string | null;
}

export const WORKBENCH_ASSET_OWNER = "workbench-assets";

// ---------- 失败明示（§7.6 失败必须可见）----------
type FailureListener = (failures: MediaFailure[]) => void;
const failureListeners = new Set<FailureListener>();
export function onMediaFailures(fn: FailureListener): () => void {
  failureListeners.add(fn);
  return () => failureListeners.delete(fn);
}
function notifyFailures(failures: MediaFailure[]) {
  if (!failures.length) return;
  failureListeners.forEach((fn) => {
    try { fn(failures); } catch { /* 监听方异常不影响落库 */ }
  });
}

// ---------- 去重缓存 ----------
const memo = new Map<string, Promise<string | null>>();
export function clearMaterializeCache() {
  memo.clear();
}
function scheduleMemoEvict(key: string, job: Promise<string | null>) {
  const timer = setTimeout(() => { if (memo.get(key) === job) memo.delete(key); }, 30000);
  const t = timer as unknown as { unref?: () => void };
  if (t && typeof t.unref === "function") t.unref();
}

/** 是否值得走 materialize 的快速预检（避免对普通文本 / 仅 bookasset 的卡每次多一次 IPC 读设置） */
export function mightNeedMaterialize(text: string): boolean {
  const s = String(text ?? "");
  if (hasAudioRedirect(s)) return true; // 「重新生成发音」后，草稿里的旧音频地址须在落库时改写
  if (s.includes("```nui") && /nuiimg:\/\/g\//i.test(s)) return true; // 组件是 JSON，里面没有 Markdown 链接
  if (!s || !s.includes("](")) return false;
  return /nuiimg:\/\/|nuidict:\/\/|nuitts:\/\/|nuispeak:|data:(?:image|audio)\/|blob:|https?:\/\//i.test(s);
}

const LANG_TAG: Record<string, string> = {
  en: "en-US", ja: "ja-JP", zh: "zh-CN", ko: "ko-KR", fr: "fr-FR",
  de: "de-DE", es: "es-ES", ru: "ru-RU", la: "it-IT"
};
export function bcp47Of(text: string): string {
  const l = detectLang(text);
  return LANG_TAG[l] ?? (l.length >= 2 ? l : "en-US");
}

function extFromMime(mime: string): string | null {
  const m = String(mime || "").toLowerCase();
  if (m === "image/png") return "png";
  if (m === "image/jpeg" || m === "image/jpg") return "jpg";
  if (m === "image/webp") return "webp";
  if (m === "image/gif") return "gif";
  if (m === "audio/mpeg" || m === "audio/mp3") return "mp3";
  if (m === "audio/wav" || m === "audio/x-wav" || m === "audio/wave") return "wav";
  if (m === "audio/ogg") return "ogg";
  if (m === "audio/mp4" || m === "audio/m4a" || m === "audio/x-m4a") return "m4a";
  return null;
}

function parseDataUrl(src: string): { mime: string; base64: string } | null {
  const m = /^data:([^;,]+)?(?:;base64)?,(.*)$/s.exec(src);
  if (!m || !/;base64/i.test(src.slice(0, src.indexOf(",")))) return null;
  return { mime: (m[1] || "").toLowerCase(), base64: m[2] || "" };
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function isRemoteAudioLike(href: string): boolean {
  if (/^data:audio\//i.test(href)) return true;
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    return /\.(?:mp3|wav|ogg|m4a|aac)$/i.test(new URL(href).pathname);
  } catch {
    return /\.(?:mp3|wav|ogg|m4a|aac)(?:[?#].*)?$/i.test(href);
  }
}

async function saveImageAsset(ownerKey: string, ext: string, base64: string): Promise<string | null> {
  try {
    const r = await window.assetsAPI?.saveImage?.(ownerKey, ext, base64, "card-image");
    return r && r.assetPath && isBookassetAsset(r.assetPath) ? r.assetPath : null;
  } catch {
    return null;
  }
}

async function saveAudioAsset(ownerKey: string, ext: string, base64: string): Promise<string | null> {
  try {
    const r = await window.assetsAPI?.saveAudio?.(ownerKey, ext, base64, "audio");
    return r && "assetPath" in r && r.assetPath && isBookassetAsset(r.assetPath) ? r.assetPath : null;
  } catch {
    return null;
  }
}

async function fetchRemoteAsset(ownerKey: string, url: string): Promise<string | null> {
  try {
    const r = await window.assetsAPI?.fetchRemote?.(ownerKey, url, "media");
    return r && "assetPath" in r && r.assetPath && isBookassetAsset(r.assetPath) ? r.assetPath : null;
  } catch {
    return null;
  }
}

/** 解析一个 nuispeak: 令牌为本地资产（去重；失败返回 null，不缓存） */
function resolveNuispeak(href: string, ownerKey: string, opts: MaterializeOptions): Promise<string | null> {
  const np = parseNuispeakHref(href);
  if (!np) return Promise.resolve(null);
  const dictUrl = opts.dictAudio ? String(opts.dictAudio) : "";
  const key = `${ownerKey}|np|${href}|${dictUrl ? `dict:${dictUrl}` : "tts"}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const job = (async (): Promise<string | null> => {
    const mode = await settingsStore.get<"tts" | "online">("app", "dictAudioSource", "tts").catch(() => "tts" as const);
    if (mode === "online" && dictUrl && window.dictAPI?.fetchAudio) {
      const r = await window.dictAPI.fetchAudio(dictUrl, ownerKey).catch(() => null);
      if (r && r.assetPath && isBookassetAsset(r.assetPath)) return r.assetPath;
      return null;
    }
    const kind = /\s/.test(np.text.trim()) ? "sentence" : "word";
    const clip = await ensureClip(np.text, { lang: np.lang, accent: np.accent, kind }).catch(() => ({ ok: false as const, code: "error" }));
    if (!clip.ok) return null;
    const src = "src" in clip ? clip.src : "";
    if (!src) return null;
    const pinned = await pinClip(src, ownerKey).catch(() => null);
    return pinned && isBookassetAsset(pinned) ? pinned : null;
  })();
  memo.set(key, job);
  // 成败都只短时缓存（30s）：同一接受批次内同 URI 只处理一次；过后允许重试，且切换音色后不再复用旧音色的音频（D420）
  void job.then(() => { if (memo.get(key) === job) scheduleMemoEvict(key, job); });
  return job;
}

/** 解析一个 nuitts:// 缓存音频为本地资产（去重；失败返回 null，短时缓存防同批次重复尝试） */
function resolveNuitts(href: string, ownerKey: string): Promise<string | null> {
  const key = `${ownerKey}|nt|${href}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const job = pinClip(href, ownerKey).catch(() => null).then((p) => (p && isBookassetAsset(p) ? p : null));
  memo.set(key, job);
  void job.then((res) => { if (!res && memo.get(key) === job) scheduleMemoEvict(key, job); });
  return job;
}

/** D438：本机词典随包媒体 → 资产；svg / bmp 先转成 png（资产库只收位图） */
async function pinDictMedia(src: string, ownerKey: string): Promise<string | null> {
  try {
    if (/\.(?:svg|bmp)$/i.test(src)) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = src;
      await img.decode();
      const w = img.naturalWidth || 600;
      const h = img.naturalHeight || 600;
      const k = Math.min(1600 / Math.max(w, h), Math.max(1, 800 / Math.max(w, h)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      const parsed = parseDataUrl(canvas.toDataURL("image/png"));
      return parsed ? saveImageAsset(ownerKey, "png", parsed.base64) : null;
    }
    const r = await window.dictAPI?.fetchAudio?.(src, ownerKey);
    return r?.assetPath && isBookassetAsset(r.assetPath) ? r.assetPath : null;
  } catch {
    return null;
  }
}

async function materializeImageSrc(src: string, ownerKey: string): Promise<string | null> {
  if (isBookassetAsset(src)) return src;
  if (NUIDICT_IMAGE_RE.test(src)) return pinDictMedia(src, ownerKey);
  if (NUIIMG_RE.test(src)) {
    try {
      const r = await window.genuiImageAPI?.toAsset({ src, ownerKey, subject: "image" });
      return r && "assetPath" in r && isBookassetAsset(r.assetPath) ? r.assetPath : null;
    } catch {
      return null;
    }
  }
  if (/^data:image\//i.test(src)) {
    const parsed = parseDataUrl(src);
    if (!parsed) return null;
    const ext = extFromMime(parsed.mime);
    if (!ext) return null;
    return saveImageAsset(ownerKey, ext, parsed.base64);
  }
  if (/^blob:/i.test(src)) {
    try {
      const res = await fetch(src);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.size > 10 * 1024 * 1024) return null;
      const ext = extFromMime(blob.type || "image/png");
      if (!ext) return null;
      return saveImageAsset(ownerKey, ext, await blobToBase64(blob));
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(src)) return fetchRemoteAsset(ownerKey, src);
  return null;
}

async function materializeAudioSrc(href: string, ownerKey: string): Promise<string | null> {
  if (NUIDICT_AUDIO_RE.test(href)) return pinDictMedia(href, ownerKey);
  if (/^data:audio\//i.test(href)) {
    const parsed = parseDataUrl(href);
    if (!parsed) return null;
    const ext = extFromMime(parsed.mime);
    if (!ext) return null;
    return saveAudioAsset(ownerKey, ext, parsed.base64);
  }
  if (/^blob:/i.test(href)) {
    try {
      const res = await fetch(href);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.size > 10 * 1024 * 1024) return null;
      const ext = extFromMime(blob.type || "audio/mpeg");
      if (!ext) return null;
      return saveAudioAsset(ownerKey, ext, await blobToBase64(blob));
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(href)) return fetchRemoteAsset(ownerKey, href);
  return null;
}

function rebuildImage(alt: string, src: string, title?: string): string {
  const t = title ? ` "${String(title).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ")}"` : "";
  return `![${alt}](${src}${t})`;
}

const COMPONENT_FENCE_RE = /^```nui[^\n]*\n[\s\S]*?\n```[ \t]*$/gm;
const CACHED_IMAGE_RE = /nuiimg:\/\/g\/[a-f0-9]{64}\.(?:jpg|png|webp)/gi;

/** v49.293 / D466：组件里固化的缓存图片存成本机资产（缓存可能被清理） */
async function materializeComponents(text: string, owner: string, failures: MediaFailure[]): Promise<string> {
  const found = new Set((text.match(COMPONENT_FENCE_RE) ?? []).flatMap((f) => f.match(CACHED_IMAGE_RE) ?? []));
  const saved = new Map<string, string>();
  for (const src of found) {
    const next = await materializeImageSrc(src, owner);
    if (next) saved.set(src, next);
    else failures.push({ kind: "image", src, label: "", reason: "图片未能保存为本地资产，已保留文字" });
  }
  return saved.size ? text.replace(COMPONENT_FENCE_RE, (f) => f.replace(CACHED_IMAGE_RE, (s) => saved.get(s) ?? s)) : text;
}

/** 仅当文本里出现可固化媒体标记时才真正处理（热路径快速返回） */
export async function materializeMedia(markdown: string, ownerKey: string, opts: MaterializeOptions = {}): Promise<MaterializeResult> {
  const applied = applyAudioRedirects(String(markdown ?? ""));
  if (!mightNeedMaterialize(applied)) return { markdown: applied, failures: [] };
  const owner = String(ownerKey || "").trim() || WORKBENCH_ASSET_OWNER;
  const failures: MediaFailure[] = [];
  const pinned = await materializeComponents(applied, owner, failures);
  const src = pinned;
  const fences = [...src.matchAll(COMPONENT_FENCE_RE)].map((m) => [m.index, m.index + m[0].length]);
  // 组件数据是 JSON，其中的链接不能按 Markdown 改写
  const matches = matchMarkdownLinks(src).filter((m) => !fences.some(([a, b]) => m.index >= a && m.index < b));
  if (!matches.length) {
    notifyFailures(failures);
    return { markdown: src, failures };
  }
  let out = "";
  let last = 0;
  for (const m of matches) {
    let replacement: string | null = null; // null = 原样保留
    if (m.image) {
      const isMedia = isBookassetAsset(m.href) || NUIIMG_RE.test(m.href) || NUIDICT_IMAGE_RE.test(m.href) || /^(?:data:image\/|blob:|https?:\/\/)/i.test(m.href);
      if (isMedia) {
        const next = await materializeImageSrc(m.href, owner);
        if (next === m.href) {
          replacement = null;
        } else if (next) {
          replacement = rebuildImage(m.label, next, m.title);
        } else {
          replacement = m.label;
          failures.push({ kind: "image", src: m.href, label: m.label, reason: "图片未能保存为本地资产，已保留文字" });
        }
      }
    } else {
      const href = m.href;
      const npValid = href.startsWith("nuispeak:") && parseNuispeakHref(href) !== null;
      if (npValid) {
        const assetPath = await resolveNuispeak(href, owner, opts);
        if (assetPath) replacement = buildAudioMarkdown(m.label, assetPath, href);
        else failures.push({ kind: "audio", src: href, label: splitAudioLabel(m.label), reason: "发音未能固化为本地音频，已保留系统语音朗读" });
      } else if (NUITTS_AUDIO_RE.test(href)) {
        const assetPath = await resolveNuitts(href, owner);
        const labelText = splitAudioLabel(m.label);
        const titleNp = m.title && parseNuispeakHref(m.title) ? m.title : null;
        const sourceNp = titleNp || (labelText ? buildNuispeakHref(bcp47Of(labelText), labelText) : null);
        if (assetPath) {
          replacement = buildAudioMarkdown(m.label, assetPath, sourceNp ?? undefined);
        } else if (sourceNp) {
          replacement = buildAudioMarkdown(m.label, sourceNp);
          failures.push({ kind: "audio", src: href, label: labelText, reason: "缓存音频已失效，已改为虚拟发音令牌" });
        } else {
          replacement = m.label || "";
          failures.push({ kind: "audio", src: href, label: labelText, reason: "缓存音频已失效" });
        }
      } else if (BOOKASSET_AUDIO_RE.test(href)) {
        replacement = null; // 已固化，不动
      } else if (NUIDICT_AUDIO_RE.test(href) || isRemoteAudioLike(href) || ((m.label.includes("🔊") || (m.title && parseNuispeakHref(m.title))) && /^(?:data:|blob:|https?:)/i.test(href))) {
        const assetPath = await materializeAudioSrc(href, owner);
        const labelText = splitAudioLabel(m.label);
        const titleNp = m.title && parseNuispeakHref(m.title) ? m.title : null;
        const sourceNp = titleNp || (labelText ? buildNuispeakHref(bcp47Of(labelText), labelText) : null);
        if (assetPath) {
          replacement = buildAudioMarkdown(m.label, assetPath, sourceNp ?? undefined);
        } else {
          replacement = labelText || m.label || "";
          failures.push({ kind: "audio", src: href, label: labelText, reason: "远程音频未能保存为本地资产，已保留文字" });
        }
      }
    }
    if (replacement !== null) {
      out += src.slice(last, m.index) + replacement;
      last = m.index + m.raw.length;
    }
  }
  const md = last === 0 ? src : out + src.slice(last);
  notifyFailures(failures);
  return { markdown: md, failures };
}

/** 从文本里已存在的 bookasset 引用推断归属 itemId（否则尝试由 documentId 反查；再否则 workbench-assets） */
export async function resolveMediaOwnerKey(texts: string[], documentId?: string | null): Promise<string> {
  for (const t of texts) {
    const m = /bookasset:\/\/([A-Za-z0-9_-]{1,128})\/[A-Za-z0-9_-]/.exec(String(t ?? ""));
    if (m) return m[1];
  }
  if (documentId) {
    try {
      const itemId = await window.libraryAPI?.getItemIdByDocumentId?.(documentId);
      if (itemId && /^[A-Za-z0-9_-]{1,128}$/.test(String(itemId))) return String(itemId);
    } catch { /* 回落 workbench-assets */ }
  }
  return WORKBENCH_ASSET_OWNER;
}
