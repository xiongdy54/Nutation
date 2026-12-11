// 书架（v48.15 / D51 重设计）。契约正本：指南 §5.3（网格与吸顶工具条）、
// §5.4（图注卡 / 文件夹卡 / 三区落点 / 持久化 / 退出路径 / 空态）。
//
// 本文件只负责「书架上怎么摆」：视图组织与交互。一行都不碰数据归属——
// 卡、摘录、进度、语言、领域标签仍各挂各书，写库调用与 v48.14 之前逐字相同
// （setItemTitle / setItemLang / remove），顺序与文件夹走 SettingsStore app 层。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isImeComposing } from "../lib/ime";
import { libraryApi, lastReadDisplay, BOOK_LANGUAGES, type LibraryItem } from "../lib/library";
import type { PickedFile } from "../lib/importRouter";
import { eventBus } from "../lib/eventbus";
import type { LibraryCoverChanged } from "../lib/reader/pdf/coverContract";
import {
  EmptyShelfArt, IconAlert, IconArrowLeft, IconEllipsis, IconFolderPlus, IconImport,
  IconLayoutGrid, IconList, IconPencil, IconTrash,
} from "./icons";
import Dropdown from "./Dropdown";
import { useT } from "../lib/i18n";
// D248（T7）：书架来源标记（library.opened 的 origin 在 Reader 侧消费；这里只登记不读数据）
import { markOrigin } from "../lib/behavior/origin";
import { track } from "../lib/behavior/track";
import {
  createFolderWith, dayLabel, dissolveFolder, ensureOrder, folderAggregate, folderEntries, findFolder,
  folderOf, forgetItem, groupInto, itemProgress, loadShelf, moveAllOut, moveStep, renameFolder,
  saveShelf, saveViewPrefs, loadViewPrefs, moveRelativeTo, sortEntries, topEntries, ungroup, withCurrentArray,
  EMPTY_SHELF, pct,
  SHELF_DENSITIES, SHELF_SORTS,
  type ShelfDensity, type ShelfEntry, type ShelfFolder, type ShelfSort, type ShelfState, type ShelfViewMode,
} from "../lib/shelf";

// v45.1（用户反馈「封面偶尔加载失败」）：bookasset 协议注册现已提前（main.js），此处再兜底——
// 启动早期偶发请求失败时自动重试（至多 3 次，400ms 间隔）；仍失败则回落暖纸默认封面（v48.122/D167）。
const COVER_RETRY_MAX = 3;

/* v48.122 / D167：无封面默认封面「暖纸」——暖纸渐变底 + 居中书名（上方细规线）+ 有作者时底部署名。
   .book-card-title 类名保留（annotations/extract/marks/multiselect/d126/f49b 选择器锁定）。 */
function DefaultCover({ title, author }: { title: string; author?: string | null }) {
  return (
    <div className="default-cover">
      <p className="book-card-title">{title}</p>
      {author ? <p className="dc-author">{author}</p> : null}
    </div>
  );
}

/* 目录表无封面缩略的花押：CJK 取首字、拉丁取首字母大写（v48.122 / D167） */
function titleMonogram(title: string): string {
  return title.trim().charAt(0).toUpperCase();
}

function CoverImg({ url, title, author }: { url: string; title: string; author?: string | null }) {
  const [attempt, setAttempt] = useState(0);
  // D120-R2（MOTION-DESIGN-SPEC §10-R2）：封面解码淡入——解码完成（onLoad）前 is-loaded 不在场，
  // img 在 no-preference 环境下 opacity:0；成功后 150ms 淡入。失败回落暖纸封面（D167）不走此规则。
  const [loaded, setLoaded] = useState(false);
  const retry = useRef<number | undefined>(undefined);
  const clearRetry = () => {
    window.clearTimeout(retry.current);
    retry.current = undefined;
  };
  useLayoutEffect(() => clearRetry, []);
  if (attempt > COVER_RETRY_MAX) {
    return <DefaultCover title={title} author={author} />;
  }
  return (
    <img
      className={`cover-img${loaded ? " is-loaded" : ""}`}
      src={attempt > 0 ? `${url}${url.includes("?") ? "&" : "?"}r=${attempt}` : url}
      alt={title}
      onLoad={() => { clearRetry(); setLoaded(true); }}
      onError={() => {
        clearRetry();
        retry.current = window.setTimeout(() => setAttempt(a => a + 1), 400);
      }}
    />
  );
}

/* 卡内动作条菜单（书籍语言 / 归入文件夹 / 文件夹操作）的弹出位置。
   动作条压在封面底缘，所以默认向上开；但两个方向都不天然放得下——
   滚动容器顶边与吸顶工具条会切掉越界部分（目录表首行实测向上缺 178px，10 个语言选项一个都点不到，
   用户实测第 1 条），长列表最后一行的向下菜单同样会被容器底边切掉；横向同理：
   「把 N 本全部移回书架」这类宽菜单右缘对齐时，最左一列会整体越到容器外（实测左越 72px）。
   所以开菜单时按默认位置量一次，哪一侧放不下就翻到另一侧（都放不下时保留默认＝越界最少的那侧）。 */
function CardMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ down: false, left: false });
  useLayoutEffect(() => {
    const el = ref.current;
    const shelf = el?.closest<HTMLElement>(".bookshelf");
    const dd = el?.parentElement; // .dd：触发按钮的定位盒
    if (!el || !shelf || !dd) return;
    const area = shelf.getBoundingClientRect();
    const bar = shelf.querySelector<HTMLElement>(".shelf-bar");
    const safeTop = bar ? bar.getBoundingClientRect().bottom : area.top;
    const box = el.getBoundingClientRect();
    const w = box.width;
    const dr = dd.getBoundingClientRect();
    // 越界量（0 = 放得下）：上方还要躲开吸顶工具条，所以基准是工具条下沿而不是容器顶
    const overUp = Math.max(0, safeTop - box.top);
    const overDown = Math.max(0, dr.bottom + 4 + box.height - area.bottom);
    const overRightAnchored = Math.max(0, area.left - (dr.right - w)); // 默认「右缘对齐触发钮」的左侧越界
    const overLeftAnchored = Math.max(0, dr.left + w - area.right); // 改「左缘对齐」后的右侧越界
    setPlace({
      down: overUp > 0 && overDown < overUp,
      left: overRightAnchored > 0 && overLeftAnchored <= overRightAnchored,
    });
    // v48.117 / D162：deps 带 label——下钻式菜单（更多操作 → 语言/优先级/归组）同位换内容时
    // 组件只会 update 不会重挂，[] 依赖会让放置量测停在首层内容的高度上
  }, [label]);
  const { down, left } = place;
  return (
    <div
      ref={ref}
      className={`dd-menu dd-menu-${down ? "down" : "up"}${left ? " dd-menu-left" : ""}`}
      role="menu"
      aria-label={label}
      /* v48.117 / D162：菜单位于 .cap（图注点击靶＝打开书/进文件夹）内，必须整体挡冒泡——
         否则点任何菜单项都会顺手开书/进夹（旧 card-acts 由容器 stopBubble 承担，退役后改挂这里） */
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
}

interface Props {
  onOpenBook: (itemId: string) => void;
  /** 添加材料选单（v49.3 / D177）的两条出口，均由 App 级持模态：书架选单与全局快捷键 Ctrl+Alt+N（直达粘贴）共用 */
  onImportFiles: () => void;
  onPasteMaterial: () => void;
  /** v49.182 / D354：从系统文件管理器 / 桌面拖入书架的阅读材料（路径由 preload 隔离世界登记后交给 App） */
  onImportDropped: (files: PickedFile[]) => void;
  /** 顶栏「书架」被点击时自增（App 级）：已在书架时也用它退出文件夹回顶层（§5.4 三条出路之一） */
  topLevelSignal: number;
}

type MenuKind = "lang" | "group" | "folder" | "priority" | "more" | "add";
interface DragState { id: string; target: string | null; zone: "before" | "group" | "after" | null }

const ZONE_BEFORE = 0.28;
const ZONE_AFTER = 0.72;
const PAPERS_MAX = 3;
const DENSITY_CLASS: Record<ShelfDensity, string> = { sm: "dens-sm", md: "", lg: "dens-lg" };

/* v49.182 / D354：外部文件拖入的落点信息。只认 DataTransfer 里的 Files——书架内部拖拽
   （text/shelf-id）不带 Files，两者互不干扰。dragenter 阶段个别平台拿不到条目名，此时
   count=0，提示退回不带数量的版本。 */
