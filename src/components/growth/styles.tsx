// v49.299 / D472：勋章的画法。同一株茎换成不同艺术流派与材质来画，外形也各不相同。
// 这里是木刻、青花、浮世绘、包豪斯、蓝晒；其余平面画法见 modern.tsx 与 quiet.tsx，材质见 materials.ts。
// 颜色全部来自 growth.css 的 [data-art] Token 块；外形、布局、纹理由种子生成。
import type { CSSProperties, ReactNode } from "react";
import type { GrowthEventType } from "../../lib/growth";
import { dot, f, line, polar } from "./medalArt";
import type { Motif, Strand } from "./motif";
import { ring, shapeOf } from "./shape";
import { ribbon, runPts, seed, type XY } from "./stem";
import { Ground, Leaf, Stem } from "./StemLine";

export interface ArtProps { m: Motif; type: GrowthEventType; rand: () => number; id: (k: string) => string; /** 这次复习的真实数字，供代码点阵使用 */ digits: string }
export const at = (n: number) => ({ "--at": f(n) }) as CSSProperties;
const TAU = Math.PI * 2;

/* ---------- 外形 ---------- */
const plate = (n: number) => ring((a) => 90 + 3.4 * Math.abs(Math.cos((a * n) / 2)));
const cut = (n: number, p = 0.6) => ring((a) => 86 + 7 * Math.pow(Math.abs(Math.cos((a * n) / 2)), p));
const LOBED = ring((a) => 80 + 13 * Math.pow(Math.abs(Math.sin(a * 2)), 0.7));
const WINDOW = "M22 192V92C22 46 58 18 100 6C142 18 178 46 178 92V192Z";
const SHERD = "M20 38L64 12L118 20L172 10L188 72L176 118L190 160L142 190L96 182L44 192L12 146L24 96Z";
const BLOCK = "M12 14L187 10L190 188L10 191Z";
const PATCH = "M16 20L182 14L186 182L20 187Z";
const TANZAKU = "M26 6H174V194H26Z";
const SHEET = "M10 14L70 11L132 15L190 10L188 74L191 130L187 189L120 187L60 191L12 187L14 120L9 62Z";
const PETAL_SQ = "M100 8A92 92 0 0 1 192 100V192H100A92 92 0 0 1 100 8Z";
export const OUTLINE: Record<string, string> = {
  woodcut: BLOCK, porcelain: plate(12), papercut: cut(8), stitch: PATCH, ukiyo: TANZAKU, bauhaus: PETAL_SQ, glass: WINDOW, cyan: SHEET, mosaic: ring(() => 91), sherd: SHERD, makie: LOBED
};
/** 未获得时用哪种外形的轮廓 */
export const HOME: Partial<Record<GrowthEventType, string>> = {
  "relearning-recovery": "sherd", "lapse-surpass": "ukiyo", "recall-faster": "makie", "turned-easy": "papercut", "leech-recovery": "woodcut", "retention-60": "porcelain",
  "retention-180": "mosaic", "farthest-recall": "bauhaus", material: "glass", "domain-entry": "cyan", "retention-up": "stitch", "total-gate": "porcelain"
};

/* ---------- 公用的笔 ---------- */
export function Lines({ m, cls = "", grow = 0 }: { m: Motif; cls?: string; grow?: number }) {
  return <>{m.strands.map((s, i) => <Stem key={i} v={s.v} grow={grow} from={s.from} to={s.to} t0={s.t0} dur={s.dur} cls={`is-${s.role} ${cls}`} />)}</>;
}
export function Brush({ m, half, cls = "" }: { m: Motif; half: (s: Strand, l: number, u: number) => number; cls?: string }) {
  return (
    <>
      {m.strands.map((s, i) => ribbon(s.v, (l, u) => half(s, l, u), s.from, s.to).map((r, j) => (
        <path key={`${i}-${j}`} d={r.d} className={`gm-brush gm-pop is-${s.role} ${cls}`} style={at(s.t0 + r.a * s.dur)} />
      )))}
    </>
  );
}

