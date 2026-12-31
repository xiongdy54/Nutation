import type { ReactNode } from "react";

/**
 * 项目内联图标 —— 本地内嵌 Lucide path（ISC 许可、零依赖、无 CDN），
 * 不引入 lucide-react（§4.19 D42-④ / 规则 19「不新增不必要依赖」）。
 *
 * 存在的理由：此前多处用字符代替图标（🔊 / ⚠ / ▾ / × / ⋮⋮），
 * 违反瑞士风禁止清单「emoji 代替图标」「9px 圆点装饰」，且跨平台字形不一致。
 *
 * 规格：尺寸只用 16 / 20 / 24；同一界面 stroke 统一（默认 1.5）；
 * 颜色一律 currentColor，由所在元素的 color Token 决定，深色模式自动跟随。
 */
type IconProps = {
  size?: number;
  strokeWidth?: number;
  className?: string;
  /** 纯装饰时保持默认（aria-hidden）；图标按钮若无任何文字，请改用 aria-label 包在按钮上 */
  title?: string;
};

type SvgProps = IconProps & {
  /** 非 24×24 图标（如空态插画）时显式给出 viewBox / 宽高 */
  viewBox?: string;
  width?: number;
  height?: number;
  fill?: string;
  stroke?: string;
  preserveAspectRatio?: string;
  /** 素画布：不注入宽高 / 描边 / 填充 / 线帽默认值，全部交给 CSS（PlotSvg 用） */
  plain?: boolean;
};

export function Svg({
  size = 16,
  strokeWidth = 1.5,
  className,
  title,
  children,
  viewBox = "0 0 24 24",
  width,
  height,
  fill = "none",
  stroke = "currentColor",
  preserveAspectRatio,
  plain = false
}: SvgProps & { children: ReactNode }) {
  const paint = plain
    ? {}
    : { width: width ?? size, height: height ?? size, fill, stroke, strokeWidth, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg
      {...paint}
      viewBox={viewBox}
      preserveAspectRatio={preserveAspectRatio}
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

/** 关闭 / 移除 */
export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Svg>
);

/** 放大查看（D466） */
export const IconExpand = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 3h6v6" />
    <path d="m21 3-7 7" />
    <path d="M9 21H3v-6" />
    <path d="m3 21 7-7" />
  </Svg>
);

/** 固定窗口（D456） */
export const IconPin = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 17v5" />
    <path d="M9 3h6l-1 7 3 3v2H7v-2l3-3-1-7Z" />
  </Svg>
);

/** 侧栏开关（v49.105 / D271：阅读器两态侧栏） */
export const IconSidebar = (p: IconProps) => (
  <Svg {...p}>
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M9 3v18" />
  </Svg>
);

/** 阅读器「更多」：复习摘录（Lucide book-open；v49.107 / D273） */
export const IconBookOpen = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 7v14" />
    <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
  </Svg>
);

/** 阅读器「更多」：复习闪卡（Lucide layers；v49.107 / D273） */
export const IconLayers = (p: IconProps) => (
  <Svg {...p}>
    <path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />
    <path d="m22 12.18-9.17 4.16a2 2 0 0 1-1.66 0L2 12.18" />
    <path d="m22 17.18-9.17 4.16a2 2 0 0 1-1.66 0L2 17.18" />
  </Svg>
);

/** 下拉指示 */
export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
);

/** 翻页：上一页（阅读器工具栏） */
export const IconChevronLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="m15 18-6-6 6-6" />
  </Svg>
);

/** 翻页：下一页（阅读器工具栏） */
export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="m9 18 6-6-6-6" />
  </Svg>
);

/** 成功确认（用于状态文字前，尺寸跟随字号；规范：状态优先用颜色+文字，图标可选） */
export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 6 9 17l-5-5" />
  </Svg>
);

/** 复制（v49.163 / D333：AI 解释输出一键复制） */
export const IconCopy = (p: IconProps) => (
  <Svg {...p}>
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </Svg>
);

/** 制卡：叠放的两张卡片，前一张带加号（v49.293 / D466） */
export const IconMakeCard = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="8" width="14" height="12" rx="2" />
    <path d="M7 4h12a2 2 0 0 1 2 2v10M10 11v6M7 14h6" />
  </Svg>
);

