// 外观解析：把用户设置（settings.theme.reader）解析为内核可直接应用的具体颜色/字体。
// 主题预设与自定义色都在这里归一，adapter 只认具体值。
import type { ReaderAppearance, ReaderTheme } from "../kernel";

/**
 * D130 R3：个性化扩展外观字段——宿主设置面（readerSettings.appearance）与 resolveAppearance
 * 输出共有。内核接口 ReaderAppearance（kernel.ts）保持不动，业务层经本类型读取扩展字段；
 * adapter 在外观写入面（applyRendererSettings）收窄消费（v48.24 起 adapter 内 cast 同一先例）。
 */
export interface ReaderAppearanceEx extends ReaderAppearance {
  /** 版心宽度 px（480–1200，默认 720＝vendor 默认＝存量零变化）：滚动模式的排版余白＝
   *  「页边距」在滚动模式的对应物（新增解释，设计稿 §4.3b）；分页列宽的上限。 */
  maxInlineSize?: number;
  /** D241：翻页动效（存储字段）——"glide"＝滑行翻页 + 跨章淡入（默认）/ "none"＝瞬切。
   *  取代 D130 的 `turnAnimated` 存储字段：旧字段多为归一口顺手写入的 false（不代表用户意愿），
   *  故整体退役、读侧忽略；缺省一律按 "glide"。 */
  turnEffect?: TurnEffect;
  /** 翻页动效**生效值**（resolveAppearance 输出，不入存储）：turnEffect="glide" 且动效未被系统
   *  reduce-motion / 应用「动效」设置关闭时为 true → adapter 给 paginator 挂 `animated` 属性。 */
  turnAnimated?: boolean;
  /** D243：忽略出版方字体/字重（默认 false）。开启后正文使用应用字体与 400 字重；
   *  标题、strong/b、code/pre 保留语义字重/等宽字体。仅影响阅读 iframe，PDF 不适用。 */
  ignorePublisherFont?: boolean;
  /** D297：用户**显式选过**纸白（存储字段，仅 true 才落盘）。区分「默认的纸白（旧版默认值，等同未选）」
   *  与「用户主动选的纸白」——前者迁移为 "auto"（跟随应用明暗），后者永远保持纸白。 */
  themeExplicit?: boolean;
}

export type TurnEffect = "glide" | "none";

/** D130 R3：命名自定义主题（速记本语义：应用＝写 custom 档色值，**不回写**条目本身，避免别名漂移） */
export interface CustomThemeEntry {
  id: string;
  name: string;
  bgColor: string;
  fgColor: string;
  createdAt: number;
}

export interface ReaderSettings {
  mode: { flow: "scrolled" | "paged"; spread?: boolean };
  appearance: ReaderAppearanceEx;
  /** D130 R3：已保存的命名主题（≤12 套；读侧归一＝唯一安全边界，主进程写侧不做结构校验） */
  customThemes?: CustomThemeEntry[];
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  mode: { flow: "scrolled" },
  appearance: { theme: "auto", ignorePublisherFont: false },
  customThemes: []
};

const PRESETS: Record<Exclude<ReaderTheme, "custom" | "auto">, { bg: string; fg: string }> = {
  paper: { bg: "#fafaf8", fg: "#1a1a1a" },
  // 存储键 sepia 保持不变（兼容存量设置），显示名「雨林日」；配色＝雨林皮肤浅色档（--paper / --ink）。
  // v49.192 / D364：bg 必须与 src/skins/claude/claude.css 的 --paper 逐值相同——皮肤改色时此处要同步
  // （两处是同一份事实的两份声明，本仓无自动派生，改皮肤浅色档 --paper 后务必同改本行）。
  // 守护测试：tests/d364-reader-preset-skin-sync.test.cjs（任一侧没同步立即红）。
  sepia: { bg: "#fcfaf5", fg: "#22302a" },
  // 雨林夜：配色＝雨林皮肤深色档（--paper / --ink）；深色档未改动时此处不动
  forestNight: { bg: "#133b2b", fg: "#f3eedf" },
  dark: { bg: "#141414", fg: "#c9c9c9" }
};

