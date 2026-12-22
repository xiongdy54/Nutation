// v49.249 / D422：复习页「＋ 知识点 / ＋ 标签」统一内联入口（设计稿 docs/design/REVIEW-INLINE-ENTRY-D422.md）。
// 关闭态＝紧凑按钮；点击后原位向右展开为软底单行输入块（草稿块左置 + 极细竖线 + 右侧 搜索/保存）。
// 两段式操作：输入后 Enter / 点选建议 = 生成左侧草稿块；输入框为空且已有块时再按 Enter = 直接保存。
// 颜色 / 圆角 / 动效全部走既有 Token；关闭钮用 IconClose，悬停显形走 .reveal-on-hover（触屏常显）。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { isImeComposing } from "../lib/ime";
import { useT } from "../lib/i18n";
import { normalizeTag, tagKey, type TagVocabEntry } from "../lib/tags";
import { IconClose } from "./icons";

export interface InlineEntryDraft {
  label: string;
  /** 知识点已存在条目时的 id；标签与新建知识点为 null / 省略 */
  id?: string | null;
}

export interface InlineEntrySuggestion {
  /** 采纳后的草稿值（标签＝标签文本；知识点＝名称 / 新建名称） */
  pick: string;
  /** 展示文字（缺省＝pick；新建行用「新建「x」」） */
  label?: string;
  meta?: string;
  id?: string | null;
  /** 新建行：展示 plain label，采纳值仍取 pick */
  create?: boolean;
}

interface Props {
  kind: "kp" | "tag";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (q: string) => void;
  /** 知识点：由调用方查询后的候选（含「新建」行）；标签：由组件基于 tagVocab 自行过滤 */
  suggestions?: InlineEntrySuggestion[];
  tagVocab?: TagVocabEntry[];
  /** 已在该卡上的标签（用于去重与建议过滤） */
  takenLabels?: string[];
  /** 提交草稿（父组件负责异步写库并在成功后收起） */
  onSubmit: (drafts: InlineEntryDraft[]) => void | Promise<void>;
  triggerLabel: string;
  triggerTitle?: string;
  placeholder: string;
  actionLabel: string;
  actionAriaLabel?: string;
  inputAriaLabel: string;
  listboxLabel?: string;
  triggerTestId?: string;
  actionTestId?: string;
  /** 知识点：卡片只有单个 knowledge_point_id，草稿至多 1 个；缺省不限（标签） */
  maxDrafts?: number;
}

/** 标签维度下把输入前缀按 accent 高亮（与既有 .tag-suggest-hit 语言一致） */
function highlightMatch(label: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return label;
  const idx = label.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return label;
  return (
    <>
      {label.slice(0, idx)}
      <span className="tag-suggest-hit">{label.slice(idx, idx + q.length)}</span>
      {label.slice(idx + q.length)}
    </>
  );
}

