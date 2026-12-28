// v49.289 / D462：按需出现形态下，在行首或空白后输入「/」（中文输入法下为「、」）唤出插入菜单。
// 插件只跟踪触发串并转发按键；菜单渲染与执行在 React 侧，经 bridge 相连。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { isImeComposing } from "../../lib/ime";
import { placePopover } from "../../lib/popoverPlace";
import { useT } from "../../lib/i18n";

export interface SlashItem {
  id: string;
  title: string;
  icon: ReactNode;
  /** 拼音 / 英文检索词 */
  alias: string;
  run: () => void;
}

interface Match { from: number; to: number; query: string }

export interface SlashBridge {
  enabled: boolean;
  onMatch?: (view: EditorView, match: Match | null) => void;
  onKey?: (key: string) => boolean;
}

const KEY = new PluginKey<Match | null>("editor-slash");
let openMenus = 0;
/** 菜单打开时 Esc / Enter 归菜单，宿主的捕获期快捷键据此让开 */
export const isSlashMenuOpen = (): boolean => openMenus > 0;

export function slashPlugin(bridge: SlashBridge): Plugin {
  return new Plugin<Match | null>({
    key: KEY,
    state: {
      init: () => null,
      apply(tr, prev, old, state) {
        if (tr.getMeta(KEY) === "close" || !bridge.enabled) return null;
        if (!tr.docChanged && !tr.selectionSet) return prev;
        const { $from, empty, from } = state.selection;
        if (!empty || !$from.parent.isTextblock) return null;
        if (prev) {
          const start = tr.mapping.map(prev.from, -1);
          if (start < $from.start() || start >= from) return null;
          const text = state.doc.textBetween(start, from, "", " ");
          return /^[/、][^\s/、]{0,20}$/.test(text) ? { from: start, to: from, query: text.slice(1) } : null;
        }
        if (!tr.docChanged || state.doc.content.size !== old.doc.content.size + 1 || $from.parentOffset === 0) return null;
        // 填空源文本整体标为 code 但可用；真正的代码 / 公式块里不唤出
        if ($from.parent.type.spec.code && $from.parent.type.name !== "source") return null;
        const before = state.doc.textBetween($from.start(), from, "", " ");
        return /(^|\s)[/、]$/.test(before) ? { from: from - 1, to: from, query: "" } : null;
      }
    },
    props: {
      // DOM 事件先于各 keymap 插件
      handleDOMEvents: {
        keydown(view, e) {
          if (!KEY.getState(view.state) || isImeComposing(e)) return false;
          if (!bridge.onKey?.(e.key)) return false;
          e.preventDefault();
          e.stopPropagation();
          return true;
        },
        blur(view) {
          if (KEY.getState(view.state)) view.dispatch(view.state.tr.setMeta(KEY, "close"));
          return false;
        }
      }
    },
    view: () => ({
      update(view, prev) {
        const now = KEY.getState(view.state) ?? null;
        if (now !== (KEY.getState(prev) ?? null)) bridge.onMatch?.(view, now);
      },
      destroy() { bridge.onMatch?.(null as never, null); }
    })
  });
}

export default function SlashMenu({ bridge, items }: { bridge: SlashBridge; items: SlashItem[] }) {
  const T = useT();
  const [at, setAt] = useState<{ view: EditorView; match: Match } | null>(null);
  const [index, setIndex] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const q = at?.match.query.toLowerCase() ?? "";
  const list = at ? items.filter((i) => i.title.toLowerCase().includes(q) || i.alias.split(" ").some((a) => a.startsWith(q))) : [];
  const current = Math.min(index, list.length - 1);

  const choose = (item: SlashItem) => {
    if (!at) return;
    const { view, match } = at;
    view.dispatch(view.state.tr.delete(match.from, match.to).setMeta(KEY, "close"));
    item.run();
  };

  bridge.onMatch = (view, match) => {
    if (match?.query !== at?.match.query) setIndex(0);
    setAt(match ? { view, match } : null);
  };
  bridge.onKey = (key) => {
    if (!at || !list.length) return false;
    if (key === "ArrowDown") setIndex((current + 1) % list.length);
    else if (key === "ArrowUp") setIndex((current - 1 + list.length) % list.length);
    else if (key === "Enter" || key === "Tab") choose(list[current]);
    else if (key === "Escape") at.view.dispatch(at.view.state.tr.setMeta(KEY, "close"));
    else return false;
    return true;
  };

  const open = list.length > 0;
  useEffect(() => {
    if (!open) return;
    openMenus++;
    return () => { openMenus--; };
  }, [open]);

  const from = at?.match.from;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el || !at) return;
    const place = () => {
      const c = at.view.coordsAtPos(at.match.from);
      const p = placePopover({ anchor: { x: c.left, y: c.top, width: 1, height: c.bottom - c.top }, size: { width: el.offsetWidth, height: el.offsetHeight }, prefer: "below" });
      setPos({ left: p.left, top: p.top });
    };
    const onScroll = (e: Event) => { if (!el.contains(e.target as Node)) place(); };
    place();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open, from, list.length]);

  useLayoutEffect(() => {
    ref.current?.querySelector(".is-on")?.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  if (!open) return null;
  return createPortal(
    <div ref={ref} className="md-tb-menu md-slash-menu" role="listbox" aria-label={T("插入")} data-slash-menu data-audio-popover data-noedit style={pos ?? { left: -9999, top: 0 }} onMouseDown={(e) => e.preventDefault()}>
      {list.map((i, n) => (
        <button key={i.id} type="button" role="option" tabIndex={-1} aria-selected={n === current} className={`md-tb-menu-item${n === current ? " is-on" : ""}`} data-slash={i.id} onMouseMove={() => { if (n !== current) setIndex(n); }} onClick={() => choose(i)}>
          {i.icon}
          <span>{i.title}</span>
        </button>
      ))}
    </div>,
    document.body
  );
}
