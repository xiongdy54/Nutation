// v49.293 / D466：人物、实物、配图、朗读、语句拆解的预制卡（纯函数、不经 AI）。
// 只用组件里已有、已查到的内容；缺图片或读音时省略对应的卡。数组顺序即优先级。
import type { CardDraft } from "../cards";
import { cueLang, spellingSpec } from "../dict";
import { t } from "../i18n";
import { buildAudioMarkdown, buildNuispeakHref } from "../media/audioToken";
import { mergeAbbreviationSplits } from "../sentenceBoundary";
import { typedAnswerProblem, wrapAnswer } from "../typedAnswer";
import { deckKey } from "./deck";
import type { ImageResolveResult } from "./imageAPI";
import { clozeSentence } from "./parseCards";
import { decidePlate, foldName, type PersonResolved } from "./person";
import { componentFence, entitySpeech, parseLangTag, personKey, type EntityBlock, type EntityItem, type Frozen, type ImageBlock, type ParseBlock, type PersonBlock, type SpeechBlock, type UIBlock } from "./spec";

export interface PresetContext {
  locale: string;
  sourceTitle?: string | null;
  sourceAuthor?: string | null;
  /** 所选原文，用来出「原文里指谁」的填空 */
  sourceText?: string | null;
}
type With<T> = T & { frozen?: Frozen };
type Ranked = { rank: number; draft: CardDraft };

const baseLang = (tag: string | null | undefined) => String(tag ?? "").toLowerCase().split("-")[0];
const foreign = (tag: string | null | undefined, locale: string) => !!tag && baseLang(tag) !== baseLang(locale);
const sound = (href: string | null | undefined) => (href ? buildAudioMarkdown("", href) : "");
const picture = (src: string) => `![](${src})`;
const only = (frozen: Frozen | undefined, keys: string[]): Frozen | undefined => {
  const kept = Object.entries(frozen ?? {}).filter(([k]) => keys.includes(k));
  return kept.length ? Object.fromEntries(kept) : undefined;
};
const imageSrc = (frozen: Frozen | undefined, key: string): string | null => {
  const r = frozen?.[key] as ImageResolveResult | undefined;
  return r?.state === "ok" && r.src ? r.src : null;
};

