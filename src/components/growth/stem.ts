// v49.299 / D472：「回旋生长的茎」的线条。
// 不直接画圈，而是给出曲率沿弧长怎样变化，再积分成线：曲率处处连续，所以没有折角，也没有忽然变硬的转弯。
// 规则：自下而上长，根粗梢细；后长出的一段在前，旧线在交叉处断开。
import { f } from "./medalArt";

export type XY = [number, number];
export interface P { x: number; y: number; s: number; w: number }
export interface Vine { pts: P[]; sw: number; cover: Uint8Array; L: number; taper: number }
export interface Run { d: string; a: number; b: number }

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const ease = (t: number) => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); };
/** 一次转弯里已转过的比例：缓缓进弯、匀速绕、缓缓出弯 */
const turn = (t: number) => clamp(t, 0, 1) * 0.5 + ease(t) * 0.5;

export function resample(src: [number, number, number?][], step = 1): P[] {
  const s = [0];
  for (let i = 1; i < src.length; i++) s.push(s[i - 1] + Math.hypot(src[i][0] - src[i - 1][0], src[i][1] - src[i - 1][1]));
  const L = s[s.length - 1], out: P[] = [];
  const n = Math.max(2, Math.round(L / step));
  for (let k = 0, j = 0; k <= n; k++) {
    const q = (L * k) / n;
    while (j < src.length - 2 && s[j + 1] < q) j++;
    const a = src[j], b = src[j + 1] ?? a, u = s[j + 1] > s[j] ? clamp((q - s[j]) / (s[j + 1] - s[j]), 0, 1) : 0;
    out.push({ x: lerp(a[0], b[0], u), y: lerp(a[1], b[1], u), s: q, w: lerp(a[2] ?? 0, b[2] ?? 0, u) });
  }
  return out;
}

/** 三次贝塞尔取点 */
export function bez(a: XY, b: XY, c: XY, d: XY, n = 60): XY[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, m = 1 - t;
    const g = (k: 0 | 1) => m * m * m * a[k] + 3 * m * m * t * b[k] + 3 * m * t * t * c[k] + t * t * t * d[k];
    return [g(0), g(1)] as XY;
  });
}

/** 从朝向积分出线；heading 是偏离竖直向上的角度，向右为正 */
function trace(L: number, heading: (s: number) => number, w?: (s: number) => number): P[] {
  const n = Math.max(40, Math.round(L * 2)), ds = L / n, raw: [number, number, number][] = [[0, 0, w?.(0) ?? 0]];
  let x = 0, y = 0;
  for (let i = 0; i < n; i++) { const h = heading((i + 0.5) * ds); x += Math.sin(h) * ds; y -= Math.cos(h) * ds; raw.push([x, y, w?.((i + 1) * ds) ?? 0]); }
  return resample(raw, 1);
}

export interface GrowOpt {
  /** 自下而上每一圈的半径 */
  loops: number[];
  hand?: 1 | -1;
  /** 破土后长多少；两圈之间隔几个半径；最后一圈之后长多少 */
  lead?: number; gap?: number; tail?: number;
  /** 起始朝向、收尾朝向（弧度，顺着绕行方向为正） */
  from?: number; to?: number;
  /** 每一圈的绕向，缺省全都顺着 hand */
  turns?: (1 | -1)[];
}
/** 一株茎：起身、绕圈、舒展出去。整株朝同一方向弯，圈与圈之间留出一圈的身位 */
export function grow({ loops, hand = 1, lead = 26, gap = 1.25, tail = 40, from = -0.6, to = 0.7, turns = [] }: GrowOpt): P[] {
  const at: { s: number; l: number }[] = [];
  let s = lead;
  loops.forEach((r, i) => { const l = 2 * Math.PI * r * 1.2; at.push({ s, l }); s += l + (i < loops.length - 1 ? gap * r : 0); });
  const L = s + tail;
  // 主轴的弯只在圈外进行：圈内停住，圈才圆
  const free = L - at.reduce((a, b) => a + b.l, 0);
  return trace(L, (q) => {
    let h = 0, out = q;
    for (const [i, b] of at.entries()) { h += (turns[i] ?? 1) * 2 * Math.PI * turn((q - b.s) / b.l); out -= clamp(q - b.s, 0, b.l); }
    return hand * (h + lerp(from, to, out / free));
  });
}

/** 一根长枝：起身，绕一圈，远远舒展出去，梢头重新扬起。open 是绕完圈的位置在全长上的比例，侧叶从那以后开始长 */
export function bough(r: number, hand: 1 | -1, sweep: number, lift: number, reach: number): { pts: P[]; open: number } {
  const lead = 40, l = 2 * Math.PI * r * 1.2, L = lead + l + reach, free = L - l;
  const pts = trace(L, (q) => {
    const u = (q - clamp(q - lead, 0, l)) / free;
    return hand * (2 * Math.PI * turn((q - lead) / l) + lerp(-0.42, sweep, ease(u / 0.9)) - (sweep - lift) * ease((u - 0.5) / 0.62));
  });
  return { pts, open: (lead + l) / L };
}

/** 攀着竖直支架往上：河曲那样的圆转弯；w > 0 的交叉在支架前面 */
export function twine(x: number, y0: number, y1: number, turns: number): P[] {
  const q0 = Math.PI / 2, N = turns * 2 * Math.PI;
  const src = trace(100, (s) => 1.32 * Math.sin(q0 + (N * s) / 100) * (1 - 0.12 * (s / 100)), (s) => Math.sin(q0 + (N * s) / 100));
  const k = (y0 - y1) / -src[src.length - 1].y;
  const mid = src.reduce((a, p) => a + p.x, 0) / src.length;
  return resample(src.map((p) => [x + (p.x - mid) * k, y0 + p.y * k, p.w]), 1);
}

