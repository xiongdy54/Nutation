// v49.293 / D466：节点与连线类图（流程、状态、架构、部署、依赖、实体关系、类图、工期网络等）
import { t } from "../../lib/i18n";
import type { DEdge, DNode, DiagramBlock } from "../../lib/genui/diagram";
import { S, clamp, focusOf, heightOf, show, widthOf, type BoxShape, type Canvas, type Head, type Pt, type Tone } from "./scene";
import { hopsOf, layered, rankNodes, type LResult } from "./layered";

const TABLES = new Set(["er", "uml", "schema"]);
const PAD = 12;
/** 状态 → 画法；形状本身就能区分，颜色只作强调 */
const STATE: Record<string, { name: string; dash?: boolean }> = { add: { name: "新增" }, remove: { name: "移除", dash: true }, change: { name: "改动" }, move: { name: "移动" } };

interface Card { n: DNode; i: number; w: number; h: number; shape: BoxShape; dash: boolean; loops: DEdge[]; times?: string[][] }

const isTable = (b: DiagramBlock, n: DNode) => TABLES.has(b.kind) && !!n.rows;
const shapeOf = (b: DiagramBlock, n: DNode): BoxShape =>
  n.shape === "decision" ? "diamond" : n.shape === "store" ? "store" : n.shape === "start" || n.shape === "end" ? "pill" : "rect";

/** 工期网络：最早 / 最晚时间与总时差 */
function schedule(b: DiagramBlock): Map<string, { es: number; ef: number; ls: number; lf: number; tf: number }> {
  const nodes = b.nodes!, edges = b.edges ?? [];
  const { rank } = rankNodes(nodes.map((n) => n.id), edges);
  const order = [...nodes].sort((p, q) => rank.get(p.id)! - rank.get(q.id)!);
  const out = new Map<string, { es: number; ef: number; ls: number; lf: number; tf: number }>();
  for (const n of order) {
    const es = Math.max(0, ...edges.filter((e) => e.to === n.id).map((e) => out.get(e.from)?.ef ?? 0));
    out.set(n.id, { es, ef: es + n.value!, ls: 0, lf: 0, tf: 0 });
  }
  const end = Math.max(...[...out.values()].map((v) => v.ef));
  for (const n of [...order].reverse()) {
    const v = out.get(n.id)!;
    v.lf = Math.min(end, ...edges.filter((e) => e.from === n.id).map((e) => out.get(e.to)!.ls));
    v.ls = v.lf - n.value!;
    v.tf = v.ls - v.es;
  }
  return out;
}

function sizeUp(b: DiagramBlock, n: DNode, i: number, w: number, loops: DEdge[]): Card {
  const shape = shapeOf(b, n);
  const base = { n, i, shape, loops, dash: n.shape === "external" || !!(n.state && STATE[n.state]?.dash) };
  if (b.kind === "sbgn" && n.shape === "process") { const pw = clamp(widthOf(n.label, S.tag) + 16, 30, 90); return { ...base, w: pw, h: 26 }; }
  if (isTable(b, n)) return { ...base, w, h: 12 + (n.tag ? S.tag.lh : 0) + heightOf(n.label, w - 24, S.name) + 10 + n.rows!.length * 21 + 7 };
  const inner = shape === "diamond" ? w * 0.62 : shape === "pill" ? w - 32 : w - 24;
  let h = heightOf(n.label, inner, S.name) + (n.note ? 2 + heightOf(n.note, inner, S.note) : 0);
  const tag = n.tag ?? (n.state && STATE[n.state] ? "x" : undefined);
  if (tag) h += S.tag.lh + 1;
  h += loops.reduce((s, e) => s + heightOf(`↻ ${e.label ?? ""}`, inner, S.tag), 0);
  if (n.rows) h += 6 + n.rows.length * 26;
  if (b.kind === "schedule") h += 4 + 3 * 17;
  if (shape === "diamond") return { ...base, w, h: Math.max(60, h / 0.38 > 96 ? h / 0.44 : h / 0.38) };
  return { ...base, w, h: Math.max(38, h + (shape === "store" ? 24 : 18)) };
}

