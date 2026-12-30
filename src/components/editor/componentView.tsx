// v49.293 / D466：编辑面里的组件。画面与 AI 解释栏同一份渲染（GenUIBlock）；点文字就地修改，改动写回组件数据。
// 供 MarkdownEditor 与 ClozeSourceEditor 的节点视图共用；React 部分按需加载，不进快速记录窗口首屏。
import type { Root } from "react-dom/client";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { getField, matchField, setField, type FieldPath } from "../../lib/genui/fields";
import { maskBlock } from "../../lib/genui/mask";
import type { UIBlock } from "../../lib/genui/spec";
import { isImeComposing } from "../../lib/ime";

/** 改字结束后的编辑器事务：写回数据，并按需把光标移到组件之后 */
export function applyEdit(view: EditorView, pos: number | undefined, attr: string, value: string | null, leave: boolean): void {
  if (pos === undefined || view.isDestroyed || (value === null && !leave)) return;
  const tr = view.state.tr;
  if (value !== null) tr.setNodeAttribute(pos, attr, value);
  const after = pos + (tr.doc.nodeAt(pos)?.nodeSize ?? 1);
  if (leave) tr.setSelection(TextSelection.near(tr.doc.resolve(after), 1));
  view.dispatch(tr);
}

export interface ComponentHandle {
  dom: HTMLElement;
  /** 事件应由组件自己处理，不交给编辑器 */
  owns: (e: Event) => boolean;
  update: (source: string) => void;
  destroy: () => void;
}

const textNodes = (root: Node): Text[] => {
  const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const out: Text[] = [];
  while (walker.nextNode()) out.push(walker.currentNode as Text);
  return out;
};
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** 点中的文字节点 → 组件字段 */
export function fieldAt(root: HTMLElement, node: Text, data: unknown): FieldPath | null {
  const nth = textNodes(root).filter((n) => same(n.data, node.data)).indexOf(node);
  return nth < 0 ? null : matchField(data, node.data, nth)?.path ?? null;
}

export function textUnder(e: MouseEvent, root: HTMLElement): Text | null {
  const target = e.target as Element | null;
  if (!target || !root.contains(target) || target.closest("button, a, [role=button], svg")) return null;
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null };
  const hit = doc.caretPositionFromPoint?.(e.clientX, e.clientY)?.offsetNode ?? document.caretRangeFromPoint?.(e.clientX, e.clientY)?.startContainer;
  return hit?.nodeType === 3 && target.contains(hit) ? (hit as Text) : null;
}

/** onEdited：改字结束。source＝null 表示没改；leave＝用键盘结束，光标应移到组件之后（否则组件仍被选中，接着粘贴会把它替换掉） */
export function mountComponent(source: string, onEdited: (source: string | null, leave: boolean) => void, tag: "div" | "span" = "div"): ComponentHandle {
  const dom: HTMLElement = document.createElement(tag);
  dom.className = "nui-in-editor";
  dom.setAttribute("contenteditable", "false");
  let current = source;
  let root: Root | null = null;
  let gone = false;
  let box: HTMLElement | null = null;
  let finish: ((leave?: boolean) => void) | null = null;

  const render = () => {
    void Promise.all([import("react"), import("react-dom/client"), import("../genui/GenUIBlock")]).then(([react, client, view]) => {
      if (gone) return;
      root ??= client.createRoot(dom);
      root.render(react.createElement(view.default, { source: current }));
    });
  };

  const edit = (node: Text, path: FieldPath, data: unknown) => {
    const before = String(getField(data, path) ?? node.data);
    const holder = document.createElement("span");
    holder.className = "nui-field-edit";
    holder.setAttribute("contenteditable", "plaintext-only");
    holder.setAttribute("role", "textbox");
    node.replaceWith(holder);
    holder.textContent = before;
    box = holder;
    finish = (leave = false) => {
      finish = null;
      box = null;
      const text = (holder.textContent ?? "").replace(/\s*\n\s*/g, " ").trim();
      // 先把焦点还给编辑器再移除：否则移除触发的失焦会让宿主提前提交并退出，这次修改就丢了
      if (holder.contains(document.activeElement)) dom.closest<HTMLElement>(".ProseMirror")?.focus({ preventScroll: true });
      holder.replaceWith(node); // React 认得的仍是原节点
      const next = same(text, before) ? null : setField(data, path, text);
      if (gone) return;
      if (next) {
        current = JSON.stringify(next);
        render();
      }
      onEdited(next ? current : null, leave);
    };
    holder.addEventListener("blur", () => finish?.());
    holder.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (isImeComposing(e)) return;
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        finish?.(true);
      }
    });
    holder.focus();
    window.getSelection()?.selectAllChildren(holder);
  };

  dom.addEventListener("click", (e: MouseEvent) => {
    if (box?.contains(e.target as Node)) return;
    const node = textUnder(e, dom);
    if (!node || !dom.closest('[contenteditable="true"]')) return;
    try {
      const data: unknown = JSON.parse(current);
      const path = fieldAt(dom, node, maskBlock(data as UIBlock)); // 遮挡卡按画面上的样子定位，改的是原文字
      if (path) edit(node, path, data);
    } catch { /* 数据不完整：只显示，不可改 */ }
  });
  render();

  return {
    dom,
    owns: (e) => {
      const t = e.target as Element | null;
      return !!t && (!!box?.contains(t) || !!t.closest?.("button, a, [role=button]"));
    },
    update: (next) => {
      if (next === current) return;
      finish?.();
      current = next;
      render();
    },
    destroy: () => {
      gone = true;
      finish?.();
      const r = root;
      if (r) setTimeout(() => r.unmount(), 0); // 编辑器可能正处于 React 渲染中
    }
  };
}
