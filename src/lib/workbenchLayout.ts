// 制卡台布局与全局信号（v48.79 / D123；v49.104 / D270：固定右侧、内推单轨；v49.177 / D347：宿主 FLIP 协调）
// 职责：① 开合时把「内推」写到 <html> 数据属性（CSS 据此给 .app-main 让出 400px）；
// ② 顶栏按钮 ↔ 宿主面板的轻量 DOM 事件桥（不动 eventBus 的锁定事件表）；③ 跨页「开着」意图；
// ④ 宿主 FLIP 捕获注册表（状态变更前统一捕获 → 同步落位后统一播放合成器平移）。
//
// D270 口径：
//  · 放置固定右侧，窗口**不外延**（不调用 win:dockExtend / win:dockRestore），无底部放置；
//  · 展开在宿主 useLayoutEffect 内同步落地（页面过渡快照首帧即最终宽度）；
//  · 宿主卸载＝同步释放布局（releaseDockLayout），新页快照不得带 400px 空带；
//  · 开合动画只服务「同一页面内的用户开合」；页面切换的首帧一律瞬时落位，位移交给 View Transitions。
import { cancelShift, captureShift, playSideShift, sideMotionMs, type ShiftSnapshot, type ShiftTarget } from "./railShift";

export type WorkbenchPlacement = "right";
/** 独立窗口里的制卡台：不占布局、不推让 */
export type WorkbenchDockPlacement = WorkbenchPlacement | "window";

/** 右侧制卡台宽度（与 theme.css 的 --wb-w 同值） */
export const WB_WIDTH = 400;

// ---------- 顶栏按钮 ↔ 宿主面板（DOM 事件桥） ----------
export const WB_TOGGLE_EVENT = "wb:toggle";
export const WB_STATE_EVENT = "wb:state";

export interface WorkbenchState {
  /** 制卡台当前展开 */
  open: boolean;
  /** AI 正在生成（静态点提示，不闪烁） */
  busy: boolean;
  /** 手动草稿在场（预留，当前恒由宿主按需填） */
  draft: boolean;
}

// 跨页面保持「制卡台是开着的」：宿主随视图切换卸载/重挂，新宿主挂载时按此标记同步初始化
// （用户意图；不支持制卡台的页面不挂宿主，也不改写本标记）。
let lastOpen = false;
export function getLastWorkbenchOpen(): boolean {
  return lastOpen;
}
export function setLastWorkbenchOpen(v: boolean): void {
  lastOpen = v;
}

export function requestWorkbenchToggle(): void {
  window.dispatchEvent(new CustomEvent(WB_TOGGLE_EVENT));
}

export function publishWorkbenchState(s: WorkbenchState): void {
  window.dispatchEvent(new CustomEvent<WorkbenchState>(WB_STATE_EVENT, { detail: s }));
}

// ---------- 页内开合 FLIP 宿主注册表（D347） ----------
export interface DockShiftHost {
  /** delta＝正文区宽度将发生的变化（侧栏展开为负、收起为正） */
  capture: (delta: number) => ReadonlyArray<ShiftTarget | null | undefined>;
  beforeToggle?: () => void;
  /** 布局已落到终态、FLIP 量终点之前同步调用：宿主在此把自身随宽度变化的让位（如随文结构平移）
   *  一次落定，使其并入同一次 FLIP，而不是等 ResizeObserver 落定后再补一段位移。 */
  afterToggle?: () => void;
}

interface PendingDockSnap {
  snap: ShiftSnapshot;
  used: boolean;
}

const dockHosts = new Set<DockShiftHost>();
let pendingSnap: PendingDockSnap | null = null;
let pendingCleanupTimer: number | null = null;

function clearPendingCleanupTimer(): void {
  if (pendingCleanupTimer !== null) {
    window.clearTimeout(pendingCleanupTimer);
    pendingCleanupTimer = null;
  }
}

function schedulePendingSnapClear(): void {
  clearPendingCleanupTimer();
  pendingCleanupTimer = window.setTimeout(() => {
    pendingCleanupTimer = null;
    if (pendingSnap?.used) pendingSnap = null;
  }, 0);
}

/** 注册参与制卡台页内开合 FLIP 让位的宿主（返回注销函数） */
export function registerDockHost(host: DockShiftHost): () => void {
  dockHosts.add(host);
  return () => {
    dockHosts.delete(host);
  };
}

/** 当前登记的宿主（SidePanel 与制卡台共用，D442） */
export function dockHostList(): DockShiftHost[] {
  return Array.from(dockHosts);
}

/** 收集各宿主需要平移的目标 */
export function captureDockTargets(delta: number): Array<ShiftTarget | null | undefined> {
  return dockHostList().flatMap((host) => Array.from(host.capture(delta)));
}

/** 变更 dockOpen 之前同步调用：捕获宿主旧视觉坐标；同批已有未消费快照则保留批初坐标 */
export function prepareDockToggle(): void {
  if (typeof document === "undefined") return;
  if (pendingSnap && !pendingSnap.used) return;
  clearPendingCleanupTimer();
  const snap = captureShift(captureDockTargets(document.documentElement.dataset.wbOpen === "1" ? WB_WIDTH : -WB_WIDTH));
  pendingSnap = snap.length ? { snap, used: false } : null;
}

