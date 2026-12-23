// D299：白名单组件视图。只依赖 KaTeX（已有依赖）与原生 SVG，不引入图表库。
// 视觉语言＝瑞士风（docs/swiss-international-style.md）：发丝线分隔、直角（圆角走 --radius 交给皮肤）、
// 等宽小标签、强调色只用于数据与当前态；颜色 / 间距 / 字号 / 动效一律取主题 Token（样式在 genui.css）。
// 新增组件：spec.ts 加类型+校验+blockToMarkdown → clipboard.ts 加 blockToHtml → 这里加视图 → GenUIBlock 分支 →
// prompt.ts 加示例与适用场景 → decisions/specs.ts 加选项与本地规则（见设计稿 §4）。
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import katex from "katex";
import DOMPurify from "dompurify";
import { getLocale, useT } from "../../lib/i18n";
import {
  QUIZ_LETTERS,
  fmtSci,
  type AnalogyBlock,
  type BreakdownBlock,
  type ChartBlock,
  type CompareBlock,
  type ExamplesBlock,
  type FormulaBlock,
  type GlossaryBlock,
  type HtmlBlock,
  type ImageBlock,
  type QuizBlock,
  type ScaleBlock,
  type SpeechBlock,
  type StepsBlock,
  type TimelineBlock,
  type TreeBlock,
  type TreeNode
} from "../../lib/genui/spec";
import { playSrc, speak, stop as stopSpeech, usePlayerMeta } from "../../lib/tts/client";
import type { ImageResolveInput, ImageResolveResult } from "../../lib/genui/imageAPI";
import ImageLightbox, { type ImageLightboxHandle } from "../ImageLightbox";
import { IconStopSquare, IconVolume } from "../icons";
import { useAudioHref } from "../media/AudioChip";
import { RegenGlyph, useRegenerate } from "../media/useRegenerate";
import { isBookassetAudio } from "../../lib/media/audioToken";
import { regenerateAudio } from "../../lib/media/regenerate";
import { useGenUIActions } from "./GenUIContext";

const KATEX_PURIFY = { USE_PROFILES: { html: true, svg: true, mathMl: true } };

