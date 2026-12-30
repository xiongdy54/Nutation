// v49.293 / D466：制卡浮窗。贴着制卡台左侧、与所点组件同高的小浮窗，单列、高度随内容；没有标题栏，点外面、Esc 或再点一次制卡图标即关闭。
// 候选卡与制卡台完全同一套卡面（.ai-draft / DraftFace：题头 → 正面 → 背面 → 操作），接受后收成一行、可撤销。
// 图不在浮窗里重画，与解释栏里的原组件联动：指着图上一处 → 列表滑到考它的卡并高亮；指着一张卡 → 原图上遮住所考文字。
// 点图上文字即制成遮挡卡，Ctrl+点击可合并多处。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { CardDraft } from "../../lib/cards";
import { addCard, askCard, blockOf, deckKey, maskCard, maskCue, maskText, syncSides, togglePath, type DeckCard } from "../../lib/genui/deck";
import type { FieldPath } from "../../lib/genui/fields";
import { cardNear, cardOn, coverRanges, figureOf, rangesOf, spotsAt, spotsOf } from "../../lib/genui/deckLink";
import { hasPath, maskable } from "../../lib/genui/mask";
import type { UIBlock } from "../../lib/genui/spec";
import { glideTo } from "../../lib/glideTo";
import { useT } from "../../lib/i18n";
import { isImeComposing } from "../../lib/ime";
import { sideMotionMs } from "../../lib/railShift";
import { typedOf, wrapAnswer } from "../../lib/typedAnswer";
import { MdField } from "../editor/CardFields";
import { EditorToolbarGroup } from "../editor/EditorToolbar";
import { PlainAnswerField } from "../editor/PlainAnswerField";
import { IconAlert, IconCheck } from "../icons";
import { inAudioPopover } from "../media/AudioChipPopover";
import { acceptedText, clozePatch } from "./CardSuggestions";
import Beacon from "./Beacon";
import DraftFace from "./DraftFace";
import { highlight } from "./MaskLayer";

export interface DeckState {
  key: string;
  title: string;
  /** 可以在图上点选、出题的组件；词典等固定卡型没有 */
  block?: UIBlock;
  cards: DeckCard[];
  /** 已接受的候选 → 入库的卡片 id */
  accepted: Record<string, string[]>;
  loading?: boolean;
  error?: string;
}

export interface CardDeckProps {
  deck: DeckState;
  open: boolean;
  /** 独立窗口里没有左侧空间，盖住整个窗口 */
  cover?: boolean;
  sourceTitle?: string | null;
  onChange: (key: string, patch: (d: DeckState) => DeckState) => void;
  onAccept: (draft: CardDraft) => Promise<string[]>;
  onUndo: (ids: string[]) => Promise<void>;
  /** 让 AI 挑考点；返回的卡加入同一列表 */
  onAskAI?: (block: UIBlock) => Promise<DeckCard[]>;
  onClose: () => void;
  onClosed: () => void;
}

/** 浮窗之外但属于浮窗操作的地方：编辑器工具条、发音浮层、原图查看、其他组件的制卡按钮 */
const belongs = (t: EventTarget | null) => inAudioPopover(t) || (t instanceof Element && !!t.closest("[data-editor-toolbar], [data-open-cards], [role=dialog], [role=menu], .modal-backdrop, .toast-stack"));

/** 指针停住这么久才联动，扫过时不来回滚 */
const DWELL = 90;
/** 事件是否落在与浮窗联动的那个组件上 */
const onFigure = (t: EventTarget | null, key: string | null) => (key && t instanceof Element ? t.closest<HTMLElement>(`[data-deck-source="${CSS.escape(key)}"]`) : null);
/** 在组件上标出文字；返回撤除函数 */
function paint(name: "nui-blank" | "nui-answer", ranges: Range[]): () => void {
  const set = highlight(name);
  ranges.forEach((r) => set?.add(r));
  return () => ranges.forEach((r) => set?.delete(r));
}

