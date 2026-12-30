// v49.293 / D466：看占比的图（占比矩形、矩形树图、百格图、流量图）
import type { FieldPath } from "../../lib/genui/fields";
import { seriesTones } from "./axes";
import { S, clamp, focusOf, heightOf, show, widthOf, wrap, type Canvas, type Tone } from "./scene";

export function drawShare(c: Canvas) {
  switch (c.b.kind) {
    case "marimekko": return marimekko(c);
    case "treemap": return treemap(c);
    case "unitgrid": return unitgrid(c);
    default: return sankey(c);
  }
}
const pct = (v: number, sum: number) => `${Math.round((v / sum) * 1000) / 10}%`;

function marimekko(c: Canvas) {
  const labels = c.b.labels!, series = c.b.series!, tones = seriesTones(c), H = c.wide ? 320 : 250, gap = 3;
  const sums = labels.map((_, i) => series.reduce((s, q) => s + q.values[i], 0)), total = sums.reduce((a, b) => a + b, 0) || 1, room = c.w - gap * (labels.length - 1);
  const top = c.text(c.b.unit, 0, 0, c.w, S.axis, { path: ["unit"] }) + S.tag.lh + 4;
  let x = 0, low = 0;
  labels.forEach((l, i) => {
    const w = (sums[i] / total) * room;
    if (w < 0.5) { x += w; return; }
    let y = top;
    series.forEach((s, k) => {
      const h = sums[i] ? (s.values[i] / sums[i]) * H : 0;
      if (h < 0.5) return;
      c.z(0).box(x, y, w, Math.max(1, h - 1.5), { fill: tones[k], stroke: "none", r: 1, op: tones[k] === "accent" ? 0.85 : 0.3, tip: `${l} · ${s.name}：${s.values[i]}${c.b.unit ?? ""}（${pct(s.values[i], sums[i])}）` });
      const v = show(s.values[i]);
      if (h > 19 && widthOf(v, S.tag) < w - 6) c.text(v, x + 3, y + h / 2 - 8, w - 6, S.tag, { align: "center", path: ["series", k, "values", i], tone: tones[k] === "accent" ? "on" : "ink" });
      y += h;
    });
    const p = pct(sums[i], total);
    if (widthOf(p, S.tag) <= w) c.text(p, x, top - S.tag.lh - 3, w, S.tag, { align: "center", tone: "soft" });
    const lw = Math.max(w, 13);
    low = Math.max(low, c.text(l, x + (w - lw) / 2, top + H + 6, lw, S.tag, { align: "center", path: ["labels", i], tone: "ink" }));
    x += w + gap;
  });
  series.forEach((s, k) => c.scene.legend.push({ tone: tones[k], label: s.name }));
  c.grow(top + H + 6 + low);
}

