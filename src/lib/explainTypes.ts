// v49.279 / D452：选文的内容类型——类型表（每类用哪些组件、排成什么顺序）+ 判断规格。
// 设计 docs/design/EXPLAIN-TYPES-D452.md §3。本地先判；没把握才问 AI；用户可改。
import { ans, type DecisionAnswers, type DecisionInput, type DecisionSpec } from "./decisions/types";
import { localPresentation } from "./decisions/specs";
import { isClassicalChinese, routeExplainMode } from "./explainRouter";
import type { PresentationKind, TextSection } from "./genui/prompt";

export type ExplainType =
  | "char" | "idiom" | "word" | "sentence" | "classical" | "concept" | "argument"
  | "compare" | "process" | "formula" | "data" | "history" | "plain" | "general";
/** 组件那几路：main / extra 的具体组件由类型或判断决定 */
export type LaneId = "parse" | "entities" | "main" | "extra" | "glossary";
export type Slot = TextSection | LaneId;

export interface TypeDef {
  label: string;
  /** 给判断模型看的说明 */
  hint: string;
  order: readonly Slot[];
  /** 固定组件；缺省＝由判断结果或模型从清单里挑 */
  main?: PresentationKind;
  extra?: PresentationKind;
}

const DEFAULT_ORDER: readonly Slot[] = ["direct", "entities", "points", "main", "extra", "glossary", "context"];
/** 下拉菜单按此顺序列出 */
export const EXPLAIN_TYPES: Record<ExplainType, TypeDef> = {
  char: { label: "生僻字", hint: "一两个生僻字或生僻词，读者主要想知道读音和意思", order: ["main", "meaning", "origin"], main: "lexeme" },
  idiom: { label: "词语成语", hint: "成语、惯用语、典故或日常词语（不是学科术语）", order: ["direct", "main", "origin", "extra"], main: "lexeme", extra: "usage" },
  word: { label: "外语词汇", hint: "单个外语单词或短语", order: ["main", "meaning", "extra"], main: "lexeme", extra: "usage" },
  sentence: { label: "外语语句", hint: "外语句子或段落", order: ["parse", "entities", "points", "context"] },
  classical: { label: "文言诗词", hint: "文言文、古诗词曲", order: ["main", "entities", "points", "context"], main: "classical" },
  concept: { label: "概念术语", hint: "学科术语，或在给一个概念下定义、讲它的含义与分类", order: DEFAULT_ORDER },
  argument: { label: "观点论述", hint: "作者在提出主张并给理由，或在反驳、评价别人的观点", order: ["direct", "entities", "main", "points", "limits", "context"], main: "argument" },
  compare: { label: "对比辨析", hint: "主要在比较两个或更多对象的异同", order: ["direct", "main", "points", "context"], main: "compare" },
  process: { label: "原理流程", hint: "主要在讲机制、因果链、步骤或操作流程", order: ["direct", "main", "points", "glossary", "context"], main: "flow" },
  formula: { label: "公式定理", hint: "核心是公式、方程、定理或推导", order: ["direct", "main", "intuition", "points"], main: "formula" },
  data: { label: "数据解读", hint: "核心是一组可比较的具体数字", order: ["direct", "main", "reading", "context"], main: "chart" },
  history: { label: "人物史实", hint: "主要在讲人物生平或历史事件的经过", order: ["direct", "entities", "main", "points", "context"], main: "timeline" },
  plain: { label: "长难句", hint: "内容不难，但句子绕、嵌套多或否定叠加，读者主要是读不顺", order: ["direct"] },
  general: { label: "一般段落", hint: "叙述、描写或杂谈，以上都不突出", order: DEFAULT_ORDER }
};
/** D453：需求明确，不经 AI 编排、直接用固定版式的类型 */
export const FIXED_TYPES: ReadonlySet<ExplainType> = new Set<ExplainType>(["char", "word", "sentence", "plain"]);
export const isExplainType = (v: unknown): v is ExplainType => typeof v === "string" && Object.prototype.hasOwnProperty.call(EXPLAIN_TYPES, v);

/** 判断结果里可选的图示；none＝文字就够 */
const VISUALS: Record<string, string> = {
  none: "文字就能讲清，不需要图示", compare: "对比表", flow: "因果或机制流程图", steps: "有先后次序的步骤", timeline: "时间线",
  tree: "分类或层级", chart: "用材料里的具体数字画图表", formula: "公式与变量释义", analogy: "与熟悉事物的类比", scale: "数量级标尺", examples: "例子与反例", other: "拿不准"
};
/** 判断结果 → 图示；undefined＝没有结论（交给模型自选），null＝不需要 */
export function visualOf(v: unknown): PresentationKind | null | undefined {
  if (v === "none") return null;
  return typeof v === "string" && v !== "other" && v in VISUALS ? (v as PresentationKind) : undefined;
}