export function Things({ m, rand, cls = "" }: { m: Motif; rand: () => number; cls?: string }) {
  const big = m.props.some((p) => p.k === "flower");
  return (
    <g className={cls}>
      {m.props.map((p, i) => {
        switch (p.k) {
          case "band": return (
            <g key={i} transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.deg)})`}>
              <path d="M-6.5 -5.6H6.5V5.6H-6.5Z" className="gm-hot gm-pop" style={at(p.t)} />
              <path d="M-2.4 -5.6V5.6M2.4 -5.6V5.6" className="gm-hot-line gm-pop" style={at(p.t)} />
            </g>
          );
          case "leaf": return <Leaf key={i} x={p.x} y={p.y} deg={p.deg} s={p.s} d={p.d} t={p.t} cls={p.old ? "is-old" : ""} />;
          case "pole": return <g key={i}>{runPts(p.v).map((r, j) => <path key={j} d={line(r.map((q): XY => [q.x, q.y]))} className="gm-pole" />)}</g>;
          case "mark": return <path key={i} d={line([[52, p.y], [75, p.y]]) + line([[125, p.y], [148, p.y]])} className="gm-mark gm-pop" style={at(0.1)} />;
          case "stone": return (
            <g key={i} transform={`translate(${f(p.x)} ${p.y})`}>
              <path d="M-23 0C-24 -15 -13 -25 0 -24C16 -23 24 -12 23 0C21 10 -19 12 -23 0Z" className="gm-solid" />
              <path d="M-12 -12C-7 -17 2 -18 8 -14M-4 -5C2 -8 9 -8 13 -5" className="gm-thin" />
            </g>
          );
          case "book": return <g key={i} transform={`translate(${f(p.x)} ${f(p.y)})`}>{p.sheets.map((d, j) => <path key={j} d={d} className="gm-solid gm-pop" style={at(j * 0.03)} />)}</g>;
          case "seed": return <path key={i} d={seed(17)} transform={`translate(${p.x} ${p.y}) rotate(-14)`} className="gm-hot" />;
          case "dots": return <g key={i}>{p.bands.map((d, j) => <path key={j} d={d} className="gm-dots gm-pop" style={{ ...at(j * 0.12), "--tone": 0.55 + j * 0.11 } as CSSProperties} />)}</g>;
          case "num": return <g key={i}><circle cx={100} cy={100} r={p.n > 99 ? 22 : 21} className="gm-well" /><text x={100} y={100} dy="0.35em" className={`gm-num${p.n > 99 ? " is-3" : ""}`}>{p.n}</text></g>;
          case "flower": return (
            <g key={i} transform={`translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.deg)})`}>
              <g className={`gm-bloom${p.r < 28 ? " is-small" : ""}${p.id === "dandelion" ? " is-seedy" : ""}`} style={at(0.6)}>
                {p.petals.map((q, j) => <path key={j} d={q.d} className={q.heart ? "gm-eye" : "gm-petal"} />)}
              </g>
            </g>
          );
        }
      })}
      {!big && <Leaf {...m.tip} d={m.leaf} s={0.8} />}
    </g>
  );
}
export const Soil = ({ m }: { m: Motif }) => (m.ground ? <Ground {...m.ground} cls="gm-soil" /> : null);

export const inkPts = (m: Motif) => {
  const q = m.strands.flatMap((s) => s.v.pts.filter((_, i) => i % 3 === 0));
  for (const p of m.props) if (p.k === "flower") for (let a = 0; a < 40; a++) { const [x, y] = polar(p.r * (0.4 + 0.15 * (a % 5)), a, p.x, p.y); q.push({ x, y, s: 0, w: 0 }); }
  if (m.props.some((p) => p.k === "dots")) for (let r = 4; r <= 52; r += 8) for (let a = 0; a < 6.28; a += 8 / r) { const [x, y] = polar(r, a); q.push({ x, y, s: 0, w: 0 }); }
  return q;
};
/** 离茎多远（够用的近似） */
const farFrom = (q: { x: number; y: number }[]) => (x: number, y: number, d: number) => { for (const p of q) if ((p.x - x) ** 2 + (p.y - y) ** 2 < d * d) return false; return true; };
/** 粗糙的边：沿多边形加细密起伏 */
function rough(d: string, rand: () => number, amp: number): string {
  const v = (d.match(/-?[\d.]+/g) ?? []).map(Number), pts: XY[] = [];
  for (let i = 0; i < v.length; i += 2) {
    const a: XY = [v[i], v[i + 1]], b: XY = [v[(i + 2) % v.length], v[(i + 3) % v.length]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3.5));
    for (let k = 0; k < n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n + (rand() - 0.5) * amp, a[1] + ((b[1] - a[1]) * k) / n + (rand() - 0.5) * amp]);
  }
  return line(pts) + "Z";
}

/* ---------- 画法 ---------- */

// 木刻：黑版上留白，刀痕顺着茎的外缘让开
function Woodcut({ m, rand }: ArtProps) {
  const far = farFrom(inkPts(m));
  let cuts = "";
  const gap = 4.5 + rand() * 1.9, amp = rand() * 5, wl = 12 + rand() * 16, tilt = (rand() - 0.5) * 0.24;
  for (let y = 24; y < 182; y += gap) {
    let a = -1;
    const drift = rand() * 6, flush = (b: number) => { if (a >= 0 && b - a > 5) { const h = 0.7 + rand() * 0.95, yy = (x: number) => y + amp * Math.sin((x + drift) / wl) + (x - 100) * tilt * (1 - Math.abs(y - 103) / 79); cuts += `M${f(a)} ${f(yy(a))}L${f((a + b) / 2)} ${f(yy((a + b) / 2) - h)}L${f(b)} ${f(yy(b))}L${f((a + b) / 2)} ${f(yy((a + b) / 2) + h)}Z`; } a = -1; };
    for (let x = 20; x <= 181; x += 3) {
      const ok = far(x, y, 11) && !(m.ground && Math.abs(y - m.ground.y) < 4) && rand() > 0.055;
      if (ok && a < 0) a = x; else if (!ok) flush(x);
    }
    flush(181);
  }
  return (
    <>
      <path d={rough(BLOCK, rand, 2.2)} className="a-ground" />
      <path d={cuts} className="a-cut" />
      <Soil m={m} />
      <Brush m={m} half={(s, l) => s.v.sw * (0.56 + 0.07 * Math.sin(l * 1.9) + 0.06 * Math.sin(l * 0.71))} />
      <Things m={m} rand={rand} />
    </>
  );
}

// 青花：菱口盘，勾线分水，缠枝边饰
function Porcelain({ m, rand, id }: ArtProps) {
  const PLATE = plate(6 + Math.floor(rand() * 11)), n = 8 + 2 * Math.floor(rand() * 9), z = 24 / n;
  let scroll = "", leaves = "";
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, s = i % 2 ? 1 : -1, p = (r: number, b: number) => polar(r, a + b * z).map(f).join(" ");
    scroll += `M${p(80 - 3.4 * s, -0.13)}C${p(80 + 7 * s, -0.09)} ${p(80 + 7 * s, 0.07)} ${p(80 + s, 0.07)}C${p(80 - 2 * s, 0.06)} ${p(80 - s, 0)} ${p(80 + 2 * s, 0.015)}`;
    leaves += `M${p(80 - 2 * s, 0.08)}Q${p(80 - 7 * s, 0.1)} ${p(80 - 5 * s, 0.2)}Q${p(80 + s, 0.15)} ${p(80 - 2 * s, 0.08)}Z`;
  }
  return (
    <>
      <radialGradient id={id("g")} cx="0.4" cy="0.34" r="0.72"><stop offset="0" className="a-glaze1" /><stop offset="0.72" className="a-glaze1" /><stop offset="1" className="a-glaze2" /></radialGradient>
      <path d={PLATE} fill={`url(#${id("g")})`} />
      <circle cx={100} cy={100} r={88} className="a-ring" /><circle cx={100} cy={100} r={71.5} className="a-ring" /><circle cx={100} cy={100} r={69.4} className="a-ring is-fine" />
      <path d={scroll} className="a-scroll" /><path d={leaves} className="a-leaf" />
      <Soil m={m} />
      <g transform="translate(100 100) scale(.93) translate(-100 -100)">
        <Lines m={m} cls="is-edge" grow={1.6} />
        <Lines m={m} cls="is-wash" grow={-0.6} />
        <Things m={m} rand={rand} />
      </g>
    </>
  );
}

