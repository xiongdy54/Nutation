// 全应用统一 Markdown 编辑器（D95 §J.2 组件抽取）：Milkdown 装配 + 提交语义（dirty 守卫/
// 幂等短路/失焦 Esc 提交/工具条）的通用受控封装。文档模型即 remark AST——「源文 markdown 进 /
// 源文 markdown 出」是它的原生路径；编辑中零写库，提交由宿主走各自既有落库链（零新写通道）。
// 工具条（v49.289 / D462）：命令见 mdCommands.ts，外观与横向滚动见 EditorToolbar.tsx；显示方式随全局设置
// （固定底部 / 固定顶部 / 按需出现 / 不显示），宿主传 toolbar={false} 整行关闭。
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import {
  Editor,
  EditorStatus,
  defaultValueCtx,
  editorViewCtx,
  editorViewOptionsCtx,
  rootCtx,
  parserCtx
} from "@milkdown/kit/core";
import {
  commonmark
} from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { $markSchema, $nodeSchema, $prose, $remark, getMarkdown } from "@milkdown/kit/utils";
import { redo, undo } from "@milkdown/kit/prose/history";
import { keydownHandler } from "@milkdown/kit/prose/keymap";
import { Plugin, TextSelection, type Command, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Fragment, Slice, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { decodeNuiHtml } from "../../lib/genui/copyLazy";
import { audioBlockItems, blockToMarkdown, componentFence, parseUIBlock } from "../../lib/genui/spec";
import { applyEdit, mountComponent } from "./componentView";
import katex from "katex";
import remarkMath from "remark-math";
import type { PopoverRect } from "../../lib/popoverPlace";
import { remarkMark } from "../../lib/editor/markdownOffsetMap";
import { MERMAID_STARTER } from "./mermaidStarter";
import {
  IconAudio, IconBold, IconCodeBlock, IconCodeInline, IconDetails, IconHeading, IconHr, IconImage, IconInlineMath, IconItalic,
  IconLink, IconMark, IconMathBlock, IconMermaid, IconOl, IconQuote, IconRedo, IconSpeak, IconStrike, IconTable, IconTask, IconUl, IconUndo
} from "./toolbarIcons";
import EditorToolbar, { useSelectionAnchor, useToolbarGroup, type Tool } from "./EditorToolbar";
import LinkPopover from "./LinkPopover";
import SlashMenu, { slashPlugin, type SlashBridge, type SlashItem } from "./SlashMenu";
import {
  EMPTY_BAR, insertBlock, linkTarget, makeTable, readBar, setHeading, setLink, toggleCode, toggleCodeBlock, toggleFormat,
  toggleInlineMath, toggleList, toggleQuote, type BarState
} from "./mdCommands";
import { useEditorToolbarMode } from "../../lib/extractCardSettings";
import { isPickingMedia, openMediaPicker } from "../../lib/media/picker";
import { useT, t } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import { isImeComposing } from "../../lib/ime";
// v49.237 / D409：内联音频原子节点 + 媒体插入（工具栏 / 粘贴 / 拖放）
import { SPEAKER_PREFIX, hasAudioToken, isAudioHref, splitAudioLabel } from "../../lib/media/audioToken";
import { splitClozeSource } from "../../lib/media/mediaSegments";
import AudioChipPopover, { inAudioPopover } from "../media/AudioChipPopover";
import { CHIP_EDIT_EVENT, audioChipMenuPlugin, type AudioChipMenu } from "./audioChipMenu";
import { addSpeech } from "./speakSelection";
import type { AudioTokenParts } from "../../lib/media/copyAudio";
import { playAudioToken } from "../../lib/media/player";
import { extractDataImages, isAudioMedia, isImageMedia, isMediaFile, saveDataUrlImage, saveMediaFile } from "../../lib/media/insert";

// ---------- math 扩展（官方 kit 无 math 预设；按 crepe latex feature 同款 $remark/$nodeSchema 装配） ----------

/** remark-math 同时携带 mdast↔micromark 的 parse 与 stringify 扩展：milkdown 的序列化走同一个
 *  remark 处理器（core 把 remarkPluginsCtx 逐个 .use() 进去），math/inlineMath 节点因此可往返 */
const remarkMathPlugin = $remark("extractRemarkMath", () => remarkMath);

/** 标注（==高亮==）：与读态管线共用同一份 remark 胶水（remarkMark，markdownOffsetMap.ts）——
    解析与序列化同一份扩展，`==…==` 在编辑态与读态往返逐字节一致（金样例 M15 锁定） */
const remarkMarkPlugin = $remark("extractRemarkMark", () => remarkMark as never);

/** 图片 title 归一：remark 对无标题的 `![alt](src)` 给出 title=null，而 commonmark 预设的 image 节点要求
 *  title 为字符串——建节点抛 RangeError，整张图被丢成空段落（AI 解释配图插入制卡面板只剩署名行）。
 *  解析前把 image 节点缺失的 title/alt 补成空串；序列化时空 title 不输出，往返不变。 */
type MdNode = { type?: string; title?: unknown; alt?: unknown; children?: MdNode[] };
function normalizeImageAttrs(node: MdNode) {
  if (node.type === "image") {
    if (typeof node.title !== "string") node.title = "";
    if (typeof node.alt !== "string") node.alt = "";
  }
  node.children?.forEach(normalizeImageAttrs);
}
const remarkImageTitlePlugin = $remark("extractRemarkImageTitle", () => () => (tree: unknown) => normalizeImageAttrs(tree as MdNode));

/** 标注 mark：mdast `mark` 节点 ⇄ PM mark（emphasis 同款 openMark/next/closeMark 三段式） */
const markSchema = $markSchema("extract_mark", () => ({
  parseDOM: [{ tag: "mark" }, { tag: "span[data-type=extract-mark]" }],
  toDOM: () => ["mark", { "data-type": "extract-mark" }],
  parseMarkdown: {
    match: (node) => node.type === "mark",
    runner: (state, node, markType) => {
      state.openMark(markType);
      state.next(node.children);
      state.closeMark(markType);
    }
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "extract_mark",
    runner: (state, mark) => {
      state.withMark(mark, "mark");
    }
  }
}));

const inlineMathSchema = $nodeSchema("extract_math_inline", () => ({
  group: "inline",
  inline: true,
  draggable: true,
  atom: true,
  attrs: { value: { default: "" } },
  parseDOM: [
    {
      tag: `span[data-type="math-inline"]`,
      getAttrs: (dom) => ({ value: (dom instanceof HTMLElement ? dom.dataset.value : null) ?? "" })
    }
  ],
  toDOM: (node) => {
    const value = String(node.attrs.value ?? "");
    const el = document.createElement("span");
    el.dataset.type = "math-inline";
    el.dataset.value = value;
    el.className = "extract-math-inline";
    katex.render(value, el, { throwOnError: false });
    return el;
  },
  parseMarkdown: {
    match: (node) => node.type === "inlineMath",
    runner: (state, node, type) => {
      state.addNode(type, { value: String(node.value ?? "") });
    }
  },
  toMarkdown: {
    match: (node) => node.type.name === "extract_math_inline",
    runner: (state, node) => {
      state.addNode("inlineMath", undefined, String(node.attrs.value ?? ""));
    }
  }
}));

const mathBlockSchema = $nodeSchema("extract_math_block", () => ({
  group: "block",
  content: "text*",
  code: true,
  defining: true,
  attrs: {},
  parseDOM: [{ tag: `div[data-type="math-block"]` }],
  toDOM: () => ["div", { "data-type": "math-block", class: "extract-math-block" }, ["div", { class: "extract-math-block-src" }, 0]],
  parseMarkdown: {
    match: (node) => node.type === "math",
    runner: (state, node, type) => {
      state.openNode(type);
      if (node.value) state.addText(String(node.value));
      state.closeNode();
    }
  },
  toMarkdown: {
    match: (node) => node.type.name === "extract_math_block",
    runner: (state, node) => {
      state.addNode("math", undefined, node.textContent || "");
    }
  }
}));

// ---------- v49.237 / D409：行内音频原子节点 audioRef（解析期把音频 href 的 link 转为节点，序列化回同一链接文本） ----------
function mdastText(node: unknown): string {
  const n = node as { type?: string; value?: unknown; children?: unknown[] } | null;
  if (!n || typeof n !== "object") return "";
  if (n.type === "text" || n.type === "inlineCode") return typeof n.value === "string" ? n.value : "";
  if (Array.isArray(n.children)) return n.children.map(mdastText).join("");
  return "";
}

const AUDIO_REF_TYPE = "extract_audio_ref";
const speechNode = (token: AudioTokenParts, state: EditorState) => state.schema.nodes[AUDIO_REF_TYPE].create(token);

/** v49.237 / D409 + v49.238 / D411：编辑态音频芯片 DOM（行内 audioRef 与 nui 音频块共用）。
 *  纯 DOM、不挂 React；点击 / Enter / Space 播放令牌，并阻止冒泡以免触发卡片翻面或选中干扰。 */
export function createAudioChipDom(label: string, href: string, title: string): HTMLElement {
  const text = splitAudioLabel(label);
  const el = document.createElement("span");
  el.dataset.type = "audio-ref";
  el.dataset.label = label;
  el.dataset.href = href;
  el.dataset.title = title;
  el.className = "audio-chip audio-chip-editor";
  el.setAttribute("contenteditable", "false");
  el.setAttribute("role", "button");
  el.tabIndex = 0;
  const aria = text ? `${t("播放发音")} ${text}` : t("播放发音");
  el.setAttribute("aria-label", aria);
  el.title = `${aria}\n${t("点击：播放并编辑")}`;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const p1 = document.createElementNS(ns, "path");
  p1.setAttribute("d", "M11 5 6 9H2v6h4l5 4V5Z");
  const p2 = document.createElementNS(ns, "path");
  p2.setAttribute("d", "M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13");
  svg.appendChild(p1);
  svg.appendChild(p2);
  el.appendChild(svg);
  if (text) {
    const span = document.createElement("span");
    span.className = "audio-chip-label";
    span.textContent = text;
    el.appendChild(span);
  }
  const id = `audio:${href}${title ? `|${title}` : ""}`;
  const play = (e: Event) => {
    e.stopPropagation();
    void playAudioToken({ id, href, title });
    el.dispatchEvent(new CustomEvent(CHIP_EDIT_EVENT, { bubbles: true, cancelable: true }));
  };
  el.addEventListener("click", play);
  el.addEventListener("keydown", (e) => {
    const ke = e as KeyboardEvent;
    if (isImeComposing(ke)) return;
    if (ke.key === "Enter" || ke.key === " ") {
      ke.preventDefault();
      play(ke);
    }
  });
  return el;
}

const audioRefSchema = $nodeSchema(AUDIO_REF_TYPE, () => ({
  group: "inline",
  inline: true,
  atom: true,
  draggable: true,
  selectable: true,
  attrs: {
    label: { default: "" },
    href: { default: "" },
    title: { default: "" }
  },
  parseDOM: [
    {
      tag: `span[data-type="audio-ref"]`,
      getAttrs: (dom) => {
        const el = dom instanceof HTMLElement ? dom : null;
        return {
          label: el?.dataset.label ?? "",
          href: el?.dataset.href ?? "",
          title: el?.dataset.title ?? ""
        };
      }
    }
  ],
  toDOM: (node) =>
    createAudioChipDom(String(node.attrs.label ?? ""), String(node.attrs.href ?? ""), String(node.attrs.title ?? "")),
  parseMarkdown: {
    match: (node) => node.type === "link" && isAudioHref(String((node as { url?: unknown }).url ?? "")),
    runner: (state, node, type) => {
      const n = node as { url?: string; title?: string | null; children?: unknown };
      state.addNode(type, {
        label: Array.isArray(n.children) ? n.children.map(mdastText).join("") : "",
        href: String(n.url ?? ""),
        title: typeof n.title === "string" ? n.title : ""
      });
    }
  },
  toMarkdown: {
    match: (node) => node.type.name === AUDIO_REF_TYPE,
    runner: (state, node) => {
      const label = String(node.attrs.label ?? "");
      const href = String(node.attrs.href ?? "");
      const title = String(node.attrs.title ?? "");
      state.openNode("link", undefined, title ? { url: href, title } : { url: href });
      state.addNode("text", undefined, label);
      state.closeNode();
    }
  }
}));

// ---------- v49.238 / D411：nui 音频围栏（v49.240 / D413 起仅 speech；pronounce 已退役）→ 编辑态块级原子节点（播放按钮，往返字节不变） ----------
const NUI_AUDIO_BLOCK_TYPE = "extract_nui_audio_block";
type NuiMdNode = { type?: string; lang?: unknown; meta?: unknown; value?: unknown; children?: NuiMdNode[] };
function isNuiAudioFence(node: NuiMdNode): boolean {
  if (node.type !== "code" || node.lang !== "nui") return false;
  const parsed = parseUIBlock(typeof node.value === "string" ? node.value : "");
  return parsed.ok && parsed.block.type === "speech";
}
function transformNuiAudioFences(node: NuiMdNode) {
  if (isNuiAudioFence(node)) {
    node.type = "nui_audio_block";
    return;
  }
  node.children?.forEach(transformNuiAudioFences);
}
const remarkNuiAudioPlugin = $remark("extractRemarkNuiAudio", () => () => (tree: unknown) => {
  if (tree && typeof tree === "object") transformNuiAudioFences(tree as NuiMdNode);
});

const nuiAudioBlockSchema = $nodeSchema(NUI_AUDIO_BLOCK_TYPE, () => ({
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  attrs: {
    value: { default: "" },
    meta: { default: "" }
  },
  parseDOM: [
    {
      tag: `div[data-type="nui-audio-block"]`,
      getAttrs: (dom) => {
        const el = dom instanceof HTMLElement ? dom : null;
        return { value: el?.dataset.value ?? "", meta: el?.dataset.meta ?? "" };
      }
    }
  ],
  toDOM: (node) => {
    const value = String(node.attrs.value ?? "");
    const meta = String(node.attrs.meta ?? "");
    const el = document.createElement("div");
    el.dataset.type = "nui-audio-block";
    el.dataset.value = value;
    if (meta) el.dataset.meta = meta;
    el.className = "nui-audio-block-editor";
    el.setAttribute("contenteditable", "false");
    const parsed = parseUIBlock(value);
    const items = parsed.ok ? audioBlockItems(parsed.block) : [];
    if (items.length) {
      for (const item of items) el.appendChild(createAudioChipDom(item.label, item.href, item.title ?? ""));
    } else {
      el.textContent = value;
    }
    return el;
  },
  parseMarkdown: {
    match: (node) => node.type === "nui_audio_block",
    runner: (state, node, type) => {
      const n = node as { value?: unknown; meta?: unknown };
      state.addNode(type, {
        value: String(n.value ?? ""),
        meta: typeof n.meta === "string" ? n.meta : ""
      });
    }
  },
  toMarkdown: {
    match: (node) => node.type.name === NUI_AUDIO_BLOCK_TYPE,
    runner: (state, node) => {
      const meta = String(node.attrs.meta ?? "");
      state.addNode("code", undefined, String(node.attrs.value ?? ""), meta ? { lang: "nui", meta } : { lang: "nui" });
    }
  }
}));

// ---------- v49.293 / D466：其余 nui 围栏 → 渲染好的组件（块级原子节点，未改动时往返字节不变） ----------
const COMPONENT_TYPE = "extract_component";
function transformComponents(node: NuiMdNode) {
  if (node.type === "code" && node.lang === "nui" && parseUIBlock(typeof node.value === "string" ? node.value : "").ok) {
    node.type = "nui_component";
    return;
  }
  node.children?.forEach(transformComponents);
}
const remarkComponentPlugin = $remark("extractRemarkComponent", () => () => (tree: unknown) => {
  if (tree && typeof tree === "object") transformComponents(tree as NuiMdNode);
});
const componentText = (value: string) => {
  const r = parseUIBlock(value);
  return r.ok ? blockToMarkdown(r.block) : value;
};
const componentSchema = $nodeSchema(COMPONENT_TYPE, () => ({
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  attrs: { value: { default: "" }, meta: { default: "" } },
  leafText: (node) => componentText(String(node.attrs.value ?? "")),
  parseDOM: [{
    tag: `div[data-type="component"]`,
    getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value ?? "", meta: (dom as HTMLElement).dataset.meta ?? "" })
  }],
  toDOM: (node) => ["div", { "data-type": "component", "data-value": String(node.attrs.value ?? ""), "data-meta": String(node.attrs.meta ?? "") }, componentText(String(node.attrs.value ?? ""))],
  parseMarkdown: {
    match: (node) => node.type === "nui_component",
    runner: (state, node, type) => {
      state.addNode(type, { value: String(node.value ?? ""), meta: typeof node.meta === "string" ? node.meta : "" });
    }
  },
  toMarkdown: {
    match: (node) => node.type.name === COMPONENT_TYPE,
    runner: (state, node) => {
      const meta = String(node.attrs.meta ?? "");
      state.addNode("code", undefined, String(node.attrs.value ?? ""), meta ? { lang: "nui", meta } : { lang: "nui" });
    }
  }
}));
const componentViews = $prose(() => new Plugin({
  props: {
    nodeViews: {
      [COMPONENT_TYPE]: (node, view, getPos) => {
        const c = mountComponent(String(node.attrs.value ?? ""), (value, leave) => applyEdit(view, getPos(), "value", value, leave));
        return {
          dom: c.dom,
          update: (next) => {
            if (next.type.name !== COMPONENT_TYPE) return false;
            c.update(String(next.attrs.value ?? ""));
            return true;
          },
          selectNode: () => c.dom.classList.add("is-selected"),
          deselectNode: () => c.dom.classList.remove("is-selected"),
          stopEvent: c.owns,
          ignoreMutation: () => true,
          destroy: c.destroy
        };
      }
    }
  }
}));

