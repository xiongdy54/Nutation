// ReaderKernel——阅读内核防腐层接口（v20，D20）
// 纪律（AI_DEVELOPMENT_GUIDE §7）：业务代码（制卡/摘录/复习/统计等）只允许依赖本模块与 service.ts，
// 禁止直接 import foliate-js；全仓库唯一豁免目录 = src/lib/reader/foliate/**。
// 内核可替换：未来如需更换引擎（如 epub.js 兜底 adapter，见文档可选池），业务代码与存量数据（cfi+anchorText 双锚）不受影响。
// 表述红线：CFI 绑定特定 EPUB 结构、并非永久 ID；定位体系是「可降级恢复」（cfi → 章节索引+文本 → 全文搜索），不是零失效。

import type { BookFile } from "../bookBytes";
export type ReaderLocation = { cfi?: string; fraction?: number; pageIndex?: number };

/** 阅读模式：开放配置对象（未来可扩展字段，不使用封闭枚举） */
export type ReaderModeConfig = {
  flow: "scrolled" | "paged";
  /** 分页模式下的对开双页（仅 paged 生效） */
  spread?: boolean;
};

/** 选区语义数据（纯语义；UI 坐标走 getSelectionGeometry） */
export interface ReaderSelection {
  text: string;
  /** foliate 引擎的 CFI 定位；PDF 引擎无 CFI 时为空（用 pageIndex 定位） */
  cfi?: string;
  /** PDF 引擎的页码定位（0 基）；foliate 引擎为空 */
  pageIndex?: number;
  /** 选区起点附近的原文片段（文本级兜底锚点，约 ≤60 字） */
  anchorText: string;
  /** D456：选区所在段落（PDF 为整页文字）与选区起点在其中的位置 */
  passage?: { text: string; offset: number };
  /** 选区含注音时的 ruby 形式（<ruby>汉字<rt>读音</rt></ruby>）；text 恒为剔除注音后的正文 */
  rubyText?: string;
}

/** 宿主视口坐标（UI 专用，非语义数据） */
export interface ReaderRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 正文图片引用（v25 图片点选聚焦）：语义仅到「哪张图 + 在哪 + 多大」，
 *  字节由壳层按 src 自行取（blob:/data:/bookasset: 同源可 fetch）——内核不搬运图片数据。 */
export interface ReaderImageRef {
  /** 图片源（foliate 渲染期为 blob: URL；粘贴书为原始 src） */
  src: string;
  alt: string;
  /** 显示框在宿主视口中的位置（聚焦动画起点 + 命中判定） */
  rect: ReaderRect;
  naturalWidth: number;
  naturalHeight: number;
  /** v29 图片周边文字上下文（foliate 系=章节 DOM 上 1 段下 2 段；PDF 系=同页文本层文字，限长）。
   *  供 AI 图片制卡结合上下文出题——与图片无关时由模型自行忽略。 */
  contextText?: string;
}

/** D297："auto"＝跟随应用明暗（只出现在存储层；resolveAppearance 输出与内核/adapter 永远拿到具体主题） */
export type ReaderTheme = "auto" | "paper" | "sepia" | "forestNight" | "dark" | "custom";

/** 图片定位查询（v35）：按 alt/周边文字在正文中找回原图 */
export interface ImageLocateQuery {
  alt?: string;
  contextText?: string;
}

/** 图片定位命中（v35）：宿主视口坐标框，供叠加图内区域高亮 */
export interface ImageLocateHit {
  rect: ReaderRect;
}

export interface ReaderAppearance {
  theme: ReaderTheme;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  /** theme="custom" 时的背景/文字色 */
  bgColor?: string;
  fgColor?: string;
  /** 页边距 px（分页模式生效） */
  margin?: number;
  /** v29 PDF 引擎专用缩放：预设适应模式或百分比（50-300，100=原始大小）；foliate 引擎忽略 */
  zoom?: "page-width" | "page-fit" | number;
}

export interface ReaderTocItem {
  label: string;
  href: string;
  subitems?: ReaderTocItem[];
}

/** 提取单元信息（v48 批1，§4.19-4）：文档序的原子文本区间锚。
 *  foliate 引擎 = spine section（anchor 即 section href）；PDF 引擎 = 逐页（anchor = "pdfpage:<0基页码>"，与目录 href 同域）。
 *  目录锚（可含 #fragment）经 baseOf 归一后匹配到单元；anchor 可回喂 getSectionText / goTo。 */
export interface SectionUnitInfo {
  anchor: string;
}

