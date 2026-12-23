// v49.237 / D409：内联音频令牌播放按钮（设计 docs/design/INLINE-MEDIA-ASSETS-D409.md §3）。
// 按钮＝图标 + 标签（标签去掉前导 🔊；空标签只显示图标）；aria-label 固定为「播放发音」+ 标签。
// 点击 stopPropagation（防卡片翻面）；播放顺序：bookasset:// 文件 → 文件缺失时 title 的 nuispeak: → 都没有置灰。
// 「复制」（D419）：右键 / 长按时一并浮出，复制的是可粘贴的发音按钮。
// 「重新生成发音」：右键 / 长按 → 喇叭变 ↻ → 再点重新合成；固化音频会生成新资产并改写库内全部引用（见 lib/media/regenerate）。
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../lib/i18n";
import { canVoice, refreshVoices, usePlayerMeta, useVoice, type VoiceNeed } from "../../lib/tts/client";
import { playAudioToken } from "../../lib/media/player";
import { isBookassetAudio, splitAudioLabel } from "../../lib/media/audioToken";
import { audioRedirectsVersion, resolveAudioHref, subscribeAudioRedirects } from "../../lib/media/audioRedirects";
import { regenerateAudio, tokenSource } from "../../lib/media/regenerate";
import { IconStopSquare, IconVolume } from "../icons";
import AudioChipPopover from "./AudioChipPopover";
import { RegenGlyph, useRegenerate } from "./useRegenerate";

/** 订阅「重新生成」重定向：旧地址立即改播新音频（宿主无需重新加载卡片） */
export function useAudioHref(href: string): string {
  useSyncExternalStore(subscribeAudioRedirects, audioRedirectsVersion, audioRedirectsVersion);
  return resolveAudioHref(href);
}

export interface AudioChipProps {
  href: string;
  title?: string;
  /** 可见标签原文（可含前导 🔊） */
  label?: string;
  /** 令牌自身的标签；与固定显示文字（如「原声」）不同时传入，供复制与重新生成使用 */
  sourceLabel?: string;
  className?: string;
  /** D424：必须有对应语言的语音才朗读；没有时按钮置灰并提示 hint */
  voice?: VoiceNeed & { hint: string };
}

export default function AudioChip({ href: rawHref, title, label, sourceLabel = label, className, voice }: AudioChipProps) {
  const T = useT();
  const player = usePlayerMeta();
  const href = useAudioHref(rawHref);
  const [failed, setMissing] = useState(false);
  const hasVoice = useVoice(voice);
  const missing = failed || !hasVoice;
  useEffect(() => {
    setMissing(false);
  }, [href, title, hasVoice]);
  const text = splitAudioLabel(label ?? "");
  // 同一段音频令牌会同时出现在多张卡 / 多个草稿预览里；播放标识必须按按钮实例隔离，
  // 否则全局播放器命中同一 id，所有同源按钮会一起进入「正在播放」态。
  const uid = useId();
  const id = `audio:${uid}:${href}${title ? `|${title}` : ""}`;
  const source = tokenSource(href, title, sourceLabel);
  const regen = useRegenerate(source ? () => regenerateAudio({ id, href, source }) : null, isBookassetAudio(href));
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [menu, setMenu] = useState(false); // 无法重新生成的按钮：右键只浮出「复制」
  const active = player.id === id && player.status !== "idle";
  const aria = text ? `${T("播放发音")} ${text}` : T("播放发音");
  const tooltip = missing ? voice?.hint ?? T("音频缺失") : active ? T("停止") : aria;
  const base =
    player.id === id && player.status === "loading" ? (
      <span className="audio-chip-spin" />
    ) : active ? (
      <IconStopSquare size={14} />
    ) : (
      <IconVolume />
    );
  return (
    <>
    <button
      ref={btnRef}
      type="button"
      // 缺失的音频也允许重新生成（正是修复它的途径）：缺失态只挡普通点击，不禁用按钮
      className={`audio-chip${text ? "" : " is-icon-only"}${active ? " is-active" : ""}${missing ? " is-missing" : ""}${regen.className}${className ? ` ${className}` : ""}`}
      aria-disabled={missing && !regen.armed ? true : undefined}
      aria-label={regen.label(aria)}
      title={regen.armed || regen.busy ? regen.title(tooltip) : `${regen.title(tooltip)}\n${T("右键或长按：复制此按钮")}`}
      data-audio-href={href}
      {...regen.bind}
      onPointerEnter={voice && !hasVoice ? () => void refreshVoices() : undefined}
      onContextMenu={(e) => {
        regen.bind.onContextMenu(e);
        if (source) return;
        e.preventDefault();
        e.stopPropagation();
        setMenu(true);
      }}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (failed && !voice) return;
        if (voice && !canVoice(voice)) return;
        void playAudioToken({ id, href, title, voice }).then((r) => {
          if (r === "missing") setMissing(true);
        });
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <RegenGlyph base={base} armed={regen.armed} busy={regen.busy} size={14} />
      {text && <span className="audio-chip-label">{text}</span>}
    </button>
    {(regen.armed || menu) && btnRef.current && (
      <AudioChipPopover
        anchor={btnRef.current}
        token={{ label: sourceLabel ?? "", href, title }}
        onClose={() => {
          setMenu(false);
          regen.disarm();
        }}
      />
    )}
    </>
  );
}
