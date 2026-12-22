// v49.237 / D409：编辑器媒体插入共用工具（MarkdownEditor / ClozeField / 批注编辑共用）。
// 本地图片 / 音频文件 → assets:saveImage / assets:saveAudio → 返回可插入的 Markdown 令牌；
// 剪贴板 HTML 里的 data:image → 落盘；上限 10MB，失败 toast 明示（§7.6 失败必须可见）。
import { detectLang } from "../tts/accents";
import { buildAudioMarkdown } from "./audioToken";
import { toast } from "../toast";
import { t } from "../i18n";

export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_EXTS = ["png", "jpg", "jpeg", "gif", "webp"];
export const AUDIO_EXTS = ["mp3", "wav", "ogg", "m4a"];

export function mediaLangTag(text: string): string {
  const l = detectLang(text);
  const map: Record<string, string> = {
    en: "en-US", ja: "ja-JP", zh: "zh-CN", ko: "ko-KR", fr: "fr-FR", de: "de-DE",
    es: "es-ES", ru: "ru-RU", it: "it-IT", vi: "vi-VN", pt: "pt-BR"
  };
  return map[l] ?? (l.length >= 2 ? l : "en-US");
}

export function mediaFileExt(name: string, type: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ""));
  if (m) return m[1].toLowerCase();
  const ty = String(type || "").toLowerCase();
  if (ty === "image/png") return "png";
  if (ty === "image/jpeg") return "jpg";
  if (ty === "image/webp") return "webp";
  if (ty === "image/gif") return "gif";
  if (ty === "audio/mpeg" || ty === "audio/mp3") return "mp3";
  if (ty === "audio/wav" || ty === "audio/x-wav") return "wav";
  if (ty === "audio/ogg") return "ogg";
  if (ty === "audio/mp4" || ty === "audio/m4a" || ty === "audio/x-m4a") return "m4a";
  return "";
}

export function isImageMedia(f: { type?: string; name?: string }): boolean {
  return (f.type || "").startsWith("image/") || IMAGE_EXTS.includes(mediaFileExt(f.name || "", f.type || ""));
}

export function isAudioMedia(f: { type?: string; name?: string }): boolean {
  return (f.type || "").startsWith("audio/") || AUDIO_EXTS.includes(mediaFileExt(f.name || "", f.type || ""));
}

export function isMediaFile(f: { type?: string; name?: string }): boolean {
  return isImageMedia(f) || isAudioMedia(f);
}

export async function fileToBase64(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  return btoa(bin);
}

export function escapeMdAlt(s: string): string {
  return String(s ?? "").replace(/[\\\[\]]/g, "\\$&").replace(/\r?\n/g, " ");
}

/** 本地图片 / 音频文件落盘 → 返回要插入的 Markdown（图片或音频令牌）；失败返回 null 并 toast */
export async function saveMediaFile(file: File, ownerKey: string): Promise<string | null> {
  if (file.size > MEDIA_MAX_BYTES) {
    toast(t("媒体文件超过 10MB，未插入"));
    return null;
  }
  const ext = mediaFileExt(file.name, file.type);
  try {
    const base64 = await fileToBase64(file);
    if (isImageMedia(file) && IMAGE_EXTS.includes(ext)) {
      const r = await window.assetsAPI?.saveImage?.(ownerKey, ext, base64, "card-image");
      if (r && "assetPath" in r && r.assetPath) {
        const base = String(file.name || "image").replace(/\.[^.]+$/, "") || "image";
        return `![${escapeMdAlt(base)}](${r.assetPath})`;
      }
    } else if (isAudioMedia(file) && AUDIO_EXTS.includes(ext)) {
      const r = await window.assetsAPI?.saveAudio?.(ownerKey, ext, base64, "audio");
      if (r && "assetPath" in r && r.assetPath) {
        const base = String(file.name || "audio").replace(/\.[^.]+$/, "") || "audio";
        return buildAudioMarkdown(base, r.assetPath);
      }
    }
  } catch { /* 落入失败提示 */ }
  toast(t("媒体保存失败，未插入"));
  return null;
}

/** HTML 里内嵌的 data:image 图片 → 落盘 → 返回 Markdown 列表 */
export async function saveDataUrlImage(src: string, alt: string, ownerKey: string): Promise<string | null> {
  const m = /^data:(image\/[^;,]+)?(;base64)?,(.*)$/s.exec(src);
  if (!m) return null;
  const mime = (m[1] || "image/png").toLowerCase();
  const ext = mediaFileExt("", mime);
  if (!ext || !IMAGE_EXTS.includes(ext)) return null;
  try {
    let base64 = m[3] || "";
    if (!m[2]) {
      const res = await fetch(src);
      const blob = await res.blob();
      base64 = await fileToBase64(blob);
    }
    const r = await window.assetsAPI?.saveImage?.(ownerKey, ext, base64, "card-image");
    if (r && "assetPath" in r && r.assetPath) return `![${escapeMdAlt(alt || "image")}](${r.assetPath})`;
  } catch { /* 忽略 */ }
  return null;
}

export function extractDataImages(html: string): { src: string; alt: string }[] {
  const out: { src: string; alt: string }[] = [];
  const re = /<img\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const srcM = /\bsrc\s*=\s*["'](data:image\/[^"']+)["']/i.exec(tag);
    if (!srcM) continue;
    const altM = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag);
    out.push({ src: srcM[1], alt: altM ? altM[1] : "" });
  }
  return out;
}

/** 把剪贴板里的媒体文件 / HTML data:image 转成 Markdown 片段（无媒体返回空数组） */
export async function clipboardMediaToMarkdown(
  cd: { files?: ArrayLike<File> | null; getData?: (type: string) => string } | null | undefined,
  ownerKey: string
): Promise<string[]> {
  if (!cd) return [];
  const parts: string[] = [];
  const files = Array.from(cd.files || []).filter(isMediaFile);
  for (const f of files) {
    const md = await saveMediaFile(f, ownerKey);
    if (md) parts.push(md);
  }
  if (parts.length) return parts;
  const html = cd.getData ? cd.getData("text/html") || "" : "";
  for (const im of extractDataImages(html)) {
    const md = await saveDataUrlImage(im.src, im.alt, ownerKey);
    if (md) parts.push(md);
  }
  return parts;
}
