// v49.237 / D409：内联音频令牌的全局单例播放器。
// 复用 src/lib/tts/client 的同一个 audio 单例与 token（云端 / 系统语音 / 本地资产共用一个播放槽）：
//   ① 再次点击同一按钮（id 相同且非 idle）＝停止；
//   ② `nuispeak:` 直接走 speak()（云端优先 → 失败回落系统语音）；
//   ③ `bookasset://` / `nuitts://` 先播文件；文件缺失（404 / 解码失败）时回落 title 里保存的
//      `nuispeak:` 来源即时朗读；两者都不可用返回 "missing"（按钮置灰并提示「音频缺失」）。
import { playerSnapshot, speak, startSrc, stop, type VoiceNeed } from "../tts/client";
import { NUIDICT_AUDIO_RE, isBookassetAudio, isNuittsAudio, parseNuispeakHref } from "./audioToken";

export type AudioTokenPlayResult = "ok" | "stopped" | "missing";

export function audioTokenId(href: string, title?: string): string {
  return `audio:${href}${title ? `|${title}` : ""}`;
}

function speakNuispeak(nuispeak: string, id: string): boolean {
  const np = parseNuispeakHref(nuispeak);
  if (!np) return false;
  void speak(np.text, {
    lang: np.lang,
    accent: np.accent,
    kind: /\s/.test(np.text.trim()) ? "sentence" : "word",
    id
  });
  return true;
}

/** 播放一个音频令牌；返回 "stopped"（再次点击停止）/ "ok"（已开始播放或已降级朗读）/ "missing"（音频缺失）。 */
export async function playAudioToken(opts: { id: string; href: string; title?: string; voice?: VoiceNeed }): Promise<AudioTokenPlayResult> {
  const cur = playerSnapshot();
  if (cur.id === opts.id && cur.status !== "idle") {
    stop();
    return "stopped";
  }
  const { id, href } = opts;
  const np = opts.voice ? parseNuispeakHref(href) : null;
  if (np) {
    // D424：名字没有对应语言的语音时不代读
    const r = await speak(np.text, { lang: np.lang, accent: np.accent, kind: /\s/.test(np.text.trim()) ? "sentence" : "word", id, strictVoice: opts.voice });
    return r.noVoice ? "missing" : "ok";
  }
  if (href.startsWith("nuispeak:")) return speakNuispeak(href, id) ? "ok" : "missing";
  if (isBookassetAudio(href) || isNuittsAudio(href) || NUIDICT_AUDIO_RE.test(href)) {
    const started = await startSrc(href, id);
    if (started) return "ok";
    if (opts.title && speakNuispeak(opts.title, id)) return "ok";
    return "missing";
  }
  return "missing";
}

/** 停止媒体令牌播放（测试与宿主清理用） */
export function stopAudioToken(): void {
  stop();
}
