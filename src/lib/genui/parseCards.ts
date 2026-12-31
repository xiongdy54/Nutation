// v49.250 / D423：语句拆解 → 候选卡（纯函数、不经 AI；设计 docs/design/SENTENCE-PARSE-D423.md 决策 7 / 9）。
// 基础卡只读取 text / form / reading / pos / meaning / rule；warn 与细讲内容不得出现在卡面上。
// 卡面与词典卡片（dict.ts buildVocabDrafts）同口径：题头写明语言与作答方向，题面只放内容本身。
import type { CardDraft } from "../cards";
import { buildVocabCardDrafts, clozeToInput, cueLang, normalizeWord, spellingSpec, surfaceFirst, type DictionaryEntry } from "../dict";
import { extractAnswer, wrapAnswer } from "../typedAnswer";
import { cueOf } from "../vocabFace";
import { t } from "../i18n";
import { buildAudioMarkdown } from "../media/audioToken";
import { checkedItemHref, checkedSpeech, type CheckedItem } from "./parseVerify";
import { locatePart, parseLangTag, type ParseBlock, type ParseItem, type TextRange } from "./spec";
import { contrastable, type ParseDetail } from "./parseDetail";

const formOf = (i: ParseItem) => i.form ?? i.text;
const baseOf = (tag: string) => tag.toLowerCase().split("-")[0];
const HAN = /\p{Script=Han}/u;

/** 需要到本地词典核对读音的词形（纯假名日语词不必查） */
export function lookupForms(block: ParseBlock, items: ParseItem[]): string[] {
  const ja = baseOf(parseLangTag(block)) === "ja";
  return [...new Set(items.filter((i) => i.kind === "word" && (!ja || HAN.test(formOf(i)))).map(formOf))];
}

/** 原句挖空：不连续结构各段同为 c1（一起回忆）。挖空后没有剩余文字可作线索 → null */
export function clozeSentence(sentence: string, text: string, placed?: TextRange[]): string | null {
  const clean = sentence.replace(/[{}]/g, " ");
  const ranges = placed ?? locatePart(clean, text); // 上一行逐字替换，长度不变，位置仍有效
  if (!ranges) return null;
  let out = "";
  let rest = "";
  let at = 0;
  for (const r of ranges) {
    const between = clean.slice(at, r.start);
    rest += between;
    out += `${between}{{c1::${clean.slice(r.start, r.end)}}}`;
    at = r.end;
  }
  rest += clean.slice(at);
  out += clean.slice(at);
  return /\p{L}/u.test(rest) ? out : null;
}

const kana = (x: string) => x.normalize("NFKC").replace(/[\s・.-]/g, "").replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 词典读音优先；词形不一致的命中（词干还原等）不采用 */
function resolveReading(lang: string, item: CheckedItem, hit?: DictionaryEntry | null): { reading: string | null; pronunciation: string | null; warning?: string } {
  // D432：日语条目已按词典核对过，直接采用结论
  if (lang === "ja" && item.check && item.check.status !== "unverified") {
    const { status, aiReading } = item.check;
    return { reading: item.reading ?? null, pronunciation: null, warning: status === "conflict" ? t("词典读音为 {dict}，AI 给出 {ai}，请核对", { dict: item.reading ?? "", ai: aiReading ?? "" }) : undefined };
  }
  const spelled = lang === "ja" || lang === "zh"; // 读音是假名 / 拼音；其余语言为音标
  const ai = item.reading?.trim() || null;
  const same = !!hit && normalizeWord(hit.word) === normalizeWord(formOf(item));
  const fromDict = same ? (spelled ? hit.reading || hit.pronunciation : hit.pronunciation) || null : null;
  const value = fromDict ?? ai;
  const warning = fromDict
    ? lang === "ja" && ai && kana(ai) !== kana(fromDict) ? t("词典读音为 {dict}，AI 给出 {ai}，请核对", { dict: fromDict, ai }) : undefined
    : ai && !(lang === "ja" && !HAN.test(formOf(item))) ? t("读音未经词典核对") : undefined;
  return { reading: spelled ? value : null, pronunciation: spelled ? null : value, warning };
}

/** 选中的条目 → 候选卡草稿（顺序：按条目，再按卡型） */
export function buildParseDrafts(block: ParseBlock, items: ParseItem[], opts: { sourceTitle?: string | null; dict?: ReadonlyMap<string, DictionaryEntry> } = {}): CardDraft[] {
  const lang = baseOf(parseLangTag(block));
  return items.flatMap((item) => (item.kind === "word" ? wordDrafts(block, item, lang, opts) : usageDrafts(block, item, lang, opts.sourceTitle)));
}

