// 输入题（v49.254 / D427，设计 docs/design/TYPED-CARD-D427.md）：标准答案的存取、比对与差异（纯函数）。
// 标准答案只存一份：back_markdown 开头的那段代码；其后的内容是补充说明，不参与比对。
// cards.answer_spec_json 只记「怎么核对」，绝不复制答案。

export interface AnswerSpec {
  v: 1;
  /** 只有打字一种；快捷键作答已于 D428 退役，存量 "keys" 数据按问答卡显示 */
  kind: "text";
  ignoreCase?: boolean;
  /** 输入框嵌在题面的 […] 处；多个空时答案一行对应一个空（v49.274 / D447） */
  inline?: boolean;
}

export const BLANK = "[…]";
/** 编辑器可能把方括号转义成 \[…\] */
export const BLANK_RE = /\\?\[…\\?\]/;

export function normalizeAnswerSpec(v: unknown): AnswerSpec | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.kind !== "text") return null;
  return { v: 1, kind: o.kind, ...(o.ignoreCase === true ? { ignoreCase: true } : {}), ...(o.inline === true ? { inline: true } : {}) };
}

/** 题面拆成段落；含空位的段落给出各空之间的文字。空位少于 n 个时返回 null（按普通输入框作答） */
export type BlankBlock = { text: string } | { first: number; pieces: string[] };
export function splitBlanks(front: string, n: number): BlankBlock[] | null {
  const out: BlankBlock[] = [];
  let used = 0;
  for (const para of front.split("\n\n")) {
    const first = used;
    const pieces: string[] = [];
    let rest = para;
    let m: RegExpExecArray | null;
    while (used < n && (m = BLANK_RE.exec(rest))) {
      pieces.push(rest.slice(0, m.index));
      rest = rest.slice(m.index + m[0].length);
      used++;
    }
    const last = out[out.length - 1];
    if (pieces.length) out.push({ first, pieces: [...pieces, rest] });
    else if (last && "text" in last) last.text += `\n\n${para}`;
    else out.push({ text: para });
  }
  return used === n ? out : null;
}

const CLOZE_MARK = /\{\{c(\d+)::([\s\S]*?)\}\}/g;

/** 挖空处的原文 → 要求输入的文字：去掉注音与整段加粗标记，换行并为空格 */
function blankAnswer(raw: string): string {
  const s = raw.replace(/<rt>[\s\S]*?<\/rt>/g, "").replace(/<\/?(?:ruby|rb|rp)>/g, "").replace(/\s*\n\s*/g, " ").trim();
  return /^\*\*([^*]+)\*\*$/.exec(s)?.[1].trim() ?? s;
}

/** 题面里的 {{cN::…}} → 输入题：每个编号一张卡，同编号的多个空在同一张卡上依次输入。
    「::」不作提示分隔符（代码里常见，如 std::vector）。没有挖空时返回空数组。 */
