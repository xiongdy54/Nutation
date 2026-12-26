// v49.245 / D418：填空源文本的纯函数层（禁 window / React / ProseMirror 依赖，node 单测直跑）。
// 唯一事实＝源文本字符串：媒体令牌只是源文本里的一段区间，拼回 raw 即得原文，逐字无损。
import { parseCloze, selectionCoversMedia } from "../cards";
import { splitClozeSource } from "../media/mediaSegments";

export { splitClozeSource, type ClozeAudioItem, type ClozeSegment } from "../media/mediaSegments";

/** 选区是否碰到媒体（含未内联显示的远程图片与 nui 音频围栏） */
export function clozeSelectionHasMedia(text: string, start: number, end: number): boolean {
  if (end <= start) return false;
  if (selectionCoversMedia(text, start, end)) return true;
  let pos = 0;
  for (const seg of splitClozeSource(text)) {
    const next = pos + seg.raw.length;
    if (seg.kind !== "text" && start < next && end > pos) return true;
    pos = next;
  }
  return false;
}

/** Anki 语义的挖空标记：编号取现有最大值 +1（新题）或沿用最大值（同题多空） */
export function nextClozeOrd(text: string, sameCard: boolean): number {
  const ords = parseCloze(text).ords;
  const max = ords.length ? ords[ords.length - 1] : 0;
  return sameCard ? Math.max(1, max) : max + 1;
}

/** 以选区包上 {{cN::…}}；返回新文本与新选区（仍包住原内容） */
export function wrapCloze(text: string, start: number, end: number, ord: number): { text: string; caret: [number, number] } | null {
  if (start === end) return null;
  const inner = text.slice(start, end);
  const open = `{{c${ord}::`;
  return {
    text: text.slice(0, start) + open + inner + "}}" + text.slice(end),
    caret: [start + open.length, start + open.length + inner.length]
  };
}

/** 取消挖空：光标落在某个 {{cN::x}} 内 → 还原成 x（丢弃 hint；keepHint＝「::」属于正文，原样保留） */
export function unwrapCloze(text: string, pos: number, keepHint = false): { text: string; caret: number } | null {
  const re = keepHint ? /\{\{c\d+::([\s\S]*?)\}\}/g : /\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (pos >= m.index && pos <= m.index + m[0].length) {
      return { text: text.slice(0, m.index) + m[1] + text.slice(m.index + m[0].length), caret: m.index + m[1].length };
    }
  }
  return null;
}
