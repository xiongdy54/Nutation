// v49.246 / D419：编辑态发音按钮的右键菜单（MarkdownEditor 与 ClozeSourceEditor 共用的 ProseMirror 插件）。
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Plugin } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { AudioTokenParts } from "../../lib/media/copyAudio";

export interface AudioChipMenu {
  anchor: HTMLElement;
  token: AudioTokenParts;
  /** 缺省＝该按钮的文字不可单独修改 */
  rename?: (text: string) => void;
  focus: () => void;
}

/** relabel：返回改了文字后的节点属性；null＝不支持改文字 */
export function audioChipMenuPlugin(
  open: (menu: AudioChipMenu) => void,
  relabel: (node: ProseNode, text: string) => Record<string, unknown> | null
): Plugin {
  const find = (view: EditorView, hit: (node: ProseNode, pos: number) => boolean) => {
    let found: { node: ProseNode; pos: number } | null = null;
    view.state.doc.descendants((node, pos) => {
      if (!found && node.isAtom && !node.isText && hit(node, pos)) found = { node, pos };
      return !found;
    });
    return found as { node: ProseNode; pos: number } | null;
  };
  return new Plugin({
    props: {
      handleDOMEvents: {
        contextmenu: (view, e) => {
          const chip = e.target instanceof Element ? e.target.closest<HTMLElement>(".audio-chip-editor") : null;
          if (!chip) return false;
          e.preventDefault();
          e.stopPropagation();
          const { label = "", href = "", title = "" } = chip.dataset;
          const at = find(view, (_n, pos) => view.nodeDOM(pos) === chip);
          open({
            anchor: chip,
            token: { label, href, title },
            rename: at && relabel(at.node, label)
              ? (text) => {
                  // 浮层打开期间文档可能变化（音频就绪后补入等）：按节点身份重新定位
                  const now = view.isDestroyed ? null : find(view, (n) => n === at.node);
                  const attrs = now && relabel(now.node, text);
                  if (now && attrs) view.dispatch(view.state.tr.setNodeMarkup(now.pos, undefined, attrs));
                }
              : undefined,
            focus: () => { if (!view.isDestroyed) view.focus(); }
          });
          return true;
        }
      }
    }
  });
}