/** 播放发音 */
export const IconStopSquare = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </Svg>
);
/** 朗读行内控制：播放（实心三角；16px 下与 IconStop、IconPlus 视觉外框同为约 10px） */
export const IconPlay = (p: IconProps) => (
  <Svg {...p} fill="currentColor" stroke="none">
    <path d="M6 4.5 19 12 6 19.5Z" />
  </Svg>
);
/** 朗读行内控制：停止（实心方块） */
export const IconStop = (p: IconProps) => (
  <Svg {...p} fill="currentColor" stroke="none">
    <rect x="4.5" y="4.5" width="15" height="15" rx="2" />
  </Svg>
);
export const IconPlayList = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 6h12M3 12h8M3 18h8" />
    <path d="m15 13 6 3.5-6 3.5z" />
  </Svg>
);
export const IconVolume = (p: IconProps) => (
  <Svg {...p}>
    <path d="M11 5 6 9H2v6h4l5 4V5z" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </Svg>
);

/** 重新生成发音（Lucide rotate-cw）：发音按钮右键 / 长按后由喇叭变形而来 */
export const IconRegenerate = (p: IconProps) => (
  <Svg {...p}>
    <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
  </Svg>
);

/** GitHub 项目主页（v49.126 / D293：设置页「关于」节末尾外链；Lucide github 路径） */
export const IconGithub = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
    <path d="M9 18c-4.51 2-5-2-7-2" />
  </Svg>
);

/** 云端仓库（v49.296 / D469：更新页 CNB 入口；Lucide cloud 路径） */
export const IconCloud = (p: IconProps) => (
  <Svg {...p}>
    <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
  </Svg>
);

/** 在浏览器中打开（v49.296 / D469；Lucide arrow-up-right 路径） */
export const IconArrowUpRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 7h10v10" />
    <path d="M7 17 17 7" />
  </Svg>
);

/** 警告（三角 + 感叹号） */
export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </Svg>
);

/**
 * 拖拽把手：2×3 直角小方块，而不是 Lucide 原版的六个圆点 ——
 * 瑞士风「用 8×8 直角小方块替代圆点装饰」。格子吸附 4px 网格（24 视口内）。
 */
export const IconGrip = (p: IconProps) => (
  <Svg {...p} strokeWidth={0}>
    <g fill="currentColor" stroke="none">
      {[9, 15].map((x) =>
        [5, 12, 19].map((y) => <rect key={`${x}-${y}`} x={x - 1.5} y={y - 1.5} width={3} height={3} />)
      )}
    </g>
  </Svg>
);

/**
 * 以下四个从「组件里各写一份裸 <svg>」收编而来：
 * 同一支书架加号在 App/Bookshelf/AddBookModal 里被手写了三遍，
 * 线宽分别 1.5 / 1.5 / 2、尺寸 15 / 16 / 24 混着用 —— 图标一致性（P3.6）的缺口就在这。
 */

/** 新建 / 添加 */
export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </Svg>
);

/** 改名 / 编辑 */
export const IconPencil = (p: IconProps) => (
  <Svg {...p}>
    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    <path d="m15 5 4 4" />
  </Svg>
);

/** 删除 */
export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </Svg>
);

/** 导入文件 */
export const IconImport = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3v12" />
    <path d="m8 11 4 4 4-4" />
    <path d="M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4" />
  </Svg>
);

/* ---------- v48.15 / D51 书架重设计新增（全部为 Lucide 路径内联） ---------- */

/** 书籍语言（v38 D35 的语言路由信号；v48.15 起由卡面原生 select 换成图标 + 菜单） */
export const IconLanguages = (p: IconProps) => (
  <Svg {...p}>
    <path d="m5 8 6 6" />
    <path d="m4 14 6-6 2-3" />
    <path d="M22 10l-4 6-4-6" />
    <path d="M14 18h4" />
  </Svg>
);

/** 视图：封面墙 */
export const IconLayoutGrid = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="3" width="7" height="7" />
    <rect x="14" y="3" width="7" height="7" />
    <rect x="3" y="14" width="7" height="7" />
    <rect x="14" y="14" width="7" height="7" />
  </Svg>
);

