// 断句共用判定：句点是缩写还是句号。规则只写在 electron/sentence-abbreviations.json，两端实现须保持一致。
import data from "../../electron/sentence-abbreviations.json";

const RULES = data.rules.map((r: { before: string; after: string; flags?: string }) => ({
  before: new RegExp(r.before, r.flags || "u"),
  after: new RegExp("^(?:" + r.after + ")", "u"),
}));

/** text[dot] 是「.」时：它是否属于缩写 / 人名首字母 / 小数点，而不是句号。隔着空行一律算断开 */
export function isAbbreviationDot(text: string, dot: number): boolean {
  if (text[dot] !== ".") return false;
  const rest = text.slice(dot + 1, dot + 80);
  const gap = (/^\s*/.exec(rest) || [""])[0];
  const next = rest.slice(gap.length);
  if (!next || (gap.match(/\n/g) || []).length > 1) return false;
  const head = text.slice(Math.max(0, dot - 24), dot);
  if (!gap && (/^[a-z]/.test(next) || (/\d$/.test(head) && /^\d/.test(next)) || /(?:^|[^\p{L}\p{N}])\p{L}$/u.test(head) && /^\p{L}\./u.test(next))) return true;
  return RULES.some((r) => r.before.test(head) && r.after.test(next));
}

/** 把被缩写句点误切开的相邻片段并回；片段须首尾相接、拼起来等于原文 */
export function mergeAbbreviationSplits(parts: string[]): string[] {
  const text = parts.join("");
  const out: string[] = [];
  let end = 0;
  let join = false;
  for (const part of parts) {
    if (join) out[out.length - 1] += part;
    else out.push(part);
    end += part.length;
    join = isAbbreviationDot(text, end - (part.length - part.trimEnd().length) - 1);
  }
  return out;
}
