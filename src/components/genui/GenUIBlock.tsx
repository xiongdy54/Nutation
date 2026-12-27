// D299：```nui 围栏的渲染入口——解析 → 白名单组件 → 统一工具条（复制 / 复制 Markdown / 插入制卡面板 / 就此制卡）。
// 解析失败（含流式生成中途 JSON 未闭合）→ 显示源码 + 提示，绝不抛错打断整段回答渲染。
// 展示面：AI 面板（surface="panel"）出完整工具条；卡面等其余展示面紧凑渲染、无工具条（T-G4）。
import { lazy, Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import katex from "katex";
import { useT } from "../../lib/i18n";
import { blockToMarkdown, groundBlock, parseImageGallery, parseUIBlock, UI_KIND_LABEL, type ImageBlock, type UIBlock } from "../../lib/genui/spec";
import { copyBlock, copyText } from "../../lib/genui/clipboard";
import { useGenUIActions } from "./GenUIContext";
import {
  AnalogyView,
  BreakdownView,
  ChartView,
  CompareView,
  ExamplesView,
  FormulaView,
  GlossaryView,
  HtmlSandboxView,
  ImageGalleryView,
  ImageView,
  QuizView,
  ScaleView,
  SpeechView,
  StepsView,
  TimelineView,
  TreeView
} from "./views";
import "./genui.css";

/** v49.250 / D423：只有外语解释用得到，按需加载，不进首屏 */
const ParseView = lazy(() => import("./ParseView"));
/** v49.251 / D424：人物名牌，同样按需加载 */
const PersonView = lazy(() => import("./PersonView"));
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

function BlockView({ block }: { block: Exclude<UIBlock, { type: "image" | "parse" | "person" }> }): ReactNode {
  switch (block.type) {
    case "formula":
      return <FormulaView block={block} />;
    case "compare":
      return <CompareView block={block} />;
    case "chart":
      return <ChartView block={block} />;
    case "steps":
      return <StepsView block={block} />;
    case "timeline":
      return <TimelineView block={block} />;
    case "tree":
      return <TreeView block={block} />;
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
    case "html":
      return <HtmlSandboxView block={block} />;
    case "speech":
      return <SpeechView block={block} />;
  }
}

export default function GenUIBlock({ source }: { source: string }) {
  const T = useT();
  const actions = useGenUIActions();
  const gallery = useMemo(() => parseImageGallery(source), [source]);
  const parsed = useMemo(() => parseUIBlock(source), [source]);
  const [copied, setCopied] = useState<"" | "rich" | "md">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const full = actions.surface === "panel";

  if (gallery) {
    const blocks = gallery.map((b) => groundBlock(b, actions.ground, actions)).filter((b): b is ImageBlock => b?.type === "image");
    if (!blocks.length) return null;
    return blocks.length === 1 ? <ImageView block={blocks[0]} label={T(KIND_LABEL.image)} /> : <ImageGalleryView blocks={blocks} label={T(KIND_LABEL.image)} />;
  }
  // D451 / D452：编排器为正在生成的组件占位（名称 + 细线骨架；进度由回答末尾那一行播报）
  const waiting = /^\s*\{"type":"pending","kind":"([a-z]+)"\}\s*$/.exec(source)?.[1];
  if (waiting) {
    if (!full) return null;
    return (
      <div className="nui nui-wait" data-nui-pending={waiting} aria-hidden="true">
        <div className="nui-head"><span className="nui-kind mono">{T(KIND_LABEL[waiting as keyof typeof KIND_LABEL] ?? "图示")}</span></div>
        <div className="nui-wait-lines"><i /><i /><i /></div>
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
  const block = groundBlock(parsed.block, actions.ground, actions);
  if (!block) return null;
  if (block.type === "image") return <ImageView block={block} label={T(KIND_LABEL.image)} />;
  if (block.type === "person") return <Suspense fallback={<div className="nui-pn-wait" aria-hidden="true" />}><PersonView block={block} /></Suspense>;
  if (block.type === "parse") return <Suspense fallback={null}><ParseView block={block} label={T(KIND_LABEL.parse)} /></Suspense>;
  const md = blockToMarkdown(block);
  const kindLabel = T(KIND_LABEL[block.type]);
  const title = block.type === "quiz" ? undefined : block.title;
  const flash = (k: "rich" | "md") => {
    setCopied(k);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(""), 1400);
  };

  return (
    <figure className={`nui nui--${block.type}${full ? "" : " nui-compact"}`} data-nui-type={block.type}>
      {(full || title || block.type === "quiz") && (
        <figcaption className="nui-head">
          {(full || block.type === "quiz") && <span className="nui-kind mono">{kindLabel}</span>}
          {title && <span className="nui-title">{title}</span>}
        </figcaption>
      )}
      <div className="nui-body">
        <BlockView block={block} />
      </div>
      {full && (
        <div className="nui-toolbar" role="toolbar" aria-label={kindLabel}>
          <button type="button" className="nui-tool" onClick={() => void copyBlock(block, renderFormulaHtml(block)).then((ok) => ok && flash("rich"))}>
            {copied === "rich" ? T("已复制") : T("复制")}
          </button>
          <button type="button" className="nui-tool" onClick={() => void copyText(md).then((ok) => ok && flash("md"))}>
            {copied === "md" ? T("已复制") : T("复制 Markdown")}
          </button>
          <span className="nui-toolbar-gap" />
          {actions.insertToCard && (
            <button type="button" className="nui-tool" onClick={() => actions.insertToCard?.(md)}>
              {T("插入制卡面板")}
            </button>
          )}
          {actions.makeCards && (
            <button type="button" className="nui-tool nui-tool-primary" onClick={() => actions.makeCards?.(md)}>
              {T("就此制卡")}
            </button>
          )}
        </div>
      )}
    </figure>
  );
}
