// D299：```nui 围栏的渲染入口——解析 → 白名单组件 → 右上角两个图标（复制 / 制卡，v49.293 / D466）。
// 解析失败（含流式生成中途 JSON 未闭合）→ 显示源码 + 提示，绝不抛错打断整段回答渲染。
// 展示面：AI 面板（surface="panel"）出完整工具条；卡面等其余展示面紧凑渲染、无工具条（T-G4）。
import { copyBlock } from "../../lib/genui/copyLazy";
import { lazy, Suspense, useMemo, type ReactNode } from "react";
import katex from "katex";
import { useT } from "../../lib/i18n";
import { blockToMarkdown, groundBlock, parseImageGallery, parseUIBlock, UI_KIND_LABEL, type ImageBlock, type UIBlock } from "../../lib/genui/spec";
import { diagramOf } from "../../lib/genui/diagramFrom";
import { DIAGRAMS } from "../../lib/genui/diagram";
import { maskBlock } from "../../lib/genui/mask";
import MaskLayer from "./MaskLayer";
import BlockTools from "./BlockTools";
import { FrozenProvider, useFrozenStore } from "./frozen";
import { useGenUIActions } from "./GenUIContext";
import {
  AnalogyView,
  BreakdownView,
  CompareView,
  ExamplesView,
  FormulaView,
  GlossaryView,
  HtmlSandboxView,
  ImageGalleryView,
  ImageView,
  QuizView,
  ScaleView,
  SpeechView
} from "./views";
import "./genui.css";

/** v49.250 / D423：只有外语解释用得到，按需加载，不进首屏 */
const ParseView = lazy(() => import("./ParseView"));
/** v49.251 / D424：人物名牌，同样按需加载 */
const PersonView = lazy(() => import("./PersonView"));
/** v49.291 / D464：实物卡与查资料 */
const EntityView = lazy(() => import("./EntityView"));
/** v49.292 / D465：本地词典 */
const DictView = lazy(() => import("./DictView"));
const ResearchView = lazy(() => import("./ResearchView"));
/** v49.293 / D466：图表；旧的图表、步骤、时间线、层级也用它画 */
const DiagramView = lazy(() => import("../diagram/DiagramView"));
/** v49.279 / D452：词条、搭配与辨析、原文注释、论证结构 */
const WordView = lazy(() => import("./WordViews"));

const KIND_LABEL = UI_KIND_LABEL;

function renderFormulaHtml(b: UIBlock): string | undefined {
  if (b.type !== "formula") return undefined;
  try {
    return katex.renderToString(b.latex, { displayMode: true, throwOnError: false, output: "html" });
  } catch {
    return undefined;
  }
}

function BlockView({ block }: { block: Exclude<UIBlock, { type: "image" | "parse" | "person" | "entity" }> }): ReactNode {
  switch (block.type) {
    case "formula":
      return <FormulaView block={block} />;
    case "compare":
      return <CompareView block={block} />;
    case "diagram":
    case "chart":
    case "steps":
    case "timeline":
    case "tree":
      return <Suspense fallback={null}><DiagramView block={diagramOf(block)!} zoom /></Suspense>;
    case "quiz":
      return <QuizView block={block} />;
    case "glossary":
      return <GlossaryView block={block} />;
    case "analogy":
      return <AnalogyView block={block} />;
    case "scale":
      return <ScaleView block={block} />;
    case "examples":
      return <ExamplesView block={block} />;
    case "breakdown":
      return <BreakdownView block={block} />;
    case "lexeme":
    case "usage":
    case "classical":
    case "argument":
      return <Suspense fallback={null}><WordView block={block} /></Suspense>;
    case "dict":
      return <Suspense fallback={null}><DictView block={block} /></Suspense>;
    case "research":
      return <Suspense fallback={null}><ResearchView block={block} /></Suspense>;
    case "html":
      return <HtmlSandboxView block={block} />;
    case "speech":
      return <SpeechView block={block} />;
  }
}

function pendingOf(source: string): { kind: string; label: string } | null {
  if (!source.trimStart().startsWith('{"type":"pending"')) return null;
  try {
    const o = JSON.parse(source) as { kind?: unknown; label?: unknown };
    return { kind: String(o.kind ?? ""), label: typeof o.label === "string" ? o.label : "" };
  } catch {
    return null;
  }
}

export default function GenUIBlock({ source }: { source: string }) {
  const mask = useMemo(() => { const p = source.includes('"mask"') ? parseUIBlock(source) : null; return p?.ok ? p.block.mask : undefined; }, [source]);
  return mask ? <MaskLayer show={!!mask.show}><Block source={source} /></MaskLayer> : <Block source={source} />;
}

