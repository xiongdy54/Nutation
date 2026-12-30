// v49.293 / D466：带分道的图（时序、泳道、协作流程、数据流、办事程序、分支图、弧线图）
import type { DNode } from "../../lib/genui/diagram";
import { S, clamp, focusOf, heightOf, widthOf, wrap, type Canvas, type Pt, type Tone } from "./scene";
import { hopsOf, layered, rankNodes } from "./layered";

export function drawLanes(c: Canvas) {
  if (c.b.kind === "sequence") return sequence(c);
  if (c.b.kind === "git") return git(c);
  if (c.b.kind === "arc") return arc(c);
  return swim(c);
}

// ---------- 时序图：参与者在上，往来自上而下 ----------
function sequence(c: Canvas) {
  const { lanes = [], edges = [] } = c.b;
  const n = lanes.length, W = c.w, col = W / n;
  const hot = focusOf(lanes);
  const bw = Math.min(col - 10, 150);
  const x = (id: string) => (lanes.findIndex((l) => l.id === id) + 0.5) * col;
  const headH = Math.max(...lanes.map((l) => heightOf(l.label, bw - 12, S.name) + (l.note ? heightOf(l.note, bw - 12, S.note) + 1 : 0))) + 16;
  let y = headH + 22;
  const rows = edges.map((e) => {
    const a = x(e.from), b = x(e.to), self = e.from === e.to;
    const right = self && a + 34 + 70 > W; // 最右一列的自身动作写在左边
    const w = self ? Math.max(60, Math.min(150, right ? a - 40 : W - a - 40)) : Math.max(60, Math.abs(b - a) - 18);
    const h = heightOf(e.label ?? "", w, S.note);
    const row = { e, a, b, self, right, w, h, y: y + h + 4 };
    y += h + (self ? Math.max(34 - h, 12) + 10 : 22);
    if (self) row.y = y - 24;
    return row;
  });
  const bottom = y + 2;
  lanes.forEach((l, i) => {
    const cx = (i + 0.5) * col, on = hot(i);
    c.z(0).line(cx, headH, cx, bottom, { tone: "rule", dash: true });
    c.z(2).box(cx - bw / 2, 0, bw, headH, { fill: on ? "tint" : "paper", stroke: on ? "accent" : "line" });
    const body = heightOf(l.label, bw - 12, S.name) + (l.note ? heightOf(l.note, bw - 12, S.note) + 1 : 0);
    let ty = (headH - body) / 2;
    ty += c.text(l.label, cx - bw / 2 + 6, ty, bw - 12, S.name, { align: "center", path: ["lanes", i, "label"], tone: on ? "accent" : "ink" }) + 1;
    c.text(l.note, cx - bw / 2 + 6, ty, bw - 12, S.note, { align: "center", path: ["lanes", i, "note"] });
  });
  // 激活条：从收到到发回
  const open = new Map<string, number>();
  const bars: { x: number; y0: number; y1: number }[] = [];
  rows.forEach((r) => {
    if (!r.self && !r.e.dash && !open.has(r.e.to)) open.set(r.e.to, r.y);
    if (!r.self && r.e.dash && open.has(r.e.from)) { bars.push({ x: r.a, y0: open.get(r.e.from)!, y1: r.y }); open.delete(r.e.from); }
  });
  bars.forEach((b) => c.z(1).box(b.x - 3.5, b.y0, 7, b.y1 - b.y0, { fill: "fill", stroke: "soft", r: 1 }));
  const off = (id: string, at: number) => (bars.some((b) => Math.abs(b.x - x(id)) < 1 && at >= b.y0 - 0.5 && at <= b.y1 + 0.5) ? 3.5 : 0);
  rows.forEach((r, i) => {
    const tone: Tone = r.e.key ? "accent" : "line", path = ["edges", i, "label"];
    if (r.self) {
      const d = r.right ? -1 : 1, sx = r.a + d * off(r.e.from, r.y);
      const y0 = r.y - Math.max(20, r.h - 4);
      c.z(1).wire([[sx, y0], [r.a + d * 26, y0], [r.a + d * 26, r.y], [sx, r.y]], { tone, dash: r.e.dash });
      c.text(r.e.label, r.right ? r.a - 34 - r.w : r.a + 34, (y0 + r.y - r.h) / 2, r.w, S.note, { path, align: r.right ? "right" : "left", tone: r.e.key ? "accent" : "ink" });
      return;
    }
    const d = Math.sign(r.b - r.a);
    c.z(1).wire([[r.a + d * off(r.e.from, r.y), r.y], [r.b - d * off(r.e.to, r.y), r.y]], { tone, dash: r.e.dash, head: r.e.dash ? "open" : "arrow", sw: r.e.key ? 1.5 : 1.2 });
    // 跨过多条生命线时，字底铺白，不与虚线相混
    c.text(r.e.label, (r.a + r.b) / 2 - r.w / 2, r.y - r.h - 3, r.w, S.note, { align: "center", path, tone: r.e.key ? "accent" : "ink" });
    if (Math.abs(r.b - r.a) > col * 1.5 && r.e.label) {
      const lw = Math.max(...wrap(r.e.label, r.w, S.note).map((s) => widthOf(s, S.note)));
      c.z(1).path(`M${(r.a + r.b - lw) / 2 - 4} ${r.y - r.h - 3}h${lw + 8}v${r.h}h${-lw - 8}Z`, { fill: "paper" });
    }
  });
  c.grow(bottom);
}

