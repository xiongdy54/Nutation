// 侧边栏开合的正文让位（v49.269 / D442）：SidePanel 在 DOM 变更前后各调一次。
// 与制卡台共用同一份宿主注册表（registerDockHost），宿主不必区分是哪一个侧栏在开合。
import { captureShift, playSideShift, shiftMotionAllowed, sideMotionMs, type ShiftSnapshot } from "./railShift";
import { captureDockTargets, dockHostList } from "./workbenchLayout";

let animTimer: number | null = null;

/** DOM 变更前：delta＝正文区宽度将发生的变化（展开为负、收起为正） */
export function captureSidePush(delta: number): ShiftSnapshot {
  for (const host of dockHostList()) host.beforeToggle?.();
  return captureShift(captureDockTargets(delta));
}

/** DOM 变更后（layout 阶段）：正文从旧位置平移到终态，与面板同拍 */
export function commitSidePush(snap: ShiftSnapshot, opening: boolean): void {
  const root = document.documentElement;
  if (animTimer !== null) window.clearTimeout(animTimer);
  animTimer = null;
  if (!shiftMotionAllowed() || root.dataset.vt) {
    delete root.dataset.sideAnim;
    return;
  }
  // 期间放开正文容器的裁切，平移中的文字不被新的右边界截断（theme.css）
  root.dataset.sideAnim = "1";
  animTimer = window.setTimeout(() => {
    animTimer = null;
    delete root.dataset.sideAnim;
  }, sideMotionMs(opening) + 20);
  for (const host of dockHostList()) host.afterToggle?.();
  playSideShift(snap, opening);
}