function dragFileInfo(e: React.DragEvent): { count: number; names: string[] } | null {
  const dt = e.dataTransfer;
  if (!dt || !Array.from(dt.types || []).includes("Files")) return null;
  const names: string[] = [];
  for (const item of Array.from(dt.items || [])) {
    if (item.kind !== "file") continue;
    const f = item.getAsFile();
    if (f?.name) names.push(f.name);
  }
  return { count: names.length, names: names.slice(0, 5) };
}

type DragRect = { top: number; left: number; right: number; bottom: number };
type FileDragInfo = { count: number; names: string[]; rect: DragRect };

function sameDragInfo(a: FileDragInfo | null, b: FileDragInfo) {
  return !!a && a.count === b.count && a.names.length === b.names.length
    && a.names.every((n, i) => n === b.names[i])
    && a.rect.top === b.rect.top && a.rect.left === b.rect.left
    && a.rect.right === b.rect.right && a.rect.bottom === b.rect.bottom;
}

/* 模块级缓存（stale-while-revalidate）：书架在切页时会被卸载重挂，若每次都从空态起步，
   首帧会闪出「书架还是空的」。缓存上次的数据让重挂载首帧即带内容，后台再静默刷新。 */
const shelfCache: {
  items: LibraryItem[] | null;
  shelf: ShelfState | null;
  prefs: { mode: ShelfViewMode; density: ShelfDensity; sort: ShelfSort } | null;
} = { items: null, shelf: null, prefs: null };

const coverRuntime = { seq: 0, byId: new Map<string, LibraryCoverChanged & { revision: number }>() };
function coverAssetUrl(item: LibraryItem): string {
  const change = coverRuntime.byId.get(item.id);
  const version = change && change.cover === item.cover ? `?v=${change.hash}-${change.revision}` : "";
  return `bookasset://${item.id}/${item.cover}${version}`;
}

function patchCover(items: LibraryItem[], change: LibraryCoverChanged): LibraryItem[] {
  const index = items.findIndex(item => item.id === change.itemId);
  if (index < 0) return items;
  const next = items.slice();
  next[index] = { ...items[index], cover: change.cover };
  return next;
}

eventBus.on("library/cover-changed", payload => {
  const change = payload as LibraryCoverChanged;
  coverRuntime.byId.set(change.itemId, { ...change, revision: ++coverRuntime.seq });
  if (shelfCache.items) shelfCache.items = patchCover(shelfCache.items, change);
});

