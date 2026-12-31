// v49.299 / D472：勋章的构图。只回答「茎怎么长」，不管用什么画法（画法见 styles.tsx）。
// 圈数、折断处、长度、点数来自复习记录；圈的大小与疏密、起身与收尾的姿态、朝向、粗细、叶形由种子连续取值，不代表数据。
import type { GrowthEventHit, GrowthStep } from "../../lib/growth";
import { C, f, hash, rng, spiralDots } from "./medalArt";
import { flowerOf, type FloraId, type Petal } from "./flora";
import { bez, bough, coil, fit, grow, hideNear, lerp, resample, twine, vine, type GrowOpt, widthAt, type P, type Vine } from "./stem";
import { blade, LEAVES, leavesOf } from "./StemLine";

/** main 这次长出的；past 折断之前的；old 从前的、作对照的 */
export interface Strand { v: Vine; role: "main" | "past" | "old"; from?: number; to?: number; t0: number; dur: number }
export type Prop =
  | { k: "band"; x: number; y: number; deg: number; t: number }
  | { k: "pole"; v: Vine }
  | { k: "mark"; y: number }
  | { k: "stone"; x: number; y: number }
  | { k: "seed"; x: number; y: number }
  | { k: "dots"; bands: string[] }
  /** 侧叶与小苗的叶；old 表示属于从前的那株 */
  | { k: "leaf"; x: number; y: number; deg: number; s: number; d: string; t: number; old?: boolean }
  /** 摊开的书，由后到前一层层的书页 */
  | { k: "book"; x: number; y: number; sheets: string[] }
  | { k: "num"; n: number }
  /** 茎尖开出的花，品种见 flora.ts */
  | { k: "flower"; id: FloraId; x: number; y: number; deg: number; r: number; petals: Petal[] };
export interface Motif {
  strands: Strand[];
  props: Prop[];
  ground: { y: number; x0: number; x1: number; gaps: [number, number][] } | null;
  /** 茎尖与它的朝向（度），画法在这里收笔 */
  tip: { x: number; y: number; deg: number };
  leaf?: string;
}

type Rand = () => number;
/** 在 a..b 间取值；轮廓示意用的随机数恒为 0.5，得到居中的标准姿态 */
const va = (r: Rand, a: number, b: number) => a + (b - a) * r();
/** 茎的姿态：每圈大小不一，间距、起身、收尾各有不同 */
const pose = (r: Rand, o: GrowOpt): GrowOpt => {
  const lean = va(r, 0.68, 1.32), swap = r() < 0.42; // 有时一圈左一圈右，像茎在试探
  return { ...o, turns: o.loops.map((_, i) => (swap && i % 2 ? -1 : 1)), loops: o.loops.map((q, i) => q * va(r, 0.72, 1.28) * Math.pow(lean, i)), lead: (o.lead ?? 26) * va(r, 0.45, 1.7), gap: (o.gap ?? 1.25) * va(r, 0.95, 1.9), tail: (o.tail ?? 40) * va(r, 0.6, 1.8), from: (o.from ?? -0.6) + va(r, -0.45, 0.45), to: (o.to ?? 0.7) + va(r, -0.55, 0.55) };
};
const loopsOf = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));
const tipOf = (pts: P[]) => {
  const e = pts[pts.length - 1], b = pts[Math.max(0, pts.length - 7)];
  return { x: e.x, y: e.y, deg: (Math.atan2(e.y - b.y, e.x - b.x) * 180) / Math.PI };
};
/** 从前的小株也长着叶，不留光秃秃的线头 */
const topLeaf = (v: Vine, s: number, t: number): Prop => ({ k: "leaf", ...tipOf(v.pts), s, d: LEAVES, t, old: true });
const main = (v: Vine, t0 = 0, dur = 0.8): Strand => ({ v, role: "main", t0, dur });
const old = (v: Vine, t0 = 0, dur = 0.3): Strand => ({ v, role: "old", t0, dur });

/** 每次复习在整根茎上的位置：间隔越长，这一段长得越多 */
function marks(steps: GrowthStep[]): number[] {
  const w = steps.map((s) => 0.8 + Math.log1p(Math.max(0, s.gap ?? 0)));
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return w.map((x) => (acc += x) / sum);
}

