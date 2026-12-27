// v49.282 / D455：语句拆解的原句点选与操作条（设计 docs/design/SENTENCE-PARSE-PICK-D455.md §3）。
// 点一下选一个词（再点取消），按住拖过去选相邻几个词；点词只改选择，不请求 AI。
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useT } from "../../lib/i18n";
import { isImeComposing } from "../../lib/ime";
import { buildNuispeakHref } from "../../lib/media/audioToken";
import { pickText, type PickIntent } from "../../lib/genui/parsePick";
import { dictReading, usefulReading } from "../../lib/genui/readings";
import type { TextRange } from "../../lib/genui/spec";
import AudioChip from "../media/AudioChip";

/** 超过这个距离才算拖选（与朗读台一致） */
const DRAG_PX = 4;

interface Piece { text: string; start: number; owners: number[] }

/** 原句：每个可点选单位是一个按钮，内部再按条目边界分段画下划线 */
export function PickSentence({ sentence, lang, units, segments, activeIndex, picked, ranges, disabled, onChange, onFocusItem }: {
  sentence: string; lang: string; units: TextRange[];
  segments: { text: string; owners: number[] }[];
  /** 当前高亮条目在列表中的下标 */
  activeIndex: number;
  picked: ReadonlySet<number>; ranges: TextRange[]; disabled: boolean;
  onChange: (next: ReadonlySet<number>) => void;
  onFocusItem: (index: number) => void;
}) {
  const T = useT();
  const root = useRef<HTMLParagraphElement>(null);
  const [cursor, setCursor] = useState(0);
  const drag = useRef<{ anchor: number; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);

  /** unit ＝ -1 的组是词与词之间的空白和标点 */
  const groups = useMemo(() => {
    const spans: { unit: number; start: number; end: number }[] = [];
    let at = 0;
    units.forEach((u, unit) => {
      if (u.start > at) spans.push({ unit: -1, start: at, end: u.start });
      spans.push({ unit, ...u });
      at = u.end;
    });
    if (at < sentence.length) spans.push({ unit: -1, start: at, end: sentence.length });
    const segs: { start: number; end: number; owners: number[] }[] = [];
    let p = 0;
    for (const s of segments) { segs.push({ start: p, end: p + s.text.length, owners: s.owners }); p += s.text.length; }
    return spans.map((g) => ({
      unit: g.unit,
      start: g.start,
      pieces: segs.flatMap((s): Piece[] => {
        const start = Math.max(s.start, g.start);
        const end = Math.min(s.end, g.end);
        return start < end ? [{ text: sentence.slice(start, end), start, owners: s.owners }] : [];
      })
    }));
  }, [sentence, units, segments]);

  const ownerOf = (target: EventTarget | null) => {
    // 点在文字上下的留白时，target 是外层的词：取其中第一个有条目的片段
    const own = target instanceof Element ? (target.closest<HTMLElement>("[data-owner]") ?? target.querySelector<HTMLElement>("[data-owner]"))?.dataset.owner : undefined;
    return own === undefined ? undefined : Number(own);
  };
  const toggle = (unit: number, target: EventTarget | null) => {
    if (disabled) return;
    const next = new Set(picked);
    if (!next.delete(unit)) {
      next.add(unit);
      // 接着选同一条目里的词时不再定位，免得原句移出视野
      const own = ownerOf(target);
      if (own !== undefined && (!picked.size || own !== activeIndex)) onFocusItem(own);
    }
    onChange(next);
  };
  const begin = (e: ReactPointerEvent, unit: number) => {
    if (e.button !== 0 || disabled) return;
    suppressClick.current = false;
    drag.current = { anchor: unit, x: e.clientX, y: e.clientY, moved: false };
    let last = -1;
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < DRAG_PX)) return;
      d.moved = true;
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-unit]");
      const to = el && root.current?.contains(el) ? Number(el.dataset.unit) : last < 0 ? d.anchor : last;
      if (to === last) return;
      last = to;
      const lo = Math.min(d.anchor, to);
      onChange(new Set(Array.from({ length: Math.abs(d.anchor - to) + 1 }, (_, i) => lo + i)));
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      // 只忽略紧跟这次拖选的 click；在别的词上松手时不会有 click，须自行清除
      if (drag.current?.moved) { suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 0); }
      drag.current = null;
      endDrag.current = null;
    };
    endDrag.current = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const click = (e: ReactMouseEvent, unit: number) => {
    if (suppressClick.current) { suppressClick.current = false; return; }
    setCursor(unit);
    toggle(unit, e.target);
  };
  const key = (e: ReactKeyboardEvent, unit: number) => {
    if (isImeComposing(e)) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle(unit, e.currentTarget.querySelector("[data-owner]"));
      return;
    }
    const to = e.key === "ArrowRight" ? unit + 1 : e.key === "ArrowLeft" ? unit - 1 : e.key === "Home" ? 0 : e.key === "End" ? units.length - 1 : -1;
    if (to < 0 || to >= units.length) return;
    e.preventDefault();
    setCursor(to);
    root.current?.querySelector<HTMLElement>(`[data-unit="${to}"]`)?.focus();
  };
  const inPick = (at: number) => ranges.some((r) => r.start <= at && at < r.end);
  const tabStop = Math.min(cursor, units.length - 1);

  return (
    <p ref={root} className="nui-parse-sentence is-pickable" lang={lang}>
      {groups.map((g) => {
        const inner = g.pieces.map((p) => (
          <span
            key={p.start}
            data-owner={p.owners[0]}
            className={p.owners.length ? `nui-parse-seg${p.owners.includes(activeIndex) ? " is-active" : ""}` : undefined}
          >
            {p.text}
          </span>
        ));
        const on = inPick(g.start) ? " is-picked" : "";
        if (g.unit < 0) return <span key={g.start} className={`nui-parse-gap${on}`} onClick={(e) => { const own = ownerOf(e.target); if (own !== undefined) onFocusItem(own); }}>{inner}</span>;
        return (
          <span
            key={g.start}
            role="button"
            data-unit={g.unit}
            tabIndex={g.unit === tabStop ? 0 : -1}
            aria-pressed={picked.has(g.unit)}
            aria-disabled={disabled || undefined}
            title={T("点击选词，拖动选择词组")}
            className={`nui-parse-unit${on}`}
            onPointerDown={(e) => begin(e, g.unit)}
            onClick={(e) => click(e, g.unit)}
            onKeyDown={(e) => key(e, g.unit)}
          >
            {inner}
          </span>
        );
      })}
    </p>
  );
}

