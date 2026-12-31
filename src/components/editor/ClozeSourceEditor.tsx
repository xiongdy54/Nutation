// v49.245 / D418：填空源文本编辑面——「显示为按钮的纯文本框」。
// 文档只有一个文本块：普通字符逐字保存，媒体令牌是携带原始源码（attrs.raw）的行内原子节点。
// 不经 Markdown 解析 / 序列化，故 {{cN::…}}、反斜杠、空行、列表符号都不会被改写。
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { baseKeymap, chainCommands } from "@milkdown/kit/prose/commands";
import { history, redo, undo } from "@milkdown/kit/prose/history";
import { keymap } from "@milkdown/kit/prose/keymap";
import { Fragment, Schema, Slice, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { EditorState, TextSelection, type Command } from "@milkdown/kit/prose/state";
import { EditorView } from "@milkdown/kit/prose/view";
import { splitClozeSource } from "../../lib/editor/clozeSource";
import { clipboardMediaToMarkdown, extractDataImages, isMediaFile } from "../../lib/media/insert";
import { buildAudioMarkdown } from "../../lib/media/audioToken";
import type { AudioTokenParts } from "../../lib/media/copyAudio";
import AudioChipPopover from "../media/AudioChipPopover";
import { audioChipMenuPlugin, type AudioChipMenu } from "./audioChipMenu";
import { addSpeech } from "./speakSelection";
import { slashPlugin, type SlashBridge } from "./SlashMenu";
import { useEditFrame } from "./editFrame";
import { sourceEnter, sourceTabPlugin } from "./indent";
import { createAudioChipDom } from "./MarkdownEditor";
import { applyEdit, mountComponent } from "./componentView";
import { decodeNuiHtml } from "../../lib/genui/copyLazy";
import { componentFence } from "../../lib/genui/spec";

const schema = new Schema({
  nodes: {
    doc: { content: "source" },
    source: { content: "(text | media)*", code: true, marks: "", parseDOM: [{ tag: "p", preserveWhitespace: "full" }], toDOM: () => ["p", 0] },
    media: { inline: true, atom: true, attrs: { raw: {} }, toDOM: (node) => mediaDom(String(node.attrs.raw)) },
    text: {}
  }
});

function mediaDom(raw: string): HTMLElement {
  const seg = splitClozeSource(raw)[0];
  if (seg?.kind === "image") {
    const img = document.createElement("img");
    img.src = seg.src;
    img.alt = seg.alt;
    img.draggable = false;
    return img;
  }
  const items = seg?.kind === "audio" ? seg.items : [];
  if (items.length === 1) return createAudioChipDom(items[0].label, items[0].href, items[0].title);
  const box = document.createElement("span");
  box.setAttribute("contenteditable", "false");
  for (const i of items) box.appendChild(createAudioChipDom(i.label, i.href, i.title));
  return box;
}

/** 组件显示成渲染好的样子；其余媒体沿用 mediaDom */
function mediaView(node: ProseNode, view: EditorView, getPos: () => number | undefined) {
  const seg = splitClozeSource(rawOf(node))[0];
  if (seg?.kind !== "component") return { dom: mediaDom(rawOf(node)) };
  const fence = (value: string) => "```nui\n" + value + "\n```";
  const c = mountComponent(seg.value, (value, leave) => applyEdit(view, getPos(), "raw", value === null ? null : fence(value), leave), "span");
  return {
    dom: c.dom,
    update: (next: ProseNode) => {
      const to = next.type === node.type ? splitClozeSource(rawOf(next))[0] : null;
      if (to?.kind !== "component") return false;
      c.update(to.value);
      return true;
    },
    stopEvent: c.owns,
    ignoreMutation: () => true,
    destroy: c.destroy
  };
}

/** 修改按钮：仅单个令牌可改（nui 围栏的文字即朗读内容） */
function updateChip(node: ProseNode, next: AudioTokenParts): { raw: string } | null {
  const seg = splitClozeSource(rawOf(node))[0];
  if (seg?.kind !== "audio" || seg.raw.startsWith("```")) return null;
  return { raw: buildAudioMarkdown(next.label, next.href, next.title) };
}

const speechNode = (token: AudioTokenParts) => schema.nodes.media.create({ raw: buildAudioMarkdown(token.label, token.href, token.title) });

const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
const rawOf = (node: ProseNode) => String(node.attrs.raw ?? "");

function toFragment(text: string): Fragment {
  return Fragment.fromArray(
    splitClozeSource(text).map((s) => (s.kind === "text" ? schema.text(s.raw) : schema.nodes.media.create({ raw: s.raw })))
  );
}

function sourceOf(doc: ProseNode): string {
  const block = doc.child(0);
  return block.textBetween(0, block.content.size, "", rawOf);
}

/** 文档位置 → 源文本偏移（文本块内容从位置 1 开始） */
function toOffset(doc: ProseNode, pos: number): number {
  const block = doc.child(0);
  return block.textBetween(0, Math.max(0, Math.min(pos - 1, block.content.size)), "", rawOf).length;
}

/** 源文本偏移 → 文档位置；落在令牌内部时取令牌之后 */
function toPos(doc: ProseNode, offset: number): number {
  let pos = 1;
  let left = offset;
  doc.child(0).forEach((node) => {
    if (left <= 0) return;
    const len = node.isText ? node.nodeSize : rawOf(node).length;
    pos += node.isText ? Math.min(left, len) : 1;
    left -= len;
  });
  return pos;
}

function insertSource(view: EditorView, text: string): void {
  if (view.isDestroyed || !text) return;
  view.dispatch(view.state.tr.replaceSelection(new Slice(toFragment(normalize(text)), 0, 0)).scrollIntoView());
}

const newline: Command = (state, dispatch) => {
  dispatch?.(state.tr.insertText("\n").scrollIntoView());
  return true;
};

/** 光标紧邻令牌时整枚删除，不交给浏览器处理 contenteditable=false 元素 */
const deleteMedia = (dir: -1 | 1): Command => (state, dispatch) => {
  const { empty, $from, from } = state.selection;
  const node = dir < 0 ? $from.nodeBefore : $from.nodeAfter;
  if (!empty || node?.type !== schema.nodes.media) return false;
  dispatch?.((dir < 0 ? state.tr.delete(from - 1, from) : state.tr.delete(from, from + 1)).scrollIntoView());
  return true;
};

export interface ClozeSelection {
  text: string;
  start: number;
  end: number;
}

export interface ClozeSourceEditorApi {
  getSelection: () => ClozeSelection | null;
  /** 整体换成新源文本并设选区（单步可撤销） */
  apply: (text: string, start: number, end: number) => void;
  /** 在选区处插入源文本（替换选区） */
  insert: (text: string) => void;
  /** 为选中文字添加发音按钮 */
  speak: () => void;
  /** 编辑面根元素（选区锚点用） */
  root: () => HTMLElement | null;
}

interface Props {
  value: string;
  onChange: (text: string) => void;
  onSelection: (sel: ClozeSelection) => void;
  /** 返回 true＝已处理 */
  onKeyDown: (e: KeyboardEvent) => boolean;
  ariaLabel: string;
  placeholder: string;
  assetOwnerKey: string;
  /** 按需出现形态的「/」插入菜单 */
  slash?: SlashBridge;
}

export const ClozeSourceEditor = forwardRef<ClozeSourceEditorApi, Props>(function ClozeSourceEditor(props, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [chipMenu, setChipMenu] = useState<AudioChipMenu | null>(null);
  useEditFrame(hostRef, () => viewRef.current);

  const selectionOf = (state: EditorState): ClozeSelection => ({
    text: sourceOf(state.doc),
    start: toOffset(state.doc, state.selection.from),
    end: toOffset(state.doc, state.selection.to)
  });

  const apply = (text: string, start: number, end: number) => {
    const view = viewRef.current;
    if (!view) return;
    const { doc, tr } = view.state;
    tr.replaceWith(1, 1 + doc.child(0).content.size, toFragment(normalize(text)));
    tr.setSelection(TextSelection.create(tr.doc, toPos(tr.doc, start), toPos(tr.doc, end)));
    view.dispatch(tr.scrollIntoView());
  };

  useImperativeHandle(ref, () => ({
    getSelection: () => (viewRef.current ? selectionOf(viewRef.current.state) : null),
    apply,
    insert: (text) => { if (viewRef.current) insertSource(viewRef.current, text); },
    speak: () => { if (viewRef.current) addSpeech(viewRef.current, speechNode); },
    root: () => viewRef.current?.dom ?? null
  }), []);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView(host, {
      state: EditorState.create({
        doc: schema.node("doc", null, [schema.node("source", null, toFragment(normalize(propsRef.current.value)))]),
        plugins: [
          history(),
          audioChipMenuPlugin(setChipMenu, updateChip),
          slashPlugin(propsRef.current.slash ?? { enabled: false }),
          sourceTabPlugin(),
          keymap({
            "Mod-z": undo,
            "Mod-y": redo,
            "Shift-Mod-z": redo,
            Enter: chainCommands(sourceEnter, newline),
            "Shift-Enter": newline,
            "Mod-Enter": () => true, // 宿主提交键：不换行
            Backspace: deleteMedia(-1),
            Delete: deleteMedia(1)
          }),
          keymap(baseKeymap)
        ]
      }),
      attributes: () => ({
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": propsRef.current.ariaLabel,
        "data-placeholder": propsRef.current.placeholder
      }),
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
        const sel = selectionOf(view.state);
        if (tr.docChanged) propsRef.current.onChange(sel.text);
        propsRef.current.onSelection(sel);
      },
      nodeViews: { media: mediaView },
      handleKeyDown: (_view, e) => propsRef.current.onKeyDown(e),
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "", rawOf),
      handlePaste: (v, e) => {
        const cd = e.clipboardData;
        if (!cd) return false;
        const block = decodeNuiHtml(cd.getData("text/html") || "");
        if (block && block.type !== "speech") {
          insertSource(v, `\n\n${componentFence(block)}\n\n`);
          return true;
        }
        const hasMedia = Array.from(cd.files || []).some(isMediaFile) || extractDataImages(cd.getData("text/html") || "").length > 0;
        if (hasMedia) {
          void clipboardMediaToMarkdown(cd, propsRef.current.assetOwnerKey).then((parts) => insertSource(v, parts.join(" ")));
        } else {
          insertSource(v, cd.getData("text/plain") || "");
        }
        return true;
      },
      handleDrop: (v, e, _slice, moved) => {
        const dt = e.dataTransfer;
        if (moved || !dt) return false;
        const at = v.posAtCoords({ left: e.clientX, top: e.clientY });
        if (at) v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(at.pos))));
        if (Array.from(dt.files || []).some(isMediaFile)) {
          void clipboardMediaToMarkdown(dt, propsRef.current.assetOwnerKey).then((parts) => insertSource(v, parts.join(" ")));
        } else {
          insertSource(v, dt.getData("text/plain") || "");
        }
        e.preventDefault();
        return true;
      }
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, []);

  // 外部置值（带入选区 / 切题型预填）：与当前源文本不同才写入；自身 onChange 的回灌不触碰编辑器（保输入法组合态）
  useLayoutEffect(() => {
    const view = viewRef.current;
    const next = normalize(props.value);
    if (view && next !== sourceOf(view.state.doc)) apply(next, next.length, next.length);
  }, [props.value]);

  return (
    <>
      <div ref={hostRef} className="markdown-editor markdown-editor-compact" />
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
    </>
  );
});
