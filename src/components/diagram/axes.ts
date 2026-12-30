// v49.293 / D466：带坐标的图（柱、线、瀑布、斜率、名次、哑铃、山脊、河流、箱线、散点、气泡、蜂群、象限、演化）
import type { DAxis } from "../../lib/genui/diagram";
import type { FieldPath } from "../../lib/genui/fields";
import { getLocale, t } from "../../lib/i18n";
import { smoothPath } from "../charts/kit";
import { S, clamp, focusOf, heightOf, show, widthOf, type Canvas, type TextStyle, type Tone } from "./scene";

export const HUES: Tone[] = ["accent", "c1", "c2", "c3", "c4", "c5", "soft", "ink"];
/** 有重点的系列用强调色，其余按次序取色；只有一组时用强调色 */
export function seriesTones(c: Canvas): Tone[] {
  const list = c.b.series!, lead = Math.max(0, list.findIndex((s) => s.key));
  let k = 1;
  return list.map((_, i) => (i === lead ? "accent" : HUES[k++ % HUES.length]));
}
const seriesLegend = (c: Canvas, tones: Tone[], line = false) => {
  if (c.b.series!.length > 1) c.b.series!.forEach((s, i) => c.scene.legend.push({ tone: tones[i], label: s.name, line }));
};
export function ticks(lo: number, hi: number, want = 4): number[] {
  const span = hi - lo || Math.abs(hi) || 1, raw = span / want, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  const out: number[] = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; v < hi + step * 0.999; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}
const brief = (v: number) => (Math.abs(v) >= 1e4 ? new Intl.NumberFormat(getLocale(), { notation: "compact", maximumFractionDigits: 1 }).format(v) : String(v));

export function drawAxes(c: Canvas) {
  switch (c.b.kind) {
    case "bar": return bars(c);
    case "line": return lines(c);
    case "waterfall": return waterfall(c);
    case "slope": return slope(c);
    case "bump": return bump(c);
    case "dumbbell": return dumbbell(c);
    case "ridgeline": return ridge(c);
    case "stream": return stream(c);
    case "box": return boxes(c);
    case "beeswarm": return swarm(c);
    case "quadrant": return quadrant(c);
    case "wardley": return wardley(c);
    default: return scatter(c);
  }
}

/** 左侧刻度与横线；返回纵向换算 */
function frame(c: Canvas, lo: number, hi: number, top: number, h: number) {
  const ts = ticks(lo, hi), a = ts[0], b = ts[ts.length - 1];
  const left = Math.ceil(Math.max(...ts.map((v) => widthOf(brief(v), S.axis)))) + 10;
  const y = (v: number) => top + h - ((v - a) / (b - a || 1)) * h;
  if (c.b.unit) c.text(c.b.unit, 0, top - 24, c.w, S.axis, { path: ["unit"], max: 1 });
  ts.forEach((v) => {
    c.z(0).line(left, y(v), c.w, y(v), { tone: v === 0 || (a > 0 && v === a) ? "line" : "rule" });
    c.text(brief(v), 0, y(v) - 7.5, left - 8, S.axis, { align: "right" });
  });
  return { left, y, ts };
}
/** 横轴文字：放得下就平排，放不下隔几个写一个 */
function xLabels(c: Canvas, list: string[], x: (i: number) => number, band: number, y: number) {
  const st = S.tag;
  const wrapped = band >= 38 && list.every((l) => heightOf(l, band - 6, st) <= st.lh * 2 && Math.max(...l.split(/\s+/).map((s) => (/^[\x00-\x7f]+$/.test(s) ? widthOf(s, st) : 0))) <= band - 6);
  const wide = Math.max(...list.map((l) => widthOf(l, st))) + 10;
  const every = wrapped ? 1 : Math.max(1, Math.ceil(wide / band));
  let h = 0;
  list.forEach((l, i) => {
    if (i % every && i !== list.length - 1) return;
    if (every > 1 && i !== list.length - 1 && list.length - 1 - i < every) return;
    const w = Math.min(wrapped ? band - 4 : wide, widthOf(l, st) + 2), cx = clamp(x(i), w / 2, c.w - w / 2);
    h = Math.max(h, c.text(l, cx - w / 2, y, w, st, { align: "center", path: ["labels", i], tone: "ink" }));
  });
  return h;
}

