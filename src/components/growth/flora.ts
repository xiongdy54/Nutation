// v49.301 / D474：花谱。幼苗开出的花由种子选定：正面看的与侧面看的，瓣形、层数、花心各不相同。
// 每片花瓣是单独一笔，按由后到前的次序给出；画法与材质只管把先后压叠的关系画出来。尺寸以花的半径为 1 书写，出笔时放大。
import { dot, line, polar } from "./medalArt";

type Rand = () => number;
/** heart：花心、花蕊、花萼 */
export interface Petal { d: string; heart?: boolean }
export interface Flower { id: FloraId; petals: Petal[]; /** 侧面看的花：从茎尖朝前伸出 */ side: boolean; /** 有上下之分，不随种子转动 */ upright?: boolean }

const TAU = Math.PI * 2;
interface Cut { r0?: number; p?: number; q?: number; notch?: number; teeth?: number; k?: number; bend?: number }
type Pen = (d: [number, number][], heart?: boolean) => void;

/** 一片花瓣：朝 a 方向，长 l、半宽 w。p、q 定最宽处的位置与瓣尖的圆尖，notch 是瓣尖的缺口，teeth 是瓣缘的齿 */
function petal(a: number, l: number, w: number, { r0 = 0.06, p = 0.8, q = 0.4, notch = 0, teeth = 0, k = 9, bend = 0 }: Cut = {}): [number, number][] {
  const top = Math.pow(p / (p + q), p) * Math.pow(q / (p + q), q), M = 15, side: [number, number][] = [];
  for (let i = 0; i <= M; i++) {
    const t = 1 - Math.pow(1 - i / M, 2), y = (w * Math.pow(t, p) * Math.pow(1 - t, q)) / top, e = t > 0.6 ? (t - 0.6) / 0.4 : 0;
    side.push([t * (1 - e * notch * Math.exp(-((y / (w * 0.42)) ** 2)) + e * teeth * Math.cos((y / w) * k)), y]);
  }
  return [...side.map(([t, y]) => [t, -y]), ...side.slice(0, -1).reverse()].map(([t, y]) => {
    const x = r0 + t * (l - r0), z = y + bend * t * t, c = Math.cos(a), s = Math.sin(a);
    return [x * c - z * s, x * s + z * c];
  });
}
/** 一轮花瓣 */
const whorl = (pen: Pen, r: Rand, n: number, l: number, w: number, off: number, cut?: Cut, wild = 0.05) => {
  for (let i = 0; i < n; i++) pen(petal(((i + off) / n) * TAU + (r() - 0.5) * wild, l * (1 + (r() - 0.5) * wild), w, cut));
};
const disc = (R: number, x = 0, y = 0): [number, number][] => Array.from({ length: 25 }, (_, i) => polar(R, (i / 24) * TAU, x, y));

