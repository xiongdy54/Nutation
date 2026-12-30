// v49.291 / D464：实物卡。文字先出现，图片后到；没有可靠图片就收起图片区，文字顶到左边。
import { useEffect, useMemo, useRef, useState } from "react";
import { getLocale, useT } from "../../lib/i18n";
import { dictReading } from "../../lib/genui/readings";
import { entitySpeech, type EntityBlock, type EntityItem, type EntityKind, type ImageBlock } from "../../lib/genui/spec";
import AudioChip from "../media/AudioChip";
import { useGenUIActions } from "./GenUIContext";
import { useFrozen } from "./frozen";
import { ImageViewer, useImageResolve } from "./views";

/** 收起占位时，取图快到来不及看见的不做过渡 */
const LATE_MS = 200;
/** 裁切后就认不出的几类：完整显示 */
const WHOLE: ReadonlySet<EntityKind> = new Set<EntityKind>(["book", "work", "product", "document", "flag", "chemical", "structure", "anatomy"]);

/** 化学式里的数字写成下标 */
function Formula({ text }: { text: string }) {
  return <span>{text.split(/((?<=[A-Za-z)\]])\d+)/).map((part, i) => (i % 2 ? <sub key={i}>{part}</sub> : part))}</span>;
}

function Entity({ item, noPic }: { item: EntityItem; noPic?: boolean }) {
  const T = useT();
  const { surface } = useGenUIActions();
  const locale = getLocale();
  const panel = surface === "panel";

  const { lang, href } = entitySpeech(item);
  const foreign = lang.split("-")[0] !== locale.split("-")[0];
  // 读音以本地词典为准；单字可能多音，仍用 AI 按语境定的音
  const { get, keep } = useFrozen();
  const slot = `reading:${lang}:${item.name}`;
  const [dict, setDict] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const kept = get<string>(slot);
    setDict(kept ?? null);
    if (kept) return;
    if (foreign && [...item.name].length > 1) void dictReading(item.name, lang).then((r) => { if (alive && r && !r.lemma) { keep(slot, r.reading); setDict(r.reading); } });
    return () => { alive = false; };
  }, [item.name, lang, foreign, slot, get, keep]);
  const reading = dict ?? item.reading;

  const block: ImageBlock = { type: "image", subject: item.subject, kind: item.kind, alias: item.alias, caption: item.label ?? item.name };
  const { resolved, setResolved, src } = useImageResolve({ subject: item.subject, kind: item.kind, alias: item.alias, about: item.about, lang: locale === "zh-CN" ? "zh" : locale, cacheOnly: !panel });
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const born = useRef(performance.now());
  const gone = resolved !== undefined && !src;
  const late = useMemo(() => gone && performance.now() - born.current > LATE_MS, [gone]);
  const pic = `nui-ent-pic${WHOLE.has(item.kind) && src ? " is-whole" : ""}${gone ? " is-gone" : ""}`;
  const img = src && <img src={src} alt={item.subject} className={loaded ? "is-loaded" : undefined} onLoad={() => setLoaded(true)} onError={() => setResolved(null)} />;
  const credit = src ? resolved?.credit : undefined;
  const url = panel && credit && /^https?:\/\//i.test(credit.sourceUrl ?? "") ? credit.sourceUrl : undefined;

  return (
    <figure className="nui-ent-item">
      <div className="nui-ent-row">
        {!noPic && (!gone || late) && (panel && src
          ? <button type="button" className={pic} aria-label={T("原图查看")} onClick={() => setOpen(true)}>{img}</button>
          : <span className={pic} aria-hidden={src ? undefined : true}>{img}</span>)}
        <div className="nui-ent-main">
          <div className="nui-ent-head">
            <span className="nui-ent-name" lang={lang} dir="auto">{item.name}</span>
            {foreign && href && <AudioChip href={href} sourceLabel={item.name} />}
          </div>
          {(item.label || reading) && (
            <div className="nui-ent-sub">
              {item.label && <span className="nui-ent-label">{item.label}</span>}
              {reading && <span className="nui-ent-reading">{reading}</span>}
            </div>
          )}
          {(item.formal || item.latin || item.formula || item.by || item.detail) && (
            <div className="nui-ent-meta">
              {(item.formal || item.latin) && <span><b>{T("学名")}</b>{item.formal}{item.formal && item.latin && " "}{item.latin && <i lang="la">{item.latin}</i>}</span>}
              {item.formula && <span><b>{T("化学式")}</b><Formula text={item.formula} /></span>}
              {(item.by || item.detail) && <span>{[item.by, item.detail].filter(Boolean).join(" · ")}</span>}
            </div>
          )}
          {item.about && <div className="nui-ent-about">{item.about}</div>}
        </div>
      </div>
      {credit && (
        <figcaption className="nui-ent-credit">
          {url ? <a href={url} title={credit.author} onClick={(e) => { e.preventDefault(); void window.windowAPI?.openExternal(url); }}>{credit.source}</a> : credit.source}
          {credit.author && ` · ${credit.author}`}
        </figcaption>
      )}
      {open && src && resolved && <ImageViewer block={block} resolved={resolved} src={src} onClose={() => setOpen(false)} />}
    </figure>
  );
}

export default function EntityView({ block }: { block: EntityBlock }) {
  const { surface } = useGenUIActions();
  return (
    <div className={`nui-ent${block.items.length > 1 ? " is-many" : ""}${surface === "panel" ? "" : " nui-compact"}`} data-nui-type="entity">
      {block.items.map((item) => <Entity key={`${item.name}|${item.subject}`} item={item} noPic={block.noPic} />)}
    </div>
  );
}