function Tex({ tex, display }: { tex: string; display: boolean }) {
  const html = useMemo(() => {
    try {
      // KaTeX（trust:false）已转义输入；插入页面前再过 DOMPurify 作纵深防御（f16 注入点纪律；保留 KaTeX 的 MathML / SVG）
      const raw = katex.renderToString(tex, { displayMode: display, throwOnError: false, trust: false });
      return DOMPurify.isSupported ? DOMPurify.sanitize(raw, KATEX_PURIFY) : null;
    } catch {
      return null;
    }
  }, [tex, display]);
  if (html === null) return <code>{tex}</code>;
  return <span className={display ? "nui-tex-display" : "nui-tex-inline"} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function FormulaView({ block }: { block: FormulaBlock }) {
  return (
    <div className="nui-formula-body">
      <Tex tex={block.latex} display />
      {block.vars && (
        <dl className="nui-vars">
          {block.vars.map((v, i) => (
            <div key={i} className="nui-var">
              <dt>
                <Tex tex={v.symbol} display={false} />
              </dt>
              <dd>{v.meaning}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export function CompareView({ block }: { block: CompareBlock }) {
  return (
    <div className="nui-scroll">
      <table className="nui-table">
        <thead>
          <tr>
            <th scope="col" className="nui-table-corner" />
            {block.entities.map((e, i) => (
              <th key={i} scope="col">
                <span className={`nui-swatch nui-c${i % 6}`} aria-hidden="true" />
                {e}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((r, i) => (
            <tr key={i}>
              <th scope="row">{r.dimension}</th>
              {r.values.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const W = 560;
const H = 220;
const PAD = { l: 44, r: 8, t: 12, b: 30 };

/** 「好看的」刻度步长：1 / 2 / 2.5 / 5 × 10^k，目标约 4 格 */
function niceStep(span: number): number {
  if (!(span > 0)) return 1;
  const raw = span / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/** 轴域与刻度：含 0、两端取步长整数倍（负值同样对齐，不会出现 -2 与 0 挤在一起） */
export function chartScale(values: number[]): { lo: number; hi: number; ticks: number[] } {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const step = niceStep(max - min || Math.abs(max) || 1);
  const hi = Math.ceil(max / step) * step || step;
  const lo = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t / step) * step);
  return { lo, hi, ticks };
}

/** 轴标签按字符（含中日文）截断，避免半个字 */
const clip = (s: string, n: number) => {
  const cs = [...s];
  return cs.length > n ? cs.slice(0, n - 1).join("") + "…" : s;
};

export function ChartView({ block }: { block: ChartBlock }) {
  const T = useT();
  const all = block.series.flatMap((s) => s.values);
  const { lo, hi, ticks } = chartScale(all);
  const span = hi - lo || 1;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + ih - ((v - lo) / span) * ih;
  const n = block.labels.length;
  const band = iw / n;
  const fmt = (v: number) => (Math.abs(v) >= 10000 ? v.toExponential(1) : String(Math.round(v * 100) / 100));
  const labelMax = n > 12 ? 3 : n > 6 ? 5 : 8;
  const tip = (s: { name: string }, i: number, v: number) => `${s.name ? s.name + " · " : ""}${block.labels[i]}：${v}${block.unit ?? ""}`;
  return (
    <div className="nui-chart-wrap">
      <svg className="nui-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={block.title ?? T("图表")}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className={t === 0 ? "nui-baseline" : "nui-grid"} />
            <text x={PAD.l - 8} y={y(t) + 4} textAnchor="end" className="nui-axis">
              {fmt(t)}
            </text>
          </g>
        ))}
        {block.kind === "bar"
          ? block.series.map((s, si) => {
              const bw = (band * 0.64) / block.series.length;
              return s.values.map((v, i) => {
                const x = PAD.l + i * band + band * 0.18 + si * bw;
                return (
                  <rect key={`${si}-${i}`} x={x} y={y(Math.max(0, v))} width={Math.max(1, bw - 2)} height={Math.max(1, Math.abs(y(v) - y(0)))} className={`nui-fill nui-c${si}`}>
                    <title>{tip(s, i, v)}</title>
                  </rect>
                );
              });
            })
          : block.series.map((s, si) => (
              <g key={si}>
                <polyline fill="none" className={`nui-stroke nui-c${si}`} points={s.values.map((v, i) => `${PAD.l + i * band + band / 2},${y(v)}`).join(" ")} />
                {s.values.map((v, i) => (
                  <rect key={i} x={PAD.l + i * band + band / 2 - 3} y={y(v) - 3} width={6} height={6} className={`nui-fill nui-c${si}`}>
                    <title>{tip(s, i, v)}</title>
                  </rect>
                ))}
              </g>
            ))}
        {block.labels.map((l, i) => (
          <text key={i} x={PAD.l + i * band + band / 2} y={H - PAD.b + 18} textAnchor="middle" className="nui-axis">
            {clip(l, labelMax)}
          </text>
        ))}
      </svg>
      {(block.series.length > 1 || block.unit || block.note) && (
        <div className="nui-legend">
          {block.series.length > 1 &&
            block.series.map((s, i) => (
              <span key={i} className="nui-legend-item">
                <span className={`nui-swatch nui-c${i}`} aria-hidden="true" />
                {s.name}
              </span>
            ))}
          {block.unit && <span className="nui-legend-unit mono">{block.unit}</span>}
          {block.note && <span className="nui-legend-note">{block.note}</span>}
        </div>
      )}
    </div>
  );
}

const two = (i: number) => String(i + 1).padStart(2, "0");

export function StepsView({ block }: { block: StepsBlock }) {
  return (
    <ol className="nui-steps">
      {block.steps.map((s, i) => (
        <li key={i}>
          <span className="nui-step-no mono">{two(i)}</span>
          <div className="nui-step-text">
            <div className="nui-step-title">{s.title}</div>
            {s.detail && <div className="nui-step-detail">{s.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function TimelineView({ block }: { block: TimelineBlock }) {
  return (
    <ol className="nui-timeline">
      {block.events.map((e, i) => (
        <li key={i}>
          <span className="nui-time mono">{e.time}</span>
          <span className="nui-tick" aria-hidden="true" />
          <div className="nui-step-text">
            <div className="nui-step-title">{e.title}</div>
            {e.detail && <div className="nui-step-detail">{e.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function TreeItem({ node, depth }: { node: TreeNode; depth: number }) {
  return (
    <li className={`nui-tree-node nui-tree-d${depth}`}>
      <div className="nui-tree-label">
        <span className="nui-tree-text">{node.label}</span>
        {node.note && <span className="nui-tree-note">{node.note}</span>}
      </div>
      {node.children?.length ? (
        <ul className="nui-tree-children">
          {node.children.map((c, i) => (
            <TreeItem key={i} node={c} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function TreeView({ block }: { block: TreeBlock }) {
  return (
    <ul className="nui-tree">
      <TreeItem node={block.root} depth={0} />
    </ul>
  );
}

/** 误解自测：点选即判，标出对错并展开解析；不持久化（只是理解检查，不是复习事件） */
export function QuizView({ block }: { block: QuizBlock }) {
  const T = useT();
  const [picked, setPicked] = useState<number | null>(null);
  const done = picked !== null;
  const right = picked === block.answer;
  return (
    <div className="nui-quiz-body">
      <p className="nui-quiz-q">{block.question}</p>
      <div className="nui-quiz-opts" role="group" aria-label={block.question}>
        {block.options.map((o, i) => {
          const state = !done ? "" : i === block.answer ? " is-correct" : i === picked ? " is-wrong" : " is-muted";
          return (
            <button key={i} type="button" className={`nui-quiz-opt${state}`} disabled={done} aria-pressed={picked === i} onClick={() => setPicked(i)}>
              <span className="nui-quiz-letter mono">{QUIZ_LETTERS[i]}</span>
              <span className="nui-quiz-text">{o}</span>
            </button>
          );
        })}
      </div>
      {done && (
        <div className={`nui-quiz-result${right ? " is-correct" : " is-wrong"}`} role="status">
          <div className="nui-quiz-verdict">
            <span>{right ? T("答对了") : T("不对——正确答案已标出")}</span>
            <button type="button" className="nui-tool" onClick={() => setPicked(null)}>
              {T("重做")}
            </button>
          </div>
          {block.explain && <p className="nui-quiz-explain">{block.explain}</p>}
        </div>
      )}
    </div>
  );
}

// ---------- 第三轮组件（D299 实机反馈；v49.240 / D413 起「发音 pronounce」已退役，仅保留其余组件） ----------

/** 朗读块（D392）：卡面上的发音——优先播放制卡时固化的音频（离线可用），没有则现场合成。
 *  右键 / 长按喇叭＝重新生成（固化音频会写回该块的 src，见 lib/media/regenerate）。 */
export function SpeechView({ block }: { block: SpeechBlock }) {
  const uid = useId();
  return (
    <ul className="nui-speech">
      {block.items.map((it, i) => (
        <SpeechItemRow key={i} item={it} id={`speech:${uid}:${i}:${it.text}`} />
      ))}
    </ul>
  );
}

function SpeechItemRow({ item: it, id }: { item: SpeechBlock["items"][number]; id: string }) {
  const T = useT();
  const player = usePlayerMeta();
  const src = useAudioHref(it.src || "");
  const busy = player.id === id ? player.status : "idle";
  const regen = useRegenerate(
    () => regenerateAudio({ id, href: src || undefined, source: { text: it.text, lang: it.lang, accent: it.accent } }),
    isBookassetAudio(src)
  );
  const base = busy === "loading" ? <span className="nui-spin" /> : busy === "playing" ? <IconStopSquare size={14} /> : <IconVolume size={16} />;
  const tip = busy === "idle" ? T("朗读") : T("停止");
  return (
    <li className="nui-speech-item">
      <button
        type="button"
        className={`nui-pron-btn${busy !== "idle" ? " is-active" : ""}${regen.className}`}
        title={regen.title(tip)}
        aria-label={regen.label(tip)}
        {...regen.bind}
        onClick={async () => {
          if (busy !== "idle") return stopSpeech();
          if (src && (await playSrc(src, undefined, id))) return;
          void speak(it.text, { lang: it.lang, accent: it.accent, id });
        }}
      >
        <RegenGlyph base={base} armed={regen.armed} busy={regen.busy} />
      </button>
      <span className="nui-speech-text" lang={it.lang}>
        {it.text}
      </span>
    </li>
  );
}

export function GlossaryView({ block }: { block: GlossaryBlock }) {
  return (
    <dl className="nui-gloss">
      {block.terms.map((t, i) => (
        <div key={i} className="nui-gloss-row">
          <dt>
            {t.term}
            {t.alias && <span className="nui-gloss-alias">{t.alias}</span>}
          </dt>
          <dd>{t.def}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AnalogyView({ block }: { block: AnalogyBlock }) {
  const T = useT();
  return (
    <div>
      <div className="nui-ana" role="table">
        <div className="nui-ana-row nui-ana-head" role="row">
          <span role="columnheader">{block.source}</span>
          <span className="nui-ana-arrow" aria-hidden="true" />
          <span role="columnheader">{block.target}</span>
        </div>
        {block.pairs.map((p, i) => (
          <div key={i} className="nui-ana-row" role="row">
            <span role="cell">{p.from}</span>
            <span className="nui-ana-arrow" aria-hidden="true">
              →
            </span>
            <span role="cell">{p.to}</span>
          </div>
        ))}
      </div>
      {block.limit && (
        <p className="nui-ana-limit">
          <span className="nui-chip nui-chip-warn">{T("类比到此为止")}</span>
          {block.limit}
        </p>
      )}
    </div>
  );
}

/** 量级：同一单位的对数标尺——每行一个参照物，刻度点的位置＝数量级 */
export function ScaleView({ block }: { block: ScaleBlock }) {
  const logs = block.items.map((i) => Math.log10(i.value));
  const lo = Math.min(...logs);
  const span = Math.max(...logs) - lo || 1;
  return (
    <ul className="nui-scale">
      {block.items.map((it, i) => (
        <li key={i} className="nui-scale-row">
          <span className="nui-scale-label">{it.label}</span>
          <span className="nui-scale-track" aria-hidden="true">
            <span className="nui-scale-fill" style={{ width: `${((logs[i] - lo) / span) * 100}%` }} />
          </span>
          <span className="nui-scale-value">
            {fmtSci(it.value)}
            {block.unit ? ` ${block.unit}` : ""}
          </span>
          {it.note && <span className="nui-scale-note">{it.note}</span>}
        </li>
      ))}
    </ul>
  );
}

export function ExamplesView({ block }: { block: ExamplesBlock }) {
  const T = useT();
  return (
    <ul className="nui-ex">
      {block.items.map((it, i) => (
        <li key={i} className="nui-ex-item">
          <span className={`nui-chip ${it.kind === "counter" ? "nui-chip-warn" : "nui-chip-ok"}`}>{it.kind === "counter" ? T("反例") : T("例子")}</span>
          <div className="nui-step-text">
            <div>{it.text}</div>
            {it.why && <div className="nui-step-detail">{it.why}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function BreakdownView({ block }: { block: BreakdownBlock }) {
  return (
    <div>
      <blockquote className="nui-bd-sentence">{block.sentence}</blockquote>
      <ul className="nui-bd">
        {block.parts.map((p, i) => (
          <li key={i} className="nui-bd-part">
            <span className="nui-chip">{p.role}</span>
            <div className="nui-step-text">
              <div>{p.text}</div>
              {p.note && <div className="nui-step-detail">{p.note}</div>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ImageView({ block, label, qid }: { block: ImageBlock; label: string; qid?: string }) {
  const { surface } = useGenUIActions();
  const { subject, kind, alias, view } = block;
  const locale = getLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  const cacheOnly = surface !== "panel";
  const input = { subject, kind, alias, view, lang, cacheOnly, qid };
  return <ResolvedImageView key={JSON.stringify(input)} block={block} label={label} input={input} />;
}

/** 主进程同时只取 3 张，超出的直接返回「无图」——在这里排队，四张配图 + 名牌肖像才不会丢图 */
const IMAGE_PARALLEL = 3;
let imageRunning = 0;
const imageQueue: (() => void)[] = [];
async function resolveQueued(input: ImageResolveInput): Promise<ImageResolveResult | null> {
  const api = window.genuiImageAPI;
  if (!api) return null;
  if (imageRunning >= IMAGE_PARALLEL) await new Promise<void>((go) => imageQueue.push(go));
  else imageRunning++;
  try {
    return await api.resolve(input);
  } finally {
    const next = imageQueue.shift();
    if (next) next(); // 名额直接交给下一张
    else imageRunning--;
  }
}

/** 单张配图的解析状态（单图、并排行的每一格、名牌肖像共用） */
export function useImageResolve(input: ImageResolveInput) {
  const [resolved, setResolved] = useState<ImageResolveResult | null>();
  const [searchOpen, setSearchOpen] = useState(false);
  const live = useRef(false);
  const { subject, kind, alias, view, lang, cacheOnly, qid } = input;
  const { images } = useGenUIActions();
  const panel = !cacheOnly;

  useEffect(() => {
    live.current = true;
    let active = true;
    void resolveQueued({ subject, kind, alias, view, lang, cacheOnly, qid }).then((result) => { if (active) setResolved(result); }, () => { if (active) setResolved(null); });
    return () => {
      active = false;
      live.current = false;
    };
  }, [subject, kind, alias, view, lang, cacheOnly, qid]);

  const search = resolved?.state === "search";
  const src = resolved?.state !== "none" && resolved?.src && /^nuiimg:\/\/g\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(resolved.src) ? resolved.src : null;
  const searchToken = search ? resolved.searchToken : undefined;
  const showSearchButton = !!(panel && search && !searchOpen && (src || searchToken));
  const showImage = !!src && !showSearchButton;
  // D424：登记本回答里已显示的非人物配图，名牌肖像与它是同一文件时让位
  const taken = kind !== "person" && showImage ? src : null;
  useEffect(() => (taken && images ? images.add(taken) : undefined), [taken, images]);
  const pending = resolved === undefined || (search && searchOpen && !src);
  const visible = panel ? pending || showImage || showSearchButton : showImage;

  const openSearch = async () => {
    setSearchOpen(true);
    if (src || !searchToken) return;
    try {
      const result = await window.genuiImageAPI?.resolve({ searchToken });
      if (live.current) setResolved(result?.src ? result : null);
    } catch {
      if (live.current) setResolved(null);
    }
  };
  return { resolved, setResolved, panel, search, src, showSearchButton, showImage, pending, visible, openSearch };
}
type ImageResolveState = ReturnType<typeof useImageResolve>;

/** 复制图片本身（统一转 PNG：各类应用都能直接粘贴） */
async function copyImage(src: string): Promise<boolean> {
  try {
    const dataUrl = (await window.genuiImageAPI?.dataUrl(src)) ?? null;
    if (!dataUrl || typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d")?.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

/** 原图查看 + 针对这一张的操作：复制图片 / 制卡（图片放进手动制卡的题面） */
export function ImageViewer({ block, resolved, src, onClose }: { block: ImageBlock; resolved: ImageResolveResult; src: string; onClose: () => void }) {
  const T = useT();
  const actions = useGenUIActions();
  const [notice, setNotice] = useState<"copied" | "error" | null>(null);
  const [saving, setSaving] = useState(false);
  const [occluding, setOccluding] = useState(false);
  const lightboxRef = useRef<ImageLightboxHandle>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = (value: "copied" | "error") => {
    setNotice(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 1600);
  };
  const tools = <>
    <button type="button" className="btn btn-outline btn-sm btn-accent-reveal" onClick={() => void copyImage(src).then((ok) => flash(ok ? "copied" : "error"))}>
      {notice === "copied" ? T("已复制") : T("复制图片")}
    </button>
    {actions.insertImageToCard && <button type="button" className="btn btn-outline btn-sm btn-accent-reveal" disabled={saving || occluding} onClick={() => {
      setSaving(true);
      void actions.insertImageToCard!(block, resolved).then(onClose, () => {
        setSaving(false);
        flash("error");
      });
    }}>{T("插入制卡")}</button>}
    {actions.occludeImage && <button type="button" className="btn btn-outline btn-sm btn-accent-reveal" disabled={saving || occluding} onClick={() => {
      setOccluding(true);
      const viewer = lightboxRef.current?.captureViewerRects() ?? undefined;
      void actions.occludeImage!(block, resolved, viewer).then(onClose, () => {
        setOccluding(false);
        flash("error");
      });
    }}>{T("图片挖空")}</button>}
    {notice === "error" && <span className="nui-note" role="status">{T("操作失败")}</span>}
  </>;
  return createPortal(<ImageLightbox ref={lightboxRef} assetPath={src} rects={[]} cardOrd={0} title={block.subject} actions={tools} onClose={onClose} />, document.body);
}

/** 一张配图：图片（点开原图）+ 图下一行小字（对象名 · 出处） */
function ImageTile({ block, state, onRatio }: { block: ImageBlock; state: ImageResolveState; onRatio?: (ratio: number) => void }) {
  const T = useT();
  const [open, setOpen] = useState(false);
  const { pending, showSearchButton, showImage, src, panel, openSearch, setResolved, resolved, search } = state;
  const credit = resolved?.credit;
  const sourceUrl = panel && credit?.sourceUrl && /^https?:\/\//i.test(credit.sourceUrl) ? credit.sourceUrl : undefined;
  const img = src && <img className="nui-img" src={src} alt={block.subject}
    onLoad={(e) => e.currentTarget.naturalHeight && onRatio?.(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
    onError={() => setResolved(null)} />;
  return <>
    {pending && <div className="nui-img-placeholder nui-note" role="status">{T("正在获取配图…")}</div>}
    {showSearchButton && <button type="button" className="nui-tool" onClick={() => void openSearch()}>{T("找到一张搜索结果（未核实）· 点开查看")}</button>}
    {showImage && src && <>
      {panel ? <button type="button" className="nui-img-open" aria-label={T("原图查看")} onClick={() => setOpen(true)}>{img}</button> : img}
      <figcaption className="nui-img-cap">
        <span className="nui-img-name">{block.caption || block.subject}</span>
        {(search || credit) && <span className="nui-img-src">
          {search && T("搜索结果，未核实")}
          {credit && <>
            {credit.author && `${credit.author} · `}
            {sourceUrl ? <a href={sourceUrl} onClick={(event) => {
              event.preventDefault();
              void window.windowAPI?.openExternal(sourceUrl);
            }}>{credit.source}</a> : credit.source}
          </>}
        </span>}
      </figcaption>
      {open && resolved && <ImageViewer block={block} resolved={resolved} src={src} onClose={() => setOpen(false)} />}
    </>}
  </>;
}

function ResolvedImageView({ block, input }: { block: ImageBlock; label: string; input: ImageResolveInput }) {
  const state = useImageResolve(input);
  if (!state.visible) return null;
  return (
    <figure className={`nui nui--image${state.panel ? "" : " nui-compact"}`} data-nui-type="image">
      <ImageTile block={block} state={state} />
    </figure>
  );
}

/** 并排行的一格：宽度按图片宽高比分配（flex-grow＝宽高比），整行因此等高 */
function RowTile({ block, input, onVisible }: { block: ImageBlock; input: ImageResolveInput; onVisible: (ratio: number | null) => void }) {
  const state = useImageResolve(input);
  const [ratio, setRatio] = useState(0.8);
  const report = useRef(onVisible);
  report.current = onVisible;
  useEffect(() => { report.current(state.visible ? ratio : null); }, [state.visible, ratio]);
  if (!state.visible) return null;
  return (
    <figure className="nui-row-tile" style={{ flexGrow: ratio, flexBasis: 0 }}>
      <ImageTile block={block} state={state} onRatio={setRatio} />
    </figure>
  );
}

/**
 * 同一处的多张配图：一行等高并排、无外框，各自带图下小字；点任一张进入原图查看，在那里复制 / 制卡。
 * 行高封顶（--row-h）：几张竖图并排时不撑满整行，居中收窄。
 */
export function ImageGalleryView({ blocks }: { blocks: ImageBlock[]; label: string }) {
  const { surface } = useGenUIActions();
  const locale = getLocale();
  const lang = locale === "zh-CN" ? "zh" : locale;
  const cacheOnly = surface !== "panel";
  const [ratios, setRatios] = useState<Record<number, number | null>>({});
  const live = blocks.map((_, i) => ratios[i] === undefined ? 0.8 : ratios[i]).filter((r): r is number => r !== null);
  const sum = live.reduce((a, b) => a + b, 0);
  return (
    <div className={`nui-imgrow${cacheOnly ? " nui-compact" : ""}`} data-nui-type="image" hidden={!live.length}
      style={{ ["--ratio-sum" as string]: sum, ["--tiles" as string]: live.length }}>
      {blocks.map((block, i) => {
        const input = { subject: block.subject, kind: block.kind, alias: block.alias, view: block.view, lang, cacheOnly };
        return <RowTile key={JSON.stringify(input)} block={block} input={input}
          onVisible={(r) => setRatios((prev) => prev[i] === r ? prev : { ...prev, [i]: r })} />;
      })}
    </div>
  );
}

// 沙箱（GUIDE §7.5）：独立沙箱页 public/nui-sandbox.html（自带 CSP：零网络、只放行内联脚本/样式；不经宿主 cspPlugin）。
// iframe 无 allow-same-origin（拿不到宿主 DOM、Node、存储、IPC 桥）；内容在 load 后经 postMessage 一次性下发。
// 不用 srcdoc / blob:——二者继承宿主 CSP（script-src 'self'，无 unsafe-inline），打包版脚本不会执行。
// 点击「运行」才加载（同站 iframe 可能与主渲染进程同进程，死循环会卡 UI）。
const sandboxUrl = () => new URL("nui-sandbox.html", document.baseURI).href;

/** 把宿主当前主题（皮肤 / 明暗）的几枚 Token 解析成具体值注入沙箱——iframe 无同源，读不到父页面变量 */
function sandboxThemeCss(): string {
  if (typeof document === "undefined") return "";
  const cs = getComputedStyle(document.body);
  const v = (name: string) => cs.getPropertyValue(name).trim().replace(/[<>{};]/g, "");
  const pairs: [string, string][] = [
    ["--fg", v("--text-primary")],
    ["--fg-2", v("--text-secondary")],
    ["--bg", v("--surface-card")],
    ["--line", v("--border-subtle")],
    ["--accent", v("--accent")],
    ["--font", v("--font-sans")]
  ];
  const decl = pairs.filter(([, val]) => val).map(([k, val]) => `${k}:${val}`).join(";");
  return `:root{${decl};color-scheme:${cs.colorScheme || "normal"}}html,body{margin:0;background:transparent;color:var(--fg);font:14px/1.6 var(--font,system-ui,sans-serif)}body{padding:8px}a{color:var(--accent)}`;
}

export function HtmlSandboxView({ block }: { block: HtmlBlock }) {
  const T = useT();
  const [run, setRun] = useState(false);
  const [height, setHeight] = useState(block.height ?? 320);
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (!run) return;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow) return;
      const h = Number((e.data as { nuiHeight?: unknown })?.nuiHeight);
      if (Number.isFinite(h)) setHeight(Math.min(900, Math.max(120, h)));
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [run]);
  if (!run) {
    return (
      <div className="nui-html-gate">
        <span className="nui-note">{T("AI 生成的交互组件（沙箱隔离、无网络）")}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRun(true)}>
          {T("运行")}
        </button>
      </div>
    );
  }
  const send = () => {
    if (sent.current) return; // 沙箱页写入新文档后 iframe 会再触发 load，只下发一次
    sent.current = true;
    ref.current?.contentWindow?.postMessage({ nuiRender: { html: block.html, css: sandboxThemeCss() } }, "*");
  };
  return <iframe ref={ref} className="nui-iframe" sandbox="allow-scripts" src={sandboxUrl()} onLoad={send} style={{ height }} title={block.title ?? "nui-html"} />;
}
