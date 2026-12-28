// D456 查词小窗：快捷键取到的词直接查，候选卡逐张接受入库。查词与制卡全部复用侧边词典的实现。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DictionaryEntry, ReadingContext, VocabDraft } from "../lib/dict";
import { isVocabSelection } from "../lib/dict";
import { normalizeGrab, type GrabbedWord } from "../lib/grab";
import "../lib/quickDict";
import { useT } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { useFlash } from "../lib/useFlash";
import { useSelectionActions } from "../lib/useSelectionActions";
import { DictPanel } from "./DictPanel";
import { IconPin } from "./icons";

const EMPTY_PANEL = { selectedText: "", sentence: "", running: false };
/** 点击别处时唯一要留着的情况：正在改卡片文字。失焦只通知一次，这里放过就不会再收起，不要加别的例外 */
const editing = () => !!document.activeElement?.matches(".dict-cards :is(textarea, input, [contenteditable='true'])");

export default function QuickDict() {
  const T = useT();
  const api = window.quickDictAPI;
  const [flash, showToast] = useFlash();
  const [pinned, setPinned] = useState(false);
  const [long, setLong] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const word = useRef<GrabbedWord | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const sourceTextRef = useRef("");
  const occlusionSourceRef = useRef<"engine" | "library">("engine");
  const sel = useSelectionActions({
    selectionText: () => word.current?.text ?? null,
    selectionPassage: () => (word.current ? { text: word.current.context, offset: word.current.offset } : null),
    selectionSpans: () => undefined,
    contextRef: () => null,
    sourceContext: () => ({}),
    labels: {},
    ownerKey: () => "",
    sourceTextRef,
    lookupLocator: () => ({}),
    anchorText: () => null,
    rememberAnchor: () => {},
    clearSelection: () => {},
    clearAnchor: () => {},
    occlusionSourceRef,
    showToast,
    buildSourceAnchor: () => null,
    focus: { get: () => null, close: () => {}, setBusy: () => {} }
  });

  const focusInput = () => window.setTimeout(() => {
    const input = root.current?.querySelector<HTMLInputElement>(".dict-search input");
    input?.focus({ preventScroll: true });
    input?.select();
  }, 0);
  const reset = () => { word.current = null; setLong(null); setNotice(""); };
  const lookup = (text: string) => {
    const t = text.trim();
    if (!t) return;
    reset();
    if (isVocabSelection(t)) sel.lookupTyped(t);
    else { sel.closeDictPanel(); setLong(t); }
  };

  const handlers = useRef({ grabbed: (_m: { seq: number; grab: Parameters<typeof normalizeGrab>[0] }) => {}, hidden: () => {} });
  handlers.current = {
    grabbed: ({ seq, grab }) => {
      reset();
      const got = normalizeGrab(grab);
      if (got && isVocabSelection(got.text)) {
        word.current = got;
        sel.actions.lookup();
      } else {
        sel.closeDictPanel();
        if (got) setLong(got.text);
        else setNotice(grab?.reason === "elevated" ? "该软件以管理员身份运行，无法取词。" : grab?.reason === "password" ? "密码框不取词。" : "");
      }
      focusInput();
      window.setTimeout(() => { measure(); api?.painted(seq); }, 0);
    },
    hidden: () => { reset(); sel.closeDictPanel(); }
  };
  useEffect(() => {
    const offs = [api?.onGrabbed((m) => handlers.current.grabbed(m)), api?.onHidden(() => handlers.current.hidden())];
    api?.ready();
    return () => offs.forEach((off) => off?.());
  }, [api]);

  // 高度＝内容的自然高度：正文区放不下时会滚动，按它的滚动高度算
  const measure = () => {
    const el = root.current;
    const body = el?.querySelector<HTMLElement>(".dict-view");
    if (el) api?.resize(Math.ceil(el.offsetHeight + (body ? body.scrollHeight - body.clientHeight : 0)));
  };
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const size = new ResizeObserver(later);
    size.observe(el);
    const dom = new MutationObserver(later);
    dom.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "open"] });
    el.addEventListener("load", later, true); // 词典配图载入后变高
    return () => { cancelAnimationFrame(frame); size.disconnect(); dom.disconnect(); el.removeEventListener("load", later, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !isImeComposing(e)) api?.hide(); };
    const onBlur = () => { if (!pinned && !editing()) api?.hide(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("blur", onBlur); };
  }, [api, pinned]);

  // 顶栏两个按钮：单击是原功能，按住移动则拖动窗口（松手后的那次点击不算）
  useEffect(() => {
    const el = root.current;
    if (!el || !api) return;
    let from: { x: number; y: number } | null = null;
    let moved = false;
    const down = (e: PointerEvent) => {
      moved = false;
      const btn = (e.target as Element).closest<HTMLElement>(".ai-panel-head > .icon-btn");
      if (e.button !== 0 || !btn) return;
      from = { x: e.clientX, y: e.clientY };
      btn.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!from || moved || Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4) return;
      moved = true;
      api.drag(true);
    };
    const end = () => { if (from && moved) api.drag(false); from = null; };
    const click = (e: MouseEvent) => { if (moved && e.detail > 0) { e.preventDefault(); e.stopPropagation(); } moved = false; };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", end);
    el.addEventListener("click", click, true);
    return () => {
      end();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", end);
      el.removeEventListener("click", click, true);
    };
  }, [api]);

  const panel = useMemo(() => sel.dictPanel ?? { ...EMPTY_PANEL, selectedText: long ?? "" }, [sel.dictPanel, long]);
  const reading = sel.dictPanel ? sel.dictReading : null;
  const lead = long !== null ? (
    <div className="qd-lead qd-long">
      <p>{T("文字较长，不适合查词典。")}</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => api?.explain(long)}>{T("交给制卡台解释")}</button>
    </div>
  ) : notice ? <div className="qd-lead"><p>{T(notice)}</p></div> : null;

  return (
    <div className="qd" ref={root}>
      <DictPanel
        panel={panel}
        reading={reading}
        manualLang={sel.dictManualLang}
        bodyHidden={!sel.dictPanel}
        lead={lead}
        tools={
          <button type="button" className="icon-btn" aria-pressed={pinned} title={T("固定（点击别处时不收起）")} aria-label={T("固定（点击别处时不收起）")} onClick={() => { setPinned(!pinned); api?.pin(!pinned); }}>
            <IconPin size={14} />
          </button>
        }
        onClose={() => api?.hide()}
        onLookup={lookup}
        onRetry={() => void sel.runLookup(false, panel.selectedText)}
        onUseLocal={() => void sel.runLookup(true, panel.selectedText)}
        onSelectLanguage={(lang) => {
          sel.setDictManualLangBoth(lang === "auto" ? null : lang);
          void sel.runLookup(false, panel.selectedText);
        }}
        onAcceptCard={(entry: DictionaryEntry, ctx: ReadingContext, draft: VocabDraft) => sel.acceptVocabCard(entry, ctx, draft)}
      />
      {flash && <div className="qd-toast" role="status">{flash}</div>}
    </div>
  );
}
