// D392（发音 · 语言与口音变体表）——纯数据 + 纯函数（node 单测直跑，禁 window/IPC/React）。
// 口音（variant）是「同一语言的不同标准读音」，用户在发音卡右上角随时切换，全局记住（app.ttsAccents）。
// 字段：
//   locale        系统 TTS / 云端默认 locale（BCP-47）；
//   hint          给可被自然语言驾驭的模型（Gemini / OpenAI 指令）的口音描述（英文，模型理解最稳）；
//   steer         true＝这个口音无法靠 locale 表达（如越南南音：各家 vi-VN 音色基本是河内音），
//                 只有能驾驭口音的模型算「准确」，其余服务如实提示；
//   voiceSearch   在 Gemini 声音库里按口音描述筛音色的关键词；
//   google/azure  该服务的 locale 写法与通用写法不同时覆盖（Google 普通话＝cmn-CN、粤语＝yue-HK…）。
// 调研取舍（只收「学习者真实会遇到、主流 TTS 能区分」的变体；方言连续体不收）：
//   英语 美 / 英 / 澳；越南语 北（河内，标准）/ 南（西贡）；葡萄牙语 巴西 / 欧洲；西班牙语 西班牙 / 拉美；
//   法语 法国 / 魁北克；汉语 普通话 / 台湾话 / 粤语；德语 德国 / 奥地利 / 瑞士；荷兰语 荷兰 / 佛兰德；
//   阿拉伯语 标准语（Fusha）/ 埃及；波斯语 伊朗 / 达利（阿富汗）。
//   日语（东京音）、韩语（首尔音）、意大利语、俄语等学习者几乎只学标准音，不设切换。

export interface AccentVariant {
  id: string;
  /** 完整名称（中文自然键，渲染时经 T） */
  label: string;
  /** 切换按钮上的短标签（≤3 字符，地区码 / 单字） */
  short: string;
  locale: string;
  hint: string;
  steer?: boolean;
  voiceSearch?: string;
  google?: string;
  azure?: string;
}

export interface LangSpeech {
  lang: string;
  /** 语言名（中文自然键） */
  name: string;
  variants: AccentVariant[];
  defaultVariant: string;
}

const V = (id: string, label: string, short: string, locale: string, hint: string, extra: Partial<AccentVariant> = {}): AccentVariant => ({ id, label, short, locale, hint, ...extra });

