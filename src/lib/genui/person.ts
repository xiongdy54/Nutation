// v49.251 / D424：人物名牌——由「AI 指认的人 + 全谱查到的本名」算出要显示的内容。
// 纯函数模块：禁 window / IPC / React 依赖（node 单测直跑）。设计 docs/design/PERSON-NAME-D424.md §2、§3、§6。
import { buildNuispeakHref } from "../media/audioToken";
import { baseLangOf, detectLang, langSpeech } from "../tts/accents";
import type { PersonItem } from "./spec";

export interface PersonName {
  text: string;
  lang: string | null;
  role: "native" | "birth" | "other";
  kana: string | null;
}
/** person:resolve 的单项结果。tier：atlas 全谱收录 / checked 与全谱互证 / ai 仅 AI 给出 / none 认得此人但没有本名 */
export interface PersonResolved {
  qid: string | null;
  tier: "atlas" | "checked" | "ai" | "none";
  labels: { zh: string | null; zht: string | null; en: string | null; ja: string | null };
  accent: string | null;
  names: PersonName[];
}

export interface PlateSpeech {
  href: string;
  /** 实际朗读用的语言地区码 */
  locale: string;
  accent?: string;
}
export interface PlateName {
  text: string;
  /** 全谱里的语言码（grc / yue …），显示语言名用；AI 未给语言时为 null */
  lang: string | null;
  /** 写进 HTML lang 的标签（决定字形） */
  htmlLang?: string;
  speech: PlateSpeech | null;
}
export interface PersonPlate {
  key: string;
  qid: string | null;
  main: PlateName;
  kana?: string;
  /** 古希腊语用现代希腊语语音朗读，须注明 */
  modernGreek: boolean;
  /** 通行译名（按界面语言）；与本名相同则不给 */
  label?: string;
  /** 原文写法与通行译名不同时给出 */
  said?: string;
  second?: PlateName & { role: "name" | "english" | "birth" };
  unchecked: boolean;
  /** 本名就是原文写法、又没有第二个名字：只有取到肖像才值得显示，否则只是重复原文 */
  needsPortrait: boolean;
  /** 肖像的查找名 */
  subject: string;
  alias?: string;
}

// 口音表（tts/accents）之外、主流语音服务仍能朗读的现代语言。没列出的（拉丁语、阿拉米语、梵语……）一律不给按钮，
// 也不拿相近语言代读。
const EXTRA_LOCALE: Record<string, string> = {
  ca: "ca-ES", hr: "hr-HR", sr: "sr-RS", bs: "bs-BA", bg: "bg-BG", mk: "mk-MK", sk: "sk-SK", sl: "sl-SI", sq: "sq-AL",
  et: "et-EE", lv: "lv-LV", lt: "lt-LT", is: "is-IS", ga: "ga-IE", cy: "cy-GB", eu: "eu-ES", gl: "gl-ES",
  hy: "hy-AM", ka: "ka-GE", az: "az-AZ", kk: "kk-KZ", uz: "uz-UZ", mn: "mn-MN", ur: "ur-PK", ps: "ps-AF",
  bn: "bn-BD", ta: "ta-IN", te: "te-IN", mr: "mr-IN", gu: "gu-IN", kn: "kn-IN", ml: "ml-IN", ne: "ne-NP", si: "si-LK",
  km: "km-KH", lo: "lo-LA", my: "my-MM", af: "af-ZA", sw: "sw-KE", am: "am-ET", tl: "fil-PH", fil: "fil-PH"
};

/** 多调希腊文 → 单调：去掉气符与下标 ι，三种声调并成一种（现代希腊语语音只认单调写法） */
export function monotonicGreek(text: string): string {
  return text.normalize("NFD").replace(/[\u0313\u0314\u0345]/g, "").replace(/[\u0300\u0342]/g, "\u0301").normalize("NFC");
}