export function typedClozeCards(text: string): { front: string; answers: string[] }[] {
  // 正文自带的「[…]」不是空位，换个写法以免占位
  const src = text.trim().replace(new RegExp(BLANK_RE, "g"), "[...]");
  const ords = [...new Set([...src.matchAll(CLOZE_MARK)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  return ords.flatMap((ord) => {
    const answers: string[] = [];
    const front = src.replace(CLOZE_MARK, (_s, n: string, body: string) => {
      const answer = blankAnswer(body);
      if (Number(n) !== ord || !answer) return body;
      answers.push(answer);
      return BLANK;
    });
    return answers.length ? [{ front, answers }] : [];
  });
}

const longestTicks = (s: string) => Math.max(0, ...(s.match(/`+/g) ?? []).map((x) => x.length));

/** 去掉首尾空行与整体尾部空白；多行时保留第一行缩进 */
function cleanAnswer(raw: string): string {
  const s = raw.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  return s.includes("\n") ? s : s.trim();
}

/** 答案原文 → 背面 Markdown（单行＝行内代码，多行＝围栏） */
export function wrapAnswer(raw: string, note = ""): string {
  const s = cleanAnswer(raw);
  const n = longestTicks(s);
  let code: string;
  if (s.includes("\n")) {
    const fence = "`".repeat(Math.max(3, n + 1));
    code = `${fence}\n${s}\n${fence}`;
  } else {
    const tick = "`".repeat(n + 1);
    const pad = s.startsWith("`") || s.endsWith("`") ? " " : "";
    code = `${tick}${pad}${s}${pad}${tick}`;
  }
  return [code, note.trim()].filter(Boolean).join("\n\n");
}

/** 背面 Markdown → { 答案原文, 补充说明 }；开头不是代码则 null（该卡按问答卡复习） */
export function extractAnswer(md: string | null | undefined): { answer: string; note: string } | null {
  const s = String(md ?? "").replace(/\r\n?/g, "\n").trimStart();
  const fenced = /^(`{3,})[^\n`]*\n([\s\S]*?)\n\1`*[ \t]*(?:\n|$)/.exec(s);
  if (fenced) return fenced[2].trim() ? { answer: fenced[2], note: s.slice(fenced[0].length).trim() } : null;
  const inline = /^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/.exec(s);
  if (!inline) return null;
  let a = inline[2];
  if (a.startsWith(" ") && a.endsWith(" ") && a.trim()) a = a.slice(1, -1);
  return a.trim() ? { answer: a, note: s.slice(inline[0].length).trim() } : null;
}

/** 比对口径：换行 / Unicode / Tab / 弯引号统一，忽略行尾与整体首尾空白；其余逐字 */
export function normalizeText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .normalize("NFC")
    .replace(/\u00a0/g, " ")
    .replace(/\t/g, "    ")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[ ]+$/gm, "")
    .trim();
}

export interface DiffSeg { text: string; ok: boolean }
export type TypedHint = "case" | "width" | "chars" | null;
export interface TypedResult {
  /** 用户的作答（空＝没有作答） */
  input: string;
  ok: boolean;
  blank: boolean;
  hint: TypedHint;
  /** hint=chars 时的不同字符数 */
  count: number;
  inputDiff: DiffSeg[];
  answerDiff: DiffSeg[];
  /** 一题多空：逐空结果 */
  parts?: TypedResult[];
}

function diff(a: string, b: string, fold: (s: string) => string): { a: DiffSeg[]; b: DiffSeg[] } {
  const byLine = a.length > 2000 || b.length > 2000;
  const split = (s: string) => (byLine ? s.split(/(?<=\n)/) : Array.from(s));
  const x = split(a);
  const y = split(b);
  // 超长且行数也极多：不逐段比较，整段标出
  if (x.length * y.length > 5_000_000) return { a: [{ text: a, ok: false }], b: [{ text: b, ok: false }] };
  const w = y.length + 1;
  const t = new Uint16Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      t[i * w + j] = fold(x[i]) === fold(y[j]) ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  const oa: DiffSeg[] = [];
  const ob: DiffSeg[] = [];
  const push = (o: DiffSeg[], text: string, ok: boolean) => {
    const last = o[o.length - 1];
    if (last && last.ok === ok) last.text += text;
    else o.push({ text, ok });
  };
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && fold(x[i]) === fold(y[j])) {
      push(oa, x[i++], true);
      push(ob, y[j++], true);
    } else if (j >= y.length || (i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) push(oa, x[i++], false);
    else push(ob, y[j++], false);
  }
  return { a: oa, b: ob };
}

export function checkTyped(input: string, answer: string, spec: AnswerSpec): TypedResult {
  const answers = blankAnswers({ spec, answer });
  const inputs = input.split("\n");
  if (answers.length > 1 && inputs.length <= answers.length) {
    const parts = answers.map((a, i) => checkTyped(inputs[i] ?? "", a, spec));
    return { input, ok: parts.every((p) => p.ok), blank: parts.every((p) => p.blank), hint: null, count: 0, inputDiff: [], answerDiff: [], parts };
  }
  const a = normalizeText(input);
  const b = normalizeText(answer);
  const fold = spec.ignoreCase ? (s: string) => s.toLowerCase() : (s: string) => s;
  const ok = fold(a) === fold(b);
  if (ok || !a) return { input, ok, blank: !a, hint: null, count: 0, inputDiff: [{ text: a, ok }], answerDiff: [{ text: b, ok: true }] };
  const d = diff(a, b, fold);
  const bad = (s: DiffSeg[]) => s.reduce((n, x) => n + (x.ok ? 0 : Array.from(x.text).length), 0);
  const hint: TypedHint = a.toLowerCase() === b.toLowerCase() ? "case" : a.normalize("NFKC") === b.normalize("NFKC") ? "width" : "chars";
  return { input, ok: false, blank: false, hint, count: Math.max(bad(d.a), bad(d.b)), inputDiff: d.a, answerDiff: d.b };
}

/** 各空的答案；非一题多空时只有一项 */
export function blankAnswers({ spec, answer }: { spec: AnswerSpec; answer: string }): string[] {
  return spec.inline ? answer.split("\n") : [answer];
}

/** AI / 手动转换出的答案是否适合逐字输入 */
export function typedAnswerProblem(answer: string): string | null {
  const s = cleanAnswer(answer);
  if (!s) return "答案为空";
  if (s.length > 200 || s.split("\n").length > 5) return "答案过长，不适合逐字输入";
  return null;
}

export interface TypedCard { spec: AnswerSpec; answer: string; note: string }
/** 卡片能否按输入题复习；数据不完整时返回 null，按问答卡显示 */
export function typedOf(card: { cardType: string; answerSpec?: unknown; backMarkdown: string } | null | undefined): TypedCard | null {
  if (!card || card.cardType !== "typed") return null;
  const spec = normalizeAnswerSpec(card.answerSpec);
  const got = spec && extractAnswer(card.backMarkdown);
  if (!spec || !got) return null;
  return { spec, ...got };
}
