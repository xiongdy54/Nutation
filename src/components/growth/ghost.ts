// 未获得的勋章只画轮廓：这里是轮廓用的示意形状，不是用户数据，也不带任何数字文案。
import type { GrowthEventHit, GrowthEventType, GrowthStep } from "../../lib/growth";

const mk = (rows: [number, string][]): GrowthStep[] =>
  rows.map(([gap, r], i) => ({ gap: i ? gap : null, r, lapse: r === "again", s: null }));

const STEPS = mk([[0, "good"], [2, "good"], [6, "good"], [14, "again"], [1, "good"], [5, "good"], [15, "good"], [40, "easy"]]);
const HARD = mk([[0, "again"], [1, "hard"], [1, "again"], [2, "hard"], [2, "hard"], [3, "good"], [6, "good"], [14, "good"], [30, "easy"], [50, "easy"]]);
const CALM = mk([[0, "good"], [2, "good"], [6, "good"], [15, "good"], [35, "good"], [80, "easy"]]);

export function ghostHit(type: GrowthEventType): GrowthEventHit {
  const steps = type === "turned-easy" ? HARD : type === "relearning-recovery" || type === "leech-recovery" ? STEPS : CALM;
  return {
    key: `ghost:${type}`, type, tier: 2, entityId: `ghost-${type}`, entityLabel: "", dimension: "", triggerSeq: 0, triggerAt: 0, surface: [],
    evidence: {
      count: type === "material" ? 49 : 100, failDays: 9, passDays: 24, fromMs: 12000, toMs: 3000, days: 90, records: [32, 55],
      beforeCurve: [0.8, 0.82, 0.81, 0.8], afterCurve: [0.84, 0.88, 0.91, 0.93]
    },
    viz: { steps, total: steps.length, domains: ["1", "51", "8"] }
  };
}