// 浮世绘：渐染的天、一轮日、青海波
function Ukiyo({ m, rand, id }: ArtProps) {
  const px = 60 + rand() * 80, ph = 34 + rand() * 42, slope = 1.1 + rand() * 0.8, fuji = rand() < 0.62, mist = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => [30 + rand() * 60, 64 + rand() * 74, 40 + rand() * 60]);
  let sea = "";
  for (let j = 0; j < 4; j++) for (let i = -1; i < 9; i++) { const x = 26 + i * 20 + (j % 2) * 10, y = 166 + j * 9; for (const r of [10, 6.6, 3.2]) sea += `M${f(x + 10 - r)} ${y}A${r} ${r} 0 0 1 ${f(x + 10 + r)} ${y}`; }
  return (
    <>
      <clipPath id={id("c")}><path d={TANZAKU} /></clipPath>
      <linearGradient id={id("s")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="a-sky1" /><stop offset="0.36" className="a-sky2" /><stop offset="0.62" className="a-sky2" /><stop offset="1" className="a-sky3" /></linearGradient>
      <path d={TANZAKU} fill={`url(#${id("s")})`} />
      <g clipPath={`url(#${id("c")})`}>
        <circle cx={f(74 + rand() * 52)} cy={f(70 + rand() * 14)} r={f(22 + rand() * 20)} className="a-sun" />
        {fuji && <><path d={`M${f(px - ph * slope * 1.5)} 164Q${f(px - ph * 0.45)} ${f(164 - ph * 0.62)} ${f(px - 8)} ${f(164 - ph)}H${f(px + 8)}Q${f(px + ph * 0.45)} ${f(164 - ph * 0.62)} ${f(px + ph * slope * 1.5)} 164Z`} className="a-peak" /><path d={`M${f(px - 8)} ${f(164 - ph)}H${f(px + 8)}L${f(px + 14)} ${f(176 - ph)}L${f(px + 7)} ${f(172 - ph)}L${f(px)} ${f(180 - ph)}L${f(px - 7)} ${f(172 - ph)}L${f(px - 14)} ${f(176 - ph)}Z`} className="a-cut" /></>}
        {mist.map(([x, y, w], i) => <path key={i} d={`M${f(x)} ${f(y)}h${f(w)}`} className="a-mist" />)}
        <path d="M26 164H174V194H26Z" className="a-sea" /><path d={sea} className="a-wave" />
      </g>
      <Soil m={m} />
      <Lines m={m} cls="is-edge" grow={2.4} />
      <Lines m={m} cls="is-wash" />
      <Things m={m} rand={rand} />
      <path d={TANZAKU} className="a-rim" />
      <path d="M152 14H166V44H152Z" className="gm-hot" /><path d="M159 18V40M155.5 23H162.5M155.5 31H162.5" className="a-seal" />
    </>
  );
}

