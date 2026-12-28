// v49.289 / D462：链接地址小浮层。Enter 或点到别处生效，清空＝移除链接，Esc 取消。
import { useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { isImeComposing } from "../../lib/ime";
import { useT } from "../../lib/i18n";
import { placePopover, type PopoverRect } from "../../lib/popoverPlace";
import { inAudioPopover } from "../media/AudioChipPopover";
import { normalizeLink } from "./mdCommands";

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** onDone：undefined＝不改，null＝移除链接；refocus＝焦点应还给编辑面 */
export default function LinkPopover({ anchor, href, onDone }: { anchor: PopoverRect; href: string; onDone: (href: string | null | undefined, refocus: boolean) => void }) {
  const T = useT();
  const [text, setText] = useState(href);
  const [bad, setBad] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const done = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current!;
    const p = placePopover({ anchor, size: { width: el.offsetWidth, height: el.offsetHeight }, prefer: "below" });
    setPos({ left: p.left, top: p.top });
    const input = el.querySelector("input")!;
    input.focus({ preventScroll: true });
    input.select();
  }, [anchor]);

  const finish = (next: string | null | undefined, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(next, refocus);
  };
  const submit = (refocus: boolean) => {
    if (!text.trim()) return finish(href ? null : undefined, refocus);
    const next = normalizeLink(text);
    if (next) finish(next === href ? undefined : next, refocus);
    else if (refocus) setBad(true);
    else finish(undefined, false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (isImeComposing(e)) return;
    if (e.key === "Escape") { e.preventDefault(); finish(undefined, true); }
    else if (e.key === "Enter" && (e.target as Element).tagName === "INPUT") { e.preventDefault(); submit(true); }
  };

  return createPortal(
    <div
      ref={ref}
      className="audio-chip-pop md-link-pop"
      data-audio-popover
      data-noedit
      data-link-popover
      role="group"
      aria-label={T("链接")}
      style={pos ?? { left: -9999, top: 0 }}
      onKeyDown={onKeyDown}
      onBlur={(e: FocusEvent) => { if (!inAudioPopover(e.relatedTarget)) submit(false); }}
      onClick={stop}
      onPointerDown={stop}
      onMouseDown={(e) => { e.stopPropagation(); if ((e.target as Element).tagName !== "INPUT") e.preventDefault(); }}
    >
      <input type="text" value={text} placeholder={T("粘贴或输入网址")} aria-label={T("链接地址")} aria-invalid={bad || undefined} title={bad ? T("网址无效") : undefined} onChange={(e) => { setText(e.target.value); setBad(false); }} />
      {href && <button type="button" data-act="unlink" onClick={() => finish(null, true)}>{T("移除链接")}</button>}
    </div>,
    document.body
  );
}
