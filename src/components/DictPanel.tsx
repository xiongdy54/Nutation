// M7 单词弹窗 DictPanel（v32，D31）——阅读辅助优先，非完整词典页。
// 默认层级：[拼写]→[音标+播放]→[1–2 条释义]→[候选卡草稿]→来源徽标；其余字段按 popupFields + capabilities 显隐。
// 异步三态：原文即显→Loading→填充/错误（重试/切本地），在线绝不阻塞阅读器。
import { useEffect, useRef, useState } from "react";
import type { CardDraft } from "../lib/cards";
import type { DictionaryEntry, ReadingContext, VocabDraft } from "../lib/dict";
import { buildVocabDrafts, editVocabDraft, vocabDraftToCardDraft } from "../lib/dict";
import { speechText } from "../lib/jaInflect";
import { DEFAULT_POPUP_FIELDS, playEntryAudio, regenerateWordAudio, speakText, ttsLangTag } from "../lib/dictClient";
import { IconVolume } from "./icons";
import { RegenGlyph, useRegenerate } from "./media/useRegenerate";
import { useT } from "../lib/i18n";
import CardSuggestions from "./genui/CardSuggestions";
import Dropdown from "./Dropdown";

export interface DictPanelState {
  selectedText: string;
  sentence: string;
  running: boolean;
  error?: string | null;
  entry?: DictionaryEntry | null;
  providerId?: string | null;
  fromCache?: boolean;
  mode?: string;
}

// v38（D35）：语言切换选项（自动 + 常用四语；更多语言走书籍语言属性）
const DICT_LANG_OPTIONS: { value: string; label: string }[] = [
  { value: "auto", label: "自动" },
  { value: "en", label: "英语" },
  { value: "ja", label: "日语" },
  { value: "zh", label: "中文" },
  { value: "ko", label: "韩语" },
];

const FIELD_LABELS: { key: string; label: string }[] = [
  { key: "spelling", label: "拼写" },
  { key: "pronunciation", label: "音标" },
  { key: "audio", label: "发音" },
  { key: "definition", label: "释义" },
  { key: "partOfSpeech", label: "词性" },
  { key: "examples", label: "例句" },
  { key: "synonyms", label: "同义词" },
  { key: "antonyms", label: "反义词" },
  { key: "etymology", label: "词源" },
];

