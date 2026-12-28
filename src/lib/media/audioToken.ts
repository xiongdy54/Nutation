// v49.237 / D409：内联媒体令牌契约（设计 docs/design/INLINE-MEDIA-ASSETS-D409.md §2）。
// 纯函数模块：禁 window / IPC / React 依赖（node 单测直跑）。
// 音频令牌＝标准 Markdown 链接 + 受控协议：
//   [🔊 constrictor](bookasset://<itemId>/tts-….mp3 "nuispeak:en-US/constrictor")  已固化
//   [🔊 constrictor](nuispeak:en-US/constrictor)                                   虚拟
//   [🔊](nuispeak:en-US/constrictor)                                              无标签（听音卡题面）
// 全仓禁止手拼令牌——一律经本模块 build / parse / isAudioHref。

export const AUDIO_EXTS = ["mp3", "wav", "ogg", "m4a", "aac"] as const;
export const SPEAKER_PREFIX = "🔊";

const LANG_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const ACCENT_RE = /^[A-Za-z0-9-]{1,24}$/;

export const BOOKASSET_ANY_RE = /^bookasset:\/\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,254})$/;
export const BOOKASSET_AUDIO_RE = /^bookasset:\/\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,254}\.(?:mp3|wav|ogg|m4a|aac))$/i;
export const NUIIMG_RE = /^nuiimg:\/\/g\/[a-f0-9]{64}\.(?:jpg|png|webp)$/i;
export const NUITTS_AUDIO_RE = /^nuitts:\/\/c\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,254}\.(?:mp3|wav|ogg|m4a|aac))$/i;

