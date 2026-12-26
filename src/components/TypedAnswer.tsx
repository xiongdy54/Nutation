// 输入题的作答面与核对面（v49.254 / D427）。状态由 ReviewView 按「每次呈现」持有，这里只负责呈现与按键。
import { Fragment, useEffect, useMemo, useRef, type ReactNode } from "react";
import { blankAnswers, splitBlanks, wrapAnswer, type TypedCard, type TypedResult } from "../lib/typedAnswer";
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
  const count = blankAnswers(typed).length;
  const blocks = useMemo(() => (spec.inline ? splitBlanks(front, count) : null), [spec.inline, front, count]);
  const multi = !blocks && answer.includes("\n");
  // 一题多空：session.value 一行对应一个空
  const values = blocks && count > 1 ? Array.from({ length: count }, (_, i) => session.value.split("\n")[i] ?? "") : [session.value];
  const at = useRef(0); // 最近所在的空：听完发音回到原处
  const focusInput = () => {
    if (isInModal(document.activeElement)) return;
    root.current?.querySelectorAll<HTMLElement>("input.typed-input, textarea.typed-plain")[at.current]?.focus({ preventScroll: true });
  };
  useEffect(() => {
    focusInput(); // 不等动画帧：窗口被遮挡时动画帧不运行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const input = (inline: boolean, index = 0) => (
    <input
      type="text"
      className={`typed-input mono${inline ? " is-inline" : ""}`}
      data-testid="typed-input"
      value={values[index]}
      aria-label={values.length > 1 ? T("第 {i} / {n} 个空", { i: index + 1, n: values.length }) : T("输入答案")}
      placeholder={inline ? undefined : T("输入答案，按回车核对")}
      style={inline ? { width: `${Math.max(10, Array.from(values[index]).length * 1.2 + 2)}ch` } : undefined}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      autoComplete="off"
      onFocus={() => { at.current = index; }}
      onChange={(e) => session.onChange(values.map((v, i) => (i === index ? e.target.value : v)).join("\n"))}
      onKeyDown={(e) => {
        if (isImeComposing(e)) return;
        if (e.key === "Escape") e.currentTarget.blur();
        if (e.key !== "Enter") return;
        e.preventDefault();
        // 上一张用回车评分时按住不放，不能把这一张也交掉
        if (e.repeat) return;
        // 一题多空：回车到下一个空，最后一个空再核对
        const next = root.current?.querySelectorAll<HTMLElement>("input.typed-input")[index + 1];
        if (next) next.focus();
        else session.onSubmit(session.value);
      }}
    />
  );

  // 句中挖空：把含 […] 的段落拆开，输入框嵌在空位上
  let body: ReactNode = <ReadMarkdown text={front} />;
  if (blocks) {
    body = blocks.map((b, k) => ("text" in b ? <ReadMarkdown key={k} text={b.text} /> : (
      <div key={k} className="typed-sentence">
        {b.pieces.map((text, i) => (
          <Fragment key={i}>
            {i > 0 && /^\s/.test(text) && " "}
            {text.trim() && <ReadMarkdown text={text} />}
            {i < b.pieces.length - 1 && <>{text.trim() && /\s$/.test(text) && " "}{input(true, b.first + i)}</>}
          </Fragment>
        ))}
      </div>
    )));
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
      ) : blocks ? null : input(false)}
    </div>
  );
}

export function TypedAnswerFace({ typed, result, onEditBack }: { typed: TypedCard; result: TypedResult | null; onEditBack?: (backMarkdown: string) => void }) {
  const T = useT();
  const verdict = useMemo(() => {
    if (!result) return "";
    if (result.ok) return T("一致");
    if (result.blank) return T("未作答");
    if (result.parts) return T("{n} 个空不一致", { n: result.parts.filter((p) => !p.ok).length });
    if (result.hint === "case") return T("只有大小写不同");
    if (result.hint === "width") return T("只有全角 / 半角不同");
    if (result.hint === "chars") return T("不一致 · 差 {n} 个字符", { n: result.count });
    return T("不一致");
  }, [result, T]);
  const answers = blankAnswers(typed);
  // 一题多空逐行列出并编号；其余只有一行
  const lines = (items: ReactNode[]) => (
    <span className="typed-text mono">
      {items.length === 1 ? items[0] : items.map((x, i) => <span key={i} className="typed-blank-line"><span className="typed-label">{i + 1}</span><span>{x}</span></span>)}
    </span>
  );
  const parts = result ? result.parts ?? [result] : null;
  const shown = lines(parts && (result?.parts || answers.length === 1)
    ? parts.map((p, k) => (!p.ok && !p.blank ? p.answerDiff.map((s, i) => (s.ok ? s.text : <ins key={i}>{s.text}</ins>)) : result?.parts ? answers[k] : typed.answer))
    : answers);
  return (
    <div className="typed-face" data-testid="typed-face">
      {result && (
        <p className={`typed-verdict${result.ok ? " is-ok" : " is-bad"}`} role="status" data-testid="typed-verdict">{verdict}</p>
      )}
      {result && !result.ok && !result.blank && (
        <div className="typed-row">
          <span className="typed-label">{T("你的输入")}</span>
          {lines((parts ?? []).map((p) => (p.blank ? T("未作答") : p.inputDiff.map((s, i) => (s.ok ? s.text : <del key={i}>{s.text}</del>)))))}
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