/** 提交后若未消费（如批内反向切换净变化为零），当即清理未用快照 */
export function clearUnusedPendingDockShift(): void {
  if (pendingSnap && !pendingSnap.used) {
    clearPendingCleanupTimer();
    pendingSnap = null;
  }
}

/** 丢弃让位快照并取消进行中的 FLIP 平移动画（切页 / 卸载复位） */
export function discardPendingDockShift(): void {
  clearPendingCleanupTimer();
  pendingSnap = null;
  cancelShift();
}

function consumePendingSnap(shouldPlay: boolean, opening: boolean): void {
  const entry = pendingSnap;
  if (!entry) return;
  if (shouldPlay) {
    entry.used = true;
    schedulePendingSnapClear();
    playSideShift(entry.snap, opening);
  } else {
    clearPendingCleanupTimer();
    pendingSnap = null;
  }
}

// ---------- 内推布局仲裁 ----------
// 页面切换的交叠帧里新旧宿主的 effect 清理与挂载次序不可靠——登记表里「最后登记且展开」的宿主说了算；
// 旧宿主注销时若新宿主已登记，则布局保持不动（不收起再展开）。
const owners = new Map<symbol, true>();
let applied = false;
let chainGen = 0; // 世代号：旧的收起/落定清理不得覆盖新一次展开
let animTimer: number | null = null;
const SETTLE_SLACK = 20; // 动画窗口比过渡略长，避免末帧前收回裁切

function root(): HTMLElement {
  return document.documentElement;
}

function clearAnimTimer(): void {
  if (animTimer !== null) {
    window.clearTimeout(animTimer);
    animTimer = null;
  }
}

function settleOpenLater(gen: number): void {
  clearAnimTimer();
  animTimer = window.setTimeout(() => {
    animTimer = null;
    if (gen !== chainGen) return;
    delete root().dataset.wbAnim; // 动画窗口结束：此后窗口缩放不再产生过渡
  }, sideMotionMs(true) + SETTLE_SLACK);
}

function applyOpen(onCommit: (() => void) | undefined, animate: boolean): void {
  if (applied) {
    // 页面切换的新宿主已接手旧宿主的布局：只同步宿主可见态，绝不重播动画
    onCommit?.();
    clearPendingCleanupTimer();
    pendingSnap = null;
    return;
  }
  for (const host of dockHosts) host.beforeToggle?.();
  clearAnimTimer();
  const gen = ++chainGen;
  const el = root();
  const shouldAnim = animate && !el.dataset.vt;
  el.dataset.wbPlace = "right";
  el.dataset.wbOpen = "1";
  if (shouldAnim) {
    el.dataset.wbAnim = "1";
    settleOpenLater(gen);
  } else {
    delete el.dataset.wbAnim; // 首帧即最终宽度（页面过渡快照取稳定态）
  }
  applied = true;
  onCommit?.();
  if (shouldAnim) for (const host of dockHosts) host.afterToggle?.();
  consumePendingSnap(shouldAnim, true);
}

function applyClose(onCommit: (() => void) | undefined, animate: boolean): void {
  if (!applied) {
    onCommit?.();
    clearPendingCleanupTimer();
    pendingSnap = null;
    return;
  }
  for (const host of dockHosts) host.beforeToggle?.();
  clearAnimTimer();
  const gen = ++chainGen;
  const el = root();
  const shouldAnim = animate && !el.dataset.vt;
  delete el.dataset.wbOpen; // margin 回落与坞体滑出同帧
  if (shouldAnim) {
    el.dataset.wbAnim = "1";
    animTimer = window.setTimeout(() => {
      animTimer = null;
      if (gen !== chainGen) return;
      delete el.dataset.wbPlace;
      delete el.dataset.wbAnim;
    }, sideMotionMs(false) + SETTLE_SLACK);
  } else {
    delete el.dataset.wbPlace;
    delete el.dataset.wbAnim;
  }
  applied = false;
  onCommit?.();
  if (shouldAnim) for (const host of dockHosts) host.afterToggle?.();
  consumePendingSnap(shouldAnim, false);
}

/** 宿主登记自己的制卡台展开态（open=false 即注销）。
 *  animate=false 用于「页面挂载时的既有开态」：不做 margin/坞体过渡，首帧即终态。 */
export function setDockLayout(owner: symbol, open: boolean, onCommit?: () => void, animate = true): void {
  if (open) {
    owners.delete(owner); // 重新登记＝成为「最后登记者」
    owners.set(owner, true);
    applyOpen(onCommit, animate);
    return;
  }
  owners.delete(owner);
  if (owners.size > 0) {
    onCommit?.();
    clearPendingCleanupTimer();
    pendingSnap = null;
    return;
  }
  applyClose(onCommit, animate);
}

/** 宿主卸载（页面切换）：同步释放，不能等收起动画——新页第一帧就必须是满宽。
 *  若同一轮里已有新宿主登记（交接），布局保持不动。 */
export function releaseDockLayout(owner: symbol): void {
  owners.delete(owner);
  if (owners.size > 0) return;
  chainGen += 1;
  clearAnimTimer();
  const el = root();
  delete el.dataset.wbOpen;
  delete el.dataset.wbPlace;
  delete el.dataset.wbAnim;
  applied = false;
  if (el.dataset.vt) {
    discardPendingDockShift();
  } else {
    cancelShift();
  }
}
