// v49.266 / D439：设置「查词面板」——点选显示字段与候选卡片，右侧用已装词典的真实内容即时预览。
// 预览只查本机词典，不联网、不请求 AI。
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { languageLabel, vocabDraftToCardDraft, wordCandidates, type PresetKind } from "../lib/dict";
import { recordLang, type CardPart } from "../lib/dictParts";
import { buildManager, buildReadingContext, type MdictEntry, type MdictHit } from "../lib/dictClient";
import type { CardDraft } from "../lib/cards";
import { useT } from "../lib/i18n";
import { isImeComposing } from "../lib/ime";
import { settingsStore } from "../lib/settings";
import { useDictConfig } from "../lib/useDictConfig";
import { sampleAiDrafts } from "../lib/vocabAi";
import { ALL_LANGS, CARD_PRESETS, PRESET_SOURCES, kindsFor, ownKinds, presetsFor, toggleKind } from "../lib/vocabPresets";
import DictBrowse from "./DictBrowse";
import { groupTitle, localCards } from "./DictCards";
import { entryToHit } from "../lib/dictParts";
import { FIELD_LABELS } from "./DictRecord";
import Dropdown from "./Dropdown";
import DraftFace from "./genui/DraftFace";

const LANGS = ["en", "ja", "ko", "fr", "de", "es", "ru", "zh"];
/** 预览词与它的原句 */
const SAMPLES: Record<string, [string, string]> = {
  en: ["reluctant", "He was reluctant to admit his mistake."],
  ja: ["道端", "ある朝、小さなうさぎが道端の土手の上に座っていました。"],
  ko: ["기억", "그날의 기억이 아직도 생생하다."],
  fr: ["souvenir", "Je garde un bon souvenir de ce voyage."],
  de: ["Erinnerung", "Die Erinnerung an diesen Tag bleibt."],
  es: ["recuerdo", "Guardo un buen recuerdo de aquel viaje."],
  ru: ["память", "У неё хорошая память на лица."],
  zh: ["踌躇", "他在门口踌躇了一会儿。"],
};
/** 没有可用词典时的内置样例 */
const BUILT_IN: Record<string, MdictEntry> = {
  ja: {
    id: 0, word: "道端", reading: "みちばた", forms: [], phons: [], sounds: [],
    items: [
      { t: "pos", text: "名詞" },
      { t: "def", text: "道のほとり。路傍。", tr: "道边，路旁。" },
      { t: "ex", text: "―に車を止める", tr: "把车停在路边" },
      { t: "syn", text: "路傍・沿道・道の辺" },
    ],
  },
  en: {
    id: 0, word: "reluctant", reading: "", forms: [], phons: ["rɪˈlʌktənt"], sounds: [],
    items: [
      { t: "pos", text: "adj." },
      { t: "def", text: "hesitating before doing something because you do not want to do it", tr: "不情愿的；勉强的" },
      { t: "ex", text: "She was reluctant to admit she was wrong.", tr: "她不愿承认自己错了。" },
      { t: "syn", text: "unwilling, hesitant, disinclined" },
      { t: "ant", text: "willing, eager" },
      { t: "note", text: "from Latin reluctari “struggle against”: re- (against) + luctari (struggle)", label: "etymology" },
    ],
  },
};

async function lookup(word: string, lang: string): Promise<MdictHit[]> {
  const own = (await window.dictAPI?.search?.([...new Set([word, ...wordCandidates(word)])]).catch(() => [])) ?? [];
  if (own.length) return [...own].sort((a, b) => Number(b.lang === lang) - Number(a.lang === lang));
  const hit = await buildManager("local").lookup(word, { languageHint: lang }).catch(() => null);
  return hit ? [entryToHit(hit.entry)] : [];
}

function PreviewCards({ parts, hit, lang, sentence, kinds }: { parts: CardPart[]; hit: MdictHit; lang: string; sentence: [string, string]; kinds: PresetKind[] }) {
  const T = useT();
  const [word, text] = sentence;
  const list = localCards(parts, buildReadingContext({ selectedText: word, contextText: text }));
  const ai = sampleAiDrafts(kinds, lang);
  const missing = CARD_PRESETS.filter((p) => p.source !== "ai" && kinds.includes(p.kind) && !list.some((x) => x.draft.kind === p.kind));
  if (!kinds.length) return <div className="dict-meta">{T("没有选择候选卡片，查词时只显示词条内容。")}</div>;
  return (
    <div className="dict-cards">
      {list.map(({ key, draft, entry, group }, i) => (
        <Fragment key={key}>
          {hit.entries.length > 1 && group !== list[i - 1]?.group && <h6 className="dict-cards-title">{groupTitle(hit, group)}</h6>}
          <div className="ai-draft card-outlined">
            <DraftFace draft={{ ...vocabDraftToCardDraft(draft), dictJson: { language: entry.language, kind: draft.kind } as CardDraft["dictJson"] }} />
          </div>
        </Fragment>
      ))}
      {ai.map((d, i) => (
        <div key={d.kind + i} className="ai-draft card-outlined">
          <DraftFace draft={{ ...vocabDraftToCardDraft(d), dictJson: { language: lang === "ja" ? "ja" : "en", kind: d.kind } as CardDraft["dictJson"] }} meta={<span>{T("AI 示例")}</span>} />
        </div>
      ))}
      {missing.length > 0 && <div className="dict-meta">{T("这个词缺少所需内容，不会出现：{list}", { list: missing.map((p) => T(p.label)).join(T("、")) })}</div>}
    </div>
  );
}