// 断茎接续
function mended(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const steps = hit.viz.steps, m = marks(steps);
  const v = vine(fit(grow(pose(r, { loops: [[19], [17, 14], [17, 14], [14, 12, 10]][Math.floor(r() * 4)], hand, lead: 24, tail: 34 })), C, 152, va(r, 70, 104), va(r, 92, 108)), va(r, 4.3, 5.7));
  const n = v.pts.length;
  const cuts = steps.map((s, i) => (s.lapse ? m[i] : -1)).filter((u) => u >= 0).slice(-4).map((u) => {
    let i = Math.round(Math.max(0.1, Math.min(0.84, u)) * (n - 1));
    const clear = (j: number) => { for (let q = j - 8; q <= j + 8; q++) if (v.cover[q]) return false; return true; };
    while (i < n - 12 && !clear(i)) i += 1; // 接口不落在交叉处
    return i / (n - 1);
  }).filter((u, i, a) => i === 0 || u - a[i - 1] > 0.07);
  const last = cuts.length ? cuts[cuts.length - 1] : 0, e = 5 / v.L, seg = [0, ...cuts];
  return {
    strands: seg.map((a, i) => ({ v, role: a === last ? "main" : "past", from: i ? a + e : 0, to: i < seg.length - 1 ? seg[i + 1] - e : 1, t0: 0, dur: 0.8 })),
    props: cuts.map((u) => {
      const i = Math.round(u * (n - 1)), p = v.pts[i], q = v.pts[Math.min(n - 1, i + 2)];
      return { k: "band", x: p.x, y: p.y, deg: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI, t: u * 0.8 + 0.1 };
    }),
    ground: { y: 150, x0: 48, x1: 152, gaps: [[v.pts[0].x, 7]] }, tip: tipOf(v.pts)
  };
}

// 攀过上次停下的刻度
function climber(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const ev = hit.evidence, top = 56;
  const y = (k: number) => 150 - (150 - top) * k;
  const raw = vine(twine(C, 151, top, r() < 0.6 ? 2 : 3).map((p) => ({ ...p, x: C + (p.x - C) * hand })), va(r, 4.2, 5.4));
  const pole = vine(resample([[C, 152], [C, 36]]), 3, 0);
  return {
    strands: [main(hideNear(raw, pole.pts, 4.4, (p) => p.w < 0))],
    props: [
      { k: "mark", y: y(Math.max(0.12, Math.min(0.9, (ev.failDays || 0) / (ev.passDays || 1)))) },
      { k: "pole", v: hideNear(pole, raw.pts.filter((p, i) => p.w > 0 && !raw.cover[i]), 4.6) }
    ],
    ground: { y: 152, x0: 50, x1: 150, gaps: [[C, 9]] }, tip: tipOf(raw.pts)
  };
}

// 从多圈到一圈
function quick(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const ev = hit.evidence;
  const was = vine(fit(grow(pose(r, { loops: Array(loopsOf((ev.fromMs || 1) / (ev.toMs || 1), 2, 4)).fill(10), hand: -hand as 1 | -1, lead: 12, gap: 1.1, tail: 16, from: -0.35, to: 0.35 })), C - hand * 34, 150, 40, 92), 2.4);
  const now = vine(fit(grow(pose(r, { loops: [19], hand, lead: 30, tail: 42 })), C + hand * 22, 150, 62, 97), 5);
  return { strands: [old(was, 0, 1), main(now, 0, 0.45)], props: [topLeaf(was, 0.5, 1)], ground: { y: 150, x0: 46, x1: 154, gaps: [[was.pts[0].x, 5], [now.pts[0].x, 7]] }, tip: tipOf(now.pts) };
}

// 绕过石头，笔直生长
function rock(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const rand = rng(hash(hit.entityId));
  const n = loopsOf(hit.viz.steps.filter((s) => s.lapse).length, 1, 3);
  const v = vine(fit(grow(pose(r, { loops: Array.from({ length: n }, () => 11 + rand() * 4), hand, lead: 14, gap: 1.1, tail: 62, from: -0.4, to: 0.22 })), C + hand * 14, 149, 66, 100), 5);
  const x = C - hand * 41;
  return { strands: [main(v)], props: [{ k: "stone", x, y: 150 }], ground: { y: 150, x0: 36, x1: 164, gaps: [[v.pts[0].x, 7], [x, 24]] }, tip: tipOf(v.pts) };
}