export default function Bookshelf({ onOpenBook, onImportFiles, onPasteMaterial, onImportDropped, topLevelSignal }: Props) {
  const T = useT();
  /** D248：书架点开先登记 shelf 来源（Reader 打开时消费；一次消费、3s 过期） */
  const openFromShelf = useCallback((itemId: string) => {
    markOrigin({ window: "main", entityType: "library_item", entityId: itemId }, "shelf");
    onOpenBook(itemId);
  }, [onOpenBook]);
  const [items, setItems] = useState<LibraryItem[]>(shelfCache.items ?? []);
  const [shelf, setShelf] = useState<ShelfState>(shelfCache.shelf ?? EMPTY_SHELF);
  // 数据是否已就绪：有缓存＝立刻就绪；冷启动＝等首次加载完成，期间不渲染空态
  const [dataReady, setDataReady] = useState(shelfCache.items !== null && shelfCache.shelf !== null);
  const [sort, setSort] = useState<ShelfSort>(shelfCache.prefs?.sort ?? "manual");
  const [mode, setMode] = useState<ShelfViewMode>(shelfCache.prefs?.mode ?? "wall");
  const [density, setDensity] = useState<ShelfDensity>(shelfCache.prefs?.density ?? "md");
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  // field="author"：同一输入框复用于编辑作者（D121 §1.1；空=未知）
  // initialValue：输入框非受控，这里只是挂载时的初始文本与改名目标（D336），不代表正在编辑的值
  const [renaming, setRenaming] = useState<{ id: string; initialValue: string; field?: "author" } | null>(null);
  // v49.167 / D337：本次改名已结束（提交或 Esc 取消）的那个 renaming 对象。Esc/Enter 卸载输入框时浏览器
  // 可能再补发一次 blur，onBlur 闭包里仍是旧 renaming → 已取消的文字被存、或同一次改名提交两次。按对象身份只认一次。
  const renameSettledRef = useRef<object | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; kind: MenuKind } | null>(null);
  // 添加材料选单的触发钮（D177）：选单项点击先把焦点归还触发钮再开模态——
  // menu 关闭语义（焦点回触发点）+ dialogA11y「归还触发元素」契约在两步入口下都成立
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  // v49.182 / D354：外部文件拖入态（与卡片重排 drag 完全分离）。depth 用计数器抵消子元素
  // 反复 dragenter/dragleave，避免提示层闪烁。
  const [fileDrag, setFileDrag] = useState<FileDragInfo | null>(null);
  const fileDragDepth = useRef(0);
  const fileDragHideTimer = useRef<number | null>(null);
  const shelfRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  // 原生拖拽结束后浏览器不重判 :hover（拖动期间 hover 不更新）→ 被拖那张卡会顶着起手那一刻的
  // hover 状态，动作条留在屏上直到下一次真实鼠标移动。这段时间里 hover 是「假」的，先按下不表，
  // 收到第一次真实 mousemove（浏览器此时已重判过 hover）再交还给它。
  const [hoverFrozen, setHoverFrozen] = useState(false);
  useEffect(() => {
    if (!hoverFrozen) return;
    const thaw = () => setHoverFrozen(false);
    document.addEventListener("mousemove", thaw, { once: true });
    return () => document.removeEventListener("mousemove", thaw);
  }, [hoverFrozen]);
  const [error, setError] = useState<string | null>(null);
  // v48.18 / D54：视图/密度/排序是组件内状态，进出阅读器会重挂载 → 必须落 SettingsStore
  const [prefsReady, setPrefsReady] = useState(shelfCache.prefs !== null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;

  const manual = sort === "manual";

  /* v48.18 / D54：视图 / 密度 / 排序的记忆
     这三个是组件内状态，而 Bookshelf 会在「进阅读器 → 回书架」时重挂载，
     所以不持久化就会每次被打回封面墙（用户实测的第 5 条）。
     写入不在首帧发生：否则挂载时那份默认值会把刚从磁盘读回来的存档盖掉。 */
  useEffect(() => {
    void loadViewPrefs().then((p) => {
      setMode(p.mode);
      setDensity(p.density);
      setSort(p.sort);
      shelfCache.prefs = { mode: p.mode, density: p.density, sort: p.sort };
      setPrefsReady(true);
    });
  }, []);
  useEffect(() => {
    if (!prefsReady) return;
    shelfCache.prefs = { mode, density, sort };
    saveViewPrefs({ mode, density, sort });
  }, [prefsReady, mode, density, sort]);

  /* 新入库的材料插到队首并高亮 1.2s（避免"导入完找不到"，§5.4）。
     首帧不算新增——否则开机就整墙闪一遍。 */
  const prevIds = useRef<Set<string> | null>(null);
  const refreshRequest = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++refreshRequest.current;
    const revision = coverRuntime.seq;
    const rows = await libraryApi.list();
    if (request !== refreshRequest.current) return;
    const list = rows.map(item => {
      const change = coverRuntime.byId.get(item.id);
      return change && change.revision > revision && item.cover !== change.cover ? { ...item, cover: change.cover } : item;
    });
    const ids = new Set(list.map((i) => i.id));
    const added = prevIds.current ? list.filter((i) => !prevIds.current!.has(i.id)) : [];
    prevIds.current = ids;
    shelfCache.items = list;
    setItems(list);
    if (added.length) {
      const id = added[0].id; // listItems() 按 created_at DESC，added[0] 就是最新那本
      setFreshId(id);
      window.setTimeout(() => setFreshId((f) => (f === id ? null : f)), 1200);
    }
    setShelf((prev) => {
      const next = ensureOrder(prev, list.map((i) => i.id));
      if (next !== prev) saveShelf(next);
      shelfCache.shelf = next;
      return next;
    });
  }, []);

  useEffect(() => {
    let mounted = true;
    const offCover = eventBus.on("library/cover-changed", payload => {
      setItems(items => patchCover(items, payload as LibraryCoverChanged));
    });
    void (async () => {
      const loadedShelf = await loadShelf();
      if (!mounted) return;
      shelfCache.shelf = loadedShelf;
      setShelf(loadedShelf);
      await refresh();
      if (mounted) setDataReady(true);
    })();
    const offLibrary = eventBus.on("library/changed", refresh);
    return () => { mounted = false; refreshRequest.current++; offCover(); offLibrary(); };
  }, [refresh]);

  /* D120-R2（MOTION-DESIGN-SPEC §10-R2）：书架入场标记。
     触发＝挂载后 items 由空→非空的**首个渲染周期**——首屏数据到达与他页切回（新挂载周期）两条路径都覆盖。
     enterArmed 保证组件生命周期内只武装一次：此后的 refresh 回灌 / 排序 / 密度 / 视图切换
     都在无 shelf-enter 容器下渲染，自然不播；700ms（200 + 8×30 + 余量）后清除标记，
     防无关重渲染里的新建节点误播（§10-R2）。定时器随 effect 清理，卸载 / StrictMode 双挂载安全。
     文件夹进出（openFolderId 无持久化回填）变化时主动终止未完序列——§10-R2 排除项；
     视图/排序不监听：loadViewPrefs 的异步回填可能晚于 items 到达，会误杀首屏入场（700ms 余量兜底）。 */
  const [shelfEnter, setShelfEnter] = useState(false);
  const enterArmed = useRef(false);
  useEffect(() => {
    if (enterArmed.current || items.length === 0) return;
    enterArmed.current = true;
    setShelfEnter(true);
  }, [items]);
  useEffect(() => {
    if (!shelfEnter) return;
    const t = window.setTimeout(() => setShelfEnter(false), 700);
    return () => window.clearTimeout(t);
  }, [shelfEnter]);
  useEffect(() => {
    setShelfEnter(false);
  }, [openFolderId]);

  /* 顶栏「书架」点击 → 退出文件夹（首次挂载不触发，否则会打断刚进来的状态恢复） */
  const firstSignal = useRef(topLevelSignal);
  useEffect(() => {
    if (firstSignal.current === topLevelSignal) return;
    firstSignal.current = topLevelSignal;
    setOpenFolderId(null);
  }, [topLevelSignal]);

  /* Esc：先收菜单，再退文件夹（§5.4 三条出路之一） */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return; // 组字中的 Esc 属于输入法（取消组字），不收菜单
      if (e.key !== "Escape") return;
      if (menu) { setMenu(null); return; }
      if (openFolderId) { setOpenFolderId(null); setDrag(null); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu, openFolderId]);

  /* 点外面收菜单 */
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".dd")) setMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menu]);

  const entries = useMemo<ShelfEntry[]>(() => {
    const base = openFolderId ? folderEntries(shelf, items, openFolderId) : topEntries(shelf, items);
    return sortEntries(shelf, items, base, sort);
  }, [shelf, items, openFolderId, sort]);

  const bookCount = entries.filter((e) => e.kind === "book").length;
  const folderCount = entries.length - bookCount;
  const openFolder = openFolderId ? findFolder(shelf, openFolderId) : null;

  const commit = useCallback((next: ShelfState) => {
    setShelf(next);
    saveShelf(next);
  }, []);

  /* ---------------- 写库（与 v48.14 行为逐字相同，只是入口从 overlay 搬进动作条） ---------------- */

  async function confirmDelete(id: string, title: string) {
    setPendingDelete(null);
    setError(null);
    try {
      await libraryApi.remove(id);
      setShelf((prev) => {
        const next = forgetItem(prev, id);
        saveShelf(next);
        return next;
      });
      eventBus.emit("library/changed");
    } catch (err) {
      setError(T("删除《{title}》失败：{msg}", { title, msg: err instanceof Error ? err.message : String(err) }));
    }
  }

  // v38（D35）：书籍语言属性——查词语言路由的书籍级信号；改完即落库并刷新本地列表
  async function handleSetLang(id: string, lang: string) {
    setMenu(null);
    setError(null);
    try {
      await libraryApi.setItemLang(id, lang);
      setItems((prev) => prev.map((it) => (it.id === id ? { ...it, lang } : it)));
    } catch (err) {
      setError(T("设置语言失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }));
    }
  }

  // v48.22（D58 §6.8-2）：书级默认优先级——新建摘录继承；**继承型摘录实时跟随**（用户单条改过的 'user' 不动）
  async function handleSetPriority(id: string, priority: number) {
    setMenu(null);
    setError(null);
    try {
      const r = await libraryApi.setPriority(id, priority);
      if (!r?.ok) throw new Error(T("设置失败"));
      setItems((prev) => prev.map((it) => (it.id === id ? { ...it, priority } : it)));
    } catch (err) {
      setError(T("设置优先级失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }));
    }
  }

  // v49.166 / D336：键盘提交/取消后把焦点还给这一条（目录表长列表里不丢键盘位置）。
  // 只在 Enter / Esc 时用：点击别处失焦时焦点应留在用户点的控件上，不能抢回来。
  const restoreEntryFocus = (id: string) => {
    requestAnimationFrame(() => {
      listRef.current
        ?.querySelector<HTMLElement>(`[data-entry="${id}"] .t-open, [data-entry="${id}"] .cap`)
        ?.focus();
    });
  };

  // v49.166 / D336：提交值由输入框当场给出（输入框非受控）——组字期间不再逐键回写书架 state
  async function commitRename(raw: string, opts?: { focusBack?: boolean }) {
    const cur = renaming;
    if (!cur || renameSettledRef.current === cur) return;
    renameSettledRef.current = cur;
    setRenaming(null);
    if (opts?.focusBack) restoreEntryFocus(cur.id);
    const next = raw.trim();
    if (cur.field === "author") {
      const it = items.find((x) => x.id === cur.id);
      if (!it || next === (it.author ?? "")) return;
      setError(null);
      try {
        await libraryApi.setItemAuthor(cur.id, next);
        eventBus.emit("library/changed");
      } catch (err) {
        setError(T("修改作者失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }
    if (!next) return;
    if (findFolder(shelf, cur.id)) {
      if (next !== findFolder(shelf, cur.id)!.name) commit(renameFolder(shelf, cur.id, next));
      return;
    }
    const item = items.find((it) => it.id === cur.id);
    if (!item || next === item.title) return;
    setError(null);
    try {
      await libraryApi.setItemTitle(cur.id, next);
      eventBus.emit("library/changed");
    } catch (err) {
      setError(T("改名失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }));
    }
  }

  /* ---------------- 顺序与归组 ---------------- */

  // 落点方位必须传进来：只画 zone-after 的高亮却不执行「之后插入」，用户看到的就是拖不动
  const reorderTo = (id: string, targetId: string, side: "before" | "after") => {
    const arr = currentArr();
    const next = moveRelativeTo(arr, id, targetId, side);
    if (next !== arr) commit(withCurrentArray(shelf, openFolderId, next));
  };
  const step = (id: string, dir: -1 | 1) => {
    const arr = currentArr();
    const next = moveStep(arr, id, dir);
    if (next !== arr) commit(withCurrentArray(shelf, openFolderId, next));
  };
  const currentArr = () => (openFolderId ? findFolder(shelf, openFolderId)?.items || [] : shelf.order);

  const group = (sourceId: string, targetId: string) => {
    const res = groupInto(shelf, sourceId, targetId, openFolderId);
    if (res.refused) { setError(res.refused); return; }
    commit(res.state);
    if (res.renameId) setRenaming({ id: res.renameId, initialValue: findFolder(res.state, res.renameId)?.name || "" });
  };
  const createFolder = (bookId: string) => {
    const { state, folderId } = createFolderWith(shelf, bookId);
    commit(state);
    setMenu(null);
    setRenaming({ id: folderId, initialValue: findFolder(state, folderId)?.name || "" });
  };
  const leaveFolder = (bookId: string) => {
    setMenu(null);
    commit(ungroup(shelf, bookId));
  };
  const openInto = (folderId: string) => { setMenu(null); setDrag(null); setOpenFolderId(folderId); };
  const backToTop = () => { setOpenFolderId(null); setDrag(null); };

  /* v49.182 / D354：preload 在真实 drop 后把文件描述发过来（路径只在隔离世界可得）。
     拖入提示层在松手 / 离开时已收起，这里只负责交给 App 级导入模态。 */
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { __nutation?: string; files?: { name?: string; path?: string }[] } | null;
      if (!data || data.__nutation !== "files-dropped" || !Array.isArray(data.files)) return;
      const picked: PickedFile[] = data.files
        .filter((f) => !!f?.path)
        .map((f) => ({ name: f.name || "", path: f.path as string }));
      if (picked.length) {
        onImportDropped(picked);
      } else if (data.files.length > 0) {
        // 虚拟来源（浏览器图片、邮件附件等）拿不到本地路径——给出可见反馈而非静默无反应
        setError(T("无法读取拖入的文件，请从系统文件管理器拖入本地文件"));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onImportDropped, T]);

  /* 外部拖拽在窗口外交接 / Esc 取消时不一定派发 dragleave，失焦即清提示层 */
  useEffect(() => {
    if (!fileDrag) return;
    const reset = () => {
      if (fileDragHideTimer.current !== null) {
        window.clearTimeout(fileDragHideTimer.current);
        fileDragHideTimer.current = null;
      }
      fileDragDepth.current = 0;
      setFileDrag(null);
    };
    window.addEventListener("blur", reset);
    return () => window.removeEventListener("blur", reset);
  }, [fileDrag]);
  useEffect(() => () => {
    if (fileDragHideTimer.current !== null) window.clearTimeout(fileDragHideTimer.current);
  }, []);

  /* ---------------- 拖拽：三区落点 ---------------- */

  const zoneOf = (el: HTMLElement, clientX: number): "before" | "group" | "after" => {
    const r = el.getBoundingClientRect();
    // 文件夹内不建子文件夹（一层为限）→ 中央也当重排处理，左右各半
    if (openFolderId) return clientX < r.left + r.width / 2 ? "before" : "after";
    const t = (clientX - r.left) / r.width;
    return t < ZONE_BEFORE ? "before" : t > ZONE_AFTER ? "after" : "group";
  };
  const onItemDragOver = (id: string) => (e: React.DragEvent) => {
    const d = dragRef.current;
    if (!d || !manual || d.id === id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const zone = zoneOf(e.currentTarget as HTMLElement, e.clientX);
    if (d.target !== id || d.zone !== zone) setDrag({ ...d, target: id, zone });
  };
  const onItemDrop = (id: string) => (e: React.DragEvent) => {
    e.preventDefault();
    const d = dragRef.current;
    setDrag(null);
    if (!d || d.id === id) return;
    if (d.zone === "group") group(d.id, id);
    else reorderTo(d.id, id, d.zone === "after" ? "after" : "before");
  };

  /* 条目之间的空白（列间距 / 行间距 / 网格四周内边距）也是落点（v48.20 / D56，用户实测第 2 条）。
     这些位置的命中目标是网格容器本身，而容器原先没有任何拖拽处理器 → dragover 不被 preventDefault，
     浏览器判定「此处不可放」→ 指针变禁止图标、松开也根本不产生 drop。
     落点取最近的一格（中心距）再按指针在它左/右半判前后，与卡内两区同序、与刚才看到的高亮一致；
     只处理落在容器**本身**上的那一层，卡/行内的落点仍归各自的处理器。 */
  const nearestEntry = (clientX: number, clientY: number) => {
    let best: { id: string; cx: number; d: number } | null = null;
    for (const el of listRef.current?.querySelectorAll<HTMLElement>("[data-entry]") || []) {
      const r = (el.querySelector(".shelf-face") ?? el).getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const d = Math.hypot(clientX - cx, clientY - (r.top + r.height / 2));
      if (!best || d < best.d) best = { id: el.dataset.entry!, cx, d };
    }
    return best;
  };
  const onGridDragOver = (e: React.DragEvent) => {
    const d = dragRef.current;
    if (!d || !manual || e.target !== e.currentTarget) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const near = nearestEntry(e.clientX, e.clientY);
    if (!near || near.id === d.id) return;
    const zone = e.clientX < near.cx ? "before" : "after";
    if (d.target !== near.id || d.zone !== zone) setDrag({ ...d, target: near.id, zone });
  };
  const onGridDrop = (e: React.DragEvent) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    const d = dragRef.current;
    setDrag(null);
    // 落在空白处时 target 由上一次 dragover 定下；没路过任何一格就松开 = 原地不动
    if (!d?.target || !d.zone || d.target === d.id) return;
    if (d.zone === "group") group(d.id, d.target);
    else reorderTo(d.id, d.target, d.zone === "after" ? "after" : "before");
  };
  /* v49.182 / D354：外部文件拖入——只做「看得见」的落点反馈；真正导入由 preload 在 drop 后
     发来的 files-dropped 消息触发（真实路径只在隔离世界可得）。 */
  const cancelFileDragHide = () => {
    if (fileDragHideTimer.current !== null) {
      window.clearTimeout(fileDragHideTimer.current);
      fileDragHideTimer.current = null;
    }
  };
  /* 虚线框只框住书架内容区：顶边取吸顶工具条下缘（工具条在窄窗口会换行，不能写死 56px），
     其余三边贴书架可见盒。fixed 是视口坐标，所以右/下换算成视口余量。 */
  const withFileDragRect = (info: { count: number; names: string[] }): FileDragInfo | null => {
    const shelf = shelfRef.current?.getBoundingClientRect();
    if (!shelf) return null;
    const bar = barRef.current?.getBoundingClientRect();
    return {
      ...info,
      rect: {
        top: Math.max(shelf.top, bar ? bar.bottom : shelf.top),
        left: shelf.left,
        right: Math.max(0, window.innerWidth - shelf.right),
        bottom: Math.max(0, window.innerHeight - shelf.bottom),
      },
    };
  };
  const onFileDragEnter = (e: React.DragEvent) => {
    const info = dragFileInfo(e);
    if (!info) return;
    const next = withFileDragRect(info);
    if (!next) return;
    e.preventDefault();
    cancelFileDragHide();
    fileDragDepth.current += 1;
    setFileDrag((cur) => (sameDragInfo(cur, next) ? cur : next));
  };
  const onFileDragOver = (e: React.DragEvent) => {
    const info = dragFileInfo(e);
    if (!info) return;
    const next = withFileDragRect(info);
    if (!next) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    cancelFileDragHide();
    setFileDrag((cur) => (sameDragInfo(cur, next) ? cur : next));
  };
  const onFileDragLeave = (e: React.DragEvent) => {
    if (fileDragDepth.current === 0) return;
    e.preventDefault();
    fileDragDepth.current = Math.max(0, fileDragDepth.current - 1);
    if (fileDragDepth.current > 0) return;
    // 子元素之间切换时 enter / leave 的派发顺序不保证——延迟一帧再收，避免提示层闪烁
    cancelFileDragHide();
    fileDragHideTimer.current = window.setTimeout(() => {
      fileDragHideTimer.current = null;
      fileDragDepth.current = 0;
      setFileDrag(null);
    }, 80);
  };
  const onFileDrop = (e: React.DragEvent) => {
    if (!dragFileInfo(e)) return;
    e.preventDefault();
    cancelFileDragHide();
    fileDragDepth.current = 0;
    setFileDrag(null);
  };

  const itemProps = (entry: ShelfEntry) => {
    // v49.179 / D349：改名输入框在可拖条目内，Chromium 会把「在框内拖选文字」升级成祖先拖拽
    // （输入框不是原生豁免），选区被压掉、整卡被拖走；已有选区时 dragstart 还会从 input 冒泡上来。
    // 改名态直接退出拖拽源，并让来自文本控件的 dragstart 不进入卡片拖拽状态。
    const editing = renaming?.id === entry.id;
    return {
      draggable: manual && !editing,
      onDragStart: (e: React.DragEvent) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest?.("input, textarea") || target?.isContentEditable) return;
        if (!manual || editing) { e.preventDefault(); return; }
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/shelf-id", entry.id);
        setDrag({ id: entry.id, target: null, zone: null });
      },
      onDragOver: onItemDragOver(entry.id),
      onDrop: onItemDrop(entry.id),
      onDragEnd: () => { setDrag(null); setHoverFrozen(true); },
    };
  };
  const zoneClass = (id: string) =>
    drag && drag.id !== id && drag.target === id && drag.zone
      ? ` zone-${drag.zone}`
      : "";

  /* ---------------- 卡片键盘：Enter 打开 / Alt+方向键逐格移动 ---------------- */

  // 拆开两件事：Enter/Space 只有**非原生**可激活元素（.book-card / .cap 是 div[role=button]）要手写；
  // 目录表的封面缩略与书名都是真 <button>，浏览器把 Enter/Space 变成原生 click——封面按钮冒泡到格子的
  // onClick 打开，书名按钮在自身处理器里阻止冒泡并进入改名（D336）。所以目录表这里只挂「重排」这半截。
  const onReorderKeyDown = (entry: ShelfEntry) => (e: React.KeyboardEvent) => {
    if (!e.altKey) return;
    const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : null;
    if (dir === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (!manual) { setError(T("拖拽与逐格移动仅在「手动顺序」下可用")); return; }
    step(entry.id, dir);
    // 重排后焦点跟着这一条走（否则列表重渲染把焦点丢回 body，连按不动），并留在**同一枚按钮**上
    //（.t-cov 是新增的行首停靠点，别把人挪到书名按钮）。原先这里硬查 `.book-card`——目录表里没有它，
    // 于是**目录表视图的 Alt+方向键一直连按不了**（v48.18 修）。
    const stay = (e.currentTarget as HTMLElement).classList.contains("t-cov") ? ".t-cov" : ".t-open";
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-entry="${entry.id}"] .book-card, [data-entry="${entry.id}"] ${stay}`)?.focus();
    });
  };
  const onCardKeyDown = (entry: ShelfEntry) => (e: React.KeyboardEvent) => {
    if (isImeComposing(e)) return; // 组字中的 Enter/空格属于输入法
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (entry.kind === "folder") openInto(entry.id);
      else openFromShelf(entry.id);
      return;
    }
    onReorderKeyDown(entry)(e);
  };

  /* ---------------- 渲染片段 ---------------- */

  const metaLine = (parts: (string | null)[]) => (
    <p className="cap-meta mono">
      {parts.filter(Boolean).map((t, i) => (
        <span key={i} style={{ display: "contents" }}>
          {i > 0 && <span className="sep" />}
          {t}
        </span>
      ))}
    </p>
  );

  /* v49.165 / D335：就地改名输入框——封面墙图注与目录表标题列共用同一份行为
     （Enter/失焦保存、Esc 取消、组字中不提交）。目录表的铅笔此前只写 renaming 状态，
     却没有任何节点渲染输入框 → 点了没反应（封面墙正常）。
     v49.166 / D336：改为**非受控**（defaultValue + 提交时读取当前值）。此前每敲一个键都
     setRenaming → 整个书架（全部书卡 / 表格行）重渲染，输入法每次组字都要等这一帧：
     隔离库 300 本实测目录表 ≈29ms/键、封面墙 ≈18ms/键，即用户感到的「输入法特别卡顿」。
     现在击键只改输入框自己的文本，书架零重渲染。 */
  const renameInput = (entry: ShelfEntry, cur: { id: string; initialValue: string; field?: "author" }) => (
    <input
      /* v49.167 / D337：非受控输入框的 defaultValue 只在挂载时生效——改名目标（条目/字段）一变就必须重挂，
         否则 React 复用同一节点会留着上一次的文字（如同一本书从改书名直接切到改作者）。 */
      key={`${cur.id}:${cur.field ?? "title"}`}
      className="cap-input"
      autoFocus
      defaultValue={cur.initialValue}
      title={cur.field === "author" ? T("作者（留空=未知），回车保存，Esc 取消") : T("回车保存，Esc 取消")}
      aria-label={cur.field === "author" ? T("修改作者") : entry.kind === "folder" ? T("修改文件夹名") : T("修改书名")}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => void commitRename(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (isImeComposing(e)) return; // 组字中的 Enter/Esc 属于输入法（确认/取消候选词）
        if (e.key === "Enter") { e.preventDefault(); void commitRename(e.currentTarget.value, { focusBack: true }); }
        else if (e.key === "Escape") { e.preventDefault(); renameSettledRef.current = cur; setRenaming(null); restoreEntryFocus(entry.id); }
        e.stopPropagation();
      }}
    />
  );

  /* v48.117 / D162：图注两行——①名称行（名称 + 右端 ⋯ 更多按钮）②meta 行。
     名称单行截断（书籍 JS 截 12 字 + …、文件夹 CSS ellipsis），title 属性恒存全名；
     点击名称就地改名（cap-input，Enter/失焦保存、Esc 取消）；操作全部收拢进 ⋯ 菜单（D162） */
  const caption = (entry: ShelfEntry, title: string, meta: (string | null)[]) => {
    const isFolder = entry.kind === "folder";
    const menuKind: MenuKind = isFolder ? "folder" : "more";
    // v48.117 / D162：菜单归属按 id 判（不限根层）——下钻（lang/priority/group）时菜单仍要挂在这张卡上
    const menuOpen = menu?.id === entry.id;
    const display = !isFolder && title.length > 12 ? `${title.slice(0, 12)}…` : title;
    return (
      <>
        <div className="cap-row">
          {renaming?.id === entry.id ? renameInput(entry, renaming) : (
            <p
              className="cap-title"
              title={title}
              onClick={(e) => { e.stopPropagation(); setRenaming({ id: entry.id, initialValue: title }); }}
            >
              {display}
            </p>
          )}
          <span className="dd cap-more">
            <button
              type="button"
              className="cap-more-btn"
              title={isFolder ? T("文件夹操作") : T("更多操作")}
              aria-label={isFolder ? T("文件夹操作") : T("更多操作")}
              aria-haspopup="true"
              onClick={(e) => { e.stopPropagation(); setMenu(menuOpen ? null : { id: entry.id, kind: menuKind }); }}
            >
              <IconEllipsis />
            </button>
            {menuOpen && (entry.kind === "folder"
              ? menu.kind === "folder" ? folderMenu(entry.folder) : null
              : menu.kind === "more" ? moreMenu(entry)
              : menu.kind === "lang" ? langMenu(entry.item, entry.id)
              : menu.kind === "priority" ? priorityMenu(entry.item, entry.id)
              : menu.kind === "group" ? groupMenu(entry, entry.id)
              : null)}
          </span>
        </div>
        {metaLine(meta)}
      </>
    );
  };

  // v48.117 / D162：下钻式子菜单的返回项（回到「更多操作」根菜单）
  const backToMore = (id: string) => (
    <button type="button" role="menuitem" className="dd-item dd-back" key="back"
      onClick={() => setMenu({ id, kind: "more" })}>
      {T("‹ 更多操作")}
    </button>
  );

  const langMenu = (item: LibraryItem, backId?: string) => (
    <CardMenu label={T("书籍语言")}>
      {backId && backToMore(backId)}
      {BOOK_LANGUAGES.map((l) => (
        <button
          key={l.value || "unknown"}
          type="button"
          role="menuitemradio"
          aria-checked={(item.lang ?? "") === l.value}
          className={`dd-item${(item.lang ?? "") === l.value ? " dd-item-on" : ""}`}
          onClick={() => void handleSetLang(item.id, l.value)}
        >
          {l.label}
        </button>
      ))}
    </CardMenu>
  );

  // v48.22（D58 §6.8-2）：书级默认优先级（新建摘录继承；继承型摘录实时跟随）
  const priorityMenu = (item: LibraryItem, backId?: string) => (
    <CardMenu label={T("优先级")}>
      {backId && backToMore(backId)}
      {[10, 30, 50, 70, 90].map((p) => (
        <button
          key={p}
          type="button"
          role="menuitemradio"
          aria-checked={(item.priority ?? 50) === p}
          className={`dd-item${(item.priority ?? 50) === p ? " dd-item-on" : ""}`}
          onClick={() => void handleSetPriority(item.id, p)}
        >
          {T("优先级 {n}", { n: p })}
        </button>
      ))}
      <div className="dd-note">{T("数字越大越优先推送。新建摘录继承此书优先级；书里已摘录的条目（未被单条改过）会同步跟随。")}</div>
    </CardMenu>
  );

  const groupMenu = (entry: ShelfEntry, backId?: string) => {
    const inFolder = entry.kind === "book" ? folderOf(shelf, entry.id) : null;
    return (
      <CardMenu label={T("归入文件夹")}>
        {backId && backToMore(backId)}
        {entry.kind === "book" && (
          <button type="button" role="menuitem" className="dd-item" onClick={() => createFolder(entry.id)}>
            {T("新建文件夹并放入")}
          </button>
        )}
        {shelf.folders.map((f) => (
          <button
            key={f.id}
            type="button"
            role="menuitemradio"
            aria-checked={!!inFolder && inFolder.id === f.id}
            className={`dd-item${inFolder?.id === f.id ? " dd-item-on" : ""}`}
            onClick={() => { setMenu(null); if (entry.kind === "book") group(entry.id, f.id); }}
          >
            {f.name}<span className="n"> {f.items.length}</span>
          </button>
        ))}
        {inFolder && (
          <button type="button" role="menuitem" className="dd-item" onClick={() => leaveFolder(entry.id)}>
            {T("移出「{name}」", { name: inFolder.name })}
          </button>
        )}
      </CardMenu>
    );
  };

  const folderMenu = (f: ShelfFolder) => (
    <CardMenu label={T("文件夹操作")}>
      {/* v48.117 / D162：重命名主路径是点名称（键盘等价保留菜单项）；无删除——解散不删书记录 */}
      <button type="button" role="menuitem" className="dd-item"
        onClick={() => { setMenu(null); setRenaming({ id: f.id, initialValue: f.name }); }}>
        {T("重命名")}
      </button>
      <button type="button" role="menuitem" className="dd-item" onClick={() => { setMenu(null); commit(moveAllOut(shelf, f.id)); }}>
        {T("把 {n} 本全部移回书架", { n: f.items.length })}
      </button>
      <button type="button" role="menuitem" className="dd-item" onClick={() => { setMenu(null); commit(dissolveFolder(shelf, f.id)); }}>
        {T("解散文件夹（不删书记录）")}
      </button>
    </CardMenu>
  );

  /* v48.117 / D162：书籍 ⋯ 根菜单——除重命名走「点名称就地改」外的全部操作收拢于此；
     语言/优先级/归组为下钻式（点入同位换内容）。重命名留菜单项作键盘等价路径 */
  const moreMenu = (entry: ShelfEntry) => {
    if (entry.kind !== "book") return null; // 类型收窄：只在书籍卡上被调用
    const item = entry.item;
    return (
      <CardMenu label={T("更多操作")}>
        <button type="button" role="menuitem" className="dd-item" aria-label={T("重命名")}
          onClick={() => { setMenu(null); setRenaming({ id: entry.id, initialValue: item.title }); }}>
          {T("重命名")}
        </button>
        <button type="button" role="menuitem" className="dd-item" aria-label={T("作者")}
          title={item.author ? T("作者：{name}（点击修改）", { name: item.author }) : T("设置作者（留空=未知）")}
          onClick={() => { setMenu(null); setRenaming({ id: entry.id, initialValue: item.author ?? "", field: "author" }); }}>
          {item.author ? T("设置作者：{name}", { name: item.author }) : T("设置作者")}
        </button>
        <button type="button" role="menuitem" className="dd-item" aria-label={T("书籍语言")}
          onClick={() => setMenu({ id: entry.id, kind: "lang" })}>
          {T("书籍语言")}
        </button>
        <button type="button" role="menuitem" className="dd-item" aria-label={T("优先级")} data-book-priority
          onClick={() => setMenu({ id: entry.id, kind: "priority" })}>
          {T("优先级")}
        </button>
        <button type="button" role="menuitem" className="dd-item" aria-label={T("归入文件夹")}
          onClick={() => setMenu({ id: entry.id, kind: "group" })}>
          {T("归入文件夹")}
        </button>
        <button type="button" role="menuitem" className="dd-item dd-item-danger" aria-label={T("删除")}
          onClick={() => { setError(null); setMenu(null); setPendingDelete(item.id); }}>
          {T("删除…")}
        </button>
      </CardMenu>
    );
  };

  const confirmBox = (id: string, title: string) => (
    <div className="book-card-confirm" onClick={(e) => e.stopPropagation()}>
      <span className="book-card-confirm-title">{T("确定删除《{title}》吗？", { title })}</span>
      <div className="book-card-confirm-actions">
        <button className="btn btn-danger btn-sm" onClick={() => void confirmDelete(id, title)}>
          {T("确认删除")}
        </button>
        {/* 焦点落在「取消」而不是「确认删除」：一次误按 Enter 不该删书（D50） */}
        <button className="btn btn-outline btn-sm" autoFocus onClick={() => setPendingDelete(null)}>
          {T("取消")}
        </button>
      </div>
    </div>
  );

  /* v48.117 / D162：card-acts 动作条整体退役——书籍与文件夹的操作全部收进图注名称行的 ⋯ 菜单
     （见 caption / moreMenu / folderMenu），删除确认框仍就地压卡。 */

  const bookFace = (item: LibraryItem) =>
    item.cover ? (
      <CoverImg key={coverAssetUrl(item)} url={coverAssetUrl(item)} title={item.title} author={item.author} />
    ) : (
      <DefaultCover title={item.title} author={item.author} />
    );

  // index：视觉阅读序（先行后列＝entries 渲染序），供入场 stagger 的 --i（clamp 到 0-7 共 8 档，§3.6 预算）
  const wallCard = (entry: ShelfEntry, index: number) => {
    const isFolder = entry.kind === "folder";
    const title = isFolder ? entry.folder.name : entry.item.title;
    const agg = isFolder ? folderAggregate(items, entry.folder) : null;
    // v48.115 / D161 第三轮：文件夹不显示任何进度信息（用户指令）——无均值
    const progress = isFolder ? 0 : itemProgress(entry.item);
    const members = isFolder ? entry.folder.items.map((id) => items.find((i) => i.id === id)).filter(Boolean) as LibraryItem[] : [];
    return (
      <div
        key={entry.id}
        data-entry={entry.id}
        className={`shelf-item${zoneClass(entry.id)}${drag?.id === entry.id ? " is-dragging" : ""}${freshId === entry.id ? " is-fresh" : ""}`}
        style={{ "--i": String(Math.min(index, 7)) } as React.CSSProperties}
        {...itemProps(entry)}
      >
        {/* .shelf-face = 封面那一整块，拖拽/新入库的高亮框画在它身上（§5.4）；进度轨已退役（v49.78 / D249） */}
        <div className="shelf-face" data-ui="card">
        <div
          className="book-card"
          data-ui="shelf-item"
          tabIndex={0}
          role="button"
          title={title}
          aria-label={isFolder ? T("打开文件夹「{title}」，含 {n} 本", { title, n: agg!.n }) : T("打开《{title}》", { title })}
          onClick={() => (isFolder ? openInto(entry.id) : openFromShelf(entry.id))}
          onKeyDown={onCardKeyDown(entry)}
        >
          {isFolder ? (
            /* v48.116 / D161 第五轮：竖版文件夹（参照 uiverse mighty-pig-13 转置 90°，开口朝右、折边在左）——
               背板 + 纸组（一层 = 一本书，≤3；纸即封面：inline bookasset:// 背景，无封面回退锌灰）+ 盖板
               （z 序 0/1/2，标签页为两板伪元素）。纸右缘按 --ci 阶梯退，从盖板口沿缝露出书脊边；
               hover / 键盘焦点绕左折边 3D 开盖（rotateY 阶梯，stagger 20ms）；卡面零文字 */
            <div className="f-face">
              <div className="f-back" aria-hidden="true" />
              {members.length > 0 && (
                <div className="f-papers" aria-hidden="true">
                  {members.slice(0, PAPERS_MAX).map((m, pi) => (
                    <i
                       key={m.cover ? coverAssetUrl(m) : m.id}
                      style={{
                        "--ci": String(pi),
                         ...(m.cover ? { backgroundImage: `url(${coverAssetUrl(m)})` } : {}),
                      } as React.CSSProperties}
                    />
                  ))}
                </div>
              )}
              <div className="f-front" aria-hidden="true" />
            </div>
          ) : (
            <div className="book-card-cover">{bookFace(entry.item)}</div>
          )}
          {/* v48.117 / D162：动作条退役，删除的就地二次确认仍压在卡上（触发口在图注 ⋯ 菜单） */}
          {pendingDelete === entry.id && entry.kind === "book" && confirmBox(entry.id, entry.item.title)}
          {drag?.target === entry.id && drag.zone === "group" && (
            <span className="zone-tip">
              {drag.id === entry.id ? "" : entry.kind === "folder"
                ? T("归入「{title}」", { title: title.length > 10 ? `${title.slice(0, 10)}…` : title })
                : T("与《{title}》成组", { title: title.length > 10 ? `${title.slice(0, 10)}…` : title })}
            </span>
          )}
        </div>
        {/* v49.78 / D249：封面下方的 2px 进度轨整体退役——阅读进度只由图注 meta 的百分比表达
            （与百分比重复，用户指令；所有皮肤共用这一份 DOM，故一并去除） */}
        </div>
        {/* 批次 D（D-TEST-16）：图注（书名）此前渲染在带 onClick 的 .book-card **之外**，
            于是"点书名不开书、点封面才开"。点击与键盘行为与书卡同源（不改 .shelf-item，
            那会与拖拽三区语义打架）；改名态下 .cap 里是 cap-input，它自带 stopPropagation，
            所以点输入框不会误开书。 */}
        <div
          className="cap"
          role="button"
          tabIndex={0}
          aria-label={isFolder ? T("打开文件夹「{title}」，含 {n} 本", { title, n: agg!.n }) : T("打开《{title}》", { title })}
          onClick={() => (isFolder ? openInto(entry.id) : openFromShelf(entry.id))}
          onKeyDown={onCardKeyDown(entry)}
        >
          {caption(entry, title, isFolder
            ? [T("{n} 本", { n: agg!.n }), agg!.latest ? dayLabel(agg!.latest) : T("未读")]
            : [pct(progress), dayLabel(entry.item.updatedAt) || T("未读"), (entry.item.lang || "").toUpperCase() || "—"])}
        </div>
      </div>
    );
  };

  const tableRow = (entry: ShelfEntry, index: number) => {
    const isFolder = entry.kind === "folder";
    const title = isFolder ? entry.folder.name : entry.item.title;
    const agg = isFolder ? folderAggregate(items, entry.folder) : null;
    // v48.115 / D161 第三轮：文件夹不显示任何进度信息（用户指令）——无均值
    const progress = isFolder ? 0 : itemProgress(entry.item);
    const members = isFolder ? entry.folder.items.map((id) => items.find((i) => i.id === id)).filter(Boolean) as LibraryItem[] : [];
    // 打开＝封面格与主格其余区域的 onClick（D336 后书名按钮只改名，并在自身处理器里阻止冒泡）；
    // 键盘走 .t-cov / .t-open 两个真按钮的原生激活。
    const open = () => (isFolder ? openInto(entry.id) : openFromShelf(entry.id));
    const openLabel = isFolder ? T("打开文件夹「{title}」，含 {n} 本", { title, n: agg!.n }) : T("打开《{title}》", { title });
    return (
      <tr
        key={entry.id}
        data-entry={entry.id}
        className={`${zoneClass(entry.id)}${drag?.id === entry.id ? " is-dragging" : ""}${isFolder ? " is-folder" : ""}`}
        style={{ "--i": String(Math.min(index, 7)) } as React.CSSProperties}
        {...itemProps(entry)}
      >
        {/* v48.18：撤掉「打开」列与拖拽把手列。v49.166 / D336：打开入口＝封面缩略（.t-cov），
            书名点击改为就地改名——与卡片视图「点封面开书、点书名改名」同一语言。
            拖拽本来就把 draggable 挂在整行上，两个把手都只是没有任何处理器的视觉提示 → 删掉后
            「按住条目空白处拖动」自然成立，可拖性改由 cursor: grab + 落点高亮承担。 */}
        <td className="col-cov" onClick={open}>
          {/* v49.166 / D336：书名改为「点了改名」后，打开入口移到封面缩略本身——与封面墙同语言
              （点封面开书、点书名改名）。真 <button> 让 Enter/Space 原生激活并冒泡到 td 的 onClick，
              所以这里不挂 onClick（挂了就是开两次）；键盘打开路径因此仍然成立。
              Alt+方向键重排也挂在这里：它是行内第一个 Tab 停靠点（D336 后），重排不该要多按一次 Tab。 */}
          <button type="button" className="t-cov" aria-label={openLabel} title={openLabel} onKeyDown={onReorderKeyDown(entry)}>
            {isFolder ? (
              /* 目录表缩略＝文件夹卡同一语言的缩小版（.thumb 重设几何变量；无 hover 动效） */
              <span className="thumb">
                <span className="f-back" aria-hidden="true" />
                {members.length > 0 && (
                  <span className="f-papers" aria-hidden="true">
                    {members.slice(0, PAPERS_MAX).map((m, pi) => (
                      <i
                         key={m.cover ? coverAssetUrl(m) : m.id}
                        style={{
                          "--ci": String(pi),
                           ...(m.cover ? { backgroundImage: `url(${coverAssetUrl(m)})` } : {}),
                        } as React.CSSProperties}
                      />
                    ))}
                  </span>
                )}
                <span className="f-front" aria-hidden="true" />
              </span>
            ) : (
              <span className="thumb">{entry.item.cover
                 ? <img key={coverAssetUrl(entry.item)} className="cover-img" src={coverAssetUrl(entry.item)} alt="" aria-hidden="true"
                  onLoad={(e) => e.currentTarget.classList.add("is-loaded")} />
                : <span className="thumb-mono" aria-hidden="true">{titleMonogram(entry.item.title)}</span>}</span>
            )}
          </button>
        </td>
        <td className="col-main" onClick={open}>
          {/* v49.166 / D336：书名点击＝就地改名（与封面墙 cap-title 同一语言），不再开书；打开移到封面缩略。
              真 <button> 保住键盘可达：Enter/Space 原生激活 → 同样进入改名。
              改名态换成与封面墙同一枚输入框（D335：此前目录表只设状态、无节点渲染 → 点铅笔没反应）。 */}
          {renaming?.id === entry.id ? renameInput(entry, renaming) : (
            <button type="button" className="t-open" aria-label={`${T("重命名")}: ${title}`} title={title}
              onClick={(e) => { e.stopPropagation(); setRenaming({ id: entry.id, initialValue: title }); }}
              onKeyDown={onReorderKeyDown(entry)}>
              <span className="t-title">{title}</span>
            </button>
          )}
          {isFolder ? (
            <>
              <div className="t-sub">{T("{n} 本 · 悬停看成员", { n: agg!.n })}</div>
              <div className="t-members">{members.map((m) => m.title).join(" · ")}</div>
            </>
          ) : (
            <div className="t-sub">{entry.item.progressJson ? lastReadDisplay(entry.item) : T("尚未开始 · 全文开头")}</div>
          )}
          <div className="bar"><i style={{ width: pct(progress) }} /></div>
        </td>
        <td className="col-num">{isFolder ? "—" : pct(progress)}</td>
        <td className="col-num col-lang">
          {isFolder ? "—" : (
            <span className="dd">
              <button type="button" className="lang lang-pick" title={T("书籍语言")} aria-label={T("书籍语言")} aria-haspopup="true"
                aria-expanded={menu?.id === entry.id && menu.kind === "lang"}
                onClick={() => setMenu(menu?.id === entry.id && menu.kind === "lang" ? null : { id: entry.id, kind: "lang" })}>
                {(entry.item.lang || "").toUpperCase() || "—"}
              </button>
              {menu?.id === entry.id && menu.kind === "lang" && langMenu(entry.item)}
            </span>
          )}
        </td>
        <td className="col-num">{isFolder ? (agg!.latest ? dayLabel(agg!.latest) : "—") : dayLabel(entry.item.updatedAt) || "—"}</td>
        <td className="col-num">{isFolder ? entry.folder.created.slice(5) : dayLabel(entry.item.createdAt)}</td>
        <td className="col-act">
          {pendingDelete === entry.id && !isFolder ? confirmBox(entry.id, entry.item.title) : (
            <>
              <button className="act" title={isFolder ? T("重命名文件夹") : T("重命名")} aria-label={T("重命名")}
                onClick={() => setRenaming({ id: entry.id, initialValue: title })}><IconPencil /></button>
              {isFolder ? (
                <span className="dd">
                  <button className="act" title={T("文件夹操作")} aria-label={T("文件夹操作")} aria-haspopup="true"
                    onClick={() => setMenu(menu?.id === entry.id && menu.kind === "folder" ? null : { id: entry.id, kind: "folder" })}>
                    <IconEllipsis />
                  </button>
                  {menu?.id === entry.id && menu.kind === "folder" && folderMenu(entry.folder)}
                </span>
              ) : (
                <>
                  <span className="dd">
                    <button className="act" title={T("归入文件夹")} aria-label={T("归入文件夹")} aria-haspopup="true"
                      onClick={() => setMenu(menu?.id === entry.id && menu.kind === "group" ? null : { id: entry.id, kind: "group" })}>
                      <IconFolderPlus />
                    </button>
                    {menu?.id === entry.id && menu.kind === "group" && groupMenu(entry)}
                  </span>
                  <button className="act is-danger" title={T("删除")} aria-label={T("删除")}
                    onClick={() => { setError(null); setMenu(null); setPendingDelete(entry.id); }}><IconTrash /></button>
                </>
              )}
            </>
          )}
        </td>
      </tr>
    );
  };

  /* ---------------- 工具条 ---------------- */

  const segBtn = (active: boolean, label: string, onClick: () => void, icon?: React.ReactNode) => (
    <button type="button" aria-pressed={active} title={label} aria-label={label} onClick={onClick}>
      {icon ?? label}
    </button>
  );

  const bar = (
    <div className="shelf-bar" ref={barRef}>
      <span className="shelf-count">
        {openFolder ? (
          <><b>{entries.length}</b> {T("本", { n: entries.length })}</>
        ) : (
          <>
            <b>{bookCount}</b> {T("本", { n: bookCount })}
            {folderCount > 0 && <> · <b>{folderCount}</b> {T("个文件夹", { n: folderCount })}</>}
          </>
        )}
      </span>
      {openFolder && (
        <span className="shelf-crumb">
          <button
            type="button"
            className={`btn btn-outline btn-sm${drag?.target === "__root" && drag.zone === "group" ? " is-hot" : ""}`}
            title={T("返回书架顶层；把书拖到这里 = 移回书架")}
            onClick={backToTop}
            onDragOver={(e) => {
              if (!drag || !manual || drag.id === openFolderId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (drag.target !== "__root") setDrag({ ...drag, target: "__root", zone: "group" });
            }}
            onDrop={(e) => {
              e.preventDefault();
              const d = dragRef.current;
              setDrag(null);
              if (d && openFolderId && items.some((i) => i.id === d.id)) leaveFolder(d.id);
            }}
          >
            <IconArrowLeft size={14} />
            {T("返回书架")}
          </button>
          <span className="crumb-sep" />
          <span className="crumb-here">{openFolder.name}</span>
        </span>
      )}
      <span className="shelf-group" role="group" aria-label={T("视图")}>
        <span className="shelf-label">{T("视图")}</span>
        <span className="shelf-seg">
          {segBtn(mode === "wall", T("封面墙"), () => setMode("wall"), <IconLayoutGrid />)}
          {segBtn(mode === "table", T("目录表"), () => setMode("table"), <IconList />)}
        </span>
      </span>
      <span className="shelf-group is-density" role="group" aria-label={T("密度")}>
        <span className="shelf-label">{T("密度")}</span>
        <span className="shelf-seg">
          {SHELF_DENSITIES.map((d) => segBtn(density === d.value, T(d.label), () => setDensity(d.value), T(d.label)))}
        </span>
      </span>
      <span className="shelf-group" role="group" aria-label={T("排序")}>
        <span className="shelf-label">{T("排序")}</span>
        <Dropdown value={sort} options={SHELF_SORTS.map((s) => ({ ...s, label: T(s.label) }))} onChange={(v) => { setSort(v as ShelfSort); track("shelf.filtered", { props: { kind: "sort", value: String(v) } }); }} title={T("排序方式")} align="left" />
      </span>
      <span className="shelf-spacer" />
      {/* 拖拽提示只余停用说明（v48.120/D165）：手动顺序下的操作说明文字退役，Alt+←/→ 键盘等价语义不变 */}
      {!manual && <span className="shelf-hint">{T("非手动顺序，拖拽已停用")}</span>}
      {/* 主行动纯文字（v48.119/D164）＋ 选单两分（v49.3/D177）：按钮点击弹「导入文件 / 粘贴材料」
          两项选单，原四合一导入面板收拢于此；快捷键 Ctrl+Alt+N 的注册契约不变（§4.2-21，直达粘贴） */}
      <span className="dd">
        <button
          type="button"
          ref={addBtnRef}
          className="btn btn-primary btn-sm"
          data-ui="button-primary"
          aria-haspopup="menu"
          aria-expanded={menu?.kind === "add"}
          onClick={() => setMenu(menu?.kind === "add" ? null : { id: "__toolbar__", kind: "add" })}
        >
          {T("添加材料")}
        </button>
        {menu?.kind === "add" && (
          <div className="dd-menu" role="menu" aria-label={T("添加材料")}>
            <button
              type="button"
              role="menuitem"
              className="dd-item add-source-item"
              onClick={() => { setMenu(null); addBtnRef.current?.focus(); onImportFiles(); }}
            >
              <span className="add-source-main"><IconImport size={14} /> {T("导入文件")}</span>
              <span className="add-source-desc">{T("EPUB / PDF / Word / TXT / Markdown…")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="dd-item add-source-item"
              onClick={() => { setMenu(null); addBtnRef.current?.focus(); onPasteMaterial(); }}
            >
              <span className="add-source-main"><IconPencil size={14} /> {T("粘贴材料")}</span>
              <span className="add-source-desc">{T("全窗口 Markdown 编辑器，可设书名与语言")}</span>
            </button>
          </div>
        )}
      </span>
    </div>
  );

  return (
    <section
      ref={shelfRef}
      className={`bookshelf ${DENSITY_CLASS[density]}${hoverFrozen ? " is-hover-frozen" : ""}`}
      onDragEnter={onFileDragEnter}
      onDragOver={onFileDragOver}
      onDragLeave={onFileDragLeave}
      onDrop={onFileDrop}
    >
      {bar}
      {error && (
        <p className="notice-bar card-marked-error" role="alert">
          <IconAlert />
          <span>{error}</span>
          <span className="notice-bar-actions">
            <button className="btn btn-outline btn-sm" onClick={() => setError(null)}>
              {T("知道了")}
            </button>
          </span>
        </p>
      )}
      {!(dataReady && prefsReady) ? (
        /* 冷启动数据未到：留空占位（工具条已在），不闪空态；通常只持续几十毫秒 */
        <div className="shelf-pending" aria-busy="true" />
      ) : entries.length === 0 ? (
        /* v49.90 / D257：书架空态改用品牌临时设计系统 nutation-design「空状态 empty」组件——
           插画参数与文案照抄设计系统 docs/10-components.md「空状态」（viewBox 0 0 200 130、
           地平线 y96 x40→160 线宽 2.5、点线 r1.8 不透明度 .5、种子 (100,109) r6.5、宋体 17px 标题、
           14px 说明、高 40 主行动）。原 v48.15 / D51「空态不放主行动」条款废止（用户明确要求按
           设计系统组件呈现）；文件夹空态仍是原「一句话」口径。 */
        openFolder ? (
          <div className="empty-state">
            <p className="empty-text">
              {T("这个文件夹还是空的。把书拖到另一本书上，或用卡片动作条的「归入文件夹」往里放。")}
            </p>
          </div>
        ) : (
          <div className="empty-state shelf-empty">
            <EmptyShelfArt className="shelf-empty-art" />
            <b>{T("这里还什么都没有")}</b>
            <span>{T("导入一篇文章，种下第一粒种子")}</span>
            <button type="button" onClick={onImportFiles}>{T("导入文章")}</button>
          </div>
        )
      ) : mode === "wall" ? (
        <div className={`bookshelf-grid${shelfEnter ? " shelf-enter" : ""}`} ref={listRef} onDragOver={onGridDragOver} onDrop={onGridDrop}>{entries.map((e, i) => wallCard(e, i))}</div>
      ) : (
        <div className={`shelf-body${shelfEnter ? " shelf-enter" : ""}`} ref={listRef} onDragOver={onGridDragOver} onDrop={onGridDrop}>
          <table className="shelf-table">
            <thead>
              <tr>
                <th className="col-cov" />
                <th>{T("书名 / 上次阅读")}</th>
                <th className="col-num">{T("进度")}</th>
                <th className="col-num">{T("语言")}</th>
                <th className="col-num">{T("最近")}</th>
                <th className="col-num">{T("添加")}</th>
                <th className="col-act" />
              </tr>
            </thead>
            <tbody>{entries.map((e, i) => tableRow(e, i))}</tbody>
          </table>
        </div>
      )}
      {/* v49.182 / D354：外部文件拖入的落点反馈（pointer-events 由 CSS 置 none，drop 仍落在书架上）。
          只保留居中提示卡（外框与蒙层已按用户要求退役）；圆角/阴影/表面全走组件 Token，皮肤换 Token 即换调。 */}
      {fileDrag && (
        <div
          className="shelf-drop"
          style={{
            top: fileDrag.rect.top,
            left: fileDrag.rect.left,
            right: fileDrag.rect.right,
            bottom: fileDrag.rect.bottom,
          }}
          aria-hidden="true"
        >
          <div className="shelf-drop-card">
            <span className="shelf-drop-icon">
              <IconImport size={18} />
            </span>
            <b className="shelf-drop-title">
              {fileDrag.count > 0
                ? T("松开即可导入 {n} 个文件", { n: fileDrag.count })
                : T("松开即可导入")}
            </b>
            <span className="shelf-drop-sub">{T("支持 EPUB / PDF / Word / TXT / Markdown 等格式")}</span>
            {fileDrag.names.length > 0 && (
              <ul className="shelf-drop-names">
                {fileDrag.names.map((name, i) => (
                  <li key={`${i}-${name}`} title={name}>{name}</li>
                ))}
                {fileDrag.count > fileDrag.names.length && (
                  <li className="is-more">+{fileDrag.count - fileDrag.names.length}</li>
                )}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