export const LANGS: readonly LangSpeech[] = [
  {
    lang: "en",
    name: "英语",
    defaultVariant: "en-us",
    variants: [
      V("en-us", "美式英语", "US", "en-US", "General American English"),
      V("en-gb", "英式英语", "UK", "en-GB", "British English (Received Pronunciation)"),
      V("en-au", "澳式英语", "AU", "en-AU", "Australian English")
    ]
  },
  {
    lang: "vi",
    name: "越南语",
    defaultVariant: "vi-north",
    variants: [
      V("vi-north", "北音（河内）", "北", "vi-VN", "Northern Vietnamese (Hanoi)", { voiceSearch: "north" }),
      V("vi-south", "南音（西贡）", "南", "vi-VN", "Southern Vietnamese (Saigon / Ho Chi Minh City)", { steer: true, voiceSearch: "south" })
    ]
  },
  {
    lang: "pt",
    name: "葡萄牙语",
    defaultVariant: "pt-br",
    variants: [V("pt-br", "巴西葡语", "BR", "pt-BR", "Brazilian Portuguese"), V("pt-pt", "欧洲葡语", "PT", "pt-PT", "European Portuguese (Lisbon)")]
  },
  {
    lang: "es",
    name: "西班牙语",
    defaultVariant: "es-es",
    variants: [
      V("es-es", "西班牙西语", "ES", "es-ES", "Castilian Spanish (Spain)"),
      V("es-mx", "拉美西语", "MX", "es-MX", "Latin American Spanish (Mexico)", { google: "es-US" })
    ]
  },
  {
    lang: "fr",
    name: "法语",
    defaultVariant: "fr-fr",
    variants: [V("fr-fr", "法国法语", "FR", "fr-FR", "Metropolitan French (Paris)"), V("fr-ca", "魁北克法语", "CA", "fr-CA", "Québécois French (Canada)")]
  },
  {
    lang: "zh",
    name: "汉语",
    defaultVariant: "zh-cn",
    variants: [
      V("zh-cn", "普通话", "普", "zh-CN", "Standard Mandarin Chinese (Putonghua)", { google: "cmn-CN" }),
      V("zh-tw", "台湾话", "台", "zh-TW", "Taiwanese Mandarin", { google: "cmn-TW" }),
      V("zh-yue", "粤语", "粤", "zh-HK", "Cantonese (Hong Kong)", { google: "yue-HK" })
    ]
  },
  {
    lang: "de",
    name: "德语",
    defaultVariant: "de-de",
    variants: [
      V("de-de", "德国德语", "DE", "de-DE", "Standard German (Germany)"),
      V("de-at", "奥地利德语", "AT", "de-AT", "Austrian German"),
      V("de-ch", "瑞士德语", "CH", "de-CH", "Swiss Standard German")
    ]
  },
  {
    lang: "nl",
    name: "荷兰语",
    defaultVariant: "nl-nl",
    variants: [V("nl-nl", "荷兰荷语", "NL", "nl-NL", "Netherlands Dutch"), V("nl-be", "佛兰德荷语", "BE", "nl-BE", "Flemish Dutch (Belgium)")]
  },
  {
    lang: "ar",
    name: "阿拉伯语",
    defaultVariant: "ar-msa",
    variants: [
      V("ar-msa", "标准阿拉伯语", "MSA", "ar-SA", "Modern Standard Arabic (Fusha)", { google: "ar-XA" }),
      V("ar-eg", "埃及阿拉伯语", "EG", "ar-EG", "Egyptian Arabic")
    ]
  },
  {
    lang: "fa",
    name: "波斯语",
    defaultVariant: "fa-ir",
    variants: [
      V("fa-ir", "伊朗波斯语", "IR", "fa-IR", "Iranian Persian (Tehran)"),
      V("fa-af", "达利语（阿富汗）", "AF", "fa-AF", "Dari Persian (Afghanistan)", { steer: true, azure: "fa-IR", google: "fa-IR" })
    ]
  },
  // —— 单一标准音（不出切换按钮，只提供 locale）——
  ...(
    [
      ["ja", "日语", "ja-JP"],
      ["ko", "韩语", "ko-KR"],
      ["it", "意大利语", "it-IT"],
      ["ru", "俄语", "ru-RU"],
      ["uk", "乌克兰语", "uk-UA"],
      ["pl", "波兰语", "pl-PL"],
      ["tr", "土耳其语", "tr-TR"],
      ["sv", "瑞典语", "sv-SE"],
      ["el", "希腊语", "el-GR"],
      ["he", "希伯来语", "he-IL"],
      ["th", "泰语", "th-TH"],
      ["id", "印尼语", "id-ID"],
      ["hi", "印地语", "hi-IN"],
      ["cs", "捷克语", "cs-CZ"],
      ["da", "丹麦语", "da-DK"],
      ["fi", "芬兰语", "fi-FI"],
      ["nb", "挪威语", "nb-NO"],
      ["hu", "匈牙利语", "hu-HU"],
      ["ro", "罗马尼亚语", "ro-RO"],
      ["ms", "马来语", "ms-MY"]
    ] as const
  ).map(([lang, name, locale]) => ({ lang, name, defaultVariant: lang, variants: [V(lang, name, lang.toUpperCase(), locale, "")] }))
];

const BY_LANG = new Map(LANGS.map((l) => [l.lang, l]));
const BY_VARIANT = new Map(LANGS.flatMap((l) => l.variants.map((v) => [v.id, { lang: l, variant: v }] as const)));

