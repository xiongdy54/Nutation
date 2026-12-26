// 布局让位与盒形变换动效（FLIP，仅合成器 transform / Web Animations）。
// 布局一次性落到终态（不逐帧动画 width / padding / margin / left——那会让阅读引擎的 ResizeObserver
// 每帧重排分页、摘录页卡面每帧重排），再用 Web Animations 从「旧视觉位置/尺寸」过渡到终态。
// 中途再次切换：先读当前视觉位置（含进行中的平移）再取消旧动画，接力无跳变。

export type ShiftAnchor = "left" | "center";

export type ShiftTarget =
  | HTMLElement
  | {
      el: HTMLElement;
      anchor?: ShiftAnchor;
      minDx?: number;
      maxDx?: number;
    };

export type ShiftSnapshot = Array<{
  el: HTMLElement;
  pos: number;
  anchor: ShiftAnchor;
  minDx?: number;
  maxDx?: number;
}>;

export interface ShiftBoxX {
  left: number;
  width: number;
}

const running = new WeakMap<HTMLElement, Animation>();
// 同步维护进行中动画的活跃元素集合，供无参 cancelShift() 切页前遍历清理（WeakMap 不可迭代）
const active = new Set<HTMLElement>();

function resolveTarget(target: ShiftTarget | null | undefined): {
  el: HTMLElement;
  anchor: ShiftAnchor;
  minDx?: number;
  maxDx?: number;
} | null {
  if (!target) return null;
  if (typeof target === "object" && "el" in target) {
    return target.el
      ? { el: target.el, anchor: target.anchor ?? "left", minDx: target.minDx, maxDx: target.maxDx }
      : null;
  }
  return { el: target, anchor: "left" };
}

function measureAnchor(el: HTMLElement, anchor: ShiftAnchor): number {
  const rect = el.getBoundingClientRect();
  return anchor === "center" ? rect.left + rect.width / 2 : rect.left;
}

function clampDx(dx: number, minDx?: number, maxDx?: number): number {
  let out = dx;
  if (typeof minDx === "number" && Number.isFinite(minDx) && out < minDx) out = minDx;
  if (typeof maxDx === "number" && Number.isFinite(maxDx) && out > maxDx) out = maxDx;
  return out;
}

function cancelEl(el: HTMLElement): void {
  const anim = running.get(el);
  running.delete(el);
  active.delete(el);
  anim?.cancel();
}

function trackAnim(el: HTMLElement, anim: Animation): void {
  running.set(el, anim);
  active.add(el);
  const cleanup = () => {
    if (running.get(el) === anim) {
      running.delete(el);
      active.delete(el);
    }
  };
  anim.onfinish = cleanup;
  anim.oncancel = cleanup;
}