// ---------- 泳道：窄栏里每人一列，事情自上而下；宽版每人一行，自左而右 ----------
const SIGN: Record<string, string> = { operate: "○", move: "→", wait: "D", inspect: "◇", file: "▽", create: "□" };
function swim(c: Canvas) {
  const { lanes = [], nodes = [], edges = [] } = c.b;
  const W = c.w, hot = focusOf(nodes);
  const flat = c.wide && W >= 700;
  const { rank } = rankNodes(nodes.map((n) => n.id), edges);
  // 同一道里同一时刻只放一件事：按先后依次错开
  const ranks = new Map<string, number>();
  const taken = new Set<string>();
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  let last = -1;
  [...nodes].sort((p, q) => rank.get(p.id)! - rank.get(q.id)!).forEach((n) => {
    let r = linked.has(n.id) ? Math.max(rank.get(n.id)!, ...edges.filter((e) => e.to === n.id && ranks.has(e.from)).map((e) => ranks.get(e.from)! + 1)) : last + 1;
    while (taken.has(`${n.lane}|${r}`)) r++;
    taken.add(`${n.lane}|${r}`);
    ranks.set(n.id, r);
    last = Math.max(last, r);
  });
  const marks = c.b.kind === "procedure";
  const signed = (n: DNode) => !!n.tag || (marks && !!SIGN[n.shape ?? ""]);
  const sizeH = (n: DNode, w: number) => heightOf(n.label, w - 16, S.name) + (n.note ? 1 + heightOf(n.note, w - 16, S.note) : 0) + (signed(n) ? S.tag.lh : 0) + 16;
  const lab = (l?: string, max = 80) => (l ? { lw: Math.min(widthOf(l, S.tag) + 1, max), lh: heightOf(l, Math.min(widthOf(l, S.tag) + 1, max), S.tag) } : {});
  const put = (n: DNode, x: number, y: number, w: number, h: number) => {
    const i = nodes.indexOf(n), on = hot(i), quiet = n.shape === "start" || n.shape === "end";
    c.z(2).box(x, y, w, h, { fill: on ? "tint" : quiet ? "fill" : "paper", stroke: on ? "accent" : "line", shape: quiet ? "pill" : "rect", dash: n.shape === "external", sw: on ? 1.3 : 1 });
    let ty = y + 8 + (h - sizeH(n, w)) / 2;
    if (signed(n)) ty += c.text(`${marks && SIGN[n.shape ?? ""] ? SIGN[n.shape!] + " " : ""}${n.tag ?? ""}`.trim(), x + 8, ty, w - 16, S.tag, { align: "center", tone: on ? "accent" : "soft", path: marks ? undefined : ["nodes", i, "tag"], max: 1 });
    ty += c.text(n.label, x + 8, ty, w - 16, S.name, { align: "center", path: ["nodes", i, "label"], tone: on ? "accent" : "ink" }) + 1;
    c.text(n.note, x + 8, ty, w - 16, S.note, { align: "center", path: ["nodes", i, "note"] });
  };
  if (!flat) {
    const col = W / lanes.length, bw = Math.min(col - 22, 170);
    const headH = Math.max(...lanes.map((l) => heightOf(l.label, col - 12, S.name))) + 16;
    const center = (n: DNode) => (lanes.findIndex((l) => l.id === n.lane) + 0.5) * col;
    const r = layered(nodes.map((n) => ({ id: n.id, w: bw, h: sizeH(n, bw), fixed: center(n) })), edges.map((e) => ({ from: e.from, to: e.to, ...lab(e.label, Math.max(44, col - 30)) })), { width: W, ranks, gap: 8, channel: 34, labelSide: "right" });
    lanes.forEach((l, i) => {
      if (i % 2 === 0) c.z(0).path(`M${i * col} 0h${col}v${headH + r.height + 24}h${-col}Z`, { fill: "fill2" });
      c.text(l.label, i * col + 6, 8, col - 12, S.name, { align: "center", tone: "muted", path: ["lanes", i, "label"] });
      if (i) c.z(0).line(i * col, 0, i * col, headH + r.height + 24, { tone: "rule" });
    });
    c.z(0).line(0, headH, W, headH, { tone: "line" });
    const routes = r.routes.map((q) => q?.pts.map(([x, y]) => [x, y + headH + 12] as Pt));
    const hops = hopsOf(routes);
    edges.forEach((e, i) => {
      if (!routes[i]) return;
      c.z(1).wire(routes[i]!, { tone: e.key ? "accent" : "line", dash: e.dash, hops: hops[i] });
      const box = r.routes[i]!.label;
      if (box) c.text(e.label, box.x + 10, box.y + headH + 12, box.w - 10, S.tag, { path: ["edges", i, "label"], tone: e.key ? "accent" : "muted" });
    });
    nodes.forEach((n) => { const p = r.pos.get(n.id)!; put(n, p.x, p.y + headH + 12, bw, sizeH(n, bw)); });
    c.grow(headH + r.height + 24);
    return;
  }
  const side = clamp(Math.max(...lanes.map((l) => widthOf(l.label, S.name))) + 24, 72, 130);
  const steps = Math.max(...ranks.values()) + 1;
  const labels = edges.some((e) => e.label) ? 1 : 0;
  const bw = Math.floor(clamp((W - side - 24 - (steps - 1) * (labels ? 78 : 40)) / steps, 84, 170));
  const nodeH = Math.max(...nodes.map((n) => sizeH(n, bw)));
  const laneH = nodeH + 34;
  const center = (n: DNode) => (lanes.findIndex((l) => l.id === n.lane) + 0.5) * laneH;
  const r = layered(nodes.map((n) => ({ id: n.id, w: nodeH, h: bw, fixed: center(n) })), edges.map((e) => ({ from: e.from, to: e.to, ...lab(e.label, 72) })), { width: laneH * lanes.length, ranks, gap: 8, channel: labels ? 32 : 36, labelSide: "above" });
  const total = Math.max(W, side + 24 + r.height);
  lanes.forEach((l, i) => {
    if (i % 2 === 0) c.z(0).path(`M0 ${i * laneH}h${total}v${laneH}h${-total}Z`, { fill: "fill2" });
    const h = heightOf(l.label, side - 20, S.name);
    c.text(l.label, 10, (i + 0.5) * laneH - h / 2, side - 20, S.name, { tone: "muted", path: ["lanes", i, "label"] });
    c.z(0).line(0, i * laneH, total, i * laneH, { tone: "rule" });
  });
  c.z(0).line(0, lanes.length * laneH, total, lanes.length * laneH, { tone: "rule" });
  c.line(side, 0, side, lanes.length * laneH, { tone: "rule" });
  const routes = r.routes.map((q) => q?.pts.map(([x, y]) => [side + 12 + y, x] as Pt));
  const hops = hopsOf(routes);
  edges.forEach((e, i) => {
    if (!routes[i]) return;
    c.z(1).wire(routes[i]!, { tone: e.key ? "accent" : "line", dash: e.dash, hops: hops[i] });
    const box = r.routes[i]!.label, s = lab(e.label, 72);
    if (box) c.text(e.label, side + 12 + box.y + 6, box.x + box.w - 6 - (s.lh ?? 0), s.lw!, S.tag, { path: ["edges", i, "label"], align: "center", tone: e.key ? "accent" : "muted" });
  });
  nodes.forEach((n) => { const p = r.pos.get(n.id)!; put(n, side + 12 + p.y, p.x, bw, nodeH); });
  c.grow(lanes.length * laneH, total);
}