/** 俯视的茎：从 r0 向外盘旋 turns 圈，停在角度 end（弧度） */
export function coil(cx: number, cy: number, r0: number, r1: number, turns: number, end: number): P[] {
  const n = Math.ceil(turns * 120), raw: XY[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, a = end - (1 - u) * turns * 2 * Math.PI, r = lerp(r0, r1, u);
    raw.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return resample(raw, 1);
}

/** 该处的粗细比例：根部略粗，向梢收细 */
export const widthAt = (v: Vine, u: number) => 1 + v.taper * (0.14 - 0.56 * Math.pow(u, 1.3));

export function vine(pts: P[], sw: number, taper = 1, gapK = 1.16): Vine {
  const n = pts.length, L = pts[n - 1].s, cover = new Uint8Array(n), step = pts[1].s - pts[0].s;
  const v: Vine = { pts, sw, cover, L, taper };
  const half = pts.map((p) => (sw * widthAt(v, p.s / L)) / 2), jump = Math.ceil((sw * gapK * 3) / step);
  for (let i = 0; i < n; i++) {
    for (let j = i + jump; j < n; j++) {
      const d = Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y);
      if (d < (half[i] + half[j]) * gapK) { cover[i] = 1; break; }
      j += Math.max(0, Math.floor((d - sw * gapK * 1.2) / step) - 1); // 离得远就跳过够不着的点
    }
  }
  return v;
}

/** 离另一条线太近的点也断开（缠绕支架时前后遮挡用） */
export function hideNear(v: Vine, others: { x: number; y: number }[], R: number, when: (p: P) => boolean = () => true): Vine {
  const cover = v.cover.slice();
  v.pts.forEach((p, i) => { if (!cover[i] && when(p) && others.some((o) => (o.x - p.x) ** 2 + (o.y - p.y) ** 2 < R * R)) cover[i] = 1; });
  return { ...v, cover };
}

/** 看得见的各段（点列） */
export function runPts(v: Vine, from = 0, to = 1): P[][] {
  const out: P[][] = [];
  let cur: P[] | null = null;
  v.pts.forEach((p, i) => {
    const u = p.s / v.L;
    if (v.cover[i] || u < from || u > to) { cur = null; return; }
    if (!cur) out.push((cur = []));
    cur.push(p);
  });
  return out.filter((r, i) => r.length > 1 && (i === out.length - 1 || r[r.length - 1].s - r[0].s >= v.sw * 1.2));
}
/** 同上，给成路径；a / b 是它在整根线上的起止比例，生长动画按它错开 */
export const runs = (v: Vine, from = 0, to = 1): Run[] => runPts(v, from, to)
  .map((r) => ({ d: r.map((p, i) => `${i ? "L" : "M"}${f(p.x)} ${f(p.y)}`).join(""), a: r[0].s / v.L, b: r[r.length - 1].s / v.L }));

/** 有粗细的线：half(s, u) 是该处的半宽，用来做笔锋、刀口 */
export function ribbon(v: Vine, half: (s: number, u: number) => number, from = 0, to = 1): Run[] {
  return runPts(v, from, to).map((r) => {
    const L: string[] = [], Q: string[] = [];
    r.forEach((p, i) => {
      const a = r[Math.max(0, i - 1)], b = r[Math.min(r.length - 1, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const h = half(p.s, p.s / v.L) * widthAt(v, p.s / v.L), nx = (-(b.y - a.y) / l) * h, ny = ((b.x - a.x) / l) * h;
      L.push(`${f(p.x + nx)} ${f(p.y + ny)}`); Q.push(`${f(p.x - nx)} ${f(p.y - ny)}`);
    });
    return { d: `M${L.join("L")}L${Q.reverse().join("L")}Z`, a: r[0].s / v.L, b: r[r.length - 1].s / v.L };
  });
}

/** 等比放进 w×h，底端落在 y；横向按外框居中，或让起点 / 末端对准 x */
export function fit(src: P[], x: number, y: number, w: number, h: number, align: "mid" | "start" | "end" = "mid"): P[] {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9;
  for (const p of src) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); }
  const ax = align === "mid" ? (x0 + x1) / 2 : align === "start" ? src[0].x : src[src.length - 1].x;
  // 不居中时，伸得远的一侧也不越过框的三分之二
  const yb = src[0].y, k = Math.min(w / (x1 - x0), h / (yb - y0), (w * 0.66) / Math.max(x1 - ax, ax - x0));
  return resample(src.map((p) => [x + (p.x - ax) * k, y + (p.y - yb) * k]), 1);
}

/** 种子：一粒杏仁形，躺在地平线下面 */
export function seed(L: number): string {
  const a = L / 2, w = L * 0.3;
  return `M${f(-a)} 0C${f(-a * 0.45)} ${f(-w * 1.02)} ${f(a * 0.5)} ${f(-w * 1.08)} ${f(a * 0.96)} ${f(-w * 0.2)}Q${f(a * 1.1)} 0 ${f(a * 0.96)} ${f(w * 0.2)}C${f(a * 0.5)} ${f(w * 1.08)} ${f(-a * 0.45)} ${f(w * 1.02)} ${f(-a)} 0Z`;
}
