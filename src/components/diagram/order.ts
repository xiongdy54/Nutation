// v49.293 / D466：有次序的图（步骤、时间线、线路、分层、金字塔、漏斗、甘特、体验历程）
import type { DItem } from "../../lib/genui/diagram";
import { smoothPath } from "../charts/kit";
import { S, clamp, focusOf, heightOf, show, widthOf, type Canvas, type Tone } from "./scene";

export function drawOrder(c: Canvas) {
  const n = c.b.items!.length, flat = c.wide && c.w >= 700;
  switch (c.b.kind) {
    case "steps": return flat && n <= 7 ? stepsRow(c) : steps(c);
    case "timeline": return flat && n <= 8 ? row(c, false) : timeline(c, false);
    case "route": return flat && n <= 10 ? row(c, true) : timeline(c, true);
    case "layers": return layers(c);
    case "pyramid": return pyramid(c);
    case "funnel": return funnel(c);
    case "gantt": return gantt(c);
    case "journey": return flat ? journeyRow(c) : journey(c);
  }
}
const two = (i: number) => String(i + 1).padStart(2, "0");
/** 名称 + 说明，返回高度 */
const words = (c: Canvas, it: DItem, i: number, x: number, y: number, w: number, on: boolean, align: "left" | "center" | "right" = "left") => {
  let h = c.text(it.label, x, y, w, S.name, { path: ["items", i, "label"], tone: on ? "accent" : "ink", align });
  if (it.tag) h += c.text(it.tag, x, y + h, w, S.tag, { path: ["items", i, "tag"], align, tone: "soft" });
  if (it.note) h += 1 + c.text(it.note, x, y + h + 1, w, S.note, { path: ["items", i, "note"], align });
  return h;
};
const wordsH = (it: DItem, w: number) => heightOf(it.label, w, S.name) + (it.tag ? heightOf(it.tag, w, S.tag) : 0) + (it.note ? 1 + heightOf(it.note, w, S.note) : 0);

function steps(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), R = 13;
  let y = 0;
  const ys = items.map((it, i) => {
    const on = hot(i), at = y + R + 1;
    c.z(2).dot(R + 1, at, R, { fill: on ? "tint" : "paper", stroke: on ? "accent" : "line", sw: 1.2 });
    c.text(two(i), 1, at - 7.5, R * 2, S.tag, { align: "center", tone: on ? "accent" : "ink" });
    y += Math.max(R * 2 + 14, words(c, it, i, R * 2 + 16, at - 9, c.w - R * 2 - 16, on) + 22);
    return at;
  });
  ys.slice(1).forEach((v, i) => c.z(0).line(R + 1, ys[i] + R + 3, R + 1, v - R - 3, { tone: "line", sw: 1.2 }));
  c.grow(y - 8);
}
function stepsRow(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), n = items.length, col = c.w / n, R = 20, cy = 52;
  items.forEach((it, i) => {
    const cx = (i + 0.5) * col, on = hot(i);
    c.z(0).path(`M${i * col} ${cy - 13}h${col}v26h${-col}Z`, { fill: on ? "tint" : i % 2 ? "fill" : "fill2" });
    if (on) { c.line(i * col, cy - 13, (i + 1) * col, cy - 13, { tone: "accent" }); c.line(i * col, cy + 13, (i + 1) * col, cy + 13, { tone: "accent" }); }
    c.z(1).line(cx, 18, cx, cy - R, { tone: on ? "accent" : "rule" });
    c.z(2).dot(cx, cy, R, { fill: "paper", stroke: on ? "accent" : "line", sw: 1.3 });
    c.text(two(i), cx - 16, cy - 9, 32, S.name, { align: "center", tone: on ? "accent" : "ink" });
    words(c, it, i, cx - col / 2 + 10, cy + R + 14, col - 20, on, "center");
  });
}