/** 当前是否处于雨林（claude）皮肤——「跟随应用」据此直接取雨林日/雨林夜 */
function isRainforestSkin(): boolean {
  try {
    return typeof document !== "undefined" && !!document.body && document.body.classList.contains("skin-claude");
  } catch {
    return false;
  }
}

// 多语言默认字体栈：中日韩 + 拉丁全覆盖（阅读器须支持各种语言）。
// D245：默认改无衬线（黑体）——用户 2026-10-27 反馈「衬线字体看着太累，无衬线更清晰」。
// Noto Sans SC（常规 400 档，自带拉丁字形，中西文同族）居首，其后是思源黑体与各平台系统黑体
// （苹方 / 冬青 / 微软雅黑）；宋体/明朝体不再进入默认栈，避免只装粗体宋字的平台整页变粗。
// 出版方 EPUB / 文件自带的 font-family 仍然优先（默认栈只在书没有表态的地方兜底）；
// 需要连出版方字体一起覆盖时用 `ignorePublisherFont` 开关。显式自选字体不变。
export const DEFAULT_READER_FONT_STACK =
  '"Noto Sans SC", "Noto Sans CJK SC", "Source Han Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
/** D241：默认正文字号（17 → 18：桌面阅读距离下 18px 正文更从容，720px 版心≈每行 40 个全角字） */
export const DEFAULT_READER_FONT_SIZE = 18;
/** v49.181 / D351：快速缩放的统一边界——设置页字号滑杆与快捷手势共用同一值域 */
export const READER_FONT_SIZE_MIN = 10;
export const READER_FONT_SIZE_MAX = 40;
/** 阅读页百分比缩放值域（PDF 百分比；v49.181 / D352 起 EPUB 等重排格式共用） */
export const READER_ZOOM_MIN = 50;
export const READER_ZOOM_MAX = 300;
/**
 * v49.181 / D352：阅读页百分比缩放 → 注入章节文档的 CSS zoom 系数。
 * 仅数值档生效（50–300）；"page-width"/"page-fit"/缺省一律视为 100%（1）。
 * PDF 由 pdf.js 自己消费同一字段，不走本函数。
 */
export function readerZoomFactor(zoom: ReaderAppearance["zoom"]): number {
  return typeof zoom === "number" && Number.isFinite(zoom) && zoom >= READER_ZOOM_MIN && zoom <= READER_ZOOM_MAX
    ? zoom / 100
    : 1;
}
const READER_CODE_FONT_STACK =
  '"JetBrains Mono", "Cascadia Code", "SF Mono", Menlo, Consolas, "Liberation Mono", "Noto Sans Mono CJK SC", monospace';
/** 默认字体栈下按语言换用对应地区字形（D245：日文 / 繁体 / 韩文同样走黑体，仅换地区字形）——仅在用户未自定义字体时注入 */
const LANG_FONT_OVERRIDES: [string, string][] = [
  [':lang(ja)', '"Noto Sans CJK JP", "Noto Sans JP", "Source Han Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Meiryo", sans-serif'],
  [':lang(zh-Hant), :lang(zh-TW), :lang(zh-HK), :lang(zh-MO)', '"Noto Sans CJK TC", "Noto Sans TC", "Noto Sans CJK HK", "Source Han Sans TC", "PingFang TC", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif'],
  [':lang(ko)', '"Noto Sans CJK KR", "Noto Sans KR", "Source Han Sans K", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif']
];

// ---------- D130 R3：新增字段归一（写侧宽松、读侧钳制封闭非法值域，同 growthFeedback 双侧归一先例） ----------

export const CUSTOM_THEMES_MAX = 12;
export const MAX_INLINE_SIZE_MIN = 480;
export const MAX_INLINE_SIZE_MAX = 1200;
export const DEFAULT_MAX_INLINE_SIZE = 720;

const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** maxInlineSize：非数值或越界（<480 / >1200）→ 720；边界 480/1200 保留。 */
export function clampMaxInlineSize(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= MAX_INLINE_SIZE_MIN && v <= MAX_INLINE_SIZE_MAX
    ? v
    : DEFAULT_MAX_INLINE_SIZE;
}

