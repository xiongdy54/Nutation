// v49.293 / D466：图表组件的数据。AI 只写内容（节点、关系、数值），排布与绘制全部由软件完成（src/components/diagram/）。
// 类型参照 cathrynlavery/diagram-design（MIT，© Cathryn Lavery）的 54 种图重新实现。
// 纯函数模块；编号、所属与坐标不显示在画面上，其余文字都可以就地改、遮住出题。

export interface DNode { id: string; label: string; note?: string; tag?: string; in?: string; lane?: string; shape?: string; state?: string; value?: number; rows?: DRow[]; key?: boolean }
export interface DRow { name: string; kind?: string; tag?: string }
export interface DEdge { from: string; to: string; label?: string; dash?: boolean; value?: number; mark?: string; ends?: [string, string]; key?: boolean }
export interface DGroup { id: string; label: string; note?: string; items?: DItem[]; key?: boolean }
export interface DItem { label: string; note?: string; tag?: string; time?: string; value?: number; start?: number; end?: number; x?: number; y?: number; w?: number; d?: number; size?: number; in?: string; shape?: string; id?: string; key?: boolean }
export interface DTree { label: string; note?: string; tag?: string; key?: boolean; children?: DTree[] }
export interface DSeries { name: string; values: number[]; key?: boolean }
export interface DLine { label: string; cells: (string | number | null)[]; key?: boolean }
export interface DAxis { label?: string; lo?: string; hi?: string }
export interface DOverlap { of: number[]; label: string; note?: string; key?: boolean }

export interface DiagramBlock {
  type: "diagram";
  kind: DiagramKind;
  title?: string;
  unit?: string;
  note?: string;
  /** 中心（循环）、所考结果等单独的一处文字 */
  center?: string;
  nodes?: DNode[];
  edges?: DEdge[];
  groups?: DGroup[];
  lanes?: DGroup[];
  items?: DItem[];
  overlaps?: DOverlap[];
  root?: DTree;
  cols?: string[];
  rows?: DLine[];
  labels?: string[];
  series?: DSeries[];
  /** 瀑布图里属于总数的列 */
  totals?: number[];
  corners?: string[];
  x?: DAxis;
  y?: DAxis;
  /** 报文每行的位数 */
  per?: number;
  /** 仅供显示：遮挡卡里换掉的数值，[字段路径, 替换文字]；不保存 */
  over?: [string, string][];
}

/** 数据写法。同一写法的类型共用一段说明 */
export type Shape = "graph" | "lanes" | "messages" | "matrix" | "board" | "data" | "points" | "items" | "tree" | "flow";
/** 绘制模块（按需加载） */
export type Drawer = "graph" | "lanes" | "matrix" | "axes" | "round" | "order" | "tree" | "share" | "space";
const K = <T extends Record<string, readonly [string, Shape, Drawer]>>(t: T) => t;
export const DIAGRAMS = K({
  flow: ["流程图", "graph", "graph"], state: ["状态图", "graph", "graph"], arch: ["架构图", "graph", "graph"], delta: ["结构变化", "graph", "graph"],
  integration: ["集成关系", "graph", "graph"], stack: ["总体结构", "graph", "graph"], deploy: ["部署图", "graph", "graph"], depend: ["依赖关系", "graph", "graph"],
  context: ["边界关系", "graph", "graph"], itstate: ["现状图", "graph", "graph"], sbgn: ["生物过程", "graph", "graph"], schedule: ["工期网络", "graph", "graph"],
  er: ["实体关系", "graph", "graph"], uml: ["类图", "graph", "graph"], schema: ["数据表", "graph", "graph"], git: ["分支图", "lanes", "lanes"], arc: ["弧线图", "graph", "lanes"],
  sequence: ["时序图", "messages", "lanes"], swimlane: ["泳道图", "lanes", "lanes"], process: ["协作流程", "lanes", "lanes"], dataflow: ["数据流", "lanes", "lanes"], procedure: ["办事程序", "lanes", "lanes"],
  blueprint: ["服务蓝图", "matrix", "matrix"], events: ["事件模型", "matrix", "matrix"], security: ["权限表", "matrix", "matrix"], heatmap: ["热力图", "matrix", "matrix"], trace: ["需求追踪", "matrix", "matrix"], storymap: ["故事地图", "matrix", "matrix"],
  kanban: ["看板", "board", "matrix"], medallion: ["分级加工", "board", "matrix"],
  bar: ["柱状图", "data", "axes"], line: ["折线图", "data", "axes"], waterfall: ["瀑布图", "data", "axes"], slope: ["斜率图", "data", "axes"], bump: ["名次变化", "data", "axes"], dumbbell: ["哑铃图", "data", "axes"],
  ridgeline: ["山脊图", "data", "axes"], stream: ["河流图", "data", "axes"], box: ["箱线图", "data", "axes"], polar: ["极坐标图", "data", "round"], radar: ["雷达图", "data", "round"],
  marimekko: ["占比矩形图", "data", "share"], treemap: ["矩形树图", "data", "share"], unitgrid: ["百格图", "data", "share"],
  scatter: ["散点图", "points", "axes"], bubble: ["气泡图", "points", "axes"], beeswarm: ["蜂群图", "points", "axes"], quadrant: ["象限图", "points", "axes"], wardley: ["演化图", "points", "axes"],
  steps: ["步骤", "items", "order"], timeline: ["时间线", "items", "order"], loop: ["循环", "items", "round"], pyramid: ["金字塔", "items", "order"], funnel: ["漏斗", "items", "order"], layers: ["分层", "items", "order"],
  route: ["线路图", "items", "order"], gantt: ["甘特图", "items", "order"], packet: ["报文结构", "items", "space"], journey: ["体验历程", "items", "order"], venn: ["韦恩图", "items", "round"], exploded: ["分解图", "items", "space"], plan: ["平面布置", "items", "space"],
  tree: ["层级图", "tree", "tree"], org: ["组织图", "tree", "tree"], fishbone: ["鱼骨图", "tree", "tree"], nested: ["包含关系", "tree", "tree"],
  sankey: ["流量图", "flow", "share"]
} as const);
export type DiagramKind = keyof typeof DIAGRAMS;
export const isDiagramKind = (v: unknown): v is DiagramKind => typeof v === "string" && Object.prototype.hasOwnProperty.call(DIAGRAMS, v);

