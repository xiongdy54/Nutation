// v49.266 / D439：按词典字段预制的候选卡（纯函数，设计 docs/design/DICT-PRESET-CARDS-D439.md）。
// 释义 / 听音 / 原句七种沿用 dict.ts 的 buildVocabDrafts；这里补上例句、读音、反义词、词源、图片几种，
// 并决定某种语言下展示哪些。缺少对应内容就不出卡，不显示占位。
import {
  VOCAB_KINDS,
  buildVocabDrafts,
  clozeToInput,
  cueLang,
  englishStems,
  spellingSpec,
  surfaceFirst,
  surfaceNote,
  type DictionaryEntry,
  type PresetKind,
  type ReadingContext,
  type VocabDraft,
  type VocabKind,
} from "./dict";
import { deinflect, isKana, toHiragana } from "./jaInflect";
import { NUIDICT_AUDIO_RE, NUIDICT_IMAGE_RE, buildAudioMarkdown, isBookassetAsset } from "./media/audioToken";
import { wrapAnswer } from "./typedAnswer";
import { cueOf } from "./vocabFace";

export type PresetSource = "definition" | "audio" | "sentence" | "examples" | "words" | "ai";
export interface CardPreset {
  kind: PresetKind;
  source: PresetSource;
  label: string;
  /** 只适用于这些语言；缺省＝全部 */
  langs?: string[];
}

/** 顺序＝设置里与查词面板中的顺序；AI 卡片恒在末尾 */
export const CARD_PRESETS: CardPreset[] = [
  { kind: "zh2foreign", source: "definition", label: "释义 → 词" },
  { kind: "foreign2zh", source: "definition", label: "词 → 释义" },
  { kind: "spelling", source: "definition", label: "看释义输入" },
  { kind: "listening", source: "audio", label: "听音辨词" },
  { kind: "dictation", source: "audio", label: "听音输入" },
  { kind: "reading", source: "audio", label: "汉字 → 假名", langs: ["ja"] },
  { kind: "cloze", source: "sentence", label: "原句填空" },
  { kind: "clozeInput", source: "sentence", label: "原句输入" },
  { kind: "exampleCloze", source: "examples", label: "例句填空" },
  { kind: "exampleInput", source: "examples", label: "例句输入" },
  { kind: "exampleMeaning", source: "examples", label: "例句 → 译文" },
  { kind: "antonym", source: "words", label: "词 → 反义词" },
  { kind: "etymology", source: "words", label: "词 → 词源" },
  { kind: "image", source: "words", label: "看图说词" },
  { kind: "aiContrast", source: "ai", label: "近义辨析" },
  { kind: "aiCollocation", source: "ai", label: "常用搭配" },
  { kind: "aiScene", source: "ai", label: "情景造句" },
];
export const PRESET_SOURCES: { id: PresetSource; label: string }[] = [
  { id: "definition", label: "释义" },
  { id: "audio", label: "发音" },
  { id: "sentence", label: "原句" },
  { id: "examples", label: "例句" },
  { id: "words", label: "扩展" },
  { id: "ai", label: "AI" },
];
export const DEFAULT_CARD_KINDS: PresetKind[] = ["zh2foreign", "foreign2zh", "listening", "cloze", "exampleCloze"];
export const ALL_LANGS = "*";

/** app.dictCardKinds：`*`＝全部语言，语言码＝单独配置 */
export type CardKindsMap = Record<string, PresetKind[]>;

