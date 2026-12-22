// 「重新生成发音」的会话内地址重定向：旧音频地址（bookasset:// 固化资产 / nuitts:// 草稿缓存）→ 新地址。
// 主进程已把库内引用改写为新资产；这里负责「已经在内存里的旧文本」：
//   · 正在显示的卡面 / 预览（AudioChip、nui speech 块）立即改播新音频，无需宿主重新加载；
//   · 编辑器里尚未保存的草稿在落库（materializeMedia）时一并改写，避免把旧地址写回库里。
// 纯函数模块：禁 window / IPC / React 依赖（node 单测直跑）。
import { BOOKASSET_AUDIO_RE, NUITTS_AUDIO_RE } from "./audioToken";

const redirects = new Map<string, string>();
let version = 0;
const listeners = new Set<() => void>();

function isAudioAddress(href: string): boolean {
  return BOOKASSET_AUDIO_RE.test(href) || NUITTS_AUDIO_RE.test(href);
}

/** 登记一次重定向（同地址或非音频地址忽略）；返回是否生效 */
export function redirectAudio(from: string, to: string): boolean {
  const a = String(from ?? "");
  const b = String(to ?? "");
  if (!a || !b || a === b || !isAudioAddress(a) || !isAudioAddress(b)) return false;
  // 新地址若曾被重定向走（A→B 后又生成回 A），先解除，避免成环
  redirects.delete(b);
  redirects.set(a, b);
  version++;
  listeners.forEach((fn) => {
    try { fn(); } catch { /* 订阅方异常不影响登记 */ }
  });
  return true;
}

/** 沿重定向链取最终地址（有环保护） */
export function resolveAudioHref(href: string): string {
  let cur = String(href ?? "");
  for (let i = 0; i < 16; i++) {
    const next = redirects.get(cur);
    if (!next) return cur;
    cur = next;
  }
  return cur;
}

const ADDR_TAIL = /[A-Za-z0-9._-]/;

/** 文本里是否含有已被重定向的音频地址 */
export function hasAudioRedirect(text: string): boolean {
  if (!redirects.size) return false;
  const s = String(text ?? "");
  if (!s) return false;
  for (const from of redirects.keys()) {
    let i = s.indexOf(from);
    while (i >= 0) {
      if (!ADDR_TAIL.test(s.charAt(i + from.length))) return true;
      i = s.indexOf(from, i + 1);
    }
  }
  return false;
}

/** 把文本里全部已重定向的音频地址替换为最终地址（整段地址精确匹配，不误伤同前缀地址） */
export function applyAudioRedirects(text: string): string {
  const s = String(text ?? "");
  if (!hasAudioRedirect(s)) return s;
  let out = s;
  for (const from of redirects.keys()) {
    const to = resolveAudioHref(from);
    if (to === from) continue;
    let next = "";
    let last = 0;
    let i = out.indexOf(from);
    while (i >= 0) {
      if (!ADDR_TAIL.test(out.charAt(i + from.length))) {
        next += out.slice(last, i) + to;
        last = i + from.length;
      }
      i = out.indexOf(from, i + from.length);
    }
    if (last) out = next + out.slice(last);
  }
  return out;
}

export function subscribeAudioRedirects(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function audioRedirectsVersion(): number {
  return version;
}

/** 测试用 */
export function clearAudioRedirects(): void {
  redirects.clear();
  version++;
}
