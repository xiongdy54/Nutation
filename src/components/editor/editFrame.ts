// v49.305 / D478：边框以内都算编辑区。按下边框内的空白（内距、标签、正文下方）不失焦，光标落到最近的文字处。
// 边框＝最近的 [data-edit-frame] 祖先，缺省为编辑器自身；按钮、链接等可操作元素不接管。
import { useEffect, useRef, type RefObject } from "react";
import { Selection, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

const INTERACTIVE = "button, a, input, textarea, select, label, summary, [role=button], [data-editor-toolbar], [data-audio-popover], .md-tb-menu";

/** 按在滚动条上：交给浏览器滚动 */
function onScrollbar(e: MouseEvent, el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return (el.scrollHeight > el.clientHeight && e.clientX >= r.left + el.clientLeft + el.clientWidth) ||
    (el.scrollWidth > el.clientWidth && e.clientY >= r.top + el.clientTop + el.clientHeight);
}

export function useEditFrame(wrapRef: RefObject<HTMLElement | null>, getView: () => EditorView | null): void {
  const getRef = useRef(getView);
  getRef.current = getView;
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const wrap = wrapRef.current;
      const target = e.target;
      if (!wrap || !(target instanceof HTMLElement || target instanceof SVGElement)) return;
      const frame = wrap.closest("[data-edit-frame]") ?? wrap;
      if (!frame.contains(target) || target.closest(INTERACTIVE)) return;
      const owner = target.closest(".markdown-editor");
      if (owner && owner !== wrap) return; // 同框内的另一个编辑器
      const view = getRef.current();
      if (!view || view.isDestroyed) return;
      const pm = view.dom;
      const box = pm.getBoundingClientRect();
      const bottom = pm.lastElementChild?.getBoundingClientRect().bottom ?? box.top;
      const inside = pm.contains(target);
      const below = e.clientY > bottom + 2;
      if (inside && !below) return; // 正文内：原生落点与划选
      if (target instanceof HTMLElement && onScrollbar(e, target)) {
        if (view.hasFocus()) e.preventDefault(); // 不失焦；滚动不受影响
        return;
      }
      e.preventDefault();
      if (inside) e.stopPropagation(); // 不让 ProseMirror 再按横坐标落到末行中间
      if (e.button !== 0) return;
      const level = e.clientY >= box.top && e.clientY <= box.bottom;
      const { doc, tr } = view.state;
      // 批注、信息行等非正文区：只保持编辑，不移动光标
      if (!target.closest("[data-noedit]") && (wrap.contains(target) || level)) {
        const at = below ? null : view.posAtCoords({
          left: Math.min(Math.max(e.clientX, box.left + 1), box.right - 1),
          top: Math.min(Math.max(e.clientY, box.top + 1), bottom - 1)
        });
        view.dispatch(tr.setSelection(at ? TextSelection.near(doc.resolve(at.pos)) : Selection.atEnd(doc)));
      }
      view.focus();
    };
    document.addEventListener("mousedown", down, true);
    return () => document.removeEventListener("mousedown", down, true);
  }, [wrapRef]);
}
