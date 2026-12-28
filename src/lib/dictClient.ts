import { langSpeech, resolveVariant } from "./tts/accents";
import { playSrc, speak, startSrc, type RegenerateResult } from "./tts/client";
import { regenerateAudio } from "./media/regenerate";
import { NUIDICT_AUDIO_RE, isBookassetAudio } from "./media/audioToken";
// M7 查词客户端（v32，D31）——渲染层唯一查词入口：Manager + Provider 接线 + 设置读取。
// Provider 数据源：在线经主进程 dict:lookupOnline（net.fetch 代理）；本地经 dict:lookupLocal（SQLite 索引）。
import {
  DictionaryManager,
  InMemoryDictCache,
  extractSentence,
  guessLanguage,
  normalizeWord,
  pickLocalHit,
  wordCandidates,
  type DictLookupResult,
  type DictSourceMode,
  type DictionaryEntry,
  type DictionaryProvider,
  type LocalHit,
  type ReadingContext,
} from "./dict";
import { settingsStore } from "./settings";
import type { CardKindsMap } from "./vocabPresets";

/** D438：统一后的词条内容；t＝词性 / 释义 / 例句 / 同义 / 补充 / 图片，tr＝译文，audio 与 url 为 nuidict:// 地址 */
export interface MdictItem { t: "pos" | "def" | "ex" | "syn" | "ant" | "note" | "img"; text: string; tr?: string; label?: string; audio?: string; url?: string }
export interface MdictEntry { id: number; word: string; reading: string; forms: string[]; phons: string[]; sounds: string[]; items: MdictItem[]; /** 所属分册（同一词典内有多种时才给出） */ section?: string; /** D441：中文词头的词条里写明的日文写法与读音 */ ja?: { word: string; reading: string } }
export interface MdictHit { sourceId: string; name: string; lang: string; word: string; entries: MdictEntry[] }
export interface MdictReverseGroup { sourceId: string; name: string; lang: string; hits: { word: string; snippet: string; id: number }[] }

declare global {
  interface Window {
    dictAPI?: {
      lookupOnline: (providerId: string, word: string) => Promise<DictionaryEntry | null>;
      lookupLocal: (word: string) => Promise<LocalHit[]>;
      sources: () => Promise<unknown[]>;
      toggleSource: (id: string, enabled: boolean) => Promise<boolean>;
      removeSource: (id: string) => Promise<boolean>;
      cacheGet: (providerId: string, language: string, word: string) => Promise<{ entry: DictionaryEntry; fetchedAt: number } | null>;
      cacheSet: (providerId: string, language: string, word: string, entry: DictionaryEntry) => Promise<boolean>;
      /** v49.237 / D410：在线词典音频经主进程下载固化（返回 { assetPath } 或 { error }） */
      fetchAudio?: (url: string, ownerKey: string) => Promise<{ assetPath?: string; error?: string } | null>;
      pickFile: () => Promise<{ name: string; path: string } | null>;
      importFile: (filePath: string) => Promise<{ id: string; name: string; format: string; count: number; failed?: string[] } | null>;
      /** v49.265 / D438：MDict 完整词典 */
      pickFolder: () => Promise<{ name: string; path: string } | null>;
      search: (words: string[]) => Promise<MdictHit[]>;
      entry: (sourceId: string, id: number) => Promise<MdictHit | null>;
      reverse: (text: string) => Promise<MdictReverseGroup[]>;
      download: (item: { id: string; url: string; mirrorUrl?: string; format: string; name: string; estBytes?: number }) => Promise<{ id: string; count: number; file: string; parsed: boolean }>;
      onDownloadProgress: (cb: (msg: { id: string; progress: number; state: string; count?: number }) => void) => () => void;
    };
  }
}

// v32 修复：Jisho 非官方 API 已下线（对任何词返回 404 页），在线日语查词移除——
// 日语由 JMDict 本地包（设置一键下载）承担。在线仅保留 Free Dictionary API（EN，需可直连或系统代理）。
export const ONLINE_PROVIDERS: { id: string; name: string; languages: string[] }[] = [
  { id: "free-dictionary-api", name: "Free Dictionary API", languages: ["en"] },
];

const sharedCache = new InMemoryDictCache();
// Free API 缓存 24h；本地词条库 30 天；署名经 UI 来源徽标满足（attributionRequired）
const PROVIDER_META: Record<string, { cacheTTLms: number; license: string; attributionRequired: boolean }> = {
  "free-dictionary-api": { cacheTTLms: 24 * 3600 * 1000, license: "CC-BY-SA（Wiktionary 数据）", attributionRequired: true },
  local: { cacheTTLms: 30 * 24 * 3600 * 1000, license: "以各本地词典版权为准", attributionRequired: true },
};

