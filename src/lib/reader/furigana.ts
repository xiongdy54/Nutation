// 注音（振り仮名）识别与去除（v49.244 / D417）：
// - PDF 没有 ruby 结构，注音只是字号更小、压在汉字正上方（竖排在右侧）的假名文字块。
//   detectRuby 按几何关系认出这些块，并算出每段读音对应基文字块里的哪几个汉字。
// - EPUB / HTML 用真正的 <ruby><rt>，由 domRangeText 剔除 rt/rp。
// 产物两份：clean（去掉注音的正文，供词典 / AI / 制卡 / 朗读）与 ruby（<ruby>汉字<rt>读音</rt></ruby> 形式，
// 供带注音的卡面与「按读音查词」）。

import { isRubyNode, joinCjkBreaks } from "./furiganaText";
export * from "./furiganaText";

export interface RubyBox {
  text: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RubyMark {
  /** 读音所属基文字块下标 */
  base: number;
  /** 基文字块内被注音的字符区间 [start, end) */
  start: number;
  end: number;
  reading: string;
}

export interface RubyDetection {
  /** 被认定为注音的文字块下标 */
  rubyIdx: Set<number>;
  marks: RubyMark[];
}

const KANA_ONLY = /^[\u3041-\u309f\u30a0-\u30ff\uff66-\uff9f\s・ー]+$/;
const HAS_KANA = /[\u3041-\u309f\u30a0-\u30ff\uff66-\uff9f]/;
const KANJI = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3005\u3006\u30f6]/;

/** 注音字号上限（相对基文字）：日文注音约为正文 0.5 倍，0.7 留余量又不至于吞掉正常小字 */
const SIZE_RATIO = 0.7;

function isVerticalBase(b: RubyBox): boolean {
  const len = [...b.text.trim()].length;
  return len > 1 && b.bottom - b.top > (b.right - b.left) * 1.2;
}

/** 认出注音块并把读音映射到基文字的汉字区间（纯几何，不依赖 DOM） */
export function detectRuby(boxes: RubyBox[]): RubyDetection {
  const rubyIdx = new Set<number>();
  const raw: RubyMark[] = [];
  const bases = boxes.map((b, i) => (KANJI.test(b.text) ? i : -1)).filter((i) => i >= 0);
  for (let i = 0; i < boxes.length; i++) {
    const r = boxes[i];
    const reading = r.text.replace(/\s+/g, "");
    if (!reading || !KANA_ONLY.test(r.text) || !HAS_KANA.test(reading)) continue;
    const rw = r.right - r.left;
    const rh = r.bottom - r.top;
    let best = -1;
    let bestGap = Infinity;
    let bestVertical = false;
    for (const bi of bases) {
      if (bi === i) continue;
      const b = boxes[bi];
      const bw = b.right - b.left;
      const bh = b.bottom - b.top;
      if (!isVerticalBase(b)) {
        // 横排：注音在基文字正上方、左右有重叠、字高明显更小
        if (rh > bh * SIZE_RATIO) continue;
        if (r.left >= b.right || r.right <= b.left) continue;
        const gap = b.top - r.bottom;
        if (gap < -bh * 0.35 || gap > bh * 0.6) continue;
        if (Math.abs(gap) < bestGap) { best = bi; bestGap = Math.abs(gap); bestVertical = false; }
      } else {
        // 竖排：注音在基文字右侧、上下有重叠、字宽明显更小
        if (rw > bw * SIZE_RATIO) continue;
        if (r.top >= b.bottom || r.bottom <= b.top) continue;
        const gap = r.left - b.right;
        if (gap < -bw * 0.35 || gap > bw * 0.6) continue;
        if (Math.abs(gap) < bestGap) { best = bi; bestGap = Math.abs(gap); bestVertical = true; }
      }
    }
    if (best < 0) continue;
    const b = boxes[best];
    const chars = [...b.text];
    const n = chars.length;
    if (!n) continue;
    // 基文字块内按等宽估算每个字的位置，取被注音块覆盖的字
    const lo = bestVertical ? b.top : b.left;
    const span = (bestVertical ? b.bottom - b.top : b.right - b.left) / n;
    const r0 = bestVertical ? r.top : r.left;
    const r1 = bestVertical ? r.bottom : r.right;
    const covered: number[] = [];
    for (let k = 0; k < n; k++) {
      const c0 = lo + k * span;
      const c1 = c0 + span;
      const ov = Math.min(c1, r1) - Math.max(c0, r0);
      if (ov > span * 0.25 && KANJI.test(chars[k])) covered.push(k);
    }
    if (!covered.length) {
      // 注音比汉字窄 / 偏移：取中心最近的汉字
      const mid = (r0 + r1) / 2;
      let kBest = -1;
      let dBest = Infinity;
      for (let k = 0; k < n; k++) {
        if (!KANJI.test(chars[k])) continue;
        const d = Math.abs(lo + (k + 0.5) * span - mid);
        if (d < dBest) { dBest = d; kBest = k; }
      }
      if (kBest < 0 || dBest > span * 1.5) continue;
      covered.push(kBest);
    }
    rubyIdx.add(i);
    raw.push({ base: best, start: covered[0], end: covered[covered.length - 1] + 1, reading });
  }
  // 同一基文字块里区间重叠的读音（逐字分开排的注音）合并成一组
  raw.sort((a, b) => a.base - b.base || a.start - b.start);
  const marks: RubyMark[] = [];
  for (const m of raw) {
    const last = marks[marks.length - 1];
    if (last && last.base === m.base && m.start < last.end) {
      last.end = Math.max(last.end, m.end);
      last.reading += m.reading;
    } else marks.push({ ...m });
  }
  return { rubyIdx, marks };
}

