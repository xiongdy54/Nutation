// M7 单词弹窗 DictPanel（v32，D31；v49.266 / D439 重排）——阅读辅助优先，非完整词典页。
// 自上而下：标题栏 → 工具栏（词典页签 + 语言）→ 词条 → 候选卡 → 反查。
// 显示哪些字段、出哪些卡都在设置里配好。在线查询绝不阻塞阅读器与本机词典。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DictionaryEntry, ReadingContext } from "../lib/dict";
import { guessLanguage, wordCandidates } from "../lib/dict";
import type { MdictHit, MdictReverseGroup } from "../lib/dictClient";
import { useT } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { asJapanese } from "../lib/dictParts";
import { useDictConfig } from "../lib/useDictConfig";
import { kindsFor } from "../lib/vocabPresets";
import DictBrowse, { type EditDictImage } from "./DictBrowse";
import DictCards, { type AcceptVocab } from "./DictCards";
import { entryToHit } from "./DictRecord";
import Dropdown from "./Dropdown";
import { IconClose, IconKgSearch } from "./icons";

export interface DictPanelState {
  selectedText: string;
  sentence: string;
  /** D441：本次查词判定的语言 */
  lang?: string;
  /** 由工具栏按钮打开：光标直接落在查词框 */
  autoFocus?: boolean;
  running: boolean;
  error?: string | null;
  entry?: DictionaryEntry | null;
}

// v38（D35）：语言切换选项（自动 + 常用四语；更多语言走书籍语言属性）
const DICT_LANG_OPTIONS: { value: string; label: string }[] = [
  { value: "auto", label: "自动" },
  { value: "en", label: "英语" },
  { value: "ja", label: "日语" },
  { value: "zh", label: "中文" },
  { value: "ko", label: "韩语" },
];