// ---------- v49.237 / D409：内联 Markdown 插入（解析 → 取行内内容 → 替换选区） ----------
function inlineFragmentOf(doc: ProseNode): Fragment {
  if (doc.childCount === 1 && doc.firstChild && doc.firstChild.isTextblock) return doc.firstChild.content;
  const nodes: ProseNode[] = [];
  doc.forEach((child) => {
    if (child.isTextblock) child.forEach((n) => nodes.push(n));
  });
  return nodes.length ? Fragment.fromArray(nodes) : doc.content;
}
type ParserLike = { get: (key: unknown) => unknown };
function insertInlineMarkdown(view: { state: { tr: any; selection: any }; dispatch: (tr: any) => void }, ctx: ParserLike, markdown: string, range?: { from: number; to: number }) {
  try {
    const parser = ctx.get(parserCtx) as (md: string) => ProseNode | string | null;
    const doc = parser(markdown);
    if (!doc || typeof doc === "string") return;
    const fragment = inlineFragmentOf(doc);
    if (!fragment.size) return;
    const slice = new Slice(fragment, 0, 0);
    const tr = range ? view.state.tr.replace(range.from, range.to, slice) : view.state.tr.replaceSelection(slice);
    view.dispatch(tr.scrollIntoView());
  } catch { /* 插入失败静默 */ }
}