export default function ReviewInlineEntry({
  kind,
  open,
  onOpenChange,
  query,
  onQueryChange,
  suggestions,
  tagVocab,
  takenLabels,
  onSubmit,
  triggerLabel,
  triggerTitle,
  placeholder,
  actionLabel,
  actionAriaLabel,
  inputAriaLabel,
  listboxLabel,
  triggerTestId,
  actionTestId,
  maxDrafts
}: Props) {
  const T = useT();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [closedW, setClosedW] = useState<number | null>(null);
  const [draft, setDraft] = useState<InlineEntryDraft[]>([]);
  const [active, setActive] = useState(-1);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const trimmedQuery = query.trim();

  // 关闭态按钮宽度：量出「文字 + padding」写入 --inline-closed-w，宽度才能从实际宽度平滑生长
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const cs = getComputedStyle(trigger);
    const span = document.createElement("span");
    span.textContent = triggerLabel;
    span.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;box-sizing:border-box;pointer-events:none;";
    span.style.fontFamily = cs.fontFamily;
    span.style.fontSize = cs.fontSize;
    span.style.fontWeight = cs.fontWeight;
    span.style.letterSpacing = cs.letterSpacing;
    span.style.paddingLeft = cs.paddingLeft;
    span.style.paddingRight = cs.paddingRight;
    span.style.borderLeftWidth = cs.borderLeftWidth;
    span.style.borderRightWidth = cs.borderRightWidth;
    span.style.borderStyle = "solid";
    span.style.borderColor = "transparent";
    document.body.appendChild(span);
    const w = Math.ceil(span.getBoundingClientRect().width);
    span.remove();
    setClosedW(w);
  }, [triggerLabel]);

  // 开关一次＝新会话：清空草稿 / 错误 / 候选激活态；展开后聚焦输入
  useEffect(() => {
    setDraft([]);
    setActive(-1);
    setInvalid(null);
    if (!open) return;
    const timer = window.setTimeout(() => {
      const el = inputRef.current;
      if (!el) return;
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  // 点击输入区外收起（与既有浮层同语义）
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", onDoc, true);
    return () => document.removeEventListener("pointerdown", onDoc, true);
  }, [open, onOpenChange]);

  const visibleSuggestions = useMemo<InlineEntrySuggestion[]>(() => {
    if (kind === "tag") {
      if (!trimmedQuery) return [];
      const qk = tagKey(trimmedQuery);
      const draftKeys = new Set(draft.map((d) => tagKey(d.label)));
      const takenKeys = new Set((takenLabels ?? []).map((t) => tagKey(t)));
      const list: InlineEntrySuggestion[] = [];
      for (const s of tagVocab ?? []) {
        const k = tagKey(s.display);
        if (!k || draftKeys.has(k) || takenKeys.has(k)) continue;
        if (!(k.includes(qk) || k.startsWith(qk + "::"))) continue;
        const meta = [
          s.cardCount > 0 ? T("卡 {n}", { n: s.cardCount }) : "",
          s.extractCount > 0 ? T("批注 {n}", { n: s.extractCount }) : ""
        ]
          .filter(Boolean)
          .join(" · ");
        list.push({ pick: s.display, meta: meta || undefined });
        if (list.length >= 8) break;
      }
      return list;
    }
    const list = suggestions ?? [];
    return list.filter((s) => !draft.some((d) => d.label.trim().toLowerCase() === s.pick.trim().toLowerCase()));
  }, [kind, trimmedQuery, tagVocab, takenLabels, draft, suggestions, T]);

  // 候选变化时收敛激活下标（避免越界）
  useEffect(() => {
    setActive((a) => (a >= visibleSuggestions.length ? -1 : a));
  }, [visibleSuggestions.length]);

  const panelVisible = open && trimmedQuery.length > 0 && !invalid && (visibleSuggestions.length > 0 || kind === "tag");

  /** 生成下一份草稿；不合法（标签非法 / 重复）时返回错误文案 */
  function resolveDraft(
    rawLabel: string,
    suggestion: InlineEntrySuggestion | undefined,
    base: InlineEntryDraft[]
  ): { ok: true; next: InlineEntryDraft[] } | { ok: false; error: string; clearQuery?: boolean } {
    if (kind === "tag") {
      const input = suggestion ? suggestion.pick : rawLabel;
      const r = normalizeTag(input);
      if (!r.ok) return { ok: false, error: T(r.reason) };
      const key = tagKey(r.tag);
      if (base.some((d) => tagKey(d.label) === key) || (takenLabels ?? []).some((t) => tagKey(t) === key)) {
        return { ok: false, error: T("已有相同标签"), clearQuery: true };
      }
      return { ok: true, next: [...base, { label: r.tag }] };
    }
    const fromPick = suggestion && !suggestion.create ? suggestion.pick : rawLabel;
    const label = String(fromPick ?? "").trim();
    if (!label) return { ok: false, error: T("操作失败") };
    let id = suggestion && !suggestion.create ? suggestion.id ?? null : null;
    let finalLabel = label;
    if (!suggestion) {
      const hit = visibleSuggestions.find((s) => !s.create && s.pick.trim().toLowerCase() === label.toLowerCase());
      if (hit) {
        id = hit.id ?? null;
        finalLabel = hit.pick;
      }
    }
    const item: InlineEntryDraft = { label: finalLabel, id };
    if (maxDrafts === 1) return { ok: true, next: [item] };
    if (base.some((d) => d.label === finalLabel)) return { ok: true, next: base };
    return { ok: true, next: [...base, item] };
  }

  function focusInput() {
    const el = inputRef.current;
    if (!el) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  function applyAdd(rawLabel: string, suggestion?: InlineEntrySuggestion) {
    const res = resolveDraft(rawLabel, suggestion, draft);
    if (!res.ok) {
      setInvalid(res.error);
      if (res.clearQuery) {
        onQueryChange("");
        setActive(-1);
      }
      return false;
    }
    setDraft(res.next);
    setInvalid(null);
    setActive(-1);
    onQueryChange("");
    focusInput();
    return true;
  }

  function removeDraft(index: number) {
    setDraft((d) => d.filter((_, i) => i !== index));
    setInvalid(null);
    focusInput();
  }

  async function submit() {
    if (busy) return;
    let nextDraft = draft;
    if (trimmedQuery) {
      const res = resolveDraft(trimmedQuery, undefined, draft);
      if (!res.ok) {
        setInvalid(res.error);
        if (res.clearQuery) {
          onQueryChange("");
          setActive(-1);
        }
        return;
      }
      nextDraft = res.next;
      setDraft(res.next);
      onQueryChange("");
      setActive(-1);
      setInvalid(null);
    }
    if (!nextDraft.length) return;
    setBusy(true);
    try {
      await onSubmit(nextDraft);
    } catch (e) {
      setInvalid(e instanceof Error && e.message ? e.message : T("操作失败"));
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(e)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onOpenChange(false);
      return;
    }
    const isCommitKey = e.key === "Enter" || (kind === "tag" && (e.key === "，" || e.key === "、" || e.key === ","));
    if (isCommitKey) {
      e.preventDefault();
      if (panelVisible && active >= 0 && visibleSuggestions[active]) {
        applyAdd(visibleSuggestions[active].pick, visibleSuggestions[active]);
        return;
      }
      if (trimmedQuery) {
        applyAdd(trimmedQuery);
        return;
      }
      if (e.key === "Enter" && draft.length > 0) void submit();
      return;
    }
    if (e.key === "ArrowDown" && panelVisible && visibleSuggestions.length > 0) {
      e.preventDefault();
      setActive((a) => (a + 1) % visibleSuggestions.length);
      return;
    }
    if (e.key === "ArrowUp" && panelVisible && visibleSuggestions.length > 0) {
      e.preventDefault();
      setActive((a) => (a <= 0 ? visibleSuggestions.length - 1 : a - 1));
      return;
    }
    if (e.key === "Backspace" && !query && draft.length > 0) {
      e.preventDefault();
      removeDraft(draft.length - 1);
    }
  }

  const style = closedW ? ({ "--inline-closed-w": `${closedW}px` } as CSSProperties) : undefined;

  return (
    <span
      ref={rootRef}
      className={`inline-entry${open ? " is-open" : ""}`}
      data-kind={kind}
      style={style}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`bar-btn ghost inline-entry-trigger ${kind === "tag" ? "review-tag-add" : "kp-attach-add"}`}
        data-testid={triggerTestId}
        aria-expanded={open}
        aria-hidden={open || undefined}
        tabIndex={open ? -1 : 0}
        title={triggerTitle}
        onClick={() => {
          if (!open) onOpenChange(true);
        }}
      >
        {triggerLabel}
      </button>
      <span className="inline-entry-shell">
        <span className="tag-input-box inline-entry-field">
          <span className="inline-entry-chips">
            {draft.map((d, i) => (
              <span key={`${d.label}-${i}`} className="tag-chip inline-chip reveal-scope" data-chip-label={d.label}>
                <span className="inline-chip-label">{d.label}</span>
                <button
                  type="button"
                  className="inline-chip-x reveal-on-hover"
                  data-remove-draft={d.label}
                  title={T("点击移除")}
                  aria-label={`${T("移除")} ${d.label}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    removeDraft(i);
                  }}
                >
                  <IconClose size={16} />
                </button>
              </span>
            ))}
          </span>
          <input
            ref={inputRef}
            className="inline-entry-input"
            type="text"
            value={query}
            disabled={!open || busy}
            aria-label={inputAriaLabel}
            aria-expanded={panelVisible}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              onQueryChange(e.target.value);
              setInvalid(null);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
          />
        </span>
        <span className="inline-entry-sep" aria-hidden="true" />
        <button
          type="button"
          className="inline-entry-action"
          data-testid={actionTestId}
          aria-label={actionAriaLabel}
          disabled={busy || (!trimmedQuery && draft.length === 0)}
          onClick={() => void submit()}
        >
          {actionLabel}
        </button>
      </span>
      {open && (
        <span
          className={`inline-entry-suggest${panelVisible ? " is-open" : ""}`}
          role="listbox"
          aria-label={listboxLabel ?? inputAriaLabel}
          aria-hidden={!panelVisible}
        >
          <span className="tag-suggest-body">
            {visibleSuggestions.map((s, i) => (
              <button
                key={`${s.pick}-${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                className={`tag-suggest-row${i === active ? " active" : ""}`}
                data-pick={s.pick}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyAdd(s.pick, s)}
              >
                <span className="tag-suggest-path">{s.create ? s.label ?? s.pick : highlightMatch(s.label ?? s.pick, query)}</span>
                {s.meta && <span className="tag-suggest-meta mono">{s.meta}</span>}
              </button>
            ))}
            {kind === "tag" && visibleSuggestions.length === 0 && trimmedQuery.length > 0 && (
              <span className="tag-suggest-empty" data-testid="tag-suggest-empty">
                {T("回车新建「{name}」", { name: trimmedQuery })}
              </span>
            )}
          </span>
        </span>
      )}
      {invalid && (
        <span className="tag-invalid inline-entry-error" role="alert">
          {invalid}
        </span>
      )}
    </span>
  );
}