// 包豪斯：几何色块上的一根等宽线
function Bauhaus({ m, rand, id }: ArtProps) {
  const s = shapeOf(rand), n = rand() < 0.55 ? 2 : 3, w = 192 / n, d = ["", "", "", ""];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = 4 + i * w, y = 4 + j * w, q = Math.floor(rand() * 4), kind = Math.floor(rand() * 6), c = (i + j * 2 + Math.floor(rand() * 2)) % 3;
    const X = q % 2 ? x + w : x, Y = q > 1 ? y + w : y, sx = q % 2 ? -1 : 1, sy = q > 1 ? -1 : 1, sweep = sx * sy > 0 ? 1 : 0;
    if (kind < 2) d[c] += `M${f(X)} ${f(Y)}h${f(sx * w)}A${f(w)} ${f(w)} 0 0 ${sweep} ${f(X)} ${f(Y + sy * w)}Z`;
    else if (kind === 2) d[c] += dot(x + w / 2, y + w / 2, w * 0.42);
    else if (kind === 3) d[c] += `M${f(x)} ${f(Y)}A${f(w / 2)} ${f(w / 2)} 0 0 ${sy > 0 ? 0 : 1} ${f(x + w)} ${f(Y)}Z`;
    else if (kind === 4) for (let k = 0; k < 5; k++) d[3] += `M${f(x + (k * w) / 5)} ${f(y)}h${f(w / 10)}v${f(w)}h${f(-w / 10)}Z`;
  }
  return (
    <>
      <clipPath id={id("c")}><path d={s.d} /></clipPath>
      <path d={s.d} className="a-ground" />
      <g clipPath={`url(#${id("c")})`}>{d.map((p, i) => <path key={i} d={p} className={`a-c${i + 1}`} />)}</g>
      <Soil m={m} />
      <Lines m={m} cls="is-gap" grow={5} />
      <Lines m={m} grow={0.8} />
      <Things m={m} rand={rand} />
    </>
  );
}