const FRONT = {
  /** 樱：瓣尖有缺口 */
  sakura: (pen: Pen, r: Rand) => { whorl(pen, r, 5, 1, 0.41, 0, { p: 0.75, q: 0.42, notch: 0.17 }); },
  /** 梅：五片圆瓣 */
  plum: (pen: Pen, r: Rand) => { whorl(pen, r, 5, 0.98, 0.5, 0, { p: 0.95, q: 0.5 }); },
  daisy: (pen: Pen, r: Rand) => { const n = 13 + Math.floor(r() * 5); whorl(pen, r, n, 1, 2.35 / n, 0, { r0: 0.2, p: 0.5, q: 0.3 }, 0.08); pen(disc(0.27), true); },
  cosmos: (pen: Pen, r: Rand) => { whorl(pen, r, 8, 1, 0.31, 0, { p: 0.8, q: 0.24, teeth: 0.05, k: 8 }); pen(disc(0.17), true); },
  sunflower: (pen: Pen, r: Rand) => { whorl(pen, r, 14, 1, 0.17, 0.5, { r0: 0.3, p: 0.6, q: 0.8 }); whorl(pen, r, 14, 0.93, 0.17, 0, { r0: 0.3, p: 0.6, q: 0.8 }); pen(disc(0.44), true); pen(disc(0.2), true); },
  /** 百合：三前三后，瓣尖外卷 */
  lily: (pen: Pen, r: Rand) => { const b = (r() - 0.5) * 0.24; whorl(pen, r, 3, 1, 0.23, 0.5, { p: 0.8, q: 0.85, bend: b }); whorl(pen, r, 3, 1, 0.29, 0, { p: 0.8, q: 0.85, bend: b }); },
  /** 铁线莲：阔而尖 */
  clematis: (pen: Pen, r: Rand) => { const n = 6 + Math.floor(r() * 3); whorl(pen, r, n, 1, 2.1 / n, 0, { p: 0.85, q: 0.62 }); pen(disc(0.15), true); },
  mum: (pen: Pen, r: Rand) => { [[17, 1, 0.115], [14, 0.78, 0.115], [11, 0.56, 0.11], [7, 0.34, 0.1]].forEach(([n, l, w], i) => whorl(pen, r, n, l, w, i * 0.5, { p: 0.5, q: 0.32 }, 0.1)); },
  /** 山茶：一轮压一轮的圆瓣 */
  camellia: (pen: Pen, r: Rand) => { [[7, 1, 0.44], [6, 0.78, 0.38], [5, 0.56, 0.32], [4, 0.36, 0.23]].forEach(([n, l, w], i) => whorl(pen, r, n, l, w, i * 0.5, { p: 0.95, q: 0.45 }, 0.04)); pen(disc(0.09), true); },
  /** 牡丹：瓣缘起皱，层数最多 */
  peony: (pen: Pen, r: Rand) => { [[8, 1, 0.42], [7, 0.82, 0.38], [7, 0.63, 0.31], [5, 0.45, 0.26]].forEach(([n, l, w], i) => whorl(pen, r, n, l, w, i * 0.5 + r() * 0.2, { p: 0.95, q: 0.34, teeth: 0.045, k: 11, notch: 0.08 }, 0.14)); pen(disc(0.15), true); },
  /** 虞美人：四片阔瓣两两相叠 */
  poppy: (pen: Pen, r: Rand) => { for (const o of [0, 1]) for (const s of [0, 2]) pen(petal(((o + s) / 4) * TAU + (r() - 0.5) * 0.1, o ? 0.95 : 1, 0.7, { p: 0.9, q: 0.42, teeth: 0.02, k: 12 })); pen(disc(0.2), true); },
  anemone: (pen: Pen, r: Rand) => { whorl(pen, r, 6, 1, 0.4, 0.5, { p: 0.85, q: 0.5 }); whorl(pen, r, 6, 0.86, 0.36, 0, { p: 0.85, q: 0.5 }); pen(disc(0.2), true); },
  /** 茉莉：瓣瓣旋着开 */
  jasmine: (pen: Pen, r: Rand) => { const n = 6 + Math.floor(r() * 3), b = r() < 0.5 ? 0.3 : -0.3; whorl(pen, r, n, 0.98, 1.6 / n, 0, { p: 0.95, q: 0.5, bend: b }, 0.03); pen(disc(0.1), true); },
  waterlily: (pen: Pen, r: Rand) => { [[9, 1, 0.24], [9, 0.8, 0.22], [7, 0.58, 0.2]].forEach(([n, l, w], i) => whorl(pen, r, n, l, w, i * 0.5, { p: 0.8, q: 0.72 })); pen(disc(0.2), true); },
  magnolia: (pen: Pen, r: Rand) => { whorl(pen, r, 3, 1, 0.36, 0.5, { p: 1.3, q: 0.45 }); whorl(pen, r, 3, 0.97, 0.38, 0, { p: 1.3, q: 0.45 }); whorl(pen, r, 3, 0.56, 0.24, 0.5, { p: 1.2, q: 0.5 }); pen(disc(0.12), true); }
};
const UP = -Math.PI / 2;
const UPRIGHT = {
  /** 蝴蝶兰：三片萼、两片阔瓣、一片唇 */
  orchid: (pen: Pen) => {
    for (const a of [0, 2.22, -2.22]) pen(petal(UP + a, 0.96, 0.27, { p: 0.8, q: 0.55 }));
    for (const s of [-1, 1]) pen(petal(UP + s * 1.36, 1.02, 0.5, { p: 0.62, q: 0.42 }));
    for (const s of [-1, 1]) pen(petal(-UP + s * 0.75, 0.36, 0.13, { p: 0.8, q: 0.5 }), true);
    pen(petal(-UP, 0.5, 0.17, { p: 0.9, q: 0.7 }), true);
  },
  /** 三色堇 */
  pansy: (pen: Pen) => {
    for (const s of [-1, 1]) pen(petal(UP + s * 0.46, 1, 0.5, { p: 0.9, q: 0.42 }));
    for (const s of [-1, 1]) pen(petal(UP + s * 1.62, 0.92, 0.46, { p: 0.9, q: 0.42 }));
    pen(petal(-UP, 0.92, 0.6, { p: 0.9, q: 0.38, notch: 0.1 })); pen(disc(0.12), true);
  },
  /** 鸢尾：三片垂瓣、三片旗瓣 */
  iris: (pen: Pen) => {
    pen(petal(UP, 0.94, 0.36, { p: 0.62, q: 0.42 }));
    for (const s of [-1, 1]) pen(petal(UP + s * 0.62, 1, 0.33, { p: 0.62, q: 0.42, bend: -s * 0.16 }));
    for (const s of [-1, 1]) pen(petal(-UP - s * 1.12, 1.02, 0.36, { p: 0.72, q: 0.42, bend: s * 0.24 }));
    pen(petal(-UP, 0.98, 0.42, { p: 0.72, q: 0.42 })); pen(petal(-UP, 0.56, 0.1, { p: 0.6, q: 0.7 }), true);
  }
};
/** 侧面看：从茎尖（原点）朝 +x 开 */
const SIDE = {
  /** 郁金香 */
  tulip: (pen: Pen) => { pen(petal(0, 1.72, 0.44, { p: 0.6, q: 0.5 })); for (const s of [-1, 1]) pen(petal(s * 0.3, 1.68, 0.4, { p: 0.55, q: 0.55, bend: -s * 0.22 })); pen(petal(0, 1.46, 0.46, { p: 0.5, q: 0.55 })); },
  /** 莲：半开 */
  lotus: (pen: Pen) => { pen(petal(0, 1.6, 0.36, { p: 0.7, q: 0.7 })); for (const [a, l] of [[0.34, 1.56], [0.72, 1.42], [1.14, 1.2]]) for (const s of [-1, 1]) pen(petal(s * a, l, 0.33, { p: 0.7, q: 0.7, bend: -s * 0.2 })); for (const s of [-1, 1]) pen(petal(s * 0.4, 1.14, 0.32, { p: 0.65, q: 0.7, bend: -s * 0.12 })); pen(petal(0, 1.02, 0.36, { p: 0.65, q: 0.7 })); },
  /** 康乃馨：扇开的齿瓣 */
  carnation: (pen: Pen, r: Rand) => { for (const [n, l, sp] of [[7, 1.62, 1.06], [6, 1.36, 0.86], [4, 1.1, 0.56]]) for (let i = 0; i < n; i++) { const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1), a = ((n % 2 ? k : k + 0.5) / ((n - 1) / 2)) * sp; pen(petal(a + (r() - 0.5) * 0.08, l, 0.33, { p: 1.3, q: 0.22, teeth: 0.055, k: 10 })); } pen(petal(0, 0.62, 0.2, { r0: -0.08, p: 0.4, q: 0.3 }), true); },
  /** 番红花 */
  crocus: (pen: Pen) => { for (const s of [-1, 1]) pen(petal(s * 0.52, 1.62, 0.26, { p: 0.9, q: 0.55, bend: -s * 0.1 })); pen(petal(0, 1.7, 0.3, { p: 0.9, q: 0.55 })); pen(petal(0, 1.3, 0.07, { p: 0.7, q: 0.3 }), true); for (const s of [-1, 1]) pen(petal(s * 0.24, 1.5, 0.29, { p: 0.85, q: 0.55 })); }
};
/** 只在花开得够大时才用：小了就糊成一团 */
const BIG = {
  /** 绣球：许多四瓣小花聚成一团 */
  hydrangea: (pen: Pen, r: Rand) => { for (let i = 13; i >= 0; i--) { const [x, y] = polar(0.75 * Math.sqrt((i + 0.4) / 13.5), i * 2.39996, 0, 0), t = r() * 1.6; for (let j = 0; j < 4; j++) pen(petal(t + (j * TAU) / 4, 0.27, 0.13, { r0: 0.02, p: 0.9, q: 0.45 }).map(([a, b]) => [a + x, b + y])); pen(disc(0.045, x, y), true); } },
  dahlia: (pen: Pen, r: Rand) => { [[15, 1, 0.17], [14, 0.84, 0.16], [13, 0.68, 0.145], [10, 0.51, 0.13], [7, 0.34, 0.11]].forEach(([n, l, w], i) => whorl(pen, r, n, l, w, i * 0.5, { p: 0.75, q: 0.6 }, 0.02)); pen(disc(0.12), true); }
};
const ALL = { ...FRONT, ...UPRIGHT, ...SIDE, ...BIG };
export type FloraId = keyof typeof ALL | "dandelion";
export const FLORA = [...Object.keys(ALL), "dandelion"] as FloraId[];
const SMALL = FLORA.filter((k) => !(k in BIG) && k !== "dandelion" && k !== "mum");
/** 瓣数多的花放到镜面金属上，反光会碎成一片 */
const DENSE: FloraId[] = ["mum", "camellia", "peony", "waterlily", "sunflower", "hydrangea", "dahlia", "dandelion"];

