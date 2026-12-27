// v49.250 / D423：外语「语句拆解」（设计 docs/design/SENTENCE-PARSE-D423.md）。
// 上方原句按条目分段，点一段定位到对应说明；下方按词语 / 搭配 / 句型逐项给发音、意思与本地制卡。
// 默认只显示意思与一句「注意」；细讲按需请求，与基础卡分开（辨析卡单独生成）。
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useT } from "../../lib/i18n";
import { isImeComposing } from "../../lib/ime";
import { copyBlock } from "../../lib/genui/clipboard";
import { blockToMarkdown, PARSE_KIND_LABEL, PARSE_KINDS, parseItemHref, parseLangTag, parseSegments, type ParseBlock, type ParseItem } from "../../lib/genui/spec";
import { contrastable, type ParseDetail, type ParseSwap } from "../../lib/genui/parseDetail";
import { dictReading, usefulReading } from "../../lib/genui/readings";
import { checkedItemHref, surfaceHref, verifyParseItems, type CheckedItem } from "../../lib/genui/parseVerify";
import { findSame, itemKey, listedAt, mergeRanges, pickUnits, type PickIntent } from "../../lib/genui/parsePick";
import AudioChip from "../media/AudioChip";
import { glideTo, tokenMs } from "../../lib/glideTo";
import { useGenUIActions } from "./GenUIContext";
import { PickBar, PickSentence } from "./ParsePick";

/** 细讲结果按「语言 + 原句 + 条目」留在本次会话：收起解释面板、切换页签后再展开不重复请求 */
const detailCache = new Map<string, ParseDetail>();
const DETAIL_CACHE_MAX = 100;
const detailKey = (b: ParseBlock, i: ParseItem) => [parseLangTag(b), b.sentence, i.kind, i.text, i.form ?? "", i.meaning].join("\u0000");
function remember(key: string, d: ParseDetail) {
  detailCache.set(key, d);
  if (detailCache.size > DETAIL_CACHE_MAX) detailCache.delete(detailCache.keys().next().value as string);
}

