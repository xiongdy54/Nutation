// v49.250 / D423：语句拆解的触发判据与「细讲」请求（设计 docs/design/SENTENCE-PARSE-D423.md）。
// 纯函数模块：只组装提示词与解析返回，不发请求（请求由 useSelectionActions 经 aiGateway 发出）。
// 细讲与基础卡严格分开：长说明只在 note 里展示；能进辨析卡的只有 from / text / here / there 四个短字段。
import { detectLang, isForeignSpeakable } from "../tts/accents";
import { isVocabSelection } from "../dict";
import { usefulReading } from "./readings";
import type { ParseBlock, ParseItem } from "./spec";

const RE_PARSE_Q = /(拆解|拆开|语法|句型|句式|结构|成分|文法|構文|文型|\bgrammar\b|\bparse\b|\bsyntax\b|sentence structure)/i;

function wordCount(text: string, lang: string): number | null {
  try {
    const Segmenter = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment: (s: string) => Iterable<{ isWordLike?: boolean }> } }).Segmenter;
    if (!Segmenter) return null;
    return Array.from(new Segmenter(lang, { granularity: "word" }).segment(text)).filter((x) => x.isWordLike).length;
  } catch {
    return null;
  }
}

/** 外语、且是句子或较长短语（≥3 个词）才拆；带追问时只在追问结构 / 语法时拆 */
export function shouldParse(text: string, question: string, nativeLangs: readonly string[]): boolean {
  const t = String(text ?? "").trim();
  if (!isForeignSpeakable(t, nativeLangs)) return false;
  // 公式、代号里的单个字母不算词
  if (/\p{Script=Latin}/u.test(t) && (t.match(/\p{L}{2,}/gu) ?? []).length < 2) return false;
  const n = wordCount(t, detectLang(t));
  if (n === null ? isVocabSelection(t) : n < 3) return false;
  // 分词器会把「食べました」这类单个活用词切成多段：短的日语选区须带助词或句末标点才算句子
  if (detectLang(t) === "ja" && isVocabSelection(t) && !/[をがはにでともへの。！？!?]/.test(t)) return false;
  const q = String(question ?? "").trim();
  return !q || RE_PARSE_Q.test(q);
}

/** 一条替换说法：note 为长说明（只展示）；from / text / here / there 供辨析卡 */
export interface ParseSwap {
  /** 原句里的说法 */
  from: string;
  /** 换成的说法 */
  text: string;
  /** text 的读音（假名 / 拼音 / 音标），只展示 */
  reading?: string;
  /** 原说法的意思（短） */
  here?: string;
  /** 换后的意思（短） */
  there?: string;
  note: string;
}
export interface ParseDetail {
  /** 换个说法：意思相近 */
  alternatives: ParseSwap[];
  /** 容易混淆：形近或意近，但意思不同 */
  confusions: ParseSwap[];
  /** 这里为什么用它 */
  why?: string;
  /** 使用场合 */
  usage?: string;
}

const s = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** 「中文」不足以约束字形：日语材料会把模型带成繁体 */
export const plainLangName = (name: string) => (name === "中文" ? "简体中文" : name);

export function detailMessages(block: ParseBlock, item: ParseItem, outLang: string): { role: "system" | "user"; content: string }[] {
  const out = plainLangName(outLang);
  const system = [
    `你是严谨的外语教师。用户正在学习一个外语句子，请细讲其中一个部分。全部说明用${out}写（不要跟随外语原文的字形），外语例子保持原文。`,
    "只输出一个 JSON 对象，不要代码块、不要其他文字：",
    '{"alternatives":[{"from":"原句里的说法","text":"换成的说法","reading":"text 的读音","here":"原说法的意思","there":"换后的意思","note":"差别说明"}],"confusions":[同上结构],"why":"","usage":""}',
    "- alternatives：在这个句子里可以替换、意思相近的说法，0–2 条。note 写清语气、正式程度、说话人态度或适用情形的差别。",
    "- confusions：形式相近或意思相近、但换上去意思就变了的说法，0–2 条。note 写清怎么区分。",
    "- from 与 text 只取包含差别的最短片段（通常 1–5 个词，不要抄整句），能放回原句，只改要比较的那一处。",
    "- reading：日语写假名，中文写拼音，其他语言写国际音标；没把握就留空。",
    "- here 与 there 各 ≤15 字，只写两者**不同的那一点**，互相对照；它们会直接成为卡片答案。",
    "- note ≤60 字。",
    "- why：为什么在这个句子、这个情境里用它，而不用别的说法，≤80 字。",
    "- usage：使用场合或需要注意的限制，≤60 字。",
    "- 没有可靠内容的栏目，数组留空、字符串留空。不要为了凑数编造差别；两种说法没有实际差别时就说没有差别，且不要填 here / there。"
  ].join("\n");
  const user = [
    `【原句】${block.sentence}`,
    block.gloss ? `【译文】${block.gloss}` : "",
    `【要细讲的部分】${item.text}${item.form ? `（${item.form}）` : ""}`,
    `【在本句中的意思】${item.meaning}`,
    item.rule ? `【接续】${item.rule}` : ""
  ].filter(Boolean).join("\n");
  return [{ role: "system", content: system }, { role: "user", content: user }];
}

/** 解析细讲返回；没有任何可展示内容 → null */
export function parseDetailAnswer(answer: string, item: ParseItem): ParseDetail | null {
  const raw = String(answer ?? "");
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw.slice(a, b + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const swaps = (v: unknown): ParseSwap[] =>
    (Array.isArray(v) ? v : [])
      .map((x): ParseSwap | null => {
        const e = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
        const text = s(e.text, 120);
        const note = s(e.note, 300);
        const from = s(e.from, 120) ?? item.text;
        if (!text || !note || text === from) return null;
        return { from, text, reading: usefulReading(text, s(e.reading, 160)), here: s(e.here, 60), there: s(e.there, 60), note };
      })
      .filter((x): x is ParseSwap => !!x)
      .slice(0, 3);
  const d: ParseDetail = { alternatives: swaps(o.alternatives), confusions: swaps(o.confusions), why: s(o.why, 400), usage: s(o.usage, 300) };
  return d.alternatives.length || d.confusions.length || d.why || d.usage ? d : null;
}

/** 能做辨析卡的替换说法：两侧短要点齐全且确有不同 */
export function contrastable(d: ParseDetail): ParseSwap[] {
  return [...d.alternatives, ...d.confusions].filter((x) => x.here && x.there && x.here !== x.there);
}
