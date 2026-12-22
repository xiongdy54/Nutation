// v49.246 / D419：发音按钮的小浮层。给 onRename＝编辑态（改文字 + 复制）；不给＝只有复制。
// portal 到 body（宿主多带 transform 动画）；合成事件仍沿 React 树冒泡，故拦下点击 / 键盘，只放行 blur 供宿主判断离开。
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../lib/i18n";
import { isImeComposing } from "../../lib/ime";
import { splitAudioLabel } from "../../lib/media/audioToken";
import { copyAudioToken, type AudioTokenParts } from "../../lib/media/copyAudio";
import { placePopover } from "../../lib/popoverPlace";

/** 目标是否在发音按钮浮层内（宿主的「点外部 / 失焦」判断用） */
export function inAudioPopover(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest("[data-audio-popover]");
}

export interface AudioChipPopoverProps {
  anchor: Element;
  token: AudioTokenParts;
  onRename?: (text: string) => void;
  /** refocus：键盘或复制结束，焦点应还给编辑面；点到别处时为 false */
  onClose: (refocus: boolean) => void;
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

export default function AudioChipPopover({ anchor, token, onRename, onClose }: AudioChipPopoverProps) {
  const T = useT();
  const original = splitAudioLabel(token.label);
  const [text, setText] = useState(original);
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
    if (apply && onRename && text.trim() !== original) onRename(text.trim());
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
  const editable = !!onRename;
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
    else if (e.key === "Enter" && e.target === inputRef.current) { e.preventDefault(); finish(true, true); }
  };
  const onBlur = (e: FocusEvent) => {
    if (editable && !inAudioPopover(e.relatedTarget)) finish(true, false);
  };

  return createPortal(
    <div
      ref={ref}
      className="audio-chip-pop"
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
      onMouseDown={(e) => { e.stopPropagation(); if (e.target !== inputRef.current) e.preventDefault(); }}
    >
      {editable && (
        <input ref={inputRef} type="text" value={text} aria-label={T("按钮文字")} placeholder={T("按钮文字")} onChange={(e) => setText(e.target.value)} />
      )}
      <button
        type="button"
        onClick={() => {
          void copyAudioToken({ ...token, label: editable ? text.trim() : token.label });
          finish(true, true);
        }}
      >
        {T("复制")}
      </button>
    </div>,
    document.body
  );
}
