// v49.181 / D351：阅读页快速缩放的确定性步进（纯函数，零 DOM / 零副作用）。
//
// 术语：
// - 「步」＝一次离散缩放动作。方向 +1＝放大，-1＝缩小。
// - PDF 用百分比（appearance.zoom），EPUB 等重排格式用正文字号（appearance.fontSize）。
//   两者值域与设置页共用（appearance.ts 的常量），避免「快捷键能调到滑杆够不到的值」。
// - 滚轮/触控板事件先归一为像素，再按阈值累积成整步：鼠标滚轮一格≈一步；触控板捏合
//   由大量小 delta 组成，累积到阈值才走一步，防止每帧改设置。
import { READER_ZOOM_MAX, READER_ZOOM_MIN } from "./foliate/appearance";

/** 百分比缩放每次一步的点数（PDF 与 EPUB 等重排格式共用） */
export const ZOOM_PERCENT_STEP = 10;
/** 滚轮累积阈值（CSS px）：Windows 鼠标滚轮一档常见 100，触控板捏合按累计距离折算 */
export const WHEEL_ZOOM_THRESHOLD_PX = 100;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 百分比缩放步进：缺省/非法值按 100% 起步，结果钳在 50–300 */
export function stepZoomPercent(current: number | null | undefined, steps: number): number {
  const base = typeof current === "number" && Number.isFinite(current) ? current : 100;
  return clamp(Math.round(base + steps * ZOOM_PERCENT_STEP), READER_ZOOM_MIN, READER_ZOOM_MAX);
}

/** WheelEvent.deltaY → CSS px（行/页模式按常用换算；DOM_DELTA_PIXEL=0 原样） */
export function wheelDeltaToPixels(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY)) return 0;
  const factor = deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1;
  return deltaY * factor;
}

/**
 * 累积滚轮位移并折算成整步。
 * 返回值 steps：正数＝滚轮向下（缩小），负数＝滚轮向上（放大）；调用方取反后交给 step*。
 * remainder 保留未满一档的位移（跨越手势继续累积，反向手势由调用方清零以保跟手）。
 */
export function consumeWheelSteps(
  accumulatedPx: number,
  deltaPx: number,
  threshold = WHEEL_ZOOM_THRESHOLD_PX
): { steps: number; remainder: number } {
  const t = Number.isFinite(threshold) && threshold > 0 ? threshold : WHEEL_ZOOM_THRESHOLD_PX;
  const total = (Number.isFinite(accumulatedPx) ? accumulatedPx : 0) + (Number.isFinite(deltaPx) ? deltaPx : 0);
  const steps = total > 0 ? Math.floor(total / t) : Math.ceil(total / t);
  return { steps, remainder: total - steps * t };
}
