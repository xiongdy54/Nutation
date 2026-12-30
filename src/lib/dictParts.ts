// v49.267 / D440：词条 + 点选的条目 → 候选卡素材（纯函数）。
// 每个字段的每个条目都能点选，可多选；点一条出一组卡，再点取消。
// 某字段没点时用默认内容；整次查词都没点时，每个词条各出一组默认卡。
import { splitWords } from "./vocabPresets";
import type { DictionaryEntry, PresetKind } from "./dict";
import type { MdictEntry, MdictHit, MdictItem } from "./dictClient";
import { isKana, toHiragana } from "./jaInflect";

export const PLAIN_ID = "plain";
export type Picks = ReadonlySet<string>;
export const pickKey = (entry: number, item: number, word = "") => `${entry}:${item}:${word}`;

export interface CardPart {
  /** 所属词条在本词典结果中的序号 */
  group: number;
  entry: DictionaryEntry;
  kinds: PresetKind[];
  /** 由用户点选得到（AI 辨析不受自动个数限制） */
  picked: boolean;
}

/** 在线 / 摘要词条 → 与 MDict 相同的结构 */
export function entryToHit(entry: DictionaryEntry): MdictHit {
  const items: MdictItem[] = [
    ...(entry.partOfSpeech ?? []).filter((p) => p && !/\d/.test(p)).map((text) => ({ t: "pos" as const, text })), // ECDICT 频次码不显示
    ...entry.definitions.map((text) => ({ t: "def" as const, text })),
    ...(entry.examples ?? []).map((text) => ({ t: "ex" as const, text })),
    ...(entry.synonyms?.length ? [{ t: "syn" as const, text: entry.synonyms.join("、") }] : []),
    ...(entry.antonyms?.length ? [{ t: "ant" as const, text: entry.antonyms.join("、") }] : []),
    ...(entry.etymology ? [{ t: "note" as const, text: entry.etymology, label: "etymology" }] : []),
  ];
  const pron = String(entry.pronunciation ?? "").trim().replace(/^[/[]+|[/\]]+$/g, "");
  const kana = entry.language === "ja" && isKana(toHiragana(pron));
  const reading = entry.reading || (kana ? pron : "");
  return {
    sourceId: PLAIN_ID, name: entry.source, lang: entry.language, word: entry.normalizedWord,
    entries: [{ id: 0, word: entry.word, reading: reading === entry.word ? "" : reading, forms: [], phons: pron && !kana ? [pron] : [], sounds: entry.audio ? [entry.audio] : [], items }],
  };
}

