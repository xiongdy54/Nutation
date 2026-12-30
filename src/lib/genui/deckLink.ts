// v49.293 / D466：制卡浮窗与解释栏里那个组件的联动。组件不重画：只读它画面上的文字，找出各自对应的数据字段。
import type { DeckCard } from "./deck";
import { getField, matchField, type FieldPath } from "./fields";
import { hasPath, maskAnswers, spillable } from "./mask";
import type { UIBlock } from "./spec";

export interface Spot {
  path: FieldPath;
  node: Text;
  el: HTMLElement;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const sameText = (block: UIBlock, a: FieldPath, b: FieldPath) => {
  const x = getField(block, a);
  return typeof x === "string" && x === getField(block, b);
};

/** 解释栏里正显示着的那个组件 */
export const figureOf = (key: string): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>(`[data-deck-source="${CSS.escape(key)}"]`)].find((el) => el.checkVisibility({ visibilityProperty: true })) ?? null;

function textsIn(root: Element, within: string): Text[] {
  const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const out: Text[] = [];
  while (walker.nextNode()) {
    const n = walker.currentNode as Text, el = n.parentElement;
    if (n.data.trim() && el?.closest(within) && !el.closest("svg, button")) out.push(n);
  }
  return out;
}

/** 组件画面上每段文字对应的字段（不含标题） */
export function spotsOf(figure: Element, block: UIBlock): Spot[] {
  const data = { ...block, title: undefined, mask: undefined };
  const count = new Map<string, number>();
  return textsIn(figure, ".nui-body").flatMap((node) => {
    const el = node.parentElement as HTMLElement, text = squash(node.data), nth = count.get(text) ?? 0;
    count.set(text, nth + 1);
    // 图表自己标明了字段；旧组件换画成图表时编号不同，仍按文字找
    const marked = block.type === "diagram" ? el.closest("[data-path]")?.getAttribute("data-path") : null;
    const path = marked ? (JSON.parse(marked) as FieldPath) : matchField(data, node.data, nth)?.path;
    return path ? [{ path, node, el }] : [];
  });
}

/** 指针所在处的文字；在图形节点的空白处时，取节点里的文字，近的在前 */
export function spotsAt(spots: readonly Spot[], target: Element, x: number, y: number): Spot[] {
  const away = (s: Spot) => {
    const r = s.el.getBoundingClientRect();
    return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  };
  const near = (list: Spot[]) => list.map((s) => [away(s), s] as const).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
  if (target.closest("button")) return [];
  const on = spots.filter((s) => s.el.contains(target));
  if (on.length) return near(on).slice(0, 1);
  if (target instanceof SVGPathElement) {
    if (target.style.fill === "none") return []; // 连线
    const b = target.getBoundingClientRect();
    const inside = spots.filter((s) => {
      const r = s.el.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
    });
    return inside.length <= 4 ? near(inside) : []; // 分区底色里有许多节点，不算指着哪一个
  }
  const inner = spots.filter((s) => target.contains(s.el));
  return inner.length === 1 ? inner : [];
}

/** 考这一处文字的卡；同样的文字只出一张，所以也按文字找 */
export function cardOn(cards: readonly DeckCard[], block: UIBlock, path: FieldPath): DeckCard | undefined {
  const masks = cards.filter((c) => c.paths);
  const one = masks.filter((c) => c.paths!.length === 1);
  return one.find((c) => hasPath(c.paths!, path)) ?? one.find((c) => sameText(block, c.paths![0], path));
}

/** 指着这一处时该看哪张卡：没有单考它的，就找合并卡，再找同一节点的 */
export function cardNear(cards: readonly DeckCard[], block: UIBlock, path: FieldPath): DeckCard | undefined {
  const own = cardOn(cards, block, path) ?? cards.find((c) => c.paths && hasPath(c.paths, path));
  if (own || path.length < 2 || typeof path[path.length - 1] !== "string") return own;
  const node = JSON.stringify(path.slice(0, -1));
  return cards.find((c) => c.paths?.some((p) => JSON.stringify(p.slice(0, -1)) === node));
}

const whole = (node: Text): Range => { const r = document.createRange(); r.selectNodeContents(node); return r; };

/** 所选字段在画面上的文字范围 */
export const rangesOf = (spots: readonly Spot[], paths: readonly FieldPath[]): Range[] => spots.filter((s) => hasPath(paths, s.path)).map((s) => whole(s.node));

/** 遮住所考文字，连同在别处原样出现的（规则与 maskBlock 相同） */
export function coverRanges(figure: Element, spots: readonly Spot[], block: UIBlock, paths: readonly FieldPath[]): Range[] {
  const answers = maskAnswers(block, paths).map((a) => a.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const at = new Map(spots.map((s) => [s.node, s.path]));
  return textsIn(figure, ".nui-body, .nui-title").flatMap((node) => {
    const path = at.get(node);
    if (path && hasPath(paths, path)) return [whole(node)];
    if (path && typeof getField(block, path) !== "string") return [];
    if (answers.includes(squash(node.data))) return [whole(node)];
    return answers.filter(spillable).flatMap((a) => {
      const out: Range[] = [];
      for (let i = node.data.indexOf(a); i >= 0; i = node.data.indexOf(a, i + a.length)) {
        const r = document.createRange();
        r.setStart(node, i);
        r.setEnd(node, i + a.length);
        out.push(r);
      }
      return out;
    });
  });
}
