// v49.289 / D462：全应用共用的编辑工具条。
//  · 单行不换行（D109）；放不下时横向滚动：滚轮 / 触控板可横移，不显示滚动条，未到头的一侧渐隐；
//  · 一组字段共用一条（EditorToolbarGroup）：光标所在的编辑器把自己的工具条投到公共槽位；
//  · 按钮不夺焦点；不可用的按钮保留点击并说明原因（真 disabled 会让编辑器失焦）。
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IS_MAC } from "../../lib/commands";
import type { EditorToolbarMode } from "../../lib/extractCardSettings";
import { placePopover, type PopoverRect } from "../../lib/popoverPlace";
import { shiftMotionAllowed } from "../../lib/railShift";
import { toast } from "../../lib/toast";

export interface Tool {
  id: string;
  title: string;
  /** 形如 Mod-Shift-b，显示在悬停提示里 */
  keys?: string;
  icon: ReactNode;
  run: () => void;
  active?: boolean;
  /** 当前不可用的原因 */
  off?: string | false;
  menu?: Array<{ id: string; label: string; active?: boolean; run: () => void }>;
}

const shortcut = (keys: string) =>
  keys.split("-").map((k) => (k === "Mod" ? (IS_MAC ? "⌘" : "Ctrl") : k === "Alt" && IS_MAC ? "⌥" : k === "Shift" && IS_MAC ? "⇧" : k.length === 1 ? k.toUpperCase() : k)).join(IS_MAC ? "" : "+");

const rectOf = (el: Element): PopoverRect => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

interface Group {
  slot: HTMLElement | null;
  active: string | null;
  activate: (id: string) => void;
  register: (id: string) => () => void;
  scroll: MutableRefObject<number>;
}
const GroupContext = createContext<Group | null>(null);

/** 组内字段共用一条工具条，位于最后一个字段之下（钉顶时在最前） */
export function EditorToolbarGroup({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const ids = useRef<string[]>([]);
  const scroll = useRef(0);
  const register = useCallback((id: string) => {
    ids.current.push(id);
    setActive((a) => a ?? id);
    return () => {
      ids.current = ids.current.filter((x) => x !== id);
      setActive((a) => (a === id ? ids.current[0] ?? null : a));
    };
  }, []);
  const group = useMemo(() => ({ slot, active, activate: setActive, register, scroll }), [slot, active, register]);
  return (
    <GroupContext.Provider value={group}>
      <div className="editor-toolbar-group">
        {children}
        <div className="editor-toolbar-slot" ref={setSlot} />
      </div>
    </GroupContext.Provider>
  );
}

/** 编辑器侧：show＝此刻由本编辑器显示固定工具条；slot 非空时投到该处 */
export function useToolbarGroup(enabled: boolean) {
  const group = useContext(GroupContext);
  const id = useId();
  const register = group?.register;
  useEffect(() => (enabled ? register?.(id) : undefined), [enabled, register, id]);
  return {
    show: !group || (group.active === id && !!group.slot),
    slot: group?.slot ?? null,
    scroll: group?.scroll,
    activate: () => { if (enabled) group?.activate(id); }
  };
}

/**
 * 选区锚点（按需出现）：手势结束且出帧后才给出——拖选中途改 DOM 会打断 ProseMirror 的选区收尾。
 * 选区塌缩 / 滚动 / 改窗即收起。
 */
export function useSelectionAnchor(getRoot: () => Element | null | undefined, enabled: boolean): PopoverRect | null {
  const [anchor, setAnchor] = useState<PopoverRect | null>(null);
  const getRef = useRef(getRoot);
  getRef.current = getRoot;
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let dragging = false;
    const read = () => {
      raf = 0;
      const root = getRef.current();
      const sel = window.getSelection();
      const range = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
      if (!root || !range || !root.contains(range.commonAncestorContainer)) return setAnchor(null);
      const r = range.getBoundingClientRect();
      setAnchor(r.width || r.height ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
    };
    const cancel = () => { if (raf) window.cancelAnimationFrame(raf); raf = 0; };
    const schedule = () => { if (!raf && !dragging) raf = window.requestAnimationFrame(read); };
    const down = (e: MouseEvent) => {
      dragging = !!getRef.current()?.contains(e.target as Node);
      cancel();
      if (dragging) setAnchor(null);
    };
    const up = () => { if (dragging) { dragging = false; schedule(); } };
    const hide = (e: Event) => {
      // 工具条自身的横向滚动不算
      if (e.target instanceof Element && e.target.closest("[data-editor-toolbar]")) return;
      setAnchor(null);
    };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mouseup", up);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      cancel();
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("mouseup", up);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      setAnchor(null);
    };
  }, [enabled]);
  return anchor;
}

function ToolMenu({ tool, anchor, onClose }: { tool: Tool; anchor: HTMLElement; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current!;
    const p = placePopover({ anchor: rectOf(anchor), size: { width: el.offsetWidth, height: el.offsetHeight }, prefer: "below" });
    setPos({ left: p.left, top: p.top });
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) closeRef.current(); };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      closeRef.current();
    };
    const hide = () => closeRef.current();
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [anchor]);
  return createPortal(
    <div ref={ref} className="md-tb-menu" role="menu" aria-label={tool.title} data-audio-popover data-noedit style={pos ?? { left: -9999, top: 0 }} onMouseDown={(e) => e.preventDefault()}>
      {tool.menu!.map((m) => (
        <button key={m.id} type="button" role="menuitem" tabIndex={-1} className={`md-tb-menu-item${m.active ? " is-on" : ""}`} data-h={m.id} onClick={() => { onClose(); m.run(); }}>
          {m.label}
        </button>
      ))}
    </div>,
    document.body
  );
}

