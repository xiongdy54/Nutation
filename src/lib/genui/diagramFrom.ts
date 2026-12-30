// v49.293 / D466：以前保存的图表、步骤、时间线、层级与 mermaid 流程图，换成统一的图表来画。只影响显示，数据不改。
import type { DiagramBlock, DEdge, DNode } from "./diagram";
import type { TreeNode, UIBlock } from "./spec";

export const LEGACY: ReadonlySet<string> = new Set(["chart", "steps", "timeline", "tree"]);

/** 能画成图表的组件 → 图表数据；其余 → null */
export function diagramOf(b: UIBlock): DiagramBlock | null {
  switch (b.type) {
    case "diagram": return b;
    case "chart": return { type: "diagram", kind: b.kind, title: b.title, unit: b.unit, labels: b.labels, series: b.series, note: b.note, over: (b as { over?: DiagramBlock["over"] }).over };
    case "steps": return { type: "diagram", kind: "steps", title: b.title, items: b.steps.map((s) => ({ label: s.title, note: s.detail })) };
    case "timeline": return { type: "diagram", kind: "timeline", title: b.title, items: b.events.map((e) => ({ label: e.title, note: e.detail, time: e.time })) };
    case "tree": {
      const walk = (n: TreeNode): NonNullable<DiagramBlock["root"]> => ({ label: n.label, note: n.note, children: n.children?.map(walk) });
      return { type: "diagram", kind: "tree", title: b.title, root: walk(b.root) };
    }
    default: return null;
  }
}

const NODE = /^([\p{L}\p{N}_-]+?)\s*(?:(\(\[|\[\(|\(\(|\[|\(|\{)\s*"?([\s\S]*?)"?\s*(?:\]\)|\)\]|\)\)|\]|\)|\}))?(?=$|\s*(?:--|-\.|==|&))/u;
const LINK = /^\s*(-->|---|-\.->|-\.-|==>|--\s*([^->|][^|>]*?)\s*-->|-\.\s*([^.|>]+?)\s*\.->)\s*(?:\|\s*"?([^|]*?)"?\s*\|)?\s*/;
const SHAPES: Record<string, string> = { "([": "start", "((": "start", "{": "decision", "[(": "store" };
/** 简单的 mermaid 流程图；有分组、样式等看不懂的写法 → null，照旧用 mermaid 画 */
export function mermaidDiagram(source: string): DiagramBlock | null {
  const lines = source.split(/[\n;]/).map((l) => l.trim()).filter((l) => l && !l.startsWith("%%"));
  if (!/^(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)$/i.test(lines.shift() ?? "")) return null;
  const nodes = new Map<string, DNode>(), edges: DEdge[] = [];
  const clean = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();
  for (const line of lines) {
    let rest = line, from: string | null = null, link: { label?: string; dash?: boolean } = {};
    while (rest) {
      const m = NODE.exec(rest);
      if (!m) return null;
      const [all, id, open, label] = m, old = nodes.get(id);
      if (label !== undefined && (/<|`/.test(clean(label)) || !clean(label))) return null;
      nodes.set(id, label !== undefined ? { id, label: clean(label), ...(SHAPES[open] ? { shape: SHAPES[open] } : {}) } : old ?? { id, label: id });
      if (from) edges.push({ from, to: id, ...link });
      from = id;
      rest = rest.slice(all.length).trim();
      if (!rest) break;
      const l = LINK.exec(rest);
      if (!l) return null;
      const said = clean(l[2] ?? l[3] ?? l[4] ?? "");
      link = { ...(said ? { label: said } : {}), ...(l[1].startsWith("-.") ? { dash: true } : {}) };
      rest = rest.slice(l[0].length);
      if (!rest) return null;
    }
  }
  return nodes.size >= 2 && nodes.size <= 28 && edges.length ? { type: "diagram", kind: "flow", nodes: [...nodes.values()], edges } : null;
}