function paint(c: Canvas, k: Card, x: number, y: number, hot: boolean, times?: { es: number; ef: number; ls: number; lf: number; tf: number }) {
  const b = c.b, { n, i, w, h, shape } = k;
  const at = ["nodes", i] as (string | number)[];
  const critical = times?.tf === 0;
  const on = b.kind === "schedule" ? critical : hot;
  const quiet = n.shape === "external" || n.shape === "start" || n.shape === "end" || n.state === "remove";
  const fill: Tone = on ? "tint" : shape === "store" ? "fill" : quiet ? "fill" : "paper";
  const stroke: Tone = on ? "accent" : quiet || n.state === "remove" ? "soft" : "line";
  const title: Tone = on ? "accent" : n.state === "remove" ? "muted" : "ink";
  if (b.kind === "sbgn") {
    const small = n.shape === "process";
    c.box(x, y, w, h, { fill, stroke, r: small ? 2 : 14 });
    if (small) { c.text(n.label, x + 4, y + (h - S.tag.lh) / 2, w - 8, S.tag, { align: "center", path: [...at, "label"], tone: title }); return; }
  } else {
    c.box(x, y, w, h, { fill, stroke, shape, dash: k.dash, sw: on ? 1.3 : 1 });
    if (n.state === "add") c.box(x + 3, y + 3, w - 6, h - 6, { fill: "none", stroke, r: 2 });
    if (n.state === "change") c.path(`M${x + 1.5} ${y + 5}V${y + h - 5}`, { stroke: "accent", sw: 3 });
  }
  if (isTable(b, n)) {
    let cy = y + 6;
    const head = 12 + (n.tag ? S.tag.lh : 0) + heightOf(n.label, w - 24, S.name) + 2;
    c.path(`M${x + 1} ${y + head}V${y + 5}a4 4 0 0 1 4 -4H${x + w - 5}a4 4 0 0 1 4 4V${y + head}Z`, { fill: on ? "tint" : "fill" });
    c.line(x, y + head, x + w, y + head, { tone: on ? "accent" : "line" });
    if (n.tag) cy += c.text(n.tag, x + 12, cy, w - 24, S.tag, { path: [...at, "tag"], align: b.kind === "uml" ? "center" : "left" });
    c.text(n.label, x + 12, cy, w - 24, S.name, { path: [...at, "label"], tone: title, align: b.kind === "uml" ? "center" : "left" });
    n.rows!.forEach((r, j) => {
      const ry = y + head + 5 + j * 21;
      const tw = r.tag ? widthOf(r.tag, S.tag) + 10 : 0;
      const kw = r.kind ? Math.min(widthOf(r.kind, S.tag) + 1, (w - 24) * 0.45) : 0;
      c.text(r.name, x + 12, ry + 1.5, w - 24 - tw - kw - (kw ? 8 : 0) - (tw ? 6 : 0), S.body, { path: [...at, "rows", j, "name"], max: 1 });
      if (r.tag) { c.box(x + w - 12 - kw - (kw ? 8 : 0) - tw, ry + 2.5, tw, 15, { fill: "none", stroke: "rule", r: 2 }); c.text(r.tag, x + w - 12 - kw - (kw ? 8 : 0) - tw, ry + 2.5, tw, S.tag, { align: "center", path: [...at, "rows", j, "tag"] }); }
      if (r.kind) c.text(r.kind, x + w - 12 - kw, ry + 3, kw, S.tag, { align: "right", path: [...at, "rows", j, "kind"], tone: "soft", max: 1 });
    });
    return;
  }
  const inner = shape === "diamond" ? w * 0.62 : shape === "pill" ? w - 32 : w - 24;
  const ix = x + (w - inner) / 2;
  const tag = n.tag ?? (n.state && STATE[n.state] ? t(STATE[n.state].name) : undefined);
  let body = heightOf(n.label, inner, S.name) + (n.note ? 2 + heightOf(n.note, inner, S.note) : 0) + (tag ? S.tag.lh + 1 : 0) + k.loops.reduce((s, e) => s + heightOf(`↻ ${e.label ?? ""}`, inner, S.tag), 0);
  if (n.rows) body += 6 + n.rows.length * 26;
  if (times) body += 4 + 3 * 17;
  let cy = y + (h - body) / 2 + (shape === "store" ? 3 : 0);
  if (tag) cy += c.text(tag, ix, cy, inner, S.tag, { align: "center", path: n.tag ? [...at, "tag"] : undefined, tone: on || n.state === "change" ? "accent" : "soft" }) + 1;
  cy += c.text(n.label, ix, cy, inner, S.name, { align: "center", path: [...at, "label"], tone: title });
  if (n.note) cy += 2 + c.text(n.note, ix, cy + 2, inner, S.note, { align: "center", path: [...at, "note"] });
  k.loops.forEach((e) => { cy += c.text(`↻ ${e.label ?? ""}`, ix, cy, inner, S.tag, { align: "center" }); });
  if (n.rows) {
    cy += 6;
    n.rows.forEach((r, j) => {
      c.box(x + 10, cy, w - 20, 22, { fill: on ? "paper" : "fill", stroke: "rule", r: 3 });
      const kw = r.kind ? Math.min(widthOf(r.kind, S.tag) + 1, (w - 36) * 0.45) : 0;
      c.text(r.name, x + 18, cy + 2.5, w - 36 - kw - (kw ? 6 : 0), S.note, { path: [...at, "rows", j, "name"], tone: "ink", max: 1 });
      if (r.kind) c.text(r.kind, x + w - 18 - kw, cy + 3.5, kw, S.tag, { align: "right", path: [...at, "rows", j, "kind"], tone: "soft", max: 1 });
      cy += 26;
    });
  }
  if (times) {
    cy += 4;
    c.line(x + 10, cy, x + w - 10, cy);
    const half = (w - 24) / 2;
    const u = b.unit ?? "";
    c.text(`${t("工期")} ${show(n.value!)}${u}`, x + 12, cy + 1, half, S.tag);
    c.text(critical ? t("关键") : `${t("时差")} ${show(times.tf)}`, x + 12 + half, cy + 1, half, S.tag, { align: "right", tone: critical ? "accent" : "muted" });
    c.text(`${t("最早")} ${show(times.es)}–${show(times.ef)}`, x + 12, cy + 18, w - 24, S.tag);
    c.text(`${t("最晚")} ${show(times.ls)}–${show(times.lf)}`, x + 12, cy + 35, w - 24, S.tag);
  }
}

