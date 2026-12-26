// v49.265 / D438、v49.266 / D439：侧边词典的词条内容——在线摘要与各部 MDict 词典共用这一套样式。
// 显示哪些字段由设置决定。v49.267 / D440：每个字段的条目都能点选（可多选），点一条就为它出一组候选卡，再点取消。
import { useState, type ReactNode } from "react";
import type { DictionaryEntry } from "../lib/dict";
import { dictLangTag } from "../lib/dict";
import { regenerateWordAudio, speakEntry, type MdictEntry, type MdictHit, type MdictItem } from "../lib/dictClient";
import { useT } from "../lib/i18n";
import { isKana, speechText, toHiragana } from "../lib/jaInflect";
import { PLAIN_ID, isEtymology, pickKey, type Picks } from "../lib/dictParts";
import { locateHeadword, splitWords } from "../lib/vocabPresets";
import { playSrc } from "../lib/tts/client";
import { IconVolume } from "./icons";
import { RegenGlyph, useRegenerate } from "./media/useRegenerate";

export const FIELD_LABELS: { key: string; label: string }[] = [
  { key: "spelling", label: "拼写" },
  { key: "pronunciation", label: "音标" },
  { key: "audio", label: "发音" },
  { key: "partOfSpeech", label: "词性" },
  { key: "definition", label: "释义" },
  { key: "examples", label: "例句" },
  { key: "synonyms", label: "同义词" },
  { key: "antonyms", label: "反义词" },
  { key: "etymology", label: "词源" },
  { key: "notes", label: "补充" },
  { key: "images", label: "图片" },
];

/** 在线 / 摘要词条 → 与 MDict 相同的结构 */
export function entryToHit(entry: DictionaryEntry): MdictHit {
  const items: MdictItem[] = [
    ...(entry.partOfSpeech ?? []).filter((p) => p && !/\d/.test(p)).map((text) => ({ t: "pos" as const, text })), // ECDICT 频次码不显示
    ...entry.definitions.map((text) => ({ t: "def" as const, text })),
    ...(entry.examples ?? []).map((text) => ({ t: "ex" as const, text })),
    ...(entry.synonyms?.length ? [{ t: "syn" as const, text: entry.synonyms.join("、") }] : []),
    ...(entry.antonyms?.length ? [{ t: "ant" as const, text: entry.antonyms.join("、") }] : []),
    ...(entry.etymology ? [{ t: "note" as const, text: entry.etymology, label: "etymology" }] : []),
  ];
  const pron = String(entry.pronunciation ?? "").trim().replace(/^[/[]+|[/\]]+$/g, "");
  const kana = entry.language === "ja" && isKana(toHiragana(pron));
  const reading = entry.reading || (kana ? pron : "");
  return {
    sourceId: PLAIN_ID, name: entry.source, lang: entry.language, word: entry.normalizedWord,
    entries: [{ id: 0, word: entry.word, reading: reading === entry.word ? "" : reading, forms: [], phons: pron && !kana ? [pron] : [], sounds: entry.audio ? [entry.audio] : [], items }],
  };
}

/** 词头发音：src 为词典录音；没有录音时走配置的 TTS，再回落系统语音 */
function WordSound({ word, reading, lang, src, onPlayed }: { word: string; reading: string; lang: string; src: string | null; onPlayed?: () => void }) {
  const T = useT();
  const speech = lang === "ja" ? speechText(word, reading) : word;
  const regen = useRegenerate(() => regenerateWordAudio({ word, speech, language: lang }, !!src));
  return (
    <button
      type="button"
      className={`icon-btn dict-play${regen.className}`}
      title={regen.title(T("播放发音"))}
      aria-label={regen.label(T("播放发音"))}
      {...regen.bind}
      onClick={() => {
        onPlayed?.();
        void speakEntry({ word, speech, audio: src, language: lang });
      }}
    >
      <RegenGlyph base={<IconVolume size={18} />} armed={regen.armed} busy={regen.busy} size={18} />
    </button>
  );
}

/** 一个字段：左侧小字标签，右侧内容；超出部分展开 */
function Field({ label, rows, limit }: { label: string; rows: ReactNode[]; limit: number }) {
  const T = useT();
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const more = rows.length - limit;
  return (
    <>
      <dt>{label}</dt>
      <dd>
        {all ? rows : rows.slice(0, limit)}
        {more > 0 && <button type="button" className="dict-more" onClick={() => setAll((v) => !v)}>{all ? T("收起") : T("展开其余 {n} 条", { n: more })}</button>}
      </dd>
    </>
  );
}

