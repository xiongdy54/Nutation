// v49.299 / D472：平面的现代画法：代码点阵、波普网点、欧普线刻、马蒂斯剪纸。
// 颜色由 growth.css 按 --h / --h2 推出。
import type { CSSProperties, ReactNode } from "react";
import { dot, f, line, polar } from "./medalArt";
import type { Motif, Strand } from "./motif";
import { shapeOf, soft } from "./shape";
import { runPts, widthAt, type XY } from "./stem";
import { at, Brush, inkPts, Lines, Soil, Things, type ArtProps } from "./styles";

const TAU = Math.PI * 2;
const hot = (m: Motif) => <Soil m={m} />;
type Near = { d: number; a: number; t: number; role: Strand["role"] };
/** 离茎边缘多远（负数在茎里），以及那里茎的走向与长出的时刻 */
function nearOf(m: Motif): (x: number, y: number) => Near {
  const q = m.strands.flatMap((s) => runPts(s.v, s.from, s.to).flatMap((r) => r.filter((_, i) => i % 2 === 0 || i === r.length - 1).map((p, i, c) => {
    const n = c[Math.min(c.length - 1, i + 1)], b = c[Math.max(0, i - 1)], u = p.s / s.v.L;
    return { x: p.x, y: p.y, h: (s.v.sw * widthAt(s.v, u)) / 2, a: Math.atan2(n.y - b.y, n.x - b.x), t: s.t0 + u * s.dur, role: s.role };
  })));
  return (x, y) => {
    let k = q[0], d = 1e9;
    for (const p of q) { const e = Math.hypot(p.x - x, p.y - y) - p.h; if (e < d) { d = e; k = p; } }
    return { d, a: k.a, t: k.t, role: k.role };
  };
}
/** 把茎的单元按长出的先后分成几批，入场时逐批显现 */
class Batch {
  d = new Map<string, string>();
  add(n: Near, s: string) { const k = `${n.role}|${Math.round(n.t * 8) / 8}`; this.d.set(k, (this.d.get(k) ?? "") + s); }
  draw(cls: string) { return [...this.d].map(([k, d]) => { const [role, t] = k.split("|"); return <path key={k} d={d} className={`${cls} gm-pop is-${role}`} style={at(+t)} />; }); }
}
/** 整根茎一条路径，粗细任意：做光晕与回声线 */
const Halo = ({ m, w, cls }: { m: Motif; w: number; cls: string }) => <path d={m.strands.map((s) => runPts(s.v, s.from, s.to).map((r) => line(r.filter((_, i) => i % 2 === 0 || i === r.length - 1).map((p): XY => [p.x, p.y]))).join("")).join("")} className={`a-halo ${cls}`} strokeWidth={f(w)} />;
const tones = (d: string[], cls: string) => d.map((p, i) => <path key={i} d={p} className={`${cls} is-${i}`} />);
const Clip = ({ id, d, children }: { id: string; d: string; children: ReactNode }) => <><clipPath id={id}><path d={d} /></clipPath><g clipPath={`url(#${id})`}>{children}</g></>;

