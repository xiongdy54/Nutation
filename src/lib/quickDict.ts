// D456：查词小窗在渲染层的桥。主进程按下快捷键时向当前 Nutation 窗口要选区。
import { grabFromPage, type GrabResult } from "./grab";

interface PageAnswer { handled?: boolean; grab?: GrabResult; rect?: { x: number; y: number; width: number; height: number } }

declare global {
  interface Window {
    quickDictAPI?: {
      onAsk(cb: (q: { id: number; point: { x: number; y: number } | null }) => void): () => void;
      answer(id: number, result: PageAnswer | null): void;
      onGrabbed(cb: (m: { seq: number; grab: GrabResult | null }) => void): () => void;
      onHidden(cb: () => void): () => void;
      ready(): void;
      painted(seq: number): void;
      resize(height: number): void;
      hide(): void;
      pin(on: boolean): void;
      drag(on: boolean): void;
      explain(text: string): void;
      /** 设置页「试一下」 */
      open(): void;
    };
  }
}

const hosts = new Set<() => boolean>();
/** 有阅读上下文的页面登记：有选区时自己打开侧边词典并返回 true */
export function registerQuickDictHost(fn: () => boolean): () => void {
  hosts.add(fn);
  return () => void hosts.delete(fn);
}

export function installQuickDictSource(): () => void {
  return window.quickDictAPI?.onAsk(({ id, point }) => {
    let out: PageAnswer | null = null;
    try {
      if ([...hosts].some((h) => h())) out = { handled: true };
      else {
        const r = grabFromPage(point);
        if (r) out = { grab: r.grab, rect: { x: r.rect.x, y: r.rect.y, width: r.rect.width, height: r.rect.height } };
      }
    } catch { /* 取不到就给空输入框 */ }
    window.quickDictAPI?.answer(id, out);
  }) ?? (() => {});
}
