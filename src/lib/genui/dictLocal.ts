// v49.292 / D465：AI 解释里的词典组件——内容全部取自本机词典，不经 AI、不联网。
// 这里只管：哪些词该查、用什么语言查、查到的内容怎样交给主笔。显示见 DictView.tsx，字段沿用「词典与查词」的设置。
import { isVocabSelection, normalizeWord, wordCandidates, type LocalHit } from "../dict";
import { buildManager, type MdictHit } from "../dictClient";
import { asJapanese, entryToHit } from "../dictParts";
import { getLocale } from "../i18n";
import { segments } from "../segmenter";
import { baseLangOf, detectLang } from "../tts/accents";
import type { DictBlock, DictWord } from "./spec";

export const DICT_WORDS_MAX = 8;
const KANA = /[\u3040-\u30ff]/, HAN = /\p{Script=Han}/u, LATIN = /\p{Script=Latin}/u;
const CJK = new Set(["zh", "ja", "ko"]);

/** 词的语言：先看词本身，纯汉字与拉丁字母的词再看所在材料 */
export function wordLang(word: string, around = ""): string {
  if (HAN.test(word) && !KANA.test(word)) return KANA.test(around) ? "ja" : "zh";
  if (!LATIN.test(word)) return baseLangOf(detectLang(word));
  // 短词判断不出语种：材料里有成句的拉丁文字时跟随它，否则按英语
  const latin = (around.match(/[\p{Script=Latin}'’-]+/gu) ?? []).join(" ");
  return latin.split(" ").length >= 4 ? baseLangOf(detectLang(latin)) : "en";
}
const isForeign = (lang: string) => lang !== baseLangOf(getLocale());

const TTL = 60_000;
const cache = new Map<string, { at: number; hits?: MdictHit[]; job: Promise<MdictHit[]> }>();
const keyOf = (word: string, lang: string) => `${lang}\u0000${normalizeWord(word)}`;
/** 刚查过的直接取用，免得组件先闪一下 */
export const cachedHits = (word: string, lang: string): MdictHit[] | undefined => {
  const c = cache.get(keyOf(word, lang));
  return c && Date.now() - c.at < TTL ? c.hits : undefined;
};

/** 本机词典里的词条；同语言的词典在前。别的语言的词典里碰巧同形的词不算（如日语「手紙」不取汉语「手纸」） */
export function lookupHits(word: string, lang: string): Promise<MdictHit[]> {
  const key = keyOf(word, lang);
  const old = cache.get(key);
  if (old && Date.now() - old.at < TTL) return old.job;
  const job = (async () => {
    const words = [...new Set([word.trim(), ...wordCandidates(word)])];
    const [own, plain] = await Promise.all([
      Promise.resolve(window.dictAPI?.search?.(words) ?? []).catch(() => [] as MdictHit[]),
      buildManager("local").lookup(word, { languageHint: lang }).then((r) => r.entry as LocalHit, () => null)
    ]);
    const fits = (h: MdictHit) => !h.lang || baseLangOf(h.lang) === lang || (lang === "ja" ? h.entries.some((e) => KANA.test(e.reading) || !!e.ja) : !CJK.has(lang) && !CJK.has(baseLangOf(h.lang)) && lang === "en");
    const hits = own.filter((h) => h.entries.length && fits(h)).sort((a, b) => Number(baseLangOf(b.lang) === lang) - Number(baseLangOf(a.lang) === lang));
    const from = baseLangOf(plain?.sourceLanguage || plain?.language || lang);
    if (plain && from === lang && !hits.some((h) => h.name === plain.source)) hits.push(entryToHit(plain));
    return lang === "ja" ? hits.map((h) => ({ ...h, entries: h.entries.map(asJapanese) })) : hits;
  })();
  const entry: { at: number; hits?: MdictHit[]; job: Promise<MdictHit[]> } = { at: Date.now(), job };
  cache.set(key, entry);
  if (cache.size > 100) cache.delete(cache.keys().next().value as string);
  void job.then((hits) => { entry.hits = hits; }, () => cache.delete(key));
  return job;
}

async function find(word: string, lang: string): Promise<DictWord | null> {
  const hits = await lookupHits(word, lang).catch(() => []);
  const e = hits[0]?.entries[0];
  if (!e) return null;
  const defs = e.items.filter((i) => i.t === "def").slice(0, 3).map((i) => [i.text, i.tr].filter(Boolean).join(" ")).join("；");
  return defs ? { word, lang, reading: e.reading || e.phons[0] || undefined, gloss: defs.replace(/\s+/g, " ").slice(0, 240) } : null;
}

/** 按给定的词逐个查，保持原顺序；found 为查到的，missing 为没有收录的 */
export async function lookupWords(words: readonly string[], around: string): Promise<{ found: DictWord[]; missing: string[] }> {
  const list = [...new Map(words.map((w) => [normalizeWord(w), w.trim()])).entries()].filter(([k]) => k).slice(0, DICT_WORDS_MAX).map(([, w]) => w);
  const got = await Promise.all(list.map((w) => find(w, wordLang(w, around))));
  return { found: got.filter((x): x is DictWord => !!x), missing: list.filter((_, i) => !got[i]) };
}

const LATIN_FUNCTION = new Set("a an the of to in on at by for with from and or as is are be was were it its up out off".split(" "));
/** 以这些词开头的短选区是小句，不是词组 */
const LATIN_SUBJECT = /^(?:i|you|he|she|it|we|they|this|that|there|who|what|let's|i'm|it's)\b/i;
const JA_CLAUSE = new Set(["が", "を", "は", "に", "も", "で", "へ"]);

/** 外语词组拆成其中的实词；看起来是句子时返回空数组 */
export function phraseWords(text: string, lang: string): string[] {
  const t = text.trim();
  if (lang === "ja" || lang === "zh") {
    const parts = [...segments(t, "word", lang)].filter((s) => s.isWordLike).map((s) => s.segment);
    if (lang === "ja" && parts.some((p) => JA_CLAUSE.has(p))) return [];
    return parts.filter((p) => HAN.test(p) || [...p].length > 2);
  }
  if (LATIN_SUBJECT.test(t)) return [];
  const parts = t.split(/[\s/]+/).filter((p) => /\p{L}/u.test(p));
  return parts.filter((p) => !LATIN_FUNCTION.has(p.toLowerCase()));
}

/** 选中的就是词或词组：立即查。整个查不到时，外语词组改查其中各词；母语的整体查不到就不显示 */
export async function lookupSelection(text: string, around: string): Promise<DictWord[]> {
  const t = text.trim();
  if (!isVocabSelection(t) || /[。！？!?；;\n]|[^.]\.$/.test(t)) return [];
  const lang = wordLang(t, around);
  const whole = await find(t, lang);
  if (whole) return [whole];
  if (!isForeign(lang)) return [];
  const parts = phraseWords(t, lang);
  return parts.length > 1 ? (await lookupWords(parts, lang === "ja" ? `${around}の` : around)).found : [];
}

export const dictFence = (words: DictWord[]) => "```nui\n" + JSON.stringify({ type: "dict", items: words } satisfies DictBlock) + "\n```";