/**
 * customThemes：非数组 → []；逐条清洗（id 非空串、name 非空串且截 24 字符、bgColor/fgColor 为
 * #rrggbb、createdAt 有限数值；非法条目丢弃）；id 重复保留首条；超 12 条**保新弃旧**
 * （按 createdAt 降序取前 12）。
 */
export function normalizeCustomThemes(v: unknown): CustomThemeEntry[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: CustomThemeEntry[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>;
    const id = typeof t.id === "string" ? t.id.trim() : "";
    if (!id || seen.has(id)) continue;
    if (typeof t.name !== "string") continue;
    const name = t.name.trim().slice(0, 24);
    if (!name) continue;
    if (typeof t.bgColor !== "string" || !HEX6.test(t.bgColor)) continue;
    if (typeof t.fgColor !== "string" || !HEX6.test(t.fgColor)) continue;
    if (typeof t.createdAt !== "number" || !Number.isFinite(t.createdAt)) continue;
    seen.add(id);
    out.push({ id, name, bgColor: t.bgColor, fgColor: t.fgColor, createdAt: t.createdAt });
  }
  if (out.length <= CUSTOM_THEMES_MAX) return out;
  return out.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, CUSTOM_THEMES_MAX);
}

/** reduce-motion 生效判定（node 环境无 matchMedia → 恒 false，纯函数语义在单测中确定）。
 *  D241：同时尊重应用内「动效」设置——body 的 motion-off / motion-reduced 类（D170 三态，App 落类）。 */