// ---------- 分支图：时间向下，每条分支一列，说明在右 ----------
function git(c: Canvas) {
  const { lanes = [], nodes = [], edges = [] } = c.b;
  const hot = focusOf(nodes), gap = 22, x0 = 10;
  const { rank } = rankNodes(nodes.map((n) => n.id), edges);
  const order = nodes.map((n, i) => ({ n, i })).sort((p, q) => rank.get(p.n.id)! - rank.get(q.n.id)! || p.i - q.i);
  const X = (id?: string) => x0 + Math.max(0, lanes.findIndex((l) => l.id === id)) * gap;
  const tx = x0 + lanes.length * gap + 8, tw = c.w - tx;
  const TONES: Tone[] = ["ink", "c1", "c2", "c3", "c4", "c5"];
  const tone = (id?: string) => TONES[Math.max(0, lanes.findIndex((l) => l.id === id)) % TONES.length];
  // 分支名一行图例
  let lx = 0, y = 0;
  lanes.forEach((l, i) => {
    const w = Math.min(widthOf(l.label, S.tag) + 2, c.w - 20);
    if (lx + w + 18 > c.w) { lx = 0; y += 20; }
    c.z(1).dot(lx + 4, y + 8, 3.5, { fill: tone(l.id) });
    c.text(l.label, lx + 13, y, w, S.tag, { path: ["lanes", i, "label"], max: 1 });
    lx += w + 30;
  });
  y += 32;
  const at = new Map<string, Pt>();
  const rows = order.map(({ n, i }) => {
    const chip = n.tag ? widthOf(n.tag, S.tag) + 12 : 0;
    const h = Math.max(22, heightOf(n.label, tw - (chip ? chip + 8 : 0), S.name)) + (n.note ? heightOf(n.note, tw, S.note) : 0) + 12;
    at.set(n.id, [X(n.lane), y + 9]);
    const row = { n, i, y, chip };
    y += h;
    return row;
  });
  edges.forEach((e) => {
    const [ax, ay] = at.get(e.from)!, [bx, by] = at.get(e.to)!;
    const from = nodes.find((n) => n.id === e.from)!, to = nodes.find((n) => n.id === e.to)!;
    const t = from.lane === to.lane ? tone(from.lane) : lanes.findIndex((l) => l.id === from.lane) > lanes.findIndex((l) => l.id === to.lane) ? tone(from.lane) : tone(to.lane);
    // 分出：先横后竖；并入：先竖后横
    const out = bx > ax;
    c.z(0).wire(ax === bx ? [[ax, ay], [bx, by]] : out ? [[ax, ay], [bx, ay], [bx, by]] : [[ax, ay], [ax, by], [bx, by]], { tone: t, head: "none", sw: 1.6, dash: e.dash });
  });
  rows.forEach(({ n, i, y: ry, chip }) => {
    const [px, py] = at.get(n.id)!, on = hot(i), merge = edges.filter((e) => e.to === n.id).length > 1;
    c.z(1).dot(px, py, merge ? 5.5 : 4.5, { fill: merge ? "paper" : on ? "accent" : tone(n.lane), stroke: on ? "accent" : tone(n.lane), sw: 1.6 });
    if (merge) c.dot(px, py, 2.2, { fill: on ? "accent" : tone(n.lane) });
    const h = c.text(n.label, tx, ry, tw - (chip ? chip + 8 : 0), S.name, { path: ["nodes", i, "label"], tone: on ? "accent" : "ink" });
    if (n.tag) { c.box(c.w - chip, ry, chip, 18, { fill: "fill", stroke: "rule", r: 3 }); c.text(n.tag, c.w - chip, ry + 1.5, chip, S.tag, { align: "center", path: ["nodes", i, "tag"], max: 1 }); }
    c.text(n.note, tx, ry + h, tw, S.note, { path: ["nodes", i, "note"] });
  });
  c.grow(y);
}