// 代码点阵：细小的数字按疏密成像，越靠近茎越密越亮。数字取自这次复习的真实记录
const GLYPH: XY[][] = [[[0, 0], [1, 0], [1, 2], [0, 2], [0, 0]], [[0.2, 0.3], [0.6, 0], [0.6, 2]], [[0, 0], [1, 0], [1, 1], [0, 1], [0, 2], [1, 2]], [[0, 0], [1, 0], [0.4, 0.9], [1, 1], [1, 2], [0, 2]], [[0.8, 2], [0.8, 0], [0, 1.3], [1.1, 1.3]], [[1, 0], [0, 0], [0, 0.9], [1, 1], [1, 2], [0, 2]], [[1, 0], [0, 0.6], [0, 2], [1, 2], [1, 1], [0, 1]], [[0, 0], [1, 0], [0.4, 2]], [[0, 0], [1, 0], [0, 2], [1, 2], [0, 0]], [[0, 2], [1, 1.4], [1, 0], [0, 0], [0, 1], [1, 1]]];
export function Code({ m, rand, id, digits }: ArtProps) {
  const s = shapeOf(rand), near = nearOf(m), d = ["", "", ""], b = new Batch(), reach = 12 + rand() * 16, rain = rand() < 0.5, ph = rand() * 9;
  let i = Math.floor(rand() * digits.length);
  for (let y = 8; y < 194; y += 4.4) for (let x = 8; x < 194; x += 3.3) {
    if (!s.has(x + 1, y + 1.6, 4)) continue;
    const n = near(x + 1, y + 1.6), fall = rain ? 0.5 + 0.5 * Math.sin(x * 1.7 + ph) * Math.sin(y / 17 + x) : 0.5 + 0.5 * Math.sin(Math.hypot(x - 100, y - 100) / 9 + ph);
    const g = `M${GLYPH[+digits[i++ % digits.length]].map(([u, v]) => `${f(x + u * 1.9)} ${f(y + v * 1.5)}`).join("L")}`;
    if (n.d < 0.9) b.add(n, g);
    else if (n.d > 2.6 && rand() < 0.1 + 0.26 * fall + 0.4 * Math.exp(-n.d / reach)) d[n.d < reach * 0.6 ? 2 : fall > 0.55 ? 1 : 0] += g;
  }
  return <><path d={s.d} className="a-ground" /><g className="c-rows">{tones(d, "c-num")}</g>{hot(m)}<Halo m={m} w={7} cls="c-glow" />{b.draw("c-stem")}<Things m={m} rand={rand} /><path d={s.d} className="a-hair" id={id("e")} /></>;
}

// 波普：放大的印刷网点，色版微微错位
export function Halftone({ m, rand, id }: ArtProps) {
  const s = shapeOf(rand), g = 5 + rand() * 2.4, t = 0.2 + rand() * 0.6, a = rand() * TAU, mode = Math.floor(rand() * 3), o = polar(60, rand() * TAU);
  let d = "", rays = "";
  for (let i = -26; i < 27; i++) for (let j = -26; j < 27; j++) {
    const x = 100 + (i * Math.cos(t) - j * Math.sin(t)) * g, y = 100 + (i * Math.sin(t) + j * Math.cos(t)) * g;
    if (!s.has(x, y, -4)) continue;
    const k = mode === 0 ? 0.5 + ((x - 100) * Math.cos(a) + (y - 100) * Math.sin(a)) / 190 : mode === 1 ? 1.1 - Math.hypot(x - o[0], y - o[1]) / 130 : 0.5 + 0.42 * Math.sin(Math.hypot(x - o[0], y - o[1]) / 15);
    if (k > 0.08) d += dot(x, y, g * 0.58 * Math.sqrt(Math.min(1, k)));
  }
  if (rand() < 0.5) { const n = 9 + Math.floor(rand() * 8); for (let i = 0; i < n; i++) rays += `M${f(o[0])} ${f(o[1])}L${polar(260, (i / n) * TAU, o[0], o[1]).map(f).join(" ")}L${polar(260, ((i + 0.5) / n) * TAU, o[0], o[1]).map(f).join(" ")}Z`; }
  return (
    <>
      <Clip id={id("c")} d={s.d}><path d={s.d} className="a-ground" /><path d={rays} className="h-ray" /><path d={d} className="h-dot" /></Clip>
      {hot(m)}
      <Halo m={m} w={12} cls="h-gap" /><g transform="translate(2.6 2.2)"><Lines m={m} cls="is-off" grow={1.2} /></g>
      <Lines m={m} cls="is-edge" grow={2.8} /><Lines m={m} cls="is-wash" grow={-0.4} />
      <Things m={m} rand={rand} /><path d={s.d} className="a-rim" />
    </>
  );
}