export interface EditorToolbarProps {
  groups: Tool[][];
  mode: Exclude<EditorToolbarMode, "off">;
  label: string;
  variant?: "full" | "compact";
  className?: string;
  /** 按需出现时的选区锚点 */
  anchor?: PopoverRect | null;
  /** 固定在右侧、不随按钮滚动的内容 */
  trailing?: ReactNode;
  /** 同组切换字段时沿用的横向位置 */
  scroll?: MutableRefObject<number>;
}

export const MODE_ATTR = { bottom: "dock-bottom", top: "dock-top", demand: "float-selection" } as const;
const MODE_CLASS = { bottom: "is-dock-bottom", top: "is-dock-top", demand: "is-float-pop" } as const;

/** 按需出现且没有选区时不挂载；每次出现都是新实例（重播入场、从头开始） */
export default function EditorToolbar(props: EditorToolbarProps) {
  return props.mode === "demand" && !props.anchor ? null : <Bar {...props} />;
}

function Bar({ groups, mode, label, variant = "compact", className, anchor, trailing, scroll }: EditorToolbarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; placement: "above" | "below" } | null>(null);

  useLayoutEffect(() => {
    const strip = stripRef.current!;
    if (scroll) strip.scrollLeft = scroll.current;
    let goal: number | null = null;
    const fade = () => {
      const max = strip.scrollWidth - strip.clientWidth;
      const start = strip.scrollLeft > 1;
      const end = strip.scrollLeft < max - 1;
      strip.dataset.fade = start && end ? "both" : start ? "start" : end ? "end" : "none";
    };
    const onScroll = () => {
      if (scroll) scroll.current = strip.scrollLeft;
      fade();
    };
    const onWheel = (e: WheelEvent) => {
      const max = strip.scrollWidth - strip.clientWidth;
      if (max <= 1 || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const next = Math.max(0, Math.min(max, (goal ?? strip.scrollLeft) + dy));
      // 鼠标滚轮一格较大，平滑过去；触控板细碎位移直接跟手
      if (Math.abs(dy) >= 40 && shiftMotionAllowed()) {
        goal = next;
        strip.scrollTo({ left: next, behavior: "smooth" });
      } else strip.scrollLeft = next;
    };
    const settle = () => { goal = null; };
    fade();
    strip.addEventListener("scroll", onScroll);
    strip.addEventListener("scrollend", settle);
    strip.addEventListener("wheel", onWheel, { passive: false });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fade);
    ro?.observe(strip);
    return () => {
      ro?.disconnect();
      strip.removeEventListener("scroll", onScroll);
      strip.removeEventListener("scrollend", settle);
      strip.removeEventListener("wheel", onWheel);
    };
  }, [scroll]);

  useLayoutEffect(() => {
    const el = barRef.current;
    if (mode !== "demand" || !anchor || !el) return;
    setPos(placePopover({ anchor, size: { width: el.offsetWidth, height: el.offsetHeight }, prefer: "above", align: "center" }));
  }, [anchor, mode]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const all = [...stripRef.current!.querySelectorAll<HTMLButtonElement>("button")];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    all[(i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length].focus();
  };

  const shown = groups.filter((g) => g.length);
  const opened = menu && shown.flat().find((t) => t.id === menu.id);
  const bar = (
    <div
      ref={barRef}
      className={`extract-face-toolbar md-toolbar-${variant} ${MODE_CLASS[mode]}${className ? ` ${className}` : ""}`}
      data-testid="extract-editor-toolbar"
      data-editor-toolbar
      data-audio-popover={mode === "demand" ? "" : undefined}
      data-noedit
      data-toolbar-mode={MODE_ATTR[mode]}
      data-place={mode === "demand" ? pos?.placement : undefined}
      role="toolbar"
      aria-label={label}
      style={mode === "demand" ? (pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }) : undefined}
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={onKeyDown}
    >
      <div className="md-tb-strip" ref={stripRef}>
        {shown.map((g, gi) => (
          <div key={g[0].id} className="md-tb-group" role="group">
            {g.map((b, i) => (
              <button
                key={b.id}
                type="button"
                className={`extract-face-toolbar-btn${b.active ? " is-on" : ""}`}
                data-tb={b.id}
                title={b.keys ? `${b.title}  ${shortcut(b.keys)}` : b.title}
                aria-label={b.title}
                aria-pressed={b.menu ? undefined : b.active}
                aria-disabled={b.off ? true : undefined}
                aria-haspopup={b.menu ? "menu" : undefined}
                aria-expanded={b.menu ? menu?.id === b.id : undefined}
                tabIndex={gi === 0 && i === 0 ? 0 : -1}
                onClick={(e) => {
                  if (b.off) return toast(b.off);
                  if (b.menu) {
                    const el = e.currentTarget;
                    return setMenu((m) => (m?.id === b.id ? null : { id: b.id, el }));
                  }
                  b.run();
                }}
              >
                {b.icon}
              </button>
            ))}
          </div>
        ))}
      </div>
      {trailing}
      {opened && <ToolMenu tool={opened} anchor={menu!.el} onClose={() => setMenu(null)} />}
    </div>
  );
  return mode === "demand" ? createPortal(bar, document.body) : bar;
}
