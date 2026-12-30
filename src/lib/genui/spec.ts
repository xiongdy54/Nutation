// D299（生成式 UI · 组件契约）：AI 在 Markdown 回答里输出 ```nui 围栏（内容＝一个 JSON 对象），
// 展示侧 ReadMarkdown 把它渲染为白名单组件；解析/校验失败 → 原样显示源码（流式生成中途同理）。
// 设计取舍：围栏协议复用既有 Markdown 流式管线（mermaid 同款），零新 IPC、零新传输；
// 组件 props 刻意扁平、字段少——弱模型也能稳定产出。
// 纯函数模块：禁 window/IPC/React 依赖（node 单测直跑）。
// v49.237 / D409：speech 的 Markdown 等价物保留内联音频令牌（[🔊 word](nuispeak:…)），不再丢音频；v49.240 / D413 退役 pronounce。
import { buildAudioMarkdown, buildNuispeakHref } from "../media/audioToken";
import { diagramToMarkdown, parseDiagram, type DiagramBlock } from "./diagram";
import { parseMask, type Mask } from "./mask";

/** 组件内语言码 → BCP-47（en/ja/zh/ko 补默认地区；其余合法标签原样；缺省按文字猜） */
function audioLangTag(lang: string | undefined, text: string): string {
  const raw = String(lang ?? "").trim();
  const MAP: Record<string, string> = { en: "en-US", ja: "ja-JP", zh: "zh-CN", ko: "ko-KR", fr: "fr-FR", de: "de-DE", es: "es-ES", ru: "ru-RU", it: "it-IT", vi: "vi-VN", pt: "pt-BR" };
  if (MAP[raw.toLowerCase()]) return MAP[raw.toLowerCase()];
  if (/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(raw)) return raw;
  const t = String(text ?? "");
  if (/[\u3040-\u30ff]/.test(t)) return "ja-JP";
  if (/[\uac00-\ud7af]/.test(t)) return "ko-KR";
  if (/[\u4e00-\u9fff]/.test(t)) return "zh-CN";
  return "en-US";
}

/** 发音 / 朗读项的 nuispeak: URI（无文本返回 null） */
function pronounceNuispeak(text: string, lang?: string, accent?: string): string | null {
  return buildNuispeakHref(audioLangTag(lang, text), text, accent);
}

export const NUI_FENCE_LANG = "nui";
/** 组件 → 可存进任意内容字段的围栏（JSON 单行，不会与围栏结束行冲突） */
export const componentFence = (block: UIBlock): string => "```nui\n" + JSON.stringify(block) + "\n```";
/** D464：主笔流程拼出的回答以此开头——组件位置已固定，渲染时不再挪动人物与配图 */
export const FIXED_LAYOUT_MARK = "<!--nui:fixed-->";

export interface FormulaBlock {
  type: "formula";
  title?: string;
  latex: string;
  /** 变量释义（悬停/列表展示）；最多 12 项 */
  vars?: { symbol: string; meaning: string }[];
}
export interface CompareBlock {
  type: "compare";
  title?: string;
  /** 被比较对象，2–6 个 */
  entities: string[];
  /** 每行一个比较维度；values 与 entities 等长 */
  rows: { dimension: string; values: string[] }[];
}
export interface ChartBlock {
  type: "chart";
  kind: "bar" | "line";
  title?: string;
  unit?: string;
  /** 横轴标签，1–24 个 */
  labels: string[];
  /** 1–4 个系列；values 与 labels 等长 */
  series: { name: string; values: number[] }[];
  /** 数据来源说明（必须来自材料或明确标注「示意」） */
  note?: string;
}
export interface StepsBlock {
  type: "steps";
  title?: string;
  steps: { title: string; detail?: string }[];
}
export interface TimelineBlock {
  type: "timeline";
  title?: string;
  events: { time: string; title: string; detail?: string }[];
}
export interface HtmlBlock {
  type: "html";
  title?: string;
  /** 完整 HTML 片段；在无同源、无网络的沙箱 iframe 内渲染 */
  html: string;
  height?: number;
}

const IMAGE_KINDS = ["person", "taxon", "anatomy", "structure", "work", "artifact", "building", "place", "chemical", "astronomy", "flag", "document", "object", "event", "book", "product", "mineral"] as const;
const IMAGE_VIEWS = ["schematic", "section", "plan", "portrait", "structure", "map", "interior"] as const;
export type ImageKind = typeof IMAGE_KINDS[number];
export type ImageViewKind = typeof IMAGE_VIEWS[number];
export interface ImageBlock {
  type: "image";
  title?: string;
  subject: string;
  kind: ImageKind;
  alias?: string;
  view?: ImageViewKind;
  caption?: string;
}

export interface TreeNode {
  label: string;
  note?: string;
  children?: TreeNode[];
}
export interface TreeBlock {
  type: "tree";
  title?: string;
  /** 层级结构：根 + 至多 2 层子级（共 3 层），每层 ≤8 个 */
  root: TreeNode;
}
export interface QuizBlock {
  type: "quiz";
  title?: string;
  question: string;
  /** 2–5 个选项 */
  options: string[];
  /** 正确选项下标（0 起） */
  answer: number;
  explain?: string;
}

/** D392：朗读块——制卡时附在卡面上的发音（src 为固化后的 bookasset:// 音频；缺省时按 text 现场合成） */
export interface SpeechBlock {
  type: "speech";
  title?: string;
  items: { text: string; lang?: string; accent?: string; src?: string }[];
}

/** v49.238 / D411：朗读项 → 内联音频令牌 Markdown（单一实现：SpeechStudio 制卡与 blockToMarkdown 共用）。
 *  有固化 src 时 title 写回来源 nuispeak:（文件缺失降级朗读）；无 src 时用虚拟 nuispeak: 令牌。 */
export function speechItemAudioMarkdown(item: SpeechBlock["items"][number]): string | null {
  const np = pronounceNuispeak(item.text, item.lang, item.accent);
  const href = item.src || np;
  if (!href) return null;
  const title = item.src && np ? np : undefined;
  return buildAudioMarkdown(item.text, href, title);
}

/** v49.238 / D411：nui 音频块（v49.240 / D413 起仅 speech）→ 编辑态可播放芯片条目（与读态播放语义同源）。 */
export function audioBlockItems(block: UIBlock): { label: string; href: string; title?: string }[] {
  if (block.type === "speech") {
    return block.items.flatMap((i) => {
      const np = pronounceNuispeak(i.text, i.lang, i.accent);
      const href = i.src || np;
      return href ? [{ label: i.text, href, title: i.src && np ? np : undefined }] : [];
    });
  }
  return [];
}
export interface GlossaryBlock {
  type: "glossary";
  title?: string;
  terms: { term: string; def: string; alias?: string }[];
}
export interface AnalogyBlock {
  type: "analogy";
  title?: string;
  /** 熟悉的事物 */
  source: string;
  /** 要理解的概念 */
  target: string;
  pairs: { from: string; to: string }[];
  /** 类比不成立之处 */
  limit?: string;
}
export interface ScaleBlock {
  type: "scale";
  title?: string;
  unit?: string;
  /** 同一单位下的正数，按数量级排在对数标尺上；2–8 项 */
  items: { label: string; value: number; note?: string }[];
}
export interface ExamplesBlock {
  type: "examples";
  title?: string;
  items: { kind: "example" | "counter"; text: string; why?: string }[];
}
export interface BreakdownBlock {
  type: "breakdown";
  title?: string;
  sentence: string;
  /** 句子成分：role 如 主干 / 条件 / 原因 / 修饰 */
  parts: { text: string; role: string; note?: string }[];
}

/** v49.250 / D423：语句拆解的条目类型——词语 / 搭配 / 句型 */
export type ParseKind = "word" | "phrase" | "pattern";
export const PARSE_KINDS: readonly ParseKind[] = ["word", "phrase", "pattern"];
export const PARSE_KIND_LABEL: Record<ParseKind, string> = { word: "词语", phrase: "搭配", pattern: "句型" };
export interface ParseItem {
  kind: ParseKind;
  /** 原句中的实际片段（逐字；不连续结构用 … 连接） */
  text: string;
  /** 词典形 / 句型写法（如「〜そうだ」）；与 text 相同时省略 */
  form?: string;
  reading?: string;
  pos?: string;
  meaning: string;
  /** 接续 / 结构规则（句型） */
  rule?: string;
  /** 变形过程（する → し + 始める → し始める） */
  steps?: string[];
  /** 易错提醒：只展示，不进基础卡 */
  warn?: string;
  /** D455：在原句中的位置。只由软件写入（点选补充的条目），同一个词重复出现时据此指向所选的那一处 */
  at?: TextRange[];
}
/** v49.250 / D423：外语语句拆解（设计 docs/design/SENTENCE-PARSE-D423.md） */
export interface ParseBlock {
  type: "parse";
  title?: string;
  lang?: string;
  sentence: string;
  gloss?: string;
  items: ParseItem[];
}

/** v49.251 / D424：人物名牌（设计 docs/design/PERSON-NAME-D424.md）。AI 只指认是谁；native / lang 仅供互证与兜底 */
export interface PersonItem {
  /** 原文里的写法，逐字 */
  said: string;
  name: string;
  alias?: string;
  native?: string;
  lang?: string;
  /** 由 image + kind:person 并入：配图本就不要求名称逐字出现在原文 */
  image?: boolean;
}
export interface PersonBlock {
  type: "person";
  title?: string;
  items: PersonItem[];
  /** 看图卡的背面：图片已在正面，只显示文字与图片出处 */
  noPic?: boolean;
}

