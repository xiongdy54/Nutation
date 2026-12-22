// 存量单词卡旁路喇叭（无内联音频令牌的旧卡，v32 / M7）：点击＝playVocabAudio；右键 / 长按＝重新生成发音。
// 设置为「在线真人音频」且词条带录音时，点击播放的是录音——重新生成如实提示录音不可重新生成。
import { useT } from "../../lib/i18n";
import { settingsStore } from "../../lib/settings";
import { playVocabAudio, regenerateWordAudio } from "../../lib/dictClient";
import { IconVolume } from "../icons";
import { RegenGlyph, useRegenerate } from "./useRegenerate";

type VocabDict = { word?: string; audio?: string | null; language?: string | null };

export default function VocabSpeakButton({ dict }: { dict: VocabDict }) {
  const T = useT();
  const regen = useRegenerate(async () => {
    const mode = await settingsStore.get<"tts" | "online">("app", "dictAudioSource", "tts").catch(() => "tts" as const);
    return regenerateWordAudio(dict, mode === "online" && !!dict.audio);
  });
  return (
    <button
      className={`vocab-speak-btn${regen.className}`}
      title={regen.title(T("播放发音"))}
      aria-label={regen.label(T("播放发音"))}
      {...regen.bind}
      onClick={(e) => {
        e.stopPropagation();
        void playVocabAudio(dict);
      }}
    >
      <RegenGlyph base={<IconVolume />} armed={regen.armed} busy={regen.busy} />
    </button>
  );
}
