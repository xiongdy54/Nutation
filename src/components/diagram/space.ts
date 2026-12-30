// v49.293 / D466：有空间位置的图（分解图、平面布置、报文结构）
// 立体部分用 2:1 平行投影：x 向右下、y 向左下、z 向上；光从左上来，左面亮、右面暗。
import type { DItem } from "../../lib/genui/diagram";
import { S, clamp, focusOf, heightOf, widthOf, wrap, type Canvas, type Pt, type Tone } from "./scene";

export function drawSpace(c: Canvas) {
  if (c.b.kind === "exploded") return exploded(c);
  if (c.b.kind === "plan") return plan(c);
  return packet(c);
}

// ---------- 报文 ----------
function packet(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), per = clamp(Math.round(c.b.per ?? 32), 4, 64), u = c.w / per, RH = 40;
  const ticks = c.w < 520 ? Math.max(1, per / 4) : Math.max(1, per / 8);
  for (let i = 0; i < per; i += ticks) c.text(String(Math.round(i)), Math.round(i) * u + 1, 0, 24, S.axis);
  c.text(String(per - 1), c.w - 22, 0, 22, S.axis, { align: "right" });
  let bit = 0, y = 19;
  const rest: { n: number; i: number }[] = [];
  items.forEach((it, i) => {
    const on = hot(i), look = { fill: (on ? "tint" : it.value ? "paper" : "fill2") as Tone, stroke: (on ? "accent" : "line") as Tone, r: 0, sw: on ? 1.3 : 1, dash: !it.value };
    const parts: [number, number, number, number][] = [];
    if (!it.value) { if (bit) { y += RH; bit = 0; } parts.push([0, y, c.w, RH]); y += RH; } // 长度不定
    else {
      let left = Math.round(it.value);
      while (left > 0) {
        if (!bit && left >= per) { const n = Math.floor(left / per), h = Math.min(n, 3) * RH; parts.push([0, y, c.w, h]); y += h; left -= n * per; continue; }
        const n = Math.min(left, per - bit);
        parts.push([bit * u, y, n * u, RH]);
        bit += n; left -= n;
        if (bit >= per) { bit = 0; y += RH; }
      }
    }
    parts.forEach(([x, yy, w, h]) => c.z(on ? 2 : 1).box(x + 0.5, yy + 0.5, w - (x + w > c.w - 1 ? 1 : 0), h, { ...look, tip: `${it.label}${it.value ? `：${it.value} bit` : ""}` }));
    const [x, yy, w, h] = parts.reduce((a, b) => (b[2] * b[3] > a[2] * a[3] ? b : a)), iw = w - 8, lines = wrap(it.label, iw, S.name);
    if (iw > 22 && lines.length <= 2 && lines.every((l) => widthOf(l, S.name) <= iw)) {
      const sub = it.tag ?? (it.value ? `${it.value} bit` : ""), two = lines.length === 1 && sub && widthOf(sub, S.tag) <= iw, th = lines.length * 18 + (two ? 14 : 0);
      c.text(it.label, x + 4, yy + (h - th) / 2, iw, S.name, { align: "center", path: ["items", i, "label"], tone: on ? "accent" : "ink" });
      if (two) c.text(sub, x + 4, yy + (h - th) / 2 + 17, iw, S.tag, { align: "center", tone: on ? "accent" : "soft", path: it.tag ? ["items", i, "tag"] : undefined });
      if (it.note) rest.push({ n: 0, i });
    } else { const n = rest.filter((r) => r.n).length + 1; rest.push({ n, i }); c.text(String(n), x, yy + h / 2 - 7.5, Math.max(w, 9), S.tag, { align: "center", tone: on ? "accent" : "ink" }); }
  });
  if (bit) y += RH;
  y += 12;
  // 写不下名称的字段编号，连同说明列在下面
  rest.forEach(({ n, i }) => {
    const it = items[i], on = hot(i), x = 24;
    c.text(n ? String(n) : "·", 0, y + 1.5, 18, S.tag, { tone: on ? "accent" : "soft", align: "center" });
    const lw = Math.min(widthOf(it.label, S.name) + 2, c.w * 0.4), a = c.text(it.label, x, y, lw, S.name, { path: n ? ["items", i, "label"] : undefined, tone: on ? "accent" : "ink" });
    const b = it.note ? c.text(it.note, x + lw + 10, y + 0.5, c.w - x - lw - 10, S.note, { path: ["items", i, "note"] }) : c.text(it.value ? `${it.value} bit` : "", x + lw + 10, y + 1.5, 60, S.tag);
    y += Math.max(a, b) + 5;
  });
  c.grow(y - 4);
}