/** 固化内容里这个人的键（person:…） */
export const personKey = (i: PersonItem): string => JSON.stringify([i.said, i.name, i.alias, i.native, i.lang]);

/** v49.279 / D452：词条——字、词、成语、外语单词 */
export interface LexemeBlock {
  type: "lexeme";
  title?: string;
  lang?: string;
  /** 选文里的写法，逐字 */
  word: string;
  /** 词典形；与 word 相同时省略 */
  form?: string;
  reading?: string;
  pos?: string;
  /** here＝选文里用的就是这一义 */
  senses: { def: string; pos?: string; here?: boolean }[];
  /** 部件 / 词根 */
  parts?: { text: string; meaning: string }[];
  /** D464：紧挨着的实物卡已显示词头与发音（mergeEntities 写入，仅渲染用） */
  bare?: boolean;
}
/** v49.291 / D464：实物卡——有确定所指的东西。图片由主进程的 Agent 查找，组件只写它是什么 */
export const ENTITY_KINDS = ["taxon", "object", "product", "book", "work", "artifact", "mineral", "chemical", "astronomy", "place", "building", "event", "document", "flag", "anatomy", "structure"] as const satisfies readonly ImageKind[];
export type EntityKind = typeof ENTITY_KINDS[number];
export interface EntityItem {
  /** 材料里的原名 */
  name: string;
  lang?: string;
  reading?: string;
  /** 译名 */
  label?: string;
  kind: EntityKind;
  /** 物种：中文学名、拉丁学名 */
  formal?: string;
  latin?: string;
  formula?: string;
  /** 作者 / 品牌 */
  by?: string;
  /** 年份 / 型号 */
  detail?: string;
  about?: string;
  /** 找图用的完整标准名称 */
  subject: string;
  alias?: string;
}
export interface EntityBlock {
  type: "entity";
  title?: string;
  items: EntityItem[];
  /** 看图卡的背面：图片已在正面，只显示文字与图片出处 */
  noPic?: boolean;
}
/** v49.292 / D465：词典组件——只由本地查词产生；显示时按词再取完整词条，gloss 供制卡、复制与词典已删除时使用 */
export interface DictWord {
  word: string;
  lang: string;
  reading?: string;
  gloss: string;
}
export interface DictBlock {
  type: "dict";
  title?: string;
  items: DictWord[];
}
/** v49.291 / D464：查资料——只由主进程的查资料任务产生，答案里的 [n] 对应 sources */
export interface ResearchBlock {
  type: "research";
  title?: string;
  query: string;
  answer: string;
  sources: { title: string; url: string; date?: string }[];
}
/** v49.279 / D452：搭配与辨析 */
export interface UsageBlock {
  type: "usage";
  title?: string;
  collocations: { text: string; meaning?: string; example?: string }[];
  similar: { word: string; diff: string }[];
  warn?: string;
}
/** v49.279 / D452：文言诗词的原文注释 */
export interface ClassicalBlock {
  type: "classical";
  title?: string;
  sentence: string;
  notes: { text: string; reading?: string; meaning: string }[];
  translation?: string;
}
/** v49.279 / D452：论证结构 */
export interface ArgumentBlock {
  type: "argument";
  title?: string;
  claim: string;
  /** 所反对的观点 */
  against?: string;
  reasons: { text: string; evidence?: string }[];
}

export type UIBlock = (
  | FormulaBlock
  | CompareBlock
  | ChartBlock
  | DiagramBlock
  | StepsBlock
  | TimelineBlock
  | TreeBlock
  | QuizBlock
  | GlossaryBlock
  | AnalogyBlock
  | ScaleBlock
  | ExamplesBlock
  | BreakdownBlock
  | ParseBlock
  | LexemeBlock
  | UsageBlock
  | ClassicalBlock
  | ArgumentBlock
  | HtmlBlock
  | PersonBlock
  | EntityBlock
  | DictBlock
  | ResearchBlock
  | ImageBlock
  | SpeechBlock
) & { frozen?: Frozen; mask?: Mask };
export type UIKind = UIBlock["type"];
export const UI_KINDS: readonly UIKind[] = ["formula", "compare", "chart", "diagram", "steps", "timeline", "tree", "quiz", "glossary", "analogy", "scale", "examples", "breakdown", "parse", "lexeme", "usage", "classical", "argument", "html", "speech", "person", "entity", "dict", "research", "image"];
/** 组件类型的展示名（中文为键，四语经 T） */
export const UI_KIND_LABEL: Record<UIKind | "flow", string> = {
  formula: "公式", compare: "对比", chart: "图表", diagram: "图表", steps: "步骤", timeline: "时间线", tree: "层级", quiz: "自测", speech: "朗读",
  glossary: "术语", analogy: "类比", scale: "量级", examples: "例子", breakdown: "句子拆解", parse: "语句拆解", lexeme: "词条",
  usage: "搭配与辨析", classical: "原文注释", argument: "论证结构", html: "交互演示", person: "人物", entity: "实物", dict: "词典", research: "查资料", image: "配图", flow: "流程图"
};

/** v49.293 / D466：随组件保存的查询结果（图片、人名、读音、词条），键由各视图决定 */
export type Frozen = Record<string, unknown>;
const FROZEN_MAX = 400_000;

export type ParseResult = { ok: true; block: UIBlock } | { ok: false; error: string };

const str = (v: unknown, max = 2000): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const optStr = (v: unknown, max = 200): string | undefined => str(v, max) ?? undefined;
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[,，%\s]/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
};

export const QUIZ_LETTERS = "ABCDE";

function list<T>(v: unknown, f: (x: Record<string, unknown>, raw: unknown) => T | null, max: number): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (const e of v) {
    const r = f(e && typeof e === "object" ? (e as Record<string, unknown>) : {}, e);
    if (r !== null) out.push(r);
  }
  return out.slice(0, max);
}

const SUP: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
/** 数值的紧凑写法：常规范围直接写，极大 / 极小用科学计数法（1×10⁻⁸ → 10⁻⁸） */
export function fmtSci(v: number): string {
  const a = Math.abs(v);
  if (a === 0) return "0";
  if (a >= 0.001 && a < 100000) return String(Number(v.toPrecision(4)));
  const e = Math.floor(Math.log10(a));
  const m = Number((v / Math.pow(10, e)).toPrecision(3));
  const sup = [...String(e)].map((c) => SUP[c] ?? c).join("");
  return `${m === 1 ? "" : `${m}×`}10${sup}`;
}

const TREE_DEPTH = 3;
const TREE_FANOUT = 8;
function parseTreeNode(v: unknown, depth: number): TreeNode | null {
  if (typeof v === "string") return str(v, 120) ? { label: v.trim().slice(0, 120) } : null;
  if (!v || typeof v !== "object") return null;
  const x = v as Record<string, unknown>;
  const label = str(x.label ?? x.name ?? x.title, 120);
  if (!label) return null;
  const kids =
    depth < TREE_DEPTH - 1 && Array.isArray(x.children)
      ? x.children.map((c) => parseTreeNode(c, depth + 1)).filter((c): c is TreeNode => !!c).slice(0, TREE_FANOUT)
      : [];
  return { label, note: optStr(x.note, 200), children: kids.length ? kids : undefined };
}

// ---------- v49.250 / D423：语句拆解的定位与补全 ----------
/** 朗读与制卡共用的语言标签：组件给的语言码优先，缺省按整句判断（单个汉字词无法分清中日文） */
export function parseLangTag(block: ParseBlock): string {
  return audioLangTag(block.lang, block.sentence);
}
/** D452：词条的朗读语言与地址（读词典形） */
export function wordSpeech(b: LexemeBlock): { lang: string; href: string | null } {
  const text = b.form ?? b.word;
  const lang = audioLangTag(b.lang, text);
  return { lang, href: buildNuispeakHref(lang, text) };
}
/** 条目发音地址：读原句中的实际片段 */
export function parseItemHref(block: ParseBlock, item: ParseItem): string | null {
  return buildNuispeakHref(parseLangTag(block), item.text.replace(/…+|\.{3,}/g, " "));
}
export interface TextRange { start: number; end: number }
const ALPHABETIC = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u;

/** 折叠为可比较的字符序列（忽略空白 / 大小写 / 全半角），并保留每个字符在原文中的位置 */
function foldWithMap(s: string): { chars: string[]; from: number[]; to: number[] } {
  const chars: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const cp of s) {
    const end = at + cp.length;
    for (const c of cp.normalize("NFKC").toLowerCase()) {
      if (/\s/.test(c)) continue;
      chars.push(c);
      from.push(at);
      to.push(end);
    }
    at = end;
  }
  return { chars, from, to };
}

/** 两组区间重叠的字符数 */
export function overlapOf(a: readonly TextRange[], b: readonly TextRange[]): number {
  let n = 0;
  for (const x of a) for (const y of b) n += Math.max(0, Math.min(x.end, y.end) - Math.max(x.start, y.start));
  return n;
}