/** v49.246 / D419：粘贴含音频令牌的纯文本——令牌 / 本机图片成为节点，其余字符按字面插入（不当 Markdown 解析） */
function pasteAudioText(view: EditorView, text: string): boolean {
  const { schema, selection, tr } = view.state;
  if (!hasAudioToken(text) || selection.$from.parent.type.spec.code) return false;
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim());
  const blocks = lines.map((line) =>
    schema.nodes.paragraph.create(
      null,
      splitClozeSource(line).map((s) =>
        s.kind === "audio"
          ? schema.nodes[AUDIO_REF_TYPE].create(s.items[0])
          : s.kind === "image"
            ? schema.nodes.image.create({ src: s.src, alt: s.alt, title: "" })
            : s.kind === "text" ? schema.text(s.raw) : schema.text(s.label)
      )
    )
  );
  view.dispatch(tr.replaceSelection(new Slice(Fragment.fromArray(blocks), 1, 1)).scrollIntoView());
  return true;
}

/** 与工具条同一套命令（预设的同名快捷键再按一次不能还原） */
const FORMAT_KEYS = keydownHandler({
  "Mod-b": toggleFormat("strong"),
  "Mod-i": toggleFormat("emphasis"),
  "Mod-Alt-x": toggleFormat("strike_through"),
  "Mod-e": toggleCode,
  "Mod-Shift-b": toggleQuote,
  "Mod-Alt-8": toggleList("bullet"),
  "Mod-Alt-7": toggleList("ordered"),
  "Mod-Alt-c": toggleCodeBlock
});