function bars(c: Canvas) {
  const { labels = [], series = [] } = c.b;
  const tones = seriesTones(c), n = labels.length, m = series.length;
  const all = series.flatMap((s) => s.values), lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const best = m === 1 && n > 2 ? series[0].values.indexOf(Math.max(...series[0].values)) : -1;
  const look = (s: number, i: number): { fill: Tone; stroke: Tone } => (m === 1 ? (best < 0 || i === best ? { fill: "tint", stroke: "accent" } : { fill: "fill", stroke: "line" }) : { fill: tones[s], stroke: "none" });
  const words = Math.max(...labels.map((l) => widthOf(l, S.tag)));
  const band = (c.w - 44) / n;
  seriesLegend(c, tones);
  if (lo >= 0 && (words > band * 1.7 || (n > 8 && words > band))) {
    // 名称长：横着画，名称写在左边
    const left = Math.min(Math.max(...labels.map((l) => widthOf(l, S.body))) + 12, c.w * 0.36), vw = Math.max(...all.map((v) => widthOf(show(v), S.tag))) + 12;
    const bh = m === 1 ? 18 : 12;
    let y = 0;
    if (c.b.unit) y += c.text(c.b.unit, left, 0, c.w - left, S.axis, { path: ["unit"] }) + 6;
    const top = y;
    labels.forEach((l, i) => {
      const lh = heightOf(l, left - 12, S.body), h = Math.max(lh, m * (bh + 3) - 3);
      c.text(l, 0, y + (h - lh) / 2, left - 12, S.body, { align: "right", path: ["labels", i], tone: i === best ? "accent" : "ink" });
      series.forEach((s, k) => {
        const w = Math.max(1.5, (s.values[i] / hi) * (c.w - left - vw)), by = y + (h - (m * (bh + 3) - 3)) / 2 + k * (bh + 3);
        c.z(1).box(left, by, w, bh, { ...look(k, i), r: 2 });
        c.text(show(s.values[i]), left + w + 6, by + (bh - 15) / 2, vw, S.tag, { path: ["series", k, "values", i], tone: i === best ? "accent" : "muted" });
      });
      y += h + 12;
    });
    c.z(2).line(left, top - 4, left, y - 8, { tone: "line" });
    return;
  }
  const top = c.b.unit ? 38 : 18, H = c.wide ? 260 : 180;
  const f = frame(c, lo, hi, top, H), bw = (c.w - f.left) / n;
  const w = Math.min((bw * (m > 1 ? 0.78 : 0.62)) / m, 54);
  const X = (i: number) => f.left + (i + 0.5) * bw;
  series.forEach((s, k) => s.values.forEach((v, i) => {
    const x = X(i) - (w * m) / 2 + k * w, y0 = f.y(Math.max(v, 0)), h = Math.max(1, Math.abs(f.y(v) - f.y(0)));
    c.z(1).box(x + (m > 1 ? 1 : 0), y0, w - (m > 1 ? 2 : 0), h, { ...look(k, i), r: 2, tip: `${s.name ? s.name + " · " : ""}${labels[i]}：${v}${c.b.unit ?? ""}` });
    const vw = widthOf(show(v), S.tag) + 2;
    if (vw <= (m > 1 ? w + 2 : bw - 2)) c.text(show(v), x + w / 2 - vw / 2, v < 0 ? y0 + h + 2 : y0 - 17, vw, S.tag, { align: "center", path: ["series", k, "values", i], tone: i === best ? "accent" : "muted", bg: "paper" });
  }));
  c.grow(top + H + 8 + xLabels(c, labels, X, bw, top + H + (lo < 0 ? 22 : 8)) + (lo < 0 ? 14 : 0));
}

function lines(c: Canvas) {
  const { labels = [], series = [] } = c.b;
  const tones = seriesTones(c), n = labels.length, all = series.flatMap((s) => s.values);
  const min = Math.min(...all), max = Math.max(...all);
  const lo = min >= 0 && min < (max - min) * 1.5 ? 0 : min, H = c.wide ? 260 : 180, top = c.b.unit ? 38 : 18;
  const f = frame(c, lo, max, top, H);
  const x = (i: number) => f.left + 10 + (i * (c.w - f.left - 24)) / Math.max(1, n - 1);
  const base = top + H, floor = lo < 0 && max > 0 ? f.y(0) : base;
  const lead = tones.indexOf("accent");
  [...series.keys()].sort((a) => (a === lead ? 1 : -1)).forEach((k) => {
    const v = series[k].values, pts = v.map((q, i) => [x(i), f.y(q)] as [number, number]);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("");
    if (k === lead) c.z(1).path(`${d}L${x(n - 1)} ${floor}L${x(0)} ${floor}Z`, { fill: "accent", op: 0.08 });
    c.z(2).path(d, { stroke: tones[k], sw: k === lead ? 2 : 1.4 });
    pts.forEach((p, i) => { if (n <= 16) c.z(3).dot(p[0], p[1], k === lead ? 3.2 : 2.2, { fill: k === lead ? "paper" : tones[k], stroke: tones[k], sw: 1.6, tip: `${series[k].name ? series[k].name + " · " : ""}${labels[i]}：${v[i]}${c.b.unit ?? ""}` }); });
    if (series.length === 1) v.forEach((q, i) => {
      const w = widthOf(show(q), S.tag) + 2;
      const peak = (i === 0 || v[i - 1] <= q) && (i === n - 1 || v[i + 1] <= q), dip = (i === 0 || v[i - 1] >= q) && (i === n - 1 || v[i + 1] >= q);
      if ((c.w - f.left) / n < w + 4 && !(i === 0 || i === n - 1 || q === max || q === min)) return;
      const below = dip && !peak && f.y(q) + 22 < base;
      c.text(show(q), clamp(pts[i][0] - w / 2, f.left + 2, c.w - w), below ? pts[i][1] + 6 : pts[i][1] - 21, w, S.tag, { align: "center", path: ["series", 0, "values", i], tone: q === max ? "accent" : "muted" });
    });
  });
  seriesLegend(c, tones, true);
  c.grow(base + 8 + xLabels(c, labels, x, (c.w - f.left) / n, base + 8));
}