// ---------- 立体 ----------
type P3 = [number, number, number];
interface Ctx { c: Canvas; ox: number; oy: number; k: number; on?: boolean; tip?: string }
const n1 = (v: number) => Math.round(v * 10) / 10;
const iso = (g: Ctx, [x, y, z]: P3): Pt => [g.ox + (x - y) * g.k, g.oy + ((x + y) / 2 - z) * g.k];
const poly = (g: Ctx, pts: P3[], close = true) => pts.map((p, i) => { const q = iso(g, p); return `${i ? "L" : "M"}${n1(q[0])} ${n1(q[1])}`; }).join("") + (close ? "Z" : "");
/** 圆角矩形的边界点；r 取半边长就是圆 */
function outline(x: number, y: number, w: number, d: number, r: number): Pt[] {
  const q = Math.min(r, w / 2, d / 2);
  if (q <= 0) return [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
  const n = q >= Math.min(w, d) / 2 - 0.01 ? 12 : 6, out: Pt[] = [];
  ([[x + w - q, y + q, -90], [x + w - q, y + d - q, 0], [x + q, y + d - q, 90], [x + q, y + q, 180]] as const).forEach(([cx, cy, a0]) => { for (let i = 0; i <= n; i++) { const a = ((a0 + (90 * i) / n) * Math.PI) / 180; out.push([cx + Math.cos(a) * q, cy + Math.sin(a) * q]); } });
  return out;
}
/** 任意外形的柱体：侧面分亮暗两块，再盖顶面 */
function solid(g: Ctx, foot: Pt[], z: number, t: number, o: { top?: Tone; topOp?: number } = {}) {
  const { c, on } = g, up = (p: Pt): P3 => [p[0], p[1], z + t], dn = (p: Pt): P3 => [p[0], p[1], z];
  const n = foot.length, sx = foot.map((p) => p[0] - p[1]), sy = foot.map((p) => p[0] + p[1]);
  const L = sx.indexOf(Math.min(...sx)), R = sx.indexOf(Math.max(...sx));
  const walk = (from: number, to: number, dir: 1 | -1) => { const out = [from]; for (let i = from; i !== to; ) { i = (i + dir + n) % n; out.push(i); } return out; };
  const a = walk(L, R, 1), b = walk(L, R, -1), mean = (l: number[]) => l.reduce((s, i) => s + sy[i], 0) / l.length, front = mean(a) > mean(b) ? a : b;
  if (t > 0) {
    const low = front.reduce((m, i, k) => (sy[i] > sy[front[m]] ? k : m), 0), wall = (l: number[]) => poly(g, [...l.map((i) => up(foot[i])), ...[...l].reverse().map((i) => dn(foot[i]))]);
    c.path(wall(front), { fill: "paper" });
    c.path(wall(front.slice(0, low + 1)), { fill: on ? "accent" : "ink", op: on ? 0.2 : 0.07, tip: g.tip });
    c.path(wall(front.slice(low)), { fill: on ? "accent" : "ink", op: on ? 0.36 : 0.18, tip: g.tip });
    if (n <= 8) c.path(poly(g, [up(foot[front[low]]), dn(foot[front[low]])], false), { stroke: on ? "accent" : "ink", sw: 0.8, op: 0.5 });
  }
  c.path(poly(g, foot.map(up)), { fill: "paper" });
  c.path(poly(g, foot.map(up)), { fill: o.top ?? (on ? "tint" : "paper"), op: o.topOp, stroke: o.topOp ? "none" : on ? "accent" : "line", sw: 0.8, tip: g.tip });
  const back = front === a ? b : a;
  c.path(poly(g, [...front.map((i) => dn(foot[i])), ...[...back].reverse().map((i) => up(foot[i]))]), { stroke: on ? "accent" : "ink", sw: 1.2 });
}
/** 外形凹凸的柱体（齿轮、十字）：朝前的侧面逐块画 */
function toothed(g: Ctx, foot: Pt[], z: number, t: number) {
  const { c, on } = g, n = foot.length;
  foot.map((p, i) => [p, foot[(i + 1) % n]] as const).filter(([p, q]) => (q[1] - p[1]) - (q[0] - p[0]) > 0).sort((a, b) => a[0][0] + a[0][1] + a[1][0] + a[1][1] - (b[0][0] + b[0][1] + b[1][0] + b[1][1])).forEach(([p, q]) => {
    const d = poly(g, [[...p, z + t], [...q, z + t], [...q, z], [...p, z]] as P3[]), right = q[1] - p[1] > -(q[0] - p[0]) && Math.abs(q[1] - p[1]) > Math.abs(q[0] - p[0]);
    c.path(d, { fill: "paper", stroke: on ? "accent" : "ink", sw: 0.8 });
    c.path(d, { fill: on ? "accent" : "ink", op: right ? 0.3 : 0.12 });
  });
  c.path(poly(g, foot.map((p) => [...p, z + t] as P3)), { fill: on ? "tint" : "paper", stroke: on ? "accent" : "ink", sw: 1.2 });
}
/** 顶面上的平面图形 */
const flat = (g: Ctx, x: number, y: number, w: number, d: number, z: number, r: number, o: { fill?: Tone; op?: number; stroke?: Tone; sw?: number; dash?: boolean } = {}) => g.c.path(poly(g, outline(x, y, w, d, r).map((p) => [...p, z] as P3)), { fill: o.fill, op: o.op, stroke: o.stroke ?? (o.fill && !o.stroke ? "none" : g.on ? "accent" : "line"), sw: o.sw ?? 0.8, dash: o.dash });
const seg = (g: Ctx, pts: P3[], o: { op?: number; sw?: number; dash?: boolean } = {}) => g.c.path(poly(g, pts, false), { stroke: g.on ? "accent" : "ink", op: o.op ?? 0.45, sw: o.sw ?? 0.8, dash: o.dash });
const prism = (g: Ctx, x: number, y: number, w: number, d: number, z: number, t: number, r = 0, o?: { top?: Tone; topOp?: number }) => solid(g, outline(x, y, w, d, r), z, t, o);

/** 零件库：外形尺寸（x 向、y 向、厚）与顶面细节。没有对上的外形用「slab」 */
interface Part { w: number; d: number; t: number; r?: number; draw: (g: Ctx, z: number) => void }
const part = (w: number, d: number, t: number, r: number, more?: (g: Ctx, z: number, x: number, y: number) => void): Part => ({ w, d, t, r, draw: (g, z) => { prism(g, -w / 2, -d / 2, w, d, z, t, r); more?.({ ...g }, z + t, -w / 2, -d / 2); } });
const gear = (R: number, r: number, teeth: number): Pt[] => Array.from({ length: teeth * 4 }, (_, i) => { const a = (((i >> 2) + [0.08, 0.2, 0.55, 0.67][i % 4]) / teeth) * Math.PI * 2, q = i % 4 === 1 || i % 4 === 2 ? R : r; return [Math.cos(a) * q, Math.sin(a) * q]; });
const PARTS: Record<string, Part> = {
  slab: part(170, 170, 14, 18),
  sheet: part(170, 170, 3, 6),
  screen: part(104, 200, 7, 16, (g, z, x, y) => { flat(g, x + 6, y + 6, 92, 188, z, 11, { fill: "ink", op: 0.1 }); flat(g, x + 6, y + 6, 92, 188, z, 11); flat(g, x + 40, y + 12, 24, 7, z, 3.5, { fill: "ink", op: 0.6 }); seg(g, [[x + 28, y + 160, z], [x + 80, y + 108, z]], { op: 0.18 }); seg(g, [[x + 28, y + 176, z], [x + 90, y + 114, z]], { op: 0.18 }); }),
  phone: part(104, 200, 11, 16, (g, z, x, y) => { flat(g, x + 5, y + 5, 94, 190, z, 12, { fill: "ink", op: 0.08 }); flat(g, x + 5, y + 5, 94, 190, z, 12); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) flat(g, x + 15 + i * 20, y + 34 + j * 26, 13, 13, z, 4); flat(g, x + 40, y + 11, 24, 7, z, 3.5, { fill: "ink", op: 0.6 }); flat(g, x + 13, y + 164, 78, 20, z, 7, { fill: "ink", op: 0.1 }); }),
  back: part(104, 200, 9, 16, (g, z, x, y) => { prism(g, x + 10, y + 10, 42, 42, z, 4, 11); [[20, 20], [20, 38], [38, 29]].forEach(([a, b]) => { flat(g, x + a - 6 + 2, y + b - 6 + 2, 12, 12, z + 4, 6, { fill: "ink", op: 0.55 }); flat(g, x + a - 6 + 2, y + b - 6 + 2, 12, 12, z + 4, 6); }); flat(g, x + 44, y + 92, 16, 16, z, 8); }),
  frame: part(104, 200, 14, 16, (g, z, x, y) => { flat(g, x + 6, y + 6, 92, 188, z, 11, { fill: "ink", op: 0.14 }); flat(g, x + 6, y + 6, 92, 188, z, 11); flat(g, x + 14, y + 58, 76, 122, z, 5, { dash: true }); }),
  board: part(104, 200, 5, 8, (g, z, x, y) => {
    for (let i = 0; i < 5; i++) seg(g, [[x + 14 + i * 7, y + 12, z], [x + 14 + i * 7, y + 74 - i * 5, z], [x + 60, y + 100 - i * 5, z]], { op: 0.3 });
    [[56, 18, 34, 34, 5], [16, 88, 30, 24, 4], [58, 76, 28, 40, 6], [18, 130, 44, 26, 4], [72, 134, 16, 16, 3], [20, 172, 12, 10, 3], [40, 172, 12, 10, 3], [60, 172, 26, 10, 3]].forEach(([a, b, w, d, t]) => { prism(g, x + a, y + b, w, d, z, t, 1.5); if (w > 24 && d > 24) flat(g, x + a + 5, y + b + 5, w - 10, d - 10, z + t, 1); });
  }),
  battery: part(84, 150, 11, 6, (g, z, x, y) => { flat(g, x + 7, y + 16, 70, 126, z, 4); seg(g, [[x + 42, y + 62, z], [x + 42, y + 84, z]], { sw: 1.4, op: 0.7 }); seg(g, [[x + 31, y + 73, z], [x + 53, y + 73, z]], { sw: 1.4, op: 0.7 }); seg(g, [[x + 34, y + 116, z], [x + 50, y + 116, z]], { sw: 1.4, op: 0.7 }); prism(g, x + 28, y + 3, 28, 8, z, 3, 1); }),
  keyboard: part(230, 92, 10, 8, (g, z, x, y) => { flat(g, x + 5, y + 5, 220, 82, z, 5, { fill: "ink", op: 0.08 }); KEYS(g, x, y, z, 6, 2.5); }),
  keycaps: { w: 230, d: 92, t: 9, draw: (g, z) => KEYS(g, -115, -46, z, 9, 2.5) },
  plate: part(230, 92, 4, 6, (g, z, x, y) => keyGrid((a, b, w) => flat(g, x + a + w / 2 - 4, y + b + 2.5, 8, 8, z, 1, { fill: "ink", op: 0.35 }))),
  switches: { w: 230, d: 92, t: 12, draw: (g, z) => keyGrid((a, b, w) => prism(g, -115 + a + w / 2 - 5, -46 + b + 1.5, 10, 10, z, 8, 1)) },
  chip: { w: 130, d: 130, t: 14, draw: (g, z) => { for (let i = 0; i < 7; i++) { prism(g, -70, -52 + i * 16, 6, 7, z, 3); prism(g, -52 + i * 16, -70, 7, 6, z, 3); } prism(g, -62, -62, 124, 124, z, 14, 4); flat(g, -46, -46, 92, 92, z + 14, 3); flat(g, -54, 44, 8, 8, z + 14, 4, { fill: "ink", op: 0.5 }); for (let i = 0; i < 7; i++) { prism(g, 62, -52 + i * 16, 8, 7, z, 3); prism(g, -52 + i * 16, 62, 7, 8, z, 3); } } },
  die: part(96, 96, 5, 1, (g, z, x, y) => { for (let i = 1; i < 6; i++) { seg(g, [[x + i * 16, y, z], [x + i * 16, y + 96, z]], { op: 0.25 }); seg(g, [[x, y + i * 16, z], [x + 96, y + i * 16, z]], { op: 0.25 }); } flat(g, x + 16, y + 16, 32, 48, z, 0, { fill: "ink", op: 0.12 }); flat(g, x + 64, y + 64, 16, 16, z, 0, { fill: "ink", op: 0.2 }); }),
  box: part(150, 150, 62, 2, (g, z, x, y) => { flat(g, x + 7, y + 7, 136, 136, z, 1, { fill: "ink", op: 0.16 }); flat(g, x + 7, y + 7, 136, 136, z, 1); }),
  lid: part(158, 158, 24, 2, (g, z, x, y) => { seg(g, [[x, y + 79, z], [x + 158, y + 79, z]], { op: 0.35 }); flat(g, x + 64, y + 64, 30, 30, z, 15); }),
  tray: part(140, 140, 14, 6, (g, z, x, y) => { flat(g, x + 14, y + 14, 54, 112, z, 9, { fill: "ink", op: 0.12 }); flat(g, x + 14, y + 14, 54, 112, z, 9); flat(g, x + 82, y + 14, 44, 44, z, 22, { fill: "ink", op: 0.12 }); flat(g, x + 82, y + 14, 44, 44, z, 22); flat(g, x + 82, y + 72, 44, 54, z, 8); }),
  cylinder: part(140, 140, 56, 70),
  disc: part(160, 160, 9, 80),
  ring: part(160, 160, 11, 80, (g, z) => { flat(g, -50, -50, 100, 100, z, 50, { fill: "ink", op: 0.16 }); flat(g, -50, -50, 100, 100, z, 50); }),
  lens: part(150, 150, 13, 75, (g, z) => { flat(g, -62, -62, 124, 124, z, 62); flat(g, -44, -44, 88, 88, z, 44, { fill: "ink", op: 0.07 }); seg(g, Array.from({ length: 9 }, (_, i) => { const a = Math.PI + (i / 8) * (Math.PI / 2.4); return [Math.cos(a) * 50, Math.sin(a) * 50, z] as P3; }), { sw: 1.6, op: 0.4 }); }),
  gear: { w: 160, d: 160, t: 14, r: 80, draw: (g, z) => { toothed(g, gear(80, 66, 14), z, 14); flat(g, -20, -20, 40, 40, z + 14, 20, { fill: "ink", op: 0.18 }); flat(g, -20, -20, 40, 40, z + 14, 20); flat(g, -48, -48, 96, 96, z + 14, 48); } },
  coil: part(130, 130, 34, 65, (g, z) => { for (let i = 1; i < 5; i++) seg(g, Array.from({ length: 19 }, (_, k) => { const a = -Math.PI / 4 + (k / 18) * Math.PI; return [Math.cos(a) * 65, Math.sin(a) * 65, z - i * 7] as P3; }), { op: 0.5 }); flat(g, -32, -32, 64, 64, z, 32, { fill: "ink", op: 0.16 }); flat(g, -32, -32, 64, 64, z, 32); }),
  fan: part(150, 150, 20, 10, (g, z) => { flat(g, -66, -66, 132, 132, z, 66, { fill: "ink", op: 0.1 }); flat(g, -66, -66, 132, 132, z, 66); for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2, p = (r: number, b: number): P3 => [Math.cos(a + b) * r, Math.sin(a + b) * r, z]; g.c.path(poly(g, [p(18, 0), p(40, 0.05), p(61, 0.3), p(61, 0.72), p(38, 0.5), p(18, 0.6)]), { fill: g.on ? "tint" : "paper", stroke: g.on ? "accent" : "line", sw: 0.8 }); } flat(g, -18, -18, 36, 36, z, 18, { fill: g.on ? "tint" : "paper", stroke: g.on ? "accent" : "ink" }); }),
  strata: part(170, 170, 34, 0, (g, z, x, y) => { for (let i = 0; i < 9; i++) seg(g, [[x + 8 + i * 18, y + 170, z - 8 - (i % 3) * 8], [x + 17 + i * 18, y + 170, z - 8 - (i % 3) * 8]], { op: 0.4 }); for (let i = 0; i < 9; i++) seg(g, [[x + 170, y + 8 + i * 18, z - 10 - ((i + 1) % 3) * 8], [x + 170, y + 17 + i * 18, z - 10 - ((i + 1) % 3) * 8]], { op: 0.45 }); })
};
function keyGrid(f: (x: number, y: number, w: number) => void) {
  for (let r = 0; r < 5; r++) {
    if (r === 4) { [[9, 18], [30, 18], [51, 100], [154, 18], [175, 18], [196, 25]].forEach(([a, w]) => f(a, 9 + r * 15, w)); continue; }
    let x = 9 + 0;
    for (let i = 0; x < 215; i++) { const w = i === 0 ? 12 + r * 4 : 12, end = x + w + 15 > 221; f(x, 9 + r * 15, end ? 221 - x : w); x += w + 3; if (end) break; }
  }
}
const KEYS = (g: Ctx, x: number, y: number, z: number, t: number, r: number) => keyGrid((a, b, w) => prism(g, x + a, y + b, w, 12.5, z, t, r));