/** 片段在原句中的位置；「…」/「〜」分隔的不连续结构逐段按序定位。任一段找不到 → null。
 *  拉丁等字母文字优先按词边界命中（避免 in 命中 begin），没有整词命中时才接受词内片段。
 *  near（D455）：有多处匹配时取与它重叠最多的一处；缺省取第一处。 */
export function locatePart(sentence: string, text: string, near?: readonly TextRange[]): TextRange[] | null {
  const hay = foldWithMap(sentence);
  const segs = String(text ?? "")
    .split(/…+|\.{3,}|[〜～~]+/)
    .map((x) => foldWithMap(x).chars)
    .filter((x) => x.length > 0);
  if (!segs.length) return null;
  const hitsOf = (seg: string[], begin: number): number[] => {
    const loose: number[] = [];
    const clean: number[] = [];
    for (let i = begin; i + seg.length <= hay.chars.length; i++) {
      if (!seg.every((c, k) => hay.chars[i + k] === c)) continue;
      const prev = sentence.slice(0, hay.from[i]).match(/.$/u)?.[0] ?? "";
      const next = sentence.slice(hay.to[i + seg.length - 1]).match(/^./u)?.[0] ?? "";
      const cut = (ALPHABETIC.test(seg[0]) && ALPHABETIC.test(prev)) || (ALPHABETIC.test(seg[seg.length - 1]) && ALPHABETIC.test(next));
      if (!cut) {
        clean.push(i);
        if (!near) break;
      } else if (seg.length >= 2) loose.push(i);
    }
    return clean.length ? clean : loose;
  };
  const rangeAt = (seg: string[], i: number): TextRange => ({ start: hay.from[i], end: hay.to[i + seg.length - 1] });
  /** 首段定在 first，其余各段依次往后找（near 时优先取重叠的那一处） */
  const chain = (first: number): TextRange[] | null => {
    const out = [rangeAt(segs[0], first)];
    let begin = first + segs[0].length;
    for (const seg of segs.slice(1)) {
      const hits = hitsOf(seg, begin);
      const at = (near && hits.find((i) => overlapOf([rangeAt(seg, i)], near) > 0)) ?? hits[0];
      if (at === undefined) return null;
      out.push(rangeAt(seg, at));
      begin = at + seg.length;
    }
    return out;
  };
  const firsts = hitsOf(segs[0], 0);
  if (!near) return firsts.length ? chain(firsts[0]) : null;
  let best: TextRange[] | null = null;
  let score = -1;
  for (const f of firsts) {
    const got = chain(f);
    const n = got ? overlapOf(got, near) : -1;
    if (n > score) { best = got; score = n; }
  }
  return best;
}

/** 条目在原句中的位置：点选补充的条目用记录下来的位置，其余按文字查找 */
export function itemRanges(sentence: string, item: ParseItem): TextRange[] {
  return item.at ?? locatePart(sentence, item.text) ?? [];
}

/** 原句按条目边界切段；owners＝覆盖该段的条目下标，范围最小者在前（点击时选最具体的那一项） */
export function parseSegments(block: ParseBlock): { text: string; owners: number[] }[] {
  const ranges = block.items.map((i) => itemRanges(block.sentence, i));
  const size = ranges.map((r) => r.reduce((n, x) => n + x.end - x.start, 0));
  const cuts = new Set<number>([0, block.sentence.length]);
  for (const r of ranges.flat()) cuts.add(r.start).add(r.end);
  const points = [...cuts].sort((a, b) => a - b);
  return points.slice(0, -1).map((start, k) => {
    const end = points[k + 1];
    const owners = ranges
      .map((r, i) => (r.some((x) => x.start <= start && x.end >= end) ? i : -1))
      .filter((i) => i >= 0)
      .sort((a, b) => size[a] - size[b]);
    return { text: block.sentence.slice(start, end), owners };
  });
}

