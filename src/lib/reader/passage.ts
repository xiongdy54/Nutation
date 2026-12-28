// D456：选区所在段落的文字与选区起点在其中的位置（取原句用；不靠搜索文字，同一个词多次出现也不会取错）。
export interface Passage { text: string; offset: number }

const BLOCK = "p,li,td,th,dd,dt,h1,h2,h3,h4,h5,h6,blockquote,pre,figcaption,div,section,article,body";

/** root 缺省＝起点所在的块级元素；skip 用来剔除注音 */
export function passageAt(node: Node, offset: number, root?: Element | null, skip?: (n: Node) => boolean): Passage | null {
  const block = root ?? (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(BLOCK);
  if (!block?.ownerDocument) return null;
  const walker = block.ownerDocument.createTreeWalker(block, 1 | 4);
  // 选区起点可能落在元素上：换算成该元素的第几个子节点
  const target = node.nodeType === 3 ? node : node.childNodes[offset] ?? node;
  let text = "";
  let at = -1;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (at < 0 && n === target) at = text.length + (n.nodeType === 3 && n === node ? offset : 0);
    if (n.nodeType === 3) { if (!n.parentElement?.closest("rt,rp") && !skip?.(n)) text += (n as Text).data.replace(/\s/g, " "); }
    else if (n.nodeName === "BR") text += "\n";
  }
  if (at < 0) return null;
  const from = Math.max(0, at - 1500);
  return { text: text.slice(from, at + 1500), offset: at - from };
}