/** D438：本机词典随包的发音 / 图片（只在草稿期出现，落库时固化为 bookasset） */
export const NUIDICT_AUDIO_RE = /^nuidict:\/\/[a-z0-9-]{1,64}\/[^\s()"<>\\]{1,900}\.(?:mp3|wav|ogg|m4a|aac)$/i;
export const NUIDICT_IMAGE_RE = /^nuidict:\/\/[a-z0-9-]{1,64}\/[^\s()"<>\\]{1,900}\.(?:png|jpe?g|gif|webp|svg|bmp)$/i;

export interface ParsedNuispeak {
  lang: string;
  text: string;
  accent?: string;
}

/** 是否合法的 bookasset 资产地址（itemId / 文件名均经白名单校验，拒绝越界与路径穿越） */
export function isBookassetAsset(href: unknown): boolean {
  return typeof href === "string" && BOOKASSET_ANY_RE.test(href);
}

/** bookasset 音频地址（扩展名 ∈ mp3|wav|ogg|m4a|aac） */
export function isBookassetAudio(href: unknown): boolean {
  return typeof href === "string" && BOOKASSET_AUDIO_RE.test(href);
}

/** 草稿期云端 TTS 缓存地址 `nuitts://c/<file>`（仅音频扩展名） */
export function isNuittsAudio(href: unknown): boolean {
  return typeof href === "string" && NUITTS_AUDIO_RE.test(href);
}

export function isNuispeakHref(href: unknown): boolean {
  return typeof href === "string" && parseNuispeakHref(href) !== null;
}

/** 构建 `nuispeak:<BCP47>/<encodeURIComponent(text)>[?accent=…]`；空文本返回 null。文本截到 200 字符。 */
export function buildNuispeakHref(lang: string, text: string, accent?: string): string | null {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  const clipped = Array.from(raw).slice(0, 200).join("");
  const tag = LANG_RE.test(String(lang ?? "").trim()) ? String(lang).trim() : "en-US";
  const acc = accent && ACCENT_RE.test(accent) ? accent : "";
  // 圆括号会截断 Markdown 链接地址，encodeURIComponent 不处理它们
  const body = encodeURIComponent(clipped).replace(/\(/g, "%28").replace(/\)/g, "%29");
  return `nuispeak:${tag}/${body}${acc ? `?accent=${acc}` : ""}`;
}

/** 解析 `nuispeak:` URI；非法（语言码 / 未编码空格 / 超长 / 非法查询）返回 null。 */
export function parseNuispeakHref(href: string): ParsedNuispeak | null {
  const s = String(href ?? "");
  if (!s.startsWith("nuispeak:")) return null;
  const rest = s.slice("nuispeak:".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const lang = rest.slice(0, slash);
  if (!LANG_RE.test(lang)) return null;
  let body = rest.slice(slash + 1);
  let accent: string | undefined;
  const q = body.indexOf("?");
  if (q >= 0) {
    const query = body.slice(q + 1);
    body = body.slice(0, q);
    const m = /^accent=([A-Za-z0-9-]{1,24})$/.exec(query);
    if (!m) return null;
    accent = m[1];
  }
  if (!body || /\s/.test(body)) return null; // 不得含未编码空格
  let text: string;
  try {
    text = decodeURIComponent(body);
  } catch {
    return null;
  }
  if (!text.trim()) return null;
  if (Array.from(text).length > 200) return null;
  if (/[\u0000-\u001f]/.test(text)) return null;
  return accent ? { lang, text, accent } : { lang, text };
}

/** 链接 href 是否音频令牌：`nuispeak:`、`bookasset://` 音频扩展名、或草稿期 `nuitts://c/` 音频。 */
export function isAudioHref(href: unknown): boolean {
  if (typeof href !== "string" || !href) return false;
  if (href.startsWith("nuispeak:")) return parseNuispeakHref(href) !== null;
  return isBookassetAudio(href) || isNuittsAudio(href) || NUIDICT_AUDIO_RE.test(href);
}

/** 令牌可见标签去掉前导 🔊 后的按钮旁文字（空标签返回 ""）。 */
export function splitAudioLabel(label: string): string {
  let t = String(label ?? "").trim();
  while (t.startsWith(SPEAKER_PREFIX)) t = t.slice(SPEAKER_PREFIX.length).trim();
  return t;
}

function escapeLinkText(s: string): string {
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/\r?\n/g, " ");
}

function escapeLinkTitle(s: string): string {
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

/** 构建音频令牌 Markdown：`[🔊 标签](href "title")` / `[🔊](href)`；标签为空只显示图标。 */
export function buildAudioMarkdown(label: string, href: string, title?: string): string {
  const clean = splitAudioLabel(label);
  const text = clean ? `${SPEAKER_PREFIX} ${escapeLinkText(clean)}` : SPEAKER_PREFIX;
  const t = title ? ` "${escapeLinkTitle(title)}"` : "";
  return `[${text}](${href}${t})`;
}

export interface AudioLinkMatch {
  /** 整段原文（含两侧方括号） */
  raw: string;
  /** 可见标签（未去 🔊） */
  label: string;
  href: string;
  title?: string;
  index: number;
  /** 是否为图片 `![…](…)` */
  image: boolean;
}

const LINK_RE = /(!?)\[((?:\\.|[^\]\\\n])*)\]\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'))?\s*\)/g;

function unquote(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const inner = v.slice(1, -1);
  return inner.replace(/\\(["'\\])/g, "$1");
}

/** 遍历 Markdown 中的链接 / 图片（供令牌识别与 AI 媒体降级共用一份正则）。 */
export function matchMarkdownLinks(md: string): AudioLinkMatch[] {
  const out: AudioLinkMatch[] = [];
  const s = String(md ?? "");
  LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LINK_RE.exec(s))) {
    const rawHref = m[3];
    const href = rawHref.startsWith("<") && rawHref.endsWith(">") ? rawHref.slice(1, -1) : rawHref;
    const title = unquote(m[4]);
    out.push({ raw: m[0], label: m[2], href, title, index: m.index, image: m[1] === "!" });
  }
  return out;
}

/** 文本里是否已含音频令牌（CardFace 用于避免与旁路 vocab-speak-btn 重复）。 */
export function hasAudioToken(md: string): boolean {
  return matchMarkdownLinks(md).some((l) => !l.image && isAudioHref(l.href));
}

/** v49.239 / D412：卡片背面原声附件 → 首条音频令牌（href / title / 原始标签）；无则 null。
 *  卡面附加行只用它拿到播放地址，可见标签固定为「原声」（不铺选区全文）。 */
export function backAttachmentAudio(md: string): { href: string; title?: string; label: string } | null {
  for (const l of matchMarkdownLinks(md)) {
    if (!l.image && isAudioHref(l.href)) return l.title ? { href: l.href, title: l.title, label: l.label } : { href: l.href, label: l.label };
  }
  return null;
}

/** 远程 / data 链接是否音频（AI 输出降级判据：仅看音频扩展名或 data:audio/）。 */
function isAiDisallowedAudio(href: string): boolean {
  const h = String(href ?? "").trim();
  if (/^data:audio\//i.test(h)) return true;
  if (!/^https?:\/\//i.test(h)) return false;
  try {
    const u = new URL(h);
    return /\.(?:mp3|wav|ogg|m4a|aac)$/i.test(u.pathname);
  } catch {
    return /\.(?:mp3|wav|ogg|m4a|aac)(?:[?#].*)?$/i.test(h);
  }
}

/** v49.250 / D423：模型常把空格原样写进 `nuispeak:` 地址（`nuispeak:en-GB/The Tale`），Markdown 不认带空格的
 *  链接，界面会露出源码。只改写本身不合法的地址；合法地址与未闭合的流式片段原样返回。 */
export function repairSpeakHrefs(markdown: string): string {
  const s = String(markdown ?? "");
  if (!s.includes("](nuispeak:")) return s;
  return s.replace(/\]\((nuispeak:([A-Za-z0-9-]+)\/([^)\n]*))\)/g, (whole, href: string, lang: string, body: string) => {
    if (!LANG_RE.test(lang) || parseNuispeakHref(href)) return whole;
    const accent = /\?accent=([A-Za-z0-9-]{1,24})\s*$/.exec(body);
    const raw = (accent ? body.slice(0, accent.index) : body).replace(/\s+"[^"]*"\s*$/, "").trim();
    let text = raw;
    try {
      text = decodeURIComponent(raw);
    } catch {
      /* 含裸 %：按原文处理 */
    }
    const fixed = buildNuispeakHref(lang, text, accent?.[1]);
    return fixed ? `](${fixed.replace(/\(/g, "%28")})` : whole;
  });
}

/**
 * AI 输出净化（§2.2）：AI 只允许 `nuispeak:` 令牌——`bookasset://` / `nuitts://` / `nuiimg://` / `http(s)` 音频链接
 * 与图片一律降级为纯文本（图片留 alt、链接留可见标签），不得引用本地文件或远程媒体。
 * 普通 http(s) 引用链接（非音频）保留。
 */
export function stripAiMedia(markdown: string): string {
  const s = repairSpeakHrefs(markdown);
  if (!s || !/!?\[[^\]\n]*\]\(/.test(s)) return s;
  let out = "";
  let last = 0;
  for (const m of matchMarkdownLinks(s)) {
    const { href } = m;
    if (m.image) {
      if (/^(?:bookasset|nuitts|nuiimg|https?|data):/i.test(href)) {
        out += s.slice(last, m.index) + m.label;
        last = m.index + m.raw.length;
      }
      continue;
    }
    if (href.startsWith("nuispeak:") && parseNuispeakHref(href) !== null) continue; // AI 唯一允许的媒体令牌
    if (/^(?:bookasset|nuitts|nuiimg):/i.test(href) || isAiDisallowedAudio(href)) {
      out += s.slice(last, m.index) + m.label;
      last = m.index + m.raw.length;
    }
  }
  return last === 0 ? s : out + s.slice(last);
}

/** 从文本中抽取全部 bookasset 引用（主进程 assetRefs.js 同口径）：返回 `<itemId>/<file>` 列表。 */
export function extractBookassetRefs(text: string): string[] {
  const out: string[] = [];
  const re = /bookasset:\/\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,254})/g;
  const s = String(text ?? "");
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(`${m[1]}/${m[2]}`);
  return out;
}
