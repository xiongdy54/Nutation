// v49.300 / D473：一枚勋章长什么样，由触发它的那次复习算出来。
// 种子（成就 + 触发序号）决定画法、配色、外形、茎的走势、叶形与纹理：同类成就几乎不会重样，同一枚勋章永远不变。
// 成就分两档：困难的用金色莳绘，其余用日常画法。
import type { GrowthEventHit } from "../../lib/growth";
import { MATERIALS, type MaterialId } from "./materials";
import { hash, rng } from "./medalArt";

/** 平面画法：线条、版画、印刷与点阵 */
export const FLAT = ["line", "code", "woodcut", "atlas", "porcelain", "matisse", "engrave", "ukiyo", "bauhaus", "halftone", "cyan"] as const;
export type FlatId = (typeof FLAT)[number];
export type ArtId = FlatId | MaterialId | "gilt";
/** 材质与平面画法交错排开，按档位依次换画法时不会连着出现同一路 */
export const DAILY: ArtId[] = (() => {
  const cast = (Object.keys(MATERIALS) as MaterialId[]).filter((k) => k !== "makie"), out: ArtId[] = [], step = 37;
  for (let i = 0; i < cast.length; i++) { out.push(cast[(i * step) % cast.length]); if (i % 3 === 1 && FLAT[(i - 1) / 3]) out.push(FLAT[(i - 1) / 3]); }
  for (const k of FLAT) if (!out.includes(k)) out.push(k);
  return out;
})();
/** 用大格子拼图案的几种写不清数字和密集的籽，这两类勋章不用它们 */
const COARSE: ArtId[] = ["cross", "knit", "sequin", "seurat", "pixel", "brick"];
/** 镜面、拼块与粗针脚上不开多瓣的花：细瓣会碎成一片 */
const BROAD: ArtId[] = [...COARSE, "chrome", "titanium", "damascus", "obsidian", "ferro", "hammered", "filigree", "mosaic", "vitrail", "vangogh", "lava", "ice"];
export const bloomOf = (art: ArtId) => (BROAD.includes(art) ? "plain" as const : undefined);
export const isCast = (art: ArtId): art is MaterialId => art in MATERIALS;
/** 没有 WebGL 的机器上改用平面画法 */
export const flatOf = (look: Look): Look => (isCast(look.art) ? { ...look, art: look.art === "makie" ? "gilt" : FLAT[look.seed % FLAT.length] } : look);
export interface Look { art: ArtId; tint: number; seed: number }
export const TINTS = 3;

/** 极难达成：长期记忆满一千张、隔一年仍记得、一本书或一个领域五百张 */
export function isPrecious(hit: Pick<GrowthEventHit, "type" | "evidence">): boolean {
  const ev = hit.evidence;
  return (hit.type === "total-gate" && (ev.count ?? 0) >= 1000) || (hit.type === "farthest-recall" && (ev.days ?? 0) >= 365) || (hit.type === "material" && (ev.count ?? 0) >= 500);
}
export function artOf(hit: GrowthEventHit): Look {
  const seed = hash(`${hit.key}:${hit.triggerSeq}`), pick = Math.floor(rng(seed)() * DAILY.length);
  // 逐档累计的成就按档次依次换画法，相邻几档不会撞
  const n = hit.evidence.count;
  const i = n && (hit.type === "total-gate" || hit.type === "material") ? hash(hit.entityId) % DAILY.length + Math.round(n / 50) : pick;
  const wrote = hit.type.startsWith("retention-") || hit.type === "total-gate";
  let art = DAILY[i % DAILY.length];
  for (let k = 1; wrote && COARSE.includes(art); k++) art = DAILY[(i + k) % DAILY.length];
  return { art: isPrecious(hit) ? "makie" : art, tint: Math.floor(seed / 97) % TINTS, seed };
}
/** 平面画法的主次色相：逐对挑过的搭配，种子只选一对并略微偏移，不在整个色环上乱取 */
const PAIRS = [[252, 62], [168, 28], [286, 78], [208, 42], [18, 212], [152, 338], [266, 22], [192, 72], [342, 168], [232, 352]];
export function hues({ art, seed }: Look): Record<string, string> {
  const r = rng(seed ^ 0x9e37), p = PAIRS[Math.floor(r() * PAIRS.length)], j = () => (r() - 0.5) * 14, n = (x: number) => (Math.round(((x + 360) % 360) * 10) / 10).toString();
  return { "--h": n(p[0] + j()), "--h2": n(p[1] + j()), "--dh": n(art === "cyan" ? r() * 360 : (r() - 0.5) * 36) };
}