function timeline(c: Canvas, scaled: boolean) {
  const items = c.b.items!, hot = focusOf(items), time = (it: DItem) => (scaled ? `${show(it.value!)}${c.b.unit ?? ""}` : it.time);
  const left = clamp(Math.max(0, ...items.map((i) => widthOf(time(i) ?? "", S.tag))) + 2, 0, c.w * 0.3), X = left ? left + 16 : 6, tx = X + 16;
  const span = scaled ? Math.max(...items.map((i) => i.value!)) - Math.min(...items.map((i) => i.value!)) || 1 : 0;
  let y = 0;
  const ys: number[] = [];
  items.forEach((it, i) => {
    const on = hot(i), at = y + 9;
    ys.push(at);
    c.z(2).dot(X, at, on ? 5 : 4, { fill: on ? "accent" : scaled ? "paper" : "ink", stroke: on ? "accent" : scaled ? "ink" : "paper", sw: scaled ? 1.6 : 2 });
    c.text(time(it), 0, at - 7.5, left, S.tag, { align: "right", path: scaled ? undefined : ["items", i, "time"], tone: on ? "accent" : "muted" });
    const h = words(c, it, i, tx, at - 9, c.w - tx, on) + 18;
    const next = items[i + 1];
    y += scaled && next ? Math.max(h, (Math.abs(next.value! - it.value!) / span) * Math.min(420, items.length * 64)) : h;
  });
  c.z(0).line(X, ys[0], X, ys[ys.length - 1], { tone: scaled ? "ink" : "line", sw: scaled ? 2.4 : 1.2 });
  c.grow(y - 10);
}
function row(c: Canvas, scaled: boolean) {
  const items = c.b.items!, hot = focusOf(items), n = items.length;
  const lo = scaled ? Math.min(...items.map((i) => i.value!)) : 0, span = scaled ? Math.max(...items.map((i) => i.value!)) - lo || 1 : 1, side = 74;
  const xs = items.map((it, i) => (scaled ? side + ((it.value! - lo) / span) * (c.w - side * 2) : ((i + 0.5) * c.w) / n));
  // 上下交替：同一侧相邻两项之间的空当决定文字宽度
  const w = items.map((_, i) => clamp(Math.min(i > 1 ? xs[i] - xs[i - 2] : 400, i < n - 2 ? xs[i + 2] - xs[i] : 400, 2 * Math.min(xs[i], c.w - xs[i]) || 400) - 14, 60, 190));
  const full = (i: number) => wordsH(items[i], w[i]) + S.tag.lh;
  const up = Math.max(0, ...items.map((_, i) => (i % 2 ? 0 : full(i)))), cy = up + 34;
  c.z(0).line(0, cy, c.w, cy, { tone: scaled ? "ink" : "line", sw: scaled ? 2.4 : 1.2 });
  items.forEach((it, i) => {
    const on = hot(i), top = i % 2 === 0, h = full(i), x = xs[i], y = top ? cy - 26 - h : cy + 26;
    c.z(1).line(x, top ? cy - 22 : cy, x, top ? cy : cy + 22, { tone: on ? "accent" : "soft" });
    c.z(2).dot(x, cy, on ? 5.5 : 4.5, { fill: on ? "accent" : scaled ? "paper" : "ink", stroke: scaled ? (on ? "accent" : "ink") : "paper", sw: 1.8 });
    c.text(scaled ? `${show(it.value!)}${c.b.unit ?? ""}` : it.time, x - w[i] / 2, y, w[i], S.tag, { align: "center", path: scaled ? undefined : ["items", i, "time"], tone: on ? "accent" : "soft" });
    words(c, it, i, x - w[i] / 2, y + S.tag.lh, w[i], on, "center");
  });
}

function layers(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), n = items.length, wide = c.w >= 560;
  const tag = Math.max(...items.map((it, i) => widthOf(it.tag ?? `L${n - i}`, S.tag))) + 26;
  let y = c.text(c.b.y?.hi && `↑ ${c.b.y.hi}`, 0, 0, c.w, S.tag, { max: 1 }) + (c.b.y?.hi ? 6 : 0);
  items.forEach((it, i) => {
    const on = hot(i), nw = wide ? c.w * 0.42 : 0, tw = c.w - tag - 14 - nw;
    const h = heightOf(it.label, tw, S.name) + (!wide && it.note ? 1 + heightOf(it.note, tw, S.note) : 0), full = Math.max(h, wide && it.note ? heightOf(it.note, nw - 14, S.note) : 0) + 22;
    c.z(on ? 1 : 0).box(0.5, y, c.w - 1, full, { fill: on ? "tint" : i % 2 ? "fill2" : "paper", stroke: on ? "accent" : "rule", r: 0, sw: on ? 1.3 : 1 });
    c.text(it.tag ?? `L${n - i}`, 13, y + full / 2 - 7.5, tag - 16, S.tag, { path: it.tag ? ["items", i, "tag"] : undefined, tone: on ? "accent" : "soft", max: 1 });
    const lh = c.text(it.label, tag, y + (full - h) / 2, tw, S.name, { path: ["items", i, "label"], tone: on ? "accent" : "ink" });
    if (it.note) { if (wide) { const nh = heightOf(it.note, nw - 14, S.note); c.text(it.note, c.w - nw, y + (full - nh) / 2, nw - 14, S.note, { path: ["items", i, "note"], align: "right" }); } else c.text(it.note, tag, y + (full - h) / 2 + lh + 1, tw, S.note, { path: ["items", i, "note"] }); }
    y += full;
  });
  if (c.b.y?.lo) y += 6 + c.text(`↓ ${c.b.y.lo}`, 0, y + 6, c.w, S.tag, { max: 1 });
  c.grow(y);
}

