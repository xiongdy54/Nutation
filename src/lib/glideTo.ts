// v49.282 / D455：平滑滚动到目标条目。
// 不用 scrollIntoView({ behavior: "smooth" })：它在起步时就定死终点，滚动途中版面变化（操作条展开）会停偏，
// 也只能把目标贴到容器边缘。这里每帧重算终点，并在上下留出余量，让目标落在容易看到的位置。
import { motionPreference } from "./mindmap/v2/animate";

/** 目标与容器上下边缘至少隔开容器高度的这个比例 */
const COMFORT = 0.2;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** 动效时长 Token（毫秒） */
export function tokenMs(el: Element, name: string): number {
  const raw = getComputedStyle(el).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  return Number.isFinite(n) ? (/[^m]s$/.test(raw) ? n * 1000 : n) : 0;
}

function scrollBoxOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement)
    if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

/** 滚动到 el，到达后调用 onArrive。已在舒适范围内则不滚动；用户自己滚动时立即让出。返回取消函数。
 *  covered＝容器顶部被别的面板盖住的高度，目标会停在它下面 */
export function glideTo(el: HTMLElement, onArrive: () => void, covered: (box: HTMLElement) => number = () => 0): () => void {
  const box = scrollBoxOf(el);
  if (!box) {
    onArrive();
    return () => {};
  }
  const from = box.scrollTop;
  const goal = () => {
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const skip = Math.min(covered(box), box.clientHeight / 2);
    const view = box.clientHeight - skip;
    const top = r.top - b.top - box.clientTop + box.scrollTop - skip;
    const pad = Math.max(0, Math.min(view * COMFORT, (view - r.height) / 2));
    let to = from;
    if (r.height > view || top < from + pad) to = top - pad;
    else if (top + r.height > from + view - pad) to = top + r.height + pad - view;
    return Math.max(0, Math.min(to, box.scrollHeight - box.clientHeight));
  };
  if (motionPreference() !== "full") {
    box.scrollTop = goal();
    onArrive();
    return () => {};
  }
  // 越远越久，但不超过基准的两倍
  const unit = tokenMs(box, "--dur-chart");
  const span = unit * Math.min(2, 1 + Math.abs(goal() - from) / 600);
  const YIELD = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  let raf = 0;
  const stop = () => {
    cancelAnimationFrame(raf);
    YIELD.forEach((k) => box.removeEventListener(k, yieldTo));
  };
  const yieldTo = () => {
    stop();
    onArrive();
  };
  const t0 = performance.now();
  const step = (now: number) => {
    const t = span > 0 ? Math.min(1, Math.max(0, (now - t0) / span)) : 1;
    const to = goal();
    box.scrollTop = from + (to - from) * ease(t);
    if (t < 1 && Math.abs(to - from) > 1) raf = requestAnimationFrame(step);
    else yieldTo();
  };
  YIELD.forEach((k) => box.addEventListener(k, yieldTo, { passive: true }));
  raf = requestAnimationFrame(step);
  return stop;
}