/** 未写完的 parse / person 组件（流式中途 / 输出被截断）：保留已写完的条目，补齐括号；一条都没写完 → null */
function salvageParse(source: string): unknown {
  if (!/"type"\s*:\s*"(parse|person)"/.test(source) || !/"items"\s*:\s*\[/.test(source)) return null;
  for (let i = source.lastIndexOf("}"), tries = 0; i > 0 && tries < 12; i = source.lastIndexOf("}", i - 1), tries++) {
    try {
      return JSON.parse(source.slice(0, i + 1) + "]}");
    } catch {
      /* 该 } 在字符串内或位置不对：继续往前找 */
    }
  }
  return null;
}

function parseKind(v: unknown): ParseKind {
  const k = String(v ?? "").toLowerCase();
  if (/pattern|grammar|句型|语法|文型|文法/.test(k)) return "pattern";
  if (/phrase|colloc|搭配|短语|词组|連語/.test(k)) return "phrase";
  return "word";
}

/** 语句拆解的单个条目：规范化并确认能在原句中定位；整块组件与点选补充（D455）共用 */
export function parseItemOf(sentence: string, x: Record<string, unknown>, near?: readonly TextRange[]): ParseItem | null {
  const text = str(x.text, 200);
  const meaning = str(x.meaning, 200);
  if (!text || !meaning || !locatePart(sentence, text, near)) return null;
  const form = optStr(x.form, 120);
  const reading = optStr(x.reading, 120);
  const steps = Array.isArray(x.steps) ? x.steps.map((s) => str(s, 80)).filter((s): s is string => !!s).slice(0, 6) : [];
  return {
    kind: parseKind(x.kind),
    text,
    form: form && form !== text ? form : undefined,
    // 纯假名词的读音就是词形本身：不重复显示
    reading: reading && reading !== (form ?? text) ? reading : undefined,
    pos: optStr(x.pos, 40),
    meaning,
    rule: optStr(x.rule, 160),
    steps: steps.length >= 2 ? steps : undefined,
    warn: optStr(x.warn, 160)
  };
}

/** 解析 + 校验 + 轻度纠偏（字符串数字转数字、截断超长）。失败给出可读原因 */
export function parseUIBlock(source: string): ParseResult {
  const r = parseBlockCore(source);
  if (!r.ok || source.length > FROZEN_MAX || !/"(?:frozen|mask)"/.test(source)) return r;
  try {
    const { frozen: f, mask: m } = JSON.parse(source) as { frozen?: unknown; mask?: unknown };
    const mask = parseMask(m);
    return { ok: true, block: { ...r.block, ...(f && typeof f === "object" && !Array.isArray(f) ? { frozen: f as Frozen } : {}), ...(mask ? { mask } : {}) } };
  } catch { /* 数据不完整：不带固化内容 */ }
  return r;
}

function parseBlockCore(source: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(String(source ?? "").trim());
  } catch {
    raw = salvageParse(String(source ?? ""));
    if (!raw) return { ok: false, error: "JSON 不完整或格式错误" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "需要一个 JSON 对象" };
  const o = raw as Record<string, unknown>;
  const title = optStr(o.title);
  switch (o.type) {
    case "formula": {
      const latex = str(o.latex, 4000);
      if (!latex) return { ok: false, error: "formula 缺少 latex" };
      const vars = Array.isArray(o.vars)
        ? o.vars
            .map((v) => {
              const x = v as Record<string, unknown>;
              const symbol = str(x?.symbol, 60);
              const meaning = str(x?.meaning, 200);
              return symbol && meaning ? { symbol, meaning } : null;
            })
            .filter((v): v is { symbol: string; meaning: string } => !!v)
            .slice(0, 12)
        : undefined;
      return { ok: true, block: { type: "formula", title, latex: latex.replace(/^\$+|\$+$/g, "").trim(), vars: vars?.length ? vars : undefined } };
    }
    case "compare": {
      const entities = Array.isArray(o.entities) ? o.entities.map((e) => str(e, 80)).filter((e): e is string => !!e) : [];
      if (entities.length < 2 || entities.length > 6) return { ok: false, error: "compare.entities 须 2–6 项" };
      const rows = Array.isArray(o.rows)
        ? o.rows
            .map((r) => {
              const x = r as Record<string, unknown>;
              const dimension = str(x?.dimension, 80);
              const values = Array.isArray(x?.values) ? x.values.map((v) => (typeof v === "number" ? String(v) : str(v, 400) ?? "—")) : [];
              if (!dimension || values.length === 0) return null;
              const fixed = entities.map((_, i) => values[i] ?? "—");
              return { dimension, values: fixed };
            })
            .filter((r): r is { dimension: string; values: string[] } => !!r)
            .slice(0, 20)
        : [];
      if (rows.length === 0) return { ok: false, error: "compare.rows 为空" };
      return { ok: true, block: { type: "compare", title, entities, rows } };
    }
    case "chart": {
      const kind = o.kind === "line" ? "line" : "bar";
      const labels = Array.isArray(o.labels) ? o.labels.map((l) => (typeof l === "number" ? String(l) : str(l, 40))).filter((l): l is string => !!l) : [];
      if (labels.length < 1 || labels.length > 24) return { ok: false, error: "chart.labels 须 1–24 项" };
      const series = Array.isArray(o.series)
        ? o.series
            .map((s) => {
              const x = s as Record<string, unknown>;
              const name = str(x?.name, 60) ?? "";
              const values = Array.isArray(x?.values) ? x.values.map(num) : [];
              if (values.length !== labels.length || values.some((v) => v === null)) return null;
              return { name, values: values as number[] };
            })
            .filter((s): s is { name: string; values: number[] } => !!s)
            .slice(0, 4)
        : [];
      if (series.length === 0) return { ok: false, error: "chart.series 无有效系列（values 须为数字且与 labels 等长）" };
      return { ok: true, block: { type: "chart", kind, title, unit: optStr(o.unit, 20), labels, series, note: optStr(o.note, 200) } };
    }
    case "diagram":
      return parseDiagram(o);
    case "steps": {
      const steps = Array.isArray(o.steps)
        ? o.steps
            .map((s) => {
              if (typeof s === "string") return str(s, 200) ? { title: s.trim().slice(0, 200) } : null;
              const x = s as Record<string, unknown>;
              const t = str(x?.title, 200);
              return t ? { title: t, detail: optStr(x?.detail, 600) } : null;
            })
            .filter((s): s is { title: string; detail?: string } => !!s)
            .slice(0, 16)
        : [];
      if (steps.length < 2) return { ok: false, error: "steps 至少 2 步" };
      return { ok: true, block: { type: "steps", title, steps } };
    }
    case "timeline": {
      const events = Array.isArray(o.events)
        ? o.events
            .map((e): { time: string; title: string; detail?: string } | null => {
              const x = e as Record<string, unknown>;
              const time = typeof x?.time === "number" ? String(x.time) : str(x?.time, 40);
              const t = str(x?.title, 200);
              return time && t ? { time, title: t, detail: optStr(x?.detail, 600) } : null;
            })
            .filter((e): e is { time: string; title: string; detail?: string } => !!e)
            .slice(0, 24)
        : [];
      if (events.length < 2) return { ok: false, error: "timeline 至少 2 个事件" };
      return { ok: true, block: { type: "timeline", title, events } };
    }
    case "tree": {
      const root = parseTreeNode(o.root, 0);
      if (!root || !root.children?.length) return { ok: false, error: "tree.root 须有子节点" };
      return { ok: true, block: { type: "tree", title, root } };
    }
    case "quiz": {
      const question = str(o.question, 400);
      const options = Array.isArray(o.options)
        ? o.options.map((x) => (typeof x === "number" ? String(x) : str(x, 200))).filter((x): x is string => !!x).slice(0, 5)
        : [];
      const answer = num(o.answer);
      if (!question) return { ok: false, error: "quiz 缺少 question" };
      if (options.length < 2) return { ok: false, error: "quiz.options 须 2–5 项" };
      if (answer === null || !Number.isInteger(answer) || answer < 0 || answer >= options.length)
        return { ok: false, error: "quiz.answer 须为有效选项下标" };
      return { ok: true, block: { type: "quiz", title, question, options, answer, explain: optStr(o.explain, 600) } };
    }
    case "speech": {
      const items = list<SpeechBlock["items"][number]>(
        o.items,
        (x) => {
          const text = str(x.text, 2000);
          if (!text) return null;
          const lang = (str(x.lang, 12) ?? "").replace(/[^A-Za-z-]/g, "") || undefined;
          const accent = (str(x.accent, 24) ?? "").replace(/[^A-Za-z0-9-]/g, "") || undefined;
          const src = str(x.src, 400) ?? "";
          return { text, lang, accent, src: /^bookasset:\/\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/.test(src) ? src : undefined };
        },
        12
      );
      if (!items.length) return { ok: false, error: "speech.items 为空" };
      return { ok: true, block: { type: "speech", title, items } };
    }
    case "glossary": {
      const terms = list(
        o.terms ?? o.items,
        (x) => {
          const term = str(x.term ?? x.name, 80);
          const def = str(x.def ?? x.definition ?? x.meaning, 300);
          return term && def ? { term, def, alias: optStr(x.alias, 80) } : null;
        },
        8
      );
      if (!terms.length) return { ok: false, error: "glossary.terms 为空" };
      return { ok: true, block: { type: "glossary", title, terms } };
    }
    case "analogy": {
      const source = str(o.source, 60);
      const target = str(o.target, 60);
      const pairs = list(
        o.pairs,
        (x) => {
          const from = str(x.from, 120);
          const to = str(x.to, 120);
          return from && to ? { from, to } : null;
        },
        6
      );
      if (!source || !target) return { ok: false, error: "analogy 缺少 source / target" };
      if (!pairs.length) return { ok: false, error: "analogy.pairs 为空" };
      return { ok: true, block: { type: "analogy", title, source, target, pairs, limit: optStr(o.limit, 300) } };
    }
    case "scale": {
      const items = list(
        o.items,
        (x) => {
          const label = str(x.label, 60);
          const value = num(x.value);
          return label && value !== null && value > 0 ? { label, value, note: optStr(x.note, 120) } : null;
        },
        8
      ).sort((a, b) => a.value - b.value);
      if (items.length < 2) return { ok: false, error: "scale.items 须 ≥2 项且 value 为正数" };
      return { ok: true, block: { type: "scale", title, unit: optStr(o.unit, 20), items } };
    }
    case "examples": {
      const items = list<ExamplesBlock["items"][number]>(
        o.items,
        (x, raw) => {
          const text = typeof raw === "string" ? str(raw, 400) : str(x.text, 400);
          if (!text) return null;
          return { kind: /counter|反/i.test(String(x.kind ?? "")) ? "counter" : "example", text, why: optStr(x.why, 200) };
        },
        6
      );
      if (!items.length) return { ok: false, error: "examples.items 为空" };
      return { ok: true, block: { type: "examples", title, items } };
    }
    case "breakdown": {
      const sentence = str(o.sentence, 600);
      const parts = list(
        o.parts,
        (x) => {
          const text = str(x.text, 300);
          const role = str(x.role, 16);
          return text && role ? { text, role, note: optStr(x.note, 200) } : null;
        },
        10
      );
      if (!sentence) return { ok: false, error: "breakdown 缺少 sentence" };
      if (parts.length < 2) return { ok: false, error: "breakdown.parts 须 ≥2 项" };
      return { ok: true, block: { type: "breakdown", title, sentence, parts } };
    }
    case "parse": {
      const sentence = str(o.sentence, 600);
      if (!sentence) return { ok: false, error: "parse 缺少 sentence" };
      const seen = new Set<string>();
      const items = list<ParseItem>(
        o.items,
        (x) => {
          const item = parseItemOf(sentence, x);
          if (!item) return null;
          const key = `${item.kind}|${item.form ?? item.text}`;
          if (seen.has(key)) return null;
          seen.add(key);
          return item;
        },
        10
      );
      if (!items.length) return { ok: false, error: "parse.items 没有能在原句中定位的条目" };
      const lang = (str(o.lang, 12) ?? "").replace(/[^A-Za-z-]/g, "") || undefined;
      return { ok: true, block: { type: "parse", title, lang, sentence, gloss: optStr(o.gloss, 600), items } };
    }
    case "lexeme": {
      const word = str(o.word, 80);
      if (!word) return { ok: false, error: "lexeme 缺少 word" };
      const senses = list<LexemeBlock["senses"][number]>(
        o.senses,
        (x, raw) => {
          const def = typeof raw === "string" ? str(raw, 300) : str(x.def ?? x.meaning, 300);
          return def ? { def, pos: optStr(x.pos, 40), here: x.here === true || undefined } : null;
        },
        6
      );
      if (!senses.length) return { ok: false, error: "lexeme.senses 为空" };
      const parts = list(o.parts, (x) => { const text = str(x.text, 40), meaning = str(x.meaning, 120); return text && meaning ? { text, meaning } : null; }, 6);
      const form = optStr(o.form, 80);
      const lang = (str(o.lang, 12) ?? "").replace(/[^A-Za-z-]/g, "") || undefined;
      return { ok: true, block: { type: "lexeme", title, lang, word, form: form !== word ? form : undefined, reading: optStr(o.reading, 120), pos: optStr(o.pos, 40), senses, parts: parts.length ? parts : undefined, ...(o.bare === true ? { bare: true } : {}) } };
    }
    case "usage": {
      const collocations = list<UsageBlock["collocations"][number]>(o.collocations, (x, raw) => { const text = str(typeof raw === "string" ? raw : x.text, 120); return text ? { text, meaning: optStr(x.meaning, 160), example: optStr(x.example, 300) } : null; }, 5);
      const similar = list(o.similar, (x) => { const word = str(x.word, 80), diff = str(x.diff, 300); return word && diff ? { word, diff } : null; }, 4);
      if (!collocations.length && !similar.length) return { ok: false, error: "usage 没有内容" };
      return { ok: true, block: { type: "usage", title, collocations, similar, warn: optStr(o.warn, 200) } };
    }
    case "classical": {
      const sentence = str(o.sentence, 1500);
      if (!sentence) return { ok: false, error: "classical 缺少 sentence" };
      const seen = new Set<string>();
      const notes = list<ClassicalBlock["notes"][number]>(
        o.notes,
        (x) => {
          const text = str(x.text, 60), meaning = str(x.meaning, 200);
          if (!text || !meaning || seen.has(text) || !locatePart(sentence, text)) return null;
          seen.add(text);
          return { text, reading: optStr(x.reading, 60), meaning };
        },
        16
      );
      const translation = optStr(o.translation, 2000);
      if (!translation) return { ok: false, error: "classical 缺少 translation" };
      return { ok: true, block: { type: "classical", title, sentence, notes, translation } };
    }
    case "argument": {
      const claim = str(o.claim, 300);
      const reasons = list<ArgumentBlock["reasons"][number]>(o.reasons, (x, raw) => { const text = str(typeof raw === "string" ? raw : x.text, 300); return text ? { text, evidence: optStr(x.evidence, 300) } : null; }, 6);
      if (!claim || !reasons.length) return { ok: false, error: "argument 缺少 claim / reasons" };
      return { ok: true, block: { type: "argument", title, claim, against: optStr(o.against, 300), reasons } };
    }
    case "html": {
      const html = str(o.html, 30000);
      if (!html) return { ok: false, error: "html 为空" };
      const h = num(o.height);
      return { ok: true, block: { type: "html", title, html, height: h ? Math.min(900, Math.max(120, h)) : undefined } };
    }
    case "person": {
      const name = (v: unknown, max: number): string | undefined => {
        const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
        return s && [...s].length <= max && !/[〈〉<>]|:\/\/|www\.|^\/|^data:/i.test(s) ? s : undefined;
      };
      const seen = new Set<string>();
      const items = list<PersonItem>(
        o.items,
        (x) => {
          const said = name(x.said, 60);
          const full = name(x.name, 60) ?? said;
          if (!said || !full || seen.has(foldForMatch(full))) return null;
          seen.add(foldForMatch(full));
          const lang = typeof x.lang === "string" && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(x.lang.trim()) ? x.lang.trim() : undefined;
          return { said, name: full, alias: name(x.alias, 80), native: name(x.native, 80), lang, ...(x.image === true ? { image: true } : {}) };
        },
        PERSON_MAX
      );
      return items.length ? { ok: true, block: { type: "person", title, items, ...(o.noPic === true ? { noPic: true } : {}) } } : { ok: false, error: "person.items 没有可用的人物" };
    }
    case "entity": {
      const plain = (v: unknown, max: number): string | undefined => {
        const x = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
        return x && [...x].length <= max && !/[〈〉<>]|:\/\/|www\.|^data:/i.test(x) ? x : undefined;
      };
      const items = list<EntityItem>(
        o.items,
        (x) => {
          const name = plain(x.name, 80);
          const kind = ENTITY_KINDS.find((k) => k === x.kind);
          if (!name || !kind) return null;
          const same = (v: string | undefined, ...others: (string | undefined)[]) => (v && !others.some((w) => w && foldForMatch(w) === foldForMatch(v)) ? v : undefined);
          const kana = (v: string) => v.normalize("NFKC").replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)); // 片假名名称不必再注同音的平假名
          const label = same(plain(x.label, 80), name);
          const latin = kind === "taxon" ? plain(x.latin, 80) : undefined; // D465：学名只属于物种本身，加工品不列原料的学名
          const formula = plain(x.formula, 60);
          return {
            name, kind, label,
            lang: typeof x.lang === "string" && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(x.lang.trim()) ? x.lang.trim() : undefined,
            reading: kana(plain(x.reading, 80) ?? "") === kana(name) ? undefined : same(plain(x.reading, 80), name),
            formal: kind === "taxon" ? same(plain(x.formal, 60), name, label) : undefined,
            latin: latin && /^[A-Z][a-zë-]+(?: [×A-Za-zë.()-]+){0,5}$/.test(latin) ? same(latin, name) : undefined,
            formula: formula && /^[A-Z(\[][A-Za-z0-9₀-₉()[\]·.+\-−⁺⁻⁰-⁹,\s]*$/.test(formula) ? same(formula, name) : undefined,
            by: plain(x.by, 60), detail: plain(x.detail, 40), about: plain(x.about, 120),
            subject: plain(x.subject, 60) ?? label ?? name, alias: plain(x.alias, 80)
          };
        },
        ENTITY_MAX
      );
      return items.length ? { ok: true, block: { type: "entity", title, items, ...(o.noPic === true ? { noPic: true } : {}) } } : { ok: false, error: "entity.items 没有可用的对象" };
    }
    case "dict": {
      const items = list<DictWord>(o.items, (x) => {
        const word = str(x.word, 60), lang = str(x.lang, 12), gloss = str(x.gloss, 240);
        return word && lang && /^[a-z]{2,3}$/.test(lang) && gloss ? { word, lang, reading: optStr(x.reading, 120), gloss } : null;
      }, 8);
      return items.length ? { ok: true, block: { type: "dict", title, items } } : { ok: false, error: "dict.items 没有词" };
    }
    case "research": {
      const answer = str(o.answer, 1200);
      const sources = list<ResearchBlock["sources"][number]>(
        o.sources,
        (x) => { const url = str(x.url, 2000); return url && /^https?:\/\//i.test(url) ? { url, title: str(x.title, 120) ?? url, date: optStr(x.date, 40) } : null; },
        8
      );
      return answer && sources.length ? { ok: true, block: { type: "research", title, query: str(o.query, 160) ?? "", answer, sources } } : { ok: false, error: "research 缺少答案或来源" };
    }
    case "image": {
      if ("url" in o || "src" in o) return { ok: false, error: "image 不接受 URL 字段" };
      const subject = typeof o.subject === "string" ? o.subject.trim() : "";
      if (!subject) return { ok: false, error: "image 缺少 subject" };
      if (/[〈〉]/.test(subject)) return { ok: false, error: "image.subject 不接受占位符" };
      if (/:\/\/|www\.|^\/|^data:/i.test(subject)) return { ok: false, error: "image.subject 不接受 URL" };
      const kind = IMAGE_KINDS.find((k) => k === o.kind) ?? "object";
      const view = IMAGE_VIEWS.find((v) => v === o.view);
      return { ok: true, block: { type: "image", title, subject: subject.slice(0, 60).trimEnd(), kind, alias: optStr(o.alias, 80), view, caption: optStr(o.caption, 80) } };
    }
    default:
      return { ok: false, error: `未知组件类型：${String(o.type)}` };
  }
}

/** 一张名牌组件至多几人 */
export const PERSON_MAX = 4;
/** 一排实物卡至多几个；再多另起一排 */
export const ENTITY_MAX = 6;

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n+/g, " ");
const imageMarkdownText = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/[\\`*_\[\]<>~&]/g, "\\$&");

/** 组件 → Markdown（复制纯文本 / 插入制卡面板 / 就此制卡的材料）。Milkdown 与 Anki 均可直接接收 */
export function blockToMarkdown(b: UIBlock): string {
  const head = b.title ? `**${b.title}**\n\n` : "";
  switch (b.type) {
    case "formula": {
      const vars = b.vars?.length ? "\n\n" + b.vars.map((v) => `- $${v.symbol}$：${v.meaning}`).join("\n") : "";
      return `${head}$$\n${b.latex}\n$$${vars}`;
    }
    case "compare": {
      const h = `| 维度 | ${b.entities.map(cell).join(" | ")} |`;
      const sep = `| --- | ${b.entities.map(() => "---").join(" | ")} |`;
      const rows = b.rows.map((r) => `| ${cell(r.dimension)} | ${r.values.map(cell).join(" | ")} |`);
      return `${head}${[h, sep, ...rows].join("\n")}`;
    }
    case "chart": {
      const unit = b.unit ? `（${b.unit}）` : "";
      const h = `| 项目 | ${b.series.map((s) => cell(s.name || "数值") + unit).join(" | ")} |`;
      const sep = `| --- | ${b.series.map(() => "---").join(" | ")} |`;
      const rows = b.labels.map((l, i) => `| ${cell(l)} | ${b.series.map((s) => String(s.values[i])).join(" | ")} |`);
      const note = b.note ? `\n\n${b.note}` : "";
      return `${head}${[h, sep, ...rows].join("\n")}${note}`;
    }
    case "diagram":
      return head + diagramToMarkdown(b);
    case "steps":
      return `${head}${b.steps.map((s, i) => `${i + 1}. ${s.title}${s.detail ? `：${s.detail}` : ""}`).join("\n")}`;
    case "timeline":
      return `${head}${b.events.map((e) => `- **${e.time}** ${e.title}${e.detail ? `：${e.detail}` : ""}`).join("\n")}`;
    case "tree": {
      const walk = (n: TreeNode, d: number): string[] => [
        `${"  ".repeat(d)}- ${d === 0 ? `**${n.label}**` : n.label}${n.note ? `：${n.note}` : ""}`,
        ...(n.children ?? []).flatMap((c) => walk(c, d + 1))
      ];
      return `${head}${walk(b.root, 0).join("\n")}`;
    }
    case "quiz": {
      const opts = b.options.map((o, i) => `- ${QUIZ_LETTERS[i]}. ${o}${i === b.answer ? " ✓" : ""}`).join("\n");
      return `${head}${b.question}\n\n${opts}${b.explain ? `\n\n解析：${b.explain}` : ""}`;
    }
    case "speech":
      // v49.237 / D409 + v49.238 / D411：每项统一经 speechItemAudioMarkdown（与 SpeechStudio 制卡同一实现）
      return `${head}${b.items
        .map((i) => {
          const md = speechItemAudioMarkdown(i);
          return md ? `- ${md}` : `- ${i.text}`;
        })
        .join("\n")}`;
    case "glossary":
      return `${head}${b.terms.map((t) => `- **${t.term}**${t.alias ? `（${t.alias}）` : ""}：${t.def}`).join("\n")}`;
    case "analogy": {
      const rows = b.pairs.map((p) => `| ${cell(p.from)} | ${cell(p.to)} |`);
      return `${head}${[`| ${cell(b.source)} | ${cell(b.target)} |`, "| --- | --- |", ...rows].join("\n")}${b.limit ? `\n\n不适用之处：${b.limit}` : ""}`;
    }
    case "scale":
      return `${head}${b.items.map((i) => `- ${i.label}：${fmtSci(i.value)}${b.unit ? ` ${b.unit}` : ""}${i.note ? `（${i.note}）` : ""}`).join("\n")}`;
    case "examples":
      return `${head}${b.items.map((i) => `- ${i.kind === "counter" ? "反例" : "例"}：${i.text}${i.why ? `（${i.why}）` : ""}`).join("\n")}`;
    case "breakdown":
      return `${head}> ${b.sentence.replace(/\n+/g, " ")}\n\n${b.parts.map((p) => `- **${p.role}**：${p.text}${p.note ? ` —— ${p.note}` : ""}`).join("\n")}`;
    case "parse": {
      const groups = PARSE_KINDS.map((k) => {
        const rows = b.items.filter((i) => i.kind === k).map((i) => {
          const meta = [i.reading, i.pos].filter(Boolean).join(" · ");
          const extra = [i.rule && `接续：${i.rule}`, i.steps?.join(" → "), i.warn && `注意：${i.warn}`].filter(Boolean).join("；");
          return `- **${i.form ?? i.text}**${meta ? `（${meta}）` : ""}：${i.meaning}${extra ? `（${extra}）` : ""}`;
        });
        return rows.length ? `**${PARSE_KIND_LABEL[k]}**\n\n${rows.join("\n")}` : "";
      }).filter(Boolean);
      return `${head}> ${b.sentence.replace(/\n+/g, " ")}\n\n${b.gloss ? `${b.gloss}\n\n` : ""}${groups.join("\n\n")}`;
    }
    case "lexeme":
      return `${head}**${b.word}**${[b.form, b.reading, b.pos].filter(Boolean).length ? `（${[b.form, b.reading, b.pos].filter(Boolean).join(" · ")}）` : ""}\n\n${b.senses.map((s, i) => `${i + 1}. ${s.pos ? `*${s.pos}* ` : ""}${s.def}${s.here ? "（本文义）" : ""}`).join("\n")}${b.parts ? `\n\n构成：${b.parts.map((p) => `${p.text}（${p.meaning}）`).join(" + ")}` : ""}`;
    case "usage":
      return `${head}${[
        b.collocations.map((c) => `- **${c.text}**${c.meaning ? `：${c.meaning}` : ""}${c.example ? `（${c.example}）` : ""}`).join("\n"),
        b.similar.map((s) => `- 近义 **${s.word}**：${s.diff}`).join("\n"),
        b.warn ? `注意：${b.warn}` : ""
      ].filter(Boolean).join("\n\n")}`;
    case "classical":
      return `${head}> ${b.sentence.replace(/\n+/g, " ")}\n\n${b.notes.map((n) => `- **${n.text}**${n.reading ? `（${n.reading}）` : ""}：${n.meaning}`).join("\n")}\n\n今译：${b.translation}`;
    case "argument":
      return `${head}**主张**：${b.claim}${b.against ? `\n\n**反对**：${b.against}` : ""}\n\n${b.reasons.map((r, i) => `${i + 1}. ${r.text}${r.evidence ? `（${r.evidence}）` : ""}`).join("\n")}`;
    case "html":
      return `${head}\`\`\`html\n${b.html}\n\`\`\``;
    case "person":
      // 展平给制卡模型：译名后括注本名，不含链接
      return b.items.map((i) => { const own = i.native ?? i.alias; return own && own !== i.said ? `${i.said}（${own}）` : i.said; }).join("、");
    case "entity":
      return b.items.map((i) => {
        const extra = [i.reading, i.label, i.formal, i.latin && `*${i.latin}*`, i.formula, i.by, i.detail].filter(Boolean).join("，");
        return `**${i.name}**${extra ? `（${extra}）` : ""}${i.about ? `：${i.about}` : ""}`;
      }).join("\n\n");
    case "dict":
      return b.items.map((i) => `- **${i.word}**${i.reading ? `（${i.reading}）` : ""}：${i.gloss}`).join("\n");
    case "research":
      return `${b.answer}\n\n${b.sources.map((x, i) => `[${i + 1}] [${x.title.replace(/[[\]]/g, "")}](${x.url})${x.date ? `（${x.date}）` : ""}`).join("\n")}`;
    case "image":
      return `［配图：${imageMarkdownText(b.subject)}］`;
  }
}

