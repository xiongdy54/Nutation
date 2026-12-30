// v49.293 / D466：首屏用得到的剪贴板小函数；组件复制（富文本、图片）点「复制」时才加载
import type { copyBlock as Copy } from "./clipboard";
import { parseUIBlock, type UIBlock } from "./spec";

export const copyBlock = async (...a: Parameters<typeof Copy>): Promise<boolean> => (await import("./clipboard")).copyBlock(...a);

/** 从剪贴板 HTML 取回组件（制卡面板无损粘贴 T-G5）：找 data-nui → base64 → UTF-8 JSON → 重新校验。无 / 坏 → null */
export function decodeNuiHtml(html: string): UIBlock | null {
  const m = /data-nui="([A-Za-z0-9+/=]+)"/.exec(String(html ?? ""));
  if (!m) return null;
  try {
    const bin = atob(m[1]);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const r = parseUIBlock(new TextDecoder().decode(bytes));
    return r.ok ? r.block : null;
  } catch {
    return null;
  }
}

export async function copyText(s: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(s);
    return true;
  } catch {
    return false;
  }
}
