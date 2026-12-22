// v49.246 / D419：复制发音按钮——剪贴板里就是音频令牌纯文本，粘贴到任一编辑面即还原为按钮。
import { copyText } from "../genui/clipboard";
import { t } from "../i18n";
import { toast } from "../toast";
import { resolveAudioHref } from "./audioRedirects";
import { buildAudioMarkdown } from "./audioToken";

export interface AudioTokenParts {
  label: string;
  href: string;
  title?: string;
}

export async function copyAudioMarkdown(markdown: string): Promise<boolean> {
  const ok = await copyText(markdown);
  toast(ok ? t("已复制发音按钮，可粘贴到卡片、批注或摘录") : t("复制失败，请重试"));
  return ok;
}

export function copyAudioToken(token: AudioTokenParts): Promise<boolean> {
  return copyAudioMarkdown(buildAudioMarkdown(token.label, resolveAudioHref(token.href), token.title));
}