function waterfall(c: Canvas) {
  const { labels = [], series = [], totals = [0, labels.length - 1] } = c.b;
  const v = series[0].values, n = v.length;
  let run = 0;
  const bar = v.map((q, i) => { if (totals.includes(i)) { run = q; return [0, q]; } const a = run; run += q; return [a, run]; });
  const big = v.reduce((b, q, i) => (totals.includes(i) ? b : b < 0 || Math.abs(q) > Math.abs(v[b]) ? i : b), -1);
  const top = c.b.unit ? 38 : 18, H = c.wide ? 260 : 190;
  const f = frame(c, Math.min(0, ...bar.flat()), Math.max(...bar.flat()), top, H), bw = (c.w - f.left) / n, w = Math.min(bw * 0.68, 60);
  const X = (i: number) => f.left + (i + 0.5) * bw;
  bar.forEach(([a, b], i) => {
    const total = totals.includes(i), on = i === big, y0 = f.y(Math.max(a, b)), h = Math.max(1.5, Math.abs(f.y(a) - f.y(b)));
    c.z(1).box(X(i) - w / 2, y0, w, h, { fill: on ? "tint" : total ? "fill" : v[i] >= 0 ? "fill2" : "paper", stroke: on ? "accent" : total ? "ink" : "line", dash: !total && v[i] < 0 && !on, r: 2 });
    if (i < n - 1) c.z(0).line(X(i) + w / 2, f.y(b), X(i + 1) - w / 2, f.y(b), { tone: "soft", dash: "2 3" });
    const s = `${!total && v[i] > 0 ? "+" : ""}${show(v[i])}`, tw = widthOf(s, S.tag) + 2;
    c.text(s, X(i) - tw / 2, !total && v[i] < 0 ? y0 + h + 2 : y0 - 17, tw, S.tag, { align: "center", path: ["series", 0, "values", i], tone: on ? "accent" : "ink", bg: "paper" });
  });
  c.grow(top + H + 8 + xLabels(c, labels, X, bw, top + H + 8));
}