function prefersReducedMotion(): boolean {
  try {
    if (typeof document !== "undefined" && document.body) {
      const cls = document.body.classList;
      if (cls.contains("motion-off") || cls.contains("motion-reduced")) return true;
    }
    return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** D241：翻页动效存储字段归一（缺省/非法 → "glide"） */
export function normalizeTurnEffect(v: unknown): TurnEffect {
  return v === "none" ? "none" : "glide";
}

/**
 * D130 R3：readerSettings 读侧统一归一口——合并既有「DEFAULT 兜底 + 逐字段展开」与新增字段钳制。
 * Reader.tsx 与 SettingsPanel.tsx 两处读侧同用（与 annotationSettings 读侧同一份归一的项目先例一致）。
 * 存量 settings（无新字段）解析结果与 D130 之前的展开逻辑逐字段相等（tests/reader.appearance.test.cjs 守护）。
 */
export function normalizeReaderSettings(s: unknown): ReaderSettings {
  const raw = (s && typeof s === "object" ? s : {}) as {
    mode?: Partial<ReaderSettings["mode"]>;
    appearance?: Partial<ReaderAppearanceEx>;
    customThemes?: unknown;
  };
  const appearance: ReaderAppearanceEx = {
    ...DEFAULT_READER_SETTINGS.appearance,
    ...(raw.appearance ?? {}),
    maxInlineSize: clampMaxInlineSize(raw.appearance?.maxInlineSize),
    turnEffect: normalizeTurnEffect(raw.appearance?.turnEffect),
    ignorePublisherFont: raw.appearance?.ignorePublisherFont === true
  };
  // D241：旧存储字段 turnAnimated 退役（生效值只由 resolveAppearance 产出，不回写存储）
  delete appearance.turnAnimated;
  // D297：主题归一——非法值 → auto；旧版默认值 "paper"（无 themeExplicit 标记）迁移为 auto；
  // themeExplicit 只在「显式纸白」时落盘（auto/羊皮/暗夜/自定义本身就是显式或跟随，不需要标记）
  const rawTheme = appearance.theme as string;
  if (rawTheme !== "auto" && rawTheme !== "paper" && rawTheme !== "sepia" && rawTheme !== "forestNight" && rawTheme !== "dark" && rawTheme !== "custom") {
    appearance.theme = "auto";
  } else if (rawTheme === "paper" && raw.appearance?.themeExplicit !== true) {
    appearance.theme = "auto";
  }
  if (appearance.theme === "paper") appearance.themeExplicit = true;
  else delete appearance.themeExplicit;
  return {
    mode: { ...DEFAULT_READER_SETTINGS.mode, ...(raw.mode ?? {}) },
    appearance,
    customThemes: normalizeCustomThemes(raw.customThemes)
  };
}

/**
 * D297：阅读主题与应用明暗的关系（Apple Books / Kindle / Kobo 同款模型）——
 * 「自动」（默认）＝跟随应用明暗：浅色档→纸白、深色档→暗夜；用户手动选了具体主题＝覆盖，
 * 不再随应用明暗变化。`baseTone` 是**应用设置解析出的明暗**（不是阅读中临时覆盖后的档）。
 * 输出的 theme 永远是具体主题（"auto" 在此解析掉）。
 */
export function resolveAppearance(
  s: ReaderSettings | null,
  baseTone: "light" | "dark" = "light",
  rainforest: boolean = isRainforestSkin()
): ReaderAppearanceEx {
  const a = s?.appearance ?? DEFAULT_READER_SETTINGS.appearance;
  // 「跟随应用」：雨林皮肤 → 雨林日/雨林夜；其它皮肤 → 纸白/暗夜
  const autoTheme: Exclude<ReaderTheme, "auto"> = rainforest
    ? (baseTone === "dark" ? "forestNight" : "sepia")
    : (baseTone === "dark" ? "dark" : "paper");
  const theme: Exclude<ReaderTheme, "auto"> = a.theme === "auto" ? autoTheme : a.theme;
  const preset = theme === "custom" ? null : PRESETS[theme];
  // v29 PDF 缩放：预设字符串或 50-300 百分比，非法值回退适应宽度
  const zoom = a.zoom === "page-width" || a.zoom === "page-fit" ? a.zoom
    : typeof a.zoom === "number" && a.zoom >= READER_ZOOM_MIN && a.zoom <= READER_ZOOM_MAX ? a.zoom
    : "page-width";
  return {
    theme,
    fontFamily: a.fontFamily?.trim() || DEFAULT_READER_FONT_STACK,
    fontSize: a.fontSize && a.fontSize >= READER_FONT_SIZE_MIN && a.fontSize <= READER_FONT_SIZE_MAX ? a.fontSize : DEFAULT_READER_FONT_SIZE,
    lineHeight: a.lineHeight && a.lineHeight >= 1.2 && a.lineHeight <= 2.4 ? a.lineHeight : 1.7,
    bgColor: theme === "custom" && a.bgColor ? a.bgColor : preset?.bg ?? PRESETS.paper.bg,
    fgColor: theme === "custom" && a.fgColor ? a.fgColor : preset?.fg ?? PRESETS.paper.fg,
    // D130 修正：margin 钳制改 null 判等（旧 `a.margin &&` 的 falsy 写法令 0 失效→48）——
    // 本批新增 0–120 滑杆后 0 成为可设值，按 R3「看着能调、调了没反应＝硬缺陷」必须生效；
    // margin 此前无任何 UI 写入口，存量数据不受影响（除手工 settings.json 写过 0 的极端情形）
    margin: a.margin != null && a.margin >= 0 && a.margin <= 120 ? a.margin : 48,
    zoom,
    // D130 R3：版心宽度（读侧钳制）。D241：翻页动效默认开（turnEffect 缺省 glide）；
    // reduce-motion / 应用动效关闭时强制不挂 animated——设置项仍可改、存储保留意愿
    maxInlineSize: clampMaxInlineSize(a.maxInlineSize),
    turnEffect: normalizeTurnEffect(a.turnEffect),
    turnAnimated: normalizeTurnEffect(a.turnEffect) === "glide" && !prefersReducedMotion(),
    ignorePublisherFont: a.ignorePublisherFont === true
  };
}

/**
 * D242：阅读主题的明暗档——决定整个应用界面（顶栏 / 控件 / 浮层）随阅读主题切到浅色还是深色档。
 * 暗夜＝深；纸白/羊皮＝浅；自定义＝按背景色相对亮度判定（< 0.4 视为深底）。
 * D297：入参应是 resolveAppearance 的输出（theme 已是具体主题）；未解析的 "auto" 按浅色处理。
 */
export function readerThemeTone(a: ReaderAppearance): "light" | "dark" {
  if (a.theme === "dark" || a.theme === "forestNight") return "dark";
  if (a.theme !== "custom") return "light";
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(a.bgColor ?? "");
  if (!m) return "light";
  const lin = (h: string) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(m[1]) + 0.7152 * lin(m[2]) + 0.0722 * lin(m[3]);
  return lum < 0.4 ? "dark" : "light";
}

/** 封面压扁修复：为滚动模式下的 svg[viewBox] 显式设定 aspect-ratio（Chromium 对百分比宽 svg 的
 *  height:auto 不能稳定从 viewBox 推导固有比，需 JS 逐个写入）。 */
export function fixSvgAspect(doc: Document) {
  for (const svg of Array.from(doc.querySelectorAll("svg"))) {
    const vb = svg.getAttribute("viewBox") || svg.getAttribute("viewbox");
    if (!vb) continue;
    const parts = vb.split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      svg.style.aspectRatio = `${parts[2]} / ${parts[3]}`;
      svg.style.height = "auto";
    }
  }
}

/**
 * D241：字体栈清洗——旧实现把整串栈 JSON.stringify 成**一个**带引号的字体名
 * （`"\"Source Han Serif SC\", …"`），浏览器按单一（不存在的）字体名匹配失败，默认栈从未生效、
 * 正文一直落在系统默认字体上（中文无衬线 + 西文 Times 的混排）。改为逐项解析：已加引号的原样保留，
 * 通用族名（serif 等）保留关键字，其余逐项加引号；剔除可逃逸出声明的字符（; { } < > \）。
 */
const GENERIC_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math", "emoji", "fangsong"]);
export function cssFontFamily(stack: string | undefined): string {
  const out: string[] = [];
  for (const part of String(stack ?? "").replace(/[;{}<>\\]/g, "").split(",")) {
    const name = part.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/["']/g, "").trim();
    if (!name) continue;
    out.push(GENERIC_FAMILIES.has(name.toLowerCase()) ? name.toLowerCase() : JSON.stringify(name));
  }
  return out.length ? out.join(", ") : "serif";
}

/**
 * D241：正文排版层——全部包在 :where() 里（特异度 0）：出版方 EPUB 自带的样式一律优先，
 * 只在书没有表态的地方（粘贴书 / TXT / Markdown / Word / HTML 合成书、简陋 EPUB）兜底成考究的默认值。
 * 颜色一律由 currentColor 派生（随阅读主题与自定义文字色自动成立）；圆角取宿主皮肤 Token 求值后的字面值。
 */
function proseCss(radius: string): string {
  const line = (pct: number) => `color-mix(in srgb, currentColor ${pct}%, transparent)`;
  return [
    // 渲染质量：灰度抗锯齿、字距对、常用连字、光学尺寸；中西文之间自动留白（text-autospace，Chromium 140+）
    ":where(html) { -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; font-kerning: normal; font-variant-ligatures: common-ligatures; font-optical-sizing: auto; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }",
    ":where(body) { text-autospace: normal; line-break: strict; overflow-wrap: break-word; }",
    // 段落：段间距 0.8em（≈半行，段落感清楚又不松散）；中日文两端对齐；行尾避免孤字
    ":where(p) { margin-block: 0 0.8em; }",
    ":where(p, li, dd, blockquote, figcaption) { text-wrap: pretty; }",
    ":where(p:lang(zh), p:lang(ja), p:lang(ko)) { text-align: justify; }",
    // 标题：紧行高、半粗、两行时平衡断行、不与下文分页
    ":where(h1, h2, h3, h4, h5, h6) { line-height: 1.4; font-weight: 600; letter-spacing: 0.01em; text-wrap: balance; break-after: avoid; margin-block: 1.9em 0.7em; }",
    ":where(h1) { font-size: 1.6em; line-height: 1.32; margin-block: 0.4em 1.2em; letter-spacing: 0.02em; }",
    ":where(h2) { font-size: 1.3em; }",
    ":where(h3) { font-size: 1.12em; }",
    ":where(h4, h5, h6) { font-size: 1em; }",
    ":where(h1, h2, h3, h4, h5, h6) + :where(h1, h2, h3, h4, h5, h6) { margin-block-start: 0.4em; }",
    // 引文：细竖线 + 退一级的墨色，不用斜体（中文无真斜体）
    `:where(blockquote) { margin: 1.3em 0; padding: 0.05em 0 0.05em 1.15em; border-inline-start: 2px solid ${line(16)}; color: ${line(74)}; }`,
    ":where(blockquote) :where(p:last-child) { margin-block-end: 0; }",
    // 列表
    ":where(ul, ol) { margin-block: 0 0.8em; padding-inline-start: 1.6em; }",
    ":where(li) { margin-block: 0.28em; }",
    `:where(li)::marker { color: ${line(45)}; }`,
    // 分隔线：短而轻
    `:where(hr) { border: 0; border-block-start: 1px solid ${line(16)}; width: 36%; margin: 2.4em auto; }`,
    // 链接：随正文色 + 细下划线
    `:where(a) { color: inherit; text-decoration-line: underline; text-decoration-thickness: 1px; text-decoration-color: ${line(32)}; text-underline-offset: 0.22em; }`,
    // 代码
    ":where(code, kbd, samp, pre) { font-family: " + READER_CODE_FONT_STACK + "; font-size: 0.86em; font-variant-ligatures: none; }",
    `:where(:not(pre) > code) { padding: 0.1em 0.36em; border-radius: ${radius}; background: ${line(7)}; }`,
    `:where(pre) { margin: 1.2em 0; padding: 0.9em 1.1em; line-height: 1.6; border-radius: ${radius}; background: ${line(5)}; white-space: pre-wrap; overflow-wrap: anywhere; }`,
    ":where(pre code) { font-size: 1em; padding: 0; background: none; }",
    // 表格：横线表（无竖线），数字等宽对齐
    ":where(table) { border-collapse: collapse; margin: 1.3em 0; font-size: 0.92em; font-variant-numeric: tabular-nums; }",
    `:where(th, td) { padding: 0.5em 0.8em; border-block-end: 1px solid ${line(12)}; text-align: start; vertical-align: top; }`,
    `:where(th) { font-weight: 600; border-block-end-color: ${line(30)}; }`,
    // 图与图注
    ":where(figure) { margin: 1.6em 0; }",
    `:where(figcaption) { margin-block-start: 0.6em; font-size: 0.86em; line-height: 1.55; color: ${line(60)}; text-align: center; }`,
    // 上下标不撑开行距
    ":where(sup, sub) { line-height: 0; }"
  ].join("\n");
}

/** 宿主皮肤的小圆角 Token（--radius-xs）求值成字面值（iframe 里没有宿主 Token；默认瑞士皮肤＝0） */
function hostRadius(): string {
  try {
    if (typeof document === "undefined" || !document.body) return "0";
    const v = getComputedStyle(document.body).getPropertyValue("--radius-xs").trim();
    return /^[\d.]+(px|rem|em)?$/.test(v) ? v : "0";
  } catch {
    return "0";
  }
}

/** D243：强制字体作用域属性（同时挂 html/body，保证覆盖出版方 class 规则）。 */
const FORCE_FONT_ATTR = "data-d243-font-override";

/** D243：忽略出版方字体时的正文覆盖；标题/强调/代码保留语义字重与等宽字体。 */
function forcedPublisherFontCss(family: string): string {
  const scope = `html[${FORCE_FONT_ATTR}] body[${FORCE_FONT_ATTR}]`;
  return [
    "/* D243: ignore publisher typography */",
    `${scope} { font-family: ${family} !important; font-weight: 400 !important; }`,
    `${scope} :where(p, div, span, a, li, dd, blockquote, figcaption, section, article, td, th, h1, h2, h3, h4, h5, h6, strong, b, em, i, sup, sub) { font-family: inherit !important; font-weight: inherit !important; }`,
    `${scope} :where(strong, b) { font-weight: 700 !important; }`,
    `${scope} :where(h1, h2, h3, h4, h5, h6, th) { font-weight: 600 !important; }`,
    `${scope} :where(code, pre, kbd, samp) { font-family: ${READER_CODE_FONT_STACK} !important; font-weight: 400 !important; }`
  ].join("\n");
}

/**
 * 文字对比度兜底：出版方 / 转换工具常把正文色写死（p { color:#000 }、<font color>、行内 style），
 * 主题只给 body 设色，子元素自带颜色会盖过它——深色主题下黑字落在深色底上＝看不见。
 * 逐个有文字的元素量取「实际文字色 vs 实际底色」的对比度，低于阈值的打上 data-kc-fix 标记，
 * 由注入样式表里的 !important 规则改成可读色；对比度够的出版方配色（含刻意的彩色）原样保留。
 * 标记是纯属性（不动 DOM 结构 / 文本），CFI 与批注锚点不受影响；每次外观变更先清后算，主题互切不残留。
 */
const COLOR_FIX_ATTR = "data-kc-fix";
const COLOR_FIX_MIN_RATIO = 3;
const COLOR_FIX_DARK = "#1a1a1a";
const COLOR_FIX_LIGHT = "#f2f2f2";
type Rgba = [number, number, number, number];

function parseCssColor(input: string | null | undefined): Rgba | null {
  const t = String(input ?? "").trim().toLowerCase();
  if (!t) return null;
  if (t === "transparent") return [0, 0, 0, 0];
  const alphaOf = (s: string | undefined) => {
    if (s == null) return 1;
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return 1;
    return Math.min(1, Math.max(0, s.endsWith("%") ? n / 100 : n));
  };
  let m = /^rgba?\(([^)]+)\)$/.exec(t);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    if (p.length < 3) return null;
    const ch = p.slice(0, 3).map((x) => (x.endsWith("%") ? (parseFloat(x) / 100) * 255 : parseFloat(x)));
    if (ch.some((n) => !Number.isFinite(n))) return null;
    return [ch[0], ch[1], ch[2], alphaOf(p[3])];
  }
  m = /^color\(\s*srgb\s+([^)]+)\)$/.exec(t);
  if (m) {
    const p = m[1].split(/[\s/]+/).filter(Boolean);
    if (p.length < 3) return null;
    const ch = p.slice(0, 3).map((x) => parseFloat(x) * 255);
    if (ch.some((n) => !Number.isFinite(n))) return null;
    return [ch[0], ch[1], ch[2], alphaOf(p[3])];
  }
  m = /^#([0-9a-f]{6})$/.exec(t);
  if (m) {
    const v = m[1];
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16), 1];
  }
  return null;
}