/** 自上而下逐件拉开；名称在右侧一列，水平引线 */
function exploded(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), list = items.map((i) => PARTS[i.shape ?? ""] ?? PARTS.slab);
  const reach = (p: Part) => (p.w + p.d) / 2 - (p.r ?? 0) * 0.586; // 圆角让左右两端内收
  const span = Math.max(...list.map((p) => reach(p) * 2)), W = c.wide ? Math.min(380, c.w * 0.5) : c.w * 0.54, k = W / span, tx = W + 34, tw = c.w - tx;
  const big = Math.max(...list.map((p) => (p.w + p.d) / 2)), hs = items.map((it) => heightOf(it.label, tw, S.name) + (it.note ? heightOf(it.note, tw, S.note) : 0));
  let z = 0;
  const zs: number[] = [];
  for (let i = items.length - 1; i >= 0; i--) { zs[i] = z; z += list[i].t + Math.max(big * 0.56, 36, i ? ((hs[i] + hs[i - 1]) / 2 + 12) / k - (list[i].t + list[i - 1].t) / 2 : 0); }
  const top = zs[0] + list[0].t, oy = Math.max(((list[0].w + list[0].d) / 4 + top) * k, hs[0] / 2 + (zs[0] + list[0].t / 2) * k) + 3, g: Ctx = { c, ox: W / 2, oy, k };
  // 叠合方向的虚线：从最下一件的左右两端直到最上一件
  const low = list[list.length - 1], s = Math.min(reach(low), reach(list[0])), z0 = low.t / 2;
  c.z(0);
  [-1, 1].forEach((m) => { const x = g.ox + m * s * k * 0.99, off = 0; c.path(`M${n1(x)} ${n1(oy - z0 * k + off)}V${n1(oy - zs[0] * k)}`, { stroke: "ink", op: 0.35, sw: 0.8, dash: true }); });
  for (let i = items.length - 1; i >= 0; i--) {
    const p = list[i], on = hot(i), it = items[i];
    c.z(1);
    p.draw({ ...g, on, tip: it.label }, zs[i]);
    const y = oy - (zs[i] + p.t / 2) * k + ((p.w - p.d) / 4) * k, x = g.ox + reach(p) * k;
    c.z(2).dot(x, y, 2, { fill: on ? "accent" : "ink" });
    c.line(x + 6, y, tx - 7, y, { tone: on ? "accent" : "line", sw: 0.8 });
    const a = c.text(it.label, tx, y - hs[i] / 2, tw, S.name, { path: ["items", i, "label"], tone: on ? "accent" : "ink" });
    c.text(it.note, tx, y - hs[i] / 2 + a, tw, S.note, { path: ["items", i, "note"] });
  }
  // DOM 次序与数据一致，点中文字才能对上
  c.scene.labels.reverse();
  const order = (l: { path?: readonly (string | number)[] }) => Number(l.path?.[1] ?? 0) * 2 + (l.path?.[2] === "note" ? 1 : 0);
  c.scene.labels.sort((a, b) => order(a) - order(b));
  c.grow(oy + (low.w + low.d) / 4 * k + 4);
}

