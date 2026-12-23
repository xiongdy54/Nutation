// 输入题的作答面与核对面（v49.254 / D427）。状态由 ReviewView 按「每次呈现」持有，这里只负责呈现与按键。
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { BLANK_RE, wrapAnswer, type TypedCard, type TypedResult } from "../lib/typedAnswer";
import { isImeComposing } from "../lib/ime";
import { isInModal } from "../lib/keyTarget";
import { useT } from "../lib/i18n";
import EditableField from "./editor/EditableField";
import MarkdownEditor from "./editor/MarkdownEditor";
import { PlainAnswerEditor, PlainAnswerField } from "./editor/PlainAnswerField";
import ReadMarkdown from "./editor/ReadMarkdown";

export interface TypedSession {
  /** 每次呈现一个新值：同一张卡连续出现也会清空重来 */
  nonce: number;
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  /** 已核对的结果；未提交过（撤销评分、返回现场）为 null */
  result: TypedResult | null;
}

export function TypedPrompt({ front, typed, session, extra }: { front: string; typed: TypedCard; session: TypedSession; extra?: ReactNode }) {
  const T = useT();
  const root = useRef<HTMLDivElement | null>(null);
  const { spec, answer } = typed;
  const multi = answer.includes("\n");
  const focusInput = () => {
    if (isInModal(document.activeElement)) return;
    root.current?.querySelector<HTMLElement>("input.typed-input, textarea.typed-plain")?.focus({ preventScroll: true });
  };
  useEffect(() => {
    focusInput(); // 不等动画帧：窗口被遮挡时动画帧不运行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const input = (inline: boolean) => (
    <input
      type="text"
      className={`typed-input mono${inline ? " is-inline" : ""}`}
      data-testid="typed-input"
      value={session.value}
      aria-label={T("输入答案")}
      placeholder={inline ? undefined : T("输入答案，按回车核对")}
      style={inline ? { width: `${Math.max(10, Array.from(session.value).length * 1.2 + 2)}ch` } : undefined}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      autoComplete="off"
      onChange={(e) => session.onChange(e.target.value)}
      onKeyDown={(e) => {
        if (isImeComposing(e)) return;
        if (e.key === "Escape") e.currentTarget.blur();
        if (e.key !== "Enter") return;
        e.preventDefault();
        // 上一张用回车评分时按住不放，不能把这一张也交掉
        if (!e.repeat) session.onSubmit(session.value);
      }}
    />
  );

  // 原句挖空：把含 […] 的那一段拆开，输入框嵌在空位上
  const blank = spec.inline && !multi ? BLANK_RE.exec(front) : null;
  let body: ReactNode = <ReadMarkdown text={front} />;
  if (blank) {
    const start = front.lastIndexOf("\n\n", blank.index);
    const from = start < 0 ? 0 : start + 2;
    const stop = front.indexOf("\n\n", blank.index);
    const to = stop < 0 ? front.length : stop;
    const left = front.slice(from, blank.index);
    const right = front.slice(blank.index + blank[0].length, to);
    body = (
      <>
        {from > 0 && <ReadMarkdown text={front.slice(0, from)} />}
        <div className="typed-sentence">
          <ReadMarkdown text={left} />{/\s$/.test(left) && " "}
          {input(true)}
          {/^\s/.test(right) && " "}<ReadMarkdown text={right} />
        </div>
        {to < front.length && <ReadMarkdown text={front.slice(to)} />}
      </>
    );
  }
  return (
    <div
      ref={root}
      className="typed-prompt"
      onClick={(e) => {
        // 听完发音继续打字，不用再点一次输入框
        if ((e.target as HTMLElement).closest(".audio-chip, .vocab-speak-btn")) focusInput();
      }}
    >
      {body}
      {extra}
      {multi ? (
        <>
          <PlainAnswerField
            value={session.value}
            onChange={session.onChange}
            label={T("输入答案")}
            minRows={4}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              const el = e.currentTarget;
              const insert = (text: string) => {
                e.preventDefault();
                document.execCommand("insertText", false, text); // 保留原生撤销栈
              };
              if (e.key === "Escape") el.blur();
              else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                if (!e.repeat) session.onSubmit(session.value);
              } else if (e.key === "Enter" && !e.shiftKey) {
                const line = el.value.slice(el.value.lastIndexOf("\n", el.selectionStart - 1) + 1, el.selectionStart);
                insert("\n" + (/^[ \t]*/.exec(line)?.[0] ?? ""));
              } else if (e.key === "Tab" && !e.shiftKey) insert("    ");
            }}
          />
          <p className="form-hint">{T("Ctrl+回车 核对")}</p>
        </>
      ) : blank ? null : input(false)}
    </div>
  );
}

export function TypedAnswerFace({ typed, result, onEditBack }: { typed: TypedCard; result: TypedResult | null; onEditBack?: (backMarkdown: string) => void }) {
  const T = useT();
  const verdict = useMemo(() => {
    if (!result) return "";
    if (result.ok) return T("一致");
    if (result.blank) return T("未作答");
    if (result.hint === "case") return T("只有大小写不同");
    if (result.hint === "width") return T("只有全角 / 半角不同");
    if (result.hint === "chars") return T("不一致 · 差 {n} 个字符", { n: result.count });
    return T("不一致");
  }, [result, T]);
  const shown = (
    <span className="typed-text mono">
      {result && !result.ok && !result.blank ? result.answerDiff.map((s, i) => (s.ok ? s.text : <ins key={i}>{s.text}</ins>)) : typed.answer}
    </span>
  );
  return (
    <div className="typed-face" data-testid="typed-face">
      {result && (
        <p className={`typed-verdict${result.ok ? " is-ok" : " is-bad"}`} role="status" data-testid="typed-verdict">{verdict}</p>
      )}
      {result && !result.ok && !result.blank && (
        <div className="typed-row">
          <span className="typed-label">{T("你的输入")}</span>
          <span className="typed-text mono">{result.inputDiff.map((s, i) => (s.ok ? s.text : <del key={i}>{s.text}</del>))}</span>
        </div>
      )}
      <div className="typed-row">
        <span className="typed-label">{T("正确答案")}</span>
        {onEditBack ? (
          <EditableField
            value={typed.answer}
            required
            display={shown}
            onCommit={(next) => onEditBack(wrapAnswer(next, typed.note))}
            renderEditor={(p) => <PlainAnswerEditor value={p.value} onDone={p.onDone} label={T("答案")} />}
          />
        ) : shown}
      </div>
      {typed.note && (
        <div className="typed-note">
          {onEditBack ? (
            <EditableField
              value={typed.note}
              onCommit={(note) => onEditBack(wrapAnswer(typed.answer, note))}
              renderEditor={(p) => <MarkdownEditor value={p.value} variant="compact" toolbar commitOnUnmount onCommit={p.onDone} />}
            />
          ) : <ReadMarkdown text={typed.note} />}
        </div>
      )}
    </div>
  );
}