function onlineProvider(id: string, languages: string[]): DictionaryProvider {
  const meta = PROVIDER_META[id] ?? PROVIDER_META["free-dictionary-api"];
  const caps = ["definition", "pronunciation", "audio", "partOfSpeech", "examples"] as DictionaryProvider["capabilities"];
  return {
    id,
    kind: "online",
    languages,
    capabilities: caps,
    supportsCaching: true,
    cacheTTLms: meta.cacheTTLms,
    license: meta.license,
    attributionRequired: meta.attributionRequired,
    lookup: async (rawText, ctx) => {
      const cands = wordCandidates(rawText);
      for (const cand of cands) {
        const cached = await window.dictAPI?.cacheGet(id, ctx?.languageHint || guessLanguage(cand), cand);
        if (cached && Date.now() - cached.fetchedAt < meta.cacheTTLms) {
          return { ...cached.entry, normalizedWord: cand };
        }
        const hit = await window.dictAPI?.lookupOnline(id, cand);
        if (hit) {
          const full = { ...hit, normalizedWord: cand };
          void window.dictAPI?.cacheSet(id, full.language || guessLanguage(cand), cand, full).catch(() => {});
          return full;
        }
      }
      return null;
    },
  };
}

function localProvider(): DictionaryProvider {
  return {
    id: "local",
    kind: "local",
    languages: ["en", "ja", "zh"],
    capabilities: ["definition", "pronunciation"],
    supportsCaching: true,
    cacheTTLms: PROVIDER_META.local.cacheTTLms,
    license: PROVIDER_META.local.license,
    attributionRequired: true,
    lookup: async (rawText, ctx) => {
      // 变形候选由 DictionaryManager 逐个传入；这里再展开一次会让未命中的查询成平方增长
      for (const cand of [normalizeWord(rawText)]) {
        const hits = (await window.dictAPI?.lookupLocal(cand)) ?? [];
        // v38（D35）：多来源命中同一词头按来源语言优先（精确匹配 > 未知语言 > 原序），
        // 日语「山」不再被先入库的 CC-CEDICT 抢走命中
        const h = pickLocalHit(hits, ctx?.languageHint || guessLanguage(cand, ctx?.sentence));
        if (h) return { ...h, normalizedWord: cand };
      }
      return null;
    },
  };
}

export interface DictSettings {
  mode: DictSourceMode;
  popupFields: Record<string, boolean>;
  /** D439：候选卡片配置（`*`＝全部语言） */
  cardKinds: CardKindsMap;
}

export const DEFAULT_POPUP_FIELDS: Record<string, boolean> = {
  spelling: true,
  pronunciation: true,
  audio: true,
  definition: true,
  partOfSpeech: false,
  examples: false,
  synonyms: false,
  antonyms: false,
  etymology: false,
  notes: false,
  images: true,
};

export async function loadDictSettings(): Promise<DictSettings> {
  const mode = await settingsStore.get<DictSourceMode>("app", "dictMode", "auto");
  const popupFields = await settingsStore.get<Record<string, boolean>>("app", "dictPopupFields", DEFAULT_POPUP_FIELDS);
  // D440：旧键 dictVocabKinds 里的语言桶是旧版面板逐次勾选留下的，会盖过「全部语言」的新配置，故换新键，只沿用「全部语言」一项
  const saved = await settingsStore.get<CardKindsMap | null>("app", "dictCardKinds", null);
  const old = saved ? null : await settingsStore.get<CardKindsMap | null>("app", "dictVocabKinds", null);
  const cardKinds = saved ?? (Array.isArray(old?.["*"]) ? { "*": old["*"] } : {});
  return {
    mode: mode === "local" || mode === "online" ? mode : "auto",
    popupFields: { ...DEFAULT_POPUP_FIELDS, ...(popupFields || {}) },
    cardKinds: cardKinds && typeof cardKinds === "object" ? cardKinds : {},
  };
}

export function buildManager(mode: DictSourceMode): DictionaryManager {
  const providers: DictionaryProvider[] = [
    onlineProvider("free-dictionary-api", ["en"]),
    localProvider(),
  ];
  return new DictionaryManager({ mode, providers, cache: sharedCache, timeoutMs: 12000 });
}

export interface LookupWordOptions {
  /** 查词面板手动切换的语言（"auto"=未手动选择）；D35 优先级链最高位 */
  languageHint?: string;
  /** 书籍语言属性（library_items.lang）；D35 优先级链第四位 */
  bookLanguage?: string;
  /** 选区所在句；D35 优先级链第三位（句含假名→ja） */
  sentence?: string;
  /** 选区注音读音（furigana.ts rubyReading） */
  reading?: string;
}

export async function lookupWord(rawText: string, opts: LookupWordOptions = {}): Promise<DictLookupResult & { mode: DictSourceMode }> {
  const { mode } = await loadDictSettings();
  const manager = buildManager(mode);
  const result = await manager.lookup(rawText, {
    languageHint: opts.languageHint,
    bookLanguage: opts.bookLanguage,
    sentence: opts.sentence,
    reading: opts.reading,
  });
  return { ...result, mode };
}

