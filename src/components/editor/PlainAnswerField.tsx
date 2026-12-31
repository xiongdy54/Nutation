// 输入题标准答案的纯文本编辑（v49.254 / D427）：答案要逐字比对，不能经 Markdown 编辑器序列化（会转义 * _ 等）。
import { useLayoutEffect, useRef, useState } from "react";
import { isImeComposing } from "../../lib/ime";

export interface PlainAnswerFieldProps {
  value: string;
  onChange: (v: string) => void;
  label: string;
  placeholder?: string;
  minRows?: number;
  autoFocus?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur?: () => void;
}

/** 随内容增高的等宽文本框；关闭拼写检查 / 自动更正，避免提示答案对错 */
export function PlainAnswerField({ value, onChange, label, placeholder, minRows = 1, autoFocus, onKeyDown, onBlur }: PlainAnswerFieldProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      className="typed-plain mono"
      rows={minRows}
      value={value}
      aria-label={label}
      placeholder={placeholder}
      autoFocus={autoFocus}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      autoComplete="off"
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    />
  );
}

/** EditableField 的接法：失焦 / Ctrl+Enter / Esc 提交（docs/EDIT-CONTRACT.md） */
export function PlainAnswerEditor({ value, label, onDone }: { value: string; label: string; onDone: (next: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  const done = useRef(false);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    onDone(draft);
  };
  return (
    <PlainAnswerField
      value={draft}
      onChange={setDraft}
      label={label}
      onBlur={commit}
      onKeyDown={(e) => {
        if (isImeComposing(e)) return;
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          e.stopPropagation();
          commit();
        } else if (e.key === "Tab" && !e.shiftKey && draft.includes("\n")) {
          e.preventDefault(); // 多行答案：与作答框一致，缩进而不是移走焦点
          document.execCommand("insertText", false, "    ");
        }
      }}
    />
  );
}