const HEADS: Record<string, { head: Head; tail?: Head; dash?: boolean }> = {
  inherit: { head: "triangle" }, realize: { head: "triangle", dash: true }, compose: { head: "none", tail: "diamond" }, aggregate: { head: "none", tail: "odiamond" },
  associate: { head: "open" }, depend: { head: "open", dash: true }, none: { head: "none" }
};
const headOf = (b: DiagramBlock, e: DEdge) => HEADS[e.mark ?? ""] ?? (b.kind === "er" ? HEADS.none : b.kind === "uml" ? HEADS.associate : { head: "arrow" as Head });

export function drawGraph(c: Canvas) {
  const b = c.b;
  if (b.kind === "delta" && c.w >= 760) return drawBeforeAfter(c);
  const h = graphInto(c, b.nodes!, b.edges ?? [], 0, 0, c.w, c.wide);
  if (b.kind === "delta") legend(c);
  if (b.kind === "schedule") c.scene.legend.push({ tone: "tint", stroke: "accent", label: t("关键路径") });
  c.grow(h);
}
function legend(c: Canvas) {
  const used = new Set(c.b.nodes!.map((n) => n.state));
  if (used.has("add")) c.scene.legend.push({ tone: "paper", stroke: "line", label: t("新增") });
  if (used.has("remove")) c.scene.legend.push({ tone: "fill", stroke: "soft", dash: true, label: t("移除") });
  if (used.has("change")) c.scene.legend.push({ tone: "accent", label: t("改动") });
}
/** 放大时把改动前后并排 */
function drawBeforeAfter(c: Canvas) {
  const { nodes, edges = [] } = c.b;
  const half = (c.w - 40) / 2;
  const side = (skip: string, x: number, title: string) => {
    const keep = nodes!.filter((n) => n.state !== skip);
    c.text(title, x, 0, half, S.name, { tone: "muted" });
    c.line(x, 24, x + half, 24);
    const ids = new Set(keep.map((n) => n.id));
    return graphInto(c, keep, edges.filter((e) => ids.has(e.from) && ids.has(e.to)), x, 40, half, false);
  };
  const h = Math.max(side("add", 0, t("之前")), side("remove", half + 40, t("之后")));
  c.line(half + 20, 0, half + 20, h, { dash: true });
  legend(c);
}