export function buildReadingContext(opts: {
  selectedText: string;
  contextText?: string;
  /** D456：选中词在 contextText 中的位置 */
  contextOffset?: number | null;
  documentId?: string | null;
  chapterId?: string | number | null;
  cfi?: string | null;
  pageIndex?: number | null;
  anchorText?: string | null;
}): ReadingContext {
  const normalized = normalizeWord(opts.selectedText);
  const sentence = extractSentence(opts.contextText || "", opts.selectedText, opts.contextOffset);
  return {
    documentId: opts.documentId ?? null,
    chapterId: opts.chapterId ?? null,
    cfi: opts.cfi ?? null,
    pageIndex: opts.pageIndex ?? null,
    anchorText: opts.anchorText ?? null,
    selectedText: opts.selectedText,
    normalizedWord: normalized,
    sentence,
  };
}

/** 云端优先，失败时回退系统语音。 */
export function speakText(text: string, lang?: string): void {
  void speak(text, { lang, kind: "word" });
}

/** 词典语言码 → TTS BCP-47 标签 */
export function ttsLangTag(lang: string): string {
  const map: Record<string, string> = {
    en: "en-US", ja: "ja-JP", zh: "zh-CN", ko: "ko-KR", fr: "fr-FR",
    de: "de-DE", es: "es-ES", ru: "ru-RU", la: "it-IT",
  };
  const tag = (lang || "").replace("_", "-");
  if (langSpeech(tag)) return resolveVariant(tag).locale;
  return map[tag.toLowerCase()] ?? "en-US";
}

/** v49.237 / D410：在线词典音频经主进程下载固化（或直接使用已固化的 bookasset://），渲染层不再直连远程 URL。 */
async function resolveVocabAudioSrc(audio: string): Promise<string | null> {
  if (isBookassetAudio(audio) || NUIDICT_AUDIO_RE.test(audio)) return audio;
  const r = await window.dictAPI?.fetchAudio?.(audio, "workbench-assets").catch(() => null);
  return r && r.assetPath && isBookassetAudio(r.assetPath) ? r.assetPath : null;
}

/** 播放词条发音（在线真人音频 → 主进程固化后播放）；返回是否已播放 */
export async function playEntryAudio(d: { word?: string; audio?: string | null; language?: string | null }): Promise<boolean> {
  if (!d.audio) return false;
  const src = await resolveVocabAudioSrc(d.audio);
  if (!src) return false;
  return startSrc(src, src);
}

/** 查词面板发音：词典录音 → 配置的 TTS → 系统语音（后两级在 speak 内回落） */
let entrySeq = 0;
export async function speakEntry(d: { word: string; speech?: string; audio?: string | null; language?: string | null }): Promise<void> {
  const my = ++entrySeq;
  // 连点时前一次播放会被打断：由后一次负责，不再回落
  if ((await playEntryAudio(d)) || my !== entrySeq) return;
  speakText(d.speech || d.word, ttsLangTag(d.language ?? ""));
}

/** 复习卡单词发音（v32 用户定稿：设置 audioSource="online" 时优先在线真人音频、缺失回落 TTS；
 *  v49.220 / D392 起 TTS 本身为「云端优先、失败回落系统语音」；v49.237 / D410 起在线音频经主进程固化）。 */
export async function playVocabAudio(d: { word?: string; speech?: string; audio?: string | null; language?: string | null }): Promise<void> {
  const mode = await settingsStore.get<"tts" | "online">("app", "dictAudioSource", "tts");
  if (mode === "online" && d.audio) {
    const src = await resolveVocabAudioSrc(d.audio);
    if (src) {
      void playSrc(src);
      return;
    }
  }
  speakText(d.speech || d.word || "", ttsLangTag(d.language ?? ""));
}

/**
 * 「重新生成发音」（单词喇叭）：只针对 TTS 发音——这次点击若会播放词典真人录音（recording＝true），
 * 如实返回 code="recording"（录音是固定的，不存在重新生成）；否则与 speakText 同一请求参数强制重新合成并播放。
 */
export async function regenerateWordAudio(
  d: { word?: string; speech?: string; language?: string | null },
  recording: boolean
): Promise<RegenerateResult> {
  const word = String(d.word ?? "").trim();
  if (recording) return { ok: false, code: "recording" };
  if (!word) return { ok: false, code: "request" };
  return regenerateAudio({ id: word, source: { text: d.speech || word, lang: ttsLangTag(d.language ?? ""), kind: "word" } });
}

/** 播放已落盘音频（bookasset:// / nuitts://）；远程 URL 一律不直连（调用方须先经主进程固化） */
export function playAudioUrl(url: string): void {
  if (!url) return;
  if (/^(?:bookasset|nuitts):\/\//.test(url)) {
    void playSrc(url);
    return;
  }
  if (typeof console !== "undefined") console.warn("[dict] 已阻止渲染层直连远程音频地址（须经主进程固化）");
}
