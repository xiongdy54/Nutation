// v49.237 / D409：轻量全局短时提示总线（复用 App 级 useFlash 的 reader-toast 宿主）。
// 供编辑器 / ClozeField / 批注等深层组件在不引入宿主 prop 的情况下提示「超限 / 媒体不能被挖空」等。
type Listener = (msg: string) => void;
const listeners = new Set<Listener>();

export function onToast(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function toast(msg: string): void {
  listeners.forEach((fn) => {
    try { fn(msg); } catch { /* 监听方异常不影响调用方 */ }
  });
}
