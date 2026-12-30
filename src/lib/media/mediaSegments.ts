// v49.245 / D418：把源文本切成「普通文字 / 音频 / 本机图片」段，拼回 raw 即得原文。
// 独立成模块：共享编辑器也要用（D419 粘贴），不能连带引入制卡模块（快速记录窗口体积）。
import { NUIIMG_RE, SPEAKER_PREFIX, isAudioHref, isBookassetAsset, matchMarkdownLinks, splitAudioLabel } from "./audioToken";
import { audioBlockItems, parseUIBlock, UI_KIND_LABEL } from "../genui/spec";
import { MASK_BLANK, MASK_MARK, maskBlock } from "../genui/mask";
import { t } from "../i18n";

export interface ClozeAudioItem {
  label: string;
  href: string;
  title: string;
}

export type ClozeSegment =
  | { kind: "text"; raw: string }
  | { kind: "audio"; raw: string; items: ClozeAudioItem[] }
  | { kind: "image"; raw: string; src: string; alt: string }
  /** v49.293 / D466：渲染好的组件；value＝围栏内的数据 */
  | { kind: "component"; raw: string; value: string; label: string };

const NUI_FENCE_RE = /^```nui[^\n]*\n([\s\S]*?)\n```[ \t]*$/gm;
const DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp);base64,/i;

/** 只内联显示本机图片；远程地址保持源码文本（渲染层不直连） */
function isLocalImage(href: string): boolean {
  return isBookassetAsset(href) || NUIIMG_RE.test(href) || DATA_IMAGE_RE.test(href);
}

const unescapeLabel = (label: string) => label.replace(/\\([\\[\]])/g, "$1");

/** 切分源文本；不变量：segments.map(s => s.raw).join("") === text */
export function splitClozeSource(text: string): ClozeSegment[] {
  const found: { index: number; seg: ClozeSegment }[] = [];
  NUI_FENCE_RE.lastIndex = 0;
  let f: RegExpExecArray | null;
  while ((f = NUI_FENCE_RE.exec(text))) {
    const parsed = parseUIBlock(f[1]);
    if (!parsed.ok) continue;
    if (parsed.block.type !== "speech") {
      const name = t(UI_KIND_LABEL[parsed.block.type]);
      const title = maskBlock(parsed.block).title?.split(MASK_BLANK).join("[…]").split(MASK_MARK).join(""); // 列表里不露所考的字
      found.push({ index: f.index, seg: { kind: "component", raw: f[0], value: f[1], label: title ? `${name}：${title}` : name } });
      continue;
    }
    const items = audioBlockItems(parsed.block).map((i) => ({ label: i.label, href: i.href, title: i.title ?? "" }));
    if (items.length) found.push({ index: f.index, seg: { kind: "audio", raw: f[0], items } });
  }
  for (const m of matchMarkdownLinks(text)) {
    const label = unescapeLabel(m.label);
    if (m.image) {
      if (isLocalImage(m.href)) found.push({ index: m.index, seg: { kind: "image", raw: m.raw, src: m.href, alt: label } });
    } else if (isAudioHref(m.href)) {
      found.push({ index: m.index, seg: { kind: "audio", raw: m.raw, items: [{ label, href: m.href, title: m.title ?? "" }] } });
    }
  }
  found.sort((a, b) => a.index - b.index);
  const out: ClozeSegment[] = [];
  let last = 0;
  for (const { index, seg } of found) {
    if (index < last) continue; // 与前一段重叠（围栏内的链接）
    if (index > last) out.push({ kind: "text", raw: text.slice(last, index) });
    out.push(seg);
    last = index + seg.raw.length;
  }
  if (last < text.length) out.push({ kind: "text", raw: text.slice(last) });
  return out;
}

/** 列表 / 单行预览用纯文字：发音按钮 → 「🔊 标签」，本机图片 → 「🖼 说明」，其余字符不变。
 *  只供显示，不得写回；需要截断时先转换再截断，否则会切出半截令牌。 */
export function mediaPreviewText(text: string | null | undefined): string {
  const s = String(text ?? "");
  if (!s.includes("](") && !s.includes("```nui")) return s;
  return splitClozeSource(s)
    .map((g) => {
      if (g.kind === "text") return g.raw.replace(/```nui\b[\s\S]*$/, "▦"); // 已被截断的半截组件
      if (g.kind === "component") return `▦ ${g.label}`;
      if (g.kind === "image") return `🖼 ${g.alt}`.trim();
      return g.items.map((i) => `${SPEAKER_PREFIX} ${splitAudioLabel(i.label)}`.trim()).join(" ");
    })
    .join("");
}