// ---------- 解析：能读就读，读不出的项去掉 ----------
type Raw = Record<string, unknown>;
const txt = (v: unknown, max: number): string | undefined => {
  const s = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s ? s.slice(0, max) : undefined;
};
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(/[,，%\s]/g, "")) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const each = <T>(v: unknown, max: number, f: (o: Raw, i: number) => T | null): T[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = v.flatMap((e, i) => { const r = f(e && typeof e === "object" && !Array.isArray(e) ? e as Raw : { label: e }, i); return r ? [r] : []; }).slice(0, max);
  return out.length ? out : undefined;
};
/** 去掉值为空的键，保存的数据保持精简 */
const tidy = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false)) as T;
const name = (o: Raw, max = 80) => txt(o.label ?? o.name ?? o.title ?? o.text, max);
const LABEL = 60, NOTE = 140, TAG = 24;

const item = (o: Raw): DItem | null => {
  const label = name(o);
  return label ? tidy({
    label, note: txt(o.note ?? o.detail, NOTE), tag: txt(o.tag, TAG), time: txt(o.time, 30), value: num(o.value), start: num(o.start), end: num(o.end),
    x: num(o.x), y: num(o.y), w: num(o.w), d: num(o.d), size: num(o.size), in: txt(o.in ?? o.group, LABEL), shape: txt(o.shape, 20), id: txt(o.id, 40), key: o.key === true
  }) : null;
};
function tree(v: unknown, depth: number): DTree | null {
  const o: Raw = v && typeof v === "object" ? v as Raw : { label: v };
  const label = name(o);
  if (!label) return null;
  const kids = depth < 4 && Array.isArray(o.children) ? o.children.map((c) => tree(c, depth + 1)).filter((c): c is DTree => !!c).slice(0, 10) : [];
  return tidy({ label, note: txt(o.note, NOTE), tag: txt(o.tag, TAG), key: o.key === true, children: kids.length ? kids : undefined });
}
const axis = (v: unknown): DAxis | undefined => {
  if (typeof v === "string") return txt(v, LABEL) ? { label: txt(v, LABEL) } : undefined;
  if (!v || typeof v !== "object") return undefined;
  const o = v as Raw;
  const a = tidy({ label: txt(o.label, LABEL), lo: txt(o.lo, 30), hi: txt(o.hi, 30) });
  return Object.keys(a).length ? a : undefined;
};
const strings = (v: unknown, max: number, len = LABEL) => (Array.isArray(v) ? v.map((x) => txt(x && typeof x === "object" ? name(x as Raw) : x, len)).filter((x): x is string => !!x).slice(0, max) : undefined);

