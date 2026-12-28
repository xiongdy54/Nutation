// v49.246 / D419、v49.288 / D461：发音按钮的小浮层。给 onEdit＝编辑态（按钮文字 / 朗读文本 / 语言 + 复制）；不给＝只有复制。
// portal 到 body（宿主多带 transform 动画）；合成事件仍沿 React 树冒泡，故拦下点击 / 键盘，只放行 blur 供宿主判断离开。
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../lib/i18n";
import { isImeComposing } from "../../lib/ime";
import { buildNuispeakHref, parseNuispeakHref, splitAudioLabel } from "../../lib/media/audioToken";
import { copyAudioToken, type AudioTokenParts } from "../../lib/media/copyAudio";
import { audioTokenId, playAudioToken } from "../../lib/media/player";
import { LANGS, baseLangOf, detectLang, langSpeech, resolveVariant, variantById } from "../../lib/tts/accents";
import { usePlayerMeta } from "../../lib/tts/client";
import { IconPlay, IconStopSquare } from "../icons";
import { placePopover } from "../../lib/popoverPlace";

/** 目标是否在发音按钮浮层内（宿主的「点外部 / 失焦」判断用） */
export function inAudioPopover(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("[data-audio-popover]");
}

export interface AudioChipPopoverProps {
  anchor: Element;
  token: AudioTokenParts;
  onEdit?: (next: AudioTokenParts) => void;
  /** refocus：键盘或复制结束，焦点应还给编辑面；点到别处时为 false */
  onClose: (refocus: boolean) => void;
}

/** 语言选项：语言名＝跟随该语言的默认口音；有多种口音的语言另列固定口音（值＝口音 id，与语言码不重名） */
const VOICES = LANGS.flatMap((l) => [
  { value: l.lang, label: l.name },
  ...(l.variants.length > 1 ? l.variants.map((v) => ({ value: v.id, label: v.label })) : [])
]);

function speechHref(text: string, voice: string): string | null {
  const accent = langSpeech(voice)?.lang === voice ? null : variantById(voice);
  return buildNuispeakHref((accent ?? resolveVariant(voice)).locale, text, accent?.id);
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

export default function AudioChipPopover({ anchor, token, onEdit, onClose }: AudioChipPopoverProps) {
  const T = useT();
  const original = splitAudioLabel(token.label);
  const [text, setText] = useState(original);
  // 朗读来源；没有来源的录音文件只能改按钮文字
  const [source] = useState(() => {
    const np = parseNuispeakHref(token.href) ?? parseNuispeakHref(token.title ?? "");
    return np && { text: np.text, voice: np.accent && variantById(np.accent) ? np.accent : baseLangOf(np.lang), auto: !np.accent && baseLangOf(np.lang) === detectLang(np.text) };
  });
  const [speech, setSpeech] = useState(source?.text ?? "");
  const [voice, setVoice] = useState(source?.voice ?? "");
  const autoVoice = useRef(!!source?.auto); // 用户没选过语言时，语言跟随朗读文本
  const player = usePlayerMeta();
  const draft = (): AudioTokenParts => {
    const spoken = speech.trim();
    const changed = source && spoken && (spoken !== source.text.trim() || voice !== source.voice);
    const href = changed ? speechHref(spoken, voice) : null;
    return href ? { label: text.trim(), href, title: "" } : { ...token, label: text.trim() };
  };
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const done = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  /** 只结束一次：Enter 归还焦点时会再触发 blur */
  const finish = (apply: boolean, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    if (apply && onEdit) {
      const next = draft();
      if (next.label !== original || next.href !== token.href) onEdit(next);
    }
    onClose(refocus);
  };

  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const r = anchor.getBoundingClientRect();
      const p = placePopover({
        anchor: { x: r.left, y: r.top, width: r.width, height: r.height },
        size: { width: el.offsetWidth, height: el.offsetHeight },
        prefer: "below"
      });
      setPos({ left: p.left, top: p.top });
    };
    place();
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchor]);

  // 无输入框时没有 blur 可依赖：点别处 / Esc 收起
  const editable = !!onEdit;
  useEffect(() => {
    if (editable) return;
    const down = (e: PointerEvent) => { if (!inAudioPopover(e.target)) onCloseRef.current(false); };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onCloseRef.current(false);
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [editable]);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (isImeComposing(e)) return;
    if (e.key === "Escape") { e.preventDefault(); finish(false, true); }
    else if (e.key === "Enter" && (e.target as Element).tagName === "INPUT") { e.preventDefault(); finish(true, true); }
  };
  const onBlur = (e: FocusEvent) => {
    if (editable && !inAudioPopover(e.relatedTarget)) finish(true, false);
  };

  const current = draft();
  const playing = player.id === audioTokenId(current.href, current.title) && player.status !== "idle";

  return createPortal(
    <div
      ref={ref}
      className={`audio-chip-pop${editable ? " is-edit" : ""}`}
      data-audio-popover
      data-noedit
      role="group"
      aria-label={T("发音按钮")}
      style={pos ?? { left: -9999, top: 0 }}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      onClick={stop}
      onPointerDown={stop}
      onContextMenu={stop}
      onMouseDown={(e) => { e.stopPropagation(); if (!(e.target as Element).closest("input, select, label")) e.preventDefault(); }}
    >
      {editable && (
        <>
          <label>
            <span>{T("按钮文字")}</span>
            <input ref={inputRef} type="text" value={text} placeholder={T("留空则只显示图标")} onChange={(e) => setText(e.target.value)} />
          </label>
          {source && (
            <>
              <label>
                <span>{T("朗读文本")}</span>
                <input
                  type="text"
                  value={speech}
                  maxLength={200}
                  onChange={(e) => {
                    setSpeech(e.target.value);
                    if (autoVoice.current && e.target.value.trim()) setVoice(detectLang(e.target.value));
                  }}
                />
              </label>
              <label>
                <span>{T("语言")}</span>
                <select value={voice} onChange={(e) => { autoVoice.current = false; setVoice(e.target.value); }}>
                  {!VOICES.some((v) => v.value === voice) && <option value={voice}>{voice}</option>}
                  {VOICES.map((v) => <option key={v.value} value={v.value}>{T(v.label)}</option>)}
                </select>
              </label>
            </>
          )}
        </>
      )}
      <div className="audio-chip-pop-actions">
        {editable && (
          <button type="button" data-act="play" disabled={!!source && !speech.trim()} onClick={() => void playAudioToken({ id: audioTokenId(current.href, current.title), href: current.href, title: current.title })}>
            {playing ? <IconStopSquare size={14} /> : <IconPlay size={14} />}
            {playing ? T("停止") : T("试听")}
          </button>
        )}
        <button
          type="button"
          data-act="copy"
          onClick={() => {
            void copyAudioToken(editable ? draft() : token);
            finish(true, true);
          }}
        >
          {T("复制")}
        </button>
      </div>
    </div>,
    document.body
  );
}