export default function DictComposer() {
  const T = useT();
  const config = useDictConfig();
  const [scope, setScope] = useState(ALL_LANGS);
  const lang = scope === ALL_LANGS ? "en" : scope;
  const [previewLang, setPreviewLang] = useState<string | null>(null); // 「全部语言」时按装了什么词典挑
  const shownLang = scope === ALL_LANGS ? previewLang ?? lang : scope;
  const sample = SAMPLES[shownLang] ?? SAMPLES.en;
  const [typed, setTyped] = useState<{ lang: string; word: string } | null>(null);
  const word = typed?.lang === shownLang ? typed.word : sample[0];
  const [text, setText] = useState(word);
  useEffect(() => setText(word), [word]);
  const [found, setFound] = useState<{ word: string; hits: MdictHit[] } | null>(null);

  useEffect(() => {
    void window.dictAPI?.sources().then((list) => {
      const langs = (list as { lang?: string; enabled: number }[]).filter((s) => s.enabled).map((s) => s.lang ?? "");
      setPreviewLang(langs.includes("en") ? "en" : langs.find((l) => SAMPLES[l]) ?? "en");
    }, () => {});
  }, []);
  useEffect(() => {
    let live = true;
    void lookup(word, shownLang).then((hits) => { if (live) setFound({ word, hits }); }, () => { if (live) setFound({ word, hits: [] }); });
    return () => { live = false; };
  }, [word, shownLang]);

  const builtIn = found?.word === word && !found.hits.length && word === sample[0] ? BUILT_IN[shownLang] : undefined;
  const hits = useMemo<MdictHit[]>(
    () => (builtIn ? [{ sourceId: "sample", name: T("内置样例"), lang: shownLang, word, entries: [builtIn] }] : found?.word === word ? found.hits : []),
    [builtIn, found, word, shownLang, T],
  );

  const cardKinds = config?.cardKinds;
  const kindsOf = useCallback((l: string) => kindsFor(cardKinds, scope === ALL_LANGS ? ALL_LANGS : l), [cardKinds, scope]);
  if (!config) return null;
  const active = kindsFor(config.cardKinds, scope);
  const separate = scope !== ALL_LANGS && !!ownKinds(config.cardKinds, scope);
  const setField = (key: string) => void settingsStore.set("app", "dictPopupFields", { ...config.popupFields, [key]: !config.popupFields[key] });
  const setKinds = (map: typeof config.cardKinds) => void settingsStore.set("app", "dictCardKinds", map);
  const commit = () => {
    const w = text.trim();
    if (w) setTyped({ lang: shownLang, word: w });
    else setText(word);
  };

  return (
    <div className="dict-composer">
      <div className="dict-composer-options">
        <h5>{T("显示内容")}</h5>
        <div className="check-row">
          {FIELD_LABELS.map((f) => (
            <label key={f.key} className="check-inline">
              <input type="checkbox" checked={!!config.popupFields[f.key]} onChange={() => setField(f.key)} />
              {T(f.label)}
            </label>
          ))}
        </div>
        <h5>
          <span>{T("候选卡片")}</span>
          <Dropdown
            value={scope}
            options={[ALL_LANGS, ...LANGS].map((l) => ({ value: l, label: l === ALL_LANGS ? T("全部语言") : `${T(languageLabel(l))}${ownKinds(config.cardKinds, l) ? " ·" : ""}` }))}
            onChange={setScope}
            title={T("为某种语言单独配置；未单独配置的语言跟随「全部语言」")}
          />
        </h5>
        {PRESET_SOURCES.map((s) => {
          const list = presetsFor(scope).filter((p) => p.source === s.id);
          return (
            <div key={s.id} className="dict-composer-source">
              <div className="dict-composer-label">{T(s.label)}</div>
              <div>
                <div className="check-row">
                  {list.map((p) => (
                    <label key={p.kind} className="check-inline">
                      <input type="checkbox" checked={active.includes(p.kind)} onChange={() => setKinds(toggleKind(config.cardKinds, scope, p.kind))} />
                      {T(p.label)}
                    </label>
                  ))}
                </div>
                {s.id === "ai" && <p className="dict-composer-note">{T("开启后，查词时会把单词、释义和原句发给已配置的 AI 服务，生成的卡片逐张追加在末尾。")}</p>}
              </div>
            </div>
          );
        })}
        {separate && (
          <button type="button" className="dict-more" onClick={() => {
            const { [scope]: _own, ...rest } = config.cardKinds;
            setKinds(rest);
          }}>{T("恢复为跟随「全部语言」")}</button>
        )}
      </div>
      <div className="dict-composer-preview" data-testid="dict-preview">
        <input
          type="text"
          value={text}
          aria-label={T("预览用的单词")}
          title={T("换一个词预览")}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === "Enter") commit();
          }}
        />
        <div className="dict-view">
          {hits.length > 0 && (
            <DictBrowse
              key={word}
              hits={hits}
              lang={shownLang}
              config={config}
              kindsOf={kindsOf}
              cards={(parts, hit) => {
                const l = recordLang(hit, hit.entries[0], shownLang);
                return <PreviewCards parts={parts} hit={hit} lang={l} sentence={word === sample[0] ? sample : [word, word]} kinds={kindsOf(l)} />;
              }}
            />
          )}
          {found?.word === word && !hits.length && <div className="dict-meta">{T("已安装的词典里没有这个词")}</div>}
        </div>
      </div>
    </div>
  );
}