const CJK = /[\u3400-\u9fff\u{20000}-\u{3ffff}]/u;
const RE_LATEX = /\$[^$]+\$|\\(?:frac|sum|int|sqrt|lim|alpha|beta|theta|cdot|partial)\b/;
const RE_EQUATION = /(?:^|[\s（(，,：:])[A-Za-zΑ-ω][\wΑ-ω()²³₀-₉]*\s*[=≈≤≥]\s*[-\wΑ-ω(√∑∫]/;
const RE_UNIT_NUMBER = /\d+(?:\.\d+)?\s*(?:%|％|‰|万|亿|千|元|美元|人|倍|个百分点|kg|km|ms|吨|米|公里)/g;
const RE_YEAR = /(?:1\d{3}|20\d{2})\s*年|公元前?\s*\d+|\d+\s*世纪/g;
const RE_CLAIM = /我(?:们)?认为|在我看来|应当|应该|不应|必须|并非.{1,20}而是|不是.{1,20}而是|由此可见|理由(?:是|在于)|这种(?:观点|看法|说法)|\b(?:I argue|should|must|therefore)\b/g;
const RE_DEFINE = /是指|指的是|所谓|定义为|称为|叫做|\bis defined as\b|\brefers to\b/;
/** 整齐的五言 / 七言（至少两句） */
function isRegularVerse(t: string): boolean {
  const lines = t.split(/[，。！？；、,.!?;\s]+/).filter(Boolean);
  return lines.length >= 2 && [5, 7].includes(lines[0].length) && lines.every((l) => l.length === lines[0].length && [...l].every((c) => CJK.test(c)) && !/[的了着们这吗呢吧]/.test(l));
}

/** 本地判断（纯函数）。conf ≥ CERTAIN 的直接采用，其余交给 AI 复核 */
export const CERTAIN = 0.8;
export function localExplainType(text: string, foreign: "" | "word" | "sentence"): { type: ExplainType; conf: number } {
  const t = String(text ?? "").trim();
  const chars = [...t];
  if (chars.length === 1 && CJK.test(t)) return { type: "char", conf: 0.95 };
  if ((RE_LATEX.test(t) || RE_EQUATION.test(t)) && chars.length <= 60) return { type: "formula", conf: 0.9 };
  if (isClassicalChinese(t)) return { type: "classical", conf: 0.9 };
  if (foreign) return { type: foreign, conf: 0.95 };
  if (isRegularVerse(t)) return { type: "classical", conf: 0.7 };
  const phrase = chars.length <= 12 && !/[，。！？；：,.!?;:\n]/.test(t);
  if (phrase) return { type: "concept", conf: 0.5 };
  if (RE_LATEX.test(t) || RE_EQUATION.test(t)) return { type: "formula", conf: 0.6 };
  if ((t.match(RE_YEAR) ?? []).length >= 3) return { type: "history", conf: 0.7 };
  if ((t.match(RE_UNIT_NUMBER) ?? []).length >= 3) return { type: "data", conf: 0.65 };
  const k = localPresentation(t, "").kind;
  if (k === "compare") return { type: "compare", conf: 0.55 };
  if (k === "flow" || k === "steps") return { type: "process", conf: 0.55 };
  if (RE_DEFINE.test(t) || k === "tree") return { type: "concept", conf: 0.55 };
  if ((t.match(RE_CLAIM) ?? []).length >= 1) return { type: "argument", conf: 0.5 };
  if (routeExplainMode(t) === "ste") return { type: "plain", conf: 0.5 };
  return { type: "general", conf: 0.4 };
}

/** 判断只看开头这些字；改判回填要用同一段文字对回日志 */
export const TYPE_TEXT_MAX = 1500;
/** 等 AI 判断的上限：实测中位约 2 秒，3 秒会让不少判断白白超时；期间正文已先开始写 */
export const TYPE_TIMEOUT_MS = 6000;
export const EXPLAIN_TYPE_SPEC: DecisionSpec = {
  id: "explain-type",
  version: 1,
  primary: "type",
  questions: {
    type: {
      type: "choice",
      instructions: "读者在阅读时选中了【材料】请求解释（附加字段 surrounding 是前后文，只供理解）。这段材料属于哪一类，读者最需要哪种解释？按材料的主要内容选一个，不要因为出现个别数字、年份或连接词就改选。",
      criteria: { ...Object.fromEntries(Object.entries(EXPLAIN_TYPES).map(([k, d]) => [k, d.hint])), other: "无法判断" }
    },
    visual: { type: "choice", instructions: "哪一种图示最能帮助读懂这段材料？材料本身没有相应内容时选 none。", criteria: VISUALS }
  },
  thresholds: { calibrated: { auto: 0.6, confirm: 0.4 }, uncalibrated: { auto: 0.6, confirm: 0.4 } },
  local: (input: DecisionInput): DecisionAnswers => {
    const f = input.fields?.foreign;
    const r = localExplainType(input.text, f === "word" || f === "sentence" ? f : "");
    return { type: ans.choice(r.type, r.conf), visual: ans.choice("other", 0.3) };
  },
  shouldEscalate: (local) => (local.type?.confidence ?? 0) < CERTAIN,
  backends: ["llm", "local"]
};
