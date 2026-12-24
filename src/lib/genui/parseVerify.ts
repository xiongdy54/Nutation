// v49.259 / D432：语句拆解的词典核对。AI 只提出「这个词是什么」，原形与读音由本地词典 + 活用规则裁定：
//   原形 ＝ 句中形按规则还原、且词典确有收录的词；读音 ＝ 词典读音；句中形读音 ＝ 由原形读音推导。
// 词典无法裁定时保留 AI 的内容，并如实标为未核对。
import { buildNuispeakHref } from "../media/audioToken";
import { deinflect, inflectReading, isKana, speechText, toBaseReading, toHiragana, type Deinflection } from "../jaInflect";
import type { LocalHit } from "../dict";
import { parseItemHref, parseLangTag, type ParseBlock, type ParseItem } from "./spec";

export interface ParseCheck {
  /** verified：原形与读音都有词典依据；conflict：词典收录该词，但读音与 AI 不同；unverified：词典无法裁定 */
  status: "verified" | "conflict" | "unverified";
  /** 句中形与原形不同时：句中形的读音、原形到句中形的变化过程 */
  surfaceReading?: string;
  chain?: string[];
  /** 词典同样收录的另一写法（御する / 御す） */
  variant?: string;
  /** 被词典改正的 AI 原形 / 与词典不同的 AI 读音 */
  aiForm?: string;
  aiReading?: string;
}
export type CheckedItem = ParseItem & { check?: ParseCheck };
export type HitLookup = (word: string) => Promise<LocalHit[]>;

const HAN = /\p{Script=Han}/u;
const baseOf = (tag: string) => tag.toLowerCase().split("-")[0];
/** 单次核对查询的候选上限 */
const MAX_CANDIDATES = 40;

interface Found { readings: string[] }

/** 只认日语词典（来源未标语言时，须有假名读音或本身是假名），避免中文词典的同形字 */
async function findJa(word: string, lookup: HitLookup): Promise<Found | null> {
  const direct = (await lookup(word)).filter((h) => {
    const lang = baseOf(String(h.sourceLanguage ?? ""));
    return lang === "ja" || (!lang && (isKana(word) || isKana(toHiragana(h.reading || h.pronunciation || ""))));
  });
  if (direct.length) {
    const all = direct.flatMap((h) => [h.reading || h.pronunciation || "", ...(h.readings ?? [])]);
    return { readings: [...new Set(all.map(toHiragana).filter(isKana))] };
  }
  // 「勉強する」类：词典只收「勉強」。单字词干不适用（御 ≠ 御する）
  const noun = word.length >= 4 && word.endsWith("する") ? word.slice(0, -2) : "";
  const stem = noun && !isKana(noun) ? await findJa(noun, lookup) : null;
  return stem && { readings: stem.readings.map((r) => `${r}する`) };
}