const big = (d: [number, number][], R: number) => line(d.map(([x, y]) => [x * R, y * R])) + "Z";
/** 花蕊：细丝顶一粒药 */
const stamens = (n: number, l: number, off: number, R: number): Petal[] => Array.from({ length: n }, (_, i): Petal => {
  const a = ((i + off) / n) * TAU, q = l * (i % 2 ? 1 : 0.84), [x, y] = polar(q, a, 0, 0);
  return { d: big(petal(a, q, 0.022, { p: 0.1, q: 0.1 }), R) + dot(x * R, y * R, 0.055 * R), heart: true };
});
const STAMENS: Partial<Record<FloraId, [number, number]>> = { sakura: [9, 0.4], plum: [11, 0.44], lily: [6, 0.58], anemone: [12, 0.34], poppy: [12, 0.36], clematis: [10, 0.32], magnolia: [8, 0.26] };

/** 由种子开出一朵花，半径 R；lead 是花冠占主角的构图；only 指定花种，"plain" 只避开多瓣的 */
export function flowerOf(r: Rand, R: number, lead: boolean, only?: FloraId | "plain"): Flower {
  const from = (lead ? FLORA : SMALL).filter((k) => only !== "plain" || !DENSE.includes(k)), id = only && only !== "plain" ? only : from[Math.floor(r() * from.length)], petals: Petal[] = [];
  if (id === "dandelion") {
    const n = 34;
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU, q = i % 2 ? 0.95 : 0.7, [x, y] = polar(q, a, 0, 0); petals.push({ d: big(petal(a, q, 0.016, { p: 0.1, q: 0.1 }), R) + dot(x * R, y * R, 0.062 * R) }); }
    petals.push({ d: big(disc(0.17), R), heart: true });
    return { id, petals, side: false };
  }
  ALL[id]((d, heart) => petals.push({ d: big(d, R), heart }), r);
  const st = STAMENS[id];
  if (st) petals.push(...stamens(st[0], st[1], r(), R), { d: big(disc(0.1), R), heart: true });
  return { id, petals, side: id in SIDE, upright: id in UPRIGHT };
}