/** 尽量接近正方形的切分 */
function squarify(vals: number[], x: number, y: number, w: number, h: number): [number, number, number, number][] {
  const sum = vals.reduce((a, b) => a + b, 0) || 1, area = vals.map((v) => (v / sum) * w * h), out: [number, number, number, number][] = [];
  let i = 0;
  while (i < area.length) {
    const side = Math.min(w, h);
    let n = 1, best = Infinity;
    for (let k = 1; i + k <= area.length; k++) {
      const row = area.slice(i, i + k), s = row.reduce((a, b) => a + b, 0), t = s / side, worst = Math.max(...row.map((a) => { const l = a / t; return Math.max(l / t, t / l); }));
      if (worst > best) break;
      best = worst; n = k;
    }
    const row = area.slice(i, i + n), t = row.reduce((a, b) => a + b, 0) / side;
    let p = w >= h ? y : x;
    for (const a of row) { const l = a / t; out.push(w >= h ? [x, p, t, l] : [p, y, l, t]); p += l; }
    if (w >= h) { x += t; w -= t; } else { y += t; h -= t; }
    i += n;
  }
  return out;
}
/** 图下的编号清单：格子里写不下的名称 */
function keyList(c: Canvas, list: { n: number; label: string; path: FieldPath; value: string; vpath: FieldPath }[], y: number) {
  const cols = c.w >= 560 ? 3 : 2, w = (c.w - (cols - 1) * 14) / cols;
  for (let i = 0; i < list.length; i += cols) {
    const row = list.slice(i, i + cols);
    y += Math.max(...row.map((r, k) => {
      const x = k * (w + 14), vw = widthOf(r.value, S.tag) + 2;
      c.text(String(r.n), x, y + 1.5, 18, S.tag, { tone: "soft" });
      c.text(r.value, x + w - vw, y + 1.5, vw, S.tag, { align: "right", path: r.vpath });
      return c.text(r.label, x + 20, y, w - 26 - vw, S.note, { path: r.path, tone: "ink" });
    })) + 4;
  }
  c.grow(y);
}
function treemap(c: Canvas) {
  const s = c.b.series![0], labels = c.b.labels!, sum = s.values.reduce((a, b) => a + b, 0), H = c.wide ? 380 : clamp(c.w * 0.72, 200, 320);
  const order = s.values.map((v, i) => i).filter((i) => s.values[i] > 0).sort((a, b) => s.values[b] - s.values[a]), at = squarify(order.map((i) => s.values[i]), 0, 0, c.w, H);
  const rest: Parameters<typeof keyList>[1] = [];
  order.forEach((i, k) => {
    const [x, y, w, h] = at[k], g = 1.5, on = k === 0, v = `${show(s.values[i])}`, p = pct(s.values[i], sum);
    c.z(0).box(x + g, y + g, w - g * 2, h - g * 2, { fill: on ? "tint" : k < order.length / 2 ? "fill" : "fill2", stroke: on ? "accent" : "line", r: 3, tip: `${labels[i]}：${v}${c.b.unit ?? ""}（${p}）` });
    const iw = w - 18, lh = heightOf(labels[i], iw, S.name);
    if (iw > 24 && lh + S.tag.lh + 14 <= h && wrap(labels[i], iw, S.name).every((l) => widthOf(l, S.name) <= iw) && widthOf(v, S.tag) <= iw) {
      c.text(labels[i], x + 9, y + 8, iw, S.name, { path: ["labels", i], tone: on ? "accent" : "ink" });
      c.text(v, x + 9, y + 9 + lh, iw, S.tag, { path: ["series", 0, "values", i], tone: on ? "accent" : "muted" });
      if (h > lh + S.tag.lh * 2 + 18) c.text(p, x + 9, y + h - 23, iw, S.tag, { tone: "soft", max: 1 });
    } else {
      rest.push({ n: rest.length + 1, label: labels[i], path: ["labels", i], value: v, vpath: ["series", 0, "values", i] });
      if (w > 15 && h > 17) c.text(String(rest.length), x, y + h / 2 - 7.5, w, S.tag, { align: "center", tone: "soft" });
    }
  });
  let y = H + 4;
  if (c.b.unit) y += c.text(c.b.unit, 0, y + 2, c.w, S.axis, { align: "right", path: ["unit"] }) + 2;
  if (rest.length) keyList(c, rest, y + 4);
  c.grow(y);
}
function unitgrid(c: Canvas) {
  const s = c.b.series![0], labels = c.b.labels!, sum = s.values.reduce((a, b) => a + b, 0), raw = s.values.map((v) => (v / sum) * 100), n = raw.map(Math.floor);
  // 余数最大的先补，合计正好一百格
  raw.map((v, i) => [v - n[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - n.reduce((a, b) => a + b, 0)).forEach(([, i]) => { n[i]++; });
  const lead = s.values.indexOf(Math.max(...s.values)), tones: Tone[] = [];
  labels.forEach((_, i) => tones.push(i === lead ? "accent" : (["c1", "c2", "c3", "c4", "c5", "soft", "ink"] as Tone[])[(i - (i > lead ? 1 : 0)) % 7]));
  const side = Math.min(c.wide ? 270 : 190, c.w * 0.5), u = side / 10, tx = side + 24, w = c.w - tx;
  let k = 0;
  n.forEach((m, i) => { for (let j = 0; j < m; j++, k++) c.box((k % 10) * u + 1, Math.floor(k / 10) * u + 1, u - 3, u - 3, { fill: tones[i], stroke: "none", r: 2, op: i === lead ? undefined : 0.55, tip: `${labels[i]}：${s.values[i]}${c.b.unit ?? ""}` }); });
  const hs = labels.map((l, i) => heightOf(l, w - 18, S.name) + S.tag.lh + (i < labels.length - 1 ? 9 : 0)), H = hs.reduce((a, b) => a + b, 0);
  let y = Math.max(0, (side - H) / 2);
  labels.forEach((l, i) => {
    c.box(tx, y + 4, 10, 10, { fill: tones[i], stroke: "none", r: 2, op: i === lead ? undefined : 0.55 });
    const h = c.text(l, tx + 18, y, w - 18, S.name, { path: ["labels", i], tone: i === lead ? "accent" : "ink" }), v = show(s.values[i]), vw = widthOf(v, S.tag) + 1;
    c.text(v, tx + 18, y + h, vw, S.tag, { path: ["series", 0, "values", i] });
    if (c.b.unit) c.text(c.b.unit, tx + 19 + vw, y + h, w - 19 - vw, S.tag, { path: ["unit"], max: 1 });
    y += hs[i];
  });
  c.grow(Math.max(side, y));
}

function sankey(c: Canvas) {
  const nodes = c.b.nodes!, edges = c.b.edges!, idx = new Map(nodes.map((n, i) => [n.id, i])), hot = focusOf(nodes);
  const rank = nodes.map(() => 0);
  for (let k = 0; k < nodes.length; k++) edges.forEach((e) => { const a = idx.get(e.from)!, b = idx.get(e.to)!; rank[b] = Math.max(rank[b], rank[a] + 1); });
  const inn = nodes.map(() => 0), out = nodes.map(() => 0);
  edges.forEach((e) => { out[idx.get(e.from)!] += e.value!; inn[idx.get(e.to)!] += e.value!; });
  const size = nodes.map((_, i) => Math.max(inn[i], out[i])), last = Math.max(...rank), cols = Array.from({ length: last + 1 }, (_, r) => nodes.flatMap((_, i) => (rank[i] === r ? [i] : [])));
  const bw = 9, lw = clamp(Math.max(...nodes.map((n) => widthOf(n.label, S.name))) + 4, 40, (c.w - bw * (last + 1)) / (last + 1.6)), step = (c.w - lw - bw) / Math.max(1, last);
  const text = (i: number) => heightOf(nodes[i].label, lw, S.name) + S.tag.lh;
  // 比例尺：最挤的一列也放得下名称
  const H = Math.max(c.wide ? 300 : 230, ...cols.map((l) => l.reduce((s, i) => s + text(i) + 14, 0))), k = Math.min(...cols.map((l) => (H - (l.length - 1) * 16) / l.reduce((s, i) => s + size[i], 0)));
  const y = nodes.map(() => 0), h = size.map((v) => Math.max(2, v * k));
  const place = (l: number[]) => {
    const slot = l.map((i) => Math.max(h[i], text(i)) + 12), sum = slot.reduce((a, b) => a + b, 0), extra = Math.max(0, H - sum) / (l.length + 1);
    let p = extra;
    l.forEach((i, q) => { y[i] = p + (slot[q] - 12 - h[i]) / 2; p += slot[q] + extra; });
    return p - extra;
  };
  let low = Math.max(...cols.map(place));
  for (let t = 0; t < 6; t++) cols.forEach((l, r) => {
    const near = (i: number) => { const e = edges.filter((x) => (t % 2 ? idx.get(x.from) === i : idx.get(x.to) === i)); const s = e.reduce((a, x) => a + x.value!, 0); return s ? e.reduce((a, x) => { const o = idx.get(t % 2 ? x.to : x.from)!; return a + (y[o] + h[o] / 2) * x.value!; }, 0) / s : y[i] + h[i] / 2; };
    if (t % 2 ? r < last : r) { const key = new Map(l.map((i) => [i, near(i)])); l.sort((a, b) => key.get(a)! - key.get(b)!); low = Math.max(low, place(l)); }
  });
  const X = (i: number) => rank[i] * step, pout = [...y], pin = [...y];
  const sorted = edges.map((e, i) => ({ e, i, a: idx.get(e.from)!, b: idx.get(e.to)! }));
  const ya = new Map<number, number>(), yb = new Map<number, number>();
  [...sorted].sort((p, q) => y[p.b] - y[q.b]).forEach(({ e, i, a }) => { ya.set(i, pout[a]); pout[a] += e.value! * k; });
  [...sorted].sort((p, q) => y[p.a] - y[q.a]).forEach(({ e, i, b }) => { yb.set(i, pin[b]); pin[b] += e.value! * k; });
  const hotE = focusOf(edges);
  sorted.forEach(({ e, i, a, b }) => {
    const x0 = X(a) + bw, x1 = X(b), m = (x0 + x1) / 2, t = e.value! * k, p = ya.get(i)!, q = yb.get(i)!, on = hotE(i) || hot(b);
    c.z(0).path(`M${x0} ${p}C${m} ${p} ${m} ${q} ${x1} ${q}V${q + t}C${m} ${q + t} ${m} ${p + t} ${x0} ${p + t}Z`, { fill: on ? "accent" : "ink", op: on ? 0.22 : 0.09, tip: `${nodes[a].label} → ${nodes[b].label}：${e.value}${c.b.unit ?? ""}` });
  });
  nodes.forEach((n, i) => {
    const on = hot(i), x = X(i), th = text(i), ty = y[i] + h[i] / 2 - th / 2, tx = x + bw + 6;
    c.z(1).box(x, y[i], bw, h[i], { fill: on ? "accent" : "ink", stroke: "none", r: 1 });
    const l = c.text(n.label, tx, ty, lw - 6 + (rank[i] < last ? 8 : 0), S.name, { path: ["nodes", i, "label"], tone: on ? "accent" : "ink" });
    c.text(`${show(Math.round(size[i] * 100) / 100)}${c.b.unit ?? ""}`, tx, ty + l, lw, S.tag, { tone: on ? "accent" : "muted" });
  });
  c.grow(low);
}