async function checkJa(item: ParseItem, lookup: HitLookup): Promise<CheckedItem> {
  const surface = item.text.normalize("NFKC").trim();
  const aiForm = (item.form ?? item.text).normalize("NFKC").trim();
  const cands = deinflect(surface).slice(0, MAX_CANDIDATES);
  const memo = new Map<string, Promise<Found | null>>();
  const find = (w: string) => {
    let p = memo.get(w);
    if (!p) memo.set(w, (p = findJa(w, lookup)));
    return p;
  };
  const probed = await Promise.all(cands.map(async (c) => ({ ...c, found: await find(c.base) })));
  const listed: (Deinflection & { found: Found })[] = probed.filter((c): c is Deinflection & { found: Found } => !!c.found);
  const aiFound = await find(aiForm);

  let base = aiForm;
  let found = aiFound;
  let chain = cands.find((c) => c.base === aiForm)?.chain;
  /** 假名句中形还原出的假名原形：它就是读音，不需要词典另给 */
  let spoken: string | null = null;

  if (!aiFound || !chain) {
    // 句中写假名、AI 给汉字原形（かぶって → 被る）：读音对得上才算同一个词
    const bridge = aiFound && isKana(surface) && !isKana(aiForm)
      ? cands.find((c) => aiFound.readings.includes(toHiragana(c.base)))
      : undefined;
    if (bridge) {
      chain = bridge.chain;
      spoken = toHiragana(bridge.base);
    } else if (item.kind === "word") {
      // 有歧义（いって → 言う / 行く / 要る）时不替 AI 猜；する / す 视作同一个词的两种写法
      const roots = listed.filter((c) => !(c.base.endsWith("す") && listed.some((o) => o.base === `${c.base.slice(0, -1)}する`)));
      const own = roots.find((c) => c.base === surface);
      // 通った → 通る / 通う：只有读音能唯一对上其中一个时才采用
      const heard = roots.filter((c) => {
        const r = toBaseReading(item.reading, surface, c.base);
        return !!r && (isKana(c.base) ? toHiragana(c.base) === r : c.found.readings.includes(r));
      });
      const pick = own ?? (roots.length === 1 ? roots[0] : heard.length === 1 ? heard[0] : undefined);
      if (pick) {
        base = pick.base;
        found = pick.found;
        chain = pick.chain;
      }
    }
  }

  // 御す → 御する：两者都收录且同音时统一取する形，与词典查词的结果一致
  let variant: string | undefined;
  if (chain && !spoken && found) {
    const root = base.endsWith("する") ? base.slice(0, -2) : base.endsWith("す") ? base.slice(0, -1) : "";
    const long = root && listed.find((c) => c.base === `${root}する`);
    const short = root && listed.find((c) => c.base === `${root}す`);
    if (long && short && long.found.readings.some((r) => short.found.readings.includes(`${r.slice(0, -2)}す`))) {
      base = long.base;
      found = long.found;
      chain = long.chain;
      variant = short.base;
    }
  }

  const aiReading = toBaseReading(item.reading, surface, base) ?? toBaseReading(item.reading, aiForm, base);
  const known = isKana(base) ? [toHiragana(base)] : found?.readings ?? [];
  const reading = spoken ?? (aiReading && known.includes(aiReading) ? aiReading : known[0]) ?? aiReading ?? undefined;
  // 原形须能由句中形还原得到；词典收录但与原句对不上的词不算核对过
  const sourced = !!found && !!chain && (!!spoken || known.length > 0);
  const conflict = sourced && !spoken && !!aiReading && !known.includes(aiReading);
  const inflected = base !== surface && !!chain && chain.length > 1;
  const surfaceReading = inflected && reading ? (spoken ? surface : inflectReading(base, reading, surface)) ?? undefined : undefined;
  return {
    ...item,
    form: base !== item.text ? base : undefined,
    reading: reading ?? (base === aiForm ? item.reading : undefined),
    check: {
      status: conflict ? "conflict" : sourced ? "verified" : "unverified",
      ...(surfaceReading ? { surfaceReading } : {}),
      // 句中写假名时，变化过程全程用假名，不混入汉字写法
      ...(inflected ? { chain } : {}),
      ...(variant ? { variant } : {}),
      ...(base !== aiForm && variant !== aiForm ? { aiForm } : {}),
      ...(conflict ? { aiReading: aiReading! } : {})
    }
  };
}

/** 其他语言：原形须被词典收录，读音取词典；不做变形推导 */
async function checkOther(item: ParseItem, lang: string, lookup: HitLookup): Promise<CheckedItem> {
  const form = item.form ?? item.text;
  const hits = (await lookup(form)).filter((h) => baseOf(String(h.sourceLanguage ?? "")) === lang);
  const reading = hits.map((h) => (h.pronunciation || h.reading || "").trim()).find(Boolean);
  return { ...item, reading: reading ?? item.reading, check: { status: hits.length && (reading || !item.reading) ? "verified" : "unverified" } };
}

/** 逐项核对；句型是抽象写法，不查词典。单项失败不影响其他项，原样返回 */
export async function verifyParseItems(block: ParseBlock, items: readonly ParseItem[], lookup: HitLookup = localHits): Promise<CheckedItem[]> {
  const lang = baseOf(parseLangTag(block));
  return Promise.all(
    items.map(async (item) => {
      if (item.kind === "pattern" || /…|\.{3}/.test(item.text)) return item;
      try {
        return lang === "ja" ? await checkJa(item, lookup) : await checkOther(item, lang, lookup);
      } catch {
        return { ...item, check: { status: "unverified" as const } };
      }
    })
  );
}

async function localHits(word: string): Promise<LocalHit[]> {
  return (await window.dictAPI?.lookupLocal(word)) ?? [];
}

/** 条目的发音文字：读原形；读音经词典核实时按假名读 */
export function checkedSpeech(item: CheckedItem): string {
  const form = item.form ?? item.text;
  return item.check?.status === "verified" ? speechText(form, item.reading) : form;
}
/** 条目主发音＝显示的原形；未核对的条目（句型、不连续结构）仍读原句片段 */
export function checkedItemHref(block: ParseBlock, item: CheckedItem): string | null {
  return item.check ? buildNuispeakHref(parseLangTag(block), checkedSpeech(item)) : parseItemHref(block, item);
}
/** 句中形的发音 */
export function surfaceHref(block: ParseBlock, item: CheckedItem): string | null {
  const c = item.check;
  if (!c?.chain) return null;
  return buildNuispeakHref(parseLangTag(block), c.status === "verified" && HAN.test(item.text) ? speechText(item.text, c.surfaceReading) : item.text);
}