// 蓝晒：药水刷出的蓝底，植物留下的白影
function Cyan({ m, rand }: ArtProps) {
  const ghost = polar(4 + rand() * 9, rand() * TAU);
  let wash = "", streak = "";
  for (let i = 0; i < 24; i++) { const y = 23 + i * 6.5, a = 20 + rand() * 9, b = 180 - rand() * 9; wash += `M${f(a)} ${f(y)}L${f(b)} ${f(y - 1)}L${f(b - rand() * 7)} ${f(y + 7.4)}L${f(a + rand() * 6)} ${f(y + 7.4)}Z`; streak += line([[a + rand() * 40, y + 3], [b - rand() * 60, y + 2]]); }
  return (
    <>
      <path d={rough(SHEET, rand, 1.4)} className="a-ground" />
      <path d={wash} className="a-blue" /><path d={streak} className="a-streak" />
      <g transform={`translate(${f(ghost[0] - 100)} ${f(ghost[1] - 100)})`}><Lines m={m} cls="is-wash" grow={3} /></g>
      <Soil m={m} />
      <Brush m={m} half={(s, _l, u) => s.v.sw * (0.62 - 0.22 * u)} />
      <Things m={m} rand={rand} />
    </>
  );
}

// 莳绘的平面版：没有 WebGL 时代替材质版。只给极难达成的成就
function Makie({ m, rand, id }: ArtProps) {
  let dust = "", flakes = "";
  for (let i = 0; i < 520; i++) { const a = rand() * TAU, q = Math.pow(rand(), 0.45) * 84, [x, y] = polar(q, a); dust += dot(x, y, 0.25 + rand() * 0.55); }
  for (let i = 0; i < 26; i++) { const [x, y] = polar(50 + rand() * 34, rand() * TAU), s = 1 + rand() * 1.7; flakes += line([[x - s, y], [x, y - s * 1.3], [x + s, y], [x, y + s]]) + "Z"; }
  return (
    <>
      <clipPath id={id("c")}><path d={LOBED} /></clipPath>
      <linearGradient id={id("au")} x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" className="gm-s1" /><stop offset="0.35" className="gm-s2" /><stop offset="0.55" className="gm-s1" /><stop offset="0.8" className="gm-s3" /><stop offset="1" className="gm-s2" /></linearGradient>
      <radialGradient id={id("k")} cx="0.36" cy="0.26" r="0.8"><stop offset="0" className="a-lac1" /><stop offset="0.6" className="a-lac2" /></radialGradient>
      <path d={LOBED} fill={`url(#${id("k")})`} />
      <g clipPath={`url(#${id("c")})`}><path d={dust} className="a-dust" /><path d={flakes} className="a-flake" /></g>
      <path d={LOBED} fill="none" stroke={`url(#${id("au")})`} strokeWidth={4} />
      <path d={LOBED} className="a-inner" transform="translate(100 100) scale(.93) translate(-100 -100)" />
      <g transform="translate(100 100) scale(.94) translate(-100 -100)">
        <Soil m={m} />
        <Lines m={m} cls="is-edge" grow={2.2} />
        <Lines m={m} />
        <Things m={m} rand={rand} />
      </g>
    </>
  );
}

export const CLASSIC = { woodcut: Woodcut, porcelain: Porcelain, ukiyo: Ukiyo, bauhaus: Bauhaus, cyan: Cyan, gilt: Makie };