// ---------- 弧线图：节点排成一列，弧的跨度就是关系的远近 ----------
function arc(c: Canvas) {
  const { nodes = [], edges = [] } = c.b;
  const hot = focusOf(nodes);
  const tw = Math.min(c.w * 0.5, Math.max(...nodes.map((n) => Math.max(widthOf(n.label, S.name), Math.min(widthOf(n.note ?? "", S.note), 160)))) + 4);
  let y = 4;
  const ys = nodes.map((n) => { const h = heightOf(n.label, tw, S.name) + (n.note ? heightOf(n.note, tw, S.note) : 0); const at = y + 9; y += h + 16; return at; });
  const far = Math.max(1, ...edges.map((e) => Math.abs(ys[nodes.findIndex((n) => n.id === e.from)] - ys[nodes.findIndex((n) => n.id === e.to)])));
  const wide = Math.min(far / 2, c.w - tw - 24), X = (c.w + wide - tw - 14) / 2, room = X - 10;
  edges.forEach((e) => {
    const a = nodes.findIndex((n) => n.id === e.from), b = nodes.findIndex((n) => n.id === e.to);
    if (a === b) return;
    const h = Math.abs(ys[a] - ys[b]) / 2, rx = Math.min(h, (h / (far / 2)) * room), on = e.key || hot(a) || hot(b);
    c.z(on ? 1 : 0).path(`M${X} ${ys[a]}A${rx} ${h} 0 0 ${ys[b] > ys[a] ? 0 : 1} ${X} ${ys[b]}`, { stroke: on ? "accent" : "soft", sw: e.value ? clamp(e.value, 1, 6) : on ? 1.6 : 1.1, op: on ? 0.9 : 0.55, dash: e.dash });
  });
  nodes.forEach((n, i) => {
    c.z(2).dot(X, ys[i], 4.5, { fill: hot(i) ? "accent" : "ink", stroke: "paper", sw: 2 });
    const h = c.text(n.label, X + 14, ys[i] - 9, tw, S.name, { path: ["nodes", i, "label"], tone: hot(i) ? "accent" : "ink" });
    c.text(n.note, X + 14, ys[i] - 9 + h, tw, S.note, { path: ["nodes", i, "note"] });
  });
  c.grow(y);
}