function graphInto(c: Canvas, nodes: DNode[], edges: DEdge[], ox: number, oy: number, W: number, tryWide: boolean): number {
  const b = c.b;
  const index = new Map(b.nodes!.map((n, i) => [n.id, i]));
  const hot = focusOf(b.nodes);
  const groups = (b.groups ?? []).filter((g) => nodes.some((n) => n.in === g.id));
  // 容器按上下游排成一段一段；没有归属的节点按次序落在段间
  let band: Map<string, number> | null = null;
  let boxes: (number | null)[] = [];
  if (groups.length) {
    const keyOf = (n: DNode) => (n.in ? `g:${n.in}` : `n:${n.id}`);
    const by = new Map(nodes.map((n) => [n.id, keyOf(n)]));
    const keys = [...new Set(nodes.map(keyOf))];
    const { rank } = rankNodes(keys, edges.map((e) => ({ from: by.get(e.from)!, to: by.get(e.to)! })));
    const slots = [...new Set(keys.map((k) => (k.startsWith("g:") ? k : `r:${rank.get(k)}`)))];
    const rankOf = (s: string) => (s.startsWith("g:") ? rank.get(s)! : Number(s.slice(2)));
    slots.sort((p, q) => rankOf(p) - rankOf(q));
    band = new Map(nodes.map((n) => [n.id, slots.indexOf(n.in ? `g:${n.in}` : `r:${rank.get(keyOf(n))}`)]));
    boxes = slots.map((s) => (s.startsWith("g:") ? groups.findIndex((g) => `g:${g.id}` === s) : null));
  }
  const loops = (id: string) => edges.filter((e) => e.from === id && e.to === id);
  const flip = (e: DEdge) => e.mark === "inherit" || e.mark === "realize";
  const lines = edges.map((e) => (flip(e) ? { from: e.to, to: e.from } : { from: e.from, to: e.to }));
  const times = b.kind === "schedule" ? schedule(b) : null;
  const natural = Math.max(...nodes.map((n) => isTable(b, n)
    ? Math.max(widthOf(n.label, S.name) + 28, ...n.rows!.map((r) => widthOf(r.name, S.body) + (r.kind ? widthOf(r.kind, S.tag) + 10 : 0) + (r.tag ? widthOf(r.tag, S.tag) + 18 : 0) + 28))
    : Math.max(widthOf(n.label, S.name) * (n.shape === "decision" ? 1.25 : 1), Math.min(widthOf(n.note ?? "", S.note), 150), ...(n.rows ?? []).map((r) => widthOf(r.name, S.note) + widthOf(r.kind ?? "", S.tag) + 26)) + 28));
  const least = isTable(b, nodes[0]) ? 150 : b.kind === "schedule" ? 118 : 92;
  const gap = W < 480 ? 14 : 22;
  const pad = groups.length ? 14 : 0;
  const nameMax = isTable(b, nodes[0]) ? 280 : 200;
  const cards = (w: number) => nodes.map((n) => sizeUp(b, n, index.get(n.id)!, n.shape === "decision" ? Math.min(w * 1.18, W) : w, loops(n.id)));
  const labelMax = (horizontal: boolean) => (horizontal ? 120 : clamp(W * 0.3, 76, 130));
  const lab = (e: DEdge, horizontal: boolean) => {
    if (!e.label || e.from === e.to) return {};
    const w = Math.min(widthOf(e.label, S.tag) + 1, labelMax(horizontal));
    return { lw: w, lh: heightOf(e.label, w, S.tag) };
  };
  const channel = b.edges?.some((e) => e.ends) ? 52 : 34;
  const vertical = () => {
    const most = Math.max(1, Math.floor((W - pad * 2 + gap) / (least + gap)));
    let got: { cs: Card[]; r: LResult } | null = null;
    for (let k = 1; k <= most; k++) {
      const w = Math.floor(clamp(natural, least, Math.min(nameMax, (W - pad * 2 - (k - 1) * gap) / k)));
      const cs = cards(w);
      const r = layered(cs.map((x) => ({ id: x.n.id, w: x.w, h: x.h, band: band?.get(x.n.id), diamond: x.shape === "diamond" })), edges.map((e, i) => ({ ...lines[i], ...lab(e, false) })),
        { width: W, gap, channel, pad, labelSide: "right", bands: band ? boxes.map((g) => (g === null ? { top: 0, bottom: 0 } : { top: 34, bottom: 14 })) : undefined });
      if (!got || r.height < got.r.height * 0.92 || (r.width <= W && got.r.width > W)) got = { cs, r };
      if (r.perRank < k) break;
    }
    return { ...got!, horizontal: false };
  };
  const horizontal = () => {
    const cs = cards(Math.floor(clamp(natural, least, 176)));
    const r = layered(cs.map((x) => ({ id: x.n.id, w: x.h, h: x.w, band: band?.get(x.n.id), diamond: x.shape === "diamond" })), edges.map((e, i) => ({ ...lines[i], ...lab(e, true) })),
      { width: 0, capacity: 5, gap: 22, channel: channel + 6, pad: groups.length ? 34 : 0, labelSide: "above", bands: band ? boxes.map((g) => (g === null ? { top: 0, bottom: 0 } : { top: 16, bottom: 16 })) : undefined });
    return { cs, r, horizontal: true };
  };
  // 横排：同一行不设上限，交由纵向空间；宽度放得下才用
  let plan = vertical();
  if (tryWide && !TABLES.has(b.kind)) {
    const flat = horizontal();
    if (flat.r.height <= W && plan.r.height > flat.r.width * 0.9) plan = flat;
  }
  const { cs, r } = plan, H = plan.horizontal;
  const span = H ? r.height : r.width;
  const dx = ox + Math.max(0, (W - span) / 2);
  const at = (p: Pt): Pt => (H ? [dx + p[1], oy + p[0]] : [dx + p[0], oy + p[1]]);
  const total = H ? r.width : r.height;
  if (span > W) c.grow(0, ox + span);

  const routes = r.routes.map((q, i) => { const pts = q?.pts.map(at); return pts && flip(edges[i]) ? pts.reverse() : pts; });
  const hops = hopsOf(routes);
  c.z(0);
  boxes.forEach((g, i) => {
    if (g === null) return;
    const s = r.bands[i], gr = groups[g];
    const [x, y, w, h] = H ? [dx + s.y0, oy, s.y1 - s.y0, total] : [dx, oy + s.y0, span, s.y1 - s.y0];
    c.box(x, y, w, h, { fill: "fill2", stroke: "rule", r: 6 });
    // 标题避开进出容器的线
    const lw = Math.min(widthOf(gr.label, S.tag), w - 28);
    const busy = routes.flatMap((p) => (p ?? []).flatMap((u, m) => { const v = p![m + 1]; return v && Math.abs(u[0] - v[0]) < 0.1 && Math.min(u[1], v[1]) < y + 26 && Math.max(u[1], v[1]) > y + 6 ? [u[0]] : []; }));
    const free = [x + 14, x + w - 14 - lw, x + (w - lw) / 2].find((sx) => !busy.some((v) => v > sx - 8 && v < sx + lw + 8)) ?? x + 14;
    c.text(gr.label, free, y + 9, lw + 1, S.tag, { path: ["groups", b.groups!.indexOf(gr), "label"], max: 1 });
  });
  c.z(1);
  edges.forEach((e, i) => {
    const pts = routes[i];
    if (!pts) return;
    const m = headOf(b, e);
    const critical = times && times.get(e.from)!.tf === 0 && times.get(e.to)!.tf === 0 && times.get(e.from)!.ef === times.get(e.to)!.es;
    const tone: Tone = e.key || critical ? "accent" : "line";
    c.wire(pts, { tone, dash: e.dash || m.dash, head: m.head, tail: m.tail, hops: hops[i], sw: e.key || critical ? 1.5 : 1.2 });
    const box = r.routes[i]!.label;
    if (e.label && box) {
      const path = ["edges", b.edges!.indexOf(e), "label"];
      const [x, y] = at([box.x, box.y]);
      const { lw = 0, lh = 0 } = lab(e, H);
      if (H) c.text(e.label, x + 6, y + (box.w - 6 - lh), lw, S.tag, { path, tone: e.key ? "accent" : "muted", align: "center" });
      else c.text(e.label, x + 10, y + (box.h - lh) / 2, lw, S.tag, { path, tone: e.key ? "accent" : "muted" });
    }
    e.ends?.forEach((s, k) => {
      if (!s) return;
      const p = k ? pts[pts.length - 1] : pts[0], q = k ? pts[pts.length - 2] : pts[1];
      const down = q[1] > p[1];
      const turn = k ? pts[pts.length - 3] : pts[2];
      const left = turn && turn[0] > p[0] + 1; // 避开转弯的一侧
      c.text(s, left ? p[0] - 46 : p[0] + 6, down ? p[1] + 3 : p[1] - S.tag.lh - 3, 40, S.tag, { path: ["edges", b.edges!.indexOf(e), "ends", k], tone: "ink", align: left ? "right" : "left" });
    });
  });
  c.z(2);
  cs.forEach((k) => {
    const p = r.pos.get(k.n.id)!;
    const [x, y] = H ? [dx + p.y, oy + p.x] : [dx + p.x, oy + p.y];
    paint(c, k, x, y, hot(k.i), times?.get(k.n.id));
  });
  return oy + total;
}