/** 运行时图片 Markdown；缓存 URL 仅用于「复制 Markdown」，不得作为模型输入。 */
export function imageBlockToMarkdown(
  block: ImageBlock,
  resolved?: { src?: string; credit?: { author?: string; source: string; sourceUrl?: string } } | null,
  assetPath?: string
): string {
  const { author, source } = resolved?.credit ?? {};
  const src = resolved?.src;
  const localAsset = assetPath && /^bookasset:\/\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/.test(assetPath)
    ? assetPath
    : undefined;
  const cachedImage = src && /^nuiimg:\/\/g\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(src) ? src : undefined;
  const path = localAsset ?? cachedImage;
  if (!path) return blockToMarkdown(block) + (source ? `（来源：${imageMarkdownText(source)}）` : "");
  const credit = [author, source].filter((name): name is string => !!name).map(imageMarkdownText).join(" · ");
  return `![${imageMarkdownText(block.subject)}](${path})${credit ? `\n\n${credit}` : ""}`;
}

/** 渲染容错（D299 第四轮，实机 DeepSeek-V4.1-Flash）：弱模型常把组件写进 ```json / ```js / 无语言代码块，
 *  或单独一行写出组件 JSON。只要内容能通过 parseUIBlock，就改正为 ```nui；其余原样不动（含 ```nui / mermaid / 普通代码）。
 *  逐行扫描配对围栏（正则跨围栏匹配会把「上一个代码块的结尾」误当开头）。 */