export function personSpeech(name: Pick<PersonName, "text" | "lang" | "kana">, accent?: string | null): PlateSpeech | null {
  const lang = String(name.lang ?? "").toLowerCase();
  if (!lang) return null;
  const make = (locale: string, text = name.text, acc?: string): PlateSpeech | null => {
    const href = buildNuispeakHref(locale, text, acc);
    return href ? { href, locale, accent: acc } : null;
  };
  if (lang === "grc") return make("el-GR", monotonicGreek(name.text));
  if (lang === "yue") return make("zh-HK", name.text, "zh-yue");
  const speech = langSpeech(lang);
  if (speech) {
    const own = accent ? speech.variants.find((v) => v.id === accent) : undefined;
    // 没有确定口音时只写语言码，由用户的口音偏好决定
    const variant = own ?? speech.variants.find((v) => v.id === speech.defaultVariant) ?? speech.variants[0];
    // 日本人名的汉字读法多，有假名就按假名读
    const text = speech.lang === "ja" && name.kana ? name.kana : name.text;
    return own ? make(variant.locale, text, own.id) : make(speech.variants.length > 1 ? speech.lang : variant.locale, text);
  }
  const extra = EXTRA_LOCALE[lang.split("-")[0]];
  return extra ? make(extra) : null;
}