/** 塔身在左、文字在右，层再窄也写得下 */
function pyramid(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), n = items.length, base = c.w * (c.wide ? 0.46 : 0.42), tx = base + 26, tw = c.w - tx;
  const hs = items.map((it) => Math.max(38, wordsH(it, tw) + 16)), H = hs.reduce((a, b) => a + b, 0), half = (y: number) => (base / 2) * (y / H);
  let y = 0;
  items.forEach((it, i) => {
    const on = hot(i), a = half(y), b = half(y + hs[i]), cx = base / 2, my = y + hs[i] / 2;
    c.z(on ? 1 : 0).path(`M${cx - a} ${y}L${cx + a} ${y}L${cx + b} ${y + hs[i]}L${cx - b} ${y + hs[i]}Z`, { fill: on ? "tint" : i % 2 ? "fill" : "fill2", stroke: on ? "accent" : "line", sw: on ? 1.4 : 1 });
    c.z(0).line(cx + half(my) + 4, my, tx - 8, my, { tone: on ? "accent" : "rule", dash: on ? undefined : "2 3" });
    if (i || n < 3) c.text(it.time ?? String(n - i), cx - 20, my - 7.5 + (i ? 0 : 6), 40, S.tag, { align: "center", tone: on ? "accent" : "soft" });
    words(c, it, i, tx, my - wordsH(it, tw) / 2, tw, on);
    y += hs[i];
  });
  c.grow(H);
}
function funnel(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), max = Math.max(...items.map((i) => i.value!)) || 1;
  const left = clamp(Math.max(...items.map((i) => widthOf(i.label, S.name))) + 14, 60, c.w * 0.34), pct = 52, room = c.w - left - pct, cx = left + room / 2;
  // 相邻两级落差最大处作为重点
  const loss = items.map((it, i) => (i ? 1 - it.value! / (items[i - 1].value || 1) : 0)), worst = items.some((i) => i.key) ? -1 : loss.indexOf(Math.max(...loss));
  let y = 0;
  items.forEach((it, i) => {
    const h = Math.max(42, wordsH(it, left - 14) + 12), on = hot(i) || i === worst, w = Math.max(3, (it.value! / max) * room);
    c.z(1).box(cx - w / 2, y, w, h, { fill: on ? "tint" : "fill", stroke: on ? "accent" : "line", r: 3 });
    words(c, it, i, 0, y + (h - wordsH(it, left - 14)) / 2, left - 14, on, "right");
    const s = `${show(it.value!)}${c.b.unit ?? ""}`, vw = widthOf(s, S.name) + 2;
    const inside = vw < w - 8;
    c.text(s, inside ? cx - vw / 2 : cx + w / 2 + 7, y + h / 2 - 9, vw, S.name, { tone: on ? "accent" : "ink" });
    const next = items[i + 1];
    if (next) {
      const nw = Math.max(3, (next.value! / max) * room);
      c.z(0).path(`M${cx - w / 2} ${y + h}L${cx + w / 2} ${y + h}L${cx + nw / 2} ${y + h + 20}L${cx - nw / 2} ${y + h + 20}Z`, { fill: "fill2" });
      const p = it.value ? Math.round((next.value! / it.value) * 1000) / 10 : 0;
      c.text(`↓ ${p}%`, c.w - pct + 4, y + h + 2.5, pct - 4, S.tag, { align: "right", tone: i + 1 === worst ? "accent" : "soft" });
    }
    y += h + (next ? 20 : 0);
  });
  c.grow(y);
}