// 俯视的盘旋：一圈一个月
function months(n: number, hand: 1 | -1, r: Rand): Motif {
  const wide = n > 99;
  const v = vine(coil(C, C, 27, wide ? 63 : va(r, 54, 62), n / 30, va(r, -Math.PI, Math.PI / 2)).map((p) => ({ ...p, x: C + (p.x - C) * hand })), wide ? 3 : 5, wide ? 0 : 0.8, 1);
  return { strands: [main(v)], props: [{ k: "num", n }], ground: null, tip: tipOf(v.pts) };
}

// 长得最远的一枝：绕一圈后远远舒展出去，梢头扬起，两侧错落生叶。历次纪录由旁边的小图画，叶数不代表数据
function reaching(hand: 1 | -1, r: Rand): Motif {
  const { pts, open } = bough(va(r, 14, 19), hand, va(r, 1.25, 1.6), va(r, 0.25, 0.7), va(r, 140, 170));
  const v = vine(fit(pts, C, 153, 126, va(r, 100, 112)), va(r, 4.4, 5.4)), n = v.pts.length;
  const N = 4 + Math.floor(r() * 2), first = r() < 0.5 ? 1 : -1, l = va(r, 21, 26), w = va(r, 5.4, 7.2), open_ = va(r, 38, 54);
  const leaves = Array.from({ length: N }, (_, i): Prop => {
    const u = lerp(open + 0.07, 0.9, i / (N - 1)), j = Math.round(u * (n - 1)), p = v.pts[j], q = v.pts[Math.min(n - 1, j + 2)], side = first * (i % 2 ? -1 : 1);
    return { k: "leaf", x: p.x, y: p.y, deg: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + side * open_, s: 1.06 - 0.36 * (i / (N - 1)), d: blade(0, l, w, -side * 3.4), t: u * 0.8 };
  });
  return { strands: [main(v)], props: leaves, ground: { y: 153, x0: 40, x1: 160, gaps: [[v.pts[0].x, 7]] }, tip: tipOf(v.pts) };
}

// 难的时候绕得多，最后开出花冠
function crowned(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const hard = hit.viz.steps.filter((s) => s.r === "again" || s.r === "hard").length;
  const v = vine(fit(grow(pose(r, { loops: Array(loopsOf(hard / 3, 1, 2)).fill(12), hand, lead: 16, gap: 1.1, tail: 44, from: -0.5, to: 0.15 })), C, 158, 66, 92, "end"), 4.8);
  const tip = tipOf(v.pts); // 花在 flowering 里开
  return { strands: [main(v, 0, 0.6)], props: [], ground: { y: 154, x0: 56, x1: 144, gaps: [[v.pts[0].x, 7]] }, tip };
}

/** 一丛正常分叉的根，像倒过来的树枝：一条主根，两侧斜着扎下几条，各自再分出更细的须根，越远越细。
 *  不画等粗的长弯（像触手）、不成对平行（像肋骨）、不只画一条（像虫子）——用户 2027-01-01 依次否决 */
function rootsOf(x: number, y: number, depth: number, sw: number, r: Rand, fine = 2): Vine[] {
  const out: Vine[] = [];
  const dig = (x0: number, y0: number, a: number, l: number, w: number, level: number) => {
    // a 是偏离竖直的角度，扎得越远越朝下
    const e = a * 0.62 + va(r, -0.1, 0.1), k = l * 0.36;
    const x1 = x0 + Math.sin((a + e) / 2) * l, y1 = y0 + Math.cos((a + e) / 2) * l;
    const v = vine(resample(bez([x0, y0], [x0 + Math.sin(a) * k, y0 + Math.cos(a) * k], [x1 - Math.sin(e) * k, y1 - Math.cos(e) * k], [x1, y1])), w, 1.75);
    out.push(v);
    if (level <= 0 || l < 7) return;
    const n = l > 30 ? 3 : l > 18 ? 2 : 1;
    let side = r() < 0.5 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const u = 0.28 + (0.56 * (i + va(r, 0.1, 0.7))) / n, p = v.pts[Math.round(u * (v.pts.length - 1))];
      dig(p.x, p.y, Math.max(-1.2, Math.min(1.2, a * (1 - u * 0.45) + side * va(r, 0.42, 0.72))), l * (1 - u) * va(r, 0.62, 0.86) + 3, w * widthAt(v, u) * 0.66, level - 1);
      side = -side;
    }
  };
  dig(x, y, va(r, -0.08, 0.08), depth, sw, fine);
  for (const [a, l] of [[-0.66, 0.86], [0.62, 0.9], [-1.2, 0.8], [1.18, 0.76]]) dig(x + Math.sign(a) * sw * 0.2, y + 0.5, a + va(r, -0.1, 0.1), depth * l * va(r, 0.9, 1.08), sw * (Math.abs(a) > 1 ? 0.56 : 0.7), fine - 1);
  return out;
}