/** 比较用：忽略大小写、变音符、间隔号与空白 */
export function foldName(s: string | null | undefined): string {
  return String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
const HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** said 是否就是 full 或其中的一段（「康德」⊂「伊曼努尔·康德」；拉丁字母按整词比，Eliot 不算 Eliotson） */
function within(said: string, full: string | null | undefined): boolean {
  const a = foldName(said);
  const b = foldName(full);
  if (!a || !b) return false;
  if (HAN.test(a)) return b.replace(/ /g, "").includes(a.replace(/ /g, ""));
  return ` ${b} `.includes(` ${a} `);
}

const htmlLangOf = (lang: string | null): string | undefined => (lang === "yue" ? "zh-HK" : lang === "mul" || lang === "mis" ? undefined : lang ?? undefined);
const plateName = (n: PersonName, accent?: string | null): PlateName => ({ text: n.text, lang: n.lang, htmlLang: htmlLangOf(n.lang), speech: personSpeech(n, accent) });

/** 原文写的就是本人的母语名字、且原文也是这种语言（中文书里的鲁迅、英文书里的 Darwin）——名字本身没有新信息 */
function alreadyNative(said: string, main: PersonName, r: PersonResolved, sourceLang: string): boolean {
  if (!main.lang || baseLangOf(main.lang) !== sourceLang) return false;
  if (within(said, main.text)) return true;
  return sourceLang === "zh" && (within(said, r.labels.zh) || within(said, r.labels.zht));
}

export type PlateDecision = { kind: "plate"; plate: PersonPlate } | { kind: "portrait" } | { kind: "none" };

/**
 * 一项该怎么显示：名牌 / 只有原来的配图（认得此人，但没有可显示的本名）/ 不显示。
 * checkedOnly：简明解读只显示核对过的写法。
 */
export function decidePlate(item: PersonItem, r: PersonResolved | null, opts: { locale: string; source: string; checkedOnly?: boolean }): PlateDecision {
  if (!r) return { kind: "none" };
  const main = r.names[0];
  if (!main || (opts.checkedOnly && r.tier === "ai")) return r.qid ? { kind: "portrait" } : { kind: "none" };
  const said = (item.said || "").replace(/['’]s$/i, ""); // 英文所有格不是另一种写法
  const sourceLang = detectLang(opts.source || said || main.text);
  const same = !!said && alreadyNative(said, main, r, sourceLang);
  if (same && !r.qid) return { kind: "none" };

  const { zh, zht, en, ja } = r.labels;
  const label = (opts.locale === "zh-TW" ? zht ?? zh : opts.locale === "en" ? en : opts.locale === "ja" ? ja : zh) ?? (r.qid ? en : item.name);
  const other = r.names.find((n) => n.role === "other" && foldName(n.text) !== foldName(main.text));
  const birth = r.names.find((n) => n.role === "birth" && foldName(n.text) !== foldName(main.text));
  const readable = /[\p{Script=Latin}\p{Script=Han}]/u.test(main.text);
  let second: PersonPlate["second"];
  if (other) second = { ...plateName(other), role: "name" };
  else if (!readable && en && foldName(en) !== foldName(main.text)) {
    // 英语写作只是英语文献的拼法，不是他的名字：按用户自己的英语口音读
    if (opts.locale !== "en") second = { ...plateName({ text: en, lang: "en", role: "other", kana: null }), role: "english" };
  } else if (birth) second = { ...plateName(birth), role: "birth" };

  const shownLabel = label && foldName(label) !== foldName(main.text) ? label : undefined;
  const known = [main.text, label, zh, zht, en, second?.text];
  return {
    kind: "plate",
    plate: {
      key: r.qid ?? foldName(main.text),
      qid: r.qid,
      main: plateName(main, r.accent),
      kana: main.kana ?? undefined,
      modernGreek: main.lang === "grc",
      label: shownLabel,
      said: said && !item.image && !known.some((n) => within(said, n)) ? said : undefined,
      second,
      unchecked: r.tier === "ai",
      needsPortrait: same && !second,
      subject: zh ?? en ?? item.name,
      alias: en ?? item.alias
    }
  };
}

/** 同一回答里同一人只出现一次：先按节点，再按本名 */
export function dedupeDecisions<T extends { decision: PlateDecision; resolved: PersonResolved | null }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter(({ decision, resolved }) => {
    if (decision.kind === "none") return false;
    const key = resolved?.qid ?? (decision.kind === "plate" ? decision.plate.key : "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Chromium 只带现代常用语言的名称（实测查不到古希腊语等），本名数据里较多的几种在此补上：[简, 繁, 英, 日]
const LANG_NAME: Record<string, readonly [string, string, string, string]> = {
  grc: ["古希腊语", "古希臘語", "Ancient Greek", "古代ギリシャ語"],
  bo: ["藏语", "藏語", "Tibetan", "チベット語"],
  ota: ["奥斯曼土耳其语", "鄂圖曼土耳其語", "Ottoman Turkish", "オスマン語"],
  nan: ["闽南语", "閩南語", "Southern Min", "閩南語"],
  ang: ["古英语", "古英語", "Old English", "古英語"],
  lzh: ["文言文", "文言文", "Classical Chinese", "漢文"],
  non: ["古诺尔斯语", "古諾爾斯語", "Old Norse", "古ノルド語"],
  arc: ["阿拉米语", "阿拉米語", "Aramaic", "アラム語"],
  syc: ["古叙利亚语", "古敘利亞語", "Classical Syriac", "古典シリア語"],
  crh: ["克里米亚鞑靼语", "克里米亞韃靼語", "Crimean Tatar", "クリミア・タタール語"],
  se: ["北萨米语", "北薩米語", "Northern Sami", "北サーミ語"],
  gsw: ["瑞士德语", "瑞士德語", "Swiss German", "スイスドイツ語"]
};
const LOCALES = ["zh-CN", "zh-TW", "en", "ja"];

/** 语言名随界面语言（其余取 Intl）；挪威书面语按通行叫法显示为挪威语 */
export function languageName(lang: string | null, locale: string): string | null {
  if (!lang || lang === "mul" || lang === "mis" || lang === "und") return null;
  const own = LANG_NAME[lang];
  if (own) return own[Math.max(0, LOCALES.indexOf(locale))];
  try {
    const name = new Intl.DisplayNames([locale], { type: "language", fallback: "none" }).of(lang === "nb" ? "no" : lang);
    return name ?? null;
  } catch {
    return null;
  }
}
