// v49.299 / D472：勋章外形的生成。四个角各自在「圆」与「方」之间取值，或花瓣边，或自然的卵石形；边缘处处平滑。
import { C, f, line, polar } from "./medalArt";
import type { XY } from "./stem";

export interface Shape { d: string; /** 是否落在外形内；pad 为向内留的边 */ has: (x: number, y: number, pad?: number) => boolean; /** 离边缘多远，内正外负；处处平滑，镜面倒角不起毛刺 */ edge: (x: number, y: number) => number }
const TAU = Math.PI * 2;
export const ring = (r: (a: number) => number, n = 180) => line(Array.from({ length: n }, (_, i): XY => { const a = (i / n) * TAU; return polar(r(a), a); })) + "Z";

export function shapeOf(rand: () => number): Shape {
  const k = rand(), p = [rand(), rand(), rand(), rand()];
  let r: (a: number) => number;
  if (k < 0.64) {
    const e = p.map((v) => (v < 0.5 ? 2 + v : 2.6 + v * v * 8)), a = 82 + rand() * 9, b = 86 + rand() * 6;
    r = (t) => { const c = Math.abs(Math.cos(t)) / a, s = Math.abs(Math.sin(t)) / b, q = e[(Math.floor((t / TAU) * 4) + 4) % 4]; return Math.pow(Math.pow(c, q) + Math.pow(s, q), -1 / q); };
  } else if (k < 0.82) {
    const n = 5 + Math.floor(p[0] * 9), amp = (3 + p[1] * 5) * (8 / (n + 4));
    r = (t) => 90 - amp + amp * Math.cos(n * t + Math.PI / 2);
  } else r = (t) => 87 + 3.6 * Math.sin(2 * t + p[0] * TAU) + 2.4 * Math.sin(3 * t + p[1] * TAU);
  const M = 1440, tab = Float32Array.from({ length: M + 1 }, (_, i) => r(((i % M) / M) * TAU)), look = (t: number) => { const q = (t / TAU) * M, i = Math.floor(q) % M; return tab[i] + (tab[i + 1] - tab[i]) * (q - Math.floor(q)); };
  return { d: ring(r, 220), has: (x, y, pad = 0) => Math.hypot(x - C, y - C) < r((Math.atan2(y - C, x - C) + TAU) % TAU) - pad, edge: (x, y) => {
    const t = (Math.atan2(y - C, x - C) + TAU) % TAU, q = look(t), g = (look((t + 0.01) % TAU) - look((t - 0.01 + TAU) % TAU)) / 0.02 / q;
    return (q - Math.hypot(x - C, y - C)) / Math.sqrt(1 + g * g);
  } };
}

/** 过各点中点的闭合软曲线：没有棱角的剪影 */
export const soft = (p: XY[]) => p.map((q, i) => { const n = p[(i + 1) % p.length], m = `${f((q[0] + n[0]) / 2)} ${f((q[1] + n[1]) / 2)}`; return i ? `Q${f(q[0])} ${f(q[1])} ${m}` : `M${m}`; }).join("") + `Q${f(p[0][0])} ${f(p[0][1])} ${f((p[0][0] + p[1][0]) / 2)} ${f((p[0][1] + p[1][1]) / 2)}Z`;