function gantt(c: Canvas) {
  const items = c.b.items!, cols = c.b.labels!, hot = focusOf(items), n = Math.max(cols.length, ...items.map((i) => Math.ceil(i.end!)));
  const left = clamp(Math.max(...items.map((i) => widthOf(i.label, S.name))) + 14, 70, c.w * (c.wide ? 0.26 : 0.34)), cw = (c.w - left) / n;
  const every = Math.max(1, Math.ceil((Math.max(...cols.map((l) => widthOf(l, S.tag))) + 6) / cw));
  cols.forEach((l, i) => { if (i % every === 0) c.text(l, left + i * cw, 0, cw * every - 2, S.tag, { path: ["labels", i], align: every > 1 ? "left" : "center", max: 1 }); });
  let y = 26, group: string | undefined;
  const top = y - 4;
  items.forEach((it, i) => {
    if (it.in && it.in !== group) { group = it.in; y += 6; y += c.text(it.in, 0, y, c.w, S.tag, { tone: "soft", path: undefined, bg: "paper" }) + 2; c.z(0).line(0, y, c.w, y, { tone: "rule" }); y += 4; }
    const on = hot(i), h = Math.max(30, heightOf(it.label, left - 12, S.name) + 12), x = left + it.start! * cw, w = (it.end! - it.start!) * cw;
    c.text(it.label, 0, y + (h - heightOf(it.label, left - 12, S.name)) / 2, left - 12, S.name, { path: ["items", i, "label"], tone: on ? "accent" : "ink" });
    if (w < 2) c.z(2).path(`M${x} ${y + h / 2 - 7}l7 7l-7 7l-7 -7Z`, { fill: on ? "accent" : "ink" }); // 里程碑
    else c.z(2).box(x + 1, y + h / 2 - 9, w - 2, 18, { fill: on ? "tint" : "fill", stroke: on ? "accent" : "line", r: 3 });
    if (it.note) { const nw = widthOf(it.note, S.tag) + 2; if (w >= nw + 10) c.text(it.note, x + 6, y + h / 2 - 7.5, w - 12, S.tag, { path: ["items", i, "note"], align: "center", tone: on ? "accent" : "muted" }); else if (x + w + nw + 6 < c.w) c.text(it.note, x + w + 6, y + h / 2 - 7.5, nw, S.tag, { path: ["items", i, "note"], bg: "paper" }); else if (x - nw - 6 > left) c.text(it.note, x - nw - 6, y + h / 2 - 7.5, nw, S.tag, { path: ["items", i, "note"], bg: "paper", align: "right" }); }
    y += h;
  });
  for (let i = 0; i <= n; i++) c.z(0).line(left + i * cw, top, left + i * cw, y, { tone: "rule", dash: i ? "2 3" : undefined });
  c.grow(y + 2);
}

const MOOD = ["−", "＋"];
function journey(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), vals = items.map((i) => i.value!), m = Math.max(1, ...vals.map(Math.abs)), pw = 84, X = (v: number) => 10 + ((v + m) / (2 * m)) * (pw - 20), tx = pw + 16;
  const low = vals.indexOf(Math.min(...vals));
  MOOD.forEach((s, i) => c.text(s, i ? pw - 16 : 4, 0, 12, S.tag, { align: "center" }));
  let y = 24;
  const pts = items.map((it, i) => {
    const on = hot(i) || (!items.some((q) => q.key) && i === low), at = y + 9;
    c.z(0).line(0, at, pw, at, { tone: "rule" });
    y += Math.max(44, words(c, it, i, tx, y, c.w - tx, on) + 18);
    return { p: [X(it.value!), at] as [number, number], on };
  });
  c.z(0).line(X(0), 20, X(0), y - 12, { tone: "rule", dash: true });
  let d = `M${pts[0].p[0]} ${pts[0].p[1]}`;
  pts.slice(1).forEach(({ p }, i) => { const q = pts[i].p, k = (p[1] - q[1]) / 2; d += `C${q[0]} ${q[1] + k} ${p[0]} ${p[1] - k} ${p[0]} ${p[1]}`; });
  c.z(1).path(d, { stroke: "line", sw: 1.6 });
  pts.forEach(({ p, on }) => c.z(2).dot(p[0], p[1], on ? 5.5 : 4.5, { fill: on ? "accent" : "ink", stroke: "paper", sw: 1.8 }));
  c.grow(y - 8);
}
function journeyRow(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), n = items.length, vals = items.map((i) => i.value!), m = Math.max(1, ...vals.map(Math.abs)), col = (c.w - 24) / n, H = 130, Y = (v: number) => 12 + (1 - (v + m) / (2 * m)) * (H - 24);
  const low = vals.indexOf(Math.min(...vals));
  [m, 0, -m].forEach((v) => { c.z(0).line(24, Y(v), c.w, Y(v), { tone: "rule", dash: v === 0 }); });
  c.text(MOOD[1], 0, Y(m) - 8, 14, S.tag); c.text(MOOD[0], 0, Y(-m) - 8, 14, S.tag);
  const x = (i: number) => 24 + (i + 0.5) * col, pts = vals.map((v, i) => [x(i), Y(v)] as [number, number]);
  c.z(1).path(smoothPath(pts), { stroke: "line", sw: 1.8 });
  items.forEach((it, i) => {
    const on = hot(i) || (!items.some((q) => q.key) && i === low), tone: Tone = on ? "accent" : "ink";
    c.z(2).dot(...pts[i], on ? 6 : 5, { fill: tone, stroke: "paper", sw: 2 });
    words(c, it, i, x(i) - col / 2 + 8, H + 12, col - 16, on, "center");
  });
}