export function normalizeComponentFences(markdown: string): string {
  const lines = String(markdown ?? "").split("\n");
  const out: string[] = [];
  const FIXABLE = new Set(["", "json", "json5", "js", "javascript"]);
  const asBlock = (body: string): string | null => {
    const t = body.trim();
    if (!t.startsWith("{") || !t.endsWith("}") || !/"type"\s*:/.test(t)) return null;
    return parseUIBlock(t).ok ? t : null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const open = /^(\s*)```\s*([A-Za-z0-9_-]*)\s*$/.exec(line);
    if (open) {
      const end = lines.findIndex((l, j) => j > i && /^\s*```\s*$/.test(l));
      if (end < 0) {
        out.push(...lines.slice(i)); // 未闭合（流式中途）：原样
        break;
      }
      const lang = open[2].toLowerCase();
      const body = lines.slice(i + 1, end).join("\n");
      const fixed = FIXABLE.has(lang) ? asBlock(body) : null;
      if (fixed) out.push(`${open[1]}\`\`\`nui`, fixed, `${open[1]}\`\`\``);
      else out.push(...lines.slice(i, end + 1));
      i = end;
      continue;
    }
    const bare = asBlock(line);
    if (bare) out.push("```nui", bare, "```");
    else out.push(line);
  }
  return out.join("\n");
}

/** AI 回答里的 mermaid 流程图统一竖向（v49.215 / D387）：解释面板横向空间有限，
 *  横向流程图会被等比缩放到文字无法辨认。提示词已要求 flowchart TD；这里兜住模型仍输出
 *  LR / RL（含已有回答与流式中途）的情况。只改 mermaid 围栏内顶层的 flowchart / graph 方向，
 *  不碰 nui 组件、普通代码块与卡片 / 日记等非 AI 展示面。 */