export default function CardDeck({ deck, open, cover, sourceTitle, onChange, onAccept, onUndo, onAskAI, onClose, onClosed }: CardDeckProps) {
  const T = useT();
  const panel = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [y, setY] = useState(0);
  // 与所点的按钮同高；下方放不下时由样式自动上移
  useLayoutEffect(() => {
    if (!open) return;
    const from = document.activeElement;
    const clip = panel.current?.parentElement;
    if (clip && from instanceof HTMLElement && from.matches("button, [role=button]") && !clip.contains(from)) setY(Math.max(0, from.getBoundingClientRect().top - clip.getBoundingClientRect().top - 8));
  }, [open, deck.key]);
  const closed = useRef(onClosed);
  closed.current = onClosed;
  useLayoutEffect(() => {
    if (!open) {
      setShown(false);
      const t = setTimeout(() => closed.current(), sideMotionMs(false));
      return () => clearTimeout(t);
    }
    void panel.current?.offsetWidth; // 先落在收起位置，再播展开
    setShown(true);
    return undefined;
  }, [open]);
  // 打开或换成别的组件：焦点进浮窗（Esc 归它），从头看起
  useEffect(() => {
    if (!open || !shown) return; // 还隐藏着时拿不到焦点
    panel.current?.focus({ preventScroll: true });
    panel.current?.querySelectorAll(".deck-list, .deck-body").forEach((el) => { el.scrollTop = 0; });
  }, [open, shown, deck.key]);
  const source = useMemo(() => (deck.block && canPick(deck.block) ? deckKey(deck.block) : null), [deck.block]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    // 只看按下的位置：从浮窗里拖选文字、在外面松开不会关闭
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !belongs(e.target) && !onFigure(e.target, source)) close.current(); };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || isImeComposing(e)) return;
      if (document.activeElement !== document.body && !panel.current?.contains(document.activeElement)) return;
      e.preventDefault();
      close.current();
    };
    // 正文在内嵌页面里，按下事件不会传出来：焦点进了别的内嵌页面即算点了外面
    const blur = () => setTimeout(() => {
      const a = document.activeElement;
      if (a instanceof HTMLIFrameElement && !panel.current?.contains(a) && !belongs(a)) close.current();
    }, 0);
    window.addEventListener("blur", blur);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", esc);
    return () => { window.removeEventListener("blur", blur); document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", esc); };
  }, [open, source]);

  return createPortal(
    <div className={`deck-clip${cover ? " is-cover" : ""}`}>
      <div className="deck-gap" style={{ flexBasis: y }} />
      <div ref={panel} className={`deck${shown ? " is-open" : ""}`} role="complementary" aria-label={`${T("制卡")} · ${deck.title}`} data-testid="card-deck" tabIndex={-1}>
        <DeckBody key={deck.key} deck={deck} source={open ? source : null} sourceTitle={sourceTitle} onChange={onChange} onAccept={onAccept} onUndo={onUndo} onAskAI={onAskAI} />
      </div>
    </div>,
    document.body
  );
}

