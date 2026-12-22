// 「重新生成发音」编排：任何发音入口（朗读台 / 查词 / 卡面音频令牌 / nui speech 块 / 背面原声）同一口径。
//   · 无地址或 nuispeak: 虚拟令牌 → 重新合成并覆盖临时缓存（之后再点即新音频）；
//   · nuitts:// 草稿缓存       → 重新合成；旧地址重定向到新缓存地址（草稿落库时随之改写）；
//   · bookasset:// 固化资产    → 重新合成 → 固化为同一书目下的新资产 → 主进程把全库对旧资产的引用改指新资产
//                                （卡片正背面 / 背面原声 / 摘录 / 批注 / 日记 / nui speech 的 src），旧文件保留。
// 任何一步失败都不改动原内容，旧音频仍可播放。
import { regenerateClip, type RegenerateResult, type TtsKind } from "../tts/client";
import { BOOKASSET_AUDIO_RE, isBookassetAudio, isNuittsAudio, parseNuispeakHref, splitAudioLabel } from "./audioToken";
import { redirectAudio, resolveAudioHref } from "./audioRedirects";
import { bcp47Of, clearMaterializeCache } from "./materialize";

export interface SpeechSource {
  text: string;
  lang?: string;
  accent?: string;
  kind?: TtsKind;
}

/** 朗读种类：与播放侧同一判据（含空白＝句子，否则单词）；超出 nuispeak 200 字上限的长选区按段落合成 */
function kindOf(text: string): TtsKind {
  const t = text.trim();
  if (Array.from(t).length > 200) return "passage";
  return /\s/.test(t) ? "sentence" : "word";
}

/**
 * 从音频令牌还原朗读来源：语言 / 口音取 title（或 href）里的 nuispeak:；
 * nuispeak: 文本截断在 200 字，此时完整原文只在标签里。标签可由用户改写（D419），故仅在确有截断且
 * 标签仍以该文本开头时采用；截断而标签已改写＝原文不可知，返回 null，不用残缺文本覆盖原音频。
 */
export function tokenSource(href: string, title?: string, label?: string): SpeechSource | null {
  const np = parseNuispeakHref(href) ?? (title ? parseNuispeakHref(title) : null);
  const shown = splitAudioLabel(label ?? "");
  if (np) {
    const head = np.text.trim();
    const truncated = Array.from(np.text).length >= 200;
    if (truncated && shown && !shown.startsWith(head)) return null;
    const full = truncated && shown ? shown : np.text;
    return { text: full, lang: np.lang, accent: np.accent, kind: kindOf(full) };
  }
  if (!shown) return null;
  return { text: shown, lang: bcp47Of(shown), kind: kindOf(shown) };
}

/** 固化资产所属书目（新资产落在同一目录，随该书目备份 / 同步） */
function assetOwner(href: string): string | null {
  const m = BOOKASSET_AUDIO_RE.exec(href);
  return m ? m[1] : null;
}

export async function regenerateAudio(opts: { id: string; href?: string; source: SpeechSource }): Promise<RegenerateResult> {
  const href = opts.href ? resolveAudioHref(opts.href) : "";
  const { text, lang, accent } = opts.source;
  const kind = opts.source.kind ?? kindOf(text);
  clearMaterializeCache(); // 同一 nuispeak: 在本会话早先固化过的结果不得再复用
  if (isBookassetAudio(href)) {
    const owner = assetOwner(href);
    if (!owner) return { ok: false, code: "persist" };
    return regenerateClip(text, { lang, accent, kind, id: opts.id }, async (src) => {
      const pinned = await window.ttsAPI?.pin({ src, ownerKey: owner }).catch(() => null);
      const asset = pinned?.assetPath && isBookassetAudio(pinned.assetPath) ? pinned.assetPath : "";
      if (!asset) return { error: pinned?.error || "音频保存失败" };
      // 内容寻址去重：新字节与旧资产完全相同时 pin 返回旧地址 → 如实告知「与之前相同」
      if (asset === href) return { src: asset, same: true };
      const r = await window.ttsAPI?.replaceAsset?.({ from: href, to: asset }).catch(() => null);
      if (!r || !r.ok) return { error: r?.error || "音频保存失败" };
      redirectAudio(href, asset);
      if (opts.href && opts.href !== href) redirectAudio(opts.href, asset);
      return { src: asset, same: false };
    });
  }
  const r = await regenerateClip(text, { lang, accent, kind, id: opts.id });
  if (r.ok && isNuittsAudio(href) && r.src !== href) redirectAudio(href, r.src);
  return r;
}
