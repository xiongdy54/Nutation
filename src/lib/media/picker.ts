// v49.289 / D462：打开系统文件选择框期间窗口会失焦，编辑面据此不把这次失焦当成「离开编辑」。
let picking = false;

export const isPickingMedia = (): boolean => picking;

export function openMediaPicker(input: HTMLInputElement | null): void {
  if (!input) return;
  picking = true;
  const clear = () => {
    picking = false;
    window.clearTimeout(timer);
    window.removeEventListener("focus", clear);
    input.removeEventListener("cancel", clear);
    input.removeEventListener("change", clear);
  };
  const timer = window.setTimeout(clear, 60000);
  window.addEventListener("focus", clear);
  input.addEventListener("cancel", clear);
  input.addEventListener("change", clear);
  input.click();
}