/** 两端名称避让：按数值排好后至少隔一行 */
const spread = (ys: number[], gap: number, lo: number, hi: number): number[] => {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  let prev = -Infinity;
  const out: number[] = [];
  order.forEach(([y, i]) => { prev = Math.max(y, prev + gap, lo); out[i] = prev; });
  let next = hi;
  [...order].reverse().forEach(([, i]) => { out[i] = Math.min(out[i], next); next = out[i] - gap; });
  return out;
};
function slope(c: Canvas) {
  const { labels = [], series = [] } = c.b, hot = focusOf(series);
  const all = series.flatMap((s) => s.values), lo = Math.min(...all), hi = Math.max(...all);
  const side = clamp(Math.max(...series.map((s) => widthOf(`${s.name} ${show(s.values[1])}`, S.body))) + 14, 70, c.w * 0.36);
  const H = Math.max(c.wide ? 280 : 200, series.length * 24), top = 34, y = (v: number) => top + H - ((v - lo) / (hi - lo || 1)) * H;
  const xs = [side, c.w - side];
  xs.forEach((x, i) => { c.z(0).line(x, top - 8, x, top + H + 8, { tone: "rule" }); c.text(labels[i], x - 70, 0, 140, S.name, { align: "center", path: ["labels", i] }); });
  const L = spread(series.map((s) => y(s.values[0])), 20, top, top + H), R = spread(series.map((s) => y(s.values[1])), 20, top, top + H);
  series.forEach((s, i) => {
    const on = hot(i), tone: Tone = on ? "accent" : "line";
    c.z(on ? 2 : 1).line(xs[0], y(s.values[0]), xs[1], y(s.values[1]), { tone, sw: on ? 2 : 1.2 });
    [0, 1].forEach((k) => c.z(3).dot(xs[k], y(s.values[k]), on ? 4 : 3, { fill: tone, stroke: "paper", sw: 1.5 }));
    c.text(show(s.values[0]), 0, L[i] - 9, side - 9, S.body, { align: "right", path: ["series", i, "values", 0], tone: on ? "accent" : "muted" });
    const vw = widthOf(show(s.values[1]), S.body) + 1;
    c.text(show(s.values[1]), xs[1] + 9, R[i] - 9, vw, S.body, { path: ["series", i, "values", 1], tone: on ? "accent" : "muted" });
    c.text(s.name, xs[1] + 15 + vw, R[i] - 9, side - 15 - vw, on ? S.name : S.body, { path: ["series", i, "name"], tone: on ? "accent" : "ink", max: 1 });
  });
  c.grow(top + H + 12);
}
function bump(c: Canvas) {
  const { labels = [], series = [] } = c.b, hot = focusOf(series), n = labels.length;
  const most = Math.max(...series.flatMap((s) => s.values)), row = 32;
  const side = clamp(Math.max(...series.map((s) => widthOf(s.name, S.name))) + 20, 50, c.w * 0.34);
  const x = (i: number) => 14 + (i * (c.w - side - 14 - 14)) / Math.max(1, n - 1), y = (v: number) => 36 + (v - 1) * row;
  xLabels(c, labels, x, (c.w - side) / n, 0);
  series.forEach((s, k) => {
    const on = hot(k), tone: Tone = on ? "accent" : "line", pts = s.values.map((v, i) => [x(i), y(v)]);
    let d = `M${pts[0][0]} ${pts[0][1]}`;
    pts.slice(1).forEach((p, i) => { const q = pts[i], m = (p[0] + q[0]) / 2; d += `C${m} ${q[1]} ${m} ${p[1]} ${p[0]} ${p[1]}`; });
    c.z(on ? 2 : 1).path(d, { stroke: tone, sw: on ? 2.4 : 1.4, op: on ? 1 : 0.6 });
    pts.forEach((p, i) => { c.z(3).dot(p[0], p[1], 10, { fill: on ? "tint" : "paper", stroke: tone, sw: 1.2 }); c.text(String(s.values[i]), p[0] - 10, p[1] - 7.5, 20, S.tag, { align: "center", path: ["series", k, "values", i], tone: on ? "accent" : "muted" }); });
    c.text(s.name, x(n - 1) + 17, y(s.values[n - 1]) - 9, side - 17, S.name, { path: ["series", k, "name"], tone: on ? "accent" : "ink", max: 1 });
  });
  c.grow(y(most) + 14);
}
function dumbbell(c: Canvas) {
  const { labels = [], series = [] } = c.b, [a, b] = series, all = [...a.values, ...b.values];
  const left = Math.min(Math.max(...labels.map((l) => widthOf(l, S.body))) + 14, c.w * 0.34);
  const ts = ticks(Math.min(...all), Math.max(...all)), lo = ts[0], hi = ts[ts.length - 1];
  const x0 = left + 22, x = (v: number) => x0 + ((v - lo) / (hi - lo || 1)) * (c.w - x0 - 24);
  let y = 4;
  const top = y;
  const gaps = a.values.map((v, i) => Math.abs(v - b.values[i])), big = gaps.indexOf(Math.max(...gaps));
  labels.forEach((l, i) => {
    const h = Math.max(38, heightOf(l, left - 14, S.body) + 8), cy = y + h / 2, on = i === big;
    c.text(l, 0, cy - heightOf(l, left - 14, S.body) / 2, left - 14, S.body, { align: "right", path: ["labels", i], tone: on ? "accent" : "ink" });
    const p = x(a.values[i]), q = x(b.values[i]);
    c.z(1).line(p, cy + 4, q, cy + 4, { tone: on ? "accent" : "soft", sw: 2.5, op: on ? 0.8 : 0.45 });
    c.z(2).dot(p, cy + 4, 5, { fill: "paper", stroke: on ? "accent" : "line", sw: 1.8 });
    c.dot(q, cy + 4, 5, { fill: on ? "accent" : "ink" });
    [[p, a.values[i], 0], [q, b.values[i], 1]].forEach(([px, v, k]) => {
      const w = widthOf(show(v), S.tag) + 2, other = k ? p : q, near = Math.abs(p - q) < w + 4;
      const tx = near ? (px < other || (px === other && !k) ? px - w - 2 : px + 2) : px - w / 2;
      c.text(show(v), tx, cy - 17, w, S.tag, { align: "center", path: ["series", k, "values", i], tone: on ? "accent" : "muted", bg: "paper" });
    });
    y += h;
  });
  ts.forEach((v) => { c.z(0).line(x(v), top, x(v), y + 4, { tone: "rule" }); c.text(brief(v), x(v) - 25, y + 6, 50, S.axis, { align: "center" }); });
  c.scene.legend.push({ tone: "paper", stroke: "line", label: a.name }, { tone: "ink", label: b.name });
  c.grow(y + 24);
}
function ridge(c: Canvas) {
  const { labels = [], series = [] } = c.b, hot = focusOf(series);
  const left = Math.min(Math.max(...series.map((s) => widthOf(s.name, S.body))) + 14, c.w * 0.32), n = labels.length;
  const x = (i: number) => left + (i * (c.w - left - 6)) / Math.max(1, n - 1), max = Math.max(...series.flatMap((s) => s.values)) || 1, amp = 46, row = 34;
  series.forEach((s, k) => {
    const base = amp + 8 + k * row, on = hot(k), pts = s.values.map((v, i) => [x(i), base - (v / max) * amp] as [number, number]), d = smoothPath(pts);
    c.z(k * 2).path(`${d}L${x(n - 1)} ${base}L${x(0)} ${base}Z`, { fill: "paper" });
    c.path(`${d}L${x(n - 1)} ${base}L${x(0)} ${base}Z`, { fill: on ? "accent" : "ink", op: on ? 0.22 : 0.08 });
    c.z(k * 2 + 1).path(d, { stroke: on ? "accent" : "line", sw: on ? 1.8 : 1.2 });
    c.line(left, base, c.w, base, { tone: "rule" });
    c.text(s.name, 0, base - 15, left - 12, S.body, { align: "right", path: ["series", k, "name"], tone: on ? "accent" : "ink", max: 1 });
  });
  const end = amp + 8 + (series.length - 1) * row;
  c.grow(end + 8 + xLabels(c, labels, x, (c.w - left) / n, end + 8));
}
function stream(c: Canvas) {
  const { labels = [], series = [] } = c.b, tones = seriesTones(c), n = labels.length;
  const sums = labels.map((_, i) => series.reduce((s, q) => s + Math.max(0, q.values[i]), 0)), max = Math.max(...sums) || 1, H = c.wide ? 240 : 180;
  const x = (i: number) => 8 + (i * (c.w - 16)) / Math.max(1, n - 1);
  let base = sums.map((s) => H / 2 - (s / max / 2) * H);
  series.forEach((s, k) => {
    const top = base, bot = base.map((b, i) => b + (Math.max(0, s.values[i]) / max) * H);
    const up = smoothPath(top.map((v, i) => [x(i), v])), dn = smoothPath(bot.map((v, i) => [x(i), v] as [number, number]).reverse());
    c.z(1).path(`${up}L${dn.slice(1)}Z`, { fill: tones[k], stroke: "paper", sw: 1.5, op: tones[k] === "accent" ? 0.85 : 0.5 });
    base = bot;
  });
  labels.forEach((_, i) => c.z(0).line(x(i), 0, x(i), H, { tone: "rule", dash: "2 4" }));
  series.forEach((s, i) => c.scene.legend.push({ tone: tones[i], label: s.name }));
  c.grow(H + 10 + xLabels(c, labels, x, c.w / n, H + 10));
}
function boxes(c: Canvas) {
  const { labels = [], series = [] } = c.b, all = series.flatMap((s) => s.values);
  const left = Math.min(Math.max(...labels.map((l) => widthOf(l, S.body))) + 14, c.w * 0.32), ts = ticks(Math.min(...all), Math.max(...all)), lo = ts[0], hi = ts[ts.length - 1];
  const x = (v: number) => left + 10 + ((v - lo) / (hi - lo || 1)) * (c.w - left - 26), row = 52;
  const med = series[2].values, best = med.indexOf(Math.max(...med)), H = labels.length * row;
  ts.forEach((v) => { c.z(0).line(x(v), 0, x(v), H, { tone: "rule" }); c.text(brief(v), x(v) - 25, H + 6, 50, S.axis, { align: "center" }); });
  labels.forEach((l, i) => {
    const q = series.map((s) => s.values[i]), cy = i * row + row / 2 + 6, on = i === best, tone: Tone = on ? "accent" : "line";
    c.text(l, 0, cy - heightOf(l, left - 12, S.body) / 2, left - 12, S.body, { align: "right", path: ["labels", i], tone: on ? "accent" : "ink" });
    c.z(1).line(x(q[0]), cy, x(q[1]), cy, { tone }); c.line(x(q[3]), cy, x(q[4]), cy, { tone });
    [q[0], q[4]].forEach((v) => c.line(x(v), cy - 6, x(v), cy + 6, { tone }));
    c.z(2).box(x(q[1]), cy - 11, Math.max(2, x(q[3]) - x(q[1])), 22, { fill: on ? "tint" : "fill", stroke: tone, r: 2 });
    c.z(3).line(x(q[2]), cy - 11, x(q[2]), cy + 11, { tone: on ? "accent" : "ink", sw: 2.2 });
    const w = widthOf(show(q[2]), S.tag) + 2;
    c.text(show(q[2]), x(q[2]) - w / 2, cy - 28, w, S.tag, { align: "center", path: ["series", 2, "values", i], tone: on ? "accent" : "ink", bg: "paper" });
  });
  c.grow(H + 24 + (c.b.unit ? c.text(c.b.unit, left, H + 22, c.w - left, S.axis, { align: "center", path: ["unit"] }) : 0));
}