// 根扎的深度即记住率；main 的一截是这个月越过上个月深度、多扎下去的
function roots(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const a = hit.evidence.beforeCurve ?? [], b = hit.evidence.afterCurve ?? [], mean = (q: number[]) => q.reduce((x, y) => x + y, 0) / (q.length || 1);
  const lo = Math.min(...a, ...b, 0.9) - 0.1, y0 = 104, len = (q: number) => 26 + 34 * Math.max(0, Math.min(1, (q - lo) / (1 - lo)));
  const was = len(mean(a)), now = Math.max(was + 8, len(b[b.length - 1] ?? 1));
  const v = vine(fit(grow(pose(r, { loops: [14], hand, lead: 16, tail: 30 })), C, y0, 60, 68, "start"), 4.8);
  const strands = rootsOf(C, y0, now, 4.6, r).flatMap((q): Strand[] => {
    const i = q.pts.findIndex((p) => p.y > y0 + was), u = i < 0 ? 1 : q.pts[i].s / q.L;
    return [...(u > 0.04 ? [{ v: q, role: "old" as const, to: u, t0: 0, dur: 0.4 }] : []), ...(u < 0.96 ? [{ v: q, role: "main" as const, from: u, t0: 0.25, dur: 0.5 }] : [])];
  });
  return { strands: [...strands, main(v, 0.35, 0.4)], props: [], ground: { y: y0, x0: 34, x1: 166, gaps: [[C, 7]] }, tip: tipOf(v.pts) };
}

/** 摊开的书：左右各一叠书页，由后到前三层，上缘弓起、书口圆转，整本没有直角 */
function openBook(): string[] {
  const leaf = (s: number, w: number, dy: number) => {
    const p = (x: number, y: number) => `${f(s * x)} ${f(y + dy)}`;
    return `M${p(1, 7)}C${p(12, -3)} ${p(w * 0.66, -4)} ${p(w - 3, 3)}Q${p(w + 0.5, 4)} ${p(w, 0.5)}L${p(w - 2.5, -17)}Q${p(w - 3, -20)} ${p(w - 6, -21)}C${p(w * 0.6, -27)} ${p(12, -26)} ${p(1, -15)}Z`;
  };
  return [[56, 7], [53, 3.5], [50, 0]].flatMap(([w, dy]) => [leaf(-1, w, dy), leaf(1, w, dy)]);
}
// 茎从摊开的书脊里长出来；每 50 张卡多绕一圈
function fromBook(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const y0 = 148, v = vine(fit(grow(pose(r, { loops: [15, 13, 11].slice(0, loopsOf((hit.evidence.count || 50) / 50, 1, 3)), hand, lead: 24, gap: 1.15, tail: 30, from: -0.3 })), C, y0 - 11, 74, 94, "start"), 4.8);
  return { strands: [main(v, 0.2)], props: [{ k: "book", x: C, y: y0, sheets: openBook() }], ground: null, tip: tipOf(v.pts) };
}

// 在已有的小苗旁新发一株
function seedling(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const others = (hit.viz.domains ?? []).filter((d) => d !== hit.entityId).slice(-6), y0 = 132;
  const near = others.map((d, i) => {
    const side = i % 2 ? 1 : -1, far = Math.floor(i / 2);
    const q = rng(hash(d)), lean = 0.12 + q() * 0.3;
    return vine(fit(grow({ loops: [], hand: side, lead: 14, tail: 16, from: -lean, to: lean * 1.6 }), C + side * (42 + far * 15), y0, 16, 20 + q() * 12 - far * 3, "start"), 2.6, 0.6);
  });
  const v = vine(fit(grow(pose(r, { loops: [19], hand, lead: 34, tail: 38, from: -0.5 })), C, y0 + 14, 64, 98, "start"), 5);
  return {
    strands: [...near.map((n, i) => old(n, i * 0.04, 0.25)), ...rootsOf(C, y0 + 17, 25, 2.7, r, 1).map((q) => old(q)), main(v, 0.1)],
    props: [{ k: "seed", x: C, y: y0 + 16 }, ...near.map((n, i) => topLeaf(n, 0.44, 0.25 + i * 0.04))],
    ground: { y: y0, x0: 32, x1: 168, gaps: [[v.pts.find((p) => p.y <= y0)?.x ?? C, 8], ...near.map((n): [number, number] => [n.pts[0].x, 3])] },
    tip: tipOf(v.pts)
  };
}

