// v49.250 / D423：外语说法的读音与发音语种（设计 docs/design/SENTENCE-PARSE-D423.md 决策 13）。
// 发音由软件生成地址、随时可用；读音先查本地词典，查不到时由用户点按才请求 AI。
import { isVocabSelection, normalizeWord, type DictionaryEntry } from "../dict";
import { baseLangOf, detectLang, isForeignSpeakable } from "../tts/accents";

const HAN = /\p{Script=Han}/u;
const KANA = /[\u3040-\u30ff]/;
const LATIN = /\p{Script=Latin}/u;
const CJK_LANGS = new Set(["ja", "zh", "ko"]);
/** 与 buildNuispeakHref 的上限一致：再长的选区走朗读台 */
const SPEAK_MAX = 200;
const EDGE = /^[\s「『（(“"'、，。．.…〜～:：;；]+|[\s」』）)”"'、，。…〜～,;:：；]+$/gu;

export interface SelectionOrigin {
  /** 选区所在元素自带的语言 */
  attr?: string | null;
  /** 选区位于「」『』内 */
  quoted?: boolean;
  /** 选区原文（材料） */
  source?: string | null;
}

/** 选中的文字该用哪种语言读；是母语说明、或无法判断时返回 null */
export function selectionSpeech(raw: string, o: SelectionOrigin, natives: readonly string[]): { text: string; lang: string } | null {
  const text = String(raw ?? "").replace(/\s+/g, " ").replace(EDGE, "");
  if (!/\p{L}/u.test(text) || Array.from(text).length > SPEAK_MAX) return null;
  if (o.attr) return { text, lang: o.attr };
  const native = new Set(natives.map(baseLangOf));
  const source = String(o.source ?? "").replace(/\s+/g, " ");
  const material = isForeignSpeakable(source.slice(0, 6000), natives) ? detectLang(source) : null;
  const own = isForeignSpeakable(text, natives) ? detectLang(text) : null;
  const fits = !!material && fitsScript(text, material);
  if (source.includes(text)) return fits ? { text, lang: material! } : own ? { text, lang: own } : null;
  // 混有引号 / 中文标点的片段是说明文字，不是外语原文
  if (/[「」『』“”，。；：]/u.test(text)) return null;
  const likeNative = HAN.test(text) && !KANA.test(text) ? native.has("zh") || native.has("ja") : LATIN.test(text) && [...native].some((l) => !CJK_LANGS.has(l));
  if (fits && (o.quoted || !likeNative)) return { text, lang: material! };
  return own && !likeNative ? { text, lang: own } : null;
}

function fitsScript(text: string, lang: string): boolean {
  if (lang === "ja") return KANA.test(text) || HAN.test(text);
  if (lang === "zh") return HAN.test(text) && !KANA.test(text);
  if (detectLang(text) === lang) return true;
  // 短词识别不出具体语种时跟随材料（如法语材料里的 chose）
  return LATIN.test(text) && !HAN.test(text) && !KANA.test(text) && /^(?:en|fr|de|es|pt|it|nl|id|tr|pl|sv|vi)$/.test(lang);
}

const kana = (x: string) => x.normalize("NFKC").replace(/[\s・.-]/g, "").replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 读音只是把词形重复一遍（纯假名词）时不显示 */
export function usefulReading(text: string, reading?: string | null): string | undefined {
  const r = String(reading ?? "").trim();
  return r && kana(r) !== kana(text) ? r : undefined;
}

/** 日语看有没有汉字；中文总要；其余语言只有单词与短词组才标音标 */
export function needsReading(text: string, lang: string): boolean {
  const base = baseLangOf(lang);
  if (base === "ja") return HAN.test(text);
  return base === "zh" || isVocabSelection(text);
}

export interface Reading {
  reading: string;
  /** 词典按原形命中（如 食べました → 食べる） */
  lemma?: string;
  from: "dict" | "ai";
}

type Lookup = (text: string, ctx: { languageHint: string; sentence?: string }) => Promise<{ entry: DictionaryEntry }>;

/** 本地词典读音；未收录、语种不符或没有读音时返回 null */
export async function dictReading(text: string, lang: string, sentence?: string, lookup?: Lookup): Promise<Reading | null> {
  if (!needsReading(text, lang) || !isVocabSelection(text)) return null;
  const base = baseLangOf(lang);
  try {
    const find = lookup ?? (await localLookup());
    const { entry } = await find(text, { languageHint: base, sentence });
    if (baseLangOf(entry.language) !== base) return null;
    const reading = ((base === "ja" || base === "zh" ? entry.reading : null) || entry.pronunciation || entry.reading || "").trim();
    if (!reading) return null;
    const same = normalizeWord(entry.word) === normalizeWord(text);
    return { reading, from: "dict", ...(same ? {} : { lemma: entry.word }) };
  } catch {
    return null; // 未收录 / 未装词典
  }
}

async function localLookup(): Promise<Lookup> {
  const { buildManager } = await import("../dictClient");
  return (text, ctx) => buildManager("local").lookup(text, ctx);
}

export function readingMessages(text: string, lang: string, sentence?: string): { role: "system" | "user"; content: string }[] {
  const base = baseLangOf(lang);
  const form = base === "ja" ? "平假名（片假名词保留片假名）" : base === "zh" ? "带声调的汉语拼音" : "国际音标";
  return [
    { role: "system", content: `给出一段外语文字的读音，写成${form}。只输出读音本身，不要解释、不要引号、不要重复原文。多音字按所在句子判断。` },
    { role: "user", content: `【语言】${lang}\n【文字】${text}${sentence && sentence !== text ? `\n【所在句子】${sentence.slice(0, 400)}` : ""}` }
  ];
}

/** AI 返回的读音须是该语言的注音写法，否则拒绝 */
export function parseReadingAnswer(answer: string, lang: string): string | null {
  const r = String(answer ?? "").trim().split(/\r?\n/)[0].replace(EDGE, "").trim();
  if (!r || r.length > 400 || HAN.test(r)) return null;
  const base = baseLangOf(lang);
  return (base === "ja" ? KANA.test(r) : LATIN.test(r) || /\p{L}/u.test(r)) ? r : null;
}

const aiCache = new Map<string, string>();
const AI_CACHE_MAX = 200;
const aiKey = (text: string, lang: string, sentence?: string) => [baseLangOf(lang), text, sentence ?? ""].join("\u0000");
export const cachedAiReading = (text: string, lang: string, sentence?: string) => aiCache.get(aiKey(text, lang, sentence));

export async function askReading(text: string, lang: string, sentence?: string): Promise<string | null> {
  const key = aiKey(text, lang, sentence);
  const hit = aiCache.get(key);
  if (hit) return hit;
  const { aiGateway } = await import("../ai");
  const reading = parseReadingAnswer(await aiGateway.chat(readingMessages(text, lang, sentence), undefined, 0, undefined, undefined, "explain"), lang);
  if (!reading) return null;
  aiCache.set(key, reading);
  if (aiCache.size > AI_CACHE_MAX) aiCache.delete(aiCache.keys().next().value as string);
  return reading;
}