export function DictPanel({
  panel,
  reading,
  manualLang,
  onClose,
  onLookup,
  onRetry,
  onUseLocal,
  onSelectLanguage,
  onAcceptCard,
  onEditImage,
  tools,
  lead,
  bodyHidden = false,
}: {
  panel: DictPanelState;
  reading: ReadingContext | null;
  /** v38（D35）：当前手动语言（null=自动路由） */
  manualLang?: string | null;
  onClose: () => void;
  /** D441：查词框里手动输入的词 */
  onLookup: (text: string) => void;
  onRetry: () => void;
  onUseLocal: () => void;
  /** v38（D35）：语言切换重查（"auto"=清除手动选择） */
  onSelectLanguage: (lang: string) => void;
  onAcceptCard: AcceptVocab;
  /** D440：词典配图 → 裁剪 / 图片挖空 */
  onEditImage?: EditDictImage;
  /** D456（查词小窗）：关闭钮前的按钮、查词框与词条之间的内容、没有词时只留查词框 */
  tools?: ReactNode;
  lead?: ReactNode;
  bodyHidden?: boolean;
}) {
  const T = useT();
  const config = useDictConfig();
  const cardKinds = config?.cardKinds;
  const kindsOf = useCallback((lang: string) => kindsFor(cardKinds, lang), [cardKinds]);
  // D438：本机 MDict 词典的内容（查词与反查都在这里）；与在线查询互不等待
  const word = panel.selectedText.trim();
  const words = useMemo(() => [...new Set([word, ...wordCandidates(word)])], [word]);
  const [query, setQuery] = useState(word);
  useEffect(() => setQuery(word), [word]);
  const bodyRef = useRef<HTMLDivElement>(null);
  // 不用 autoFocus 属性：此刻面板还在屏幕外，浏览器会滚动祖先来露出光标（D442）
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (panel.autoFocus) inputRef.current?.focus({ preventScroll: true }); }, [panel]);
  const [local, setLocal] = useState<{ words: string[]; hits: MdictHit[] } | null>(null);
  const [opened, setOpened] = useState<MdictHit | null>(null); // 从反查点开的词条
  const [reverse, setReverse] = useState<{ busy: boolean; groups: MdictReverseGroup[] } | null>(null);
  const acceptedKeys = useMemo(() => new Set<string>(), [words]);
  useEffect(() => {
    let live = true;
    setOpened(null);
    setReverse(null);
    bodyRef.current?.scrollTo({ top: 0 });
    void (window.dictAPI?.search?.(words) ?? Promise.resolve([])).then((hits) => { if (live) setLocal({ words, hits }); }, () => { if (live) setLocal({ words, hits: [] }); });
    return () => { live = false; };
  }, [words]);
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

  const ready = local?.words === words;
  const baseLang = manualLang && manualLang !== "auto" ? manualLang : panel.lang || panel.entry?.language || guessLanguage(word, panel.sentence);
  const hits = useMemo(() => {
    const own = ready ? [...local!.hits].sort((a, b) => Number(b.lang === baseLang) - Number(a.lang === baseLang)) : [];
    // 查询摘要若来自同一部本机词典，就不再单列；本机结果未到时先不显示摘要，免得内容跳动
    return ready && panel.entry && !own.some((h) => h.name === panel.entry?.source) ? [...own, entryToHit(panel.entry)] : own;
  }, [ready, local, panel.entry, baseLang]);
  const shown = useMemo(() => {
    const list = opened ? [opened] : hits;
    return baseLang === "ja" ? list.map((h) => ({ ...h, entries: h.entries.map(asJapanese) })) : list;
  }, [opened, hits, baseLang]);

  const runReverse = () => {
    setReverse({ busy: true, groups: [] });
    void (window.dictAPI?.reverse?.(word) ?? Promise.resolve([])).then((groups) => setReverse({ busy: false, groups }), () => setReverse({ busy: false, groups: [] }));
  };
  const openHit = (sourceId: string, id: number) => void window.dictAPI?.entry(sourceId, id).then((r) => {
    if (!r) return;
    setOpened(r);
    bodyRef.current?.scrollTo({ top: 0 });
  });

  const activeLang = DICT_LANG_OPTIONS.some((option) => option.value === manualLang) ? manualLang || "auto" : "auto";
  const activeLangLabel = DICT_LANG_OPTIONS.find((option) => option.value === activeLang)?.label ?? "自动";
  const languageSelect = (
    <div className="dict-lang-select" role="group" aria-label={T("查词语言")}>
      <Dropdown
        value={activeLang}
        options={DICT_LANG_OPTIONS.map((option) => ({ value: option.value, label: T(option.label) }))}
        onChange={onSelectLanguage}
        title={activeLang === "auto" ? T("自动：按词内/句子/书籍语言识别") : T("以{lang}查词", { lang: T(activeLangLabel) })}
        align="right"
      />
    </div>
  );

  return (
    <div className="ai-panel dict-panel">
      <div className="ai-panel-head">
        <div className="dict-search" role="search">
          <button type="button" className="icon-btn" title={T("查词")} aria-label={T("查词")} onClick={() => onLookup(query)}><IconKgSearch size={14} /></button>
          <input
            ref={inputRef}
            type="text"
            value={query}
            maxLength={60}
            spellCheck={false}
            autoComplete="off"
            enterKeyHint="search"
            placeholder={T("输入要查的词")}
            aria-label={T("输入要查的词")}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || isImeComposing(e)) return;
              e.preventDefault();
              onLookup(query);
            }}
          />
        </div>
        {tools}
        <button className="icon-btn" title={T("关闭")} aria-label={T("关闭")} onClick={onClose}><IconClose size={16} /></button>
      </div>
      {lead}
      <div className="ai-panel-body dict-view" ref={bodyRef} hidden={bodyHidden}>
        {config && (
          <DictBrowse
            key={`${word}\u0000${opened ? `${opened.sourceId}:${opened.entries[0]?.id}` : ""}`}
            hits={shown}
            lang={baseLang}
            config={config}
            kindsOf={kindsOf}
            onEditImage={onEditImage}
            leading={opened ? <button type="button" className="dict-more" onClick={() => setOpened(null)}>{T("返回查词结果")}</button> : undefined}
            trailing={languageSelect}
            cards={(parts, hit) => reading && <DictCards key={hit.sourceId} parts={parts} hit={hit} reading={reading} acceptedKeys={acceptedKeys} onAccept={onAcceptCard} />}
          />
        )}
        {panel.running && !shown.length && <div className="ai-streaming mono">{T("正在查询…（在线失败可重试或切本地，不阻塞阅读）")}</div>}
        {panel.error && !panel.running && ready && !shown.length && (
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
        {word && ready && !shown.length && !panel.running && !panel.error && (
          <div className="dict-meta">{T("未找到释义，可换本地词典重试，或手动制卡。")}</div>
        )}
        {word && ready && (
          <div className="dict-reverse">
            {!reverse && <button type="button" className="dict-more" onClick={runReverse}>{T("反查：找释义里含有它的词")}</button>}
            {reverse?.busy && <div className="dict-meta">{T("正在反查…")}</div>}
            {reverse && !reverse.busy && !reverse.groups.length && <div className="dict-meta">{T("没有词条的释义包含这段文字")}</div>}
            {reverse?.groups.map((g) => (
              <section key={g.sourceId}>
                <div className="dict-reverse-source">{g.name}<span>{g.hits.length}</span></div>
                {g.hits.map((h) => (
                  <button key={h.id} type="button" className="dict-reverse-item" onClick={() => openHit(g.sourceId, h.id)}>
                    {h.word}<span className="dict-tr">{h.snippet}</span>
                  </button>
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
