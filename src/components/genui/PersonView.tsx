// v49.251 / D424：人物名牌（设计 docs/design/PERSON-NAME-D424.md §2）。本名为主体，肖像可选：名字先出现，肖像后到，占位尺寸固定。
// 没有标题栏与工具条；只有外语 / 人物解释用得到，由 GenUIBlock 按需加载。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { getLocale, useT } from "../../lib/i18n";
import type { ImageCredit } from "../../lib/genui/imageAPI";
import { decidePlate, dedupeDecisions, languageName, type PersonPlate, type PersonResolved, type PlateName } from "../../lib/genui/person";
import { personKey as keyOf, type ImageBlock, type PersonBlock, type PersonItem } from "../../lib/genui/spec";
import AudioChip from "../media/AudioChip";
import { useGenUIActions } from "./GenUIContext";
import { useFrozen } from "./frozen";
import { ImageView, ImageViewer, useImageResolve } from "./views";

/** 收起占位时，取图快到来不及看见的不做过渡 */
const LATE_MS = 200;

/** 逐人解析并保留结果：流式生成中新增一人时，已显示的不重查、不闪 */
function useResolvedPersons(items: PersonItem[]): Record<string, PersonResolved | null> {
  const { get, keep } = useFrozen();
  const [got, setGot] = useState<Record<string, PersonResolved | null>>(() => Object.fromEntries(items.flatMap((i) => {
    const kept = get<PersonResolved>(`person:${keyOf(i)}`);
    return kept ? [[keyOf(i), kept]] : [];
  })));
  const asked = useRef(new Set<string>());
  const keys = items.map(keyOf).join("\n");
  useEffect(() => {
    const todo = items.filter((i) => !asked.current.has(keyOf(i)) && !get(`person:${keyOf(i)}`));
    if (!todo.length) return;
    todo.forEach((i) => asked.current.add(keyOf(i)));
    const put = (list: (PersonResolved | null)[]) => {
      todo.forEach((i, n) => keep(`person:${keyOf(i)}`, list[n]));
      setGot((prev) => ({ ...prev, ...Object.fromEntries(todo.map((i, n) => [keyOf(i), list[n] ?? null])) }));
    };
    const request = window.genuiImageAPI?.persons?.(todo);
    if (request) void request.then(put, () => put([]));
    else put([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keys 即 items 的内容指纹
  }, [keys]);
  return got;
}

function Name({ name, className }: { name: PlateName; className?: string }) {
  return <span className={className} lang={name.htmlLang} dir="auto">{name.text}</span>;
}

function Say({ name, locale }: { name: PlateName; locale: string }) {
  const T = useT();
  if (!name.speech) return null;
  const spoken = name.lang === "grc" ? "el" : name.lang;
  const voice = { locale: name.speech.locale, exact: name.speech.locale === "zh-HK", hint: T("这台电脑没有{lang}语音", { lang: languageName(spoken, locale) ?? name.speech.locale }) };
  return <AudioChip href={name.speech.href} sourceLabel={name.text} voice={voice} />;
}

function Credit({ credits }: { credits: ImageCredit[] }) {
  const T = useT();
  const { surface } = useGenUIActions();
  const parts = credits.map((c, i) => {
    const url = surface === "panel" && /^https?:\/\//i.test(c.sourceUrl ?? "") ? c.sourceUrl : undefined;
    return <span key={i}>
      {i > 0 && "；"}
      {c.author && `${c.author} · `}
      {url ? <a href={url} onClick={(e) => { e.preventDefault(); void window.windowAPI?.openExternal(url); }}>{c.source}</a> : c.source}
    </span>;
  });
  return <div className="nui-pn-credit">{credits.length > 1 && T("图片：")}{parts}</div>;
}

/** 取图结果：undefined 还在取 / null 没有（或同图已在别处配出）/ 有图（出处可能缺） */
type PortraitState = { credit: ImageCredit | null } | null | undefined;

/** 肖像：占位 → 图片；查无图或同图已在别处配出时收起 */
function Portrait({ plate, noPic, onState }: { plate: PersonPlate; noPic?: boolean; onState: (state: PortraitState) => void }) {
  const T = useT();
  const { surface, images } = useGenUIActions();
  const locale = getLocale();
  const panel = surface === "panel";
  const block: ImageBlock = { type: "image", subject: plate.subject, kind: "person", alias: plate.alias };
  const { resolved, setResolved } = useImageResolve({ subject: block.subject, kind: "person", alias: block.alias, lang: locale === "zh-CN" ? "zh" : locale, cacheOnly: !panel, qid: plate.qid ?? undefined });
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const born = useRef(performance.now());
  // 别的配图用了同一个文件（如材料在讲那幅自画像）：配图保留，名牌只留名字
  const elsewhere = useSyncExternalStore(images?.subscribe ?? (() => () => undefined), () => !!resolved?.src && !!images?.has(resolved.src));
  const src = resolved?.state === "ok" && resolved.src && !elsewhere ? resolved.src : null;
  const gone = resolved !== undefined && !src;
  const late = useMemo(() => gone && performance.now() - born.current > LATE_MS, [gone]);
  const credit = src ? resolved?.credit ?? null : null;
  const pending = resolved === undefined;
  const report = useRef(onState);
  report.current = onState;
  useEffect(() => { report.current(pending ? undefined : src ? { credit } : null); }, [pending, src, credit]);
  if (noPic || (gone && !late)) return null;
  const img = src && <img src={src} alt={plate.subject} className={loaded ? "is-loaded" : undefined} onLoad={() => setLoaded(true)} onError={() => setResolved(null)} />;
  return <>
    {panel && src ? <button type="button" className="nui-pn-portrait" aria-label={T("原图查看")} onClick={() => setOpen(true)}>{img}</button>
      : <span className={`nui-pn-portrait${gone ? " is-gone" : ""}`} aria-hidden={src ? undefined : true}>{img}</span>}
    {open && src && resolved && <ImageViewer block={block} resolved={resolved} src={src} onClose={() => setOpen(false)} />}
  </>;
}

function Plate({ plate, many, noPic, hidden, portrait, onPortrait }: { plate: PersonPlate; many: boolean; noPic?: boolean; hidden: boolean; portrait: PortraitState; onPortrait: (key: string, state: PortraitState) => void }) {
  const T = useT();
  const locale = getLocale();
  const credit = portrait?.credit;
  const lang = languageName(plate.main.lang, locale);
  const sub = [lang && plate.modernGreek ? T("{lang}（现代希腊语读音）", { lang }) : lang, plate.kana, plate.label].filter(Boolean).join(" · ").replace("） ·", "）·");
  const { second } = plate;
  const secondLang = second ? languageName(second.lang, locale) : null;
  return (
    <figure className="nui-pn" data-person={plate.key} hidden={hidden}>
      {plate.qid && <Portrait plate={plate} noPic={noPic} onState={(s) => onPortrait(plate.key, s)} />}
      <div className="nui-pn-main">
        <div className="nui-pn-line"><Name name={plate.main} className="nui-pn-name" /><Say name={plate.main} locale={locale} /></div>
        {sub && <div className="nui-pn-sub">{sub}</div>}
        {plate.said && <div className="nui-pn-sub">{T("原文写作「{name}」", { name: plate.said })}</div>}
        {second && (
          <div className="nui-pn-line nui-pn-also">
            <span>
              <span className="nui-pn-key">{second.role === "english" ? T("英语写作") : second.role === "birth" ? T("出生名") : secondLang ? T("{lang}名", { lang: secondLang }) : T("又名")}</span>{" "}
              <Name name={second} />
              {second.role === "birth" && secondLang && second.lang !== plate.main.lang && <span className="nui-pn-key"> · {secondLang}</span>}
            </span>
            <Say name={second} locale={locale} />
          </div>
        )}
        {plate.unchecked && <div className="nui-pn-credit">{T("写法由 AI 给出，未核对")}</div>}
        {!many && credit && <Credit credits={[credit]} />}
      </div>
    </figure>
  );
}

export default function PersonView({ block }: { block: PersonBlock }) {
  const { surface, groundSource, checkedOnly } = useGenUIActions();
  const locale = getLocale();
  const got = useResolvedPersons(block.items);
  const [states, setStates] = useState<Record<string, PortraitState>>({});
  const rows = dedupeDecisions(
    block.items.flatMap((item) => {
      const resolved = got[keyOf(item)];
      return resolved === undefined ? [] : [{ resolved, decision: decidePlate(item, resolved, { locale, source: groundSource ?? "", checkedOnly }) }];
    })
  );
  const plates = rows.flatMap((r) => (r.decision.kind === "plate" ? [r.decision.plate] : []));
  // 认得此人、但没有可显示的本名：肖像仍按原来的配图显示
  const portraits = rows.flatMap((r) => (r.decision.kind === "portrait" && r.resolved ? [r.resolved] : []));
  const waiting = block.items.some((i) => got[keyOf(i)] === undefined);
  if (!plates.length && !portraits.length) return waiting ? <div className="nui-pn-wait" aria-hidden="true" /> : null;
  // 只为肖像而出的名牌：取图期间留位但不显示（免得名字闪一下又消失），取不到就整块收起
  const kept = plates.filter((p) => !p.needsPortrait || states[p.key] !== null);
  const shown = kept.filter((p) => !p.needsPortrait || states[p.key]);
  const many = kept.length > 1;
  const shownCredits = shown.map((p) => states[p.key]?.credit).filter((c): c is ImageCredit => !!c);
  return <>
    {plates.length > 0 && (
      <div className={`nui-person${many ? " is-many" : ""}${surface === "panel" ? "" : " nui-compact"}${shown.length ? "" : " is-pending"}`} data-nui-type="person" hidden={!kept.length}>
        {plates.map((p) => (
          <Plate key={p.key} plate={p} many={many} noPic={block.noPic} portrait={states[p.key]} hidden={!kept.includes(p) || (shown.length > 0 && !shown.includes(p))}
            onPortrait={(key, s) => setStates((prev) => ({ ...prev, [key]: s }))} />
        ))}
        {many && shownCredits.length > 0 && <Credit credits={shownCredits} />}
      </div>
    )}
    {portraits.map((r) => <ImageView key={r.qid} block={{ type: "image", subject: r.labels.zh ?? r.labels.en ?? r.names[0]?.text ?? "", kind: "person", alias: r.labels.en ?? undefined }} qid={r.qid ?? undefined} label="" />)}
  </>;
}