export function parseDiagram(o: Raw): { ok: true; block: DiagramBlock } | { ok: false; error: string } {
  const bad = (error: string) => ({ ok: false as const, error });
  if (!isDiagramKind(o.kind)) return bad(`没有「${String(o.kind ?? "")}」这种图`);
  const kind = o.kind;
  const group = (max: number) => (g: Raw, i: number): DGroup | null => {
    const label = name(g);
    return label ? tidy({ id: txt(g.id, 40) ?? (typeof g.label === "string" && Object.keys(g).length === 1 ? label : `g${i + 1}`), label, note: txt(g.note, NOTE), key: g.key === true, items: each(g.items, max, item) }) : null;
  };
  const nodes = each(o.nodes, 28, (n, i): DNode | null => {
    const label = name(n) ?? txt(n.id, LABEL);
    return label ? tidy({
      id: txt(n.id, 40) ?? `n${i + 1}`, label, note: txt(n.note, NOTE), tag: txt(n.tag, TAG), in: txt(n.in ?? n.group, 40), lane: txt(n.lane, 40), shape: txt(n.shape, 20), state: txt(n.state, 20), value: num(n.value), key: n.key === true,
      rows: each(n.rows ?? n.fields, 14, (r) => { const nm = txt(r.name ?? r.label, 48); return nm ? tidy({ name: nm, kind: txt(r.kind ?? r.type, 32), tag: txt(r.tag, 12) }) : null; })
    }) : null;
  });
  const lanes = each(o.lanes, 7, group(0));
  const groups = each(o.groups, 8, group(8));
  // 连线两端写编号；写成名称也认
  const ends = DIAGRAMS[kind][1] === "messages" ? lanes : kind === "wardley" ? each(o.items, 28, (x, i) => { const l = name(x); return l ? { id: txt(x.id, 40) ?? `n${i + 1}`, label: l } : null; }) : nodes;
  const find = (v: unknown) => { const s = txt(v, 80); return ends?.find((n) => n.id === s) ?? ends?.find((n) => n.label === s); };
  const edges = each(o.edges, 48, (e): DEdge | null => {
    const a = find(e.from), b = find(e.to);
    if (!a || !b) return null;
    const pair = Array.isArray(e.ends) ? e.ends.map((x) => txt(x, 8) ?? "") : null;
    return tidy({ from: a.id, to: b.id, label: txt(e.label, 40), dash: e.dash === true, value: num(e.value), mark: txt(e.mark, 16), ends: pair?.length === 2 ? pair as [string, string] : undefined, key: e.key === true });
  });
  const inside = (list: DGroup[] | undefined, v?: string) => list?.find((g) => g.id === v || g.label === v)?.id;
  nodes?.forEach((n) => { n.in = inside(groups, n.in); n.lane = inside(lanes, n.lane); if (!n.in) delete n.in; if (!n.lane) delete n.lane; });
  const labels = strings(o.labels, 40, 40);
  const series = each(o.series, 8, (s, i): DSeries | null => {
    const values = Array.isArray(s.values) ? s.values.map(num) : [];
    return labels && values.length === labels.length && values.every((v) => v !== undefined) ? tidy({ name: txt(s.name ?? s.label, 40) ?? (i ? `${i + 1}` : ""), values: values as number[], key: s.key === true }) : null;
  });
  const cols = strings(o.cols, 12);
  const rows = each(o.rows, 14, (r): DLine | null => {
    const label = name(r);
    if (!label || !Array.isArray(r.cells) || !cols) return null;
    const cell = (c: unknown) => (typeof c === "number" && Number.isFinite(c) ? c : txt(c && typeof c === "object" ? name(c as Raw) : c, 60) ?? null);
    return tidy({ label, cells: cols.map((_, i) => cell((r.cells as unknown[])[i])), key: r.key === true });
  });
  const items = each(o.items, 40, item);
  if (kind === "wardley") items?.forEach((x, i) => { x.id ??= `n${i + 1}`; });
  const block: DiagramBlock = tidy({
    type: "diagram", kind, title: txt(o.title, 120), unit: txt(o.unit, 20), note: txt(o.note, 240), center: txt(o.center, LABEL),
    nodes, edges, groups, lanes, items, labels, series, cols, rows, root: tree(o.root, 0) ?? undefined,
    overlaps: each(o.overlaps, 4, (v) => { const of = Array.isArray(v.of) ? v.of.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < (items?.length ?? 0)) : []; const l = name(v); return l && of.length > 1 ? tidy({ of, label: l, note: txt(v.note, NOTE), key: v.key === true }) : null; }),
    totals: Array.isArray(o.totals) ? o.totals.map(Number).filter((n) => Number.isInteger(n)) : undefined,
    corners: strings(o.corners, 4), x: axis(o.x), y: axis(o.y), per: num(o.per)
  });
  const error = check(block);
  return error ? bad(error) : { ok: true, block };
}