/** 按钮顺序：常用在前（放不下时首屏可见），各组以细线分隔 */
const ORDER = {
  card: ["speak bold mark inlineMath", "image audio", "ul ol task quote table h", "italic strike code link", "codeBlock mathBlock mermaid details hr", "undo redo"],
  full: ["speak bold italic mark strike link", "h ul ol task quote", "image audio inlineMath table", "code codeBlock mathBlock mermaid details hr", "undo redo"]
};

/**
 * 编辑器装配：commonmark + gfm + math(remark-math/katex) + history + listener preset（§J.2）。
 * onMarkdownUpdated＝listener 的序列化回调（提交语义的 dirty 判据来源 + 受控宿主的 onChange 镜像）。
 * 导出＝node 侧可对同一装配做创建/往返冒烟（组件与测试单一事实源）。
 */
export function createExtractEditor(
  root: HTMLElement,
  defaultValue: string,
  opts?: {
    onMarkdownUpdated?: (ctx: unknown, markdown: string, prevMarkdown: string) => void;
    /** D224：任何 doc 变更的同步信号（ProseMirror apply 内触发）——listener 的 markdownUpdated
     *  有 200ms 防抖，快速失焦时不能只靠它置 dirty，否则工具条插入/刚敲的字会被当成「无修改」丢掉。 */
    onDocChanged?: () => void;
    /** 空文档占位提示（经 ProseMirror 根属性 + CSS ::before 呈现，零依赖） */
    placeholder?: string;
    /** v49.237 / D409：粘贴 / 拖放 / 工具栏插入媒体时的资产归属（缺省 workbench-assets） */
    assetOwnerKey?: string;
    /** v49.246 / D419：右键发音按钮 → 宿主弹出改文字 / 复制浮层 */
    onAudioChipMenu?: (menu: AudioChipMenu) => void;
    /** D462：选区 / 内容变化后的工具条状态 */
    onBar?: (bar: BarState) => void;
    /** D462：按需出现形态的「/」插入菜单 */
    slash?: SlashBridge;
  }
): Editor {
  const viewAttrs: Record<string, string> = { class: "extract-prosemirror" };
  if (opts?.placeholder) viewAttrs["data-placeholder"] = opts.placeholder;
  /** D224：同步脏标记探针——只负责在事务层立即上报，不参与序列化。
   *  D230：与 listener 同口径跳过 addToHistory=false 的内部事务（标题自动补 id、有序列表序号同步等）——
   *  否则打开含标题的正文就被当成「已修改」，无修改关闭也会提交规范化后的文本。 */
  const dirtyProbe = $prose(
    () =>
      new Plugin({
        state: {
          init: () => null,
          apply: (tr) => {
            if (tr.docChanged && tr.getMeta("addToHistory") !== false) opts?.onDocChanged?.();
          }
        }
      })
  );
  /** v49.293 / D466：剪贴板 HTML 带 data-nui 时插入渲染好的组件（取代 D299 T-G5 的等价 Markdown）。
   *  朗读块仍按内联发音按钮插入。其余粘贴原样交回默认处理。 */
  const nuiPaste = $prose(
    (ctx) =>
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const html = event.clipboardData?.getData("text/html") ?? "";
            if (!html.includes("data-nui")) return false;
            const block = decodeNuiHtml(html);
            if (!block) return false;
            const doc = ctx.get(parserCtx)(block.type === "speech" ? blockToMarkdown(block) : componentFence(block));
            if (!doc || typeof doc === "string") return false;
            view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, 0, 0)).scrollIntoView());
            return true;
          }
        }
      })
  );
  /** v49.237 / D409：粘贴 / 拖放媒体文件（图片 / 音频）与 HTML 内嵌 data:image → assets 落盘 → 插入本地令牌。
   *  上限 10MB（saveMediaFile 内守卫并 toast）；粘贴文件优先于默认粘贴；data-nui 组件粘贴仍归 nuiPaste。 */
  const mediaPaste = $prose(
    (ctx) =>
      new Plugin({
        props: {
          handlePaste: (view, event) => {
            const cd = event.clipboardData;
            if (!cd) return false;
            const html = cd.getData("text/html") ?? "";
            if (html.includes("data-nui")) return false;
            const files = Array.from(cd.files || []).filter(isMediaFile);
            if (files.length) {
              event.preventDefault();
              void (async () => {
                const parts: string[] = [];
                for (const f of files) {
                  const md = await saveMediaFile(f, opts?.assetOwnerKey || "workbench-assets");
                  if (md) parts.push(md);
                }
                if (parts.length) insertInlineMarkdown(view, ctx as unknown as ParserLike, parts.join(" "));
              })();
              return true;
            }
            const imgs = html ? extractDataImages(html) : [];
            if (imgs.length) {
              event.preventDefault();
              void (async () => {
                const parts: string[] = [];
                for (const im of imgs) {
                  const md = await saveDataUrlImage(im.src, im.alt, opts?.assetOwnerKey || "workbench-assets");
                  if (md) parts.push(md);
                }
                if (parts.length) insertInlineMarkdown(view, ctx as unknown as ParserLike, parts.join(" "));
              })();
              return true;
            }
            // HTML 里已带按钮节点（编辑器之间复制）时交回默认处理
            return !html.includes("audio-ref") && pasteAudioText(view, cd.getData("text/plain") ?? "");
          },
          handleDrop: (view, event) => {
            const dt = event.dataTransfer;
            if (!dt) return false;
            const files = Array.from(dt.files || []).filter(isMediaFile);
            if (!files.length) return false;
            event.preventDefault();
            const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
            const pos = coords ? coords.pos : view.state.selection.from;
            void (async () => {
              const parts: string[] = [];
              for (const f of files) {
                const md = await saveMediaFile(f, opts?.assetOwnerKey || "workbench-assets");
                if (md) parts.push(md);
              }
              if (parts.length) insertInlineMarkdown(view, ctx as unknown as ParserLike, parts.join(" "), { from: pos, to: pos });
            })();
            return true;
          }
        }
      })
  );
  const barProbe = $prose(() => new Plugin({
    view: (view) => {
      opts?.onBar?.(readBar(view.state));
      return { update: (v, prev) => { if (prev !== v.state) opts?.onBar?.(readBar(v.state)); } };
    }
  }));
  const slash = $prose(() => slashPlugin(opts?.slash ?? { enabled: false }));
  const chipMenu = $prose(() =>
    audioChipMenuPlugin(
      (menu) => opts?.onAudioChipMenu?.(menu),
      (node, next) =>
        node.type.name === AUDIO_REF_TYPE
          ? { label: `${SPEAKER_PREFIX} ${splitAudioLabel(next.label)}`.trim(), href: next.href, title: next.title ?? "" }
          : null
    )
  );
  return Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, defaultValue);
      ctx.update(editorViewOptionsCtx, (prev) => ({ ...prev, handleKeyDown: FORMAT_KEYS, attributes: { ...prev.attributes, ...viewAttrs } }));
      ctx.get(listenerCtx).markdownUpdated((ctx, markdown, prevMarkdown) => {
        opts?.onMarkdownUpdated?.(ctx, markdown, prevMarkdown);
      });
    })
    .use(commonmark)
    .use(gfm)
    .use(remarkMathPlugin)
    .use(remarkMarkPlugin)
    .use(remarkImageTitlePlugin)
    .use(remarkNuiAudioPlugin)
    .use(remarkComponentPlugin)
    .use(inlineMathSchema)
    .use(mathBlockSchema)
    .use(markSchema)
    .use(audioRefSchema)
    .use(nuiAudioBlockSchema)
    .use(componentSchema)
    .use(componentViews)
    .use(dirtyProbe)
    .use(nuiPaste)
    .use(mediaPaste)
    .use(chipMenu)
    .use(slash)
    .use(barProbe)
    .use(history)
    .use(listener);
}