// ---------- 点图 ----------
type Box = { l: number; t: number; r: number; b: number };
/** 点旁文字：右、左、上、下依次试，不压别的点和文字；都放不下就只留点（悬停可看） */
function tagPoints(c: Canvas, pts: { x: number; y: number; r: number; label: string; path: FieldPath; on: boolean; must?: boolean }[], area: Box, taken: Box[] = [], bg?: Tone) {
  const used: Box[] = [...taken, ...pts.map((p) => ({ l: p.x - p.r, t: p.y - p.r, r: p.x + p.r, b: p.y + p.r }))];
  const order = pts.map((p, i) => ({ p, i })).sort((a, b) => Number(b.p.on) - Number(a.p.on));
  order.forEach(({ p, i }) => {
    const st = p.on ? S.name : S.body, w = Math.min(widthOf(p.label, st) + 1, 120), h = heightOf(p.label, w, st), g = p.r + 5;
    const spots: [number, number, "left" | "right" | "center"][] = [[p.x + g, p.y - h / 2, "left"], [p.x - g - w, p.y - h / 2, "right"], [p.x - w / 2, p.y - g - h + 2, "center"], [p.x - w / 2, p.y + g - 2, "center"], [p.x + g - 3, p.y - g - h + 6, "left"], [p.x + g - 3, p.y + g - 6, "left"], [p.x - g - w + 3, p.y - g - h + 6, "right"], [p.x - g - w + 3, p.y + g - 6, "right"]];
    const free = spots.find(([x, y]) => x >= area.l && x + w <= area.r && y >= area.t && y + h <= area.b && !used.some((u, k) => k !== taken.length + i && x < u.r + 2 && x + w > u.l - 2 && y < u.b && y + h > u.t));
    if (!free) return;
    c.text(p.label, free[0], free[1], w, st, { path: p.path, align: free[2], tone: p.on ? "accent" : "ink", bg });
    used.push({ l: free[0], t: free[1], r: free[0] + w, b: free[1] + h });
  });
}
const axisName = (a?: DAxis) => a?.label;
function scatter(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), bubble = c.b.kind === "bubble";
  const xs = items.map((i) => i.x!), ys = items.map((i) => i.y!), H = c.wide ? 340 : 240;
  const groups = [...new Set(items.map((i) => i.in).filter((g): g is string => !!g))];
  const top = axisName(c.b.y) ? 24 : 8;
  if (axisName(c.b.y)) c.text(`↑ ${axisName(c.b.y)}`, 0, 0, c.w, S.tag, { max: 1 });
  const pad = (v: number[]) => { const lo = Math.min(...v), hi = Math.max(...v), s = hi - lo || Math.abs(hi) || 1; return [lo >= 0 && lo < s ? 0 : lo - s * 0.05, hi + s * 0.04]; };
  const [xl, xh] = pad(xs), [yl, yh] = pad(ys), ty = ticks(yl, yh), tx = ticks(xl, xh);
  const left = Math.max(...ty.map((v) => widthOf(brief(v), S.axis))) + 10, y0 = ty[0], y1 = ty[ty.length - 1], x0 = tx[0], x1 = tx[tx.length - 1];
  const m = bubble ? (c.wide ? 30 : 22) : 0; // 气泡不压到刻度
  const X = (v: number) => left + m + ((v - x0) / (x1 - x0)) * (c.w - left - 12 - m), Y = (v: number) => top + H - m - ((v - y0) / (y1 - y0)) * (H - m);
  if (m) { c.z(0).line(left, top, left, top + H, { tone: "line" }); c.line(left, top + H, c.w - 12, top + H, { tone: "line" }); }
  ty.forEach((v, i) => { c.z(0).line(left, Y(v), c.w - 12, Y(v), { tone: i || m ? "rule" : "line" }); c.text(brief(v), 0, Y(v) - 7.5, left - 8, S.axis, { align: "right" }); });
  const every = Math.ceil((Math.max(...tx.map((v) => widthOf(brief(v), S.axis))) + 12) / ((c.w - left) / tx.length));
  tx.forEach((v, i) => { c.z(0).line(X(v), top, X(v), top + H, { tone: i || m ? "rule" : "line" }); if (i % every === 0) c.text(brief(v), X(v) - 24, top + H + 5, 48, S.axis, { align: "center" }); });
  const big = Math.max(1e-9, ...items.map((i) => i.size ?? 0));
  const pts = items.map((it, i) => {
    const on = hot(i), g = it.in ? groups.indexOf(it.in) : -1, tone: Tone = on ? "accent" : g >= 0 ? HUES[(g % 5) + 1] : "line", r = bubble ? 5 + Math.sqrt((it.size ?? 0) / big) * (c.wide ? 30 : 20) : on ? 5 : 4;
    c.z(on ? 3 : 2).dot(X(it.x!), Y(it.y!), r, { fill: tone, op: bubble ? 0.28 : 0.85, tip: `${it.label}（${it.x}，${it.y}${it.size !== undefined ? `，${it.size}` : ""}）` });
    if (bubble) c.dot(X(it.x!), Y(it.y!), r, { fill: "none", stroke: tone, sw: 1.3 });
    return { x: X(it.x!), y: Y(it.y!), r, label: it.label, path: ["items", i, "label"] as FieldPath, on };
  });
  tagPoints(c, pts, { l: left + 2, t: top - 4, r: c.w, b: top + H - 1 }, [], "paper");
  groups.forEach((g, i) => c.scene.legend.push({ tone: HUES[(i % 5) + 1], label: g }));
  c.text(axisName(c.b.x) && `${axisName(c.b.x)} →`, left, top + H + 24, c.w - left - 12, S.tag, { align: "right", max: 1 });
  c.grow(top + H + 24);
}
function swarm(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), groups = [...new Set(items.map((i) => i.in ?? ""))];
  const left = groups.some(Boolean) ? Math.min(Math.max(...groups.map((g) => widthOf(g, S.body))) + 14, c.w * 0.3) : 4;
  const xs = items.map((i) => i.x!), ts = ticks(Math.min(...xs), Math.max(...xs)), lo = ts[0], hi = ts[ts.length - 1], X = (v: number) => left + 8 + ((v - lo) / (hi - lo || 1)) * (c.w - left - 24), r = 5;
  let y = 0;
  const lines: number[] = [];
  groups.forEach((g) => {
    const mine = items.map((it, i) => ({ it, i })).filter(({ it }) => (it.in ?? "") === g).sort((a, b) => a.it.x! - b.it.x!), put: [number, number][] = [];
    const at = mine.map(({ it }) => { const x = X(it.x!); let k = 0, dy = 0; while (put.some(([px, py]) => Math.hypot(px - x, py - dy) < r * 2 + 1.5)) { k++; dy = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 5.5; } put.push([x, dy]); return [x, dy] as const; });
    const half = Math.max(16, ...at.map(([, d]) => Math.abs(d))) + r + 14, cy = y + half;
    c.z(0).line(left, cy, c.w, cy, { tone: "rule" });
    if (g) c.text(g, 0, cy - 9, left - 12, S.body, { align: "right", max: 1 });
    const pts = mine.map(({ it, i }, k) => { const on = hot(i); c.z(1).dot(at[k][0], cy + at[k][1], r, { fill: on ? "accent" : "soft", op: on ? 1 : 0.7, tip: `${it.label}：${it.x}${c.b.unit ?? ""}` }); return { x: at[k][0], y: cy + at[k][1], r, label: it.label, path: ["items", i, "label"] as FieldPath, on }; });
    tagPoints(c, items.length > 12 ? pts.filter((p) => p.on) : pts, { l: left, t: y, r: c.w, b: y + half * 2 }, []);
    y += half * 2;
    lines.push(cy);
  });
  ts.forEach((v) => { c.z(0).line(X(v), 0, X(v), y, { tone: "rule", dash: "2 4" }); c.text(brief(v), X(v) - 24, y + 4, 48, S.axis, { align: "center" }); });
  c.text([axisName(c.b.x), c.b.unit].filter(Boolean).join(" · ") || undefined, left, y + 22, c.w - left, S.tag, { align: "right" });
  c.grow(y + 22);
}
/** 位置是相对判断：0–100，写成 0–1 或 0–10 也认 */
const scaleOf = (items: { x?: number; y?: number }[]) => { const m = Math.max(...items.flatMap((i) => [i.x!, i.y!])); return m <= 1 ? 1 : m <= 10 ? 10 : Math.max(100, m); };
function quadrant(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), { x, y, corners = [] } = c.b;
  const H = clamp(c.w * 0.86, 260, 460), top = y?.hi || y?.label ? 22 : 4, w = c.w;
  const scale = scaleOf(items);
  const X = (v: number) => 14 + (v / scale) * (w - 28), Y = (v: number) => top + H - 12 - (v / scale) * (H - 24), cx = w / 2, cy = top + H / 2;
  const lead = items.findIndex((i) => i.key);
  if (lead >= 0) { const r = items[lead].x! >= scale / 2, u = items[lead].y! >= scale / 2; c.z(0).path(`M${r ? cx : 0} ${u ? top : cy}h${cx}v${H / 2}h${-cx}Z`, { fill: "tint", op: 0.6 }); }
  c.z(1).wire([[cx, top + H], [cx, top]], { tone: "line" }); c.wire([[0, cy], [w, cy]], { tone: "line" });
  c.text(y?.hi ?? y?.label, 0, 0, w, S.tag, { align: "center", path: y?.hi ? ["y", "hi"] : ["y", "label"], max: 1 });
  c.text(y?.lo, 0, top + H + 4, w, S.tag, { align: "center", path: ["y", "lo"], max: 1 });
  const taken: Box[] = [{ l: cx - 3, t: top, r: cx + 3, b: top + H }, { l: 0, t: cy - 2, r: w, b: cy + 2 }];
  const put = (s: string | undefined, bx: number, by: number, align: "left" | "right", path: FieldPath, st: TextStyle = S.tag, tone: Tone = "soft") => {
    if (!s) return;
    const tw = Math.min(widthOf(s, st) + 1, w / 2 - 20), lx = align === "left" ? bx : bx - tw, h = c.text(s, lx, by, tw, st, { align, path, tone });
    taken.push({ l: lx - 4, t: by - 2, r: lx + tw + 4, b: by + h + 2 });
  };
  // 次序：左上、右上、左下、右下
  put(corners[0], 8, top + 7, "left", ["corners", 0], S.name, "muted"); put(corners[1], w - 8, top + 7, "right", ["corners", 1], S.name, "muted");
  put(corners[2], 8, top + H - 25, "left", ["corners", 2], S.name, "muted"); put(corners[3], w - 8, top + H - 25, "right", ["corners", 3], S.name, "muted");
  put(x?.lo, 2, cy + 4, "left", ["x", "lo"]); put(x?.hi ?? x?.label, w - 2, cy + 4, "right", x?.hi ? ["x", "hi"] : ["x", "label"]);
  const pts = items.map((it, i) => { const on = hot(i); c.z(2).dot(X(it.x!), Y(it.y!), on ? 5.5 : 4, { fill: on ? "accent" : "ink", stroke: "paper", sw: 1.5, tip: it.note }); return { x: X(it.x!), y: Y(it.y!), r: on ? 5.5 : 4, label: it.label, path: ["items", i, "label"] as FieldPath, on }; });
  tagPoints(c, pts, { l: 0, t: top, r: w, b: top + H }, taken);
  c.grow(top + H + (y?.lo ? 22 : 2));
}
function wardley(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), stages = c.b.cols?.length ? c.b.cols : [t("初创"), t("定制"), t("成品"), t("日用")];
  const k = scaleOf(items), H = clamp(c.w * 0.8, 280, 440), top = 24, X = (v: number) => 10 + (v / k) * (c.w - 20), Y = (v: number) => top + 10 + (1 - v / k) * (H - 20);
  c.text(`↑ ${c.b.y?.label ?? c.b.y?.hi ?? t("离用户近")}`, 0, 0, c.w, S.tag, { max: 1 });
  c.z(0).line(0, top + H, c.w, top + H, { tone: "line" }); c.line(0.5, top, 0.5, top + H, { tone: "line" });
  stages.forEach((s, i) => { const sw = c.w / stages.length; if (i) c.z(0).line(i * sw, top, i * sw, top + H, { tone: "rule", dash: true }); c.text(s, i * sw, top + H + 6, sw, S.tag, { align: "center", path: c.b.cols ? ["cols", i] : undefined }); });
  const at = new Map(items.map((i) => [i.id!, i]));
  c.b.edges?.forEach((e) => { const a = at.get(e.from), b = at.get(e.to); if (a && b) c.z(1).line(X(a.x!), Y(a.y!), X(b.x!), Y(b.y!), { tone: "soft", sw: 1.1 }); });
  const pts = items.map((it, i) => {
    const on = hot(i), px = X(it.x!), py = Y(it.y!);
    if (it.end !== undefined && it.end > it.x!) c.z(1).wire([[px, py], [X(Math.min(k * 0.98, it.end)), py]], { tone: "accent", dash: true });
    c.z(2).dot(px, py, 5, { fill: "paper", stroke: on ? "accent" : "ink", sw: 1.6, tip: it.note });
    return { x: px, y: py, r: 5, label: it.label, path: ["items", i, "label"] as FieldPath, on };
  });
  const near: Box[] = (c.b.edges ?? []).flatMap((e) => { const a = at.get(e.from), b = at.get(e.to); return a && b ? Array.from({ length: 12 }, (_, k) => { const f = (k + 0.5) / 12, x = X(a.x! + (b.x! - a.x!) * f), y = Y(a.y! + (b.y! - a.y!) * f); return { l: x - 2, t: y - 2, r: x + 2, b: y + 2 }; }) : []; });
  tagPoints(c, pts, { l: 4, t: top, r: c.w, b: top + H }, near, "paper");
  c.grow(top + H + 24);
}
