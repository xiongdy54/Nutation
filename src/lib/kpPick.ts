// v49.298 / D471：复习面板「移到 / 合并 / 易混」的候选排序（纯函数，便于单测）。
// 主进程按名称字母序返回命中项；直接取前几条会把完全同名的挤到后面，回车就选错。
import type { KnowledgePoint } from "./knowledge";

export interface KpPick {
  id: string;
  label: string;
  /** 靠别名命中时，命中的那个别名 */
  alias?: string;
}

const fold = (s: string) => s.trim().toLowerCase();

/** 名称相同 > 别名相同 > 名称前缀 > 名称包含 > 其余；同档保持原顺序。exact＝已有同名（含别名），不必再新建 */
export function rankKpPicks(
  points: Pick<KnowledgePoint, "id" | "canonicalLabel" | "aliases">[],
  query: string,
  excludeId: string | null,
  limit = 12
): { picks: KpPick[]; exact: boolean } {
  const q = fold(query);
  const scored = points
    .filter((p) => p.id !== excludeId)
    .map((p, i) => {
      const label = fold(p.canonicalLabel);
      const aliases = p.aliases || [];
      const same = aliases.find((a) => fold(a) === q);
      const alias = q && !label.includes(q) ? same ?? aliases.find((a) => fold(a).includes(q)) : undefined;
      const rank = !q ? 0 : label === q ? 0 : same ? 1 : label.startsWith(q) ? 2 : label.includes(q) ? 3 : 4;
      return { rank, i, pick: { id: p.id, label: p.canonicalLabel, ...(alias ? { alias } : {}) } as KpPick };
    })
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  return { picks: scored.slice(0, limit).map((s) => s.pick), exact: !!q && scored.some((s) => s.rank <= 1) };
}