export default function DictRecord({ entry, index, lang, fields, picks, sound, images, onPick, onSound, onEditImage }: {
  entry: MdictEntry;
  /** 在本词典结果中的序号 */
  index: number;
  lang: string;
  fields: Record<string, boolean>;
  picks: Picks;
  /** 闪卡采用的录音 */
  sound: number;
  /** 裁剪后的图片：原地址 → 本地资产 */
  images: Record<string, string>;
  onPick: (key: string) => void;
  onSound: (sound: number) => void;
  /** 缺省＝不提供裁剪与挖空（设置预览） */
  onEditImage?: (item: MdictItem, key: string) => void;
}) {
  const T = useT();
  const tag = dictLangTag(lang);
  const rows = (keep: (i: MdictItem) => boolean) => entry.items.map((item, i) => ({ item, i })).filter((r) => keep(r.item));
  const pos = fields.partOfSpeech ? [...new Set(rows((i) => i.t === "pos").map((r) => r.item.text))] : [];
  const sub = [
    ...(fields.pronunciation ? [entry.reading, ...entry.phons.slice(0, 2).map((p) => `/${p}/`)] : []),
    pos.join(" / "),
  ].filter(Boolean);
  const toggle = (key: string) => {
    const on = picks.has(key);
    return { "aria-pressed": on, title: on ? T("取消选择") : T("用这一条制卡"), onClick: () => onPick(key) };
  };
  const play = (src: string) => (
    <button type="button" className="icon-btn dict-play-sm" title={T("播放发音")} aria-label={T("播放发音")} onClick={() => void playSrc(src)}><IconVolume size={14} /></button>
  );
  /** 一条内容：序号列 + 正文；整行可点选 */
  const row = (list: { item: MdictItem; i: number }[], body: (item: MdictItem) => ReactNode, pickable = true) => list.map(({ item, i }, n) => {
    const inner = (
      <>
        <span className="dict-num">{list.length > 1 ? n + 1 : ""}</span>
        <span className="dict-line">
          {item.label && item.label !== "etymology" && <span className="dict-line-label">{item.label}</span>}
          {body(item)}
          {item.tr && <span className="dict-tr">{item.tr}</span>}
        </span>
      </>
    );
    return (
      <div key={i} className="dict-item">
        {pickable ? <button type="button" className="dict-def" {...toggle(pickKey(index, i))}>{inner}</button> : <div className="dict-def">{inner}</div>}
        {item.audio && play(item.audio)}
      </div>
    );
  });
  const plain = (item: MdictItem) => <span lang={tag}>{item.text}</span>;
  const example = (item: MdictItem) => {
    const at = locateHeadword(item.text, entry.word, lang);
    return <span lang={tag}>{at ? <>{at.before}<b>{at.word}</b>{at.after}</> : item.text}</span>;
  };
  /** 近义 / 反义词逐词可点 */
  const words = (list: { item: MdictItem; i: number }[]) => list.map(({ item, i }) => {
    const all = splitWords([item.text], entry.word, 40);
    return (
      <div key={i} className="dict-words" lang={tag}>
        {all.length ? all.map((w) => <button key={w} type="button" className="dict-word-pick" {...toggle(pickKey(index, i, w))}>{w}</button>) : <span className="dict-line">{item.text}</span>}
      </div>
    );
  });
  const figures = rows((i) => i.t === "img" && !!i.url).map(({ item, i }) => {
    const key = pickKey(index, i);
    return (
      <div key={i} className="dict-figure">
        <button type="button" className="dict-image" {...toggle(key)}><img src={images[item.url!] ?? item.url} alt={item.text} loading="lazy" /></button>
        {onEditImage && <button type="button" className="dict-more" onClick={() => onEditImage(item, key)}>{T("裁剪或挖空")}</button>}
      </div>
    );
  });
  return (
    <section className="dict-record">
      {(fields.spelling || fields.audio || sub.length > 0 || entry.section) && (
        <header className="dict-head">
          {fields.spelling && <div className="dict-word" lang={tag}>{entry.word}</div>}
          {(sub.length > 0 || entry.section) && (
            <div className="dict-sub">
              {sub.map((x) => <span key={x} lang={tag}>{x}</span>)}
              {entry.section && <span className="dict-section" lang={tag}>{entry.section}</span>}
            </div>
          )}
          {fields.audio && (
            <div className="dict-sounds">
              {(entry.sounds.length ? entry.sounds.slice(0, 2) : [null]).map((x, i) => (
                <WordSound key={x ?? "tts"} word={entry.word} reading={entry.reading} lang={lang} src={x} onPlayed={i === sound ? undefined : () => onSound(i)} />
              ))}
            </div>
          )}
        </header>
      )}
      <dl className="dict-fields">
        {fields.definition && <Field label={T("释义")} limit={4} rows={row(rows((i) => i.t === "def"), plain)} />}
        {fields.examples && <Field label={T("例句")} limit={3} rows={row(rows((i) => i.t === "ex"), example)} />}
        {fields.synonyms && <Field label={T("同义词")} limit={3} rows={words(rows((i) => i.t === "syn"))} />}
        {fields.antonyms && <Field label={T("反义词")} limit={3} rows={words(rows((i) => i.t === "ant"))} />}
        {fields.etymology && <Field label={T("词源")} limit={2} rows={row(rows(isEtymology), plain)} />}
        {fields.notes && <Field label={T("补充")} limit={3} rows={row(rows((i) => i.t === "note" && !isEtymology(i)), plain, false)} />}
        {fields.images && <Field label={T("图片")} limit={2} rows={figures} />}
      </dl>
    </section>
  );
}