function DeckBody({ deck, source, sourceTitle, onChange, onAccept, onUndo, onAskAI }: Pick<CardDeckProps, "deck" | "sourceTitle" | "onChange" | "onAccept" | "onUndo" | "onAskAI"> & { source: string | null }) {
  const T = useT();
  const { block, cards, accepted } = deck;
  const [picks, setPicks] = useState<FieldPath[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const root = useRef<HTMLDivElement>(null);
  /** 图上指着的那张卡；beacon.n 变化即重新高亮 */
  const [linked, setLinked] = useState<string | null>(null);
  const [beacon, setBeacon] = useState({ id: "", n: 0 });
  const stopGlide = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stopGlide.current?.(), []);
  /** 平滑滚到这张卡，到达后短暂高亮 */
  const focusCard = (id: string) => {
    stopGlide.current?.();
    setBeacon((b) => ({ id: "", n: b.n }));
    const row = root.current?.querySelector<HTMLElement>(`[data-deck-card="${CSS.escape(id)}"]`);
    if (row) stopGlide.current = glideTo(row, () => setBeacon((b) => ({ id, n: b.n + 1 })));
  };
  /** 新卡渲染出来后再滚过去 */
  const arriving = useRef("");
  useEffect(() => {
    const id = arriving.current;
    if (!id || !cards.some((c) => c.id === id)) return;
    arriving.current = "";
    focusCard(id);
  });
  const patch = (f: (d: DeckState) => DeckState) => onChange(deck.key, f);
  const add = (card: DeckCard | null) => {
    if (!card) return;
    if (cards.some((c) => c.id === card.id)) {
      setNote("");
      focusCard(card.id);
      return;
    }
    setNote("");
    arriving.current = card.id;
    patch((d) => ({ ...d, cards: addCard(d.cards, card) }));
  };
  const make = (paths: FieldPath[]) => { if (block) add(maskCard(block, paths, { sourceTitle, own: true })); };
  const pick = (path: FieldPath, more: boolean) => {
    if (!block) return;
    if (!maskable(block, path)) { setNote(T("这段文字不能遮挡")); return; }
    setNote("");
    if (more || picks.length) setPicks((p) => togglePath(p, path));
    else {
      const had = cardOn(cards, block, path);
      if (had) focusCard(had.id);
      else make([path]);
    }
  };
  const ask = () => {
    if (!block || !question.trim()) return;
    add(askCard(block, question, { sourceTitle, own: true }));
    setQuestion("");
  };
  const askAI = async () => {
    if (!block || !onAskAI || asking) return;
    setAsking(true);
    setNote("");
    try {
      const got = await onAskAI(block);
      patch((d) => ({ ...d, cards: got.reduce((list, c) => addCard(list, c), d.cards) })); // 浮窗已换内容时仍写回原组件
      if (alive.current && !got.length) setNote(T("AI 没有找到合适的考点"));
    } catch (e) {
      if (alive.current) setNote(T("生成失败：{msg}", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      if (alive.current) setAsking(false);
    }
  };
  const run = async (id: string, job: () => Promise<void>) => {
    if (running.current) return; // 同一瞬间连点只算一次
    running.current = true;
    setBusy(id);
    setNote("");
    try { await job(); }
    catch (e) { if (alive.current) setNote(T("操作失败：{msg}", { msg: e instanceof Error ? e.message : String(e) })); }
    finally { running.current = false; if (alive.current) setBusy(null); }
  };
  const accept = (c: DeckCard) => run(c.id, async () => {
    const ids = await onAccept(c.draft);
    patch((d) => ({ ...d, accepted: { ...d.accepted, [c.id]: ids } }));
  });
  const undo = (c: DeckCard) => run(c.id, async () => {
    await onUndo(accepted[c.id] ?? []);
    patch((d) => { const { [c.id]: _gone, ...rest } = d.accepted; return { ...d, accepted: rest }; });
  });

  // 指着一张卡：原图上遮住它考的文字；不在视野里就先滑过去
  const target = cards.find((c) => c.id === hover)?.paths;
  const targetKey = target ? JSON.stringify(target) : "";
  useEffect(() => {
    const figure = source && block && targetKey ? figureOf(source) : null;
    if (!figure || !block) return;
    const paths = JSON.parse(targetKey) as FieldPath[];
    const spots = spotsOf(figure, block);
    const clear = paint("nui-blank", coverRanges(figure, spots, block, paths));
    const first = spots.find((s) => hasPath(paths, s.path));
    let stop: (() => void) | undefined;
    const t = setTimeout(() => {
      if (first) stop = glideTo(first.el, () => undefined, (box) => {
        // 独立窗口里浮窗盖在上方，要露在它下面
        const d = root.current?.closest(".deck")?.getBoundingClientRect(), b = box.getBoundingClientRect();
        return d && d.right > b.left && d.left < b.right && d.top <= b.top ? Math.max(0, d.bottom - b.top) : 0;
      });
    }, DWELL);
    return () => { clearTimeout(t); stop?.(); clear(); };
  }, [source, block, targetKey]);
  // Ctrl 选中的几处标在原图上
  useEffect(() => {
    const figure = source && block && picks.length ? figureOf(source) : null;
    return figure && block ? paint("nui-answer", rangesOf(spotsOf(figure, block), picks)) : undefined;
  }, [source, block, picks]);
  // 指着、点按原图
  const live = useRef({ cards, pick, focusCard });
  live.current = { cards, pick, focusCard };
  useEffect(() => {
    if (!source || !block) return;
    let last: string | null = null;
    let timer = 0;
    const over = (e: PointerEvent) => {
      const figure = onFigure(e.target, source);
      const hits = figure ? spotsAt(spotsOf(figure, block), e.target as Element, e.clientX, e.clientY) : [];
      const id = hits.map((s) => cardNear(live.current.cards, block, s.path)?.id).find(Boolean) ?? null;
      if (id === last) return;
      last = id;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        setLinked(id);
        if (id) live.current.focusCard(id);
      }, DWELL);
    };
    const click = (e: MouseEvent) => {
      const figure = onFigure(e.target, source);
      if (!figure || e.defaultPrevented || !getSelection()?.isCollapsed) return; // 拖选文字不算点按
      const [hit] = spotsAt(spotsOf(figure, block), e.target as Element, e.clientX, e.clientY);
      if (!hit) return;
      root.current?.closest<HTMLElement>(".deck")?.focus({ preventScroll: true });
      live.current.pick(hit.path, e.ctrlKey || e.metaKey);
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("click", click);
    document.documentElement.dataset.deckLink = "";
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("click", click);
      delete document.documentElement.dataset.deckLink;
    };
  }, [source, block]);

  const list = (
    <div className="deck-list">
      {(note || deck.error) && <p className="deck-note" role="status">{note || deck.error}</p>}
      {deck.loading && <p className="deck-tip" role="status">{T("正在准备卡片…")}</p>}
      {source && !cards.length && !deck.loading && <p className="deck-tip">{T("点解释栏图上的文字制成遮挡卡，按住 Ctrl 可选多处合成一张")}</p>}
      <ul>
        {cards.map((c) => (
          <Row key={c.id} card={c} done={!!accepted[c.id]} busy={busy === c.id} editing={editing === c.id} linked={linked === c.id}
            beacon={beacon.id === c.id && <Beacon key={beacon.n} onDone={() => setBeacon((b) => ({ id: "", n: b.n }))} />}
            onHover={(on) => setHover((h) => (on ? c.id : h === c.id ? null : h))}
            onEdit={() => setEditing(c.id)}
            onSave={(draft) => { setEditing(null); patch((d) => ({ ...d, cards: d.cards.map((x) => (x.id === c.id ? { ...x, draft } : x)) })); }}
            onAccept={() => void accept(c)} onUndo={() => void undo(c)} />
        ))}
      </ul>
    </div>
  );
  return (
    <div ref={root} className="deck-body">
      {(cards.length > 0 || note || deck.error || deck.loading || source) && list}
      {picks.length > 0 && (
        <div className="deck-ask">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { make(picks); setPicks([]); }}>{T("遮住所选 {n} 处，合成一张", { n: picks.length })}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPicks([])}>{T("取消")}</button>
        </div>
      )}
      {block && !picks.length && (
        <div className="deck-ask">
          <input value={question} placeholder={T("写一个问题，背面是完整内容")} aria-label={T("自拟问题")} onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !isImeComposing(e)) { e.preventDefault(); ask(); } }} />
          {question.trim()
            ? <button type="button" className="btn btn-primary btn-sm" onClick={ask}>{T("加入")}</button>
            : onAskAI && <button type="button" className="btn btn-secondary btn-sm" disabled={asking} onClick={() => void askAI()}>{asking ? T("AI 出题中…") : T("AI 出题")}</button>}
        </div>
      )}
    </div>
  );
}