/** BCP-47 / 变体 id → 主语言码（zh-TW → zh；no / nn → nb；iw → he） */
export function baseLangOf(tag: string | undefined | null): string {
  const b = String(tag ?? "").toLowerCase().replace("_", "-").split("-")[0];
  if (b === "no" || b === "nn") return "nb";
  if (b === "iw") return "he";
  if (b === "yue" || b === "cmn") return "zh";
  return b;
}

export function langSpeech(lang: string): LangSpeech | null {
  return BY_LANG.get(baseLangOf(lang)) ?? null;
}

/** 有多个口音可切换的语言 */
export function hasVariants(lang: string): boolean {
  return (langSpeech(lang)?.variants.length ?? 0) > 1;
}

export function variantById(id: string | undefined | null): AccentVariant | null {
  return id ? BY_VARIANT.get(id.toLowerCase())?.variant ?? null : null;
}

/** BCP-47 标签（en-GB / pt-PT / zh-HK…）直接对应的变体；没有地区或不认识返回 null */
export function variantFromTag(tag: string | undefined | null): AccentVariant | null {
  const t = String(tag ?? "").toLowerCase().replace("_", "-");
  const l = langSpeech(t);
  if (!l || !t.includes("-")) return null;
  return l.variants.find((v) => v.locale.toLowerCase() === t || v.id === t || v.google?.toLowerCase() === t) ?? null;
}

/**
 * 解析最终使用的口音：显式变体 id > 用户对该语言的偏好 > 标签自带地区（en-GB）> 语言默认。
 * 不认识的语言给一个只有 locale 的临时变体（系统 TTS / 云端仍可尝试朗读）。
 */
export function resolveVariant(lang: string | undefined | null, prefs: Record<string, string> = {}, explicit?: string | null): AccentVariant {
  const ex = variantById(explicit);
  if (ex) return ex;
  const l = langSpeech(lang ?? "");
  if (l) {
    const pref = prefs[l.lang];
    const fromPref = pref ? l.variants.find((v) => v.id === pref) : null;
    if (fromPref) return fromPref;
    const fromTag = variantFromTag(lang);
    if (fromTag) return fromTag;
    return l.variants.find((v) => v.id === l.defaultVariant) ?? l.variants[0];
  }
  const tag = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/i.test(String(lang ?? "")) ? String(lang) : "en-US";
  return { id: baseLangOf(tag), label: tag, short: baseLangOf(tag).toUpperCase(), locale: tag, hint: "" };
}

// ---------------- 语言识别（只为「读哪种语言」服务；拿不准时宁可回落英语） ----------------

const STOP: Record<string, string[]> = {
  en: ["the", "and", "of", "to", "is", "in", "that", "it", "you", "was", "for", "with", "this", "are", "be", "have", "not", "what", "they", "but"],
  fr: ["le", "la", "les", "des", "est", "et", "une", "un", "du", "que", "qui", "pas", "pour", "dans", "ce", "il", "je", "vous", "sur", "au"],
  de: ["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "ich", "zu", "mit", "auf", "den", "von", "sie", "es", "dem", "auch", "sich", "wir"],
  es: ["el", "la", "los", "las", "que", "y", "es", "de", "en", "un", "una", "por", "con", "para", "no", "se", "lo", "su", "del", "como"],
  pt: ["o", "a", "os", "as", "que", "e", "é", "de", "em", "um", "uma", "não", "para", "com", "do", "da", "se", "por", "mais", "você"],
  it: ["il", "la", "che", "e", "di", "un", "una", "non", "per", "con", "sono", "lo", "gli", "le", "del", "della", "è", "mi", "ma", "come"],
  nl: ["de", "het", "een", "en", "van", "is", "niet", "dat", "ik", "je", "op", "te", "zijn", "met", "voor", "er", "maar", "ook", "wat", "aan"],
  id: ["yang", "dan", "di", "ini", "itu", "dengan", "untuk", "tidak", "dari", "ada", "saya", "akan", "ke", "kami", "anda", "juga", "bisa", "sudah", "atau", "pada"],
  tr: ["ve", "bir", "bu", "da", "de", "için", "ne", "ile", "çok", "ben", "değil", "mi", "var", "gibi", "daha", "olarak", "o", "sen", "ama", "kadar"],
  pl: ["i", "w", "nie", "się", "na", "jest", "z", "to", "że", "do", "co", "jak", "ale", "o", "tak", "po", "czy", "jestem", "od", "mnie"],
  sv: ["och", "att", "det", "är", "en", "som", "på", "jag", "inte", "för", "med", "har", "till", "av", "den", "om", "vi", "ett", "men", "så"]
};
const STOP_SETS = Object.fromEntries(Object.entries(STOP).map(([k, v]) => [k, new Set(v)]));

/** 越南语专有的带声调元音 / đ（与法语、葡语的变音字母不重叠的那部分） */
const VI_RE = /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹĂĐƠƯ]/;