export interface MarkdownEditorApi {
  /** 提交：有变更且序列化 ≠ 初始值时回调 onCommit(text)，否则 onCommit(null)（幂等短路/无修改关闭） */
  commit: () => void;
  /** 块级焦点落点：把光标放到第 index 个顶层块的起始处 */
  focusBlock: (index: number) => void;
  /** 光标落文档末尾并聚焦（快速记录「继续向下写」语义） */
  focusEnd: () => void;
  /** 此刻的内容；没改过返回 null。纯读取，不影响 commit（宿主自己决定何时落库时用） */
  getText: () => string | null;
}

export interface MarkdownEditorProps {
  /** 初始值；**外部变更**（与最近一次上报值不同）→ 重建编辑器（宿主不得对 value 做归一变换，否则重建循环） */
  value: string;
  /** 提交回调；text = null 表示无变更或序列化与源文相同（幂等短路），宿主直接关编辑态即可 */
  onCommit: (text: string | null) => void;
  /** 文档变更即上报（受控表单镜像用：canSave 门控/实时预览）。与 onCommit 不同＝逐次输入都发 */
  onChange?: (text: string) => void;
  /** 空文档占位提示 */
  placeholder?: string;
  /** full＝卡面/页面主正文（随宿主排版）；compact＝表单字段档（矮盒、hairline 框，§J.1 #4） */
  variant?: "full" | "compact";
  /** 工具条开关（§J.2：形态设置随组件走；false＝整行不渲染，markdown 语法输入与快捷键仍在） */
  toolbar?: boolean;
  /** 按钮顺序：card＝卡片字段（公式、图片、音频靠前），缺省＝正文 */
  toolset?: keyof typeof ORDER;
  /** 最小行数（映射为 ProseMirror 最小高度；缺省 full=无、compact=2） */
  minRows?: number;
  /** 卸载时兜底提交（摘录卡「换卡不丢字」要 true；受控表单传 false 防外部置值重建时误报提交） */
  commitOnUnmount?: boolean;
  /** 键盘事件透传（宿主快捷键，如快速记录 Ctrl+Enter 发送）；Esc 由组件内部消费（提交），经 onEscape 通知宿主 */
  onKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  /** Esc 已提交后通知宿主（快速记录＝flush 后隐藏窗口） */
  onEscape?: () => void;
  /** 编辑器实例就绪（可 focusBlock/命令）时回调一次 */
  onReady?: () => void;
  /** 工具条 aria 标签 */
  toolbarLabel?: string;
  /** 编辑器区域 aria 标签（表单字段可访问名） */
  ariaLabel?: string;
  /** 编辑器内容与工具条之间的附加块（摘录卡＝原始批注块；dock 钉底时保持「正文→批注→工具条」序） */
  footer?: ReactNode;
  /** 编辑器**上方**的附加块（摘录卡＝「摘录原文」节标签：钉顶时工具条 order:-1 排到标签之前＝
      用户要求「固定在摘录原文的上面」）。仅编辑态渲染（读态标签由宿主自渲染，无双份） */
  header?: ReactNode;
  className?: string;
  /** v49.237 / D409：插入图片 / 音频时的资产归属（缺省 workbench-assets） */
  assetOwnerKey?: string;
}

