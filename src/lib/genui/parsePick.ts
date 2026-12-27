// v49.282 / D455：语句拆解——点选原句补充讲解（设计 docs/design/SENTENCE-PARSE-PICK-D455.md）。
// 用户只指出哪里不懂；类型与完整边界由 AI 提出，这里负责点选单位、请求组装与落地校验。
import { plainLangName } from "./parseDetail";
import { PARSE_FIELD_RULES } from "./prompt";
import { itemRanges, locatePart, overlapOf, parseItemOf, type ParseBlock, type ParseItem, type TextRange } from "./spec";

/** explain 讲解所选；grammar 所选处的语法；patterns 整句里还没列出的句型 */
export type PickIntent = "explain" | "grammar" | "patterns";
export interface PickRequest {
  /** items 含此前补充的条目 */
  block: ParseBlock;
  /** 所选部分在原句中的位置；patterns 时为空 */
  ranges: TextRange[];
  intent: PickIntent;
}
export interface PickResult {
  items: ParseItem[];
  /** 没有值得讲的内容时的一句说明 */
  reason?: string;
}

// ---------- 点选单位 ----------
const HAN = /\p{Script=Han}/u;
const HIRAGANA = /^\p{Script=Hiragana}+$/u;
const JA_PARTICLE = /^[をはがにでともへのや]$/;
/** 系统分词会单独切出的活用成分；其余多字平假名（そうだ、から）是独立的词 */
const JA_TAIL = /^(?:な(?:い|く|か|かっ|けれ|ら)|なかった|ま(?:す|し|せ)|ません|た(?:い|く|かっ)|ら?れ(?:る|た|て)?|さ?せ(?:る|た|て)?|いる|いた|し(?:た|て)|って|った)$/;

/** 紧跟汉字、不可能独立成词的多字碎片（食|べた、読|んで、考え|られる） */
const JA_STEM = /^(?:[んっ].+|[べめけせてねえれげ](?:た|て|る|ない)|ら?れ(?:る|た|て)|[かがたなばまらわ]れ(?:る|た|て)|させ(?:る|た|て)?|ま(?:す|し|せ)|ません|た(?:い|く|かっ))$/;

function words(sentence: string, lang: string): TextRange[] {
  const hits = (re: RegExp) => Array.from(sentence.matchAll(re), (m) => ({ start: m.index, end: m.index + m[0].length }));
  try {
    const Segmenter = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string; index: number; isWordLike?: boolean }> } }).Segmenter;
    if (Segmenter)
      return Array.from(new Segmenter(lang, { granularity: "word" }).segment(sentence))
        .filter((x) => x.isWordLike)
        .map((x) => ({ start: x.index, end: x.index + x.segment.length }));
  } catch {
    /* 不支持的语言：按字母串切 */
  }
  return hits(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu);
}

/** 可点选的单位。日语的活用词会被系统切碎（食 / べ / ま / した），并回一个单位；只决定起始选区，不作为语法结论 */
export function pickUnits(sentence: string, lang: string): TextRange[] {
  const raw = words(sentence, lang);
  if (!/^ja\b/i.test(lang)) return raw;
  const out: TextRange[] = [];
  for (let i = 0; i < raw.length; i++) {
    const unit = { ...raw[i] };
    const text = (r: TextRange) => sentence.slice(r.start, r.end);
    if (HAN.test(text(unit))) {
      for (let first = true; i + 1 < raw.length; first = false) {
        const next = raw[i + 1];
        const t = text(next);
        const single = t.length === 1 && HIRAGANA.test(t) && !JA_PARTICLE.test(t);
        if (next.start !== unit.end || !(single || (first ? JA_STEM : JA_TAIL).test(t))) break;
        unit.end = next.end;
        i++;
      }
    }
    out.push(unit);
  }
  return out;
}

/** 排序，并把中间只有空白或标点的相邻部分接成一段 */
export function mergeRanges(sentence: string, ranges: readonly TextRange[]): TextRange[] {
  const out: TextRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && !/[\p{L}\p{N}]/u.test(sentence.slice(last.end, r.start))) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/** 所选文字：不相邻的部分以 … 连接 */
export const pickText = (sentence: string, ranges: readonly TextRange[]) => ranges.map((r) => sentence.slice(r.start, r.end)).join(" … ");

const sameRanges = (a: readonly TextRange[], b: readonly TextRange[]) => a.length === b.length && a.every((x, i) => x.start === b[i].start && x.end === b[i].end);

/** 范围与所选完全相同的已列条目 */
export function listedAt(block: ParseBlock, ranges: readonly TextRange[]): ParseItem | undefined {
  return ranges.length ? block.items.find((i) => sameRanges(mergeRanges(block.sentence, itemRanges(block.sentence, i)), ranges)) : undefined;
}

/** 已列出的同一条目：类型与写法相同，且在原句中是同一处（that 的两种用法不算重复） */
export function findSame(sentence: string, items: readonly ParseItem[], item: ParseItem): ParseItem | undefined {
  const form = (i: ParseItem) => (i.form ?? i.text).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  const at = itemRanges(sentence, item);
  return items.find((i) => i.kind === item.kind && form(i) === form(item) && overlapOf(itemRanges(sentence, i), at) > 0);
}

/** 条目在本句中的稳定标识（列表增减时不变） */
export const itemKey = (sentence: string, i: ParseItem) => `${i.kind}|${i.form ?? i.text}|${itemRanges(sentence, i)[0]?.start ?? -1}`;