function VocabCardDrafts({
  entry,
  reading,
  onAccept,
}: {
  entry: DictionaryEntry;
  reading: ReadingContext;
  onAccept: (entry: DictionaryEntry, ctx: ReadingContext, draft: VocabDraft) => Promise<void>;
}) {
  const T = useT();
  const [drafts, setDrafts] = useState<VocabDraft[]>(() => buildVocabDrafts(entry, reading));
  const [accepted, setAccepted] = useState<Set<number>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(new Set<number>());

  async function accept(_draft: CardDraft, index: number, edited?: Partial<CardDraft>) {
    if (pending.current.has(index) || accepted.has(index)) return;
    const current = drafts[index];
    if (!current) return;
    pending.current.add(index);
    setError(null);
    setAccepted((prev) => new Set([...prev, index]));
    try {
      await onAccept(entry, reading, edited ? editVocabDraft(current, edited) : current);
    } catch (err) {
      setAccepted((prev) => {
        const next = new Set(prev);
        next.delete(index);
        return next;
      });
      setError(T("生成失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }));
    } finally {
      pending.current.delete(index);
    }
  }

  return (
    <>
      {error && <div className="ai-error">{error}</div>}
      <CardSuggestions
        showLint={false}
        panel={{
          kind: "cards",
          drafts: drafts.map(vocabDraftToCardDraft),
          accepted,
          running: false,
        }}
        onAccept={accept}
        onAcceptOcclusion={async () => {}}
        onEdit={(index, patch) => {
          setDrafts((prev) => prev.map((draft, i) => (i === index ? editVocabDraft(draft, patch) : draft)));
        }}
        onSearchBackground={() => {}}
      />
    </>
  );
}

export function DictPanel({
  panel,
  reading,
  popupFields,
  manualLang,
  onClose,
  onRetry,
  onUseLocal,
  onSelectLanguage,
  onAcceptCard,
}: {
  panel: DictPanelState;
  reading: ReadingContext | null;
  popupFields: Record<string, boolean>;
  /** v38（D35）：当前手动语言（null=自动路由） */
  manualLang?: string | null;
  onClose: () => void;
  onRetry: () => void;
  onUseLocal: () => void;
  /** v38（D35）：语言切换重查（"auto"=清除手动选择） */
  onSelectLanguage: (lang: string) => void;
  onAcceptCard: (entry: DictionaryEntry, ctx: ReadingContext, draft: VocabDraft) => Promise<void>;
}) {
  const T = useT();
  const [showAll, setShowAll] = useState(false);
  // 查词失败时列出已装词典——帮用户分辨「在线挂了/没装对应语言的词典」
  // （CC-CEDICT 头词是中文，英文词查不到属预期，需装 ECDICT——2026-09-14 用户实测反馈）
  const [installed, setInstalled] = useState<{ name: string; format: string; entry_count: number }[]>([]);
  useEffect(() => {
    if (!panel.error) return;
    void window.dictAPI?.sources().then((s) => {
      const list = (s as { name: string; format: string; entry_count: number; enabled: number }[] | undefined) ?? [];
      setInstalled(list.filter((x) => x.enabled));
    }).catch(() => {});
  }, [panel.error]);
  const fields = { ...DEFAULT_POPUP_FIELDS, ...(popupFields || {}) };
  const entry = panel.entry ?? null;
  const caps = new Set(entry?.capabilities ?? []);
  const can = (c: string) => caps.size === 0 || caps.has(c as never);
  const activeLang = DICT_LANG_OPTIONS.some((option) => option.value === manualLang) ? manualLang || "auto" : "auto";
  const activeLangLabel = DICT_LANG_OPTIONS.find((option) => option.value === activeLang)?.label ?? "自动";
  const languageTitle = activeLang === "auto"
    ? T("自动：按词内/句子/书籍语言识别")
    : T("以{lang}查词", { lang: T(activeLangLabel) });
  const languageSelect = (
    <div className="dict-lang-select" role="group" aria-label={T("查词语言")}>
      <Dropdown
        value={activeLang}
        options={DICT_LANG_OPTIONS.map((option) => ({ value: option.value, label: T(option.label) }))}
        onChange={onSelectLanguage}
        title={languageTitle}
        align="right"
      />
    </div>
  );

  // 「重新生成发音」：有真人录音时点击播放的是录音（不可重新生成），否则重新合成 TTS
  // D432：日语按词典假名朗读，避免语音服务读错汉字
  const speech = entry ? (entry.language === "ja" ? speechText(entry.word, entry.reading || entry.pronunciation) : entry.word) : "";
  const regen = useRegenerate(entry ? () => regenerateWordAudio({ ...entry, speech }, !!entry.audio) : null);
  const speak = () => {
    if (!entry) return;
    // v49.237 / D410：在线真人音频经主进程固化后播放（渲染层不直连）；无音频 / 固化失败回落 TTS
    void playEntryAudio(entry).then((played) => {
      if (!played) speakText(speech, ttsLangTag(entry.language));
    });
  };

  return (
    <div className="ai-panel dict-panel">
      <div className="ai-panel-head">
        <span className="ai-panel-title">{T("查词")}{panel.fromCache ? T("（缓存）") : ""}</span>
        <button className="icon-btn" title={T("关闭")} onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
      <div className="ai-panel-body">
        {!entry && <div className="dict-lang-only">{languageSelect}</div>}
        {panel.running && <div className="ai-streaming mono">{T("正在查询…（在线失败可重试或切本地，不阻塞阅读）")}</div>}
        {panel.error && !panel.running && (
          <div className="ai-error">
            {panel.error}
            {installed.length > 0 && (
              <div className="dict-meta mt-2">
                {T("已装词典：")}{installed.map((s) => T("{name}（{n} 词条）", { name: s.name, n: s.entry_count })).join(T("、"))}
                {installed.every((s) => s.format.startsWith("cedict")) && T(" —— CC-CEDICT 是中→英词典（头词为中文），查英文单词请安装 ECDICT 完整版")}
              </div>
            )}
            {installed.length === 0 && (
              <div className="dict-meta mt-2">{T("尚未安装任何本地词典——设置 → 词典/下载 一键安装。")}</div>
            )}
            <div className="ai-actions mt-2">
              <button className="btn btn-outline btn-sm" onClick={onRetry}>{T("重试")}</button>
              <button className="btn btn-outline btn-sm" onClick={onUseLocal}>{T("使用本地词典")}</button>
            </div>
          </div>
        )}
        {entry && (
          <>
            <div className="dict-word-row">
              {fields.spelling && <div className="dict-word">{entry.word}{entry.reading && entry.reading !== entry.word ? `（${entry.reading}）` : ""}</div>}
              {languageSelect}
            </div>
            <div className="dict-pron-row">
              {fields.pronunciation && entry.pronunciation && can("pronunciation") && (
                <span className="dict-phon mono">{entry.pronunciation}</span>
              )}
              {fields.audio && (
                <button className={`btn btn-outline btn-sm${regen.className}`} title={regen.title(T("播放发音"))} aria-label={regen.label(T("播放发音"))} {...regen.bind} onClick={speak}><RegenGlyph base={<IconVolume />} armed={regen.armed} busy={regen.busy} /></button>
              )}
            </div>
            {fields.definition && (
              <div className="dict-defs">
                {entry.definitions.slice(0, showAll ? 6 : 2).map((d, i) => (
                  <div key={i} className="dict-def">{i + 1}. {d}</div>
                ))}
              </div>
            )}
            {entry.definitions.length > 2 && (
              <div className="ai-actions">
                <button className="btn btn-outline btn-sm" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? T("收起") : T("展开全部 {n} 条", { n: entry.definitions.length })}
                </button>
              </div>
            )}
            {reading && (
              <div className="dict-card-section">
                <VocabCardDrafts
                  key={`${entry.source}\u0000${entry.word}\u0000${entry.language}\u0000${reading.selectedText}\u0000${reading.sentence}`}
                  entry={entry}
                  reading={reading}
                  onAccept={onAcceptCard}
                />
              </div>
            )}
            {fields.partOfSpeech && entry.partOfSpeech?.length && can("partOfSpeech") ? (
              <div className="dict-meta">{T("词性：")}{entry.partOfSpeech.join(" / ")}</div>
            ) : null}
            {fields.examples && entry.examples?.length && can("examples") ? (
              <div className="dict-meta">{T("例句：")}{entry.examples.slice(0, 2).join(" ／ ")}</div>
            ) : null}
            {fields.synonyms && entry.synonyms?.length && can("synonyms") ? (
              <div className="dict-meta">{T("同义：")}{entry.synonyms.slice(0, 6).join("，")}</div>
            ) : null}
            {fields.antonyms && entry.antonyms?.length && can("antonyms") ? (
              <div className="dict-meta">{T("反义：")}{entry.antonyms.slice(0, 6).join("，")}</div>
            ) : null}
            {fields.etymology && entry.etymology && can("etymology") ? (
              <div className="dict-meta">{T("词源：")}{entry.etymology}</div>
            ) : null}
            {reading?.sentence && (
              <div className="dict-meta">{T("原句：")}{reading.sentence}</div>
            )}
            <div className="dict-meta mono">{T("来源：")}{entry.source}{panel.providerId ? `（${panel.providerId}）` : ""}{panel.mode ? ` · ${panel.mode}` : ""}</div>
          </>
        )}
        {!entry && !panel.running && !panel.error && (
          <div className="dict-meta">{T("未找到释义，可换本地词典重试，或手动制卡。")}</div>
        )}
      </div>
    </div>
  );
}

export { FIELD_LABELS };