/** 某桶的配置；未配置或全为无效值 → null；空数组＝明确不出卡 */
export function ownKinds(map: CardKindsMap | null | undefined, lang: string): PresetKind[] | null {
  const raw = map && typeof map === "object" ? (map as Record<string, unknown>)[lang] : null;
  if (!Array.isArray(raw)) return null;
  const list = CARD_PRESETS.filter((p) => raw.includes(p.kind)).map((p) => p.kind);
  return raw.length && !list.length ? null : list;
}
export function presetsFor(lang: string): CardPreset[] {
  return CARD_PRESETS.filter((p) => lang === ALL_LANGS || !p.langs || p.langs.includes(lang));
}
/** 语言单独配置 > 全部语言 > 默认；只保留该语言适用的 */
export function kindsFor(map: CardKindsMap | null | undefined, lang: string): PresetKind[] {
  const list = ownKinds(map, lang) ?? ownKinds(map, ALL_LANGS) ?? DEFAULT_CARD_KINDS;
  return presetsFor(lang).filter((p) => list.includes(p.kind)).map((p) => p.kind);
}
/** 点选一种卡片后的新配置；语言首次改动时以当前生效的配置为起点 */
export function toggleKind(map: CardKindsMap | null | undefined, lang: string, kind: PresetKind): CardKindsMap {
  const now = ownKinds(map, lang) ?? ownKinds(map, ALL_LANGS) ?? DEFAULT_CARD_KINDS;
  const next = now.includes(kind) ? now.filter((k) => k !== kind) : CARD_PRESETS.filter((p) => p.kind === kind || now.includes(p.kind)).map((p) => p.kind);
  return { ...(map ?? {}), [lang]: next };
}

// ---------- 例句中的词头 ----------
export interface HeadwordSpan { before: string; word: string; after: string }

const HAN = /\p{Script=Han}/u;
/** 去掉例句外层引号与末尾出处 */
export function tidyExample(text: string): string {
  let s = String(text ?? "").replace(/[{}]/g, " ").replace(/\s+/g, " ").trim().replace(/\s*〈[^〉]*〉\s*$/, "");
  const m = /^「([^「」]*)」$/.exec(s);
  if (m) s = m[1];
  return s.trim();
}

/** 日语：从 text 开头取能还原成 word 的最长一段（「走った」→ 走る） */
function inflectedAt(text: string, word: string, min = 1): string | null {
  for (let k = Math.min(text.length, word.length + 8); k >= min; k--) {
    const cut = text.slice(0, k);
    if (cut === word || deinflect(cut).some((d) => d.base === word)) return cut;
  }
  return null;
}

/** 词典用「―」代表词头；「―・った」的「―」只代表词干，按活用规则补回 */
function fromPlaceholder(s: string, word: string, lang: string): HeadwordSpan | null {
  const cjk = lang === "ja" || lang === "zh";
  const re = cjk ? /[―—–─]+|[〜～~]|(?<![A-Za-z\d])-(?![A-Za-z\d])/ : /(?<!\d)[~∼～](?!\d)/;
  const m = re.exec(s);
  if (!m) return null;
  const before = s.slice(0, m.index);
  const rest = s.slice(m.index + m[0].length);
  if (re.test(rest)) return null; // 多处占位：只挖一处会露出答案
  const tail = /^[・･·]/.test(rest) ? rest.slice(1) : null;
  if (tail === null) return { before, word, after: rest };
  if (lang !== "ja") return null;
  let best: { form: string; used: number } | null = null;
  for (let n = 1; n <= Math.min(3, word.length - 1); n++) {
    const stem = word.slice(0, -n);
    const form = inflectedAt(stem + tail, word, stem.length + 1);
    if (form && (!best || form.length - stem.length > best.used)) best = { form, used: form.length - stem.length };
  }
  return best ? { before, word: best.form, after: tail.slice(best.used) } : null;
}