/** v49.282 / D455：点选补充的条目，同样只留在本次会话 */
const extraCache = new Map<string, ParseItem[]>();
const EXTRA_CACHE_MAX = 50;
const NO_ITEMS: ParseItem[] = [];
const extraKey = (b: ParseBlock) => [parseLangTag(b), b.sentence].join("\u0000");

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ParseView({ block: source, label }: { block: ParseBlock; label: string }) {
  const T = useT();
  const actions = useGenUIActions();
  const full = actions.surface === "panel";
  const lang = parseLangTag(source);
  // D455：AI 列出的条目 ＋ 点选补充的条目（流式生成中 AI 后来也列出的，不重复显示）
  const cacheKey = extraKey(source);
  const [extra, setExtra] = useState<{ key: string; items: ParseItem[] }>(() => ({ key: cacheKey, items: extraCache.get(cacheKey) ?? NO_ITEMS }));
  const extras = extra.key === cacheKey ? extra.items : extraCache.get(cacheKey) ?? NO_ITEMS;
  const block = useMemo<ParseBlock>(() => {
    const more = full ? extras.filter((x) => !findSame(source.sentence, source.items, x)) : NO_ITEMS;
    return more.length ? { ...source, items: [...source.items, ...more] } : source;
  }, [source, extras, full]);
  // D432：原形与读音先由词典核对；核对完成前显示 AI 的内容，不标记结论
  const [checked, setChecked] = useState<ReadonlyMap<ParseItem, CheckedItem>>(new Map());
  useEffect(() => {
    let alive = true;
    void verifyParseItems(block, block.items).then((items) => { if (alive) setChecked(new Map(items.map((x, i) => [block.items[i], x]))); });
    return () => { alive = false; };
  }, [block]);
  const shown: CheckedItem[] = block.items.map((i) => checked.get(i) ?? i);
  const segments = useMemo(() => parseSegments(block), [block]);
  const keys = useMemo(() => block.items.map((i) => itemKey(block.sentence, i)), [block]);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const [active, setActive] = useState("");
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** 正在高亮的条目；n 变化即重新开始（连续点同一个词） */
  const [beacon, setBeacon] = useState({ key: "", n: 0 });
  const stopGlide = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stopGlide.current?.(), []);
  /** 平滑滚到条目，到达后短暂高亮 */
  const focusItem = (key: string) => {
    setActive(key);
    stopGlide.current?.();
    setBeacon((b) => ({ key: "", n: b.n }));
    const row = rows.current.get(key);
    if (row) stopGlide.current = glideTo(row, () => setBeacon((b) => ({ key, n: b.n + 1 })));
  };

  // ---------- D455：点选原句补充讲解 ----------
  const canPick = full && !!actions.explainPick;
  const units = useMemo(() => (canPick ? pickUnits(block.sentence, lang) : []), [canPick, block.sentence, lang]);
  const [words, setWords] = useState<ReadonlySet<number>>(new Set());
  const ranges = useMemo(() => mergeRanges(block.sentence, [...words].flatMap((i) => (units[i] ? [units[i]] : []))), [block.sentence, units, words]);
  const listed = useMemo(() => listedAt(block, ranges), [block, ranges]);
  const [asking, setAsking] = useState<PickIntent | null>(null);
  const [notice, setNotice] = useState("");
  const [pickError, setPickError] = useState<{ msg: string; intent: PickIntent } | null>(null);
  const run = useRef<{ stop?: () => void } | null>(null);
  const latest = useRef(block);
  latest.current = block;
  /** 新条目渲染出来后再滚动过去 */
  const scrollTo = useRef("");
  useEffect(() => {
    const key = scrollTo.current;
    if (!key || !rows.current.has(key)) return;
    scrollTo.current = "";
    focusItem(key);
  });
  const stopPick = () => {
    const r = run.current;
    run.current = null;
    r?.stop?.();
    setAsking(null);
  };
  const clearPick = () => { setWords(new Set()); setNotice(""); setPickError(null); };
  // 换了句子：放弃在途请求与选择；卸载时同样停止请求
  useEffect(() => {
    clearPick();
    return stopPick;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只随句子变化
  }, [cacheKey]);
  const ask = async (intent: PickIntent) => {
    if (run.current || !actions.explainPick) return;
    const me: { stop?: () => void } = {};
    run.current = me;
    setAsking(intent);
    setNotice("");
    setPickError(null);
    try {
      const got = await actions.explainPick({ block, ranges: intent === "patterns" ? [] : ranges, intent }, (stop) => {
        me.stop = stop;
        if (run.current !== me) stop();
      });
      if (run.current !== me) return;
      if (!got.items.length) { setNotice(got.reason ?? ""); return; }
      const now = latest.current;
      const added = got.items.filter((x) => !findSame(now.sentence, now.items, x));
      if (added.length) {
        const items = [...(extraCache.get(cacheKey) ?? []), ...added];
        extraCache.set(cacheKey, items);
        if (extraCache.size > EXTRA_CACHE_MAX) extraCache.delete(extraCache.keys().next().value as string);
        setExtra({ key: cacheKey, items });
      } else setNotice(T("已在下方"));
      const first = added[0] ?? findSame(now.sentence, now.items, got.items[0]) ?? got.items[0];
      const key = itemKey(now.sentence, first);
      setWords(new Set());
      setActive(key);
      scrollTo.current = key;
    } catch (e) {
      if (run.current === me) setPickError({ msg: errText(e), intent });
    } finally {
      if (run.current === me) { run.current = null; setAsking(null); }
    }
  };
  const makeCards = async (items: ParseItem[]) => {
    if (!items.length || busy) return;
    setBusy(true);
    setError("");
    try {
      await actions.makeParseCards?.(block, items);
      setPicking(false);
      setPicked(new Set());
    } catch (e) {
      setError(T("生成失败：{msg}", { msg: errText(e) }));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (key: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const copy = async () => {
    if (!(await copyBlock({ ...block, items: shown }))) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1400);
  };

  return (
    <figure className={`nui nui--parse${full ? "" : " nui-compact"}`} data-nui-type="parse" onKeyDown={(e) => {
      if (isImeComposing(e) || e.key !== "Escape" || !words.size || asking) return;
      e.preventDefault(); // 只清选择，不连带收起面板
      e.stopPropagation();
      clearPick();
    }}>
      {(full || block.title) && (
        <figcaption className="nui-head">
          {full && <span className="nui-kind mono">{label}</span>}
          {block.title && <span className="nui-title">{block.title}</span>}
        </figcaption>
      )}
      <div className="nui-body">
        {canPick ? (
          <>
            <PickSentence
              sentence={block.sentence} lang={lang} units={units} segments={segments}
              activeIndex={keys.indexOf(active)} picked={words} ranges={ranges} disabled={!!asking}
              onChange={(next) => { setWords(next); setNotice(""); setPickError(null); }}
              onFocusItem={(i) => focusItem(keys[i])}
            />
            <PickBar
              sentence={block.sentence} lang={lang} ranges={ranges} listed={!!listed}
              busy={asking} notice={notice} error={pickError ? T("生成失败：{msg}", { msg: pickError.msg }) : ""}
              onRun={(intent) => void ask(intent)}
              onLocate={() => { if (listed) focusItem(itemKey(block.sentence, listed)); }}
              onStop={stopPick} onRetry={() => { if (pickError) void ask(pickError.intent); }} onClear={clearPick}
            />
          </>
        ) : <p className="nui-parse-sentence" lang={lang}>
          {segments.map((s, k) => {
            if (!s.owners.length) return <span key={k}>{s.text}</span>;
            const go = () => focusItem(keys[s.owners[0]]);
            return (
              <span
                key={k}
                role="button"
                tabIndex={0}
                className={`nui-parse-seg${s.owners.includes(keys.indexOf(active)) ? " is-active" : ""}`}
                onClick={go}
                onKeyDown={(e: ReactKeyboardEvent) => {
                  if (isImeComposing(e) || (e.key !== "Enter" && e.key !== " ")) return;
                  e.preventDefault();
                  go();
                }}
              >
                {s.text}
              </span>
            );
          })}
        </p>}
        {block.gloss && <p className="nui-parse-gloss">{block.gloss}</p>}
        {PARSE_KINDS.map((kind) => {
          const items = block.items.map((item, i) => ({ item, i })).filter((x) => x.item.kind === kind);
          if (!items.length) return null;
          return (
            <section key={kind} className="nui-parse-group">
              <div className="nui-parse-label">{T(PARSE_KIND_LABEL[kind])}</div>
              <ul className="nui-parse-list">
                {items.map(({ item, i }) => (
                  <li
                    key={keys[i]}
                    ref={(el) => { if (el) rows.current.set(keys[i], el); else rows.current.delete(keys[i]); }}
                    className={`nui-parse-item${active === keys[i] ? " is-active" : ""}`}
                    // 列表增减或滚动时，静止的鼠标不抢走高亮
                    onPointerMove={(e) => { if ((e.movementX || e.movementY) && active !== keys[i]) setActive(keys[i]); }}
                  >
                    {beacon.key === keys[i] && <Beacon key={beacon.n} onDone={() => setBeacon((b) => ({ key: "", n: b.n }))} />}
                    <ParseRow
                      block={block}
                      item={item}
                      checked={shown[i] ?? item}
                      lang={lang}
                      picking={picking}
                      picked={picked.has(keys[i])}
                      busy={busy}
                      added={i >= source.items.length}
                      onPick={() => toggle(keys[i])}
                      onMake={full && actions.makeParseCards ? () => void makeCards([item]) : undefined}
                    />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {error && <div role="alert" className="nui-parse-error">{error}</div>}
      </div>
      {full && (
        <div className="nui-toolbar" role="toolbar" aria-label={label}>
          {picking ? (
            <>
              <button type="button" className="nui-tool" onClick={() => setPicked(picked.size === block.items.length ? new Set() : new Set(keys))}>
                {picked.size === block.items.length ? T("取消全选") : T("全选")}
              </button>
              <span className="nui-toolbar-gap" />
              <button type="button" className="nui-tool" onClick={() => { setPicking(false); setPicked(new Set()); }}>{T("取消")}</button>
              <button type="button" className="nui-tool nui-tool-primary" disabled={!picked.size || busy} onClick={() => void makeCards(block.items.filter((_, i) => picked.has(keys[i])))}>
                {T("为所选 {n} 项制卡", { n: picked.size })}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="nui-tool" onClick={() => void copy()}>{copied ? T("已复制") : T("复制")}</button>
              {canPick && <button type="button" className="nui-tool" disabled={!!asking} title={T("检查整句，补充还没列出的句型")} onClick={() => void ask("patterns")}>{T("补充句型")}</button>}
              <span className="nui-toolbar-gap" />
              {actions.makeCards && <button type="button" className="nui-tool" onClick={() => actions.makeCards?.(blockToMarkdown({ ...block, items: shown }))}>{T("AI 制卡")}</button>}
              {actions.makeParseCards && <button type="button" className="nui-tool nui-tool-primary" onClick={() => setPicking(true)}>{T("选择多项制卡")}</button>}
            </>
          )}
        </div>
      )}
    </figure>
  );
}

/** 定位高亮：停留片刻后淡出（时长与 genui.css 的 nui-parse-locate 一致）；关闭动画时静止显示同样久 */
function Beacon({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => done.current(), tokenMs(ref.current as HTMLSpanElement, "--dur-chart") * 6);
    return () => clearTimeout(t);
  }, []);
  return <span ref={ref} className="nui-parse-beacon" aria-hidden="true" />;
}

function ParseRow({ block, item: raw, checked: item, lang, picking, picked, busy, added, onPick, onMake }: {
  block: ParseBlock; item: ParseItem; checked: CheckedItem; lang: string; picking: boolean; picked: boolean; busy: boolean;
  /** 点选补充的条目 */
  added: boolean;
  onPick: () => void; onMake?: () => void;
}) {
  const T = useT();
  const actions = useGenUIActions();
  const term = item.form ?? item.text;
  const check = item.check;
  const href = checkedItemHref(block, item);
  const inSentence = surfaceHref(block, item);
  const reading = usefulReading(term, item.reading);
  const [open, setOpen] = useState(false);
  const canExplain = actions.surface === "panel" && !!actions.explainPart;
  return (
    <>
      <div className="nui-parse-head">
        {picking && <input type="checkbox" checked={picked} onChange={onPick} aria-label={T("选择 {term}", { term })} />}
        {href && <AudioChip href={href} sourceLabel={check ? term : item.text} />}
        <div className="nui-parse-title">
          <span className="nui-parse-term" lang={lang}>{term}</span>
          {(reading || item.pos) && (
            <span className="nui-parse-meta">
              {reading && <span lang={lang}>{reading}</span>}
              {reading && item.pos && " · "}
              {item.pos}
            </span>
          )}
          {added && <span className="nui-parse-added">{T("补充")}</span>}
        </div>
        {!picking && (canExplain || onMake) && (
          <span className="nui-parse-acts">
            {canExplain && <button type="button" className="nui-tool" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? T("收起") : T("细讲")}</button>}
            {onMake && <button type="button" className="nui-tool nui-tool-primary" disabled={busy} title={T("按固定卡型本地生成，无需 AI")} onClick={onMake}>{T("制卡")}</button>}
          </span>
        )}
      </div>
      <div className="nui-parse-meaning">{item.meaning}</div>
      <ParseFacts item={item} lang={lang} inSentence={inSentence} />
      {check?.aiForm && <div className="nui-parse-note">{T("AI 给出的原形是 {ai}，已按词典改为 {dict}", { ai: check.aiForm, dict: term })}</div>}
      {check?.status === "conflict" && <div className="nui-parse-note">{T("词典读音为 {dict}，AI 给出 {ai}，请核对", { dict: item.reading ?? "", ai: check.aiReading ?? "" })}</div>}
      {check?.status === "unverified" && item.kind === "word" && <div className="nui-parse-note">{T("原形与读音未经词典核对")}</div>}
      {open && !picking && <ParseDetailView block={block} item={raw} lang={lang} />}
    </>
  );
}

/** 条目的附加信息：左列标签、右列内容，各行对齐。句中形先给结果，变化过程作为次要的一行 */
function ParseFacts({ item, lang, inSentence }: { item: CheckedItem; lang: string; inSentence: string | null }) {
  const T = useT();
  const { chain, variant, surfaceReading } = item.check ?? {};
  if (!chain && !variant && !item.rule && !item.steps && !item.warn) return null;
  const reading = usefulReading(item.text, surfaceReading);
  return (
    <dl className="nui-parse-facts">
      {chain && (
        <>
          <dt>{T("句中变形")}</dt>
          <dd>
            <div className="nui-parse-form">
              <span className="nui-parse-surface" lang={lang}>{item.text}</span>
              {reading && <span className="nui-parse-meta" lang={lang}>{reading}</span>}
              {inSentence && <AudioChip className="nui-parse-say" href={inSentence} sourceLabel={item.text} />}
            </div>
            {/* 只有一步的变化，原形与句中形已说明一切 */}
            {chain.length > 2 && (
              <ol className="nui-parse-chain" lang={lang}>
                {chain.map((s, i) => <li key={i}>{s}</li>)}
              </ol>
            )}
          </dd>
        </>
      )}
      {variant && <><dt>{T("也作")}</dt><dd lang={lang}>{variant}</dd></>}
      {item.rule && <><dt>{T("接续")}</dt><dd>{item.rule}</dd></>}
      {item.steps && (
        <dd className="nui-parse-steps" lang={lang}>
          {item.steps.map((s, i) => (
            <span key={i} className="nui-parse-step">
              {i > 0 && <span className="nui-parse-arrow">→</span>}
              {s.split(/\s*[+＋]\s*/).filter(Boolean).map((p, j) => (
                <span key={j} className="nui-parse-step">{j > 0 && <span className="nui-parse-arrow">+</span>}<span className="nui-parse-token">{p}</span></span>
              ))}
            </span>
          ))}
        </dd>
      )}
      {item.warn && <><dt>{T("注意")}</dt><dd>{item.warn}</dd></>}
    </dl>
  );
}

function ParseDetailView({ block, item, lang }: { block: ParseBlock; item: ParseItem; lang: string }) {
  const T = useT();
  const actions = useGenUIActions();
  const key = detailKey(block, item);
  const [detail, setDetail] = useState<ParseDetail | null>(() => detailCache.get(key) ?? null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const explain = useRef(actions.explainPart);
  explain.current = actions.explainPart;
  const input = useRef({ block, item });
  input.current = { block, item };
  useEffect(() => {
    const cached = detailCache.get(key);
    setDetail(cached ?? null);
    setError("");
    if (cached) return;
    let alive = true;
    void explain.current?.(input.current.block, input.current.item).then(
      (d) => {
        remember(key, d);
        if (alive) setDetail(d);
      },
      (e) => { if (alive) setError(errText(e)); }
    );
    return () => { alive = false; };
  }, [key, attempt]);

  // 说法的读音：先用 AI 给的，本地词典查到同一词形时以词典为准
  const [dict, setDict] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!detail) return;
    let alive = true;
    void Promise.all([...detail.alternatives, ...detail.confusions].map(async (x) => [x.text, await dictReading(x.text, lang, block.sentence)] as const)).then((all) => {
      const hits = all.flatMap(([text, r]) => (r && !r.lemma ? [[text, r.reading] as const] : []));
      if (alive && hits.length) setDict(new Map(hits));
    });
    return () => { alive = false; };
  }, [detail, lang, block.sentence]);

  if (error)
    return (
      <div className="nui-parse-detail" role="alert">
        <div className="nui-parse-module">
          {error} <button type="button" className="nui-tool" onClick={() => setAttempt(attempt + 1)}>{T("重试")}</button>
        </div>
      </div>
    );
  if (!detail) return <div className="nui-parse-detail" role="status"><div className="nui-parse-module nui-parse-wait">{T("正在细讲…")}</div></div>;
  const swaps = (title: string, list: ParseSwap[]) =>
    list.length > 0 && (
      <section className="nui-parse-module">
        <h5>{title}</h5>
        {list.map((x, i) => {
          const reading = usefulReading(x.text, dict.get(x.text) ?? x.reading);
          const href = parseItemHref(block, { kind: "phrase", text: x.text, meaning: "" });
          return (
            <div key={i} className="nui-parse-swap">
              <div className="nui-parse-head">
                {href && <AudioChip href={href} sourceLabel={x.text} />}
                <div className="nui-parse-title">
                  <span className="nui-parse-term" lang={lang}>{x.text}</span>
                  {reading && <span className="nui-parse-meta" lang={lang}>{reading}</span>}
                </div>
              </div>
              {x.here && x.there && x.here !== x.there && (
                <dl className="nui-parse-pair">
                  <div><dt>{T("原句说法")}</dt><dd>{x.here}</dd></div>
                  <div><dt>{T("换用后")}</dt><dd>{x.there}</dd></div>
                </dl>
              )}
              <p>{x.note}</p>
            </div>
          );
        })}
      </section>
    );
  const prose = (title: string, text?: string) => text && <section className="nui-parse-module"><h5>{title}</h5><p>{text}</p></section>;
  return (
    <div className="nui-parse-detail">
      {swaps(T("换个说法"), detail.alternatives)}
      {swaps(T("容易混淆"), detail.confusions)}
      {(detail.why || detail.usage) && (
        <div className="nui-parse-modules">
          {prose(T("这里为什么用它"), detail.why)}
          {prose(T("使用场合"), detail.usage)}
        </div>
      )}
      <div className="nui-parse-detail-acts">
        {actions.askAbout && <button type="button" className="nui-tool" onClick={() => actions.askAbout?.(`${item.form ?? item.text}（${block.sentence}）`)}>{T("继续追问")}</button>}
        {actions.makeContrastCards && contrastable(detail).length > 0 && (
          <button type="button" className="nui-tool nui-tool-primary" title={T("一张卡只考一个差别")} onClick={() => void actions.makeContrastCards?.(block, item, detail).catch((e) => setError(errText(e)))}>{T("做辨析卡")}</button>
        )}
      </div>
    </div>
  );
}