// ---------- 平面布置 ----------
interface Box { x: number; y: number; w: number; d: number; z: number; h: number; draw: (g: Ctx) => void }
const FLAT = new Set(["room", "zone", "road", "water", "lawn", "path", "plaza", "carpet"]);
const SIZE: Record<string, number> = { wall: 0.055, desk: 0.05, table: 0.05, counter: 0.065, sofa: 0.05, bed: 0.04, shelf: 0.13, rack: 0.13, cabinet: 0.09, car: 0.045, box: 0.06, stage: 0.03, machine: 0.09, tank: 0.12, tree: 0.1, tower: 0.42, house: 0.12, building: 0.18, chair: 0.035 };
function plan(c: Canvas) {
  const items = c.b.items!, hot = focusOf(items), x0 = Math.min(...items.map((i) => i.x!)), y0 = Math.min(...items.map((i) => i.y!));
  const X = Math.max(...items.map((i) => i.x! + i.w!)) - x0, Y = Math.max(...items.map((i) => i.y! + i.d!)) - y0, M = Math.max(X, Y) || 1, pad = M * 0.035, kind = (i: DItem) => i.shape ?? "building";
  const W = Math.min(c.w, c.wide ? 760 : 460), k = W / (X + Y + pad * 4), rooms = items.filter((i) => kind(i) === "room"), unit = M;
  const height = (i: DItem) => (i.size ? Math.min(i.size, M * 0.7) : (SIZE[kind(i)] ?? SIZE.building) * unit);
  const boxes: Box[] = [];
  const add = (x: number, y: number, w: number, d: number, z: number, h: number, on: boolean, tip: string | undefined, r = 0, more?: (g: Ctx) => void) => boxes.push({ x, y, w, d, z, h, draw: (g) => { const q = { ...g, on, tip }; prism(q, x, y, w, d, z, h, r); more?.(q); } });
  // 墙沿房间四边；门的位置断开，相邻房间共用的墙只画一次
  const T = M * 0.014, doors = items.filter((i) => kind(i) === "door"), seen = new Set<string>();
  rooms.forEach((r) => {
    const a = r.x! - x0, b = r.y! - y0, wall = SIZE.wall * unit;
    ([["h", b, a, r.w!], ["h", b + r.d!, a, r.w!], ["v", a, b, r.d!], ["v", a + r.w!, b, r.d!]] as const).forEach(([dir, at, from, len]) => {
      let runs: [number, number][] = [[from, from + len]];
      doors.forEach((q) => {
        const qa = dir === "h" ? q.x! - x0 : q.y! - y0, ql = dir === "h" ? q.w! : q.d!, pos = dir === "h" ? q.y! - y0 : q.x! - x0, pd = dir === "h" ? q.d! : q.w!;
        if (at < pos - T * 1.5 || at > pos + pd + T * 1.5 || ql < pd) return;
        runs = runs.flatMap(([s, e]) => (qa + ql <= s || qa >= e ? [[s, e]] : [[s, qa], [qa + ql, e]].filter(([p, z]) => z - p > T))) as [number, number][];
      });
      runs.forEach(([s, e]) => {
        const key = `${dir}${Math.round(at / T)}:${Math.round(s / T)}:${Math.round(e / T)}`;
        if (seen.has(key)) return;
        seen.add(key);
        if (dir === "h") add(s + T / 2, at - T / 2, e - s - T, T, 0, wall, false, undefined); else add(at - T / 2, s - T / 2, T, e - s + T, 0, wall, false, undefined);
      });
    });
  });
  items.forEach((it, i) => {
    const s = kind(it), x = it.x! - x0, y = it.y! - y0, w = it.w!, d = it.d!, h = height(it), on = hot(i), tip = it.label;
    if (FLAT.has(s) || s === "door") return;
    if (s === "tree") { const q = Math.min(w, d); boxes.push({ x, y, w: q, d: q, z: 0, h, draw: (g) => { const o = { ...g, on, tip }; prism(o, x + q * 0.42, y + q * 0.42, q * 0.16, q * 0.16, 0, h * 0.4, q * 0.08); prism(o, x + q * 0.08, y + q * 0.08, q * 0.84, q * 0.84, h * 0.4, h * 0.6, q * 0.42, on ? undefined : { top: "fill" }); } }); return; }
    if (s === "tank" || s === "round") return add(x, y, w, d, 0, h, on, tip, Math.min(w, d) / 2);
    if (s === "house") { boxes.push({ x, y, w, d, z: 0, h: h * 1.6, draw: (g) => {
      const o = { ...g, on, tip }, e = Math.min(w, d) * 0.06, H = h * 1.7;
      prism(o, x, y, w, d, 0, h);
      // 双坡屋顶，屋脊沿 x
      const P = (px: number, py: number, pz: number): P3 => [px, py, pz], m = y + d / 2, tone: Tone = on ? "accent" : "ink";
      const back = poly(o, [P(x - e, y - e, h), P(x + w + e, y - e, h), P(x + w + e, m, H), P(x - e, m, H)]), front = poly(o, [P(x - e, m, H), P(x + w + e, m, H), P(x + w + e, y + d + e, h), P(x - e, y + d + e, h)]), gable = poly(o, [P(x + w + e, y - e, h), P(x + w + e, m, H), P(x + w + e, y + d + e, h)]);
      g.c.path(back, { fill: "paper", stroke: tone, sw: 1 }); g.c.path(gable, { fill: "paper" }); g.c.path(gable, { fill: tone, op: on ? 0.36 : 0.2 }); g.c.path(gable, { stroke: tone, sw: 1 });
      g.c.path(front, { fill: on ? "tint" : "paper", stroke: tone, sw: 1.1 });
    } }); return; }
    add(x, y, w, d, 0, h, on, tip, s === "table" && Math.abs(w - d) < w * 0.1 ? w / 2 : s === "sofa" || s === "car" || s === "bed" ? Math.min(w, d) * 0.12 : 0, (g) => {
      const top = Math.min(w, d);
      if (s === "shelf" || s === "rack") { for (let q = 1; q < 4; q++) { seg(g, [[x, y + d, (h * q) / 4], [x + w, y + d, (h * q) / 4], [x + w, y, (h * q) / 4]]); } const n = Math.max(1, Math.round(w / (h * 1.1))); for (let q = 1; q < n; q++) seg(g, [[x + (w * q) / n, y + d, 0], [x + (w * q) / n, y + d, h]]); }
      else if (s === "building" || s === "tower") { const f = Math.max(2, Math.round(h / (M * 0.045))); for (let q = 1; q < f; q++) seg(g, [[x, y + d, (h * q) / f], [x + w, y + d, (h * q) / f], [x + w, y, (h * q) / f]], { op: 0.28 }); flat(g, x + top * 0.07, y + top * 0.07, w - top * 0.14, d - top * 0.14, h, 0); }
      else if (s === "bed") { flat(g, x + w * 0.1, y + d * 0.05, w * 0.8, d * 0.2, h, top * 0.06); seg(g, [[x, y + d * 0.35, h], [x + w, y + d * 0.35, h]]); }
      else if (s === "sofa") { prism(g, x, y, w, d * 0.3, h, h * 0.7, d * 0.08); seg(g, [[x + w / 2, y + d * 0.3, h], [x + w / 2, y + d, h]]); }
      else if (s === "car") prism(g, x + w * 0.2, y + d * 0.15, w * 0.55, d * 0.7, h, h * 0.7, top * 0.12);
      else if (s === "desk" || s === "counter") flat(g, x + top * 0.1, y + top * 0.1, w - top * 0.2, d - top * 0.2, h, 0);
    });
  });
  const tall = Math.max(0, ...boxes.map((b) => (b.z + b.h) - (b.x + b.y) / 2)), oy = (pad + tall) * k + 4, g: Ctx = { c, ox: c.w / 2 + ((Y - X) / 2) * k, oy, k };
  c.z(0);
  prism(g, -pad, -pad, X + pad * 2, Y + pad * 2, -M * 0.02, M * 0.02, M * 0.015, { top: "fill2" });
  items.forEach((it, i) => {
    const s = kind(it);
    if (!FLAT.has(s)) return;
    const q = { ...g, on: hot(i) }, x = it.x! - x0, y = it.y! - y0;
    flat(q, x, y, it.w!, it.d!, 0, s === "water" || s === "carpet" ? Math.min(it.w!, it.d!) * 0.2 : 0, { fill: hot(i) ? "tint" : s === "room" ? "paper" : s === "water" ? "c1" : "ink", op: hot(i) || s === "room" ? undefined : s === "water" ? 0.2 : s === "road" ? 0.13 : 0.06 });
    if (s === "zone" || s === "plaza") flat(q, x, y, it.w!, it.d!, 0, 0, { dash: s === "zone" });
    if (s === "road") seg(q, it.w! >= it.d! ? [[x, y + it.d! / 2, 0], [x + it.w!, y + it.d! / 2, 0]] : [[x + it.w! / 2, y, 0], [x + it.w! / 2, y + it.d!, 0]], { dash: true, op: 0.4 });
  });
  // 由后往前画：完全在后面的先画
  const e = M * 1e-6, sx = (b: Box): Pt => [b.x - b.y - b.d, b.x + b.w - b.y];
  const behind = (a: Box, b: Box) => a.x + a.w <= b.x + e || a.y + a.d <= b.y + e, wait = boxes.map((b, i) => boxes.flatMap((a, j) => { if (i === j) return []; const p = sx(a), q = sx(b); return p[0] < q[1] - e && q[0] < p[1] - e && behind(a, b) && !behind(b, a) ? [j] : []; }));
  const done = new Set<number>();
  c.z(1);
  while (done.size < boxes.length) {
    const free = boxes.map((_, i) => i).filter((i) => !done.has(i)), next = free.filter((i) => wait[i].every((j) => done.has(j)));
    const at = (next.length ? next : free).sort((a, b) => boxes[a].x + boxes[a].y - boxes[b].x - boxes[b].y)[0];
    boxes[at].draw(g); done.add(at);
  }
  // 名牌：有房间时只标房间与重点，家具的名称悬停可见
  const put: [number, number, number, number][] = [];
  items.forEach((it, i) => {
    const s = kind(it);
    if (s === "door" || s === "wall" || (rooms.length > 0 && s !== "room" && !it.key) || (s === "tree" && !it.key)) return;
    const [px, py] = iso(g, [it.x! - x0 + it.w! / 2, it.y! - y0 + it.d! / 2, FLAT.has(s) ? 0 : height(it)]), max = c.wide ? 150 : 104, w = Math.min(max, Math.max(widthOf(it.label, S.name), widthOf(it.note ?? "", S.tag))) + 14, h = heightOf(it.label, w - 14, S.name) + (it.note ? heightOf(it.note, w - 14, S.tag) : 0) + 8;
    const x = clamp(px - w / 2, 1, c.w - w - 1);
    const free = (yy: number) => put.every(([a, b, ww, hh]) => x + w + 3 < a || a + ww + 3 < x || yy + h + 3 < b || b + hh + 3 < yy);
    let y = py - h / 2;
    for (let q = 0; q < 40 && !free(y); q++) y = py - h / 2 + (q % 2 ? 1 : -1) * Math.ceil((q + 1) / 2) * 8;
    y = Math.max(1, y);
    put.push([x, y, w, h]);
    const on = hot(i);
    c.z(5).box(x, y, w, h, { fill: "paper", stroke: on ? "accent" : "rule", r: 3 });
    const a = c.text(it.label, x + 7, y + 4, w - 14, S.name, { align: "center", path: ["items", i, "label"], tone: on ? "accent" : "ink" });
    c.text(it.note, x + 7, y + 4 + a, w - 14, S.tag, { align: "center", path: ["items", i, "note"] });
  });
  c.grow(oy + ((X + Y) / 2 + pad + M * 0.02) * k + 3);
}