export function detectLang(text: string): string {
  const t = String(text ?? "");
  if (/[\u3040-\u30ff]/.test(t)) return "ja";
  if (/[\uac00-\ud7af]/.test(t)) return "ko";
  if (/[\u0400-\u04ff]/.test(t)) return /[іїєґІЇЄҐ]/.test(t) ? "uk" : "ru";
  if (/[\u0370-\u03ff]/.test(t)) return "el";
  if (/[\u0590-\u05ff]/.test(t)) return "he";
  if (/[\u0600-\u06ff]/.test(t)) return /[پچژگ]/.test(t) ? "fa" : "ar";
  if (/[\u0e00-\u0e7f]/.test(t)) return "th";
  if (/[\u0900-\u097f]/.test(t)) return "hi";
  const latin = (t.match(/[A-Za-zÀ-ɏḀ-ỿ]/g) ?? []).length;
  const han = (t.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (han > 0 && han >= latin / 3) return "zh";
  if (!latin) return han ? "zh" : "en";
  if (VI_RE.test(t)) return "vi";
  const words = t.toLowerCase().match(/[a-zà-ɏ']+/g) ?? [];
  const score: Record<string, number> = {};
  for (const w of words) for (const [lang, set] of Object.entries(STOP_SETS)) if (set.has(w)) score[lang] = (score[lang] ?? 0) + 1;
  // 变音字母作为加权证据（不单独定案：同一字母常被几种语言共用）
  const bump = (lang: string, re: RegExp, w: number) => {
    if (re.test(t)) score[lang] = (score[lang] ?? 0) + w;
  };
  bump("es", /[ñ¿¡]/i, 3);
  bump("pt", /[ãõ]/i, 3);
  bump("de", /ß|[äöü]/i, 2);
  bump("fr", /[œæèêëîïûùÿ]|ç[aou]/i, 2);
  bump("sv", /å/i, 2);
  bump("pl", /[ąęłńśźż]/i, 3);
  bump("tr", /[ğışİ]/, 3);
  let best = "en";
  let top = 0;
  for (const [lang, s] of Object.entries(score)) {
    if (s > top || (s === top && lang === "en")) {
      best = lang;
      top = s;
    }
  }
  return top > 0 ? best : "en";
}

/** 相对母语是外语、且值得出朗读台的文本（有字母 / 假名等可读内容） */
export function isForeignSpeakable(text: string, nativeLangs: readonly string[] = ["zh"]): boolean {
  const t = String(text ?? "").trim();
  if (!t || t.length > 6000) return false;
  const lang = detectLang(t);
  if (nativeLangs.map(baseLangOf).includes(lang)) return false;
  return /[\p{L}]/u.test(t) && !!langSpeech(lang);
}