/** 把一段基文字（含 [from,to) 截取）按注音标记输出 ruby 形式；标记被截断时只保留完整落在区间内的 */
export function rubyize(text: string, marks: { start: number; end: number; reading: string }[], from = 0, to = [...text].length): string {
  const chars = [...text];
  let out = "";
  let k = from;
  const sorted = marks.filter((m) => m.start >= from && m.end <= to).sort((a, b) => a.start - b.start);
  for (const m of sorted) {
    if (m.start < k) continue;
    out += chars.slice(k, m.start).join("");
    out += `<ruby>${chars.slice(m.start, m.end).join("")}<rt>${m.reading}</rt></ruby>`;
    k = m.end;
  }
  return out + chars.slice(k, to).join("");
}

// ---------------- PDF 文本层（DOM）----------------

export const RUBY_CLASS = "nui-ruby-rt";
const marksOf = new WeakMap<Element, RubyMark[]>();

/** 文本层渲染完后调用：给注音 span 打标记、给基文字 span 记读音（幂等） */
export function annotatePdfTextLayer(layer: Element): void {
  const spans = Array.from(layer.querySelectorAll("span")).filter((s) => !s.querySelector("span") && (s.textContent ?? "").trim());
  if (!spans.length) return;
  const boxes: RubyBox[] = spans.map((s) => {
    const r = s.getBoundingClientRect();
    return { text: s.textContent ?? "", left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  const { rubyIdx, marks } = detectRuby(boxes);
  spans.forEach((s, i) => {
    s.classList.toggle(RUBY_CLASS, rubyIdx.has(i));
    marksOf.delete(s);
  });
  const byBase = new Map<number, RubyMark[]>();
  for (const m of marks) {
    const arr = byBase.get(m.base) ?? [];
    arr.push(m);
    byBase.set(m.base, arr);
  }
  for (const [bi, ms] of byBase) marksOf.set(spans[bi], ms);
}

/** PDF 文本层里一段 Range 的正文（剔注音）与 ruby 形式 */
export function pdfRangeText(range: Range): { clean: string; ruby: string } {
  const root = range.commonAncestorContainer;
  const doc = root.ownerDocument ?? (root as Document);
  let clean = "";
  let ruby = "";
  const visit = (n: Node) => {
    if (n.nodeType === 3) {
      if (isRubyNode(n)) return;
      const data = (n as Text).data;
      const s = n === range.startContainer ? range.startOffset : 0;
      const e = n === range.endContainer ? range.endOffset : data.length;
      if (e <= s) return;
      const piece = data.slice(s, e);
      clean += piece;
      const host = n.parentElement;
      const ms = host ? marksOf.get(host) : undefined;
      if (ms && host && host.childNodes.length === 1) {
        // 字符下标（码点）换算：UTF-16 偏移 → 码点偏移
        const from = [...data.slice(0, s)].length;
        const to = from + [...piece].length;
        ruby += rubyize(data, ms, from, to);
      } else ruby += piece;
    } else if (n.nodeName === "BR") {
      clean += "\n";
      ruby += "\n";
    }
  };
  if (root.nodeType === 3) visit(root);
  else {
    const walker = doc.createTreeWalker(root, 1 | 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (range.intersectsNode(n)) visit(n);
  }
  return { clean: joinCjkBreaks(clean).trim(), ruby: joinCjkBreaks(ruby).trim() };
}

/** 整个文本层的正文（剔注音） */
export function pdfLayerText(layer: Element): string {
  const doc = layer.ownerDocument;
  const walker = doc.createTreeWalker(layer, 1 | 4);
  let out = "";
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 3) { if (!isRubyNode(n)) out += (n as Text).data; }
    else if (n.nodeName === "BR") out += "\n";
  }
  return joinCjkBreaks(out);
}

/** pdf.js getTextContent 条目（横排）→ 去掉注音条目 */
export function filterRubyItems<T extends { str: string; transform?: number[]; width?: number; height?: number }>(items: T[]): T[] {
  const boxes: RubyBox[] = items.map((it) => {
    const t = it.transform ?? [1, 0, 0, 1, 0, 0];
    const h = it.height || Math.hypot(t[2], t[3]) || 0;
    const x = t[4];
    const y = -t[5]; // PDF 坐标 y 向上 → 转成向下
    return { text: it.str, left: x, right: x + (it.width ?? 0), top: y - h, bottom: y };
  });
  const { rubyIdx } = detectRuby(boxes);
  return rubyIdx.size ? items.filter((_, i) => !rubyIdx.has(i)) : items;
}

