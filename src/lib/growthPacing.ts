// v49.299 / D472：复习页成长提示的节奏（纯函数，不判定事件本身）。
// 每轮最多 3 次、两次之间至少隔 8 张卡；最后一次留给稀有的。稀有的赶上间隔未到就先记着，到点再出。
// 没弹出来的都在「本轮成果」里，不丢。
import type { GrowthEventHit, GrowthEventType } from "./growth";

export const PACE_MAX = 3;
export const PACE_GAP = 8;

const RARE: ReadonlySet<GrowthEventType> = new Set<GrowthEventType>([
  "total-gate", "retention-up", "farthest-recall", "domain-entry", "material",
  "transfer-first", "application-first", "kp-strong", "kp-functional", "structure-link"
]);

export interface PaceState { shown: number; lastAt: number; waiting: GrowthEventHit | null }
export const newPace = (): PaceState => ({ shown: 0, lastAt: -Infinity, waiting: null });

/** graded = 本轮第几张卡；返回这次要弹的提示（没有则 null），并就地更新节奏 */
export function paceToast(state: PaceState, hit: GrowthEventHit | null, graded: number): GrowthEventHit | null {
  const rare = !!hit && RARE.has(hit.type);
  const open = state.shown < PACE_MAX && graded - state.lastAt >= PACE_GAP;
  const pick = rare ? hit : state.waiting ?? hit;
  if (!pick) return null;
  const pickRare = RARE.has(pick.type);
  if (!open || (!pickRare && state.shown >= PACE_MAX - 1)) {
    if (rare && state.shown < PACE_MAX) state.waiting = hit;
    return null;
  }
  state.shown += 1;
  state.lastAt = graded;
  if (pick === state.waiting || rare) state.waiting = null;
  return pick;
}