/** 视图：目录表 */
export const IconList = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 6h13" />
    <path d="M8 12h13" />
    <path d="M8 18h13" />
    <path d="M3 6h.01" />
    <path d="M3 12h.01" />
    <path d="M3 18h.01" />
  </Svg>
);

/** 文件夹（打开文件夹 / 空文件夹示意） */
export const IconFolder = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  </Svg>
);

/** 归入文件夹 / 新建文件夹并放入 */
export const IconFolderPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    <path d="M12 10v6" />
    <path d="M9 13h6" />
  </Svg>
);

/** 文件夹操作菜单（SVG 三点，替代被禁止的「⋮」字符） */
export const IconEllipsis = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
  </Svg>
);

/** 返回书架 */
export const IconArrowLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </Svg>
);

/* —— 知识图谱工具条（16×16 / 10×10 栅格；尺寸、描边、填充由 kg.css 的 .kg-icon svg / .kg-play svg 决定） —— */

/** 图谱：查找 */
export const IconKgSearch = (p: IconProps) => (
  <Svg viewBox="0 0 16 16" {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.5 10.5 14 14" />
  </Svg>
);

/** 图谱：更多（实心三点，配 .kg-dots） */
export const IconKgDots = (p: IconProps) => (
  <Svg viewBox="0 0 16 16" fill="currentColor" stroke="none" {...p}>
    <circle cx="3" cy="8" r="1.25" />
    <circle cx="8" cy="8" r="1.25" />
    <circle cx="13" cy="8" r="1.25" />
  </Svg>
);

/** 图谱：图例（问号圈） */
export const IconKgHelp = (p: IconProps) => (
  <Svg viewBox="0 0 16 16" {...p}>
    <circle cx="8" cy="8" r="6" />
    <path d="M6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.5-.7 1v.4" />
    <circle cx="8" cy="11.6" r=".35" />
  </Svg>
);

const SETTINGS_NAV_GLYPHS: Record<string, ReactNode> = {
  appearance: <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" /></>,
  language: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.2 2.3 3.3 5.2 3.3 8.5s-1.1 6.2-3.3 8.5c-2.2-2.3-3.3-5.2-3.3-8.5S9.8 5.8 12 3.5z" /></>,
  reader: <><path d="M4 5.5A2 2 0 0 1 6 3.5h5.5V20H6a2 2 0 0 0-2 1.5z" /><path d="M20 5.5a2 2 0 0 0-2-2h-5.5V20H18a2 2 0 0 1 2 1.5z" /></>,
  extracts: <><path d="m9 11-6 6v3h3l6-6" /><path d="m11 13 7.5-7.5a2.1 2.1 0 0 0-3-3L8 10l3 3z" /><path d="M15 5l4 4" /></>,
  limits: <path d="M4 19V9M10 19V5M16 19v-7M22 19H2" />,
  schedule: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4M12 13v4M10 15h4" /></>,
  cardtags: <><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M7 9h6M7 12.5h10M7 16h4" /></>,
  fsrs: <><path d="M20 11a8 8 0 0 0-14.9-3M4 5v4h4" /><path d="M4 13a8 8 0 0 0 14.9 3M20 19v-4h-4" /></>,
  ai: <><path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" /></>,
  dict: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13z" /><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" /><path d="M9 8h6M12 8v5" /></>,
  tts: <><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></>,
  kgvector: <><circle cx="6" cy="12" r="2.5" /><circle cx="17.5" cy="5.5" r="2.5" /><circle cx="17.5" cy="18.5" r="2.5" /><path d="m8.3 10.8 7-4M8.3 13.2l7 4" /></>,
  sourceterms: <><path d="M4 6h16M4 12h10M4 18h13" /><circle cx="19" cy="12" r="2" /></>,
  kgatlas: <><circle cx="12" cy="12" r="8.5" /><ellipse cx="12" cy="12" rx="3.8" ry="8.5" /><path d="M4 9.5c2.5 1 5.2 1.5 8 1.5s5.5-.5 8-1.5M4 14.5c2.5-1 5.2-1.5 8-1.5s5.5.5 8 1.5" /></>,
  backup: <><ellipse cx="12" cy="5.5" rx="7.5" ry="3" /><path d="M4.5 5.5v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6" /><path d="M4.5 11.5v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6" /></>,
  behavior: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  logs: <><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  updates: <><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></>,
  shortcuts: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6.5 10h1M10 10h1M13.5 10h1M17 10h1M7 14h10" /></>,
  widgets: <><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>,
  lab: <><path d="M9 3h6M10 3v6l-5 9.5A1.8 1.8 0 0 0 6.6 21h10.8a1.8 1.8 0 0 0 1.6-2.5L14 9V3" /><path d="M7.5 15h9" /></>,
  about: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 7.8h.01" /></>
};

/** 设置侧栏：22 个导航项的专属线性图标（纯装饰，按钮自带文字标签） */
export const IconSettingsNav = ({ name, ...p }: IconProps & { name: string }) => (
  <Svg size={16} strokeWidth={1.6} {...p}>
    {SETTINGS_NAV_GLYPHS[name] || SETTINGS_NAV_GLYPHS.widgets}
  </Svg>
);

/** 生长回放：播放（实心） */
export const IconKgPlay = (p: IconProps) => (
  <Svg viewBox="0 0 10 10" fill="currentColor" stroke="none" {...p}>
    <path d="M2 1 9 5 2 9Z" />
  </Svg>
);

/** 生长回放：暂停（实心） */
export const IconKgPause = (p: IconProps) => (
  <Svg viewBox="0 0 10 10" fill="currentColor" stroke="none" {...p}>
    <rect x="1.5" y="1" width="2.4" height="8" />
    <rect x="6.1" y="1" width="2.4" height="8" />
  </Svg>
);

/** 数据驱动的小图形画布（时间轴刻度、图例样例等，不是图标）：
 *  不注入任何描边 / 填充默认值，外观完全由调用方 className 对应的 CSS 决定；纯装饰。 */
export function PlotSvg({
  viewBox,
  className,
  preserveAspectRatio,
  children
}: {
  viewBox: string;
  className?: string;
  preserveAspectRatio?: string;
  children: ReactNode;
}) {
  return (
    <Svg plain viewBox={viewBox} className={className} preserveAspectRatio={preserveAspectRatio}>
      {children}
    </Svg>
  );
}

/** 书架空态插画（v49.90 / D257）：品牌设计系统「空状态 empty」——地平线 + 点线螺旋 + 种子。
 *  参数与点线坐标照抄 nutation-design docs/10-components.md「空状态」与
 *  assets/components/empty-light.svg；颜色全部走 theme.css 的角色 Token
 *  （--border-strong / --accent / --dot / --empty-seed-line）。 */
const EMPTY_SEED_DOTS: ReadonlyArray<readonly [number, number]> = [
  [112.8, 90.4], [119.2, 85.0], [123.8, 78.1], [123.7, 69.9], [118.5, 63.4],
  [111.2, 59.3], [103.1, 57.1], [94.7, 56.5], [86.5, 58.1], [85.3, 64.3],
  [93.3, 66.8], [101.7, 67.0], [109.9, 65.7], [117.9, 63.0], [124.9, 58.5],
  [129.7, 51.7], [130.0, 43.4], [126.5, 35.8], [121.0, 29.5], [114.3, 24.4],
  [106.9, 20.6]
];

export function EmptyShelfArt({ className }: { className?: string }) {
  return (
    <Svg viewBox="0 0 200 130" width={200} height={130} stroke="none" className={className}>
      <path className="shelf-empty-ground" d="M40 96H160" />
      <g className="shelf-empty-trace" opacity="0.5">
        {EMPTY_SEED_DOTS.map(([cx, cy], i) => (
          <circle key={i} cx={cx} cy={cy} r={1.8} />
        ))}
      </g>
      <g transform="translate(100 109)">
        <path
          className="shelf-empty-seed"
          d="M-9.425 0C-4.24125 -5.7681 4.7125 -6.1074 9.048 -1.131Q10.3675 0 9.048 1.131C4.7125 6.1074 -4.24125 5.7681 -9.425 0Z"
          transform="rotate(-32)"
        />
        <path
          className="shelf-empty-seam"
          d="M-4.71 0.33Q0 -1.43 5.18 0.13"
          transform="rotate(-32)"
        />
      </g>
    </Svg>
  );
}