function relLuminance(c: readonly number[]): number {
  const lin = (v: number) => {
    const x = Math.min(255, Math.max(0, v)) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

function contrastRatio(a: readonly number[], b: readonly number[]): number {
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const latestAppearance = new WeakMap<Document, ReaderAppearanceEx>();

function fixPublisherColors(doc: Document, a: ReaderAppearanceEx) {
  try {
    const win = doc.defaultView;
    if (!win || !doc.body || typeof doc.createTreeWalker !== "function" || typeof doc.querySelectorAll !== "function") return;
    for (const el of Array.from(doc.querySelectorAll(`[${COLOR_FIX_ATTR}]`))) el.removeAttribute(COLOR_FIX_ATTR);
    const page = parseCssColor(a.bgColor);
    if (!page) return;
    const HTML_NS = "http://www.w3.org/1999/xhtml";
    const owners = new Set<Element>();
    const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!/\S/.test(n.nodeValue ?? "")) continue;
      const el = n.parentElement;
      if (!el || el.namespaceURI !== HTML_NS) continue;
      const tag = el.localName;
      if (tag === "script" || tag === "style" || tag === "noscript") continue;
      owners.add(el);
    }
    type Back = { rgb: Rgba; own: boolean } | null;
    const backs = new Map<Element, Back>();
    const backOf = (el: Element | null): Back => {
      if (!el || el === doc.body || el === doc.documentElement) return { rgb: page, own: false };
      const hit = backs.get(el);
      if (hit !== undefined) return hit;
      const cs = win.getComputedStyle(el);
      let res: Back;
      if (cs.backgroundImage && cs.backgroundImage !== "none") res = null;
      else {
        const bg = parseCssColor(cs.backgroundColor);
        if (bg && bg[3] >= 0.5) {
          const k = bg[3];
          res = { rgb: [bg[0] * k + page[0] * (1 - k), bg[1] * k + page[1] * (1 - k), bg[2] * k + page[2] * (1 - k), 1], own: true };
        } else res = backOf(el.parentElement);
      }
      backs.set(el, res);
      return res;
    };
    for (const el of owners) {
      const fg = parseCssColor(win.getComputedStyle(el).color);
      // alpha≈0 是出版方刻意隐藏的文字（无障碍占位等），不替它显形
      if (!fg || fg[3] < 0.1) continue;
      const back = backOf(el);
      if (!back) continue;
      const k = fg[3];
      const shown = [fg[0] * k + back.rgb[0] * (1 - k), fg[1] * k + back.rgb[1] * (1 - k), fg[2] * k + back.rgb[2] * (1 - k)];
      if (contrastRatio(shown, back.rgb) >= COLOR_FIX_MIN_RATIO) continue;
      let kind: "fg" | "dark" | "light" = "fg";
      if (back.own) kind = relLuminance(back.rgb) > 0.4 ? "dark" : "light";
      el.setAttribute(COLOR_FIX_ATTR, kind);
    }
  } catch {
    // 兜底层：任何失败都退回出版方原色，不影响阅读
  }
}

/**
 * 向章节 iframe 文档注入外观样式（每次 section 加载与外观变更时调用；flow 用于按模式微调媒体规则）。
 * opts.cssZoom=false 用于固定版式（foliate-fxl）：它的 zoom 由 renderer 属性做 transform 缩放，
 * 再在文档里套一层 CSS zoom 会双重放大。
 */
export function injectAppearanceStyle(
  doc: Document,
  a: ReaderAppearanceEx,
  flow?: "scrolled" | "paged",
  opts?: { cssZoom?: boolean }
) {
  void flow;
  const id = "kernel-appearance";
  let style = doc.getElementById(id) as HTMLStyleElement | null;
  if (!style) {
    style = doc.createElement("style");
    style.id = id;
    doc.head.appendChild(style);
  }
  const family = cssFontFamily(a.fontFamily);
  const isDefaultStack = family === cssFontFamily(DEFAULT_READER_FONT_STACK);
  const force = a.ignorePublisherFont === true;
  const cssZoom = opts?.cssZoom !== false;
  const zoom = cssZoom ? readerZoomFactor(a.zoom) : 1;
  for (const el of [doc.documentElement, doc.body]) {
    if (!el) continue;
    if (force) el.setAttribute(FORCE_FONT_ATTR, "");
    else el.removeAttribute(FORCE_FONT_ATTR);
  }
  style.textContent = [
    proseCss(hostRadius()),
    `html { font-family: ${family} !important; font-size: ${a.fontSize}px !important;${cssZoom ? ` zoom: ${zoom} !important;` : ""} }`,
    // 默认栈下按语言换地区字形（用户自定义了字体则尊重用户，不覆盖）
    ...(isDefaultStack ? LANG_FONT_OVERRIDES.map(([sel, stack]) => `${sel.split(", ").map((lang) => `html${lang}`).join(", ")} { font-family: ${stack} !important; }`) : []),
    `body { background: ${a.bgColor} !important; color: ${a.fgColor} !important; line-height: ${a.lineHeight} !important; }`,
    // ruby 注音随正文颜色（CJK 排版观察项，L1 日文夹具覆盖）
    "rt { color: inherit; }",
    `html body [${COLOR_FIX_ATTR}="fg"] { color: ${a.fgColor} !important; }`,
    `html body [${COLOR_FIX_ATTR}="dark"] { color: ${COLOR_FIX_DARK} !important; }`,
    `html body [${COLOR_FIX_ATTR}="light"] { color: ${COLOR_FIX_LIGHT} !important; }`,
    ...(force ? [forcedPublisherFontCss(family)] : [])
  ].join("\n");
  latestAppearance.set(doc, a);
  fixPublisherColors(doc, a);
  // 出版方样式表若尚未加载完，此刻量到的是半成品；load 后按最新外观复核一次
  const win = doc.defaultView;
  if (win && doc.readyState !== "complete" && typeof win.addEventListener === "function") {
    win.addEventListener("load", () => {
      const latest = latestAppearance.get(doc);
      if (latest) fixPublisherColors(doc, latest);
    }, { once: true });
  }
}