const KANA = /[\u3040-\u30ff]/;
export function recordLang(hit: MdictHit, e: MdictEntry, fallback: string): string {
  if (hit.sourceId === PLAIN_ID) return hit.lang || fallback;
  if (e.reading || KANA.test(e.word)) return "ja";
  if (/^[\p{Script=Latin}\s'’.\-\d]+$/u.test(e.word)) return hit.lang === "en" || !fallback ? "en" : fallback === "ja" || fallback === "zh" ? "en" : fallback;
  return fallback || hit.lang || "zh";
}

/** 汉语拼音（带声调符号或数字声调） */
const PINYIN = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]|^(?:[a-zü:]+[1-5]\s*)+$/i;
export const isPinyin = (s: string) => PINYIN.test(s.normalize("NFC"));
/** D441：按日语查词时的词条——采用日文写法与读音，不带拼音；汉外对照的词条把日文一侧作为正文 */
export function asJapanese(e: MdictEntry): MdictEntry {
  const phons = /\p{Script=Han}/u.test(e.word) ? e.phons.filter((p) => !isPinyin(p)) : e.phons;
  if (!e.ja) return phons.length === e.phons.length ? e : { ...e, phons };
  const items = e.items.map((i): MdictItem => {
    if (i.t === "def") {
      // 释义开头的「ばしゃ【馬車】」就是词头，留着会露出答案
      const text = i.text.replace(/^\s*[\u3040-\u30ff\u00b7\u2010\u2027\s]+【[^】]+】\s*/, "").trim();
      return text ? { ...i, text } : i.tr ? { ...i, text: i.tr, tr: undefined } : i;
    }
    return i.t === "ex" && i.tr && KANA.test(i.tr) && !KANA.test(i.text) ? { ...i, text: i.tr, tr: i.text } : i;
  });
  return { ...e, word: e.ja.word, reading: e.ja.reading === e.ja.word ? "" : e.ja.reading, phons, items };
}

export const isEtymology = (i: MdictItem) => i.t === "note" && i.label === "etymology";
const line = (i: MdictItem) => [i.text, i.tr].filter(Boolean).join(" ");
const joined = (defs: MdictItem[]) => defs.map(line).map((d) => (defs.length > 1 ? d.replace(/[。.；;\s]+$/, "") : d));

/** 例句所属的释义：释义与例句交错排列时取前面最近的一条；释义全在前、例句全在后时无从判断 */
export function ownerOf(items: MdictItem[], index: number): number | null {
  const defs = items.flatMap((x, i) => (x.t === "def" ? [i] : []));
  if (defs.length === 1) return defs[0];
  const firstEx = items.findIndex((x) => x.t === "ex");
  if (!defs.length || firstEx > defs[defs.length - 1]) return null;
  return defs.filter((i) => i < index).pop() ?? null;
}

const DEF_KINDS: PresetKind[] = ["zh2foreign", "foreign2zh", "spelling", "listening", "dictation", "reading", "cloze", "clozeInput", "aiCollocation", "aiScene"];
const EX_KINDS: PresetKind[] = ["exampleCloze", "exampleInput", "exampleMeaning"];
/** 题面与答案都不随释义变化：点多条释义也只出一张 */
const ONCE: PresetKind[] = ["dictation", "reading"];

export function cardParts(hit: MdictHit, picks: Picks, opts: {
  lang: string;
  kindsOf: (lang: string) => PresetKind[];
  /** 各词条选用的录音 */
  sounds?: Record<number, number>;
  /** 裁剪后的图片：原地址 → 本地资产 */
  images?: Record<string, string>;
}): CardPart[] {
  const out: CardPart[] = [];
  hit.entries.forEach((e, group) => {
    if (picks.size && ![...picks].some((k) => k.startsWith(`${group}:`))) return;
    const lang = recordLang(hit, e, opts.lang);
    const kinds = opts.kindsOf(lang);
    const items = e.items.map((item, i) => ({ item, i }));
    const of = (keep: (i: MdictItem) => boolean) => items.filter((r) => keep(r.item));
    const chosen = (rows: typeof items) => rows.filter((r) => picks.has(pickKey(group, r.i)));
    const defs = of((i) => i.t === "def");
    const pickedDefs = chosen(defs);
    const gloss = joined((pickedDefs.length ? pickedDefs : defs.slice(0, 2)).map((r) => r.item));
    const base: DictionaryEntry = {
      word: e.word,
      reading: e.reading || null,
      pronunciation: e.phons[0] || null,
      audio: e.sounds[opts.sounds?.[group] ?? 0] ?? null,
      definitions: gloss,
      allDefinitions: true,
      partOfSpeech: [...new Set(of((i) => i.t === "pos").map((r) => r.item.text))],
      source: hit.name,
      language: lang,
      normalizedWord: hit.word,
      capabilities: ["definition"],
    };
    /** 点选了却没开启对应卡型时，用该字段最基本的一种，保证点了就有卡 */
    const add = (field: PresetKind[], basic: PresetKind, patch: Partial<DictionaryEntry>, picked: boolean, skip: PresetKind[] = []) => {
      const on = kinds.filter((k) => field.includes(k));
      const list = (on.length || !picked ? on : [basic]).filter((k) => !skip.includes(k));
      if (list.length) out.push({ group, entry: { ...base, ...patch }, kinds: list, picked });
    };

    if (pickedDefs.length) pickedDefs.forEach((r, n) => add(DEF_KINDS, "zh2foreign", { definitions: [line(r.item)] }, true, n ? ONCE : []));
    else add(DEF_KINDS, "zh2foreign", {}, false);

    const exs = of((i) => i.t === "ex");
    const example = (r: (typeof items)[number]) => {
      const owner = ownerOf(e.items, r.i);
      return { text: r.item.text, tr: r.item.tr, audio: r.item.audio, def: owner === null ? undefined : line(e.items[owner]) };
    };
    const pickedExs = chosen(exs);
    if (pickedExs.length) for (const r of pickedExs) add(EX_KINDS, "exampleCloze", { exampleItems: [example(r)] }, true);
    else if (pickedDefs.length && exs.some((r) => ownerOf(e.items, r.i) !== null)) {
      for (const d of pickedDefs) {
        const own = exs.filter((r) => ownerOf(e.items, r.i) === d.i);
        if (own.length) add(EX_KINDS, "exampleCloze", { exampleItems: own.map(example) }, false);
      }
    } else if (exs.length) add(EX_KINDS, "exampleCloze", { exampleItems: exs.map(example) }, false);

    const words = (t: "syn" | "ant") => {
      const rows = of((i) => i.t === t);
      const hitWords = rows.flatMap((r) => splitWords([r.item.text], e.word, 40).filter((w) => picks.has(pickKey(group, r.i, w))));
      return { all: splitWords(rows.map((r) => r.item.text), e.word), picked: [...new Set(hitWords)] };
    };
    const ant = words("ant");
    if (ant.picked.length) for (const w of ant.picked) add(["antonym"], "antonym", { antonyms: [w] }, true);
    else if (ant.all.length) add(["antonym"], "antonym", { antonyms: ant.all }, false);

    const single = (rows: typeof items, kind: PresetKind, patch: (i: MdictItem) => Partial<DictionaryEntry>) => {
      const p = chosen(rows);
      if (p.length) for (const r of p) add([kind], kind, patch(r.item), true);
      else if (rows.length) add([kind], kind, patch(rows[0].item), false);
    };
    single(of(isEtymology), "etymology", (i) => ({ etymology: i.text }));
    single(of((i) => i.t === "img" && !!i.url), "image", (i) => ({ images: [{ url: opts.images?.[i.url!] ?? i.url!, text: i.text }] }));

    const syn = words("syn");
    if (syn.picked.length) add(["aiContrast"], "aiContrast", { synonyms: syn.picked }, true);
    else if (syn.all.length) add(["aiContrast"], "aiContrast", { synonyms: syn.all }, false);
  });
  return out;
}
