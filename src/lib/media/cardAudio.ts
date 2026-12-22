// v49.247 / D420：复习自动发音优先播放卡片**已保存**的音频，不按当前音色重新合成。
import { isBookassetAudio, isNuittsAudio, matchMarkdownLinks, parseNuispeakHref } from "./audioToken";

export interface SavedCardAudio {
  href: string;
  title?: string;
}

/**
 * 从卡面文本（按优先顺序传入）里找该单词已保存的音频：
 * 来源文本与单词一致的优先；其次是来源未知的音频。只有别的内容（如例句）的音频时返回 null，不拿来冒充单词发音。
 * 虚拟令牌（nuispeak:）没有保存音频，不在此列。
 */
export function savedWordAudio(texts: (string | null | undefined)[], word: string): SavedCardAudio | null {
  const want = String(word ?? "").trim().toLowerCase();
  let unknown: SavedCardAudio | null = null;
  for (const t of texts) {
    for (const l of matchMarkdownLinks(String(t ?? ""))) {
      if (l.image || !(isBookassetAudio(l.href) || isNuittsAudio(l.href))) continue;
      const found = l.title ? { href: l.href, title: l.title } : { href: l.href };
      const np = l.title ? parseNuispeakHref(l.title) : null;
      if (!np) unknown ??= found;
      else if (want && np.text.trim().toLowerCase() === want) return found;
    }
  }
  return unknown;
}
