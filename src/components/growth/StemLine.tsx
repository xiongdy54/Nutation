// v49.299 / D472：勋章里茎与叶的绘制。
import type { CSSProperties } from "react";
import { f, line } from "./medalArt";
import { runPts, widthAt, type Vine } from "./stem";

const at = (n: number) => ({ "--at": f(n) }) as CSSProperties;

/** 一根茎按长出的先后逐段画出：t0 开始，历时 dur；grow 在原粗细上再加宽 */
export function Stem({ v, cls = "", from = 0, to = 1, t0 = 0, dur = 0.8, grow = 0 }: { v: Vine; cls?: string; from?: number; to?: number; t0?: number; dur?: number; grow?: number }) {
  const N = v.taper ? Math.max(4, Math.min(22, Math.round(v.L / 3))) : 1; // 分段收细，每段相差不到半个像素
  return (
    <>
      {runPts(v, from, to).flatMap((r, i) => {
        const a = r[0].s / v.L, b = r[r.length - 1].s / v.L, n = Math.max(1, Math.ceil((b - a) * N));
        return Array.from({ length: n }, (_, j) => {
          const p = r.slice(Math.floor((j * (r.length - 1)) / n), Math.floor(((j + 1) * (r.length - 1)) / n) + 1);
          if (p.length < 2) return null;
          const u = p[0].s / v.L, w = p[p.length - 1].s / v.L;
          return <path key={`${i}-${j}`} d={line(p.map((q) => [q.x, q.y]))} pathLength={1} className={`gm-stem gm-sprout ${cls}`}
            style={{ strokeWidth: f(Math.max(0.5, v.sw * widthAt(v, (u + w) / 2) + grow)), "--at": f(t0 + u * dur), "--len": f(Math.max(0.02, (w - u) * dur)) } as CSSProperties} />;
        });
      })}
    </>
  );
}

/** 收笔的两片叶：朝茎尖的方向张开 */
export const LEAVES = "M-1 0C5 -7 14 -9 26 -5C18 1 8 4 -1 0ZM-1 0C-1 6 3 12 12 16C13 9 8 2 -1 0Z";
/** 一片叶：从原点朝 deg 方向伸出，长 l、半宽 w，bend 是弯度 */
export function blade(deg: number, l: number, w: number, bend: number): string {
  const a = (deg * Math.PI) / 180, P = (x: number, y: number) => `${f(x * Math.cos(a) - y * Math.sin(a))} ${f(x * Math.sin(a) + y * Math.cos(a))}`;
  return `M0 0C${P(l * 0.25, -w + bend * 0.3)} ${P(l * 0.7, -w + bend)} ${P(l, bend)}C${P(l * 0.72, w * 0.7 + bend)} ${P(l * 0.28, w * 0.8)} 0 0Z`;
}
/** 叶形也随种子变：两片、三片、单片、对生、圆子叶，长短宽窄与弯度连续取值 */
export function leavesOf(rand: () => number): string {
  const one = blade;
  const k = Math.floor(rand() * 5), l = 21 + rand() * 8, w = 5.5 + rand() * 3, b = (rand() - 0.5) * 9, o = rand() * 14;
  if (k === 0) return one(-22 - o, l, w, b) + one(48 + o, l * 0.68, w * 0.85, -b);
  if (k === 1) return one(-52 - o, l * 0.7, w * 0.8, -b) + one(52 + o, l * 0.7, w * 0.8, b) + one(0, l, w, b * 0.4);
  if (k === 2) return one(-6, l * 1.2, w * 1.15, b * 1.2);
  if (k === 3) return one(-38 - o, l * 0.92, w, 4) + one(38 + o, l * 0.92, w, -4);
  return one(-44 - o * 0.6, l * 0.74, w * 1.35, 0) + one(44 + o * 0.6, l * 0.74, w * 1.35, 0);
}
export function Leaf({ x, y, deg, s = 1, t = 0.8, d = LEAVES, cls = "" }: { x: number; y: number; deg: number; s?: number; t?: number; d?: string; cls?: string }) {
  return (
    <g transform={`translate(${f(x)} ${f(y)}) rotate(${f(deg)}) scale(${f(s)})`}>
      <path d={d} className={`gm-leaf gm-bloom ${cls}`} style={at(t)} />
    </g>
  );
}

/** 地平线：茎破土的地方断开 */
export function Ground({ y, x0, x1, gaps, cls }: { y: number; x0: number; x1: number; gaps: [number, number][]; cls: string }) {
  let d = "", x = x0;
  for (const [g, half] of [...gaps].sort((a, b) => a[0] - b[0])) {
    if (g - half > x) d += line([[x, y], [g - half, y]]);
    x = Math.max(x, g + half);
  }
  if (x < x1) d += line([[x, y], [x1, y]]);
  return <path d={d} className={cls} />;
}
