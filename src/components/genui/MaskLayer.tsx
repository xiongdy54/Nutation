// v49.293 / D466：遮挡与答案的绘制。用浏览器的文字高亮，不改动组件自己的 DOM。
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { MASK_BLANK, MASK_MARK } from "../../lib/genui/mask";

interface HighlightSet { add: (r: Range) => void; delete: (r: Range) => void }
const api = () => {
  const w = globalThis as unknown as { Highlight?: new () => HighlightSet; CSS?: { highlights?: Map<string, HighlightSet> } };
  return w.Highlight && w.CSS?.highlights ? { make: w.Highlight, all: w.CSS.highlights } : null;
};
export function highlight(name: "nui-blank" | "nui-answer"): HighlightSet | null {
  const a = api();
  if (!a) return null;
  let h = a.all.get(name);
  if (!h) a.all.set(name, (h = new a.make()));
  return h;
}

export default function MaskLayer({ show, children }: { show: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    const set = highlight(show ? "nui-answer" : "nui-blank");
    if (!root || !set) return;
    let ranges: Range[] = [];
    const clear = () => { ranges.forEach((r) => set.delete(r)); ranges = []; };
    const paint = () => {
      clear();
      const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const text = node.data;
        const token = show ? MASK_MARK : MASK_BLANK;
        for (let at = text.indexOf(token); at >= 0; ) {
          const end = show ? text.indexOf(MASK_MARK, at + 1) : at + MASK_BLANK.length;
          if (end < 0) break;
          const r = document.createRange();
          r.setStart(node, at);
          r.setEnd(node, end);
          set.add(r);
          ranges.push(r);
          at = text.indexOf(token, end + (show ? 1 : 0));
        }
      }
    };
    paint();
    const watch = new MutationObserver(paint); // 部分组件按需加载，内容稍后才到
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { watch.disconnect(); clear(); };
  }, [show]);
  return <div ref={ref} className="nui-masked" data-nui-mask={show ? "answer" : "blank"}>{children}</div>;
}