// ---------- 请求 ----------
const PATTERN_TEXT = "- 句型的 text 只写结构中固定不变的词，可替换的内容用 … 代替（如 so … that，不写成 so tired that），不要抄整个分句。";
const TASK: Record<PickIntent, string[]> = {
  explain: [
    "用户在句子里选了自己不懂的部分（用 ⟦ ⟧ 标出）。判断它是什么，讲解它在本句中的意思，items 只写 1 项。",
    "- kind：word 词语、phrase 搭配（固定搭配、惯用语、短语动词）、pattern 句型（语法结构）。",
    "- 选区切断了词时，补全为完整的词；所选部分属于更大的固定搭配、短语动词或可分动词时，写完整的形式。可分动词必须把句末的前缀一起写上（选中 ruft 时，text 为 ruft … an，form 为 anrufen）。其他情况不要扩大范围。",
    "- 选了几个词、但它们之间没有固定关系时，items 留空，在 reason 里说明。"
  ],
  grammar: [
    "用户想知道所选部分（用 ⟦ ⟧ 标出）用了什么语法。找出它所在的语法结构，items 只写 1 项，kind 固定为 pattern。",
    "- 用户可能只选中了结构的一部分：text 写完整结构在原句中的文字，必须包含所选部分中的词。",
    PATTERN_TEXT,
    "- 时态、语态、从句、词形变化、助词用法等都可以讲。确实没有需要单独讲的语法时，items 留空，在 reason 里说明。"
  ],
  patterns: [
    "检查整个句子，找出「已列出」里还没有的、值得学习的句型（语法结构），items 写 1–3 项，kind 固定为 pattern。",
    PATTERN_TEXT,
    "- 不要重复已列出的内容，也不要为了凑数列出过于简单的结构。没有可补充的，items 留空，在 reason 里说明。"
  ]
};

export function pickMessages(req: PickRequest, outLang: string): { role: "system" | "user"; content: string }[] {
  const { block, ranges, intent } = req;
  const s = block.sentence;
  let marked = "";
  let at = 0;
  for (const r of ranges) {
    marked += `${s.slice(at, r.start)}⟦${s.slice(r.start, r.end)}⟧`;
    at = r.end;
  }
  marked += s.slice(at);
  const system = [
    "你是严谨的外语教师。用户正在学习一个外语句子。",
    ...TASK[intent],
    "只输出一个 JSON 对象，不要代码块、不要其他文字：",
    '{"items":[{"kind":"word","text":"原句中的文字","form":"词典形或句型写法","reading":"读音","pos":"词性","meaning":"本句中的意思","rule":"前后接什么形式","steps":["变形步骤"],"warn":"易错点"}],"reason":""}',
    ...PARSE_FIELD_RULES,
    "- text 不要带 ⟦ ⟧。reason ≤40 字，只在 items 为空时写。",
    `- 说明文字一律用${plainLangName(outLang)}书写。`
  ].join("\n");
  const user = [
    `【原句】${s}`,
    block.gloss ? `【译文】${block.gloss}` : "",
    ranges.length ? `【标出所选部分】${marked}\n【用户所选】${pickText(s, ranges)}` : "",
    block.items.length ? `【已列出】${block.items.map((i) => i.form ?? i.text).join("；")}` : ""
  ].filter(Boolean).join("\n");
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

/** 解析并校验返回；不合格 → null（可重做）。items 为空且写明原因是有效回答 */
export function parsePickAnswer(answer: string, req: PickRequest): PickResult | null {
  const { block, ranges, intent } = req;
  const raw = String(answer ?? "");
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!o || !Array.isArray(o.items)) return null;
  const near = ranges.length ? ranges : undefined;
  const items: ParseItem[] = [];
  for (const x of o.items) {
    const item = x && typeof x === "object" ? parseItemOf(block.sentence, x as Record<string, unknown>, near) : null;
    if (!item || (intent !== "explain" && item.kind !== "pattern")) continue;
    const at = locatePart(block.sentence, item.text, near);
    if (!at || (near && !overlapOf(at, near))) continue;
    const placed = { ...item, text: item.text.replace(/^[\s….]+|[\s…]+$/g, "") || item.text, at };
    if (!findSame(block.sentence, items, placed)) items.push(placed);
  }
  if (items.length) return { items: items.slice(0, intent === "patterns" ? 3 : 1) };
  const reason = typeof o.reason === "string" ? o.reason.trim().slice(0, 160) : "";
  return !o.items.length && reason ? { items: [], reason } : null;
}

const NON_LATIN_LETTER = /[^\p{Script=Latin}\P{L}]/u;
export type PickChat = (messages: ReturnType<typeof pickMessages>, escalate: boolean, onCancel: (cancel: () => void) => void) => Promise<string>;

/** 请求一次，不合格时用低强度思考重做一次；非拉丁文字与整句拆解一致，首次即用低强度。停止后不再重做 */
export async function runPick(req: PickRequest, outLang: string, chat: PickChat, onStop?: (stop: () => void) => void): Promise<PickResult | null> {
  let stopped = false;
  let cancel: (() => void) | undefined;
  onStop?.(() => {
    stopped = true;
    cancel?.();
  });
  const messages = pickMessages(req, outLang);
  for (let i = 0; i < 2 && !stopped; i++) {
    const answer = await chat(messages, i > 0 || NON_LATIN_LETTER.test(req.block.sentence), (c) => { cancel = c; });
    if (stopped) break;
    const got = parsePickAnswer(answer, req);
    if (got) return got;
  }
  return null;
}