function literal(s: string, word: string, lang: string): HeadwordSpan | null {
  const at = (i: number, len: number): HeadwordSpan => ({ before: s.slice(0, i), word: s.slice(i, i + len), after: s.slice(i + len) });
  if (lang === "ja" || lang === "zh") {
    const allHan = [...word].every((c) => HAN.test(c));
    for (let i = s.indexOf(word[0]); i >= 0; i = s.indexOf(word[0], i + 1)) {
      const got = lang === "ja" && word.length > 1 ? inflectedAt(s.slice(i), word, 2) : s.startsWith(word, i) ? word : null;
      // 「道」不匹配「道路」：全汉字词两侧不能还是汉字（中文没有这种边界）
      if (got && !(lang === "ja" && allHan && (HAN.test(s[i - 1] ?? "") || HAN.test(s[i + got.length] ?? "")))) return at(i, got.length);
    }
    return null;
  }
  const w = word.toLowerCase();
  if (/\s/.test(w)) {
    const i = s.toLowerCase().indexOf(w);
    return i >= 0 ? at(i, w.length) : null;
  }
  for (const m of s.matchAll(/[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*/gu)) {
    const t = m[0].toLowerCase();
    if (t === w || (lang === "en" && englishStems(t).includes(w))) return at(m.index, m[0].length);
  }
  return null;
}

/** 例句里的词头位置（占位符换回词形）；找不到 → null，不猜 */
export function locateHeadword(text: string, word: string, lang: string): HeadwordSpan | null {
  const s = tidyExample(text);
  if (!s || !word) return null;
  return literal(s, word, lang) ?? fromPlaceholder(s, word, lang);
}

/** 能挖空：挖掉后仍有线索，且别处不再出现词头 */
function clozable(h: HeadwordSpan | null, word: string): h is HeadwordSpan {
  if (!h) return false;
  const rest = `${h.before} ${h.after}`;
  return (rest.match(/\p{L}/gu)?.length ?? 0) >= 2 && !rest.toLowerCase().includes(word.toLowerCase());
}

// ---------- 近义 / 反义词列表 → 单个词 ----------
export function splitWords(lines: string[] | undefined, word: string, max = 12): string[] {
  const out: string[] = [];
  for (const line of lines ?? []) {
    const s = line.normalize("NFKC")
      .replace(/^\s*(?:類語|類義語|同義語|同义词|近义词|反義語|対義語|反义词|synonyms?|antonyms?|see also|compare)\s*[::]?\s*/i, "")
      .replace(/[\p{Script=Hiragana}\p{Script=Katakana}ー·・]+【([^】]+)】/gu, "$1")
      .replace(/[(（〔[][^)）〕\]]*[)）〕\]]/g, " ");
    for (const part of s.split(/[・･·、,;/|→⇒\n]|\s{2,}/)) {
      const t = part.trim().replace(/^[\d.\s]+|[\d.\s]+$/g, "");
      const short = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t) ? [...t].length <= 10 : t.length <= 30 && t.split(/\s+/).length <= 3;
      if (/\p{L}/u.test(t) && short && !/[。:!?]/.test(t) && t.toLowerCase() !== word.toLowerCase() && !out.includes(t)) out.push(t);
    }
  }
  return out.slice(0, max);
}

// ---------- 组卡 ----------
const isLocal = (k: PresetKind): k is VocabKind => (VOCAB_KINDS as string[]).includes(k);

/** 词头行（词形 + 读音 + 音标 + 发音）与释义，与基础卡片同一口径 */
export function headAndGloss(entry: DictionaryEntry, ctx: ReadingContext): { head: string; gloss: string } {
  const [base] = buildVocabDrafts(entry, ctx, ["zh2foreign"]);
  return { head: base.back, gloss: entry.definitions.length ? base.front : "" };
}

export function clozeDraft(kind: PresetKind, prefix: string, h: HeadwordSpan, hint: string, back: string, example: string): VocabDraft {
  const cloze = `${h.before}{{c1::${h.word}}}${h.after}`;
  return { kind, cardType: "cloze", front: hint ? `${cloze}\n\n（提示：${hint}）` : cloze, back, cloze, contextPrefix: prefix, example };
}