/** 图上的文字原样显示，不当作 Markdown */
const plainMd = (s: string) => s.replace(/[\\`*_[\]<>#|~$]/g, "\\$&");
const canPick = (block: UIBlock): boolean => !["person", "entity", "dict", "speech", "html", "research", "image", "formula", "quiz", "parse"].includes(block.type);

function Row({ card, done, busy, editing, linked, beacon, onHover, onEdit, onSave, onAccept, onUndo }: {
  card: DeckCard; done: boolean; busy: boolean; editing: boolean; linked: boolean; beacon: React.ReactNode;
  onHover: (on: boolean) => void; onEdit: () => void; onSave: (d: CardDraft) => void; onAccept: () => void; onUndo: () => void;
}) {
  const T = useT();
  const { draft } = card;
  const masked = useMemo(() => (card.paths ? blockOf(draft.front) : null), [card.paths, draft.front]);
  // 遮挡卡与自拟问题的完整组件就在解释栏里，卡面只写所考的文字
  const face = useMemo<CardDraft>(() => {
    if (masked && card.paths) return { ...draft, front: plainMd(maskCue(masked, card.paths)), back: plainMd(maskText(masked, card.paths)) };
    return card.ask ? { ...draft, back: T("完整内容") } : draft;
  }, [draft, masked, card.paths, card.ask, T]);
  const own = { "data-deck-card": card.id, onPointerEnter: () => onHover(true), onPointerLeave: () => onHover(false), onFocus: () => onHover(true), onBlur: () => onHover(false) };
  const mark = linked ? " is-linked" : "";
  if (done) return (
    <li className={`deck-card is-done ai-draft card-fill ai-draft-accepted${mark}`} {...own}>
      {beacon}
      <span className="ai-draft-accepted-badge"><IconCheck size={14} /> {T("已接受")}</span>
      <span className="ai-draft-accepted-text">{masked && card.paths ? maskText(masked, card.paths) : acceptedText(draft)}</span>
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onUndo}>{T("撤销")}</button>
    </li>
  );
  if (editing) return <li className={`deck-card ai-draft card-outlined${mark}`} {...own}>{beacon}<RowEditor card={card} onSave={onSave} /></li>;
  const made = card.own ? <span>{T("自制")}</span> : card.ai ? <span title={T("由 AI 生成，请核对后再接受")}>AI</span> : null;
  return (
    <li className={`deck-card ai-draft card-outlined${mark}`} {...own}>
      {beacon}
      <DraftFace draft={face} meta={made} />
      <div className="ai-draft-foot">
        {!!draft.warnings?.length && <div className="ai-draft-warnings"><IconAlert size={14} /> {draft.warnings.join("；")}</div>}
        <div className="ai-actions">
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onAccept}>{T("接受")}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onEdit}>{T("编辑")}</button>
        </div>
      </div>
    </li>
  );
}

function RowEditor({ card, onSave }: { card: DeckCard; onSave: (d: CardDraft) => void }) {
  const T = useT();
  const d = card.draft;
  const typed = typedOf({ cardType: d.cardType, answerSpec: d.answerSpec, backMarkdown: d.back });
  const cloze = d.cardType === "cloze";
  const [front, setFront] = useState(cloze ? d.cloze || d.front : d.front);
  const [back, setBack] = useState(typed ? typed.answer : d.back);
  const save = () => {
    const backText = typed ? wrapAnswer(back.trim() ? back : typed.answer, typed.note) : back;
    if (cloze) onSave({ ...d, ...clozePatch(d, front), back: backText });
    else onSave({ ...d, ...(card.paths ? syncSides(d, { front, back: backText }) : { front, back: backText }) });
  };
  return (
    <div className="ai-draft-foot">
    <EditorToolbarGroup>
      <MdField value={front} label={T("题面")} onChange={setFront} />
      {typed ? <PlainAnswerField value={back} label={T("要求输入的内容")} onChange={setBack} /> : <MdField value={back} label={T("答案")} onChange={setBack} />}
    </EditorToolbarGroup>
    <div className="ai-actions"><button type="button" className="btn btn-primary btn-sm" onClick={save}>{T("完成")}</button></div>
    </div>
  );
}
