// M7 词典 Provider 架构（v32，D31）——纯函数层，可被 esbuild 打包进 tests/m7.*.bundle.cjs
// 职责：DictionaryProvider 接口类型 + WordNormalizer + DictionaryManager（模式/优先级/超时/缓存/fallback）
//      + DictionaryEntry/ReadingContext 类型 + 四种单词卡快照组装（buildVocabDrafts）。
// 在线 HTTP 与本地文件 IO 在主进程 electron/dictStore.js 实现；本模块只保留可单元测试的纯逻辑，
// Manager 通过注入的 provider 对象工作（lookup(rawText, ctx)），因此 node 单测无需网络。
// i18n：仅用户可见的报错前缀走 t()（查询词/词典数据仍按原文入库；L420 的「超时」子串匹配
// 依赖 zh 报错原文，保持不译以免控制流分叉）。
import { segments } from "./segmenter";
import { deinflect, isKana, speechText, toHiragana } from "./jaInflect";
import { cueOf } from "./vocabFace";
import { BLANK, wrapAnswer, type AnswerSpec } from "./typedAnswer";
import { t } from "./i18n";
import type { CardDraft } from "./cards";
// v49.237 / D409：候选卡阶段即产出可播放的内联音频令牌（虚拟 nuispeak:，接受时由 materializeMedia 固化）
import { NUIDICT_AUDIO_RE, buildAudioMarkdown, buildNuispeakHref } from "./media/audioToken";

/** 词典语言码 → BCP-47 标签（与 dictClient.ttsLangTag 同口径的纯函数版，保持 dict.ts 可独立单测） */
export function dictLangTag(lang: string): string {
  const map: Record<string, string> = {
    en: "en-US", ja: "ja-JP", zh: "zh-CN", ko: "ko-KR", fr: "fr-FR",
    de: "de-DE", es: "es-ES", ru: "ru-RU", la: "it-IT"
  };
  const tag = String(lang ?? "").replace("_", "-");
  if (map[tag.toLowerCase()]) return map[tag.toLowerCase()];
  if (/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/i.test(tag)) return tag;
  return "en-US";
}

export type DictCapability =
  | "definition"
  | "pronunciation"
  | "audio"
  | "partOfSpeech"
  | "examples"
  | "synonyms"
  | "antonyms"
  | "etymology";

export type DictSourceMode = "local" | "online" | "auto";

export interface DictionaryEntry {
  /** 交给语音服务的文字（缺省由词形与读音决定） */
  speech?: string;
  word: string;
  reading?: string | null;
  pronunciation?: string | null;
  audio?: string | null;
  definitions: string[];
  partOfSpeech?: string[];
  examples?: string[];
  synonyms?: string[];
  antonyms?: string[];
  etymology?: string | null;
  source: string;
  language: string;
  normalizedWord: string;
  capabilities: DictCapability[];
  /** 释义由用户点选，全部写进卡片（缺省只取前两条） */
  allDefinitions?: boolean;
  /** D439：带译文与发音的例句、附图（本机词典提供） */
  exampleItems?: { text: string; tr?: string; audio?: string; /** 所属释义 */ def?: string }[];
  images?: { url: string; text: string }[];
}

export interface ReadingContext {
  documentId?: string | null;
  chapterId?: string | number | null;
  cfi?: string | null;
  pageIndex?: number | null;
  anchorText?: string | null;
  selectedText: string;
  /** 句中词形的读音（与原形不同时） */
  selectedReading?: string;
  /** 已定位好的挖空原句；缺省按 selectedText 首次出现处挖空 */
  cloze?: string | null;
  normalizedWord: string;
  sentence: string;
}

export interface DictLookupContext {
  title?: string;
  languageHint?: string;
  /** 选区所在句（Reader 侧 extractSentence 产物）——语言路由的句级信号 */
  sentence?: string;
  /** 书籍语言属性（library_items.lang）——语言路由的书籍级信号 */
  bookLanguage?: string;
  /** 选区自带的注音读音（PDF 振り仮名 / EPUB ruby）：汉字形查不到时按读音查，查到的词条缺读音时补上 */
  reading?: string;
}

export interface DictionaryProvider {
  id: string;
  kind: "local" | "online" | "user";
  languages: string[];
  capabilities: DictCapability[];
  supportsCaching: boolean;
  cacheTTLms: number;
  license: string;
  attributionRequired: boolean;
  attributionText?: string;
  lookup: (rawText: string, ctx?: DictLookupContext) => Promise<DictionaryEntry | null>;
}