// 欧普：全由平行线构成，线在茎经过的地方变粗、起伏
export function Engrave({ m, rand }: ArtProps) {
  const s = shapeOf(rand), near = nearOf(m), t = (rand() - 0.5) * 2.4, c = Math.cos(t), n = Math.sin(t), amp = rand() * 6, fq = 16 + rand() * 22, gap = 3.9 + rand() * 0.9, ph = rand() * 6, lift = rand() * 3;
  let d = "";
  for (let v = -128; v < 128; v += gap) {
    let up: string[] = [], dn: string[] = [];
    const flush = () => { if (up.length > 2) d += `M${up.join("L")}L${dn.reverse().join("L")}Z`; up = []; dn = []; };
    for (let u = -128; u < 128; u += 2.4) {
      const w0 = v + amp * Math.sin(u / fq + ph + v / 60), x = 100 + u * c - w0 * n, y = 100 + u * n + w0 * c;
      if (!s.has(x, y, 2)) { flush(); continue; }
      const q = near(x, y), g = 0.34 * Math.exp(-((Math.max(0, q.d - 1.5) / 11) ** 2)), old = q.role === "old" ? 0.6 : 1;
      const w = 0.42 + g * gap * 0.52 * old, off = -lift * Math.exp(-((q.d / 9) ** 2)) * (1 - g);
      up.push(`${f(x - n * (off - w))} ${f(y + c * (off - w))}`); dn.push(`${f(x - n * (off + w))} ${f(y + c * (off + w))}`);
    }
    flush();
  }
  return <><path d={s.d} className="a-ground" /><path d={d} className="e-line" /><Halo m={m} w={8} cls="k-gap" /><Brush m={m} half={(q) => q.v.sw * 0.6} /><Things m={m} rand={rand} /></>;
}

// 马蒂斯剪纸：色块上漂着海藻一样的叶
export function Matisse({ m, rand, id }: ArtProps) {
  const s = shapeOf(rand), far = inkPts(m), x = 60 + rand() * 80, y = 60 + rand() * 80, up = rand() < 0.5;
  const frond = (cx: number, cy: number, a: number, L: number) => {
    const n = 3 + Math.floor(rand() * 3), p: XY[] = [], c = Math.cos(a), q = Math.sin(a), bow = (rand() - 0.5) * 0.7;
    const P = (u: number, v: number): XY => { const w = v + bow * L * u * u; return [cx + u * L * c - w * q, cy + u * L * q + w * c]; };
    const side = (sg: number, i: number) => { const u = (i + 0.4) / n, r = L * (0.34 - 0.13 * u) * (0.8 + rand() * 0.4); return [P(u - 0.12, 2.2 * sg), P(u + 0.02, r * sg), P(u + 0.17, r * 1.05 * sg), P(u + 0.12, 2.6 * sg)]; };
    p.push(P(-0.12, -2)); for (let i = 0; i < n; i++) p.push(...side(-1, i)); p.push(P(1.2, -2.5), P(1.24, 2.5)); for (let i = n - 1; i >= 0; i--) p.push(...side(1, i).reverse()); p.push(P(-0.12, 2));
    return soft(p);
  };
  const d = ["", "", ""], put: XY[] = [];
  for (let i = 0; i < 70 && put.length < 8; i++) {
    const [u, v] = polar(38 + rand() * 48, rand() * TAU), a = rand() * TAU, L = 20 + rand() * 14, e: XY = [u + Math.cos(a) * L * 0.6, v + Math.sin(a) * L * 0.6];
    if (!s.has(e[0], e[1], 15) || put.some((q) => Math.hypot(q[0] - e[0], q[1] - e[1]) < 34) || far.some((q) => Math.hypot(q.x - e[0], q.y - e[1]) < 19)) continue;
    d[put.length % 3] += frond(u, v, a, L); put.push(e);
  }
  const wave = (k: number) => soft(up ? [[-20, k], [50, k - 9], [110, k + 8], [220, k - 4], [230, 230], [-30, 230]] : [[k, -20], [k + 8, 60], [k - 8, 130], [k + 4, 220], [230, 230], [230, -30]]);
  return (
    <>
      <Clip id={id("c")} d={s.d}><path d={s.d} className="a-ground" /><path d={wave(up ? y : x)} className="m-b1" /><path d={wave((up ? y : x) + 42)} className="m-b2" />{tones(d, "m-frond")}</Clip>
      {hot(m)}
      <Brush m={m} half={(q, k) => q.v.sw * (0.64 + 0.07 * Math.sin(k * 0.33))} /><Things m={m} rand={rand} />
    </>
  );
}

