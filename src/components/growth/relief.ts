// v49.300 / D473：把勋章的构图变成浮雕。茎是有厚度的圆条，交叉处真的一上一下；叶、花、石、数字按离边缘的远近隆起。
// 结果是两张场：A＝(离外形边缘, 茎的半宽, 离茎边缘, 离整幅图案)，B＝(离实物边缘, 实物种类, 茎的浮沉, 茎的走向)。单位都是画布的 200 分之一。
import type { Motif } from "./motif";
import type { Shape } from "./shape";
import { seed as seedPath, widthAt, type Vine } from "./stem";

export const N = 448;
const K = N / 200, FAR = 9;
/** num：图案里有数字，随底材变形时要收着，保证认得出 */
export interface Field { a: Float32Array; b: Float32Array; num: boolean }

/** 抗锯齿遮罩 → 有符号距离（内正外负），精度到亚像素 */
function distance(alpha: Uint8ClampedArray): Float32Array {
  const out = new Float64Array(N * N), inn = new Float64Array(N * N), INF = 1e20;
  for (let i = 0; i < N * N; i++) {
    const v = alpha[i * 4 + 3] / 255, d = 0.5 - v;
    out[i] = v >= 1 ? 0 : v <= 0 ? INF : Math.max(0, d) ** 2;
    inn[i] = v >= 1 ? INF : v <= 0 ? 0 : Math.max(0, -d) ** 2;
  }
  const f = new Float64Array(N), z = new Float64Array(N + 1), v = new Uint16Array(N);
  const pass = (g: Float64Array, o: number, step: number) => {
    v[0] = 0; z[0] = -INF; z[1] = INF; f[0] = g[o];
    for (let q = 1, k = 0; q < N; q++) {
      f[q] = g[o + q * step];
      let s = 0;
      do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    for (let q = 0, k = 0; q < N; q++) { while (z[k + 1] < q) k++; const r = v[k]; g[o + q * step] = f[r] + (q - r) * (q - r); }
  };
  for (const g of [out, inn]) { for (let x = 0; x < N; x++) pass(g, x, N); for (let y = 0; y < N; y++) pass(g, y * N, 1); }
  const r = new Float32Array(N * N);
  for (let i = 0; i < r.length; i++) r[i] = (Math.sqrt(inn[i]) - Math.sqrt(out[i])) / K;
  return soften(soften(r));
}
/** 距离场在斜边上有细小的棱，镜面会把它放大成毛刺；轻轻抹平 */
function soften(r: Float32Array): Float32Array {
  const t = new Float32Array(r.length), o = new Float32Array(r.length);
  for (let i = 0; i < r.length; i++) { const x = i % N; t[i] = (r[x ? i - 1 : i] + 2 * r[i] + r[x < N - 1 ? i + 1 : i]) / 4; }
  for (let i = 0; i < r.length; i++) o[i] = (t[i >= N ? i - N : i] + 2 * t[i] + t[i < r.length - N ? i + N : i]) / 4;
  return o;
}

let pad: CanvasRenderingContext2D | null = null;
function mask(draw: (c: CanvasRenderingContext2D) => void): Uint8ClampedArray {
  if (!pad) { const c = document.createElement("canvas"); c.width = c.height = N; pad = c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D; }
  pad.setTransform(1, 0, 0, 1, 0, 0); pad.clearRect(0, 0, N, N); pad.setTransform(K, 0, 0, K, 0, 0);
  pad.save(); draw(pad); pad.restore();
  return pad.getImageData(0, 0, N, N).data;
}

/** 实物种类写在红色通道里（是编号，不是配色）：1 点睛（叶、花瓣、接口、刻度） 2 主色（花心、数字、籽） 3 石 4 地平线 */
const code = (k: number) => `rgb(${k * 50} 0 0)`;
/** 一层一层由后往前放，每放一层先在四周刻出一道细缝，浮雕上才看得出谁压着谁 */
function layers(c: CanvasRenderingContext2D, list: [string, number][], gap: number): void {
  c.lineJoin = "round"; c.lineWidth = gap;
  for (const [q, k] of list) { const d = new Path2D(q); c.globalCompositeOperation = "destination-out"; c.stroke(d); c.globalCompositeOperation = "source-over"; c.fillStyle = code(k); c.fill(d); }
}
function things(c: CanvasRenderingContext2D, m: Motif): void {
  const fill = (d: string, k: number) => { c.fillStyle = code(k); c.fill(new Path2D(d)); };
  if (m.ground) {
    c.fillStyle = code(4);
    let x = m.ground.x0;
    const bar = (a: number, b: number) => { if (b - a > 2) { c.beginPath(); c.roundRect(a, (m.ground?.y ?? 0) - 0.8, b - a, 1.6, 0.8); c.fill(); } };
    for (const [g, h] of [...m.ground.gaps].sort((p, q) => p[0] - q[0])) { bar(x, g - h); x = Math.max(x, g + h); }
    bar(x, m.ground.x1);
  }
  for (const p of m.props) {
    c.save();
    if (p.k === "band") { c.translate(p.x, p.y); c.rotate((p.deg * Math.PI) / 180); c.fillStyle = code(1); for (const x of [-5.4, -1.5, 2.4]) { c.beginPath(); c.roundRect(x, -5, 3, 10, 1.4); c.fill(); } }
    else if (p.k === "mark") { c.fillStyle = code(1); for (let i = 0; i < 5; i++) for (const x of [54 + i * 5, 126 + i * 5]) { c.beginPath(); c.arc(x, p.y, 1.3, 0, 7); c.fill(); } }
    else if (p.k === "stone") { c.translate(p.x, p.y); fill("M-23 0C-24 -15 -13 -25 0 -24C16 -23 24 -12 23 0C21 8 -19 9 -23 0Z", 3); }
    else if (p.k === "leaf") { c.translate(p.x, p.y); c.rotate((p.deg * Math.PI) / 180); c.scale(p.s, p.s); fill(p.d, 1); }
    else if (p.k === "seed") { c.translate(p.x, p.y); c.rotate(-0.24); fill(seedPath(17), 1); }
    else if (p.k === "dots") for (const d of p.bands) fill(d, 2);
    else if (p.k === "num") { c.fillStyle = code(2); c.font = `600 ${p.n > 99 ? 23 : 28}px ${getComputedStyle(document.documentElement).getPropertyValue("--font-serif") || "serif"}`; c.textAlign = "center"; c.textBaseline = "alphabetic"; c.fillText(String(p.n), 100, p.n > 99 ? 107.6 : 109.4); }
    else if (p.k === "flower") { c.translate(p.x, p.y); c.rotate((p.deg * Math.PI) / 180); layers(c, p.petals.map((q) => [q.d, q.heart ? 2 : 1]), Math.min(2.2, 0.7 + p.r * 0.035)); }
    else if (p.k === "book") { c.translate(p.x, p.y); layers(c, p.sheets.map((d) => [d, 2]), 2); }
    c.restore();
  }
  if (!m.props.some((p) => p.k === "flower")) { c.save(); c.translate(m.tip.x, m.tip.y); c.rotate((m.tip.deg * Math.PI) / 180); c.scale(0.92, 0.92); fill(m.leaf ?? "", 1); c.restore(); }
}

export function fieldOf(m: Motif, shape: Shape, fat = 1.12): Field {
  const a = new Float32Array(N * N * 4), b = new Float32Array(N * N * 4);
  const px = mask((c) => things(c, m)), near = distance(px);
  for (let i = 0; i < N * N; i++) { a[i * 4] = shape.edge(((i % N) + 0.5) / K, (Math.floor(i / N) + 0.5) / K); a[i * 4 + 2] = -FAR; b[i * 4] = Math.max(-FAR, near[i]); b[i * 4 + 1] = Math.round(px[i * 4] / 50); }
  const top = new Float32Array(N * N);
  const lay = (v: Vine, from: number, to: number) => {
    const n = v.pts.length, dip = new Float32Array(n), w = Math.ceil(v.sw * 1.3);
    // 从下面穿过去的一段缓缓沉下去，再缓缓浮起来
    for (let i = 0; i < n; i++) { let q = 0; for (let j = -w; j <= w; j++) q += v.cover[Math.max(0, Math.min(n - 1, i + j))]; dip[i] = q / (2 * w + 1); }
    for (let i = 0; i < n - 1; i++) {
      const p = v.pts[i], q = v.pts[i + 1], u = p.s / v.L;
      if (u < from - 1e-6 || u > to) continue;
      const h0 = (v.sw * fat * widthAt(v, u)) / 2, h1 = (v.sw * fat * widthAt(v, q.s / v.L)) / 2, R = Math.max(h0, h1) + FAR;
      const dx = q.x - p.x, dy = q.y - p.y, l2 = dx * dx + dy * dy || 1, ang = Math.atan2(dy, dx);
      const x0 = Math.max(0, Math.floor((Math.min(p.x, q.x) - R) * K)), x1 = Math.min(N - 1, Math.ceil((Math.max(p.x, q.x) + R) * K));
      const y0 = Math.max(0, Math.floor((Math.min(p.y, q.y) - R) * K)), y1 = Math.min(N - 1, Math.ceil((Math.max(p.y, q.y) + R) * K));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const X = (x + 0.5) / K - p.x, Y = (y + 0.5) / K - p.y, t = Math.max(0, Math.min(1, (X * dx + Y * dy) / l2));
        const e2 = (X - dx * t) ** 2 + (Y - dy * t) ** 2, h = h0 + (h1 - h0) * t, k = (y * N + x) * 4, sd = h - Math.sqrt(e2);
        const sink = 1 - 0.62 * (dip[i] + (dip[i + 1] - dip[i]) * t), z = sd > 0 ? Math.sqrt(h * h - e2) * sink : 0;
        if (z > top[y * N + x] || (sd > a[k + 2] && top[y * N + x] === 0)) { top[y * N + x] = z; a[k + 1] = h; a[k + 2] = sd; b[k + 2] = sink; b[k + 3] = ang; }
      }
    }
  };
  for (const p of m.props) if (p.k === "pole") lay(p.v, 0, 1);
  for (const s of m.strands) lay(s.v, s.from ?? 0, s.to ?? 1);
  // 整幅图案的远近，供水波、等高、沙纹这类一圈圈荡开的材质使用
  for (let i = 0; i < N * N; i++) px[i * 4 + 3] = Math.max(b[i * 4 + 1] === 4 ? 0 : px[i * 4 + 3], (a[i * 4 + 2] * K + 0.5) * 255);
  const all = distance(px);
  for (let i = 0; i < N * N; i++) a[i * 4 + 3] = all[i];
  return { a, b, num: m.props.some((p) => p.k === "num") };
}