function Block({ source }: { source: string }) {
  const T = useT();
  const actions = useGenUIActions();
  const gallery = useMemo(() => parseImageGallery(source), [source]);
  const parsed = useMemo(() => parseUIBlock(source), [source]);
  const store = useFrozenStore(parsed.ok ? parsed.block.frozen : undefined);
  const full = actions.surface === "panel";

  if (gallery) {
    const blocks = gallery.map((b) => groundBlock(b, actions.ground, actions)).filter((b): b is ImageBlock => b?.type === "image");
    if (!blocks.length) return null;
    // 每张图各带自己的复制 / 制卡，只带走这一张的图片
    const own = (b: ImageBlock): UIBlock => {
      const slot = `image:${b.kind}:${b.subject}`;
      return { ...b, frozen: store.data[slot] ? { [slot]: store.data[slot] } : undefined };
    };
    const icons = full ? (b: ImageBlock) => <BlockTools onCopy={() => copyBlock(own(b))} onMake={actions.openCards && (() => actions.openCards?.(own(b)))} /> : undefined;
    return <FrozenProvider store={store}>{blocks.length === 1
      ? <div className="nui-host nui-host--image"><ImageView block={blocks[0]} label={T(KIND_LABEL.image)} />{icons?.(blocks[0])}</div>
      : <ImageGalleryView blocks={blocks} tools={icons} />}</FrozenProvider>;
  }
  // D464：组件一派发就占位，写明正在做什么；做好后原位替换
  const waiting = pendingOf(source);
  if (waiting) {
    if (!full) return null;
    const name = T(KIND_LABEL[waiting.kind as keyof typeof KIND_LABEL] ?? "图示");
    return (
      <div className={`nui-wait nui-wait--${waiting.kind}`} data-nui-pending={waiting.kind} role="status">
        <span className="nui-wait-mark" aria-hidden="true" />
        <span className="nui-wait-text">{T("正在生成{name}", { name })}</span>
        {waiting.label && <span className="nui-wait-what">{waiting.label}</span>}
      </div>
    );
  }
  if (!parsed.ok) {
    // 名牌还没写完第一个人：先留出位置，不露源码
    if (full && /"type"\s*:\s*"person"/.test(source)) return <div className="nui-pn-wait" aria-hidden="true" />;
    return (
      <div className="nui nui-invalid" data-nui-error={parsed.error}>
        <div className="nui-note">{T("组件数据不完整（可能仍在生成），已显示源码")}</div>
        <pre>
          <code>{source}</code>
        </pre>
      </div>
    );
  }
  // D300：术语词条须出现在本次材料里（防弱模型照抄提示词示范；D413 起发音组件已退役）；一条不剩则整块不展示
  const block = groundBlock(maskBlock(parsed.block), actions.ground, actions);
  if (!block) return null;
  // v49.293 / D466：复制 / 制卡带走的是组件本身，连同已查到的图片、人名、读音与词条
  const whole = (b: UIBlock = block): UIBlock => ({ ...b, frozen: Object.keys(store.data).length ? { ...store.data } : undefined });
  const copy = (b?: UIBlock) => copyBlock(whole(b), renderFormulaHtml(block));
  const make = actions.openCards ? (b?: UIBlock) => actions.openCards?.(whole(b)) : actions.makeCards ? (b?: UIBlock) => actions.makeCards?.(blockToMarkdown(b ?? block)) : undefined;
  const tools = full ? <BlockTools onCopy={() => copy()} onMake={make && (() => make())} /> : null;
  const bare = (view: ReactNode) => <FrozenProvider store={store}>{tools ? <div className={`nui-host nui-host--${block.type}`}>{view}{tools}</div> : view}</FrozenProvider>;
  if (block.type === "image") return bare(<ImageView block={block} label={T(KIND_LABEL.image)} />);
  if (block.type === "person") return bare(<Suspense fallback={<div className="nui-pn-wait" aria-hidden="true" />}><PersonView block={block} /></Suspense>);
  if (block.type === "entity") return bare(<Suspense fallback={null}><EntityView block={block} /></Suspense>);
  if (block.type === "parse") return <Suspense fallback={null}><ParseView block={block} label={T(KIND_LABEL.parse)} onCopy={copy} onMake={make} /></Suspense>;
  const kindLabel = T(block.type === "diagram" ? DIAGRAMS[block.kind][0] : KIND_LABEL[block.type]);
  const title = block.type === "quiz" ? undefined : block.title;

  return (
    <FrozenProvider store={store}>
      <figure className={`nui nui--${block.type}${full ? "" : " nui-compact"}`} data-nui-type={block.type} data-deck-source={full && actions.openCards ? actions.deckKey?.(block) : undefined}>
        {(full || title || block.type === "quiz") && (
          <figcaption className="nui-head">
            {(full || block.type === "quiz") && <span className="nui-kind mono">{kindLabel}</span>}
            {title && <span className="nui-title">{title}</span>}
            {tools}
          </figcaption>
        )}
        <div className="nui-body">
          <BlockView block={block} />
        </div>
      </figure>
    </FrozenProvider>
  );
}
