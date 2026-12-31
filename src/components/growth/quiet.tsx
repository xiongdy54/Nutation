// v49.300 / D473：静的一路。极简线条只有一根细线、一处颜色和大片留白；星图是夜色里的刻度与星点。
import { dot, f, line, polar } from "./medalArt";
import { shapeOf } from "./shape";
import { runPts, vine, type Vine, type XY } from "./stem";
import { at, Things, type ArtProps } from "./styles";

const TAU = Math.PI * 2;
/** 同一条线改成等宽的细线，交叉处只留一点点缝 */
const fine = (v: Vine, sw: number) => vine(v.pts, sw, 0, 2.1);
const Hair = ({ m, w, cls = "" }: { m: ArtProps["m"]; w: number; cls?: string }) => (
  <>{m.strands.map((s, i) => runPts(fine(s.v, w), s.from, s.to).map((r, j) => <path key={`${i}-${j}`} d={line(r.map((p): XY => [p.x, p.y]))} pathLength={1} className={`q-hair gm-draw is-${s.role} ${cls}`} strokeWidth={f(s.role === "main" ? w : w * 0.7)} style={at(s.t0 + (r[0].s / s.v.L) * s.dur)} />))}</>
);

export function Line({ m, rand, id }: ArtProps) {
  const s = shapeOf(rand), k = Math.floor(rand() * 6), x = 60 + rand() * 80, y = 56 + rand() * 66, r = 26 + rand() * 24, up = rand() < 0.5;
  let rows = "";
  if (k === 3) for (let v = 16; v < 190; v += 6.2) rows += line(Array.from({ length: 24 }, (_, i): XY => [i * 9, v + (rand() - 0.5) * 0.5]));
  if (k === 5) for (let i = 0; i < 9; i++) rows += dot(x, y, r * (0.3 + i * 0.22));
  return (
    <>
      <clipPath id={id("c")}><path d={s.d} /></clipPath>
      <path d={s.d} className="a-ground" />
      <g clipPath={`url(#${id("c")})`}>
        {k === 1 && <circle cx={f(x)} cy={f(y)} r={f(r)} className="q-wash" />}
        {k === 2 && <path d={up ? `M0 0H200V${f(y)}H0Z` : `M0 ${f(y + 40)}H200V200H0Z`} className="q-wash" />}
        {k === 4 && <path d={up ? `M0 0H${f(x)}V200H0Z` : `M${f(x)} 0H200V200H${f(x)}Z`} className="q-wash" />}
        {rows && <path d={rows} className="q-row" />}
      </g>
      <Hair m={m} w={1.7} />
      {m.ground && <path d={line([[m.ground.x0, m.ground.y], [m.ground.x1, m.ground.y]])} className="q-row is-floor" />}
      <Things m={m} rand={rand} />
    </>
  );
}

export function Atlas({ m, rand, id }: ArtProps) {
  const s = shapeOf(rand), [cx, cy] = polar(rand() * 22, rand() * TAU), rings = [34, 52, 70, 84].map((r) => r + rand() * 7), turn = rand() * TAU;
  let ticks = "", arcs = "", stars = "", glints = "";
  for (let i = 0; i < 144; i++) { const a = (i / 144) * TAU + turn, q = rings[3]; ticks += line([polar(q, a, cx, cy), polar(q + (i % 12 ? (i % 3 ? 1.6 : 2.8) : 5), a, cx, cy)]); }
  for (let i = 0; i < 6; i++) { const a = turn + (i / 6) * Math.PI; arcs += line([polar(rings[0], a, cx, cy), polar(rings[3], a, cx, cy)]) + line([polar(rings[0], a + Math.PI, cx, cy), polar(rings[3], a + Math.PI, cx, cy)]); }
  for (let i = 0; i < 130; i++) { const x = rand() * 200, y = rand() * 200; if (s.has(x, y, 5)) stars += dot(x, y, 0.22 + rand() ** 4 * 0.95); }
  const main = m.strands.filter((q) => q.role === "main"), nodes = main.flatMap((q) => runPts(q.v, q.from, q.to).flatMap((r) => r.filter((_, i) => i % 23 === 6)));
  for (const p of nodes) { const z = 1.5 + rand() * 2.6, w = z * 0.14; glints += `M${f(p.x)} ${f(p.y - z)}Q${f(p.x + w)} ${f(p.y - w)} ${f(p.x + z)} ${f(p.y)}Q${f(p.x + w)} ${f(p.y + w)} ${f(p.x)} ${f(p.y + z)}Q${f(p.x - w)} ${f(p.y + w)} ${f(p.x - z)} ${f(p.y)}Q${f(p.x - w)} ${f(p.y - w)} ${f(p.x)} ${f(p.y - z)}Z`; }
  return (
    <>
      <radialGradient id={id("n")} cx={f(cx / 200)} cy={f(cy / 200)} r=".72"><stop offset="0" className="q-n1" /><stop offset="1" className="q-n2" /></radialGradient>
      <clipPath id={id("c")}><path d={s.d} /></clipPath>
      <path d={s.d} fill={`url(#${id("n")})`} />
      <g clipPath={`url(#${id("c")})`}>
        {rings.map((r, i) => <circle key={i} cx={f(cx)} cy={f(cy)} r={f(r)} className={`q-ring is-${i % 2}`} />)}
        <path d={ticks} className="q-ring" /><path d={arcs} className="q-ring is-1" /><path d={stars} className="q-star" />
      </g>
      <Hair m={m} w={1.5} /><path d={glints} className="q-glint gm-pop" style={at(0.7)} />
      <Things m={m} rand={rand} />
      <path d={s.d} className="q-rim" transform="translate(100 100) scale(.955) translate(-100 -100)" />
    </>
  );
}
