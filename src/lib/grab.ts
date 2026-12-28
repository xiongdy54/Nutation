import { passageAt } from "./reader/passage";
import { segments } from "./segmenter";

// D456：跨软件取词结果的归一。取词程序给出原始文字与位置，这里去掉空白、按位置断词。
export interface GrabResult {
  ok: boolean;
  origin?: "selection" | "pointer" | "";
  text?: string;
  context?: string;
  offset?: number;
  /** 原句来自文字识别，可能有错字 */
  ocrContext?: boolean;
  reason?: string;
}
export interface GrabbedWord {
  text: string;
  context: string;
  offset: number;
  ocr: boolean;
}

/** text 中 offset 所在的词；不在词上返回 null */
export function wordAt(text: string, offset: number): { text: string; offset: number } | null {
  const lang = /[\u3040-\u30ff]/.test(text) ? "ja" : /[\u4e00-\u9fff]/.test(text) ? "zh" : undefined;
  const hit = segments(text, "word", lang).containing(offset);
  return hit?.isWordLike ? { text: hit.segment, offset: hit.index } : null;
}

/** 换行两侧是不同的段落或控件。其他软件用一个换行隔开它们，断句时会被误当成排版折行接起来 */
function blockBreak(prev: string, next: string): boolean {
  const a = prev.trim(), b = next.trim();
  if (!a || !b || /^[•▪◦·●○■□►▶]/.test(b)) return true;
  if (!/^["'“‘(\[]*\p{Lu}/u.test(b)) return false;
  // 大写开头但仍是同一句：上一行停在逗号、连字符或虚词上
  return !/([,;\-–—]|\b(a|an|the|of|to|in|on|at|by|for|from|with|and|or|but|as|than|that|is|are|was|were|be|not))$/i.test(a);
}

/** 只留词所在的那一段。文字识别的每个换行都是屏幕折行，不处理 */
function ownBlock(w: GrabbedWord): GrabbedWord {
  if (w.ocr) return w;
  const { context } = w;
  const breaks = [...context.matchAll(/\r\n?|\n/g)].map((m, i, all) => {
    const start = m.index!, end = start + m[0].length;
    const before = i ? all[i - 1].index! + all[i - 1][0].length : 0;
    return { start, end, hard: blockBreak(context.slice(before, start), context.slice(end, all[i + 1]?.index ?? context.length)) };
  }).filter((x) => x.hard);
  const from = breaks.filter((x) => x.end <= w.offset).pop()?.end ?? 0;
  const to = breaks.find((x) => x.start >= w.offset + w.text.length)?.start ?? context.length;
  return { ...w, context: context.slice(from, to), offset: w.offset - from };
}

export function normalizeGrab(g: GrabResult | null | undefined): GrabbedWord | null {
  const raw = g?.ok ? String(g.text ?? "") : "";
  const text = raw.trim();
  if (!g || !text) return null;
  const context = String(g.context ?? "") || raw;
  const offset = Math.max(0, Number(g.offset) || 0);
  const ocr = g.ocrContext === true;
  if (g.origin === "pointer") {
    const w = wordAt(context, offset);
    if (w) return ownBlock({ ...w, context, ocr });
  }
  return ownBlock({ text, context, offset: offset + (context.startsWith(raw, offset) ? raw.length - raw.trimStart().length : 0), ocr });
}

/** Nutation 自己的窗口：选区优先，其次鼠标下的词。rect 为视口坐标。 */
export function grabFromPage(point: { x: number; y: number } | null): { grab: GrabResult; rect: DOMRect } | null {
  const el = document.activeElement;
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type !== "password" && el.selectionStart !== null)) {
    const from = el.selectionStart ?? 0, to = el.selectionEnd ?? 0;
    if (to > from) return { grab: { ok: true, origin: "selection", text: el.value.slice(from, to), context: el.value, offset: from }, rect: el.getBoundingClientRect() };
  }
  const s = window.getSelection();
  const own = s && !s.isCollapsed && s.rangeCount ? s.getRangeAt(0) : null;
  const range = own?.toString().trim() ? own : point ? document.caretRangeFromPoint(point.x, point.y) : null;
  const node = range?.startContainer;
  if (!range || !node || (range !== own && node.nodeType !== Node.TEXT_NODE)) return null;
  const p = passageAt(node, range.startOffset);
  if (!p) return null;
  const { text: context, offset } = p;
  if (range === own) {
    const text = range.toString();
    return { grab: { ok: true, origin: "selection", text, context, offset }, rect: range.getBoundingClientRect() };
  }
  const w = wordAt(context, offset);
  if (!w || !point) return null;
  // 空白处会返回最近的文字：鼠标必须落在这个字上
  const near = document.createRange();
  near.setStart(node, Math.max(0, range.startOffset - 1));
  near.setEnd(node, Math.min(node.textContent?.length ?? 0, range.startOffset + 1));
  const box = near.getBoundingClientRect();
  if (point.x < box.left - 4 || point.x > box.right + 4 || point.y < box.top - 4 || point.y > box.bottom + 4) return null;
  return { grab: { ok: true, origin: "pointer", ...w, context }, rect: box };
}