/** 画得出、读得懂的最低要求；不满足的原因会交给 AI 重写一次 */
function check(b: DiagramBlock): string | null {
  const [label, shape] = DIAGRAMS[b.kind];
  const need = (ok: unknown, why: string) => (ok ? null : `${label}：${why}`);
  const count = (v: unknown[] | undefined, lo: number, hi: number) => !!v && v.length >= lo && v.length <= hi;
  const ids = new Set(b.nodes?.map((n) => n.id));
  if (b.nodes && ids.size !== b.nodes.length) return `${label}：nodes 的 id 有重复`;
  switch (shape) {
    case "graph": case "flow": {
      const err = need(count(b.nodes, 2, 28), "nodes 需要 2 项以上") ?? need(b.edges?.length || b.groups?.length, "edges 没有有效的连线，from / to 要写节点的 id");
      if (err) return err;
      if (b.kind === "sankey") return need(b.edges!.every((e) => (e.value ?? 0) > 0 && e.from !== e.to), "每条 edges 都要有大于 0 的 value") ?? need(!cyclic(b), "流量不能绕回起点");
      if (b.kind === "schedule") return need(b.nodes!.every((n) => (n.value ?? -1) >= 0), "每个节点都要有工期 value") ?? need(!cyclic(b), "先后关系不能绕回起点");
      return null;
    }
    case "lanes": return need(count(b.lanes, 1, 7), "缺少 lanes") ?? need(count(b.nodes, 2, 28), "nodes 需要 2 项以上") ?? need(b.nodes!.every((n) => n.lane), "每个节点的 lane 要写 lanes 里的 id");
    case "messages": return need(count(b.lanes, 2, 7), "lanes 需要 2–7 个参与者") ?? need(b.edges?.length, "edges 需要按先后写出往来");
    case "matrix": return need(count(b.cols, 2, 12), "cols 需要 2–12 列") ?? need(count(b.rows, 1, 14), "rows 为空或 cells 与 cols 对不上") ?? (b.kind === "heatmap" ? need(b.rows!.some((r) => r.cells.some((c) => typeof c === "number")), "cells 要写数字") : null);
    case "board": return need(count(b.groups, 2, 8), "groups 需要 2 项以上") ?? need(b.groups!.some((g) => g.items?.length), "groups 的 items 为空");
    case "data": {
      const err = need(b.labels?.length, "缺少 labels") ?? need(b.series?.length, "series 的 values 要与 labels 等长，并且都是数字");
      if (err) return err;
      if (b.kind === "slope" || b.kind === "dumbbell") return b.kind === "slope" ? need(b.labels!.length === 2, "labels 只能有两个时点") : need(b.series!.length === 2, "series 需要正好两组");
      if (b.kind === "radar" || b.kind === "polar") return need(count(b.labels, 3, 12), "labels 需要 3–12 项");
      if (b.kind === "box") return need(b.series!.length === 5, "series 依次写最小值、下四分位、中位数、上四分位、最大值");
      if (["bump", "ridgeline", "stream", "line"].includes(b.kind)) return need(b.labels!.length >= 2, "labels 至少两项");
      if (["treemap", "unitgrid", "marimekko"].includes(b.kind)) return need(b.series!.every((s) => s.values.every((v) => v >= 0)) && b.series!.some((s) => s.values.some((v) => v > 0)), "数值不能是负数");
      return null;
    }
    case "points": return need(count(b.items, 2, 40), "items 需要 2 项以上") ?? need(b.items!.every((i) => i.x !== undefined && (i.y !== undefined || b.kind === "beeswarm")), "每个点都要有 x 和 y");
    case "items": {
      const err = need(count(b.items, b.kind === "packet" ? 1 : 2, 40), "items 需要 2 项以上");
      if (err) return err;
      if (b.kind === "venn") return need(count(b.items, 2, 3), "items 只能是 2 或 3 个集合");
      if (b.kind === "loop") return need(count(b.items, 3, 8), "items 需要 3–8 个环节");
      if (b.kind === "gantt") return need(b.labels?.length, "labels 写时间刻度") ?? need(b.items!.every((i) => i.start !== undefined && i.end !== undefined && i.end >= i.start), "每项都要有 start 与 end");
      if (["funnel", "route", "journey", "packet"].includes(b.kind)) return need(b.items!.every((i) => i.value !== undefined && (b.kind === "journey" || i.value >= 0)), "每项都要有 value");
      if (b.kind === "plan") return need(b.items!.every((i) => [i.x, i.y, i.w, i.d].every((v) => v !== undefined)), "每项都要有 x、y、w、d");
      return null;
    }
    case "tree": return need(b.root?.children?.length, "root 需要有 children");
  }
}
function cyclic(b: DiagramBlock): boolean {
  const next = new Map<string, string[]>();
  b.edges?.forEach((e) => next.set(e.from, [...(next.get(e.from) ?? []), e.to]));
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    if (state.get(id)) return state.get(id) === 1;
    state.set(id, 1);
    const hit = (next.get(id) ?? []).some(visit);
    state.set(id, 2);
    return hit;
  };
  return !!b.nodes?.some((n) => visit(n.id));
}