const MarkdownEditorInner = forwardRef<MarkdownEditorApi, MarkdownEditorProps>(function MarkdownEditorInner(
  {
    value,
    onCommit,
    onChange,
    placeholder,
    variant = "full",
    toolbar = true,
    toolset = "full",
    minRows,
    commitOnUnmount = false,
    onKeyDown,
    onEscape,
    toolbarLabel = "Markdown 工具栏",
    ariaLabel,
    footer,
    header,
    onReady,
    className,
    assetOwnerKey = "workbench-assets"
  },
  ref
) {
  const T = useT();
  /** 提交语义的判据：listener 或 D224 同步事务探针观察到过 doc 变更 */
  const dirtyRef = useRef(false);
  /** 最近一次 listener 序列化结果（卸载阶段编辑器可能已销毁，提交兜底用它） */
  const latestMdRef = useRef<string | null>(null);
  /** 提交过即不再重复提交（blur 与卸载清理可能接连触发） */
  const committedRef = useRef(false);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const editorInstanceRef = useRef<Editor | null>(null);
  /** 本会话的初始值（幂等短路的比对基准；外部置值重建时刷新） */
  const initialValueRef = useRef(value);
  /** D230：编辑器实例就绪那一刻的序列化结果（＝初始值经编辑器规范化后的样子）——第二道幂等短路：
      提交文本与它相同＝用户没改（含「改了又改回」），不因规范化差异（末尾换行/标记风格）误报保存 */
  const baselineRef = useRef<string | null>(null);
  /** baselineRef 对应的编辑器实例（实例换了＝重建/StrictMode 重挂 → 重新取基线） */
  const baselineEditorRef = useRef<Editor | null>(null);
  /** wrapper（blur/Esc/键盘透传的挂点 + 浮层工具条测量） */
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // v49.237 / D409：工具栏「插入图片 / 插入音频」隐藏文件选择器
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // 外部置值检测（渲染期派生重建键；对 StrictMode 双渲染幂等——第二次渲染时 value 已同步）：
  // value 与「最近一次上报值」不同 ⇒ 宿主从外部改了内容（如表单模式切换预填）⇒ 重建编辑器。
  const syncRef = useRef({ value, key: 0 });
  if (value !== syncRef.current.value) {
    // 受控镜像（onChange→宿主 setState→value 回灌）：回灌值＝编辑器自己刚上报的序列化结果时**不重建**——
    // 否则每敲一键就销毁重建编辑器，输入法组合态被打断（中文输入最多打出 1–3 个字母就被截断）。
    syncRef.current =
      value === latestMdRef.current
        ? { value, key: syncRef.current.key }
        : { value, key: syncRef.current.key + 1 };
  }
  const recreateKey = syncRef.current.key;

  const toolbarMode = useEditorToolbarMode();
  const showToolbar = toolbar && toolbarMode !== "off";
  const onDemand = showToolbar && toolbarMode === "demand";
  const group = useToolbarGroup(showToolbar && !onDemand);
  const [bar, setBar] = useState<BarState>(EMPTY_BAR);
  const slash = useRef<SlashBridge>({ enabled: false }).current;
  slash.enabled = onDemand;
  const anchor = useSelectionAnchor(() => wrapRef.current?.querySelector(".ProseMirror"), onDemand);
  const [linkEdit, setLinkEdit] = useState<{ from: number; to: number; href: string; anchor: PopoverRect } | null>(null);
  const [chipMenu, setChipMenu] = useState<AudioChipMenu | null>(null);
  const { loading, get } = useEditor(
    (root) =>
      createExtractEditor(root, value, {
        onDocChanged: () => {
          // D224：事务层同步置脏（listener 的 markdownUpdated 有 200ms 防抖，快速失焦会漏）
          dirtyRef.current = true;
        },
        onMarkdownUpdated: (_ctx, markdown) => {
          dirtyRef.current = true;
          latestMdRef.current = markdown;
          onChangeRef.current?.(markdown);
        },
        placeholder,
        assetOwnerKey,
        onAudioChipMenu: setChipMenu,
        onBar: (next) => setBar((b) => ((Object.keys(next) as Array<keyof BarState>).every((k) => b[k] === next[k]) ? b : next)),
        slash
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recreateKey, placeholder]
  );

  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  /** onReady 只发一次的闸：useEditor 返回的 get 每次渲染都是新函数身份，effect 若随它重跑会把
      onReady 逐渲染重发——宿主的 focusBlock 会把光标塌到块首（实测：悬浮弹层挂载引发的
      一次普通重渲染就丢掉了用户刚拖出的选区） */
  const readyRef = useRef(false);

  useEffect(() => {
    if (!loading) {
      editorInstanceRef.current = get() ?? null;
      const ed = editorInstanceRef.current;
      if (ed && ed !== baselineEditorRef.current && ed.status === EditorStatus.Created) {
        baselineEditorRef.current = ed;
        let base: string | null = null;
        // 已脏（就绪前就有用户输入，理论上不发生）＝不取基线，退回只比初始值，宁可多存不丢字
        if (!dirtyRef.current) {
          try {
            base = ed.action(getMarkdown());
          } catch {
            base = null;
          }
        }
        baselineRef.current = base;
      }
      if (editorInstanceRef.current && !readyRef.current) {
        readyRef.current = true;
        onReadyRef.current?.();
      }
    }
  }, [loading, get]);

  // 重建（外部置值）＝新编辑会话：dirty/提交闸复位，比对基准换成新值，onReady 重新通知宿主
  useEffect(() => {
    initialValueRef.current = value;
    dirtyRef.current = false;
    latestMdRef.current = null;
    committedRef.current = false;
    readyRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recreateKey]);

  /** 此刻应提交的文本（纯读取，不落提交闸；卸载清理与 StrictMode 模拟卸载都可安全调用）。
      null＝无修改：未观察到用户事务，或序列化结果等于初始值 / 打开时的规范化基线 */
  const computeCommitText = (): string | null => {
    if (!dirtyRef.current) {
      // 未观察到用户的 doc 变更 → 不提交直接退回（「无修改关闭逐字节不变」的构造性保证）
      return null;
    }
    let md = latestMdRef.current;
    const editor = editorInstanceRef.current;
    if (editor && editor.status === EditorStatus.Created) {
      try {
        md = editor.action(getMarkdown());
      } catch {
        /* 编辑器已销毁：退回 listener 的最近序列化结果 */
      }
    }
    if (md === null || md === initialValueRef.current) return null;
    if (baselineRef.current !== null && md === baselineRef.current) return null;
    return md;
  };

  /** 落提交闸并回调（幂等：blur、Esc、卸载兜底可能接连触发，只认第一次） */
  const deliverCommit = (text: string | null) => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCommitRef.current(text);
  };

  const commit = () => {
    if (committedRef.current) return;
    deliverCommit(computeCommitText());
  };

  const focusBlock = (index: number) => {
    const editor = editorInstanceRef.current;
    if (!editor) return;
    try {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const { doc } = view.state;
        if (doc.childCount === 0) return;
        const i = Math.max(0, Math.min(index, doc.childCount - 1));
        let pos = 0;
        for (let j = 0; j < i; j++) pos += doc.child(j).nodeSize;
        const $pos = doc.resolve(Math.min(pos + 1, doc.content.size));
        view.dispatch(view.state.tr.setSelection(TextSelection.near($pos, 1)).scrollIntoView());
        view.focus();
      });
    } catch {
      /* 编辑器未就绪/已销毁：静默 */
    }
  };

  const focusEnd = () => {
    const editor = editorInstanceRef.current;
    if (!editor) return;
    try {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const { doc } = view.state;
        const $pos = doc.resolve(Math.max(0, doc.content.size - 1));
        view.dispatch(view.state.tr.setSelection(TextSelection.near($pos, -1)).scrollIntoView());
        view.focus();
      });
    } catch {
      /* 编辑器未就绪/已销毁：静默 */
    }
  };

  useImperativeHandle(ref, () => ({
    commit,
    focusBlock,
    focusEnd,
    getText: computeCommitText
  }));

  /**
   * D269（用户实测）：编辑态点正文下方空白必须落文末，而不是失焦退出编辑。
   * 只接管「最后一块内容底缘以下、且落在编辑面（.milkdown）内」的按下：文本行内仍走 ProseMirror 原生落点。
   * mousedown capture + preventDefault + stopPropagation：既不让默认聚焦把焦点挪出编辑器（blur→提交），
   * 也不让 ProseMirror 再按点击 x 坐标把光标放到末行中间。工具条 / 页脚 / 表单控件不在此列。
   */
  const onWrapMouseDownCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest(".extract-face-toolbar, .md-tb-menu, [data-noedit], button, a, input, textarea, select")) return;
    const surface = target.closest(".milkdown");
    const pm = surface?.querySelector<HTMLElement>(".ProseMirror");
    if (!surface || !pm) return;
    const last = pm.lastElementChild as HTMLElement | null;
    const contentBottom = last ? last.getBoundingClientRect().bottom : pm.getBoundingClientRect().top;
    if (e.clientY <= contentBottom + 2) return; // 末行行内：原生落点
    e.preventDefault();
    e.stopPropagation();
    focusEnd();
  };

  // 失焦提交（§D.5 语义：点编辑区外 → blur → 提交；工具条 mousedown preventDefault 不会触发）。
  // 必须同步：blur 由点击宿主动作引起时，click 处理器在 blur 之后执行——若推迟到宏任务，
  // click 的守卫会抢先落下，随后的提交被静默丢弃＝丢用户正文（D95 审查 P0 同款教训）。
  // 同步序保证「先提交、后动作」；committedRef 幂等防重（与卸载提交可能接连发生）。
  const onRootBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    // D419：焦点在正文、发音按钮及其浮层之间移动，仍在编辑中
    const next = e.relatedTarget;
    // 系统文件选择框打开中，或焦点移到工具条
    if (isPickingMedia() || (next instanceof Element && next.closest("[data-editor-toolbar]"))) return;
    if (inAudioPopover(next) || (next && wrapRef.current?.querySelector(".ProseMirror")?.contains(next))) return;
    commit();
  };

  // Esc＝提交并退回（与摘录卡 EditableText 时代语义一致）；其余键透传宿主（Ctrl+Enter 等）
  const onRootKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      commit();
      onEscape?.();
      return;
    }
    onKeyDown?.(e);
  };

  // 卸载兜底提交（commitOnUnmount；摘录卡「换卡/宿主退出编辑不丢字」用，受控表单不用）
  // D218：StrictMode（dev）在首次挂载会模拟一次「卸载→重挂」——卸载清理里的兜底提交被误触发，
  // onCommit(null) 令宿主立即退出编辑态＝「编辑器闪一下就关」（仅 dev，生产构建无此行为）。
  // 修法：清理时把提交排进宏任务；若紧接着 setup 再来（＝模拟卸载后的重挂）即取消——真卸载无人取消、提交照常。
  // D231：文本必须在清理**当下**取——父组件的清理先于子 <Milkdown> 销毁编辑器，此刻实例还活着；
  // 推迟到宏任务再取时编辑器已销毁，只剩 200ms 防抖前的旧序列化＝最后约 0.2 秒的输入丢失。
  // 只推迟「提交」这一步（StrictMode 取消语义不变；取文本是纯读取，模拟卸载时执行也无副作用）。
  const pendingUnmountCommitRef = useRef<number | null>(null);
  useEffect(() => {
    if (pendingUnmountCommitRef.current != null) {
      window.clearTimeout(pendingUnmountCommitRef.current);
      pendingUnmountCommitRef.current = null;
    }
    return () => {
      if (!commitOnUnmount) return;
      const text = committedRef.current ? null : computeCommitText();
      pendingUnmountCommitRef.current = window.setTimeout(() => {
        pendingUnmountCommitRef.current = null;
        deliverCommit(text);
      }, 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 工具条（D462） ----------
  const run = (fn: (editor: Editor) => void) => {
    const editor = editorInstanceRef.current;
    if (!editor) return;
    try {
      fn(editor);
    } catch {
      /* 编辑器未就绪/已销毁：静默 */
    }
  };
  const withView = (fn: (view: EditorView) => void) => run((editor) => editor.action((ctx) => fn(ctx.get(editorViewCtx))));
  const exec = (cmd: Command) => withView((view) => {
    if (!cmd(view.state, view.dispatch)) toast(T("当前位置不能使用此格式"));
    view.focus();
  });

  // ---------- v49.237 / D409：插入图片 / 音频（工具栏 + 文件选择器 + 朗读选中文字） ----------
  const insertMarkdownAtSelection = (md: string) => {
    run((editor) => {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        insertInlineMarkdown(view, ctx as unknown as ParserLike, md);
      });
    });
  };
  const onPickMediaFiles = async (files: File[], kind: "image" | "audio") => {
    const parts: string[] = [];
    for (const f of files) {
      if (kind === "image" && !isImageMedia(f)) { toast(T("不支持的图片格式")); continue; }
      if (kind === "audio" && !isAudioMedia(f)) { toast(T("不支持的音频格式")); continue; }
      const md = await saveMediaFile(f, assetOwnerKey);
      if (md) parts.push(md);
    }
    if (parts.length) insertMarkdownAtSelection(parts.join(" "));
  };
  const editLink = () => withView((view) => {
    const target = linkTarget(view.state);
    if (!target) return;
    const a = view.coordsAtPos(target.from);
    const b = view.coordsAtPos(target.to);
    setLinkEdit({ ...target, anchor: { x: a.left, y: a.top, width: Math.max(1, a.top === b.top ? b.right - a.left : 1), height: b.bottom - a.top } });
  });

  const on = new Set(bar.active.split(" "));
  const needSel = T("请先选中文字");
  const inCode = bar.code && T("代码和公式中不能使用此格式");
  const TOOLS: Record<string, Omit<Tool, "id" | "active">> = {
    speak: { title: T("为选中文字添加发音"), icon: <IconSpeak />, off: inCode || (!bar.sel && needSel), run: () => withView((view) => addSpeech(view, speechNode)) },
    bold: { title: T("加粗"), keys: "Mod-B", icon: <IconBold />, off: inCode, run: () => exec(toggleFormat("strong")) },
    italic: { title: T("斜体"), keys: "Mod-I", icon: <IconItalic />, off: inCode, run: () => exec(toggleFormat("emphasis")) },
    strike: { title: T("删除线"), keys: "Mod-Alt-X", icon: <IconStrike />, off: inCode, run: () => exec(toggleFormat("strike_through")) },
    mark: { title: T("标注"), icon: <IconMark />, off: inCode, run: () => exec(toggleFormat("extract_mark")) },
    code: { title: T("行内代码"), keys: "Mod-E", icon: <IconCodeInline />, off: inCode || (!bar.sel && !on.has("code") && needSel), run: () => exec(toggleCode) },
    link: { title: T("链接"), icon: <IconLink />, off: inCode || (!bar.link && needSel), run: editLink },
    inlineMath: { title: T("行内公式"), icon: <IconInlineMath />, off: inCode || (!bar.sel && !on.has("inlineMath") && needSel), run: () => exec(toggleInlineMath) },
    image: { title: T("插入图片"), icon: <IconImage />, run: () => openMediaPicker(imgInputRef.current) },
    audio: { title: T("插入音频"), icon: <IconAudio />, run: () => openMediaPicker(audioInputRef.current) },
    h: {
      title: T("标题层级"),
      icon: <IconHeading />,
      run: () => {},
      menu: (["标题 1", "标题 2", "标题 3", "正文"] as const).map((label, i) => ({ id: String((i + 1) % 4), label: T(label), active: i < 3 ? on.has(`h${i + 1}`) : !on.has("h"), run: () => exec(setHeading((i + 1) % 4)) }))
    },
    quote: { title: T("引用"), keys: "Mod-Shift-B", icon: <IconQuote />, run: () => exec(toggleQuote) },
    ul: { title: T("无序列表"), keys: "Mod-Alt-8", icon: <IconUl />, run: () => exec(toggleList("bullet")) },
    ol: { title: T("有序列表"), keys: "Mod-Alt-7", icon: <IconOl />, run: () => exec(toggleList("ordered")) },
    task: { title: T("待办事项"), icon: <IconTask />, run: () => exec(toggleList("task")) },
    table: { title: T("表格（3×3）"), icon: <IconTable />, run: () => exec(insertBlock(makeTable)) },
    codeBlock: { title: T("代码块"), keys: "Mod-Alt-C", icon: <IconCodeBlock />, run: () => exec(toggleCodeBlock) },
    mathBlock: { title: T("公式块"), icon: <IconMathBlock />, run: () => exec(insertBlock((s) => s.schema.nodes.extract_math_block.create())) },
    mermaid: { title: T("插入图表（Mermaid）"), icon: <IconMermaid />, run: () => exec(insertBlock((s) => s.schema.nodes.code_block.create({ language: "mermaid" }, s.schema.text(MERMAID_STARTER)))) },
    // <details> 以行内 html 节点承载原文，序列化原样吐回；读态呈现为可折叠块
    details: { title: T("折叠列表"), icon: <IconDetails />, run: () => exec(insertBlock((s) => s.schema.nodes.paragraph.create(null, s.schema.nodes.html.create({ value: "<details>\n<summary>折叠标题</summary>\n\n待展开的内容\n\n</details>" })))) },
    hr: { title: T("分隔线"), icon: <IconHr />, run: () => exec(insertBlock((s) => s.schema.nodes.hr.create())) },
    undo: { title: T("撤销"), keys: "Mod-Z", icon: <IconUndo />, off: !bar.undo && T("没有可撤销的操作"), run: () => exec(undo) },
    redo: { title: T("重做"), keys: "Mod-Y", icon: <IconRedo />, off: !bar.redo && T("没有可重做的操作"), run: () => exec(redo) }
  };
  const groups = ORDER[toolset].map((g) => g.split(" ").map((id): Tool => ({ id, active: on.has(id), ...TOOLS[id] })));
  const slashItems: SlashItem[] = !onDemand ? [] : [
    ...TOOLS.h.menu!.slice(0, 3).map((m) => ({ id: `h${m.id}`, title: m.label, icon: <IconHeading />, alias: `h${m.id} biaoti bt`, run: m.run })),
    ...([["ul", "wuxu liebiao list bullet"], ["ol", "youxu liebiao list number"], ["task", "daiban todo task"], ["quote", "yinyong quote"], ["image", "tupian image"], ["audio", "yinpin audio"], ["table", "biaoge table"], ["mathBlock", "gongshi math"], ["codeBlock", "daima code"], ["mermaid", "tubiao chart mermaid"], ["details", "zhedie details"], ["hr", "fenge hr line"]] as const)
      .map(([id, alias]) => ({ id, alias, title: TOOLS[id].title, icon: TOOLS[id].icon, run: TOOLS[id].run }))
  ];
  const toolbarNode = showToolbar && (onDemand || group.show) ? (
    <EditorToolbar groups={groups} mode={toolbarMode} label={toolbarLabel} variant={variant} anchor={linkEdit ? null : anchor} scroll={group.scroll} />
  ) : null;

  return (
    <div
      ref={wrapRef}
      className={`markdown-editor markdown-editor-${variant}${className ? ` ${className}` : ""}`}
      aria-label={ariaLabel}
      onFocus={group.activate}
      onBlur={onRootBlur}
      onMouseDownCapture={onWrapMouseDownCapture}
      onKeyDown={onRootKeyDown}
      style={minRows ? ({ ["--md-editor-min-rows" as string]: String(minRows) } as CSSProperties) : undefined}
    >
      {header}
      <Milkdown />
      {footer}
      {/* v49.237 / D409：插入图片 / 音频的隐藏文件选择器（仅工具栏触发；不参与编辑区焦点链） */}
      <input
        ref={imgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        data-noedit
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []); // 先拷贝：清空 value 会一并清空 FileList
          e.target.value = "";
          void onPickMediaFiles(files, "image");
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,.mp3,.wav,.ogg,.m4a"
        hidden
        data-noedit
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []); // 先拷贝：清空 value 会一并清空 FileList
          e.target.value = "";
          void onPickMediaFiles(files, "audio");
        }}
      />
      {toolbarNode && !onDemand && group.slot ? createPortal(toolbarNode, group.slot) : toolbarNode}
      {onDemand && <SlashMenu bridge={slash} items={slashItems} />}
      {linkEdit && (
        <LinkPopover
          anchor={linkEdit.anchor}
          href={linkEdit.href}
          onDone={(href, refocus) => {
            setLinkEdit(null);
            withView((view) => {
              if (href !== undefined) setLink(linkEdit, href)(view.state, view.dispatch);
              if (refocus) view.focus();
            });
          }}
        />
      )}
      {chipMenu && (
        <AudioChipPopover
          anchor={chipMenu.anchor}
          token={chipMenu.token}
          onEdit={chipMenu.edit}
          onClose={(refocus) => {
            setChipMenu(null);
            if (refocus) chipMenu.focus();
          }}
        />
      )}
    </div>
  );
});

/**
 * 通用受控 Markdown 编辑器（MilkdownProvider 挂 here；宿主无感知）。
 * 工具条 DOM 序恒在编辑器之后（dock-top 由 flex order:-1 顶到视觉首位，sticky 随排序后位置生效）。
 */
export const MarkdownEditor = forwardRef<MarkdownEditorApi, MarkdownEditorProps>(function MarkdownEditor(
  props,
  ref
) {
  return (
    <MilkdownProvider>
      <MarkdownEditorInner {...props} ref={ref} />
    </MilkdownProvider>
  );
});

export default MarkdownEditor;