/** 同一人 / 同一物的卡同源；同级按出现次序 */
const ranked = (rows: Ranked[]): CardDraft[] => rows.map((r, i) => ({ ...r, i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((r) => r.draft);
const maker = (block: UIBlock, ctx: PresetContext, extra: Partial<CardDraft> = {}) => (contextPrefix: string, front: string, back: string, more: Partial<CardDraft> = {}): CardDraft => ({
  cardType: "qa",
  contextPrefix,
  front,
  back,
  cloze: null,
  sourceRef: ctx.sourceTitle ? { title: ctx.sourceTitle } : null,
  prioritySuggestion: 50,
  siblingKey: deckKey(block),
  ...extra,
  ...more
});

/** 含有这段文字的那一句 */
export function sentenceOf(text: string, part: string): string | null {
  const parts = mergeAbbreviationSplits(text.match(/[^.!?。！？\n]+[.!?。！？]*[”’」』"')）]*\s*|\n+/g) ?? [text]);
  return parts.find((s) => s.includes(part))?.trim() ?? null;
}

export function personDrafts(block: With<PersonBlock>, ctx: PresetContext): CardDraft[] {
  const rows: Ranked[] = [];
  for (const item of block.items) {
    const key = `person:${personKey(item)}`;
    const resolved = block.frozen?.[key] as PersonResolved | undefined;
    if (!resolved) continue;
    const d = decidePlate(item, resolved, { locale: ctx.locale, source: ctx.sourceText ?? "" });
    const plate = d.kind === "plate" ? d.plate : null;
    const label = plate?.label ?? resolved.labels.zh ?? resolved.labels.en ?? item.name;
    const slot = Object.keys(block.frozen ?? {}).find((k) => k.startsWith("image:person:") && [plate?.subject, resolved.labels.zh, resolved.labels.en, resolved.names[0]?.text, item.name].includes(k.slice(13)));
    const one: With<PersonBlock> = { type: "person", items: [item], frozen: only(block.frozen, slot ? [key, slot] : [key]) };
    const make = maker(one, ctx, plate?.unchecked ? { warnings: [t("写法由 AI 给出，未核对")] } : {});
    const src = slot ? imageSrc(block.frozen, slot) : null;
    const main = plate?.main;
    const say = main && foreign(main.speech?.locale ?? main.lang, ctx.locale) ? main.speech : null;
    const who = [main?.text !== label ? `**${label}**` : "", main ? `${main.text} ${sound(say?.href)}`.trim() : ""].filter(Boolean).join("\n\n") || `**${label}**`;
    if (src) rows.push({ rank: 0, draft: make("看图 → 人名", picture(src), plate ? componentFence({ ...one, noPic: true }) : who) });
    if (main && say) {
      rows.push({ rank: 1, draft: make("人名 → 读音", main.text, [sound(say.href), plate?.kana].filter(Boolean).join(" ")) });
      rows.push({ rank: 2, draft: make("听音 → 人名", sound(say.href), who) });
    }
    if (main && plate?.label && foldName(plate.label) !== foldName(main.text)) rows.push({ rank: 3, draft: make("译名 → 原名", plate.label, `${main.text} ${sound(say?.href)}`.trim()) });
    const sentence = item.said && ctx.sourceText ? sentenceOf(ctx.sourceText, item.said) : null;
    const cloze = sentence ? clozeSentence(sentence, item.said) : null;
    if (cloze) rows.push({ rank: 4, draft: make("原文 · 人名填空", cloze, item.said === label ? "" : who, { cardType: "cloze", cloze }) });
    const author = foldName(ctx.sourceAuthor);
    const names = [label, item.name, item.alias, item.native, resolved.labels.zh, resolved.labels.en, ...resolved.names.map((n) => n.text)].map(foldName).filter(Boolean);
    if (author && ctx.sourceTitle && names.includes(author)) rows.push({ rank: 5, draft: make("作品 → 作者", ctx.sourceTitle, who) });
  }
  return ranked(rows);
}

/** 化学式里的数字写成下标字符 */
const subscript = (s: string) => s.replace(/(?<=[A-Za-z)\]])\d+/g, (n) => [...n].map((c) => String.fromCharCode(0x2080 + Number(c))).join(""));

export function entityDrafts(block: With<EntityBlock>, ctx: PresetContext): CardDraft[] {
  const rows: Ranked[] = [];
  for (const item of block.items) {
    const { lang, href } = entitySpeech(item);
    const slots = [`image:${item.kind}:${item.subject}`, `reading:${lang}:${item.name}`];
    const one: With<EntityBlock> = { type: "entity", items: [item], frozen: only(block.frozen, slots) };
    const make = maker(one, ctx);
    const src = imageSrc(block.frozen, slots[0]);
    const reading = (block.frozen?.[slots[1]] as string | undefined) ?? item.reading;
    const abroad = foreign(lang, ctx.locale);
    const own = item.label ?? item.name;
    const audio = abroad ? sound(href) : "";
    if (src) rows.push({ rank: 0, draft: make("看图 → 名称", picture(src), componentFence({ ...one, noPic: true })) });
    if (abroad && (audio || reading)) rows.push({ rank: 1, draft: make(`${cueLang(baseLang(lang))} → 读音`, item.name, [reading, audio].filter(Boolean).join(" ")) });
    if (item.label && foldName(item.label) !== foldName(item.name)) rows.push({ rank: 2, draft: make("译名 → 原名", item.label, [item.name, reading && `（${reading}）`, audio && ` ${audio}`].filter(Boolean).join("")) });
    const sci = [item.formal && item.formal !== own ? item.formal : "", item.latin ? `*${item.latin}*` : ""].filter(Boolean).join(" ");
    if (item.latin && sci) rows.push({ rank: 3, draft: make("物种 → 学名", own, sci) });
    if (item.by && (item.kind === "book" || item.kind === "work")) rows.push({ rank: 3, draft: make("作品 → 作者", own, item.by) });
    if (item.formula) rows.push({ rank: 3, draft: make("物质 → 化学式", own, subscript(item.formula)) });
    if (item.about) {
      const names = [item.name, item.label, item.formal, item.alias].filter((n): n is string => !!n && [...n].length > 1).sort((a, b) => b.length - a.length);
      rows.push({ rank: 4, draft: make("说明 → 名称", names.reduce((s, n) => s.split(n).join("［…］"), item.about), item.label && item.label !== item.name ? `${item.label}（${item.name}）` : item.name) });
    }
  }
  return ranked(rows);
}

export function imageDrafts(block: With<ImageBlock>, ctx: PresetContext): CardDraft[] {
  const src = imageSrc(block.frozen, `image:${block.kind}:${block.subject}`);
  return src ? [maker(block, ctx)("看图 → 名称", picture(src), `**${block.subject}**${block.caption && block.caption !== block.subject ? `\n\n${block.caption}` : ""}`)] : [];
}

/** 句子里最长的词：没有指定时用作填空 */
function longestWord(sentence: string, lang: string): string | null {
  try {
    const Segmenter = (Intl as unknown as { Segmenter: new (l: string, o: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string; isWordLike?: boolean }> } }).Segmenter;
    const words = [...new Segmenter(lang, { granularity: "word" }).segment(sentence)].filter((w) => w.isWordLike).map((w) => w.segment);
    if (words.length < 3) return null;
    const best = words.reduce((a, b) => ([...b].length > [...a].length ? b : a));
    return [...best].length >= (/[^\x00-\u024f]/.test(best) ? 2 : 4) ? best : null;
  } catch {
    return null;
  }
}

/** meaning：原文 → 已有的译文；cloze：在哪一句里挖哪一段 */
export function speechDrafts(block: SpeechBlock, ctx: PresetContext, opts: { meaning?: (sentence: string) => string | null; cloze?: { sentence: string; text: string } } = {}): CardDraft[] {
  const rows: Ranked[] = [];
  for (const item of block.items) {
    const text = item.text.trim();
    const lang = item.lang ?? "en";
    const one: SpeechBlock = { type: "speech", items: [{ ...item, text }] };
    const make = maker(one, ctx, { domain: ["8"] });
    const name = cueLang(baseLang(lang));
    // 发音地址最多带 200 字，更长的句子读不完整
    const href = item.src || ([...text].length <= 200 ? buildNuispeakHref(parseLangTag({ type: "parse", lang, sentence: text, items: [] }), text, item.accent) : null);
    const audio = sound(href);
    if (audio && !typedAnswerProblem(text)) rows.push({ rank: 0, draft: make(`听写 → ${name}`, audio, wrapAnswer(text), { cardType: "typed", answerSpec: spellingSpec(baseLang(lang)) }) });
    if (audio) rows.push({ rank: 1, draft: make(`${name} → 朗读`, text, audio) });
    const spot = opts.cloze ?? { sentence: text, text: longestWord(text, lang) ?? "" };
    const cloze = spot.text ? clozeSentence(spot.sentence, spot.text) : null;
    if (cloze) rows.push({ rank: 2, draft: make(`${name} · 原句填空`, cloze, audio, { cardType: "cloze", cloze }) });
    const meaning = opts.meaning?.(text);
    if (audio && meaning) rows.push({ rank: 3, draft: make(`听音 → 释义`, audio, `${meaning}\n\n${text}`) });
  }
  return ranked(rows);
}

/** 语句拆解：原句填空在前，整句互译其次，其余固定卡型随后 */
export function arrangeParse(block: ParseBlock, drafts: CardDraft[], ctx: PresetContext, whole: boolean): CardDraft[] {
  const rows: Ranked[] = drafts.map((draft) => ({ rank: draft.cardType === "cloze" ? 0 : draft.answerSpec?.inline ? 1 : 4, draft }));
  if (whole && block.gloss) {
    const make = maker(block, ctx, { domain: ["8"] });
    const lang = parseLangTag(block);
    const name = cueLang(baseLang(lang));
    const audio = [...block.sentence].length <= 200 ? sound(buildNuispeakHref(lang, block.sentence)) : "";
    rows.push({ rank: 2, draft: make(`${name}句子 → 释义`, block.sentence, [block.gloss, audio].filter(Boolean).join("\n\n")) });
    rows.push({ rank: 5, draft: make(`释义 → ${name}句子`, block.gloss, [block.sentence, audio].filter(Boolean).join("\n\n")) });
  }
  return ranked(rows);
}