/** 必须有出处的数值；象限位置、情绪高低、版面坐标是示意，不在其内 */
export function diagramNumbers(b: DiagramBlock): number[] {
  const some = (v: (number | undefined | null)[]) => v.filter((x): x is number => typeof x === "number");
  switch (DIAGRAMS[b.kind][1]) {
    case "data": return b.series!.flatMap((s) => s.values);
    case "flow": return some(b.edges!.map((e) => e.value));
    case "matrix": return some(b.rows!.flatMap((r) => r.cells.map((c) => (typeof c === "number" ? c : null))));
    case "points": return ["scatter", "bubble", "beeswarm"].includes(b.kind) ? some(b.items!.flatMap((i) => [i.x, i.y, i.size])) : [];
    case "items": return ["funnel", "route"].includes(b.kind) ? some(b.items!.map((i) => i.value)) : [];
    case "graph": return b.kind === "schedule" ? some(b.nodes!.map((n) => n.value)) : [];
    default: return [];
  }
}

// ---------- 文字版（纯文本粘贴、制卡材料）。electron/componentText.js 的 diagramText 与此一致 ----------
const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|");
const table = (head: unknown[], rows: unknown[][]) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n");
export function diagramToMarkdown(b: DiagramBlock): string {
  const u = b.unit ?? "";
  const line = (i: { label: string; note?: string; tag?: string; time?: string; value?: number }, v = "") => `${i.time ? `${i.time} ` : ""}**${i.label}**${i.tag ? `（${i.tag}）` : ""}${v}${i.note ? `：${i.note}` : ""}`;
  const out: string[] = [];
  if (b.series && b.labels) out.push(table(["", ...b.series.map((s) => (s.name || "数值") + (u ? `（${u}）` : ""))], b.labels.map((l, i) => [l, ...b.series!.map((s) => s.values[i])])));
  if (b.cols && b.rows) out.push(table(["", ...b.cols], b.rows.map((r) => [r.label, ...r.cells])));
  if (b.root) {
    const walk = (n: DTree, d: number): string[] => [`${"  ".repeat(d)}- ${line(n)}`, ...(n.children ?? []).flatMap((c) => walk(c, d + 1))];
    out.push(walk(b.root, 0).join("\n"));
  }
  const where = (id?: string) => { const g = [...(b.groups ?? []), ...(b.lanes ?? [])].find((x) => x.id === id); return g ? `${g.label} · ` : ""; };
  if (b.nodes) out.push(b.nodes.map((n) => `- ${where(n.in ?? n.lane)}${line(n, n.value !== undefined ? ` ${n.value}${u}` : "")}${n.rows ? `（${n.rows.map((r) => [r.name, r.kind].filter(Boolean).join(" ")).join("，")}）` : ""}`).join("\n"));
  if (b.items && !b.series) out.push(b.items.map((i, n) => `${n + 1}. ${line(i, i.value !== undefined && b.kind !== "journey" ? ` ${i.value}${u}` : "")}`).join("\n"));
  if (b.groups?.some((g) => g.items)) out.push(b.groups.map((g) => `- **${g.label}**${g.note ? `：${g.note}` : ""}\n${(g.items ?? []).map((i) => `  - ${line(i)}`).join("\n")}`).join("\n"));
  if (b.overlaps) out.push(b.overlaps.map((o) => `- ${o.of.map((i) => b.items?.[i]?.label).join(" ∩ ")}：${o.label}${o.note ? `，${o.note}` : ""}`).join("\n"));
  if (b.edges) {
    const of = (id: string) => [...(b.nodes ?? []), ...(b.lanes ?? []), ...(b.items ?? [])].find((n) => n.id === id)?.label ?? id;
    out.push(b.edges.map((e) => `- ${of(e.from)} → ${of(e.to)}${e.label ? `：${e.label}` : ""}${e.value !== undefined ? ` ${e.value}${u}` : ""}`).join("\n"));
  }
  if (b.center) out.push(b.center);
  if (b.note) out.push(b.note);
  return out.join("\n\n");
}

