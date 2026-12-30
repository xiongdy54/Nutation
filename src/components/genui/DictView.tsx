// v49.292 / D465：词典组件。内容由本机词典直接给出；显示哪些字段由「词典与查词」的设置决定，改动后立即跟随。
import { useEffect, useState } from "react";
import type { MdictHit } from "../../lib/dictClient";
import { recordLang } from "../../lib/dictParts";
import { cachedHits, lookupHits } from "../../lib/genui/dictLocal";
import type { DictBlock, DictWord } from "../../lib/genui/spec";
import { useT } from "../../lib/i18n";
import { useDictConfig } from "../../lib/useDictConfig";
import DictRecord from "../DictRecord";
import { useFrozen } from "./frozen";

/** 同一个词的同形词条，超出的不显示 */
const ENTRIES_MAX = 3;

function Word({ item, single }: { item: DictWord; single: boolean }) {
  const T = useT();
  const config = useDictConfig();
  const { get, keep } = useFrozen();
  const slot = `dict:${item.lang}:${item.word}`;
  const [hits, setHits] = useState<MdictHit[] | undefined>(() => get<MdictHit[]>(slot) ?? cachedHits(item.word, item.lang));
  const [source, setSource] = useState("");
  const [sounds, setSounds] = useState<Record<number, number>>({});
  useEffect(() => {
    const kept = get<MdictHit[]>(slot);
    if (kept) {
      setHits(kept);
      return;
    }
    let live = true;
    void lookupHits(item.word, item.lang).then((h) => {
      if (!live) return;
      if (h[0]) keep(slot, [{ ...h[0], entries: h[0].entries.slice(0, ENTRIES_MAX) }]); // 只固化当前显示的这本
      setHits(h);
    }, () => { if (live) setHits([]); });
    return () => { live = false; };
  }, [item.word, item.lang, slot, get, keep]);
  if (!config || !hits) return null;
  const hit = hits.find((h) => h.sourceId === source) ?? hits[0];
  // 词典后来停用或删除了：仍显示当时查到的释义
  if (!hit) return <p className="nui-dict-kept"><b lang={item.lang}>{item.word}</b>{item.reading && <span>{item.reading}</span>}{item.gloss}</p>;
  return (
    <div className="nui-dict-word">
      <div className={`dict-records${!single || hit.entries.length > 1 ? " is-multi" : ""}`}>
        {hit.entries.slice(0, ENTRIES_MAX).map((e, i) => (
          <DictRecord key={`${hit.sourceId}-${e.id}`} entry={e} index={i} lang={recordLang(hit, e, item.lang)} fields={config.popupFields} sound={sounds[i] ?? 0} onSound={(n) => setSounds((p) => ({ ...p, [i]: n }))} />
        ))}
      </div>
      {single && (hits.length > 1
        ? <div className="dict-tabs" role="group" aria-label={T("词典来源")}>{hits.map((h) => <button key={h.sourceId} type="button" aria-pressed={h === hit} title={h.name} onClick={() => { setSource(h.sourceId); setSounds({}); }}>{h.name}</button>)}</div>
        : <div className="nui-dict-from">{hit.name}</div>)}
    </div>
  );
}

export default function DictView({ block }: { block: DictBlock }) {
  return <div className="nui-dict">{block.items.map((item) => <Word key={`${item.lang}|${item.word}`} item={item} single={block.items.length === 1} />)}</div>;
}
