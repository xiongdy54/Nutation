// v49.266 / D439：词典工具栏 + 词条 + 候选卡。侧边词典与设置里的预览共用，保证所见即所得。
// v49.267 / D440：点选状态在这里——每个条目独立开关，换词典即清空。
import { useMemo, useState, type ReactNode } from "react";
import type { PresetKind } from "../lib/dict";
import type { DictSettings, MdictHit } from "../lib/dictClient";
import { cardParts, recordLang, type CardPart, type Picks } from "../lib/dictParts";
import { useT } from "../lib/i18n";
import DictRecord from "./DictRecord";

let lastSource = ""; // 本次运行内记住上次看的词典
const NONE: Picks = new Set();

/** 打开图片编辑；裁剪结果经 onUse 回到词条 */
export type EditDictImage = (image: { url: string; alt: string; word: string; onUse: (assetPath: string) => void }) => void;

export default function DictBrowse({ hits, lang, config, kindsOf, leading, trailing, cards, onEditImage }: {
  /** 已按优先顺序排好 */
  hits: MdictHit[];
  /** 判不出词条语言时采用 */
  lang: string;
  config: DictSettings;
  /** 某语言展示哪些候选卡 */
  kindsOf: (lang: string) => PresetKind[];
  /** 代替词典页签（如「返回」） */
  leading?: ReactNode;
  trailing?: ReactNode;
  cards: (parts: CardPart[], hit: MdictHit, picks: Picks) => ReactNode;
  onEditImage?: EditDictImage;
}) {
  const T = useT();
  const [source, setSource] = useState("");
  const [picks, setPicks] = useState<Picks>(NONE);
  const [sounds, setSounds] = useState<Record<number, number>>({});
  const [images, setImages] = useState<Record<string, string>>({});
  const hit = hits.find((h) => h.sourceId === source) ?? hits.find((h) => h.sourceId === lastSource) ?? hits[0] ?? null;
  const parts = useMemo(() => (hit ? cardParts(hit, picks, { lang, kindsOf, sounds, images }) : []), [hit, picks, lang, kindsOf, sounds, images]);
  const toggle = (key: string) => setPicks((prev) => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  return (
    <>
      <div className="dict-bar">
        {leading ?? (
          <div className="dict-tabs" role="tablist" aria-label={T("词典来源")}>
            {hits.map((h) => (
              <button
                key={h.sourceId}
                type="button"
                role="tab"
                aria-selected={h === hit}
                title={h.name}
                onClick={(e) => {
                  setSource(h.sourceId);
                  lastSource = h.sourceId;
                  setPicks(NONE);
                  setSounds({});
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
              >{h.name}</button>
            ))}
          </div>
        )}
        {trailing}
      </div>
      {hit && (
        <div className={`dict-records${hit.entries.length > 1 ? " is-multi" : ""}`}>
          {hit.entries.map((e, i) => (
            <DictRecord
              key={`${hit.sourceId}-${e.id}`}
              entry={e}
              lang={recordLang(hit, e, lang)}
              fields={config.popupFields}
              index={i}
              picks={picks}
              sound={sounds[i] ?? 0}
              images={images}
              onPick={toggle}
              onSound={(n) => setSounds((prev) => ({ ...prev, [i]: n }))}
              onEditImage={onEditImage && ((item, key) => onEditImage({
                url: item.url!, alt: item.text, word: e.word,
                onUse: (assetPath) => {
                  setImages((prev) => ({ ...prev, [item.url!]: assetPath }));
                  setPicks((prev) => new Set([...prev, key]));
                },
              }))}
            />
          ))}
        </div>
      )}
      {hit && cards(parts, hit, picks)}
    </>
  );
}