// 一颗籽一张卡
function seedHead(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  const v = vine(coil(C, C, 57, 65, va(r, 0.7, 1), va(r, -Math.PI, Math.PI / 2)).map((p) => ({ ...p, x: C + (p.x - C) * hand })), 4.4, 0.8, 1);
  return { strands: [main(v, 0.3, 0.55)], props: [{ k: "dots", bands: spiralDots(Math.min(hit.evidence.count || 100, 2000), 52).bands }], ground: null, tip: tipOf(v.pts) };
}

/** only 指定花种（看样张与测试用） */
export function motifOf(hit: GrowthEventHit, rand: Rand = () => 0.5, only?: FloraId | "plain"): Motif {
  const hand = rand() < 0.5 ? -1 : 1, leaf = leavesOf(rand);
  const m = { ...compose(hit, hand, rand), leaf };
  // 约七成的幼苗开花，其余留着新叶；数字与籽盘占主角的两种构图不开花
  const lead = hit.type === "turned-easy", bare = hit.type.startsWith("retention-1") || hit.type === "retention-60" || hit.type === "total-gate";
  return lead || (!bare && Math.abs(rand() - 0.5) > 0.15) ? flowering(m, rand, lead, only) : m;
}
/** 在茎尖开花。侧面看的花把茎收短一截，让花托接在茎上，花不会伸出画面 */
function flowering(m: Motif, r: Rand, lead: boolean, only?: FloraId | "plain"): Motif {
  const room = 84 - Math.hypot(m.tip.x - C, m.tip.y - C), R = lead ? va(r, 32, 39) : Math.max(15, Math.min(va(r, 18, 23), room)), turn = r() * 360, fl = flowerOf(r, R, lead, only);
  // 末端就是茎尖的那一条才是茎；根也是 main，不能开花
  const s = m.strands.findIndex((q) => { const e = q.v.pts[q.v.pts.length - 1]; return q.role === "main" && (q.to ?? 1) === 1 && e.x === m.tip.x && e.y === m.tip.y; }), st = m.strands[s];
  if (!st) return m;
  const { v } = st, back = fl.side ? R * 1.05 : 0, cut = Math.max((st.from ?? 0) + 0.05, 1 - back / v.L), j = Math.max(3, Math.min(v.pts.length - 1, Math.round(cut * (v.pts.length - 1)))), p = v.pts[j], q = v.pts[j - 3];
  const deg = fl.side ? (Math.atan2(p.y - q.y, p.x - q.x) * 180) / Math.PI : fl.upright ? (turn - 180) * 0.08 : turn;
  return { ...m, strands: m.strands.map((o, i) => (i === s ? { ...o, to: fl.side ? cut : 1 - (R * 0.3) / v.L } : o)), props: [...m.props, { k: "flower", id: fl.id, x: p.x, y: p.y, deg, r: R, petals: fl.petals }] };
}
function compose(hit: GrowthEventHit, hand: 1 | -1, r: Rand): Motif {
  switch (hit.type) {
    case "lapse-surpass": return climber(hit, hand, r);
    case "recall-faster": return quick(hit, hand, r);
    case "leech-recovery": return rock(hit, hand, r);
    case "retention-60": return months(60, hand, r);
    case "retention-180": return months(180, hand, r);
    case "farthest-recall": return reaching(hand, r);
    case "turned-easy": return crowned(hit, hand, r);
    case "retention-up": return roots(hit, hand, r);
    case "material": return fromBook(hit, hand, r);
    case "domain-entry": return seedling(hit, hand, r);
    case "total-gate": return seedHead(hit, hand, r);
    default: return mended(hit, hand, r);
  }
}
