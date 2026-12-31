// v49.300 / D473：镶嵌。约四成材质勋章的底与图案用两种材质（例如苔藓嵌珠母贝、丝绒嵌镜面银），组合由种子决定。
// 只在配得上的材质之间搭配，且图案与底必须有足够的明度差，看得清永远优先。
import { setOf } from "./forge";
import { hash, rng } from "./medalArt";
import { MATERIALS, type MaterialId } from "./materials";

export interface Inlay { id: MaterialId; set: number }
/** 能退到后面当底的 */
export const GROUNDS: MaterialId[] = ["titanium", "damascus", "verdigris", "guilloche", "jasper", "marble", "obsidian", "leather", "walnut", "emboss", "malachite", "meteorite", "concrete", "velvet", "felt", "denim", "marbling", "washi", "tiger", "agate", "pool", "dew", "xipi", "yohen", "terrazzo", "moss", "morpho", "coral", "pour", "ferro", "carbon", "klein", "hammered", "filigree", "mokume", "dune", "murano", "fossil", "soil", "plasticine", "collage", "candy", "abstract", "field", "zellige"];
/** 图案部分自己就好看的 */
export const FIGURES: MaterialId[] = ["proof", "chrome", "titanium", "jade", "celadon", "marble", "nacre", "raden", "satin", "suxiu", "wax", "walnut", "seaglass", "felt", "holo", "murano", "coral", "vangogh", "plasticine", "fossil", "candy", "opal"];

export function inlayOf(ground: MaterialId, seed: number): Inlay | undefined {
  if (!GROUNDS.includes(ground)) return undefined;
  const r = rng(hash(`inlay:${ground}:${seed}`));
  if (r() > 0.62) return undefined;
  const base = MATERIALS[ground].sets[setOf(ground, seed)][0][0];
  for (let i = 0; i < 24; i++) {
    const id = FIGURES[Math.floor(r() * FIGURES.length)], sets = MATERIALS[id].sets, set = Math.floor(r() * sets.length);
    if (id !== ground && Math.abs(sets[set][1][0] - base) >= 0.3) return { id, set };
  }
  return undefined;
}