export interface DictCache {
  get: (providerId: string, language: string, normalizedWord: string) => { entry: DictionaryEntry; fetchedAt: number } | null;
  set: (providerId: string, language: string, normalizedWord: string, entry: DictionaryEntry) => void;
}

export class InMemoryDictCache implements DictCache {
  private map = new Map<string, { entry: DictionaryEntry; fetchedAt: number }>();
  get(providerId: string, language: string, normalizedWord: string) {
    const v = this.map.get(`${providerId}\u0000${language}\u0000${normalizedWord}`);
    return v ?? null;
  }
  set(providerId: string, language: string, normalizedWord: string, entry: DictionaryEntry) {
    this.map.set(`${providerId}\u0000${language}\u0000${normalizedWord}`, { entry, fetchedAt: Date.now() });
  }
}

/** 规范化：NFKC + 去首尾空白与包围标点；ASCII 部分小写（专有名词回退由候选队列覆盖） */
export function normalizeWord(raw: string): string {
  let t = String(raw ?? "").normalize("NFKC").trim();
  t = t.replace(/^[\s"'“”‘’«»‹›〈〉《》\(\[\{【]+/u, "").replace(/[\s"'“”‘’«»‹›〈〉《》\)\]\}】.,;:!?，。；：！？、]+$/u, "");
  t = t.replace(/\s+/g, " ").trim();
  if (/^[\x00-\x7F]*$/.test(t)) t = t.toLowerCase();
  return t;
}

const EN_SUFFIX_RULES: [RegExp, (w: string) => string[]][] = [
  [/^(.*[^s])s$/, (w) => [w.slice(0, -1)]], // cats → cat（复数；running 误伤由 includes 兜底，见下）
  [/^(.*)ies$/, (w) => [`${w.slice(0, -3)}y`]], // studies → study
  [/^(.*[^aeiou])ed$/, (w) => [w.slice(0, -1), w.slice(0, -2)]], // walked → walk/walke
  [/^(.*[^aeiou])ing$/, (w) => [w.slice(0, -3), `${w.slice(0, -3)}e`]], // running → runn/rune
];

// 英文词形轻量还原：原形优先 + 常见双写/去 e 变体；保持确定性（同一输入同一队列）
export function englishStems(word: string): string[] {
  const out: string[] = [];
  const w = word.toLowerCase();
  if (/(.)\1ing$/.test(w)) {
    // running → run（双写辅音还原）
    out.push(w.replace(/(.)\1ing$/, "$1"));
  }
  for (const [re, fn] of EN_SUFFIX_RULES) {
    const m = w.match(re);
    if (m) for (const c of fn(w)) if (c && c !== w && !out.includes(c)) out.push(c);
  }
  if (w.endsWith("ing") && w.length > 5) {
    const stem = w.slice(0, -3);
    if (!out.includes(stem)) out.push(stem);
  }
  return out;
}

// v49.259 / D432：日语活用还原统一走 jaInflect（语句拆解与词典查词同一套规则、同一优先顺序）
const JA_STEM_MAX = 40;
export function japaneseStems(word: string): string[] {
  const out: string[] = [];
  const push = (w: string) => { if (w !== word && !out.includes(w)) out.push(w); };
  for (const { base } of deinflect(word).slice(0, JA_STEM_MAX)) {
    push(base);
    // 词典只收「勉強」不收「勉強する」；单字词干不适用
    if (base.length >= 4 && base.endsWith("する") && HAN_STEM.test(base.slice(0, -2))) push(base.slice(0, -2));
  }
  return out;
}
const HAN_STEM = /\p{Script=Han}/u;

/** 候选查询队列：规范形 → 英语词干 → 日语词干（去重保序，确定性）。
 *  纯大小写差异的原串不入队（moral/Moral 同词，重复查询只会让超时/错误翻倍——v32 修复）。 */
export function wordCandidates(raw: string): string[] {
  const base = normalizeWord(raw);
  if (!base) return [];
  const out = [base];
  const push = (c: string) => {
    const t = c.trim();
    if (t && !out.includes(t)) out.push(t);
  };
  for (const s of englishStems(base)) push(s);
  for (const s of japaneseStems(base)) push(s);
  // 保留非大小写差异的原串（含标点/空格差异或非拉丁文字的原始形）
  const rawTrim = String(raw ?? "").normalize("NFKC").trim();
  if (rawTrim && rawTrim.toLowerCase() !== base.toLowerCase()) push(rawTrim);
  return out;
}

/** 取词判定（纯本地）：1–3 token、去空白后 1–30 字；句子级长选区拒绝（走既有 AI 制卡） */
export function isVocabSelection(text: string): boolean {
  const t = String(text ?? "").normalize("NFKC").trim();
  if (!t) return false;
  const compact = t.replace(/\s/g, "");
  if (compact.length < 1 || compact.length > 30) return false;
  const tokens = t.split(/\s+/);
  if (tokens.length > 3) return false;
  // CJK 无空格长串视为词组（≤8 字才算词）
  if (tokens.length === 1 && /[\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/.test(t) && compact.length > 8) return false;
  return true;
}

const ABBREVIATION = /(?:^|[\s(“"])(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|Mt|Gen|Col|Lt|Sgt|Capt|Rev|vs|cf|al|No|Vol|Fig|Eq|Ch|pp?|e\.g|i\.e|approx|[A-Z])\.\s*$/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/** 换行是排版折行（PDF、文字识别）而不是分段 */
function softBreak(prev: string, next: string): boolean {
  const a = prev.trimEnd(), b = next.trimStart();
  if (!a || !b || /[.。！？!?…:：]["”’」』）)]*$/.test(a)) return false;
  if (/[a-z,;\-]$/.test(a) && /^[a-z(]/.test(b)) return true;
  if (a.length >= 40 && !CJK.test(a[a.length - 1])) return true;
  return a.length >= 15 && CJK.test(a[a.length - 1]) && CJK.test(b[0]);
}

/** D456：text 中 offset 处所在的句子。按位置取，不受同一个词多次出现影响。 */
export function sentenceAt(text: string, offset: number, lang?: string): string {
  const src = text.replace(/\r\n?|[\u2028\u2029\v]/g, (m) => (m.length === 2 ? " \n" : "\n")); // 等长替换，位置不变
  const at = Math.max(0, Math.min(offset, src.length - 1));
  let from = src.lastIndexOf("\n", at - 1) + 1;
  let to = src.indexOf("\n", at);
  if (to < 0) to = src.length;
  while (from > 0) {
    const p = src.lastIndexOf("\n", from - 2) + 1;
    if (!softBreak(src.slice(p, from - 1), src.slice(from, to))) break;
    from = p;
  }
  while (to < src.length) {
    const n = src.indexOf("\n", to + 1);
    const end = n < 0 ? src.length : n;
    if (!softBreak(src.slice(from, to), src.slice(to + 1, end))) break;
    to = end;
  }
  const block = src.slice(from, to);
  let out = "";
  let start = 0;
  for (const { segment, index } of segments(block, "sentence", lang)) {
    // 折行处与缩写点后不是句末
    if (out && !ABBREVIATION.test(out) && !/[^\n]\n$/.test(out)) { if (from + index > at) break; out = ""; }
    if (!out) start = index;
    out += segment;
  }
  if (out.length > 600) out = out.slice(Math.max(0, at - from - start - 200), at - from - start + 300); // 没有标点的长文本
  return out
    .replace(/([A-Za-z])-\s*\n\s*(?=[a-z])/g, "$1")
    .replace(/\s*\n\s*/g, (_m, i: number, s: string) => (CJK.test(s[i - 1] ?? "") ? "" : " "))
    .trim();
}

/** 从上下文中抽取含选中词的句子；at＝选中词在上下文中的位置（缺省取第一次出现）；找不到返回选中文本本身 */
export function extractSentence(contextText: string, selectedText: string, at?: number | null): string {
  const ctx = String(contextText ?? "");
  const sel = String(selectedText ?? "").trim();
  const idx = at != null && at >= 0 && at < ctx.length ? at : ctx.indexOf(sel);
  if (!sel || idx < 0) return sel;
  const s = sentenceAt(ctx, idx);
  return s.includes(sel) ? s : sel;
}

export interface VocabDraft {
  kind: PresetKind;
  cardType: "qa" | "cloze" | "typed";
  front: string;
  back: string;
  cloze?: string | null;
  /** v49.254 / D427：输入题的核对方式 */
  answerSpec?: AnswerSpec | null;
  contextPrefix: string;
  example: string | null;
}

/** 单词卡四形式（M7 勾选用）：kind 联合类型 + 全集 + 中文标签 */
// v49.254 / D427：后三种为输入题——看释义输入 / 听发音输入 / 在原句空位输入
export type VocabKind = "zh2foreign" | "foreign2zh" | "listening" | "cloze" | "spelling" | "dictation" | "clozeInput";
/** D439：按词典字段预制的其他卡片（组卡见 vocabPresets.ts / vocabAi.ts） */
export type PresetKind = VocabKind | "reading" | "exampleCloze" | "exampleInput" | "exampleMeaning" | "antonym" | "etymology" | "image" | "aiContrast" | "aiCollocation" | "aiScene";
export const VOCAB_KINDS: VocabKind[] = ["zh2foreign", "foreign2zh", "listening", "cloze", "spelling", "dictation", "clozeInput"];
export const VOCAB_KIND_LABEL: Record<VocabKind, string> = {
  zh2foreign: "中→外",
  foreign2zh: "外→中",
  listening: "听音",
  cloze: "原句挖空",
  spelling: "看释义输入",
  dictation: "听发音输入",
  clozeInput: "原句输入",
};

function escCloze(s: string): string {
  return s.replace(/[{}]/g, "");
}

/** 语言 → 规范前缀标签（R6 上下文前缀=领域/学科名，禁含答案内容词）；未知语言回退「词汇」 */
export function languageLabel(lang: string): string {
  const map: Record<string, string> = {
    en: "英语", ja: "日语", zh: "中文", ko: "韩语", fr: "法语",
    de: "德语", es: "西班牙语", ru: "俄语", la: "拉丁语",
  };
  return map[(lang || "").toLowerCase()] ?? "词汇";
}

/** D427：拼写核对默认不分大小写；德语名词大写属于拼写，要区分 */
export function spellingSpec(lang: string, inline = false): AnswerSpec {
  const ignoreCase = !/^de\b/i.test(lang || "");
  return { v: 1, kind: "text", ...(ignoreCase ? { ignoreCase } : {}), ...(inline ? { inline: true } : {}) };
}

/** D427：挖空文本 → 题面留 […]、答案取空里的原文（句中的实际词形）。不是恰好一个空则 null */
export function clozeToInput(cloze: string): { front: string; answer: string } | null {
  const holes = [...cloze.matchAll(/\{\{c\d+::(.*?)(?:::.*?)?\}\}/g)];
  if (holes.length !== 1 || !holes[0][1].trim()) return null;
  return { front: cloze.replace(holes[0][0], () => BLANK), answer: holes[0][1] };
}

const CLAUSE_END = /(?:[、，；：。！？!?;—―…\n]|(?<!\d)[,:–]|[,:–](?!\d)|\s-\s)+[」』”’）)"']*\s*/g;

/** D477：挖空句中考察词所在的一段（按逗号等切分），词以粗体标出。上下文太少时并入相邻段，先后再前；没有上下文 → null */
export function clozeClause(cloze: string, lang: string): { text: string; marked: string } | null {
  let plain = "";
  let at = 0;
  const holes: [number, number][] = [];
  for (const m of cloze.matchAll(/\{\{c\d+::(.*?)(?:::.*?)?\}\}/g)) {
    plain += cloze.slice(at, m.index);
    holes.push([plain.length, plain.length + m[1].length]);
    plain += m[1];
    at = m.index! + m[0].length;
  }
  if (!holes.length) return null;
  plain += cloze.slice(at);
  const cuts = [0, ...[...plain.matchAll(CLAUSE_END)].map((m) => m.index! + m[0].length).filter((x) => x < plain.length), plain.length];
  const first = holes[0][0];
  const last = holes[holes.length - 1][1];
  let a = cuts.filter((x) => x <= first).length - 1;
  let b = cuts.findIndex((x) => x >= last);
  const cjk = /^(?:ja|zh)\b/i.test(lang);
  const context = () => {
    let rest = "";
    let from = cuts[a];
    for (const [s, t] of holes) { rest += `${plain.slice(from, s)} `; from = t; }
    rest += plain.slice(from, cuts[b]);
    return (rest.match(cjk ? /[\p{L}\p{N}]/gu : /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu) ?? []).length;
  };
  while (context() < (cjk ? 3 : 2) && (b < cuts.length - 1 || a > 0)) {
    if (b < cuts.length - 1) b++;
    else a--;
  }
  if (!context()) return null;
  const tidy = (s: string) => s.trim().replace(/[\s、，；：,;:—―–-]+$/, "");
  let marked = "";
  let from = cuts[a];
  for (const [s, t] of holes) { marked += `${plain.slice(from, s)}**${plain.slice(s, t)}**`; from = t; }
  return { text: tidy(plain.slice(cuts[a], cuts[b])), marked: tidy(marked + plain.slice(from, cuts[b])) };
}

export interface SurfaceInfo {
  /** 句中的实际词形与它的读音 */
  surface: string;
  reading?: string;
  word: string;
  lang: string;
  /** 挖空后的原句；取不到真实上下文时为 null */
  cloze: string | null;
  label?: string;
}
const inflected = (i: SurfaceInfo) => !!i.surface.trim() && i.surface.trim().toLowerCase() !== i.word.trim().toLowerCase();

/** D477：空里是变形时，先给所在分句及其发音，再标明原形；变形不单独发音。只差大小写不算变形 */
export function surfaceNote(info: SurfaceInfo, back: string): string {
  if (!inflected(info)) return back;
  const clause = info.cloze ? clozeClause(info.cloze, info.lang) : null;
  const href = clause && [...clause.text].length <= 200 ? buildNuispeakHref(dictLangTag(info.lang), clause.text) : null;
  const line = clause ? [clause.marked, href ? buildAudioMarkdown("", href) : ""].filter(Boolean).join(" ") : "";
  return [line, `${info.label ?? "原形"}：${back}`].filter(Boolean).join("\n\n");
}

/** 挖空卡背面：句中的实际词形在最前，其余同 surfaceNote */
export function surfaceFirst(info: SurfaceInfo, back: string): string {
  if (!inflected(info)) return back;
  const s = info.surface.trim();
  return `**${s}**${info.reading && info.reading !== s ? `（${info.reading}）` : ""}\n\n${surfaceNote(info, back)}`;
}

/** 拼写提示语用的语言文字名（用户定稿句式「请回忆英文拼写」中的「英文」）：英语→英文…未知→外文 */
export function cueName(lang: string): string {
  const label = languageLabel(lang);
  if (label === "词汇") return "外文";
  return label === "中文" ? "中文" : label.replace(/语$/, "文");
}

/** 题头用的语言名；未知语言写「外语」 */
export function cueLang(lang: string): string {
  const label = languageLabel(lang);
  return label === "词汇" ? "外语" : label;
}

/** 音标规范包裹：无音标→""；已带 / 或 [ →原样；否则包 /…/（ECDICT 音标常为 'mɒrәl 裸串） */
export function fmtPhonetic(p: string | null | undefined): string {
  const t = String(p ?? "").trim();
  if (!t) return "";
  if (t.startsWith("/") || t.startsWith("[")) return t;
  return `/${t}/`;
}

/**
 * 单词卡快照组装（纯函数，D18 合规：每张独立卡，各自独立 FSRS 调度；落库时各自快照文本）。
 * 卡面模板：题头（contextPrefix，见 vocabFace.ts）写明语言与作答方向，题面只放内容本身；ECDICT pos 频次码「j:93/n:7」一律不入卡面：
 *   ① 释义 → 英语 front `<释义>` back `词（读法） /音标/`
 *   ② 英语 → 释义 front `<词>` back 读法 / 音标 + 空行 + 释义（front 不带读音——读音是回忆目标）
 *   ③ 听音 → 英语 · 释义 front 仅发音令牌（不泄露答案） back 同① + 空行释义
 *   ④ 原句挖空 front 原句挖空 + 空行 `（提示：<释义>）`——挖空答案不唯一，用词义锁定（调研结论：
 *      不引本地翻译引擎，词义即查词所得，纯本地零依赖；整句译文入可选池） back 同① + 空行释义；
 *      空里是变形时，先给句中词形与所在分句的发音，再标明原形（surfaceFirst，D477）
 * kinds：缺省=全部 4 种；传入子集则按全集顺序过滤（非法值忽略）。
 */
export function buildVocabDrafts(entry: DictionaryEntry, ctx: ReadingContext, kinds?: VocabKind[]): VocabDraft[] {
  const want = new Set<PresetKind>(
    (kinds ?? VOCAB_KINDS).filter((k): k is VocabKind => VOCAB_KINDS.includes(k))
  );
  const foreign = entry.word;
  // 日语词典常把假名放在音标字段：一律当作读音，不再写成 /たべる/，也不重复
  const kanaPron = entry.language === "ja" && !!entry.pronunciation && isKana(toHiragana(entry.pronunciation));
  const readingText = String(entry.reading || (kanaPron ? entry.pronunciation : "") || "").trim();
  const readingLine = readingText !== foreign ? readingText : "";
  const reading = readingLine ? `（${readingLine}）` : "";
  const phon = kanaPron ? "" : fmtPhonetic(entry.pronunciation);
  const zh = (entry.allDefinitions ? entry.definitions : entry.definitions.slice(0, 2)).join("；") || "(暂无释义)";
  const sentence = ctx.sentence || ctx.selectedText;
  const clozeText = sentence.includes(ctx.selectedText)
    ? sentence.replace(ctx.selectedText, `{{c1::${escCloze(ctx.selectedText)}}}`)
    : `…{{c1::${escCloze(ctx.selectedText)}}}…（${sentence}）`;
  const lang = cueLang(entry.language);
  const wordLine = `${foreign}${reading}${phon ? ` ${phon}` : ""}`;
  // v49.237 / D409：听音卡题面用无标签令牌（不泄露答案明文）；其余三卡在背面词头行后追加同一令牌
  const spoken = entry.speech ?? (entry.language === "ja" ? speechText(foreign, entry.reading || entry.pronunciation) : foreign);
  const npHref = buildNuispeakHref(dictLangTag(entry.language), spoken);
  // D438：本机词典自带真人发音时直接用它，落库时固化
  const recorded = entry.audio && NUIDICT_AUDIO_RE.test(entry.audio) ? entry.audio : null;
  const audioToken = recorded || npHref ? buildAudioMarkdown("", recorded || npHref!) : "";
  const withToken = (line: string) => [line, audioToken].filter(Boolean).join(" ");
  // D427：输入题的答案是第一段代码，读音 / 音标 / 发音 / 释义作为补充说明在核对后显示
  const sayLine = withToken([readingLine, phon].filter(Boolean).join(" "));
  const inSentence = sentence.trim() !== ctx.selectedText.trim() && sentence.includes(ctx.selectedText) ? clozeToInput(clozeText) : null;
  const surface: SurfaceInfo = { surface: ctx.selectedText, reading: ctx.selectedReading, word: foreign, lang: entry.language, cloze: ctx.cloze ?? (inSentence ? clozeText : null) };
  const all: VocabDraft[] = [
    {
      kind: "zh2foreign",
      cardType: "qa",
      front: zh,
      back: withToken(wordLine),
      cloze: null,
      contextPrefix: cueOf(lang, "form"),
      example: sentence,
    },
    {
      kind: "foreign2zh",
      cardType: "qa",
      front: foreign,
      // foreign2zh 的 front 不放令牌（发音是回忆目标）；读音、音标与令牌入背面首行
      back: [sayLine, zh].filter(Boolean).join("\n\n"),
      cloze: null,
      contextPrefix: cueOf(lang, "meaning"),
      example: sentence,
    },
    {
      kind: "listening",
      cardType: "qa",
      front: audioToken || "🔊",
      back: `${withToken(wordLine)}\n\n${zh}`,
      cloze: null,
      contextPrefix: cueOf(lang, "both", "word", true),
      example: sentence,
    },
    {
      kind: "cloze",
      cardType: "cloze",
      front: `${clozeText}\n\n（提示：${zh}）`,
      back: surfaceFirst(surface, `${withToken(wordLine)}\n\n${zh}`),
      cloze: clozeText,
      contextPrefix: cueOf(lang, "cloze"),
      example: sentence,
    },
    {
      kind: "spelling",
      cardType: "typed",
      front: zh,
      back: wrapAnswer(foreign, sayLine),
      answerSpec: spellingSpec(entry.language),
      cloze: null,
      contextPrefix: cueOf(lang, "form"),
      example: sentence,
    },
    ...(audioToken ? [{
      kind: "dictation" as const,
      cardType: "typed" as const,
      front: audioToken,
      back: wrapAnswer(foreign, [sayLine, zh].filter(Boolean).join("\n\n")),
      answerSpec: spellingSpec(entry.language),
      cloze: null,
      contextPrefix: cueOf(lang, "form", "word", true),
      example: sentence,
    }] : []),
    ...(inSentence ? [{
      kind: "clozeInput" as const,
      cardType: "typed" as const,
      front: `${inSentence.front}\n\n（提示：${zh}）`,
      back: wrapAnswer(inSentence.answer, inSentence.answer === foreign ? sayLine : surfaceNote(surface, withToken(wordLine))),
      answerSpec: spellingSpec(entry.language, true),
      cloze: null,
      contextPrefix: cueOf(lang, "cloze"),
      example: sentence,
    }] : []),
  ];
  return all.filter((d) => want.has(d.kind));
}

/** 词典候选卡交给 CardSuggestions 的只读投影（候选组件复用 AI 制卡的 CardDraft 形状）。 */
export function vocabDraftToCardDraft(draft: VocabDraft): CardDraft {
  return {
    cardType: draft.cardType,
    contextPrefix: draft.contextPrefix,
    front: draft.front,
    back: draft.back,
    cloze: draft.cloze ?? null,
    answerSpec: draft.answerSpec ?? null,
  };
}

/** CardSuggestions 的编辑回写只修改当前张的题面／答案，不改变草稿形式。 */
export function editVocabDraft(draft: VocabDraft, patch: Partial<CardDraft>): VocabDraft {
  return {
    ...draft,
    ...(patch.front !== undefined ? { front: patch.front } : {}),
    ...(patch.back !== undefined ? { back: patch.back } : {}),
    ...(patch.cloze !== undefined ? { cloze: patch.cloze } : {}),
  };
}

/**
 * v49.241 / D414：词典四卡 → 候选卡草稿（朗读台「词典四卡」用；模板与快照口径同词典面板）。
 * 每张各自携带 dictJson 快照（kind/kinds），接受后沿用词典卡的听音按钮 / 自动发音等既有分流。
 */
export function buildVocabCardDrafts(entry: DictionaryEntry, ctx: ReadingContext, opts: { sourceTitle?: string | null } = {}): CardDraft[] {
  const snapshotAt = Date.now();
  const title = String(opts.sourceTitle ?? "").trim() || entry.source;
  return buildVocabDrafts(entry, ctx).map((v) => ({
    ...vocabDraftToCardDraft(v),
    domain: ["8"],
    example: v.example,
    sourceRef: { title },
    prioritySuggestion: 50,
    dictJson: {
      providerId: entry.source,
      word: entry.word,
      ...(entry.speech ? { speech: entry.speech } : {}),
      normalizedWord: entry.normalizedWord,
      language: entry.language,
      audio: entry.audio ?? null,
      kind: v.kind,
      kinds: [v.kind],
      snapshotAt
    }
  }));
}

export interface DictLookupResult {
  entry: DictionaryEntry;
  providerId: string;
  fromCache: boolean;
}

function isFresh(cache: DictCache, provider: DictionaryProvider, language: string, word: string): DictLookupResult | null {
  if (!provider.supportsCaching) return null;
  const hit = cache.get(provider.id, language, word);
  if (!hit) return null;
  if (Date.now() - hit.fetchedAt > provider.cacheTTLms) return null;
  return { entry: hit.entry, providerId: provider.id, fromCache: true };
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      p,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`词典查询超时（${ms}ms）`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * DictionaryManager：local / online / auto 三档；auto=优先在线，失败/超时/无结果回落本地（v32 口径）。
 * 缓存写入遵守 supportsCaching；错误归一为 {providerId, message} 列表（调用方展示重试/切本地）。
 */
export class DictionaryManager {
  mode: DictSourceMode;
  providers: DictionaryProvider[];
  cache: DictCache;
  timeoutMs: number;
  errors: { providerId: string; message: string }[] = [];

  constructor(opts: { mode?: DictSourceMode; providers?: DictionaryProvider[]; cache?: DictCache; timeoutMs?: number } = {}) {
    this.mode = opts.mode ?? "auto";
    this.providers = opts.providers ?? [];
    this.cache = opts.cache ?? new InMemoryDictCache();
    this.timeoutMs = opts.timeoutMs ?? 12000;
  }

  orderedProviders(language?: string): DictionaryProvider[] {
    const byKind = (k: "online" | "other") => this.providers.filter((p) => (k === "online" ? p.kind === "online" : p.kind !== "online"));
    // 在线 Provider 按语言路由：Jisho 类日语源不再为英文词白跑（404 噪音）——v32 修复
    const langOk = (p: DictionaryProvider) => !language || p.languages.length === 0 || p.languages.includes(language);
    if (this.mode === "local") return byKind("other");
    if (this.mode === "online") return byKind("online").filter(langOk);
    // auto：在线优先（语言匹配者），其次本地/用户导入
    return [...byKind("online").filter(langOk), ...byKind("other")];
  }

  async lookup(rawText: string, ctx: DictLookupContext = {}): Promise<DictLookupResult> {
    this.errors = [];
    const candidates = wordCandidates(rawText);
    const knownReading = String(ctx.reading ?? "").trim();
    if (knownReading && candidates.length && !candidates.includes(knownReading)) candidates.push(knownReading);
    if (candidates.length === 0) throw new Error(t("未输入可查询的单词"));
    // v38 D35：语言路由五级链；解析结果统一下发（Provider 内缓存键/语言标签与判定一致）
    const language = resolveLookupLanguage({
      word: candidates[0],
      sentence: ctx.sentence,
      bookLanguage: ctx.bookLanguage,
      manualHint: ctx.languageHint,
    });
    const providerCtx: DictLookupContext = { ...ctx, languageHint: language };
    for (const provider of this.orderedProviders(language)) {
      for (const cand of candidates) {
        const cached = isFresh(this.cache, provider, language, cand);
        if (cached) return cached;
        try {
          const entry = await withTimeout(provider.lookup(cand, providerCtx), this.timeoutMs);
          if (!entry) continue;
          const full: DictionaryEntry = { ...entry, normalizedWord: cand, language: entry.language || language };
          // D441：日语词只在中文词典里命中时，不采用它的拼音，也不当成中文词
          if (language === "ja" && (full.language === "zh" || (entry as LocalHit).sourceLanguage === "zh")) {
            full.language = "ja";
            if (/\p{Script=Han}/u.test(full.word) && !isKana(toHiragana(full.pronunciation ?? ""))) full.pronunciation = null;
          }
          if (knownReading && !full.reading) full.reading = knownReading;
          if (provider.supportsCaching) this.cache.set(provider.id, full.language, cand, full);
          return { entry: full, providerId: provider.id, fromCache: false };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.errors.push({ providerId: provider.id, message: msg });
          // 网络级超时 → 该 Provider 本轮剩余候选不再重试（12s × N 候选曾把回退拖到半分钟——v32 修复）
          if (msg.includes("超时")) break;
        }
      }
    }
    const detail = this.errors.length ? `（${this.errors.map((e) => `${e.providerId}: ${e.message}`).join("；")}）` : "";
    throw new Error(`${t("未找到释义")}${detail}`);
  }
}

// 日语确定性信号：假名（平/片/半角片名 extending block）+ 々（U+3005 叠字）+ 〆（U+3006）。
// 中文文本不会出现假名；纯汉字串（如日语「山」）无法从字面区分中日，交给 resolveLookupLanguage 的上级信号。
const JA_SIGNAL_RE = /[\u3040-\u30ff\u3005\u3006]/;

function hasJapaneseSignal(text: string | null | undefined): boolean {
  return JA_SIGNAL_RE.test(String(text ?? ""));
}

/** 字面语言判定（词内 + 句级信号，v38 D35）：
 *  词含假名/日文记号 → ja；否则句含假名（选区所在句几乎必含假名才算日语句子）→ ja；
 *  再走原规则（汉字→zh、谚文→ko、兜底 en）。 */
export function guessLanguage(word: string, sentence?: string | null): string {
  if (hasJapaneseSignal(word)) return "ja";
  if (hasJapaneseSignal(sentence)) return "ja";
  if (/[\u4e00-\u9fa5]/.test(word)) return "zh";
  if (/[\uac00-\ud7af]/.test(word)) return "ko";
  return "en";
}

/** 正文以日语为主（或日外对照）：假名不少于汉字的一成；中文书里零星引用的日语不算 */
export function mostlyJapanese(text: string): boolean {
  const kana = text.match(/[\u3040-\u30ff]/g)?.length ?? 0;
  return kana >= 10 && kana * 10 >= (text.match(/[\u4e00-\u9fff]/g)?.length ?? 0);
}

export interface LookupLanguageInput {
  word: string;
  sentence?: string | null;
  bookLanguage?: string | null;
  manualHint?: string | null;
}

/** D35 查词语言路由优先级链（高→低）：面板手动切换 > 词内假名/日文记号 > 句中假名 > 书籍语言属性 > 字面正则兜底。
 *  manualHint="auto"（或空）视为未手动选择；越局部的信号越可信，书籍语言只兜住无假名信号的字面歧义。 */
export function resolveLookupLanguage(input: LookupLanguageInput): string {
  const hint = String(input.manualHint ?? "").trim().toLowerCase();
  if (hint && hint !== "auto") return hint;
  if (hasJapaneseSignal(input.word)) return "ja";
  if (hasJapaneseSignal(input.sentence)) return "ja";
  const book = String(input.bookLanguage ?? "").trim().toLowerCase();
  if (book) return book;
  return guessLanguage(input.word);
}

export interface LocalHit extends DictionaryEntry {
  /** 命中来源的词典语言（dict_sources.lang；StarDict/DSL 手动导入等未知来源为空） */
  sourceLanguage?: string;
  /** 该词头的全部读音（D433；仅日语本地词典有，旧导入的词典为空） */
  readings?: string[];
}

/** 本地多来源命中同一词头时的语言优先（v38 D35）：sourceLanguage 精确匹配 > 未知语言（空）> 原序。
 *  例：日语词「山」在 JMDict（ja）与 CC-CEDICT（zh）同时命中时优先 JMDict，不再受入库顺序摆布。 */
export function pickLocalHit(hits: LocalHit[], language?: string | null): LocalHit | null {
  if (!hits.length) return null;
  const lang = String(language ?? "").trim().toLowerCase();
  if (lang) {
    const exact = hits.find((h) => String(h.sourceLanguage ?? "").trim().toLowerCase() === lang);
    if (exact) return exact;
  }
  return hits.find((h) => !String(h.sourceLanguage ?? "").trim()) ?? hits[0];
}

/** 下载目录条目档位：download=可一键下载并建索引；importOnly=仅本地导入；parked=后续批次；onlineOnly=仅在线 */
export type DictSuitable = "download" | "importOnly" | "parked" | "onlineOnly";
