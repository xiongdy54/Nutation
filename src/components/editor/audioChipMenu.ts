// v49.246 / D419：编辑态发音按钮的编辑浮层：点击（播放并打开）或右键（D461）（MarkdownEditor 与 ClozeSourceEditor 共用的 ProseMirror 插件）。
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { AudioTokenParts } from "../../lib/media/copyAudio";

/** 点击按钮时由按钮 DOM 冒泡给编辑器 */
export const CHIP_EDIT_EVENT = "audio-chip-edit";

export interface AudioChipMenu {
  anchor: HTMLElement;
  token: AudioTokenParts;
  /** 缺省＝该按钮不可单独修改 */
  edit?: (next: AudioTokenParts) => void;
  focus: () => void;
}

/** update：返回换成新令牌后的节点属性；null＝不可修改 */
export function audioChipMenuPlugin(
  open: (menu: AudioChipMenu) => void,
  update: (node: ProseNode, next: AudioTokenParts) => Record<string, unknown> | null
): Plugin {
  const find = (view: EditorView, hit: (node: ProseNode, pos: number) => boolean) => {
    let found: { node: ProseNode; pos: number } | null = null;
    view.state.doc.descendants((node, pos) => {
      if (!found && node.isAtom && !node.isText && hit(node, pos)) found = { node, pos };
      return !found;
    });
    return found as { node: ProseNode; pos: number } | null;
  };
  const onOpen = (view: EditorView, e: Event) => {
    const chip = e.target instanceof Element ? e.target.closest<HTMLElement>(".audio-chip-editor") : null;
    if (!chip) return false;
    e.preventDefault();
    e.stopPropagation();
    const { label = "", href = "", title = "" } = chip.dataset;
    const token = { label, href, title };
    const at = find(view, (_n, pos) => view.nodeDOM(pos) === chip);
    const editable = !!at && !!update(at.node, token);
    if (!editable && e.type === CHIP_EDIT_EVENT) return true; // 不可修改的按钮：点击只播放
    open({
      anchor: chip,
      token,
      edit: editable
        ? (next) => {
            // 浮层打开期间文档可能变化（音频就绪后补入等）：按节点身份重新定位
            const now = view.isDestroyed ? null : find(view, (n) => n === at.node);
            const attrs = now && update(now.node, next);
            if (now && attrs) view.dispatch(view.state.tr.setNodeMarkup(now.pos, undefined, attrs));
          }
        : undefined,
      focus: () => { if (!view.isDestroyed) view.focus(); }
    });
    return true;
  };
  return new Plugin({ props: { handleDOMEvents: { contextmenu: onOpen, [CHIP_EDIT_EVENT]: onOpen } } });
}