/** 原句下方的操作条：没有内容时收起，选词时平滑展开 */
export function PickBar({ sentence, lang, ranges, listed, busy, notice, error, onRun, onLocate, onStop, onRetry, onClear }: {
  sentence: string; lang: string; ranges: TextRange[];
  /** 所选范围与某个已列条目完全相同 */
  listed: boolean;
  busy: PickIntent | null; notice: string; error: string;
  onRun: (intent: PickIntent) => void; onLocate: () => void; onStop: () => void; onRetry: () => void; onClear: () => void;
}) {
  const T = useT();
  const text = pickText(sentence, ranges);
  const single = ranges.length === 1;
  const [reading, setReading] = useState("");
  useEffect(() => {
    setReading("");
    if (!single) return;
    let alive = true;
    void dictReading(text, lang, sentence).then((r) => { if (alive && r) setReading(usefulReading(text, r.reading) ?? ""); });
    return () => { alive = false; };
  }, [text, single, lang, sentence]);
  const href = text ? buildNuispeakHref(lang, ranges.map((r) => sentence.slice(r.start, r.end)).join(" ")) : null;
  const status = busy ? (busy === "patterns" ? T("正在检查句型…") : T("正在讲解…")) : notice;
  return (
    <div className={`collapse-clip nui-parse-pickclip${text || status || error ? " is-open" : ""}`}><div className="collapse-inner">
    <div className="nui-parse-pickbar" data-testid="parse-pickbar">
      {text && href && <AudioChip href={href} sourceLabel={text} />}
      {text && (
        <span className="nui-parse-picktext">
          <span lang={lang}>{text}</span>
          {reading && <span className="nui-parse-meta" lang={lang}>{reading}</span>}
        </span>
      )}
      {error ? (
        <span role="alert" className="nui-parse-pickerr">{error}</span>
      ) : (
        <span role="status" className="nui-parse-pickmsg">{status}</span>
      )}
      <span className="nui-parse-pickacts">
        {busy ? (
          <button type="button" className="nui-tool" onClick={onStop}>{T("停止")}</button>
        ) : (
          <>
            {error && <button type="button" className="nui-tool" onClick={onRetry}>{T("重试")}</button>}
            {text && (
              <>
                {listed
                  ? <button type="button" className="nui-tool nui-tool-primary" onClick={onLocate}>{T("已在下方")}</button>
                  : <button type="button" className="nui-tool nui-tool-primary" onClick={() => onRun("explain")}>{T("讲解")}</button>}
                <button type="button" className="nui-tool nui-tool-primary" title={T("找出所选部分所在的语法结构")} onClick={() => onRun("grammar")}>{T("看语法")}</button>
              </>
            )}
            {(text || error) && <button type="button" className="nui-tool" onClick={onClear}>{T("取消")}</button>}
          </>
        )}
      </span>
    </div>
    </div></div>
  );
}