/** 打开书的数据源：原书字节（EPUB/MOBI/FB2/CBZ/PDF） */
export type BookSource = {
  kind: "bytes";
  /** 整本字节（PDF、合成 EPUB）；与 file 二选一 */
  bytes?: Uint8Array;
  /** 按需读取的文件（D457：EPUB / 被动兼容电子书） */
  file?: BookFile;
  /** 文件名（供内核识别格式） */
  name: string;
};

export interface RelocateInfo {
  location: ReaderLocation;
  /** 全书进度 0-1 */
  fraction: number;
  /** foliate 引擎的章节索引；PDF 引擎为空（按页定位） */
  chapterIndex?: number;
  chapterHref?: string;
}

export interface LinkInfo {
  internal: boolean;
  href: string;
}

/**
 * 正文内缩放手势（v49.181 / D351）：适配器在正文源捕获 Ctrl/Cmd + 滚轮并原样上报。
 * 触控板双指捏合在 Chromium 里会被合成为 ctrlKey=true 的 wheel 事件，因此同一通道覆盖
 * 「Ctrl+鼠标滚轮」与「触控板捏合/张开」；壳层负责换算步进与持久化。
 */
export interface ZoomGestureInfo {
  deltaY: number;
  /** WheelEvent.deltaMode（0=pixel / 1=line / 2=page） */
  deltaMode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/** 正文内指针抬起载荷（宿主视口坐标 + 指针事件的修饰位；修饰位供多段选择判定，见 §6.8-11） */
export interface ContentPointerUpInfo {
  x: number;
  y: number;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
}

/**
 * 正文内指针按下载荷（v48.39 / D79）：与 pointerup 同形（宿主坐标 + 修饰位）。
 * 多段选择按**手势全程**判定修饰键（起手或收尾任一按住＝加选），壳层据此在起手采样；
 * 坐标字段仅为载荷同形而存在，壳层暂不消费。
 */
export type ContentPointerDownInfo = ContentPointerUpInfo;

/** 源文档锚点几何（v48.24 批3 §4「文中留痕」的写入侧）：当前选区在**源文档**里的落点。
 *  PDF＝0 基页码 + 该页内**百分比矩形**（0-100，与 occlusion 同一坐标口径，换算走同一实现面）；
 *  EPUB 不回矩形（cfi 已表达位置，见 ReaderSelection.cfi）。 */
export interface SourceAnchorGeometry {
  pageIndex?: number;
  rects?: { x: number; y: number; w: number; h: number; ord: number }[];
}

/** 文中留痕（v48.24 批3 §4）：一条根摘录在**文档正文里**的只读标记。
 *  数据面由壳层给（源＝根摘录 `contextRef.sourceAnchor`），**绘制与命中全在内核**——
 *  页容器/章节 iframe 的 DOM 只在 adapter 里碰（防腐层纪律），业务层拿不到。 */
export interface ReaderDocMark {
  /** 摘录 id：指针事件与浮层都按它回查数据 */
  id: string;
  /** 标记原文（浮层第一行）＝摘录正文 */
  text: string;
  /** 读者批注（有则 PDF 加角标、浮层多一行） */
  comment?: string | null;
  /** 批 4（R33/Task 16）：批注色（色板 id 或 #hex）——角标**必须**跟随它（§5.2 硬约束①） */
  color?: string | null;
  /** 批 4（R39/Task 16）：分族——`highlight`＝纯高亮（**不画角标**，§5.4） */
  kind?: "highlight" | "extract";
  /** v48.41（D81）：标记形式——`underline`＝透明底+批注色下划线；缺省＝底色高亮 */
  annotationType?: "highlight" | "underline";
  /** 已制卡数（浮层信息行） */
  cardCount?: number;
  /** EPUB：根锚 cfi（cfi → Range 画 ::highlight） */
  cfi?: string;
  /** PDF：0 基页码 + 该页内百分比矩形 */
  pageIndex?: number;
  rects?: { x: number; y: number; w: number; h: number; ord?: number }[];
}

/** 文中标记的指针事件载荷（宿主视口坐标；rect＝命中标记的包围盒，浮层按它定位） */
export interface MarkPointerInfo {
  /** 指针进入的标记 id；null＝离开了全部标记（markHover 专用） */
  id: string | null;
  rect: ReaderRect | null;
}

/** 结构强调（2026-10-18 阅读透镜 v2）：图谱节点对应的正文段落。按首尾原文探针在该单元里找回 Range，
 *  只画绘制层（CSS Custom Highlight），不碰正文 DOM。tone：focus＝图谱焦点（正在读 / 点选的那一点），hover＝指针停在图里某个节点上。 */
export interface ReaderStructureRegion {
  key: string;
  /** 提取单元锚（与 getSectionAnchors 同口径） */
  unitAnchor: string;
  /** 段首原文（≤32 字） */
  head: string;
  /** 段尾原文（≤32 字） */
  tail: string;
  tone: "focus" | "hover";
}

/** 结构流：段落定位（只找 Range、不画任何东西；STRUCTURE-FLOW-PLAN §4.1） */
export interface ReaderStructureTarget {
  key: string;
  nodeId: string;
  unitAnchor: string;
  head: string;
  tail: string;
}
/** 结构流：宿主 client 坐标（与 getSelectionGeometry 同一坐标系），已裁到正文视口 */
export interface ReaderParagraphBox {
  key: string;
  nodeId: string;
  block: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  column: number;
  clipTop: boolean;
  clipBottom: boolean;
  /** §13.3：所在章节下标，以及章节文档坐标（＝iframe 视口坐标 + 文档自身滚动；不裁剪，滚动时不变） */
  doc?: number;
  cTop?: number;
  cBottom?: number;
  cLeft?: number;
  cRight?: number;
}
export interface ReaderStructureGeometry {
  seq: number;
  viewport: { left: number; top: number; right: number; bottom: number };
  /** 按 left 升序 */
  columns: { left: number; right: number }[];
  boxes: ReaderParagraphBox[];
  /** 可见文本版心 */
  text: { left: number; right: number } | null;
}
/** 结构流：按阅读顺序在视口内取样（frac∈[0,1]，双栏时先左栏后右栏；§12.4.1） */
export interface ReaderReadingProbe {
  frac: number;
  unitAnchor: string;
  text: string;
}

export interface ReaderKernel {
  open(source: BookSource, init?: { location?: ReaderLocation }): Promise<void>;
  /** 跳转：CFI 位置 / 页码（PDF 引擎）/ 章节索引 / 目录 href / 文本搜索定位（返回是否发生导航） */
  goTo(target: ReaderLocation | { pageIndex: number } | { chapterIndex: number } | { href: string } | { search: string }): Promise<boolean>;
  /**
   * 段落精确定位（D338，可选能力）：先进 unitAnchor 所在单元，再在该单元正文里按首尾探针
   * （与 setStructureTargets 同一套 findFlatSpan 口径）找到段落并滚到段首。
   * 找不到段落时返回 false（调用方自行兜底），不做整书文本搜索。
   */
  goToText?(t: { unitAnchor: string; head: string; tail?: string }): Promise<boolean>;
  /** 按标记 id 精确定位，并仅使用引擎支持的锚点（EPUB：CFI；PDF：pageIndex + rects）。
   *  无匹配标记或锚点不可解析时返回 false；不回退到文本搜索。 */
  goToMark(id: string): Promise<boolean>;
  /** 翻页（异步：杜绝「翻页后立刻读位置拿到旧值」的竞态）；boolean=是否发生导航（书边界返回 false） */
  next(): Promise<boolean>;
  prev(): Promise<boolean>;
  setMode(mode: ReaderModeConfig): Promise<void>;
  applyAppearance(appearance: ReaderAppearance): void;
  getTOC(): ReaderTocItem[];
  /** 提取单元清单（v48 批1 §4.19-4，可选能力）：文档序单元锚数组，线性化坐标系的基础。
   *  引擎未实现（如旧 fake）时业务侧走降级路径（无导图/预览取不到文）。 */
  getSectionAnchors?(): SectionUnitInfo[];
  /** 按提取单元取正文文本（v48 批1 §4.19-4，可选能力，全格式通用，确定性）：
   *  无 endAnchor 取 start 单元自身；有 endAnchor 取 [start, end)（自 start 单元起、至 end 单元开始前，跨单元以 \n 拼接）。
   *  文本形态（canonical）：块间 \n 分隔、块内空白折叠——AI 引文与本地逐字校验必须同用本函数输出，禁止另行归一。 */
  getSectionText?(startAnchor: string, endAnchor?: string): Promise<string>;
  /** 诊断 P3-f：同一文件里有多个目录项时，按文件内 #fragment 切段取文（canonical 同上）。
   *  返回 fragments.length + 1 段：[文件开头, 首个片段) [片段1, 片段2) … [末片段, 文件尾)；找不到的片段返回 ""、其文字留在前一段。 */
  getSectionTextParts?(anchor: string, fragments: string[]): Promise<string[]>;
  /** 当前选区语义数据（制卡管线唯一入口）；无选区返回 null */
  getSelection(): ReaderSelection | null;
  /** D121 §2.3（可选能力）：选区前 2 段 / 后 1 段文字（before ≤600、after ≤400，段内空白归一）；
   *  仅用于 AI 制卡判断归属与前提，禁止对其出卡。无选区或取不到返回 null。 */
  getSelectionContext?(): { before: string; after: string } | null;
  /** D441（可选能力）：当前已载入正文的一段文字，只用来判断正文是哪种语言 */
  getLoadedText?(): string;
  /** 正文图片定位（v35）：按 alt/周边文字找回原图并滚动到可见；命中返回宿主坐标框，未命中返回 null */
  locateImage?(query: ImageLocateQuery): Promise<ImageLocateHit | null>;
  /** 选区几何（宿主视口坐标）；仅供浮动菜单定位，非语义数据 */
  getSelectionGeometry(): ReaderRect | null;
  /** 清除当前选区（选区菜单动作完成后由壳层调用） */
  deselect(): void;
  /**
   * 多段选择高亮（v48.23 / D61 §6.8-11）：以 CSS Custom Highlight API 在当前选区文档上
   * 并入/移除一段高亮，**不碰正文 DOM**（EditableText 的「React 不接管子节点」契约不受影响）。
   * action 由壳层按修饰键语义给出（replace/append/remove），内核只负责「画到哪一篇文档上」。
   * 引擎不支持时可不实现（壳层按可选能力调用）——此时多段采集与载荷落库仍然成立。
   */
  multiSelectHighlight?(action: "replace" | "append" | "remove"): void;
  /** 清空多段选择高亮（选区清空 / 菜单动作完成 / Esc / 章切换） */
  clearMultiSelectHighlight?(): void;
  /**
   * 文中留痕（v48.24 批3 §4，可选能力）：把「本文档的根摘录标记」交给内核绘制。
   * PDF＝文本层之上的矩形覆盖层；EPUB＝cfi→Range 的 CSS Custom Highlight。两者都不碰正文 DOM。
   * 壳层只给数据；引擎不支持时可不实现（壳层按可选能力调用）。
   * 每次调用整体替换当前标记列表；`goToMark` 按标记 id 精确匹配，并仅使用引擎支持的锚点（EPUB：CFI；PDF：pageIndex + rects）。
   * 无匹配标记或锚点不可解析时返回 false，不回退到文本搜索。
   */
  setDocumentMarks?(marks: ReaderDocMark[]): void;
  /**
   * **引擎侧位置序**（D67 §3，可选能力）：当前可解析成段的标记 id，按文档序（EPUB＝章节序 + Range
   * 文档序）。CFI 只在引擎里 resolve，数据面比不了——PDF 的位置序由数据面算（pageIndex + 首矩形
   * 几何，见 buildAnnotationItems），故 PDF 内核不需要实现它。
   * 不在列＝当前不可解析（老 CFI / 章节未加载）／根本没有锚；调用方按稳定回退接在已定位之后。
   */
  getMarkOrder?(): string[];
  /**
   * 视口**页内锚点**快照/还原（D2/§7，可选能力，仅 PDF 数值缩放需要）：
   * 侧栏开合会改变引擎容器宽度——fit 模式（page-width/page-fit）由 pdf.js 自适应重算 scale，
   * 按契约只保「当前页」；而数值缩放下容器变窄会把正看着的页内那一点挤出视口。
   * 快照＝当前页 + 视口左上角落在**该页内容框**里的点（px，与 sourceAnchor.rects 同一参考系）；
   * 还原＝按当前几何把该点推回视口左上角（越界时尽力而为）。
   */
  captureViewPoint?(): { pageIndex: number; x: number; y: number } | null;
  restoreViewPoint?(point: { pageIndex: number; x: number; y: number }): boolean;
  /**
   * 当前**生效**缩放百分比（v49.181 / D351，可选能力，仅 PDF）：`appearance.zoom` 为
   * page-width/page-fit 时用共同显示页宽除以首页原始宽度，供快捷键和手势接续缩放（D358）。
   * 未就绪 / 引擎无此概念时返回 null（调用方按 100% 起步）。
   */
  getZoomPercent?(): number | null;
  /**
   * 源锚几何采集（v48.24 批3 §4，可选能力）：当前选区在源文档里的落点（PDF 回页内百分比矩形），
   * 供摘录的 `contextRef.sourceAnchor` 落库——留痕据此重画。无选区/引擎无几何概念时返回 null。
   */
  getSourceAnchor?(): SourceAnchorGeometry | null;
  getCurrentLocation(): ReaderLocation | null;
  /**
   * 阅读位置探针（2026-10-18 阅读透镜，可选能力）：当前阅读位置所在的提取单元锚（与 getSectionAnchors 同口径）
   * + 该处正文的一小段（所在段落开头 ≤80 字，空白已归一）。主进程据此在线性化原文里定位块号 → 图谱节点。
   * 取不到正文片段时 text 为空串（按单元开头定位）；引擎未就绪返回 null。
   */
  getReadingProbe?(): { unitAnchor: string; text: string } | null;
  /**
   * 结构强调（2026-10-18 阅读透镜 v2，可选能力）：整体替换当前强调段；空数组＝清空。
   * 章节重新加载后由内核自行重画；找不到探针的段静默跳过。
   */
  setStructureHighlights?(regions: ReaderStructureRegion[]): void;
  /**
   * 结构流（STRUCTURE-FLOW-PLAN §4.1，可选能力）：整体替换「结构流要高亮的段落」目标；
   * 内核只找 Range、不画任何东西（绘制在宿主层）。空数组＝清空。
   */
  setStructureTargets?(targets: ReaderStructureTarget[]): void;
  /**
   * 结构流几何采样（§4.2 / §13.3.1，可选能力）：返回当前已加载文档里目标段落的 box（宿主 client 坐标、
   * 已裁到正文视口），以及视口 / 栏 / 版心。`all=true` 时返回全部目标段落（不按视口纵向过滤；横向仍过滤，
   * 供滚动模式把正文矩形画进 iframe）。PDF 不实现（宿主静默降级为只画节点列）。
   */
  getStructureGeometry?(opts?: { all?: boolean }): ReaderStructureGeometry | null;
  /**
   * 结构流：按阅读顺序在视口内多点取样（§12.4.1，可选能力）。frac∈[0,1]，双栏时按「左栏→右栏」
   * 一条长带分布；返回该点所在段落开头的文字与提取单元锚。引擎不支持 / 全部落空时宿主退回单探针。
   */
  getReadingProbes?(fracs: number[]): ReaderReadingProbe[];
  /** §13.3.1：正文滚动的逐帧通知（同步回调；foliate＝renderer 的 scroll 事件） */
  onContentScroll?(cb: () => void): () => void;
  /** §13.3.1：各已加载章节文档原点此刻的屏幕坐标（＝iframe 的 client rect − 文档自身滚动）；每帧调用，只做读取 */
  getFrameOffsets?(): Record<number, { left: number; top: number }>;
  /** §13.3.1：在正文文档内绘制段落高亮矩形（随正文原生滚动）；传 [] 表示淡出并清除 */
  destroy(): void;
  /** 重定位（进度/统计/目录高亮数据源） */
  on(event: "relocate", handler: (info: RelocateInfo) => void): () => void;
  /** 链接点击（internal=false 为外链，壳层负责系统浏览器打开并已拦截默认行为） */
  on(event: "link", handler: (info: LinkInfo) => void): () => void;
  /** 正文内指针抬起（宿主坐标 + 指针事件的修饰位——多段选择按住 Ctrl 再选时判定用） */
  on(event: "contentPointerUp", handler: (pos: ContentPointerUpInfo) => void): () => void;
  /** 正文内指针按下（v48.39 / D79，载荷与 pointerup 同形）——多段选择按手势全程判定修饰键的起手采样点 */
  on(event: "contentPointerDown", handler: (pos: ContentPointerDownInfo) => void): () => void;
  /** 正文图片点击（v25）：壳层据此进入图片聚焦（上浮 + 周围模糊 + 选区工具条） */
  on(event: "imageClick", handler: (image: ReaderImageRef) => void): () => void;
  /** 指针进入/离开文中标记（v48.24 批3 §4）：壳层据此出浮层（原文 + 批注 + 已制卡数 + 就此制卡） */
  on(event: "markHover", handler: (info: MarkPointerInfo) => void): () => void;
  /** 点中文中标记（v48.24 批3 §4）：壳层据此钉住浮层（标记只读，编辑永远在卡片上做） */
  on(event: "markClick", handler: (info: MarkPointerInfo) => void): () => void;
  /** 正文内缩放手势（v49.181 / D351）：Ctrl/Cmd+滚轮与触控板捏合统一上报原始 wheel 载荷 */
  on(event: "zoomGesture", handler: (info: ZoomGestureInfo) => void): () => void;
}