export function normalizeAiFlowDirection(markdown: string): string {
  let inMermaid = false;
  return String(markdown ?? "")
    .split("\n")
    .map((line) => {
      if (!inMermaid) {
        if (/^\s*```\s*mermaid\s*$/i.test(line)) inMermaid = true;
        return line;
      }
      if (/^\s*```\s*$/.test(line)) {
        inMermaid = false;
        return line;
      }
      const m = /^(\s*)(flowchart|graph)(\s+)(LR|RL)(\b.*)$/i.exec(line);
      return m ? `${m[1]}${m[2]}${m[3]}TD${m[5]}` : line;
    })
    .join("\n");
}

// ---------- 配图落位（确定性兜底） ----------
// 提示词只要求「插在它所说明的段落之后」，弱模型经常做不到（实机：肖像总落在回答最底部）。
// 这里在渲染前做一次确定性重排，不依赖模型自觉：每张配图移到「讲它的那段」之前（分别解释多个概念时各配各的位置），
// 同一处的多张合成一行。只按空行分段，不改写任何非 image 围栏。

/** 从围栏块体解析出 image 块（非 image / 解析失败 → null） */
function imageOf(body: string): ImageBlock | null {
  const t = body.trim();
  if (!t.startsWith("{")) return null;
  const r = parseUIBlock(t);
  return r.ok && r.block.type === "image" ? r.block : null;
}

/** 回答里是否已出现「标题行」（`#` / `**加粗**` 独占一行的短行）——肖像要插在它之后 */
function isHeadingLine(line: string): boolean {
  const t = line.trim();
  return /^#{1,6}\s+\S/.test(t) || /^\*\*[^*]{1,60}\*\*[：:]?$/.test(t);
}

/**
 * 配图落位：把 ```nui image 围栏移动到更合适的位置。
 * 以「空行」为段落边界切分；只移动独立成段的 image 围栏，与正文混排的保持原样，避免破坏结构。
 */
export function placeImages(markdown: string, opts: { keepPlace?: boolean } = {}): string {
  const src = String(markdown ?? "");
  if (!src.includes("```nui")) return src;
  const lines = src.split("\n");

  // 1) 按空行切段（围栏内部不切）
  type Seg = { fence: ImageBlock | null; lines: string[] };
  const segs: Seg[] = [];
  let cur: string[] = [];
  let inFence = false;
  const flush = () => {
    // 去掉段尾空行再入列
    while (cur.length && !cur[cur.length - 1].trim()) cur.pop();
    if (cur.length) {
      segs.push({ fence: null, lines: cur });
      cur = [];
    }
  };
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith("```")) inFence = !inFence;
    if (!inFence && !t && !cur.length) continue; // 连续空行
    if (!inFence && !t) {
      flush();
      continue;
    }
    cur.push(line);
    if (!inFence && t === "```") flush();
  }
  flush();
  if (!segs.length) return src;

  // 2) 标注 image 段（围栏段才可能是 image）
  for (const s of segs) {
    const first = s.lines[0]?.trim() ?? "";
    if (!/^```\s*nui\s*$/.test(first)) continue;
    const last = s.lines[s.lines.length - 1]?.trim() ?? "";
    if (last !== "```") continue; // 未闭合：不参与重排
    s.fence = imageOf(s.lines.slice(1, -1).join("\n"));
  }
  if (!segs.some((s) => s.fence)) return src;

  // 3) 每张配图插到「讲它的那段」之前：优先找以该对象开头的段落 / 列表项 / 标题（分别解释多个概念时的落点），
  //    其次找首次提到它的段落；标题独占的段则插在标题之后。找不到就留在原位。
  const keysOf = (b: ImageBlock): string[] => {
    const names = [b.subject, b.alias ?? ""];
    for (const n of [b.subject, b.alias ?? ""]) {
      const parts = n.split(/[·・•\s]+/).filter(Boolean);
      if (parts.length > 1) names.push(parts[parts.length - 1]);
    }
    return [...new Set(names.map(foldForMatch).filter((k) => [...k].length >= 2))];
  };
  const leadOf = (line: string) => foldForMatch(line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)、]\s*)*/, "").replace(/[*_「『“"（(\[]/g, "")).slice(0, 24);
  const images = segs.filter((s) => s.fence);
  const body = segs.filter((s) => !s.fence);
  const before = new Map<Seg, Seg[]>();
  const after = new Map<Seg, Seg[]>();
  const stay: Seg[] = [];
  for (const img of opts.keepPlace ? [] : images) {
    const keys = keysOf(img.fence!);
    const has = (t: string) => keys.some((k) => t.includes(k));
    const leads = (t: string) => keys.some((k) => t.startsWith(k));
    const target =
      body.find((s) => s.lines.some((l) => leads(leadOf(l)))) ??
      body.find((s) => has(foldForMatch(s.lines.join("\n"))));
    if (!target) {
      stay.push(img);
      continue;
    }
    const headingOnly = target.lines.every((l) => !l.trim() || isHeadingLine(l));
    const bucket = headingOnly ? after : before;
    bucket.set(target, [...(bucket.get(target) ?? []), img]);
  }
  const ordered: Seg[] = [];
  for (const s of segs) {
    if (s.fence) {
      if (opts.keepPlace || stay.includes(s)) ordered.push(s);
      continue;
    }
    ordered.push(...(before.get(s) ?? []), s, ...(after.get(s) ?? []));
  }

  // 4) 同一处的多张配图（紧邻）合成一行（仅渲染用；回答原文不变），等高并排，不加外框
  const merged: (Seg & { group?: ImageBlock[] })[] = [];
  for (const s of ordered) {
    const prev = merged[merged.length - 1];
    if (s.fence && prev?.fence) {
      const group = prev.group ?? [prev.fence];
      if (!group.some((b) => b.subject === s.fence!.subject)) group.push(s.fence);
      prev.group = group;
      continue;
    }
    merged.push(s);
  }
  for (const s of merged) {
    if (s.group && s.group.length > 1) s.lines = ["```nui", JSON.stringify({ type: GALLERY_TYPE, items: s.group.slice(0, 4) }), "```"];
  }
  return merged.map((s) => s.lines.join("\n")).join("\n\n");
}

/** 组图围栏（placeImages 合成，仅渲染用）的类型名 */
export const GALLERY_TYPE = "image-gallery";

/** 解析组图围栏：每项按 image 块校验；非组图 / 一项不剩 → null */
export function parseImageGallery(source: string): ImageBlock[] | null {
  const t = String(source ?? "").trim();
  if (!t.startsWith("{") || !t.includes(GALLERY_TYPE)) return null;
  try {
    const o = JSON.parse(t) as { type?: unknown; items?: unknown };
    if (o.type !== GALLERY_TYPE || !Array.isArray(o.items)) return null;
    const blocks = o.items
      .map((x) => parseUIBlock(JSON.stringify(x)))
      .flatMap((r) => (r.ok && r.block.type === "image" ? [r.block] : []));
    return blocks.length ? blocks : null;
  } catch {
    return null;
  }
}

// ---------- v49.291 / D464：实物卡合排 ----------
/** 相邻的实物卡合成一排；紧挨着同一个词的词条时，词条不再重复词头与发音。只用于渲染，回答原文不变 */
export function mergeEntities(markdown: string): string {
  const src = String(markdown ?? "");
  if (!src.includes('"entity"')) return src;
  type Part = { raw: string; block?: UIBlock };
  const parts: Part[] = [];
  let at = 0;
  for (const m of src.matchAll(/^```nui[^\n]*\n([\s\S]*?)\n```[ \t]*$/gm)) {
    parts.push({ raw: src.slice(at, m.index) });
    const r = parseUIBlock(m[1]);
    parts.push({ raw: m[0], block: r.ok ? r.block : undefined });
    at = m.index + m[0].length;
  }
  parts.push({ raw: src.slice(at) });
  const solid = parts.filter((p) => p.block || p.raw.trim());
  const out: Part[] = [];
  for (const p of solid) {
    const prev = out[out.length - 1]?.block;
    if (p.block?.type === "entity" && prev?.type === "entity" && prev.items.length + p.block.items.length <= ENTITY_MAX) {
      prev.items.push(...p.block.items.filter((i) => !prev.items.some((x) => foldForMatch(x.name) === foldForMatch(i.name))));
    } else out.push(p);
  }
  out.forEach((p, i) => {
    const b = p.block;
    if (b?.type !== "lexeme") return;
    const words = [b.word, b.form].filter(Boolean).map((w) => foldForMatch(w!));
    b.bare = [out[i - 1]?.block, out[i + 1]?.block].some((x) => x?.type === "entity" && x.items.some((e) => words.includes(foldForMatch(e.name)))) || undefined;
  });
  return out.map((p) => (p.block?.type === "entity" || (p.block?.type === "lexeme" && p.block.bare) ? "```nui\n" + JSON.stringify(p.block) + "\n```" : p.raw.trim())).join("\n\n");
}
/** 实物卡的朗读语言与地址 */
export function entitySpeech(item: EntityItem): { lang: string; href: string | null } {
  const lang = audioLangTag(item.lang, item.name);
  return { lang, href: buildNuispeakHref(lang, item.name) };
}

// ---------- v49.251 / D424：人物名牌落位 ----------

const bareText = (s: string) => foldForMatch(s).replace(/[\s\p{P}\p{S}]/gu, "");
/** said 必须取自选区 / 追问（同 parse）；由配图并入的不查 */
const groundPersons = (items: PersonItem[], source: string | undefined): PersonItem[] => {
  if (source === undefined) return items;
  const g = bareText(source);
  return items.filter((i) => i.image || (!!bareText(i.said) && g.includes(bareText(i.said))));
};
const personKeys = (i: PersonItem): string[] => [i.name, i.alias, i.native].map((n) => bareText(n ?? "")).filter((k) => k.length > 1);

/** 从 ```nui 围栏体取出人物：person 组件，或 image + kind:person */
function personsOf(body: string): PersonItem[] | null {
  const r = parseUIBlock(body.trim());
  if (!r.ok) return null;
  if (r.block.type === "person") return r.block.items;
  if (r.block.type === "image" && r.block.kind === "person") return [{ said: r.block.subject, name: r.block.subject, alias: r.block.alias, image: true }];
  return null;
}

/** 一段回答里会显示的人物（追问时用来避免重复出名牌） */
export function answerPersons(markdown: string | null | undefined, groundSource?: string): PersonItem[] {
  const out: PersonItem[] = [];
  for (const m of normalizeComponentFences(String(markdown ?? "")).matchAll(/```nui[^\n]*\n([\s\S]*?)```/g)) out.push(...groundPersons(personsOf(m[1]) ?? [], groundSource));
  return out;
}

/**
 * 同一回答里的人物（含模型仍按配图输出的人物）合成一块名牌，放在第一段正文之后。
 * 在取图之前就合并，避免肖像先出现、再消失。shown＝前面的回答已经出过的人；keepPlace＝不挪位置（简明解读的组件跟着原句走）。
 */
export function placePersons(markdown: string, opts: { groundSource?: string; shown?: readonly PersonItem[]; keepPlace?: boolean } = {}): string {
  const src = String(markdown ?? "");
  if (!/"person"/.test(src)) return src;
  const taken = new Set((opts.shown ?? []).flatMap(personKeys));
  const items: PersonItem[] = [];
  let at = -1;
  const rest = src.replace(/(^|\n)```nui[^\n]*\n([\s\S]*?)\n```(?=\n|$)/g, (whole, lead: string, body: string, offset: number) => {
    const found = personsOf(body);
    if (!found) return whole;
    if (at < 0) at = offset + lead.length;
    for (const i of groundPersons(found, opts.groundSource)) {
      const keys = personKeys(i);
      const same = items.find((x) => personKeys(x).some((k) => keys.includes(k)));
      if (same) {
        // 名牌的字段比配图全：以名牌为准
        if (same.image && !i.image) Object.assign(same, { image: undefined }, i);
        continue;
      }
      if (keys.some((k) => taken.has(k))) continue;
      items.push({ ...i });
    }
    return lead;
  });
  if (at < 0) return src;
  if (!items.length) return rest.replace(/\n{3,}/g, "\n\n");
  const fence = "```nui\n" + JSON.stringify({ type: "person", items: items.slice(0, PERSON_MAX) }) + "\n```";
  const join = (i: number) => [rest.slice(0, i).trimEnd(), fence, rest.slice(i).trimStart()].filter(Boolean).join("\n\n");
  if (opts.keepPlace) return join(at);
  // 第一段正文：跳过标题与代码块
  let pos = 0;
  let fenced = false;
  let body = false;
  for (const line of rest.split("\n")) {
    const t = line.trim();
    if (body && !t) break;
    if (t.startsWith("```")) {
      if (body) break;
      fenced = !fenced;
    } else if (!fenced && t && !isHeadingLine(line)) body = true;
    pos += line.length + 1;
  }
  return join(body ? Math.min(pos, rest.length) : at);
}

// ---------- v49.261 / D434：出现语句拆解时置顶 ----------
// 外语解释里语句拆解组件（原句与整句译文都在组件内）应紧接朗读台之后、位于 AI 输出最前面；
// 正文与其他组件按原顺序跟在后面。只在渲染前移动，回答原文、复制与制卡材料不变。
const PARSE_FENCE_OPEN = /^\s*```\s*([A-Za-z0-9_-]*)\s*$/;
const PARSE_FENCE_CLOSE = /^\s*```\s*$/;

/**
 * 把会显示的语句拆解围栏（能解析为 parse，且传入出处时通过 groundBlock 落地校验，与 GenUIBlock 同判据）
 * 移到回答最前面，多个按原顺序连续置顶；流式中途未闭合的围栏补齐结束行再移动。
 * 没有会显示的语句拆解时原样返回。
 */
export function placeParseFirst(markdown: string, ground?: string, groundSource?: string): string {
  const src = String(markdown ?? "");
  if (!/"type"\s*:\s*"parse"/.test(src)) return src;
  const lines = src.split("\n");
  const checked = ground !== undefined || groundSource !== undefined;
  const moved: Array<{ start: number; end: number; text: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (!PARSE_FENCE_OPEN.test(lines[i])) continue;
    const close = lines.findIndex((l, j) => j > i && PARSE_FENCE_CLOSE.test(l));
    const body = lines.slice(i + 1, close < 0 ? lines.length : close).join("\n").trim();
    if (body.startsWith("{") && /"type"\s*:\s*"parse"/.test(body)) {
      const r = parseUIBlock(body);
      // groundBlock 只在 ground 为字符串时才做落地校验；只传出处（groundSource）时以它补位，parse 分支仍读 groundSource
      if (r.ok && r.block.type === "parse" && (!checked || !!groundBlock(r.block, ground ?? groundSource, { groundSource }))) {
        const end = close < 0 ? lines.length : close + 1;
        moved.push({
          start: i,
          end,
          text: lines.slice(i, end).join("\n") + (close < 0 ? "\n```" : "")
        });
      }
    }
    i = close < 0 ? lines.length : close;
  }
  if (!moved.length) return src;
  const taken = new Set<number>();
  for (const m of moved) for (let k = m.start; k < m.end; k++) taken.add(k);
  const rest = lines.filter((_, idx) => !taken.has(idx));
  // 去掉移走围栏留下的多余空行（围栏内原样保留）
  const cleaned: string[] = [];
  let fenced = false;
  for (const line of rest) {
    if (!fenced && !line.trim() && (!cleaned.length || !cleaned[cleaned.length - 1].trim())) continue;
    cleaned.push(line);
    if (line.trim().startsWith("```")) fenced = !fenced;
  }
  while (cleaned.length && !cleaned[cleaned.length - 1].trim()) cleaned.pop();
  const top = moved.map((m) => m.text).join("\n\n");
  return cleaned.length ? `${top}\n\n${cleaned.join("\n")}` : top;
}

// ---------- D300：组件内容落地校验 ----------
// 根因：提示词里的组件目录给的是「完整可照抄的示范」，弱模型会把示范里的词条原样抄进回答（实机：选中一段与单位毫无关系的
// 叔本华译文，回答里却出现示范用的真实词条）。提示词侧已改为占位示范，这里再做确定性兜底：
// 「这个术语是什么」类组件（v49.240 / D413 起仅 glossary；原 pronounce 分支已随组件退役），词条必须真的出现在
// 本次材料（选区 / 追问 / 回答正文）里，否则不展示。组件自身的文字不算出处（先剥掉回答里的组件代码块，组件不能自证）。

/** 匹配用归一：兼容分解 → 去变音符 → 小写 → 折叠空白（Ångström ≈ Angstrom，全角 ≈ 半角） */
function foldForMatch(s: string): string {
  return String(s ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** 拼出落地校验用的出处文本：各段原文，回答里的组件代码块（含流式中途未闭合的）一律剥掉 */
export function groundingText(...parts: (string | null | undefined)[]): string {
  return parts
    .map((p) => normalizeComponentFences(String(p ?? "")).replace(/```nui[^\n]*\n[\s\S]*?(```|$)/g, " "))
    .join("\n");
}

export interface ImageGrounding {
  groundSource?: string;
}

/** 组件内容核对；不合格 → null（整块不展示） */
export function groundBlock(block: UIBlock, ground?: string, { groundSource }: ImageGrounding = {}): UIBlock | null {
  if (block.type === "image") {
    if (/[〈〉]/.test(JSON.stringify(block))) return null;
    if (groundSource === undefined) return ground === undefined ? block : null;
    // 所指对象由 AI 结合上下文判定（可用全名指代原文里的简称 / 片段），不再要求名称字面出现或命中本地候选；
    // 真实性由主进程的配图 Agent 核对（核对不过就不出图）。
    return block.subject.trim() ? block : null;
  }
  if (block.type === "person") {
    const items = groundPersons(block.items, groundSource ?? ground);
    return items.length ? { ...block, items } : null;
  }
  if (ground === undefined) return block;
  // D423：原句必须来自选区 / 追问本身（回答正文不算出处，模型不能自证）；忽略空白与标点差异
  if (block.type === "parse") {
    if (/〈[^〉\n]{1,40}〉/.test(JSON.stringify(block)) && !/〈/.test(groundSource ?? ground)) return null;
    const bare = (s: string) => foldForMatch(s).replace(/[\s\p{P}\p{S}]/gu, "");
    const key = bare(block.sentence);
    return key && bare(groundSource ?? ground).includes(key) ? block : null;
  }
  // 照抄了提示词示范的占位（〈…〉）——整块不展示
  if (/〈[^〉\n]{1,40}〉/.test(JSON.stringify(block))) return null;
  // D465：词典里的词同样必须来自选区或追问
  if (block.type === "dict") {
    const src = bareText(groundSource ?? ground);
    const items = block.items.filter((i) => bareText(i.word) && src.includes(bareText(i.word)));
    return items.length ? { ...block, items } : null;
  }
  // D452：词条的词、注释的原文必须来自选区本身
  if (block.type === "classical" || block.type === "lexeme") {
    const bare = (s: string) => foldForMatch(s).replace(/[\s\p{P}\p{S}]/gu, "");
    const src = bare(groundSource ?? ground);
    const key = bare(block.type === "lexeme" ? block.word : block.sentence);
    return key && src.includes(key) ? block : null;
  }
  const g = foldForMatch(ground);
  const has = (w?: string) => {
    const f = foldForMatch(w ?? "");
    return f.length > 0 && g.includes(f);
  };
  if (block.type === "glossary") {
    const terms = block.terms.filter((t) => has(t.term) || has(t.alias));
    return terms.length ? { ...block, terms } : null;
  }
  return block;
}

/** 把整段回答里的 nui 围栏替换为 Markdown 等价物（制卡材料、线程归档、导出用——避免把 JSON 喂给制卡模型） */
export function flattenNuiFences(markdown: string): string {
  return normalizeComponentFences(String(markdown ?? "").replace(FIXED_LAYOUT_MARK, "").trimStart()).replace(/```nui[^\n]*\n([\s\S]*?)```/g, (whole, body: string) => {
    const r = parseUIBlock(body);
    return r.ok ? blockToMarkdown(r.block) : whole;
  });
}