/** 按设置组出本地候选卡（不含 AI） */
export function buildPresetDrafts(entry: DictionaryEntry, ctx: ReadingContext, kinds: PresetKind[]): VocabDraft[] {
  const lang = cueLang(entry.language);
  const { head, gloss } = headAndGloss(entry, ctx);
  const inSentence = ctx.sentence.trim() !== ctx.selectedText.trim() && ctx.sentence.includes(ctx.selectedText);
  const out = buildVocabDrafts(entry, ctx, kinds.filter(isLocal)).filter((d) => {
    if (d.kind === "cloze" || d.kind === "clozeInput") return inSentence && !!gloss;
    return !!gloss || d.kind === "dictation";
  }).map((d) => (gloss ? d : { ...d, back: d.back.replace(/\s*\(暂无释义\)/, "") }));
  const word = entry.word;
  const qa = (kind: PresetKind, contextPrefix: string, front: string, back: string, example: string | null = null): VocabDraft =>
    ({ kind, cardType: "qa", front, back, cloze: null, contextPrefix, example });
  const examples = (entry.exampleItems ?? (entry.examples ?? []).map((text) => ({ text })) as NonNullable<DictionaryEntry["exampleItems"]>)
    .map((e) => ({ tr: e.tr ?? "", gloss: e.def ?? gloss, say: e.audio && NUIDICT_AUDIO_RE.test(e.audio) ? buildAudioMarkdown("", e.audio) : "", at: locateHeadword(e.text, word, entry.language) }));
  const hole = examples.find((e) => clozable(e.at, word) && `${e.at.before}${e.at.after}`.length <= 160);
  const read = examples.find((e) => e.at && e.tr);

  /** 例句自带发音时，背面给出整句与发音，译文随后 */
  const spoken = (e: { tr: string; say: string }, full: string) => [e.say ? `${full} ${e.say}` : "", e.tr].filter(Boolean).join("\n\n");

  for (const kind of kinds) {
    if ((kind === "exampleCloze" || kind === "exampleInput") && hole?.at) {
      const full = `${hole.at.before}${hole.at.word}${hole.at.after}`;
      const back = [head, spoken(hole, full)].filter(Boolean).join("\n\n");
      const info = { surface: hole.at.word, word, lang: entry.language, cloze: `${hole.at.before}{{c1::${hole.at.word}}}${hole.at.after}` };
      const card = clozeDraft(kind, cueOf(lang, "example"), hole.at, hole.gloss, surfaceFirst(info, back), full);
      const input = kind === "exampleInput" ? clozeToInput(card.cloze!) : null;
      if (kind === "exampleCloze") out.push(card);
      else if (input) out.push({ ...card, cardType: "typed", cloze: null, front: hole.gloss ? `${input.front}\n\n（提示：${hole.gloss}）` : input.front, back: wrapAnswer(input.answer, surfaceNote(info, back)), answerSpec: spellingSpec(entry.language, true) });
    } else if (kind === "exampleMeaning" && read?.at) {
      const full = `${read.at.before}${read.at.word}${read.at.after}`;
      out.push(qa(kind, cueOf(lang, "meaning", "example"), full, [read.say ? `${read.tr} ${read.say}` : read.tr, head].join("\n\n"), full));
    } else if (kind === "reading" && entry.language === "ja" && HAN.test(word)) {
      const kana = toHiragana(String(entry.reading || entry.pronunciation || ""));
      if (isKana(kana)) out.push(qa(kind, `${lang} → 读音`, word, [`**${kana}**`, head, gloss].filter(Boolean).join("\n\n")));
    } else if (kind === "antonym") {
      const list = splitWords(entry.antonyms, word).slice(0, 3);
      if (list.length) out.push(qa(kind, `${lang} → 反义词`, word, [`**${list.join("、")}**`, head, gloss].filter(Boolean).join("\n\n")));
    } else if (kind === "etymology" && entry.etymology?.trim()) {
      out.push(qa(kind, `${lang} → 词源`, word, `${entry.etymology.trim().slice(0, 240)}\n\n${head}`));
    } else if (kind === "image") {
      const img = entry.images?.find((i) => NUIDICT_IMAGE_RE.test(i.url) || isBookassetAsset(i.url));
      if (img) out.push(qa(kind, `看图 → ${lang}`, `![](${img.url})`, [head, gloss].filter(Boolean).join("\n\n")));
    }
  }
  const order = new Map(CARD_PRESETS.map((p, i) => [p.kind, i]));
  return out.sort((a, b) => order.get(a.kind)! - order.get(b.kind)!);
}