function wordDrafts(block: ParseBlock, item: CheckedItem, lang: string, opts: { sourceTitle?: string | null; dict?: ReadonlyMap<string, DictionaryEntry> }): CardDraft[] {
  const word = formOf(item);
  const hit = opts.dict?.get(word);
  const { reading, pronunciation, warning } = resolveReading(lang, item, hit);
  const entry: DictionaryEntry = {
    word,
    ...(item.check ? { speech: checkedSpeech(item) } : {}),
    reading,
    pronunciation,
    audio: null,
    definitions: [item.meaning], // 释义只用本句中的意思，不取词典全文
    source: t("语句拆解"),
    language: lang,
    normalizedWord: normalizeWord(word),
    capabilities: ["definition"]
  };
  const cloze = clozeSentence(block.sentence, item.text, item.at);
  const drafts = buildVocabCardDrafts(entry, { selectedText: item.text, selectedReading: item.check?.surfaceReading, cloze, normalizedWord: entry.normalizedWord, sentence: block.sentence }, { sourceTitle: opts.sourceTitle });
  const input = cloze ? clozeToInput(cloze) : null;
  return drafts
    .filter((d) => (d.cardType !== "cloze" || cloze) && (!d.answerSpec?.inline || input))
    .map((d) => ({
      ...d,
      ...(d.cardType === "cloze" && cloze ? { cloze, front: `${cloze}\n\n（提示：${item.meaning}）` } : {}),
      ...(d.answerSpec?.inline && input ? {
        front: `${input.front}\n\n（提示：${item.meaning}）`,
        // 答案是句中的变形：先给它自己的假名，再给原形
        ...(item.check?.surfaceReading && HAN.test(input.answer) ? { back: wrapAnswer(input.answer, [item.check.surfaceReading, extractAnswer(d.back)?.note].filter(Boolean).join("\n\n")) } : {})
      } : {}),
      ...(warning ? { warnings: [warning] } : {})
    }));
}

/** 搭配与句型：同一学习点的几张卡同源（错开日期复习），不同学习点互不影响 */
function usageDrafts(block: ParseBlock, item: CheckedItem, lang: string, sourceTitle?: string | null): CardDraft[] {
  const form = formOf(item);
  const pattern = item.kind === "pattern";
  const side = pattern ? "pattern" : "phrase";
  const name = cueLang(lang);
  const href = checkedItemHref(block, item);
  const audio = href ? buildAudioMarkdown("", href) : "";
  const reading = item.reading ? `（${item.reading}）` : "";
  const head = [`${form}${reading}`, audio].filter(Boolean).join(" ");
  const base = {
    domain: ["8"],
    example: block.sentence,
    sourceRef: sourceTitle ? { title: sourceTitle } : null,
    prioritySuggestion: 50,
    siblingKey: usageSiblingKey(lang, item),
    ...(reading && item.check?.status !== "verified" ? { warnings: [t("读音未经词典核对")] } : {})
  };
  const out: CardDraft[] = [
    {
      ...base,
      cardType: "qa",
      contextPrefix: cueOf(name, "meaning", side),
      front: form,
      back: [[item.reading, audio].filter(Boolean).join(" "), item.meaning].filter(Boolean).join("\n\n"),
      cloze: null
    },
    {
      ...base,
      cardType: "qa",
      contextPrefix: cueOf(name, "form", side),
      front: item.meaning,
      back: head,
      cloze: null
    }
  ];
  const cloze = clozeSentence(block.sentence, item.text, item.at);
  if (cloze) out.push({ ...base, cardType: "cloze", contextPrefix: cueOf(name, "cloze"), front: `${cloze}\n\n（提示：${item.meaning}）`, back: surfaceFirst({ surface: item.text, reading: item.check?.surfaceReading, word: form, lang: parseLangTag(block), cloze, label: pattern ? "句型" : undefined }, head), cloze });
  // D427：搭配写法唯一，可以逐字输入；句型含变项，不出输入题
  if (!pattern) out.push({ ...base, cardType: "typed", contextPrefix: cueOf(name, "form", side), front: item.meaning, back: wrapAnswer(form, [item.reading, audio].filter(Boolean).join(" ")), answerSpec: spellingSpec(lang), cloze: null });
  if (pattern && item.rule) out.push({ ...base, cardType: "qa", contextPrefix: cueOf(name, "rule", side), front: form, back: item.rule, cloze: null });
  return out;
}

export function usageSiblingKey(lang: string, item: ParseItem): string {
  // 词语的辨析卡与词典四卡同组：键形与主进程 siblingKey.js 的词键一致
  if (item.kind === "word") return `word:${lang}:${normalizeWord(formOf(item)).toLowerCase()}`;
  return `lang:${lang}:${item.kind}:${formOf(item).normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase()}`;
}

/** 细讲 → 辨析卡：一张只考一个差别；只用短字段，note / why / usage 不进卡 */
export function buildContrastDrafts(block: ParseBlock, item: ParseItem, detail: ParseDetail, opts: { sourceTitle?: string | null } = {}): CardDraft[] {
  const lang = baseOf(parseLangTag(block));
  return contrastable(detail).map((x) => ({
    cardType: "qa",
    contextPrefix: cueOf(cueLang(lang), "contrast"),
    domain: ["8"],
    front: `「${x.from}」换成「${x.text}」，意思有什么变化？`,
    back: `${x.from}：${x.here}\n\n${x.text}：${x.there}`,
    cloze: null,
    example: block.sentence,
    facet: "contrast",
    sourceRef: opts.sourceTitle ? { title: opts.sourceTitle } : null,
    prioritySuggestion: 50,
    siblingKey: usageSiblingKey(lang, item)
  }));
}