/** 动效总开关：应用内「关闭动画」或系统 reduce ⇒ 不播（与侧栏 CSS 过渡的门同口径） */
export function shiftMotionAllowed(): boolean {
  if (typeof document === "undefined") return false;
  if (document.body?.classList.contains("motion-off")) return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** 读时长 Token（兼容 "240ms" / "0.24s"；皮肤可能以秒书写） */
function readDurMs(cs: CSSStyleDeclaration, name: string, fallback: number): number {
  const raw = cs.getPropertyValue(name).trim();
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return /ms$/i.test(raw) ? n : /s$/i.test(raw) ? n * 1000 : n;
}

/** 统一从主题 / 皮肤 CSS Token 读取动效时长（ms）与缓动函数 */
export function readMotionTiming(
  el: Element | null | undefined,
  durVar: string,
  easeVar: string,
  fallbackMs = 240
): { duration: number; easing: string } {
  const fallback = { duration: fallbackMs, easing: "ease" };
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return fallback;
  const target = (el?.isConnected ? el : null) ?? document.body ?? document.documentElement;
  if (!target) return fallback;
  const cs = getComputedStyle(target);
  return {
    duration: readDurMs(cs, durVar, fallbackMs),
    easing: cs.getPropertyValue(easeVar).trim() || "ease",
  };
}

/** 取消进行中的 WAAPI 位移/盒形动画并清理记录（未传列表时清理所有内部登记的活跃元素） */
export function cancelShift(els?: ReadonlyArray<ShiftTarget | null | undefined>): void {
  if (els === undefined) {
    for (const el of Array.from(active)) cancelEl(el);
    active.clear();
    return;
  }
  for (const target of els) {
    const resolved = resolveTarget(target);
    if (resolved) cancelEl(resolved.el);
  }
}

/** 状态变更**之前**调用：记录各目标当前视觉锚点坐标（left 或 center） */
export function captureShift(els: ReadonlyArray<ShiftTarget | null | undefined>): ShiftSnapshot {
  const out: ShiftSnapshot = [];
  for (const target of els) {
    const resolved = resolveTarget(target);
    if (!resolved) continue;
    out.push({
      el: resolved.el,
      pos: measureAnchor(resolved.el, resolved.anchor),
      anchor: resolved.anchor,
      minDx: resolved.minDx,
      maxDx: resolved.maxDx,
    });
  }
  return out;
}

/** 新布局提交后（useLayoutEffect）调用：从旧位置平移回终态；时长/缓动取主题 Token */
export function playShift(snap: ShiftSnapshot | null, durVar = "--dur-panel", easeVar = "--ease"): void {
  if (!snap?.length) return;
  // 先全部取消旧动画再统一量终态：一次强制布局，避免读写交错
  for (const { el } of snap) cancelEl(el);
  if (!shiftMotionAllowed()) return;
  const { duration, easing } = readMotionTiming(document.body, durVar, easeVar);
  if (duration <= 0) return;
  const next = snap.map(({ el, anchor }) => measureAnchor(el, anchor));
  snap.forEach(({ el, pos, minDx, maxDx }, i) => {
    const dx = clampDx(pos - next[i], minDx, maxDx);
    if (!Number.isFinite(dx) || !el.isConnected || Math.abs(dx) < 0.5 || typeof el.animate !== "function") return;
    cancelEl(el);
    const anim = el.animate(
      [{ transform: `translateX(${dx}px)` }, { transform: "translateX(0)" }],
      { duration, easing }
    );
    trackAnim(el, anim);
  });
}

/** 左右侧栏开合时的正文让位（D442）：与面板过渡同读 --side-* Token，保证两缘同拍 */
export function playSideShift(snap: ShiftSnapshot | null, opening: boolean): void {
  if (opening) playShift(snap, "--side-dur-in", "--side-ease-in");
  else playShift(snap, "--side-dur-out", "--side-ease-out");
}

/** 侧栏展开 / 收起时长（ms）；动画关闭时为 0 */
export function sideMotionMs(opening: boolean): number {
  if (!shiftMotionAllowed()) return 0;
  return readMotionTiming(document.body, opening ? "--side-dur-in" : "--side-dur-out", "--side-ease-in").duration;
}

/** 一维盒形 FLIP（供分段滑块等使用）：仅驱动合成器 transform（translateX + scaleX），静息态保留 scaleX(1) */
export function playBoxXFlip(
  el: HTMLElement | null | undefined,
  prev: ShiftBoxX | null | undefined,
  next: ShiftBoxX,
  durVar = "--dur-hover",
  easeVar = "--ease-out-soft"
): void {
  if (!el || !Number.isFinite(next.left)) return;
  cancelEl(el);
  el.style.transformOrigin = "0 50%";
  el.style.transform = `translateX(${next.left}px)`;
  if (
    !shiftMotionAllowed() ||
    !prev ||
    !Number.isFinite(prev.left) ||
    !Number.isFinite(prev.width) ||
    !Number.isFinite(next.width) ||
    prev.width <= 0 ||
    next.width <= 0
  ) {
    return;
  }
  if (!el.isConnected || typeof el.animate !== "function") return;
  if (Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5) return;
  const { duration, easing } = readMotionTiming(el, durVar, easeVar);
  if (duration <= 0) return;
  const sx = prev.width / next.width;
  const anim = el.animate(
    [
      { transform: `translateX(${prev.left}px) scaleX(${sx})` },
      { transform: `translateX(${next.left}px) scaleX(1)` },
    ],
    { duration, easing }
  );
  trackAnim(el, anim);
}
