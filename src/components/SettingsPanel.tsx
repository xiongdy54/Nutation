import { LANGS, baseLangOf, type LangSpeech } from "../lib/tts/accents";
import { ensureClip, playSrc, setAccentPref, speak, ttsAccentNotice, ttsProviderReady, useTtsPrefs, type TtsLangRule, type TtsModel, type TtsVoice } from "../lib/tts/client";
import { ttsKeyUrl } from "../lib/tts/providerLinks";
import KgVectorSettings from "./kg/KgVectorSettings";
import { requestOpenChangelog } from "../lib/changelog";
import KgAtlasSettings from "./kg/KgAtlasSettings";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { isImeComposing } from "../lib/ime";
import { SKINS } from "../skins";
import { aiGateway, aiConfigUsable, type AIConfig, type AiPresetMeta, type LocalDetectResult } from "../lib/ai";
import { settingsStore } from "../lib/settings";
import {
  DEFAULT_ANNOTATE_FORM,
  DEFAULT_ANNOTATE_PALETTE,
  DEFAULT_ANNOTATION_FILTER,
  ANNOT_PALETTE_MAX,
  readAnnotationSettings,
  writeAnnotationSetting,
  type AnnotationSettings
} from "../lib/annotationSettings";
import { ANNOT_COLORS } from "./SelectionMenu";
import {
  readExtractCardSettings,
  DEFAULT_EXTRACT_EDITOR_TOOLBAR,
  DEFAULT_EXTRACT_EDITOR_TOOLBAR_FLOAT,
  DEFAULT_EXTRACT_EDITOR_TOOLBAR_TOP,
  toolbarKeysOf,
  toolbarModeOf,
  DEFAULT_EXTRACT_FACE_FONT_FOLLOW,
  DEFAULT_EXTRACT_FACE_FONT_SIZE,
  DEFAULT_EXTRACT_FACE_FONT_FAMILY,
  type ExtractCardSettings
} from "../lib/extractCardSettings";
import { DEFAULT_SELECTION_BAR_STYLE, normalizeSelectionBarStyle, type SelectionBarStyle } from "../lib/selectionBarSettings";
import { shortcutsApi, type ShortcutStatus } from "../lib/journal";
import { commandRegistry, eventToCombo, displayCombo, IS_MAC, type CommandDef } from "../lib/commands";
import { WIDGETS } from "./dashboard/widgets";
import Dropdown from "./Dropdown";
import { DEFAULT_READER_FONT_SIZE, normalizeReaderSettings, type CustomThemeEntry, type ReaderSettings } from "../lib/reader/service";
import type { DashLayoutV2, WidgetSize } from "./dashboard/layout";
import { DICT_CATALOG, type DictCatalogItem } from "../lib/dictCatalog";
import { languageLabel } from "../lib/dict";
import DictComposer from "./DictComposer";
import { eventBus } from "../lib/eventbus";
// v48.114（D159）：`import { memoryApi, ... } from "../lib/memory"` 随 MemorySection 摘除（lib/memory.ts 保留）
import { useDialogA11y } from "../lib/dialogA11y";
import { useDismiss } from "../lib/useDismiss";
import { useOverlayBackdrop } from "../lib/overlayDismiss";
import {
  IconArrowUpRight,
  IconCheck,
  IconClose,
  IconCloud,
  IconGithub,
  IconRegenerate,
  IconSettingsNav,
  IconVolume
} from "./icons";
import SettingsInfo from "./SettingsInfo";
// v48.80（D124 / 设计稿 §11.6）：学习者知识模型设置子块（sec-learner）
import { learnerApi, learnerSettings } from "../lib/learner";
import { learnerStrings as learnerStringsSafe } from "../lib/learnerStrings";
import NativeLangsPicker from "./learner/NativeLangsPicker";
import TracksDialog from "./learner/TracksDialog";
// v48.22（D58 §6.8）：摘录复习开关 / 每日上限（写路径经主进程硬边界校验）
import {
  extractSettings,
  fetchLimitsState,
  validateLimits,
  EXTRACT_ENGINE_LABEL,
  type Limits,
  type LimitsState,
  type InterleaveMode
} from "../lib/sessionQueue";
import { rerankExtractsNow, readMultiSelectKey, MULTI_SELECT_KEYS, DEFAULT_MULTI_SELECT_KEY, type ExtractEngine, type MultiSelectKey } from "../lib/readingWorkflow";
// v49.8（D182）：界面语言——语言切换区块（sec-language，唯一切换入口）
import { LANGUAGES, getLocale, setLocale, normalizeLocale, useT, type Locale } from "../lib/i18n";
import { computeSettingsNotices, latestSaneBackupAt, noticeUpdateFields, type SettingsNotice, type SettingsNoticeKind, type SettingsNoticesInput } from "../lib/settingsNotices";
import { acceptUpdateSnapshot, formatUpdateSpeed, snapshotFromEvent, updateReasonMessage, updateSourceProgress } from "../lib/updateView";
// 审计 #12：平滑滚动必须同时尊重系统 prefers-reduced-motion 与应用内动效等级（body.motion-off）——
// 显式 behavior:"smooth" 会压过 theme.css 的 scroll-behavior:auto !important，只判 matchMedia 不够。
import { motionPreference } from "../lib/mindmap/v2/animate";
import { useGenuiAutoCards } from "../lib/genuiSettings";
import type { LookupConfig, LookupProvider } from "../lib/genui/imageAPI";
import { normalizeGenuiImageRelay, readGenuiImageSettings, type GenuiImageRelay } from "../lib/genuiImageSettings";
import BufferedInput from "./BufferedInput";
import TtsVoicePicker from "./TtsVoicePicker";

// C-37：新增 "system"（跟随系统）——theme 存的是解析后的落窗档（accent 默认值按它取），
// themeMode 是 theme.mode 原始档（按钮高亮按它；"system" 时浅/深两钮都不高亮）。
export type ThemeMode = "light" | "dark" | "system";

interface Props {
  /** 解析后的主题档（"system" 已由 App 按系统解析成 light/dark；强调色默认值按它取） */
  theme: "light" | "dark";
  /** theme.mode 原始档（C-37）：设置页三档高亮 */
  themeMode: ThemeMode;
  onThemeChange: (m: ThemeMode) => void;
  skinId: string;
  onSkinChange: (id: string) => void;
  accentColor: string;
  onAccentChange: (color: string) => void;
  /** v49.0 / D170：应用内动效等级（跟随系统 / 关闭动画） */
  motionSetting: "system" | "off";
  onMotionChange: (v: "system" | "off") => void;
  onClose: () => void;
}

// 供应商注册表经 ai:getConfig 下发（v48.68 / D112，主进程 PRESETS 单一来源）；
// 此静态表仅为「主进程未下发 presets 字段」时的兜底（异常降级 / 桩测试），常规路径不使用
const FALLBACK_PRESETS: AiPresetMeta[] = [
  { id: "corecode", name: "CoreCode", group: "agg", baseUrl: "https://corecode.live/v1", model: "", modelPlaceholder: "推荐 DeepSeek-V4.1-Flash 或更强", keyUrl: "https://corecode.live/keys", promoUrl: "https://corecode.live/sign-in?ref=vEFO", promoBadge: true, hint: "OpenAI 兼容 · 控制台新建密钥时分组选 auto 或对应模型分组 · 可拉取模型列表后自选" },
  { id: "siliconflow", name: "硅基流动 SiliconFlow", group: "agg", baseUrl: "https://api.siliconflow.cn/v1", model: "", modelPlaceholder: "推荐 DeepSeek-V4.1-Flash 或更强", keyUrl: "https://cloud.siliconflow.cn/i/AL4iBJ0e", promoUrl: "https://cloud.siliconflow.cn/i/AL4iBJ0e", hint: "OpenAI 兼容聚合 · DeepSeek / Qwen / GLM 全系 · 经邀请链接注册后在控制台创建 API Key 并拉取模型列表自选" },
  { id: "goat", name: "Command Code GOAT Plan", group: "agg", baseUrl: "", model: "", keyUrl: "", hint: "api.commandcode.ai/provider/v1 · 可拉取模型列表后自选" },
  { id: "zai", name: "智谱官方 API", group: "official", baseUrl: "", model: "", keyUrl: "", hint: "open.bigmodel.cn · 可拉取列表自选 glm 系列" },
  { id: "local", name: "本地模型", group: "local", baseUrl: "", model: "", keyUrl: "", hint: "零排队零成本 · 8GB 显存推荐 qwen3:8b" },
  { id: "custom", name: "通用 API Key", group: "custom", baseUrl: "", model: "", keyUrl: "", hint: "自填 Base URL 与模型名" }
];
const GROUP_ORDER = ["official", "agg", "local", "custom"];
const GROUP_LABELS: Record<string, string> = { official: "官方云服务", agg: "聚合平台", local: "本地运行时", custom: "通用" };

function SkeletonBlock({ h = 40 }: { h?: number }) {
  return <div className="skeleton" style={{ height: h }} />;
}

// ---------- 界面语言（v49.8 / D182，sec-language）：语言切换唯一入口 ----------
// 语言名一律用该语言自称（LANGUAGES.name，不做翻译——切换器惯例）；切换即时全量生效并落盘 app.language。
function LanguageSection() {
  const T = useT();
  const [locale, setLocaleState] = useState<Locale>(getLocale());
  return (
    <SettingsSection id="sec-language" title={T("语言")}>
<SettingsGroup>
<div className="settings-row"><div className="settings-cell-label"><span className="settings-row-label">{T("界面语言")}<SettingsInfo label={T("界面语言")}>
          {T("切换后立即生效：界面文字、图表、悬停提示与 AI 输出语言同步更新。")}
        </SettingsInfo></span></div>
<div className="settings-cell-controls"><select
          value={locale}
          onChange={(e) => {
            const v = normalizeLocale(e.target.value);
            setLocaleState(v);
            void setLocale(v);
          }}
        >
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select></div></div>
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- D248（T12）：学习行为数据（sec-behavior）——开关 / 保留期 / 查询原文 / 导出 / 清除 ----------
function BehaviorSection() {
  const T = useT();
  const [cfg, setCfg] = useState<{ enabled: boolean; retentionDays: number; recordQueryText: boolean }>({ enabled: true, retentionDays: 730, recordQueryText: false });
  const [stat, setStat] = useState<{ status: string; events: number; daily: number; domains: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const api = (window as unknown as {
    behaviorAPI?: {
      status?: () => Promise<{ status?: string; enabled?: boolean; retentionDays?: number; recordQueryText?: boolean }>;
      query?: (name: string, params?: unknown) => Promise<{ ok?: boolean; data?: { counts?: { events?: number; daily?: number; domains?: number } } }>;
      export?: (opts?: unknown) => Promise<{ ok?: boolean }>;
      purge?: () => Promise<{ ok?: boolean }>;
      clearQueryText?: () => Promise<{ ok?: boolean; cleared?: number }>;
      onConfig?: (cb: () => void) => () => void;
    };
  }).behaviorAPI;
  async function refresh() {
    try {
      const st = await api?.status?.();
      if (st) {
        const rd = [90, 365, 730, 0].includes(Number(st.retentionDays)) ? Number(st.retentionDays) : 730;
        setCfg({ enabled: st.enabled !== false, retentionDays: rd, recordQueryText: st.recordQueryText === true });
        setStat((s) => ({ status: st.status || "unknown", events: s?.events || 0, daily: s?.daily || 0, domains: s?.domains || 0 }));
      }
      const q = await api?.query?.("status");
      if (q && q.ok && q.data && q.data.counts) {
        setStat((s) => ({ status: s?.status || "ok", events: q.data!.counts!.events || 0, daily: q.data!.counts!.daily || 0, domains: q.data!.counts!.domains || 0 }));
      }
    } catch { /* 状态不可用：保持默认展示 */ }
  }
  useEffect(() => {
    void refresh();
    const off = api?.onConfig?.(() => void refresh());
    return () => off?.();
  }, []);
  async function update(patch: Partial<typeof cfg>) {
    const next = { ...cfg, ...patch };
    setCfg(next);
    await settingsStore.set("app", "behavior", next);
    void refresh();
  }
  return (
    <SettingsSection id="sec-behavior" title={T("学习行为数据（仅保存在本机）")} info={<SettingsInfo label={T("学习行为数据")}>
          {T("用于将来按你的学习习惯提供个性化功能。数据只保存在本机，从不上传。只分析本应用内可观测行为，不检测其他应用或真实注意力。")}
        </SettingsInfo>}>
<SettingsGroup>
<div className="settings-row">
        <div className="settings-cell-label"><span>{T("记录学习行为")}</span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("记录学习行为")}>
          <button className={cfg.enabled ? "active" : ""} onClick={() => void update({ enabled: true })}>{T("开")}</button>
          <button className={!cfg.enabled ? "active" : ""} onClick={() => void update({ enabled: false })}>{T("关")}</button>
        </div></div>
      </div>
<p className="form-hint" data-bdi-stats>{T("已记录 {n} 条事件 / {m} 条派生行", { n: stat?.events || 0, m: stat?.daily || 0 })}</p>
<div className="settings-row">
        <div className="settings-cell-label"><span>{T("保留原始记录")}</span></div>
<div className="settings-cell-controls">
        <select value={String(cfg.retentionDays)} onChange={(e) => void update({ retentionDays: Number(e.target.value) })}>
          <option value="90">{T("3 个月")}</option>
          <option value="365">{T("1 年")}</option>
          <option value="730">{T("2 年")}</option>
          <option value="0">{T("永久")}</option>
        </select></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-label"><span>{T("记录搜索词与查词")}</span></div>
<div className="settings-cell-controls">
        <input type="checkbox" checked={cfg.recordQueryText} onChange={(e) => void update({ recordQueryText: e.target.checked })} /></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-controls"><button className="btn btn-outline btn-sm" onClick={async () => { try { const r = await api?.export?.({}); setNote(r && r.ok ? T("已导出") : T("导出未完成")); } catch { setNote(T("导出未完成")); } }}>{T("导出（JSONL）")}</button>
        <button className="btn btn-outline btn-sm" onClick={async () => { if (!window.confirm(T("确定清除已记录的搜索词与查词原文吗？"))) return; try { const r = await api?.clearQueryText?.(); setNote(r && r.ok ? T("已清除查询原文") : T("清除未完成")); await refresh(); } catch { setNote(T("清除未完成")); } }}>{T("清除查询原文")}</button>
        <button className="btn btn-outline btn-sm" onClick={async () => { if (!window.confirm(T("确定清除全部行为数据吗？") + " " + T("清除后不会恢复；评分、卡片等业务数据不受影响。"))) return; try { const r = await api?.purge?.(); setNote(r && r.ok ? T("已清除全部行为数据") : T("清除未完成")); await refresh(); } catch { setNote(T("清除未完成")); } }}>{T("清除全部行为数据")}</button></div>
      </div>
{note && <p className="form-hint" data-bdi-note>{note}</p>}
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- 新信息架构（v48.70 / D114，设计稿 §5）----------
// 平铺导航按 5 组收编；组标题为非交互 div，不进 .settings-nav button 查询集；
// 导航项与 card-fill 区块一一对应（区块常挂载、无条件卸载，滚动定位一一可达）。
// v49.220 / D392：「智能」组新增「发音与朗读」（sec-tts）。
// v48.81（D125，用户指令）：新增「实验功能」（sec-lab，归「数据与效率」组末位），学习者知识模型
// 设置自 sec-widgets 迁入——左栏按钮 14 → 15（D114 立约文本记 13 项，DOM 实际计数 14，历史出入以实际为准）；
// 可达性沿用 92vh + 导航自滚兜底（D116）。
const SECTION_GROUPS: Array<{ label: string; items: Array<{ id: string; label: string }> }> = [
  { label: "界面", items: [{ id: "appearance", label: "主题与颜色" }, { id: "language", label: "语言" }] },
  { label: "阅读", items: [{ id: "reader", label: "阅读" }] },
  {
    label: "复习与调度",
    items: [
      { id: "extracts", label: "摘录复习" },
      { id: "limits", label: "每日上限" },
      { id: "schedule", label: "调度规则" },
      { id: "cardtags", label: "卡面与标签" },
      { id: "fsrs", label: "FSRS 优化" }
    ]
  },
  {
    label: "智能",
    items: [
      { id: "ai", label: "AI 服务" },
      { id: "dict", label: "词典与查词" },
      { id: "tts", label: "发音与朗读" },
      // v49.140 / D307：知识图谱去重的可选向量档
      { id: "kgvector", label: "语义匹配" },
      // v49.253 / D426：原文术语分析（sec-sourceterms）原本只在长页中可滚到，分页后补入左栏保持可达
      { id: "sourceterms", label: "原文术语分析" },
      { id: "kgatlas", label: "知识全谱" }
      // v48.114（D159）：「用户记忆」（sec-memory）随功能暂时移除——重实装时按 §6.7 回插本项
    ]
  },
  {
    label: "数据与效率",
    items: [
      { id: "backup", label: "备份与恢复" },
      { id: "behavior", label: "学习行为数据" },
      { id: "logs", label: "日志" },
      { id: "updates", label: "软件更新" },
      { id: "shortcuts", label: "快捷键" },
      { id: "widgets", label: "统计仪表盘" },
      { id: "lab", label: "实验功能" },
      // v49.7（D181）：开源许可与应用信息（纯信息节，零设置键）
      { id: "about", label: "关于" }
    ]
  }
];

// v49.170 / D340：原文术语分析（app.sourceTermsMode：off | reading（默认）| full；主进程消费者 electron/main.js getSourceTermsAuto）
type SourceTermsMode = "off" | "reading" | "full";
function SourceTermsSection() {
  const T = useT();
  const [mode, setMode] = useState<SourceTermsMode>("reading");
  useEffect(() => {
    void settingsStore.get<unknown>("app", "sourceTermsMode", "reading").then((v) => {
      setMode(v === "off" || v === "full" ? v : "reading");
    });
  }, []);
  const pick = (next: SourceTermsMode) => {
    setMode(next);
    void settingsStore.set("app", "sourceTermsMode", next);
  };
  const OPTIONS: { value: SourceTermsMode; label: string }[] = [
    { value: "off", label: T("关") },
    { value: "reading", label: T("阅读时") },
    { value: "full", label: T("整本预处理") }
  ];
  return (
    <SettingsSection id="sec-sourceterms" title={T("原文术语分析")}>
<SettingsGroup>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("何时分析")}
          <SettingsInfo label={T("何时分析")}>
            {mode === "off"
              ? T("不分析。知识图谱只显示你自己制卡的知识点。")
              : mode === "full"
                ? T("打开一本书就分析全书（仍跳过叙事、背景等低密度章节），AI 用量较大。")
                : T("读到哪里分析到哪里；只记录原文讲了或用到的术语，顺带提到的不记。")}
          </SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("原文术语分析")} data-source-terms-mode={mode}>
          {OPTIONS.map((o) => (
            <button key={o.value} className={mode === o.value ? "active" : ""} aria-pressed={mode === o.value} onClick={() => pick(o.value)}>
              {o.label}
            </button>
          ))}
        </div></div>
      </div>
</SettingsGroup>
</SettingsSection>
  );
}

// card-fill 区块容器（设计稿 §6.1/§7 薄壳）：h3 是分页切换后的聚焦目标
// （tabindex=-1，屏幕阅读器可达），info 为挂在标题上的可选 ⓘ 说明。
// v49.253 / D426：children 统一包进 .settings-section-body（单页卡片体）——
// 只加一层表现层包裹，不改任何区块内部结构、状态与副作用。
/** 滑块已选段的比例（0–1），由 CSS 画出轨道填充 */
function rangeFill(value: number, min: number, max: number): CSSProperties {
  return { "--fill": Math.min(1, Math.max(0, (value - min) / (max - min))) } as CSSProperties;
}

function SettingsSection({ id, title, info, children }: { id: string; title: string; info?: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-section card-fill" id={id}>
      <div className="settings-page-head">
        <h3 tabIndex={-1}>
          {title}
          {info}
        </h3>
      </div>
      <div className="settings-groups">{children}</div>
    </section>
  );
}

// v49.253 / D426：对齐样张 group() 原语——外置 caption（可选）+ 独立卡片（无内容不渲染空卡片）
function SettingsGroup({ id, title, info, className = "", children }: { id?: string; title?: ReactNode; info?: ReactNode; className?: string; children?: ReactNode }) {
  const hasBody = children !== undefined && children !== null && children !== false;
  return (
    <section id={id} className={`settings-group${className ? " " + className : ""}`}>
      {title !== undefined && title !== null && title !== "" ? (
        <h4 className="settings-group-label">
          <span>{title}</span>
          {info}
        </h4>
      ) : null}
      {hasBody ? <div className="settings-card">{children}</div> : null}
    </section>
  );
}

// 给可能长时间挂起的 Promise 加超时上限（v45 用户反馈：测试连接失败后按钮永久置灰）。
// 主进程侧已有 socket 不活动超时（ai.js）双保险；渲染层超时保证 busy 状态必然恢复。
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label}超时（${Math.round(ms / 1000)} 秒无响应），已自动停止；请检查网络或服务地址后重试`));
    }, ms);
    p.then(
      (v) => { window.clearTimeout(timer); resolve(v); },
      (e) => { window.clearTimeout(timer); reject(e); }
    );
  });
}

// ---------- 统计仪表盘设置（组件可见性 + 宽窄 / 重置布局） ----------
function DashboardSection() {
  const T = useT();
  const [hidden, setHidden] = useState<string[]>([]);
  const [sizes, setSizes] = useState<Record<string, WidgetSize>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    settingsStore.get<DashLayoutV2 | null>("dashboard", "layout", null).then((l) => {
      setSizes(l?.sizes ?? {});
      setLoaded(true);
    });
  }, []);

  async function toggleWidget(id: string) {
    const next = hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
    setHidden(next);
    await settingsStore.set("dashboard", "hiddenWidgets", next);
  }

  async function setWidgetSize(id: string, size: WidgetSize) {
    const next = { ...sizes, [id]: size };
    setSizes(next);
    // 写进现有 layout（无则建一份默认 order）
    const cur = await settingsStore.get<DashLayoutV2 | null>("dashboard", "layout", null);
    const base: DashLayoutV2 = cur && Array.isArray(cur.order) && cur.order.length
      ? cur
      : { order: WIDGETS.filter((w) => !nextHidden().includes(w.id)).map((w) => w.id), sizes: {} };
    function nextHidden(): string[] { return hidden; }
    await settingsStore.set("dashboard", "layout", { ...base, sizes: { ...base.sizes, [id]: size } });
  }

  async function resetLayout() {
    await settingsStore.set("dashboard", "layout", null);
    setSizes({});
  }

  return (
    <SettingsSection id="sec-widgets" title={T("统计仪表盘")}>
      {!loaded ? (
        <SkeletonBlock h={120} />
      ) : (
        <SettingsGroup title={T("统计组件")} info={<SettingsInfo label={T("统计组件")}>
              {T("宽幅＝通栏一行；窄幅＝半幅，相邻窄幅自动两两成行。拖动组件标题栏可交换位置。")}
            </SettingsInfo>}>
<div className="widget-list">
            {WIDGETS.map((w) => (
              <div key={w.id} className="widget-toggle">
                <label className="widget-toggle-main">
                  <input
                    type="checkbox"
                    checked={!hidden.includes(w.id)}
                    onChange={() => toggleWidget(w.id)}
                  />
                  <span>{w.title}</span>
                </label>
                <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("{title}宽度", { title: w.title })}>
                  <button
                    className={(sizes[w.id] ?? "wide") === "wide" ? "active" : ""}
                    onClick={() => setWidgetSize(w.id, "wide")}
                  >
                    {T("宽幅")}
                  </button>
                  <button
                    className={sizes[w.id] === "half" ? "active" : ""}
                    onClick={() => setWidgetSize(w.id, "half")}
                  >
                    {T("窄幅")}
                  </button>
                </div>
              </div>
            ))}
          </div>
{/* sec-dashreset 撤销（D114）：「恢复默认排列与宽度」收编为本节一行 */}
<div className="settings-row settings-row-end">
            <div className="settings-cell-controls"><button className="btn btn-secondary btn-sm" onClick={resetLayout}>{T("恢复默认排列与宽度")}</button></div>
          </div>
</SettingsGroup>
      )}
    </SettingsSection>
  );
}

// 学习者知识模型（v48.80 / D124）：总开关 + 母语多选 + 推荐条数 + 两个按钮（§11.6）。
// 设置值统一走 learnerSettings（写后广播 settings/changed，NextStepsPanel 订阅即时卸载/恢复）。
// 界面文字一律来自 learnerStrings（§11.9，代码中不得硬编码用户可见文字）。
function LearnerBlock() {
  const S = learnerStringsSafe();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [nativeLangs, setNativeLangs] = useState<string[]>([]);
  const [recCount, setRecCount] = useState(6);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  useEffect(() => {
    void (async () => {
      const s = await learnerSettings.read();
      setEnabled(s.enabled);
      setNativeLangs(s.effectiveNativeLangs);
      setRecCount(s.recCount);
    })();
  }, []);

  return (
    <SettingsGroup title={S.settings.title}>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {S.settings.enabledLabel}
          <SettingsInfo label={S.settings.enabledLabel}>{S.settings.enabledInfo}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs seg-tabs-sm" role="group" aria-label={S.settings.enabledLabel}>
          <button
            className={enabled === true ? "active" : ""}
            onClick={() => {
              setEnabled(true);
              void learnerSettings.write({ enabled: true });
            }}
          >
            {S.settings.on}
          </button>
          <button
            className={enabled === false ? "active" : ""}
            onClick={() => {
              setEnabled(false);
              void learnerSettings.write({ enabled: false });
            }}
          >
            {S.settings.off}
          </button>
        </div></div>
      </div>
{enabled !== false && (
        <>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">{S.settings.nativeLangs}</span></div>
<div className="settings-cell-controls">
            <NativeLangsPicker value={nativeLangs} onChange={(next) => { setNativeLangs(next); void learnerSettings.write({ nativeLangs: next }); }} /></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">{S.settings.recCount}</span></div>
<div className="settings-cell-controls">
            <input
              type="number"
              min={3}
              max={10}
              value={recCount}
              onChange={(e) => {
                const n = Math.min(10, Math.max(3, Math.round(Number(e.target.value) || 6)));
                setRecCount(n);
                void learnerSettings.write({ recCount: n });
              }}
            /></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-controls"><button className="btn btn-secondary btn-sm" onClick={() => setTracksOpen(true)}>
              {S.settings.manageTracks}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              disabled={rebuilding}
              onClick={() => {
                setRebuilding(true);
                void learnerApi.rebuild().finally(() => setRebuilding(false));
              }}
            >
              {rebuilding ? S.tracks.rebuilding : S.settings.rebuild}
            </button></div>
          </div>
        </>
      )}
{tracksOpen && <TracksDialog onClose={() => setTracksOpen(false)} />}
</SettingsGroup>
  );
}

// v49.132 / D299：生成式 UI——追问中自动识别制卡意图（app.genuiAutoCards；写侧归一在 main.js settings:set）
function GenuiSettingsRow() {
  const T = useT();
  const [on, setOn] = useGenuiAutoCards();
  return (
    <div className="settings-row">
      <div className="settings-cell-label"><span className="settings-row-label">
        {T("追问中自动识别制卡意图")}
        <SettingsInfo label={T("追问中自动识别制卡意图")}>
          {T("自由追问里说「顺便帮我制卡」「帮我记住」时，回答结束后自动给出待勾选确认的制卡建议（不会直接入库）。明确的说法本地即可识别；语气含糊时会多一次 AI 判断。")}
        </SettingsInfo>
      </span></div>
<div className="settings-cell-controls">
      <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("追问中自动识别制卡意图")}>
        <button className={on ? "active" : ""} onClick={() => setOn(true)}>
          {T("开启")}
        </button>
        <button className={!on ? "active" : ""} onClick={() => setOn(false)}>
          {T("关闭")}
        </button>
      </div></div>
    </div>
  );
}

function GenuiImageSettingsRows() {
  const T = useT();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof readGenuiImageSettings>> | null>(null);
  const [relayDraft, setRelayDraft] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void readGenuiImageSettings().then((value) => {
      if (alive) setSettings(value);
    });
    return () => { alive = false; };
  }, []);

  if (!settings) return null;

  const relayOptions = [
    { value: "weserv", label: T("images.weserv.nl") },
    { value: "photon", label: T("Photon") },
    { value: "off", label: T("关闭") },
    { value: "custom", label: T("自定义") },
  ];
  const relayMode = relayOptions.some(({ value }) => value === settings.relay) ? settings.relay : "custom";
  const draft = relayDraft ?? (relayMode === "custom" ? settings.relay : "");
  const customRelay = normalizeGenuiImageRelay(draft);

  function saveRelay(relay: GenuiImageRelay) {
    setRelayDraft(null);
    setSettings((current) => current && { ...current, relay });
    void settingsStore.set("app", "genuiImageRelay", relay);
  }

  const toggles = [
    {
      label: T("图片可能有助于理解时联网取图"),
      info: T("解释里出现物种、物品、产品、书籍、矿石、作品、人物等具体对象时，从百科和专业图库找图，由 AI 核对后显示，并注明来源。只发送对象名称。关闭后不发起任何图片请求。"),
      on: settings.enabled,
      change: (enabled: boolean) => {
        setSettings((current) => current && { ...current, enabled });
        void settingsStore.set("app", "genuiImages", enabled);
      },
    },
    {
      label: T("允许访问公开网页"),
      info: T("百科和图库里没有合适的图片时，去官网等公开网页找；查资料时读取搜索到的网页。只读取，不登录，不提交内容。关闭后只使用固定的百科和图库，也不查资料。"),
      on: settings.webAccess,
      change: (webAccess: boolean) => {
        setSettings((current) => current && { ...current, webAccess });
        void settingsStore.set("app", "webAccess", webAccess);
      },
    },
  ];

  return (
    <>
      {toggles.map(({ label, info, on, change }) => (
        <div className="settings-row" key={label}>
          <div className="settings-cell-label"><span className="settings-row-label">
            {label}
            <SettingsInfo label={label}>{info}</SettingsInfo>
          </span></div>
<div className="settings-cell-controls">
          <div className="seg-tabs seg-tabs-sm" role="group" aria-label={label}>
            <button type="button" className={on ? "active" : ""} aria-pressed={on} onClick={() => change(true)}>{T("开启")}</button>
            <button type="button" className={!on ? "active" : ""} aria-pressed={!on} onClick={() => change(false)}>{T("关闭")}</button>
          </div></div>
        </div>
      ))}
      <div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("图片中继服务")}
          <SettingsInfo label={T("图片中继服务")}>
            {T("维基共享资源直连不通时，经公开中继服务取图（默认 images.weserv.nl；可换成 Photon 或自建地址）。")}
          </SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <Dropdown
          title={T("图片中继服务")}
          value={relayDraft !== null ? "custom" : relayMode}
          options={relayOptions}
          onChange={(value) => {
            if (value === "custom") setRelayDraft(draft);
            else if (value === "weserv" || value === "photon" || value === "off") saveRelay(value);
          }}
        /></div>
      </div>
      {(relayDraft !== null || relayMode === "custom") && (
        <div className="settings-row"><div className="settings-cell-label"><label className="settings-row-label" htmlFor="genui-image-relay-template">{T("自定义图片中继地址")}</label></div>
<div className="settings-cell-controls"><div className="settings-inline-group">
            <input
              id="genui-image-relay-template"
              value={draft}
              placeholder={T("https://…/{url}")}
              onChange={(event) => setRelayDraft(event.target.value)}
            />
            <button type="button" className="btn btn-outline btn-sm" disabled={!customRelay.startsWith("https://") || customRelay === settings.relay} onClick={() => saveRelay(customRelay)}>
              {T("保存")}
            </button>
          </div></div></div>
      )}
    </>
  );
}

/** D464：查资料与找图用的搜索服务（选填）。密钥只交给主进程，读不回来 */
function LookupServiceRows() {
  const T = useT();
  const [config, setConfig] = useState<LookupConfig | null>(null);
  const [key, setKey] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void window.lookupAPI?.getConfig().then((c) => { if (alive) setConfig(c); }, () => {});
    return () => { alive = false; };
  }, []);
  if (!config) return null;
  const save = (patch: { provider?: LookupProvider; key?: string }) => {
    setKey("");
    setNotice("");
    void window.lookupAPI?.setConfig(patch).then(setConfig, () => setNotice(T("保存失败")));
  };
  const test = async () => {
    setBusy(true);
    setNotice("");
    try {
      const r = await window.lookupAPI!.test();
      setNotice(r.ok ? T("连接正常") : T(r.error || "测试失败"));
    } catch {
      setNotice(T("测试失败"));
    } finally {
      setBusy(false);
    }
  };
  const { provider } = config;
  const hasKey = !!provider && config.hasKey[provider];
  return (
    <>
      <div className="settings-row" data-testid="lookup-provider-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("搜索服务")}
          <SettingsInfo label={T("搜索服务")}>{T("选填。填写密钥后，AI 解释可以联网查资料并附上来源，也更容易找到合适的图片。只发送不超过 100 字的搜索词。Brave 和 Tavily 的密钥在各自官网申请。")}</SettingsInfo>
        </span></div>
        <div className="settings-cell-controls">
          <Dropdown title={T("搜索服务")} value={provider || "none"} options={[{ value: "none", label: T("不使用") }, { value: "brave", label: "Brave" }, { value: "tavily", label: "Tavily" }]}
            onChange={(v) => save({ provider: v === "brave" || v === "tavily" ? v : "" })} />
        </div>
      </div>
      {provider && (
        <div className="settings-row">
          <div className="settings-cell-label">
            <label className="settings-row-label" htmlFor="lookup-key">API Key</label>
            {config.keyStorage === "session" && <span className="form-hint">{T("系统密钥库不可用，Key 只在本次运行期间有效。Linux 用户请安装并解锁 GNOME Keyring 或 KWallet。")}</span>}
            {notice && <span className="form-hint" role="status">{notice}</span>}
          </div>
          <div className="settings-cell-controls">
            <input id="lookup-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={hasKey ? T("已保存；输入新 Key 可替换") : T("输入 API Key")} />
            {key.trim() && <button type="button" className="btn btn-outline btn-sm" onClick={() => save({ key: key.trim() })}>{T("保存")}</button>}
            {hasKey && !key.trim() && <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => void test()}>{busy ? T("测试中…") : T("测试连接")}</button>}
            {hasKey && <button type="button" className="btn btn-outline btn-sm" onClick={() => save({ key: "" })}>{T("删除")}</button>}
          </div>
        </div>
      )}
    </>
  );
}

/** D458：导入材料时是否联网取回文中引用的网络图片与音频 */
function ImportRemoteMediaRow() {
  const T = useT();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void settingsStore.get<unknown>("app", "importRemoteMedia", true).then((v) => { if (alive) setOn(v !== false); });
    return () => { alive = false; };
  }, []);
  if (on === null) return null;
  const change = (v: boolean) => {
    setOn(v);
    void settingsStore.set("app", "importRemoteMedia", v);
  };
  const label = T("导入时下载文中的网络图片和音频");
  return (
    <div className="settings-row">
      <div className="settings-cell-label"><span className="settings-row-label">
        {label}
        <SettingsInfo label={label}>{T("导入网页或 Markdown 时，把文中引用的网络图片和音频下载到本机，之后离线也能看。只访问这些图片和音频的地址。关闭后不联网，文中保留原链接。")}</SettingsInfo>
      </span></div>
      <div className="settings-cell-controls"><div className="seg-tabs seg-tabs-sm" role="group" aria-label={label}>
        <button type="button" className={on ? "active" : ""} aria-pressed={on} onClick={() => change(true)}>{T("开启")}</button>
        <button type="button" className={!on ? "active" : ""} aria-pressed={!on} onClick={() => change(false)}>{T("关闭")}</button>
      </div></div>
    </div>
  );
}

// 材料导图（D192 / MINDMAP-V2-IMPL-PLAN §5.4）：AI 服务区下方子块——导图模型 / 并发数 / 悬停预取 / 选中节点自动讲解。
// 写侧归一在 main.js settings:set（mindmapModel / mindmapPrefetch / mindmapExplainAuto）；mindmapConcurrency 由引擎读侧夹 1–8。
function MindmapSettingsBlock({ models }: { models: string[] }) {
  const T = useT();
  const [ready, setReady] = useState(false);
  const [model, setModel] = useState("");
  const [open, setOpen] = useState(false);
  const [concurrency, setConcurrency] = useState(4);
  const [prefetch, setPrefetch] = useState<{ enabled: boolean; dailyLimit: number }>({ enabled: true, dailyLimit: 30 });
  const [explainAuto, setExplainAuto] = useState(false);
  const [savedTick, setSavedTick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void Promise.all([
      settingsStore.get<unknown>("app", "mindmapModel", ""),
      settingsStore.get<unknown>("app", "mindmapConcurrency", 4),
      settingsStore.get<unknown>("app", "mindmapPrefetch", null),
      settingsStore.get<unknown>("app", "mindmapExplainAuto", false)
    ]).then(([m, c, p, x]) => {
      if (!alive) return;
      setModel(typeof m === "string" ? m : "");
      const cn = Math.round(Number(c));
      setConcurrency(Number.isFinite(cn) ? Math.max(1, Math.min(8, cn)) : 4);
      const po = p && typeof p === "object" && !Array.isArray(p) ? (p as { enabled?: unknown; dailyLimit?: unknown }) : {};
      const lim = Math.floor(Number(po.dailyLimit));
      setPrefetch({ enabled: po.enabled !== false, dailyLimit: Number.isFinite(lim) && lim >= 0 ? lim : 30 });
      setExplainAuto(x === true);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);
  async function save(key: string, value: unknown) {
    await settingsStore.set("app", key, value);
    setSavedTick((t) => t + 1);
    window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
  }
  const filtered = model.trim() ? models.filter((m) => m.toLowerCase().includes(model.trim().toLowerCase())) : models;
  return (
    <div id="sec-mindmap">
<SettingsGroup title={T("材料导图")}>
{ready && (
        <>
          <div className="form-field" ref={boxRef}>
            <label>
              {T("导图模型")}
              <SettingsInfo label={T("导图模型")}>
                {T("留空则使用上方「模型名」。导图框架与深挖不需要深度思考，推荐速度快的非推理模型，如 deepseek-ai/DeepSeek-V4.1-Flash；服务商地址与 Key 沿用上方配置。")}
              </SettingsInfo>
            </label>
            <div className="model-select">
              <input
                className="mono"
                value={model}
                placeholder={T("留空 = 跟随全局模型")}
                onChange={(e) => {
                  setModel(e.target.value);
                  if (models.length > 0) setOpen(true);
                }}
                onFocus={() => {
                  if (models.length > 0) setOpen(true);
                }}
                onBlur={() => void save("mindmapModel", model.trim())}
                onKeyDown={(e) => {
                  if (isImeComposing(e)) return; // 组字中的 Esc 属于输入法（取消组字），不收下拉
                  if (e.key === "Escape") setOpen(false);
                }}
              />
              {open && models.length > 0 && (
                <div className="model-dropdown">
                  {filtered
                    .filter((m) => m !== model)
                    .map((m) => (
                      <button
                        key={m}
                        className={`model-option mono${m === model ? " model-option-active" : ""}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setModel(m);
                          setOpen(false);
                          void save("mindmapModel", m);
                        }}
                      >
                        {m}
                      </button>
                    ))}
                  {filtered.length === 0 && <div className="model-option model-empty mono">{T("列表无匹配 — 将直接使用手输的模型名")}</div>}
                </div>
              )}
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("并发数")}
              <SettingsInfo label={T("并发数")}>{T("同时进行的导图请求数（1–8，默认 4）；遇到限流会自动降档。")}</SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <input
              className="mono input-num"
              type="number"
              min={1}
              max={8}
              value={concurrency}
              onChange={(e) => setConcurrency(Math.max(1, Math.min(8, Math.round(Number(e.target.value)) || 4)))}
              onBlur={() => void save("mindmapConcurrency", concurrency)}
            /></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("悬停预取")}
              <SettingsInfo label={T("悬停预取")}>{T("鼠标停在可深挖节点上时提前在后台深挖，点开即得；每日调用次数有上限。")}</SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("悬停预取开关")}>
              <button
                className={prefetch.enabled ? "active" : ""}
                onClick={() => {
                  const next = { ...prefetch, enabled: true };
                  setPrefetch(next);
                  void save("mindmapPrefetch", next);
                }}
              >
                {T("开")}
              </button>
              <button
                className={!prefetch.enabled ? "active" : ""}
                onClick={() => {
                  const next = { ...prefetch, enabled: false };
                  setPrefetch(next);
                  void save("mindmapPrefetch", next);
                }}
              >
                {T("关")}
              </button>
            </div></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span>{T("每日预取上限")}</span></div>
<div className="settings-cell-controls">
            <input
              className="mono input-num"
              type="number"
              min={0}
              max={1000}
              value={prefetch.dailyLimit}
              disabled={!prefetch.enabled}
              onChange={(e) => setPrefetch({ ...prefetch, dailyLimit: Math.max(0, Math.floor(Number(e.target.value)) || 0) })}
              onBlur={() => void save("mindmapPrefetch", prefetch)}
            />
            <span className="settings-unit">{T("次")}</span></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("选中节点自动讲解")}
              <SettingsInfo label={T("选中节点自动讲解")}>{T("选中节点时自动请求一次「作者在这里做什么」的讲解（消耗一次调用，结果缓存）。")}</SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("选中节点自动讲解开关")}>
              <button
                className={explainAuto ? "active" : ""}
                onClick={() => {
                  setExplainAuto(true);
                  void save("mindmapExplainAuto", true);
                }}
              >
                {T("开")}
              </button>
              <button
                className={!explainAuto ? "active" : ""}
                onClick={() => {
                  setExplainAuto(false);
                  void save("mindmapExplainAuto", false);
                }}
              >
                {T("关")}
              </button>
            </div></div>
          </div>
        </>
      )}
{savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存。")}</p>}
</SettingsGroup>
</div>
  );
}

function AISection() {
  const T = useT();
  const [cfg, setCfg] = useState<AIConfig | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState("");
  const [modelInput, setModelInput] = useState("");
  const [modelsOpen, setModelsOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "test" | "models" | "detect">("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [localDetect, setLocalDetect] = useState<LocalDetectResult | null>(null);
  // D446：本会话内已通过「测试连接」的地址——一致时隐藏本地地址的 /v1 后缀提示
  const [verifiedBaseUrl, setVerifiedBaseUrl] = useState<string | null>(null);
  const modelsRef = useRef<HTMLDivElement>(null);
  const switchingRef = useRef(false);

  useEffect(() => {
    aiGateway.getConfig().then((c) => {
      setCfg(c);
      if (c) setModelInput(c.model);
    });
  }, []);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (modelsRef.current && !modelsRef.current.contains(e.target as Node)) setModelsOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  async function save(partial: Record<string, unknown>) {
    const prevPreset = cfg?.preset;
    await aiGateway.setConfig(partial);
    const next = await aiGateway.getConfig();
    if (next) {
      setCfg(next);
      setModelInput(next.model);
    }
    // 切换预设：端点/模型恢复为该服务上次保存的值（未配置过则用默认值）；Key 按服务商独立留存，切回时自动恢复
    if (prevPreset && typeof partial.preset === "string" && partial.preset !== prevPreset) {
      setLocalDetect(null);
      setNotice(
        next?.hasKey
          ? { ok: true, text: T("已切换服务，并自动恢复了该服务之前保存的 API Key。") }
          : { ok: true, text: T("已切换服务。请粘贴该服务的 API Key 并保存。") }
      );
    }
  }

  // D446：切换服务商前先保存当前服务尚未提交的地址 / 模型，切回时按服务自己的 profile 恢复
  async function switchPreset(id: string) {
    if (!cfg || id === cfg.preset || switchingRef.current) return;
    switchingRef.current = true;
    try {
      await save({ baseUrl: cfg.baseUrl, model: modelInput || cfg.model });
      await save({ preset: id });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      switchingRef.current = false;
    }
  }

  // 不动 busy 状态的纯保存动作（供各 handler 复用）
  async function doSave(): Promise<AIConfig | null> {
    if (apiKey.trim()) {
      await save({ apiKey: apiKey.trim() });
      setApiKey("");
    }
    if (cfg) await save({ baseUrl: cfg.baseUrl, model: modelInput || cfg.model });
    const next = await aiGateway.getConfig();
    if (next) {
      setCfg(next);
      setModelInput(next.model);
    }
    return next;
  }

  async function handleSave(): Promise<AIConfig | null> {
    setBusy("save");
    try {
      return await doSave();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      setBusy("");
    }
  }

  async function handleTest() {
    setNotice(null);
    setModelsOpen(false);
    setBusy("test");
    try {
      const saved = await withTimeout(doSave(), 15000, T("保存配置"));
      // aiConfigUsable：本地预设免 Key（v48.68 / D112，与主进程 needKey 纪律对齐）
      if (!saved || !aiConfigUsable(saved)) {
        setNotice({ ok: false, text: T("请先粘贴 API Key，点击「保存配置」后再测试") });
        return;
      }
      const result = await withTimeout(aiGateway.test(), 90000, T("测试连接"));
      // D446：连接测试成功说明当前地址可用；隐藏本地地址的 /v1 后缀提示，改地址后重新判断
      if (result.ok) setVerifiedBaseUrl((saved.baseUrl || "").trim());
      setNotice({ ok: result.ok, text: result.ok ? T("连接正常，AI 制卡 / 解释可用") : result.message });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy("");
    }
  }

  async function handleFetchModels() {
    setNotice(null);
    setBusy("models");
    try {
      await withTimeout(doSave(), 15000, T("保存配置"));
      const list = await withTimeout(aiGateway.listModels(), 30000, T("拉取模型列表"));
      setModels(list);
      setModelFilter("");
      setModelsOpen(list.length > 0);
      setNotice({
        ok: true,
        text: list.length > 0 ? T("已拉取 {n} 个模型 — 点击「模型名」框从列表选择", { n: list.length }) : T("服务未返回模型列表，请手输")
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy("");
    }
  }

  // 本地运行时探测（v48.68 / D112）：主进程扫 Ollama/LM Studio 默认端口，
  // 命中即采用其地址并把模型列表填入下拉；未命中给可读指引，绝不挂死
  async function handleDetectLocal() {
    setNotice(null);
    setModelsOpen(false);
    setBusy("detect");
    try {
      const r = await withTimeout(aiGateway.detectLocal(), 20000, T("检测本地服务"));
      if (!r) {
        setNotice({ ok: false, text: T("当前应用不支持本地探测，请重启应用后再试") });
        return;
      }
      setLocalDetect(r);
      if (r.detected) {
        if (r.baseUrl && cfg && r.baseUrl !== cfg.baseUrl) await save({ baseUrl: r.baseUrl });
        setModels(r.models || []);
        setModelFilter("");
        setNotice({
          ok: true,
          text: T("检测到 {name}（{url}）· {n} 个模型已填入「模型名」下拉", { name: r.runtimeName || T("本地服务"), url: r.baseUrl, n: (r.models || []).length })
        });
      } else {
        setNotice({ ok: false, text: r.message || T("未检测到本地模型服务") });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy("");
    }
  }

  if (!cfg) return null;

  const presets: AiPresetMeta[] = cfg.presets && cfg.presets.length > 0 ? cfg.presets : FALLBACK_PRESETS;
  const presetMeta = presets.find((p) => p.id === cfg.preset);
  // v49.272 / D445：不预填默认模型；预设携带的 modelPlaceholder 为精简推荐（zh-CN 源键经四语词典翻译）
  const modelPlaceholder = presetMeta?.model || (presetMeta?.modelPlaceholder ? T(presetMeta.modelPlaceholder) : T("模型名（可手输）"));
  const filtered = modelFilter
    ? models.filter((m) => m.toLowerCase().includes(modelFilter.toLowerCase()))
    : models;

  return (
    <SettingsSection id="sec-ai" title={T("AI 服务")}>
<SettingsGroup className="settings-group-presets">
{GROUP_ORDER.map((g) => {
        const items = presets.filter((p) => (p.group || "official") === g);
        if (items.length === 0) return null;
        return (
          <div key={g} className="ai-preset-group">
            <p className="ai-preset-group-label">{T(GROUP_LABELS[g] || g)}</p>
            <div className="skin-list">
              {items.map((p) => {
                // v49.272 / D445：注册按钮链接取 promoUrl（邀请注册链接）优先，否则回落到既有 keyUrl（官网 / 控制台）
                const signupUrl = p.promoUrl || p.keyUrl;
                return (
                  <div key={p.id} className="ai-preset-item">
                    <button
                      className={`ai-preset-btn${cfg.preset === p.id ? " active" : ""}`}
                      onClick={() => void switchPreset(p.id)}
                    >
                      <span className="ai-preset-name">{p.name}</span>
                      {/* v49.270 / D443 + v49.271 / D444：促销徽标由注册表 promoBadge 下发（文案走四语词典），与注册按钮解耦 */}
                      {p.promoBadge && <span className="ai-preset-badge">{T("注册即得 $5")}</span>}
                      {/* D115：名称后缀灰字（p.hint）不再渲染；hint 数据仍在注册表，Key 区引导语仍消费 */}
                    </button>
                    {signupUrl && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm ai-preset-promo-btn"
                        title={T("在浏览器中打开注册链接")}
                        onClick={() => void window.windowAPI?.openExternal(signupUrl)}
                      >
                        {T("注册")}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
</SettingsGroup>
<SettingsGroup>
{cfg.preset === "local" && (
        <div className="settings-row settings-row-wrap settings-row-end">
          <div className="settings-cell-controls"><button className="btn btn-outline btn-sm" disabled={busy !== ""} onClick={handleDetectLocal}>
            {busy === "detect" ? T("检测中…") : T("检测本地服务")}
          </button>
          {localDetect && (
            <span className={localDetect.detected ? "ai-test-ok" : "ai-test-fail"}>
              {localDetect.detected
                ? T("已检测到 {name}", { name: localDetect.runtimeName || T("本地服务") })
                : (localDetect.message || T("未检测到本地模型服务"))}
            </span>
          )}</div>
        </div>
      )}
<div className="ai-fields">
        {cfg.preset === "custom" && (
          <div className="form-field">
            <label>{T("Base URL（OpenAI 兼容，含 /v1）")}</label>
            <input
              value={cfg.baseUrl}
              placeholder="https://api.example.com/v1"
              onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
            />
          </div>
        )}
        {cfg.preset === "local" && (
          <div className="form-field">
            <label>
              {T("服务地址（Ollama 默认 11434，LM Studio 默认 1234）")}
              <SettingsInfo label={T("服务地址")}>{T("本机服务无需 API Key；端口 Ollama 11434 / LM Studio 1234。")}</SettingsInfo>
            </label>
            <input
              className="mono"
              value={cfg.baseUrl}
              placeholder="http://localhost:11434/v1"
              onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
            />
            {!/\/v\d+$/.test(cfg.baseUrl.trim()) && verifiedBaseUrl !== cfg.baseUrl.trim() && (
              <p className="ai-test-fail">
                {T("地址缺少 /v1 后缀 —— OpenAI 兼容端点通常需要它（如 http://127.0.0.1:1234/v1）")}
              </p>
            )}
          </div>
        )}

        <div className="form-field" ref={modelsRef}>
          <label>
            {T("模型名")}
            {presetMeta?.keyUrl && (
              <SettingsInfo label={T("模型名")}>
                {T("在")}{" "}
                <a href={presetMeta.keyUrl} target="_blank" rel="noreferrer">
                  {presetMeta.name}
                </a>{" "}
                {T("创建 Key。")}{presetMeta.hint}
              </SettingsInfo>
            )}
          </label>
          <div className="model-select">
            <input
              className="mono"
              value={modelInput}
              placeholder={modelPlaceholder}
              onChange={(e) => {
                const v = e.target.value;
                setModelInput(v);
                setCfg({ ...cfg, model: v });
                // 有模型列表时才进入搜索过滤
                if (models.length > 0) setModelsOpen(true);
              }}
              onFocus={() => {
                if (models.length > 0) {
                  setModelFilter(cfg.model);
                  setModelsOpen(true);
                }
              }}
              onKeyDown={(e) => {
                if (isImeComposing(e)) return; // 组字中的 Esc 属于输入法（取消组字），不收下拉
                if (e.key === "Escape") setModelsOpen(false);
              }}
            />
            {modelsOpen && models.length > 0 && (
              <div className="model-dropdown">
                {filtered
                  .filter((m) => m !== modelInput)
                  .map((m) => (
                    <button
                      key={m}
                      className={`model-option mono${m === cfg.model ? " model-option-active" : ""}`}
                      onClick={() => {
                        setCfg({ ...cfg, model: m });
                        setModelInput(m);
                        setModelsOpen(false);
                      }}
                    >
                      {m}
                    </button>
                  ))}
                {filtered.length === 0 && (
                  <div className="model-option model-empty mono">
                    {T("列表无匹配 — 将直接使用手输的模型名")}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* D331：思考模式对所有模型生效（按服务 / 模型自动选参数写法）；思考吃光额度时引擎自动放大额度重试一次 */}
        <div className="form-field">
          <label>
            {T("思考模式")}
            <SettingsInfo label={T("思考模式")}>
              {(cfg.thinking || "auto") === "off"
                ? T("尽量关闭模型的思考过程：更快、更省，适合生成导图和制卡。个别模型无法关闭时会自动忽略。")
                : (cfg.thinking || "auto") === "on"
                  ? T("让模型先思考再回答：更慢，但复杂内容更准确。会自动为思考预留额外的输出额度。")
                  : T("解释和制卡按下面各自的强度思考，其他功能保持模型的默认行为。不论哪种模式，若思考用光了输出额度而没有给出结果，都会自动加大额度重试一次。")}
            </SettingsInfo>
          </label>
          <div className="seg-tabs">
            {[
              { id: "auto", label: T("自动") },
              { id: "off", label: T("关闭") },
              { id: "on", label: T("开启") }
            ].map((o) => (
              <button key={o.id} className={(cfg.thinking || "auto") === o.id ? "active" : ""} onClick={() => save({ thinking: o.id })}>
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {/* D450：全局「自动」时，解释与制卡各自的思考强度 */}
        {(cfg.thinking || "auto") === "auto" &&
          ([["explain", T("解释的思考强度")], ["card_gen", T("制卡的思考强度")]] as const).map(([key, label]) => (
            <div className="form-field" key={key}>
              <label>
                {label}
                <SettingsInfo label={label}>
                  {T("不思考最快，几秒内开始显示。强度只用于解释的正文和制卡；图示、术语表等组件不思考，没通过本地检查才用低强度重做。调高强度后，内容更细致，但可能要等几十秒。少数模型不允许关闭思考，会自动用它的最低强度。")}
                </SettingsInfo>
              </label>
              <div className="seg-tabs" data-testid={`thinking-${key}`}>
                {([["off", T("不思考")], ["low", T("低")], ["high", T("中")], ["max", T("强")]] as const).map(([id, text]) => (
                  <button key={id} className={(cfg.featureThinking?.[key] || "off") === id ? "active" : ""} onClick={() => save({ featureThinking: { [key]: id } })}>
                    {text}
                  </button>
                ))}
              </div>
            </div>
          ))}

        {((cfg.thinking || "auto") === "on" || ((cfg.thinking || "auto") === "auto" && /glm-5\.[2-9]/i.test(cfg.model))) && (
          <div className="form-field">
            <label>{T("思考强度")}</label>
            <div className="seg-tabs">
              {[
                { id: "low", label: T("低") },
                { id: "high", label: T("中") },
                { id: "max", label: T("强") }
              ].map((o) => (
                <button
                  key={o.id}
                  className={(cfg.reasoningEffort || "low") === o.id ? "active" : ""}
                  onClick={() => save({ reasoningEffort: o.id })}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {cfg.preset !== "local" && (
          <div className="form-field">
            <label>{T("API Key {state}", { state: cfg.hasKey ? T("（已保存）") : T("（尚未保存 — 填好后点「保存配置」）") })}</label>
            <input
              type="password"
              value={apiKey}
              placeholder={cfg.hasKey ? "••••••••" : "cmd-… / sk-…"}
              onChange={(e) => setApiKey(e.target.value)}
            />
            {/* C-20：系统密钥库不可用时 Key 只留本次运行内存（不落盘），重启后需重新输入 */}
            {cfg.keyStorage === "session" && (
              <p className="form-hint">{T("系统密钥库不可用，Key 只在本次运行期间有效。Linux 用户请安装并解锁 GNOME Keyring 或 KWallet。")}</p>
            )}
          </div>
        )}
      </div>
<div className="settings-toolbar settings-toolbar-end">
        <button className="btn btn-primary btn-sm" disabled={busy !== ""} onClick={handleSave}>
          {busy === "save" ? T("保存中…") : T("保存配置")}
        </button>
        <button className="btn btn-secondary btn-sm" disabled={busy !== ""} onClick={handleTest}>
          {busy === "test" ? T("测试中…") : T("测试连接")}
        </button>
        <button className="btn btn-outline btn-sm" disabled={busy !== ""} onClick={handleFetchModels}>
          {busy === "models" ? T("拉取中…") : T("拉取模型列表")}
        </button>
      </div>
{(busy === "test" || busy === "models" || busy === "save") && <SkeletonBlock h={32} />}
{notice && <p className={notice.ok ? "ai-test-ok" : "ai-test-fail"}>{notice.text}</p>}
</SettingsGroup>
<SettingsGroup>
<GenuiSettingsRow />
<GenuiImageSettingsRows />
<LookupServiceRows />
</SettingsGroup>
<MindmapSettingsBlock models={models} />
</SettingsSection>
  );
}

// ---------- 调度规则（v48.70 / D114）：学习日 + 同源卡延后物理合并 ----------
// 两个 h4 子块的根元素保留 id sec-learningday / sec-siblingbury（m12 直达定位，设计稿 §5.3/§12-T4）。
function ScheduleSection() {
  const T = useT();
  return (
    <SettingsSection id="sec-schedule" title={T("调度规则")}>
      <div id="sec-learningday">
        <LearningDayBlock />
      </div>
      <div id="sec-siblingbury">
        <SiblingBuryBlock />
      </div>
    </SettingsSection>
  );
}

// 学习日（v23，D21/§4.4.8）：统计口径的「新一天」起点 = 本地钟面 0-23 时，默认 0（午夜）。
// 仅影响统计（今日完成度/热力/日聚合）；FSRS 调度间隔与优化训练不受其影响。
function LearningDayBlock() {
  const T = useT();
  const [cutoff, setCutoff] = useState<number | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    settingsStore.get<number>("app", "dayCutoffHour", 0).then((v) => setCutoff(Number(v) || 0));
  }, []);
  const options = Array.from({ length: 24 }, (_, h) => ({
    value: String(h),
    label: h === 0 ? T("午夜 0 点（默认）") : T("凌晨/上午 {h} 点", { h })
  }));
  async function update(v: string) {
    const h = Number(v);
    setCutoff(h);
    await settingsStore.set("app", "dayCutoffHour", h);
    setSavedTick((t) => t + 1);
    window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
  }
  return (
    <SettingsGroup title={T("学习日")}>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("新一天从")}
          <SettingsInfo label={T("新一天从")}>{T("凌晨的学习计入前一天。仅影响统计与热力图，不影响 FSRS 复习间隔。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        {cutoff !== null && (
          <Dropdown value={String(cutoff)} options={options} align="left" onChange={update} title={T("学习日切点")} />
        )}</div>
      </div>
{savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存，统计口径即时生效。")}</p>}
</SettingsGroup>
  );
}

// 同源卡延后（v34，M12/D33/§4.16）：同一制卡来源单元的多张卡同一学习日只放行一张、其余延至次日。
// 延后是队列视图而非调度写入——不改 FSRS 的 due/S/D，不产生复习日志，次日自动解封。
function SiblingBuryBlock() {
  const T = useT();
  const [cfg, setCfg] = useState<{ enabled: boolean; newCards: boolean; reviewCards: boolean; perDay: number; sourceTextLimit: number } | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    settingsStore
      .get<Partial<{ enabled: boolean; newCards: boolean; reviewCards: boolean; perDay: number; sourceTextLimit: number }> | null>("app", "siblingBury", null)
      .then((v) =>
        setCfg({
          enabled: v?.enabled !== false,
          newCards: v?.newCards !== false,
          reviewCards: v?.reviewCards !== false,
          perDay: Number.isInteger(v?.perDay) && (v?.perDay as number) >= 1 ? (v!.perDay as number) : 1,
          sourceTextLimit: Number.isInteger(v?.sourceTextLimit) && (v?.sourceTextLimit as number) > 0 ? (v!.sourceTextLimit as number) : 300
        })
      );
  }, []);
  async function update(patch: Partial<NonNullable<typeof cfg>>) {
    if (!cfg) return;
    const next = { ...cfg, ...patch };
    setCfg(next);
    await settingsStore.set("app", "siblingBury", next);
    setSavedTick((t) => t + 1);
    window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
  }
  return (
    <SettingsGroup title={T("同源卡延后")} info={<><SettingsInfo label={T("同源卡延后")}>{T("同源组同日只放行一张，防互相泄题；不改调度，次日自动解封，仍可在卡片浏览页主动复习。")}</SettingsInfo></>}>
{cfg && (
        <>
          <div className="settings-row">
            <div className="settings-cell-label"><span>{T("同源卡延后")}</span></div>
<div className="settings-cell-controls">
            <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("同源卡延后开关")}>
              <button className={cfg.enabled ? "active" : ""} onClick={() => update({ enabled: true })}>{T("开")}</button>
              <button className={!cfg.enabled ? "active" : ""} onClick={() => update({ enabled: false })}>{T("关")}</button>
            </div></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span>{T("新卡同源延后")}</span></div>
<div className="settings-cell-controls">
            <input type="checkbox" checked={cfg.newCards} onChange={(e) => update({ newCards: e.target.checked })} /></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span>{T("复习卡同源延后")}</span></div>
<div className="settings-cell-controls">
            <input type="checkbox" checked={cfg.reviewCards} onChange={(e) => update({ reviewCards: e.target.checked })} /></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span>{T("同源组每日放行")}</span></div>
<div className="settings-cell-controls">
            <input
              className="mono input-num"
              type="number"
              min={1}
              max={20}
              value={cfg.perDay}
              onChange={(e) => update({ perDay: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })}
            />
            <span className="settings-unit">{T("张")}</span></div>
          </div>
          <div className="settings-row settings-row-wrap">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("短材料阈值")}
              <SettingsInfo label={T("短材料阈值")}>{T("该字符数以内才按「同一次选区」建组（长选区各卡锚定不同知识点，不延后）。")}</SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <input
              className="mono input-num input-num-md"
              type="number"
              min={50}
              max={100000}
              step={50}
              value={cfg.sourceTextLimit}
              onChange={(e) => update({ sourceTextLimit: Math.max(50, Number(e.target.value) || 300) })}
            /></div>
          </div>
        </>
      )}
{savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存，队列即时生效。")}</p>}
</SettingsGroup>
  );
}

// ---------- 卡面与标签（v48.70 / D114）：卡面信息密度 + 标签功能总开关物理合并 ----------
// data-cf-* / tags-enabled-toggle / data-tags-on/off 钩原样保留（d104/d107 为 document 级查询，位置无关）。
function CardTagsSection() {
  const T = useT();
  return (
    <SettingsSection
      id="sec-cardtags"
      title={T("卡面与标签")}
      info={
        <SettingsInfo label={T("制卡台")}>
          {T("手动制卡、AI 制卡、AI 解释都在制卡台里；顶栏「制卡台」按钮或 Ctrl+K 开合。制卡台固定在右侧，正文让位 400px，窗口大小不变。")}
        </SettingsInfo>
      }
    >
      <CardFaceBlock />
      <TagsBlock />
    </SettingsSection>
  );
}

// 制卡台（v48.79 / D123；v49.104 / D270）：固定右侧内推、窗口大小不变；放置选择退役
//（D270 迁移兼容：app.workbenchPlacement 键留在旧库，渲染层零消费）。
// ---------- 标签功能总开关（v48.63，D107）：一键开启/关闭全部标签入口与展示 ----------
// 覆盖：手动制卡标签行、AI 制卡的批注标签继承（批 F 的 AI 建议标签届时同受此开关）、
// 复习页标签区与快捷打标、浏览器批量打标/去标、卡详情标签区、筛选牌组构建器标签条件。
// 只隐藏入口与展示——已存标签数据零改动，重新打开即恢复；查询 tag: 与已存 scope 照常生效。
// 卡面信息密度（v48.61，D104/D94 设计稿 §3.5）：背面辅助字段三开关
// 纯显示开关：关闭即不渲染对应块；不改卡内数据、不影响 CardLint。作用于复习页背面与卡详情预览（同一组件）。
function CardFaceBlock() {
  const T = useT();
  const [cfg, setCfg] = useState<{ mnemonic: boolean; example: boolean; sourceRef: boolean } | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    settingsStore.get<unknown>("app", "cardFaceExtras", null).then((v) => {
      const src = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
      setCfg({
        mnemonic: src.mnemonic !== false,
        example: src.example !== false,
        sourceRef: src.sourceRef !== false
      });
    });
  }, []);
  async function update(patch: Partial<NonNullable<typeof cfg>>) {
    if (!cfg) return;
    const next = { ...cfg, ...patch };
    setCfg(next);
    await settingsStore.set("app", "cardFaceExtras", next);
    setSavedTick((t) => t + 1);
    window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
  }
  return (
    <SettingsGroup
      title={T("卡面信息密度")}
      info={
        <SettingsInfo label={T("卡面信息密度")}>{T("关闭即不渲染对应块；不改卡内数据，也不影响制卡时的质检。")}</SettingsInfo>
      }
    >
      {cfg && (
        <>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">{T("显示助记")}</span></div>
            <div className="settings-cell-controls">
              <input type="checkbox" data-cf-mnemonic checked={cfg.mnemonic} onChange={(e) => update({ mnemonic: e.target.checked })} />
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">{T("显示例子")}</span></div>
            <div className="settings-cell-controls">
              <input type="checkbox" data-cf-example checked={cfg.example} onChange={(e) => update({ example: e.target.checked })} />
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">{T("显示来源")}</span></div>
            <div className="settings-cell-controls">
              <input type="checkbox" data-cf-source checked={cfg.sourceRef} onChange={(e) => update({ sourceRef: e.target.checked })} />
            </div>
          </div>
        </>
      )}
      {savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存，卡面即时生效。")}</p>}
    </SettingsGroup>
  );
}

// ---------- 标签功能总开关（v48.63，D107）：一键开启/关闭全部标签入口与展示 ----------
// 覆盖：手动制卡标签行、AI 制卡的批注标签继承（批 F 的 AI 建议标签届时同受此开关）、
// 复习页标签区与快捷打标、浏览器批量打标/去标、卡详情标签区、筛选牌组构建器标签条件。
// 只隐藏入口与展示——已存标签数据零改动，重新打开即恢复；查询 tag: 与已存 scope 照常生效。
function TagsBlock() {
  const T = useT();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    settingsStore.get<unknown>("app", "tagsEnabled", null).then((v) => setEnabled(v !== false));
  }, []);
  async function update(next: boolean) {
    setEnabled(next);
    await settingsStore.set("app", "tagsEnabled", next);
    // 广播设置变更（App 主题/皮肤同款事件）——设置模态常开在当前视图之上，宿主不重挂载也能即时生效
    eventBus.emit("settings/changed", { scope: "app", key: "tagsEnabled" });
    setSavedTick((t) => t + 1);
    window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
  }
  return (
    <SettingsGroup title={T("标签功能")}>
{enabled !== null && (
        <div className="settings-row">
          <div className="settings-cell-label"><span className="settings-row-label">
            {T("启用标签功能")}
            <SettingsInfo label={T("启用标签功能")}>{T("关闭隐藏全部标签入口与展示（AI 标签建议同停）；已存标签数据原样保留，重开即恢复。")}</SettingsInfo>
          </span></div>
<div className="settings-cell-controls">
          <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("标签功能开关")} data-testid="tags-enabled-toggle">
            <button className={enabled ? "active" : ""} data-tags-on onClick={() => update(true)}>{T("开")}</button>
            <button className={!enabled ? "active" : ""} data-tags-off onClick={() => update(false)}>{T("关")}</button>
          </div></div>
        </div>
      )}
{savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存，各界面即时生效。")}</p>}
</SettingsGroup>
  );
}

// ---------- 摘录复习（v48.22，D58/§6.8）：复习方式（v49.61 / D232：分开处理 / 混合复习）/ 混编模式 / 推送引擎 ----------
// 实验项必须带「实验功能 · 早期开发阶段」标识与说明（用户口径）；切换推送引擎为**无损**操作
// （每引擎私有子空间互不覆盖，A→B→A 往返逐字段等值，指南 §6.8-4）。
function ExtractReviewSection() {
  const T = useT();
  const [cfg, setCfg] = useState<{ mergeIntoReview: boolean; interleave: InterleaveMode; engine: ExtractEngine } | null>(null);
  const [savedTick, setSavedTick] = useState(0);
  const [rerankNote, setRerankNote] = useState<string | null>(null);
  // v48.80（D124 / 设计稿 §9.5）：E2 知识点就绪度说明随学习者模型总开关显示
  const [learnerOn, setLearnerOn] = useState(true);
  const frontierNote = learnerOn ? learnerStringsSafe().settings.frontierReady : learnerStringsSafe().settings.frontierOff;
  useEffect(() => {
    void learnerSettings.read().then((s) => setLearnerOn(s.enabled));
    const off = eventBus.on("settings/changed", (p) => {
      if ((p as { scope?: string; key?: string } | undefined)?.key !== "learner") return;
      void learnerSettings.read().then((s) => setLearnerOn(s.enabled));
    });
    return off;
  }, []);
  const [busyRerank, setBusyRerank] = useState(false);
  async function runRerank() {
    setBusyRerank(true);
    setRerankNote(null);
    try {
      const r = await rerankExtractsNow();
      if (!r.ok) setRerankNote(T("未能重排：{reason}", { reason: r.reason || T("未知原因") }));
      else if (r.usedAI) setRerankNote(T("已按 AI 重排 {n} 条（之后的摘录写操作会自动刷新）", { n: r.count }));
      else setRerankNote(T("未采用 AI 结果：{reason}——当前用本地因子序", { reason: r.reason || T("输出未通过本地裁决") }));
    } catch (e) {
      setRerankNote(T("重排失败：{msg}", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusyRerank(false);
    }
  }
  useEffect(() => {
    void extractSettings.read().then(setCfg);
  }, []);
  async function update(patch: Partial<NonNullable<typeof cfg>>) {
    if (!cfg) return;
    const next = { ...cfg, ...patch };
    setCfg(next);
    await extractSettings.write(patch);
    setSavedTick((t) => t + 1);
    window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
  }
  return (
    <SettingsSection id="sec-extracts" title={T("摘录复习")}>
<SettingsGroup>
{cfg && (
        <>
          {/* v49.61 / D232：「并入复习队列」开关改为二选一的「复习方式」（存储键不变：app.extracts.mergeIntoReview） */}
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("复习方式")}
              <SettingsInfo label={T("复习方式")}>
                {T("分开处理：闪卡在「复习」页、摘录在顶栏「摘录」页各自连续处理，两页各自撤销。混合复习：到期摘录按混编规则穿插在「复习」页里与闪卡一起处理，Z 依次撤销最近的评分或摘录操作（与摘录页同一条撤销链）；「摘录」页仍可单独处理摘录。切换不写任何调度状态。")}
              </SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("复习方式")} data-review-mode>
              <button className={!cfg.mergeIntoReview ? "active" : ""} data-mode="separate" onClick={() => void update({ mergeIntoReview: false })}>{T("分开处理")}</button>
              <button className={cfg.mergeIntoReview ? "active" : ""} data-mode="mixed" onClick={() => void update({ mergeIntoReview: true })}>{T("混合复习（SuperMemo 式）")}</button>
            </div></div>
          </div>
          {cfg.mergeIntoReview && (
            <div className="settings-row" data-interleave-row>
              <div className="settings-cell-label"><span className="settings-row-label">
                {T("混编规则")}
                <SettingsInfo label={T("混编规则")}>{T("切换不写任何调度状态：未放行的摘录仍在库内到期，切换后立即可见。")}</SettingsInfo>
              </span></div>
<div className="settings-cell-controls">
              <Dropdown
                value={cfg.interleave}
                align="left"
                options={[
                  { value: "quota-1-4", label: T("上限 1:4（每 4 张卡至多 1 条摘录，SuperMemo 口径）") },
                  { value: "by-due", label: T("按到期时间自然混排") }
                ]}
                onChange={(v) => void update({ interleave: v as InterleaveMode })}
              /></div>
            </div>
          )}
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("摘录推送引擎")}
              <SettingsInfo label={T("摘录推送引擎")}>
                {T("实验引擎按本地因子（优先级/逾期/搁置/同书连击）排序并给逐条可验证理由；AI 重排只影响处理顺序、经本地裁决过滤；{note}。切回 SuperMemo 无损。", { note: frontierNote })}
              </SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <Dropdown
              value={cfg.engine}
              align="left"
              options={[
                { value: "sm19-default", label: EXTRACT_ENGINE_LABEL["sm19-default"] },
                { value: "ai-next-extract", label: EXTRACT_ENGINE_LABEL["ai-next-extract"] }
              ]}
              onChange={(v) => void update({ engine: v as ExtractEngine })}
            /></div>
          </div>
          {cfg.engine === "ai-next-extract" && (
            <>
              {/* 实验标识句按契约保留行内（D114 §9）；完整语义入「摘录推送引擎」tooltip */}
              <p className="form-hint">{T("实验功能 · 早期开发阶段。")}</p>
              <div className="settings-row">
                <div className="settings-cell-label"><span>{T("AI 重排")}</span></div>
<div className="settings-cell-controls">
                <button className="btn btn-outline btn-sm" data-rerank-now disabled={busyRerank} onClick={() => void runRerank()}>
                  {T("立即重排（对当前到期批）")}
                </button></div>
              </div>
              {rerankNote && <p className="form-hint">{rerankNote}</p>}
            </>
          )}
        </>
      )}
{savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存，队列即时生效。")}</p>}
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- 每日上限（v48.22，D58/§6.8-5）：四类上限 + 三层限幅 ----------
// 硬边界（复习上限 ≥ 新上限 × 5）由**主进程 settings:set 兜底拒写**，此处只做即时提示；
// 用量为派生值（review_logs / extract_ops），重启不漂移。
function LimitsSection() {
  const T = useT();
  const [limits, setLimits] = useState<Limits | null>(null);
  const [state, setState] = useState<LimitsState | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [advisory, setAdvisory] = useState<string[]>([]);
  const [savedTick, setSavedTick] = useState(0);
  useEffect(() => {
    void (async () => {
      setLimits(await extractSettings.readLimits());
      setState(await fetchLimitsState());
    })();
  }, []);
  async function save(patch: Partial<Limits>) {
    if (!limits) return;
    const next = { ...limits, ...patch };
    const verdict = await validateLimits(next);
    setErrors(verdict.errors);
    setAdvisory(verdict.advisory);
    if (!verdict.ok) return; // 硬边界：拒绝保存并就地解释（主进程另有一道兜底）
    setLimits(next);
    try {
      await extractSettings.writeLimits(next);
      setState(await fetchLimitsState());
      setSavedTick((t) => t + 1);
      window.setTimeout(() => setSavedTick((t) => t + 1), 2000);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    }
  }
  const num = (label: string, key: keyof Limits, hint: string, tip?: ReactNode) => (
    <div className="settings-row" key={key}>
      <div className="settings-cell-label"><span className="settings-row-label">
        {label}
        <SettingsInfo label={label}>
          <p>{hint}</p>
          {tip ? <p>{tip}</p> : null}
        </SettingsInfo>
      </span></div>
      <div className="settings-cell-controls">
        <input
          className="mono input-num input-num-md"
          type="number"
          min={0}
          max={9999}
          value={limits ? Number(limits[key]) : 0}
          onChange={(e) => void save({ [key]: Math.max(0, Math.min(9999, Number(e.target.value) || 0)) } as Partial<Limits>)}
        />
      </div>
    </div>
  );
  return (
    <SettingsSection
      id="sec-limits"
      title={T("每日上限")}
      info={
        <SettingsInfo label={T("每日上限")}>
          {T("四类上限按学习日（「新一天从」时刻）计算，全部范围共享同一份额度；填 0 表示不限制。")}
        </SettingsInfo>
      }
    >
<SettingsGroup>
{limits && (
        <>
          {num(T("每日新卡片上限"), "newCardsPerDay", T("首次作答的卡片张数"))}
          {num(
            T("每日卡片复习上限"),
            "cardReviewsPerDay",
            T("卡片作答总次数（新卡与复习卡共用）"),
            T("硬边界：不得低于新卡上限的 5 倍；低于 10 倍时给出提示（Anki 经验：20 张新卡约 200 次复习/日）。")
          )}
          {num(T("每日新摘录上限"), "newExtractsPerDay", T("新引入的摘录条数"))}
          {num(T("每日摘录处理上限"), "extractReviewsPerDay", T("到期摘录的处理条数"))}
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("复习上限用尽后仍发新卡与新摘录")}
              <SettingsInfo label={T("复习上限用尽后仍发新卡与新摘录")}>{T("关闭（默认）＝防积压的结构闸：复习额度用尽即停发新卡与新摘录。")}</SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <input
              type="checkbox"
              checked={limits.ignoreReviewLimitForNew}
              onChange={(e) => void save({ ignoreReviewLimitForNew: e.target.checked })}
            /></div>
          </div>
          {state && (
            <p className="form-hint">
              {T("今日已用：新卡 {a}/{b} · 复习 {c}/{d} · 新摘录 {e}/{f} · 摘录处理 {g}/{h}", {
                a: state.usage.newCards, b: state.limits.newCardsPerDay || "∞",
                c: state.usage.cardReviews, d: state.limits.cardReviewsPerDay || "∞",
                e: state.usage.newExtracts, f: state.limits.newExtractsPerDay || "∞",
                g: state.usage.extractReviews, h: state.limits.extractReviewsPerDay || "∞"
              })}
              {state.newBlocked ? T("（复习额度已用尽，新卡与新摘录已停发）") : ""}
            </p>
          )}
        </>
      )}
{errors.length > 0 && <p className="ai-test-err">{errors.join(T("；"))}</p>}
{errors.length === 0 && advisory.length > 0 && <p className="form-hint">{T("提示：")}{advisory.join(T("；"))}</p>}
{savedTick % 2 === 1 && <p className="ai-test-ok settings-saved">{T("已保存，队列即时生效。")}</p>}
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- 用户记忆（v45，M14-UM1，D39 / §6.7）----------
// v48.114（D159）：用户记忆功能暂时移除——MemorySection（sec-memory）整体摘除，代码存于 git 历史与
// §6.7 冻结契约（重实装时按契约恢复区块：总开关/文件位置/立即整理/注入预算/补处理/重置记忆/一次性说明）。

// FSRS 参数优化（v12）：从复习记录训练个性化权重（fsrs-rs-nodejs），应用后调度即刻生效
function FSRSSection() {
  const T = useT();
  const [stats, setStats] = useState<{ reviewCount: number; cardCount: number; minRecommended: number; enough: boolean } | null>(null);
  const [activeSource, setActiveSource] = useState<string | null>(null);
  const [trainedW, setTrainedW] = useState<number[] | null>(null);
  const [metrics, setMetrics] = useState<{ logLoss: number; rmseBins: number } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    (window as unknown as { optimizerAPI?: { stats: () => Promise<{ reviewCount: number; cardCount: number; minRecommended: number; enough: boolean }> } }).optimizerAPI
      ?.stats()
      .then(setStats)
      .catch(() => setStats(null));
    // v23：当前活跃配置返回完整快照；此处只取来源用于展示（引擎热重建由主进程推送驱动，F9）
    (window as unknown as { optimizerAPI?: { current: () => Promise<{ id: string; source: string } | null> } }).optimizerAPI
      ?.current()
      .then((cfg) => setActiveSource(cfg?.source ?? null))
      .catch(() => setActiveSource(null));
  }, []);

  async function handleTrain() {
    setBusy(true);
    setNotice(null);
    setTrainedW(null);
    setMetrics(null);
    setProgress(0);
    try {
      const api = (window as unknown as {
        optimizerAPI?: {
          train: () => Promise<{ ok: boolean; error?: string; weights?: number[]; reviewCount?: number; cardCount?: number; logLoss?: number; rmseBins?: number }>;
          onProgress: (cb: (p: { percent: number }) => void) => () => void;
        };
      }).optimizerAPI!;
      const off = api.onProgress((p) => setProgress(Math.round(p.percent)));
      const result = await api.train();
      off();
      if (result.ok && result.weights) {
        setTrainedW(result.weights);
        setMetrics({ logLoss: result.logLoss ?? 0, rmseBins: result.rmseBins ?? 0 });
        setNotice({
          ok: true,
          text: T("训练完成：{reviews} 条复习记录（{cards} 张卡）。点击「应用」后新权重立即生效。", { reviews: result.reviewCount, cards: result.cardCount })
        });
      } else {
        setNotice({ ok: false, text: result.error || T("训练失败") });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function handleApply() {
    if (!trainedW) return;
    const api = (window as unknown as { optimizerAPI?: { apply: (w: number[]) => Promise<{ ok: boolean; configId?: string }> } }).optimizerAPI!;
    // v23：apply 只移动 fsrsConfigId 指针；主进程提交成功后广播 fsrs:configChanged 热重建引擎（F9）
    const result = await api.apply(trainedW);
    if (result?.ok) {
      setTrainedW(null);
      setActiveSource("optimizer");
      setNotice({ ok: true, text: T("已应用优化权重，复习调度即刻使用新参数。") });
    } else {
      setNotice({ ok: false, text: T("应用失败，请重试。") });
    }
  }

  async function handleReset() {
    const api = (window as unknown as { optimizerAPI?: { reset: () => Promise<{ ok: boolean; configId?: string }> } }).optimizerAPI!;
    const result = await api.reset();
    if (result?.ok) {
      setActiveSource("default");
      setNotice({ ok: true, text: T("已恢复 FSRS 默认参数。") });
    } else {
      setNotice({ ok: false, text: T("恢复失败，请重试。") });
    }
  }

  return (
    <SettingsSection id="sec-fsrs" title={T("FSRS 参数优化")}>
<SettingsGroup>
<div className="settings-row">
        <div className="settings-cell-label">
          {stats && <span className="settings-row-label">
            {T("复习记录 {n} 条", { n: stats.reviewCount })}
            {stats.enough ? T("，可优化") : T("（建议 {min}+ 条后再优化）", { min: stats.minRecommended })}
          </span>}
          <span className="form-hint">{T("当前参数：")}{activeSource === "optimizer" ? T("优化权重") : T("默认参数")}</span>
        </div>
        <div className="settings-cell-controls"><button className="btn btn-primary btn-sm" disabled={busy} onClick={handleTrain}>
          {busy ? T("训练中… {pct}%", { pct: progress !== null ? progress : "" }) : T("开始优化")}
        </button>
        {trainedW && (
          <button className="btn btn-secondary btn-sm" onClick={handleApply}>
            {T("应用优化结果")}
          </button>
        )}
        {activeSource === "optimizer" && (
          <button className="btn btn-outline btn-sm" onClick={handleReset}>
            {T("恢复默认")}
          </button>
        )}</div>
      </div>
{metrics && (
        <p className="form-hint">
          logLoss <span className="mono">{metrics.logLoss.toFixed(4)}</span> · RMSE{" "}
          <span className="mono">{metrics.rmseBins.toFixed(4)}</span>
        </p>
      )}
{notice && <p className={notice.ok ? "ai-test-ok" : "ai-test-fail"}>{notice.text}</p>}
</SettingsGroup>
</SettingsSection>
  );
}

/** 批 4 / D266：四键的初值（与 lib/annotationSettings 的默认值同源） */
const DEFAULT_ANNOT_SETTINGS: AnnotationSettings = {
  annotateForm: DEFAULT_ANNOTATE_FORM,
  annotatePalette: [...DEFAULT_ANNOTATE_PALETTE],
  annotateCustomEnabled: true,
  annotationFilter: DEFAULT_ANNOTATION_FILTER
};

/** 色板增删：已选则移出，未选则加入（上限 8；主进程写侧还会再净化一次） */
function togglePaletteColor(current: string[], color: string): string[] {
  if (current.includes(color)) return current.filter((c) => c !== color);
  if (current.length >= ANNOT_PALETTE_MAX) return current;
  return [...current, color];
}

// ---------- 阅读外观（v20 R1b）：与阅读器快捷控件共用 settings.app.readerSettings ----------
function ReaderSection() {
  const T = useT();
  const [cfg, setCfg] = useState<ReaderSettings | null>(null);
  // v48.23（D61 §6.8-11）：多段选择的修饰键（app.multiSelectKey；默认 Ctrl / macOS 建议 Meta）
  const [multiKey, setMultiKey] = useState<MultiSelectKey | null>(null);
  // 批 4（规格 §9.2）：就地批注四键——读侧统一走 lib/annotationSettings（与两宿主同一份归一）
  const [annot, setAnnot] = useState<AnnotationSettings>(DEFAULT_ANNOT_SETTINGS);
  // D95 §E/§F：摘录卡编辑器工具栏 + 字号/字体键（读侧同一份归一；写侧 main.js settings:set 再归一一次）
  const [ext, setExt] = useState<ExtractCardSettings>({
    extractEditorToolbar: DEFAULT_EXTRACT_EDITOR_TOOLBAR,
    extractEditorToolbarFloat: DEFAULT_EXTRACT_EDITOR_TOOLBAR_FLOAT,
    extractEditorToolbarTop: DEFAULT_EXTRACT_EDITOR_TOOLBAR_TOP,
    extractFaceFontFollow: DEFAULT_EXTRACT_FACE_FONT_FOLLOW,
    extractFaceFontSize: DEFAULT_EXTRACT_FACE_FONT_SIZE,
    extractFaceFontFamily: DEFAULT_EXTRACT_FACE_FONT_FAMILY
  });
  // D122：选区浮条动作呈现（icon 图标 / text 文字）
  const [selBarStyle, setSelBarStyle] = useState<SelectionBarStyle>(DEFAULT_SELECTION_BAR_STYLE);
  // D130 R3 P1：主题管理就地表——重命名（行内输入，失焦落库）与删除（就地二次确认，焦点默认落「取消」）
  const [renameId, setRenameId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  useEffect(() => {
    settingsStore
      .get<unknown>("app", "readerSettings", null)
      .then((s) => setCfg(normalizeReaderSettings(s)))
      .catch(() => setCfg(normalizeReaderSettings(null)));
    void readMultiSelectKey().then(setMultiKey);
    void readAnnotationSettings().then(setAnnot);
    void readExtractCardSettings().then(setExt);
    void settingsStore
      .get<unknown>("app", "selectionBarStyle", DEFAULT_SELECTION_BAR_STYLE)
      .then((v) => setSelBarStyle(normalizeSelectionBarStyle(v)));
  }, []);
  // D130 R3：阅读器快捷菜单对同一键的写入经 settings/changed 回灌——滑杆与快捷菜单双向即时一致
  useEffect(() => {
    return eventBus.on("settings/changed", (p) => {
      const payload = p as { scope?: string; key?: string } | undefined;
      if (payload?.scope !== "app" || payload.key !== "readerSettings") return;
      void settingsStore
        .get<unknown>("app", "readerSettings", null)
        .then((s) => setCfg(normalizeReaderSettings(s)))
        .catch(() => {});
    });
  }, []);
  const save = (next: ReaderSettings) => {
    setCfg(next);
    void settingsStore.set("app", "readerSettings", next);
  };
  const saveMultiKey = (key: MultiSelectKey) => {
    setMultiKey(key);
    void settingsStore.set("app", "multiSelectKey", key);
  };
  /** D95：写摘录卡键（键名用显式字面量——f18 消费者扫描器按常量名反查，见 annotationSettings 同款注释） */
  const saveExtract = (next: ExtractCardSettings) => {
    setExt(next);
    void settingsStore.set("app", "extractEditorToolbar", next.extractEditorToolbar);
    void settingsStore.set("app", "extractEditorToolbarFloat", next.extractEditorToolbarFloat);
    void settingsStore.set("app", "extractEditorToolbarTop", next.extractEditorToolbarTop);
    void settingsStore.set("app", "extractFaceFontFollow", next.extractFaceFontFollow);
    void settingsStore.set("app", "extractFaceFontSize", next.extractFaceFontSize);
    void settingsStore.set("app", "extractFaceFontFamily", next.extractFaceFontFamily);
  };
  /** 写单键：本地态先动（UI 即时），主进程写侧还会再归一一次 */
  const saveAnnot = <K extends keyof AnnotationSettings>(key: K, value: AnnotationSettings[K]) => {
    setAnnot((prev) => ({ ...prev, [key]: value }));
    void writeAnnotationSetting(key, value);
  };
  // ---------- D130 R3 P1：我的主题管理（重命名/删除只在设置页——progressive disclosure） ----------
  const renameTheme = (id: string, name: string) => {
    if (!cfg) return;
    const trimmed = name.trim().slice(0, 24);
    if (!trimmed) return; // 空名不落库（保留原名；归一口同样截 24 字符）
    save({ ...cfg, customThemes: (cfg.customThemes ?? []).map((t) => (t.id === id ? { ...t, name: trimmed } : t)) });
  };
  const deleteTheme = (id: string) => {
    if (!cfg) return;
    // 删除当前正在使用的主题：外观保持不变（theme=custom + 色值仍在 appearance 上）——
    // 主题列表只是速记本，不联动清色（行为可预期，设计稿 §4.1）
    save({ ...cfg, customThemes: (cfg.customThemes ?? []).filter((t) => t.id !== id) });
  };
  const fmtDate = (ts: number) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  if (!cfg) return null;
  const a = cfg.appearance;
  return (
    <SettingsSection id="sec-reader" title={T("阅读")}>
<SettingsGroup title={T("阅读外观")}>
<div className="settings-row settings-row-stack">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("主题预设")}
          <SettingsInfo label={T("主题预设")}>{T("与阅读器顶栏「主题」菜单读写同一份设置。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs">
          {(["auto", "paper", "sepia", "forestNight", "dark", "custom"] as const).map((t) => (
            <button
              key={t}
              className={a.theme === t ? "active" : ""}
              onClick={() => {
                // D297：纸白带 themeExplicit（显式选择），否则读侧会把它当旧默认值迁移为「跟随应用」
                const next = { ...a, theme: t, themeExplicit: t === "paper" ? true : undefined };
                if (t !== "paper") delete next.themeExplicit;
                save({ ...cfg, appearance: next });
              }}
            >
              {t === "auto" ? T("跟随应用") : t === "paper" ? T("纸白") : t === "sepia" ? T("雨林日") : t === "forestNight" ? T("雨林夜") : t === "dark" ? T("暗夜") : T("自定义")}
            </button>
          ))}
        </div></div>
      </div>
{a.theme === "custom" && (
        <div className="settings-row">
          <div className="settings-cell-label"><span>{T("自定义色")}</span></div>
<div className="settings-cell-controls">
          <input type="color" value={a.bgColor || "#fafaf8"} onChange={(e) => save({ ...cfg, appearance: { ...a, bgColor: e.target.value } })} title={T("背景色")} />
          <input type="color" value={a.fgColor || "#1a1a1a"} onChange={(e) => save({ ...cfg, appearance: { ...a, fgColor: e.target.value } })} title={T("文字色")} /></div>
        </div>
      )}
<div className="settings-row">
        <div className="settings-cell-label"><span>{T("字号（{n}px）", { n: a.fontSize ?? DEFAULT_READER_FONT_SIZE })}</span></div>
<div className="settings-cell-controls">
        <input
          type="range"
          min={12}
          max={32}
          value={a.fontSize ?? DEFAULT_READER_FONT_SIZE}
          style={rangeFill(a.fontSize ?? DEFAULT_READER_FONT_SIZE, 12, 32)}
          onChange={(e) => save({ ...cfg, appearance: { ...a, fontSize: Number(e.target.value) } })}
        /></div>
      </div>
<div className="form-field">
        <label>{T("正文字体")}</label>
        {/* v49.167 / D337：BufferedInput——此前每个击键（含拼音字母）都写库并广播设置变更 */}
        <BufferedInput
          value={a.fontFamily ?? ""}
          placeholder={T("留空使用默认无衬线字体栈")}
          delay={400}
          onValueChange={(v) => save({ ...cfg, appearance: { ...a, fontFamily: v } })}
        />
      </div>
<div className="settings-row" data-reader-setting="ignorePublisherFont">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("忽略出版方字体")}
          <SettingsInfo label={T("忽略出版方字体")}>{T("开启后正文使用应用字体与常规字重；出版方内嵌字体与字重不再生效，标题、强调与代码保留语义样式。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <input
          type="checkbox"
          checked={a.ignorePublisherFont === true}
          onChange={(e) => save({ ...cfg, appearance: { ...a, ignorePublisherFont: e.target.checked } })}
        /></div>
      </div>
{/* D130 R3 P2/P3：行距（既有字段接 UI）+ 页边距 + 版心宽度——与阅读器快捷菜单读写同一字段；
          数值显示 mono + tabular-nums（.mono 的 font-feature-settings "tnum"），拖动时数字宽度不跳动 */}
<div className="settings-row" data-reader-setting="lineHeight">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("行距（")}
          <span className="mono">{a.lineHeight ?? 1.7}</span>
          {T("）")}
          <SettingsInfo label={T("行距")}>{T("正文行距（1.2–2.4）。摘录卡面行高恒跟随本设置（既有契约）；PDF 为固定版式，不适用。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <input
          type="range"
          min={1.2}
          max={2.4}
          step={0.1}
          value={a.lineHeight ?? 1.7}
          style={rangeFill(a.lineHeight ?? 1.7, 1.2, 2.4)}
          onChange={(e) => save({ ...cfg, appearance: { ...a, lineHeight: Number(e.target.value) } })}
        /></div>
      </div>
<div className="settings-row" data-reader-setting="margin">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("页边距（")}
          <span className="mono">{a.margin ?? 48}px</span>
          {T("）")}
          <SettingsInfo label={T("页边距")}>{T("分页/对开模式的上下边带（0–120px）；滚动模式的排版余白由版心宽度承担；PDF 不适用。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <input
          type="range"
          min={0}
          max={120}
          step={4}
          value={a.margin ?? 48}
          style={rangeFill(a.margin ?? 48, 0, 120)}
          onChange={(e) => save({ ...cfg, appearance: { ...a, margin: Number(e.target.value) } })}
        /></div>
      </div>
<div className="settings-row" data-reader-setting="measure">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("版心宽度（")}
          <span className="mono">{a.maxInlineSize ?? 720}px</span>
          {T("）")}
          <SettingsInfo label={T("版心宽度")}>{T("滚动模式正文列最大宽度（480–1200px）＝「页边距」在滚动模式的对应物；720px ≈ 每行 42 个全角字。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <input
          type="range"
          min={480}
          max={1200}
          step={20}
          value={a.maxInlineSize ?? 720}
          style={rangeFill(a.maxInlineSize ?? 720, 480, 1200)}
          onChange={(e) => save({ ...cfg, appearance: { ...a, maxInlineSize: Number(e.target.value) } })}
        /></div>
      </div>
{/* D130 R3 P1：我的主题管理（行 hover 出操作、hairline 分隔；删除走就地二次确认，焦点默认落「取消」） */}
</SettingsGroup>
<SettingsGroup title="我的主题">
{(cfg.customThemes ?? []).length > 0 ? (
        <div className="reader-theme-manage-list" data-reader-theme-manage-list>
          {(cfg.customThemes ?? []).map((t: CustomThemeEntry) => (
            <div className="reader-theme-manage-row" key={t.id} data-reader-theme-id={t.id}>
              <span className="reader-theme-swatch" style={{ background: t.bgColor }} aria-hidden="true" />
              {renameId === t.id ? (
                <input
                  className="reader-theme-rename-input"
                  defaultValue={t.name}
                  maxLength={24}
                  autoFocus
                  aria-label={T("重命名主题")}
                  onBlur={(e) => {
                    renameTheme(t.id, e.target.value);
                    setRenameId(null);
                  }}
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return; // 组字中的 Enter/Esc 属于输入法（确认/取消候选词）
                    if (e.key === "Enter") {
                      renameTheme(t.id, (e.target as HTMLInputElement).value);
                      setRenameId(null);
                    } else if (e.key === "Escape") setRenameId(null);
                  }}
                />
              ) : (
                <span className="reader-theme-manage-name" title={t.name}>
                  {t.name}
                </span>
              )}
              <span className="reader-theme-manage-date mono">{fmtDate(t.createdAt)}</span>
              {confirmId === t.id ? (
                /* D130 R3 实跑修正：key 强制换子树 remount——React 会就地把普通态 span 复用为确认态
                   （同为 span、子按钮同位复用），autoFocus 只在 mount 时生效，不 remount 焦点永不落
                   「取消」（设计 §6「焦点默认落取消」契约落空）。 */
                <span key="confirm" className="reader-theme-manage-actions reader-theme-manage-actions-show reveal-on-hover">
                  <button type="button" className="reader-text-btn" data-reader-theme-delete-confirm onClick={() => { deleteTheme(t.id); setConfirmId(null); }}>
                    {T("确认删除")}
                  </button>
                  <button type="button" className="reader-text-btn" autoFocus onClick={() => setConfirmId(null)}>
                    {T("取消")}
                  </button>
                </span>
              ) : (
                <span className="reader-theme-manage-actions reveal-on-hover">
                  <button type="button" className="reader-text-btn" data-reader-theme-rename onClick={() => setRenameId(t.id)}>
                    {T("重命名")}
                  </button>
                  <button type="button" className="reader-text-btn" data-reader-theme-delete onClick={() => setConfirmId(t.id)}>
                    {T("删除")}
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="reader-theme-empty">{T("在阅读器里把自定义色保存为主题后，会出现在这里。")}</p>
      )}
</SettingsGroup>
<SettingsGroup title={T("选区与批注")}>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("多段选择修饰键")}
          <SettingsInfo label={T("多段选择修饰键")}>{T("按住它再选不相邻段＝加选；重复选＝移出；Esc 清空。Alt+Z/C/E/X/D 等纯键盘组合不受影响。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <Dropdown
          value={multiKey ?? DEFAULT_MULTI_SELECT_KEY}
          align="left"
          options={MULTI_SELECT_KEYS.map((k) => ({
            value: k,
            label: k === "Meta" ? T("Meta（macOS 的 Command）") : k
          }))}
          onChange={(v) => saveMultiKey(v as MultiSelectKey)}
        /></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("默认标注形式")}
          <SettingsInfo label={T("默认标注形式")}>{T("底色＝高亮填充；下划线＝批注色线。都可在选区浮条里直接切换。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs">
          {([["highlight", "高亮"], ["underline", "下划线"]] as const).map(([id, label]) => (
            <button
              key={id}
              className={annot.annotateForm === id ? "active" : ""}
              data-annot-form={id}
              onClick={() => saveAnnot("annotateForm", id)}
            >
              {T(label)}
            </button>
          ))}
        </div></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("批注色板")}
          <SettingsInfo label={T("批注色板")}>{T("勾选的颜色与顺序＝调色排里出现的颜色与顺序；点色即执行当前模式的动作。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="annot-palette-pick" data-annot-palette>
          {ANNOT_COLORS.map((c) => {
            const on = annot.annotatePalette.includes(c);
            return (
              <button
                key={c}
                type="button"
                className={`swatch${on ? " on" : ""}`}
                data-palette-color={c}
                aria-pressed={on}
                title={on ? T("{c}（点击移出色板）", { c }) : T("{c}（点击加入色板，最多 8 支）", { c })}
                style={{ background: `var(--annot-${c})` }}
                onClick={() => saveAnnot("annotatePalette", togglePaletteColor(annot.annotatePalette, c))}
              />
            );
          })}
        </div></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("自定义取色")}
          <SettingsInfo label={T("自定义取色")}>{T("调色排末位是否显示「自定义…」入口。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs">
          {([[true, "显示"], [false, "隐藏"]] as const).map(([id, label]) => (
            <button
              key={String(id)}
              className={annot.annotateCustomEnabled === id ? "active" : ""}
              data-annot-custom={String(id)}
              onClick={() => saveAnnot("annotateCustomEnabled", id)}
            >
              {T(label)}
            </button>
          ))}
        </div></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("批注栏默认筛选")}
          <SettingsInfo label={T("批注栏默认筛选")}>{T("批注栏打开时的初始筛选；栏顶段控与本键同一份设置。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs">
          {([["all", "全部"], ["extract", "摘录"], ["highlight", "高亮"]] as const).map(([id, label]) => (
            <button
              key={id}
              className={annot.annotationFilter === id ? "active" : ""}
              data-annot-filter={id}
              onClick={() => saveAnnot("annotationFilter", id)}
            >
              {T(label)}
            </button>
          ))}
        </div></div>
      </div>
{/* D122/D266：选区浮条六个动作的呈现——文字（默认，全条无图标）或图标（全条无文字） */}
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("选区浮条按钮样式")}
          <SettingsInfo label={T("选区浮条按钮样式")}>{T("文字＝六个动作全部写文字、浮条里没有图标；图标＝六个动作全部用图标（悬停显示名称）、没有文字标签。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs">
          {([["text", "文字"], ["icon", "图标"]] as const).map(([id, label]) => (
            <button
              key={id}
              className={selBarStyle === id ? "active" : ""}
              data-sel-bar-style={id}
              data-testid={`setting-sel-bar-style-${id}`}
              onClick={() => {
                setSelBarStyle(id);
                void settingsStore.set("app", "selectionBarStyle", id);
              }}
            >
              {T(label)}
            </button>
          ))}
        </div></div>
      </div>
</SettingsGroup>
<SettingsGroup title={T("摘录卡编辑器")}>
{/* v49.289 / D462：工具条显示方式（合并原三个开关；全部编辑面生效） */}
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("编辑工具条")}
          <SettingsInfo label={T("编辑工具条")}>
            {T("对所有卡片、摘录和笔记的输入框生效。按需出现：选中文字时在旁边显示工具条，输入 / 时显示插入菜单。填空题的挖空工具始终可用。")}
          </SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("编辑工具条")} data-testid="setting-editor-toolbar">
          {([["bottom", "固定在底部"], ["top", "固定在顶部"], ["demand", "按需出现"], ["off", "不显示"]] as const).map(([mode, label]) => {
            const active = toolbarModeOf(ext) === mode;
            return (
              <button key={mode} type="button" data-mode={mode} className={active ? "active" : ""} aria-pressed={active} onClick={() => saveExtract({ ...ext, ...toolbarKeysOf(mode) })}>
                {T(label)}
              </button>
            );
          })}
        </div></div>
      </div>
{/* D95 §F.2：摘录卡字号——默认跟随阅读界面，可独立自定义字号/字体（行高恒跟随） */}
<div className="settings-row">
        <div className="settings-cell-label"><span>{T("摘录卡字号")}</span></div>
<div className="settings-cell-controls">
        <label className="widget-toggle-main">
          <input
            type="checkbox"
            data-testid="setting-extract-font-follow"
            checked={ext.extractFaceFontFollow}
            onChange={(e) => saveExtract({ ...ext, extractFaceFontFollow: e.target.checked })}
          />
          <span>{T("跟随阅读界面字号/字体")}</span>
        </label></div>
      </div>
{!ext.extractFaceFontFollow && (
        <>
          <div className="settings-row">
            <div className="settings-cell-label"><span>{T("摘录卡字号（{n}px）", { n: ext.extractFaceFontSize })}</span></div>
<div className="settings-cell-controls">
            <input
              type="range"
              min={10}
              max={40}
              data-testid="setting-extract-font-size"
              value={ext.extractFaceFontSize}
              onChange={(e) => saveExtract({ ...ext, extractFaceFontSize: Number(e.target.value) })}
            /></div>
          </div>
          <div className="form-field">
            <label>{T("摘录卡字体")}</label>
            <BufferedInput
              data-testid="setting-extract-font-family"
              value={ext.extractFaceFontFamily}
              placeholder={T("留空使用应用默认字体")}
              delay={400}
              onValueChange={(v) => saveExtract({ ...ext, extractFaceFontFamily: v })}
            />
          </div>
        </>
      )}
</SettingsGroup>
<SettingsGroup title={T("导入")}>
<ImportRemoteMediaRow />
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- M2 备份与恢复（§9.1 M2）：手动备份/恢复 + 每日首启自动滚动备份 ----------
type BackupCounts = { items: number; cards: number; extracts: number; assets: number };
// D206：最近一次启动期自动备份的结局快照（main.js 内存态，本轮没跑过时为 null）
interface LastAutoBackup {
  at: number;
  ok: boolean;
  skipped: boolean;
  error: string | null;
  clockSkewSuspected: boolean;
  /** C-23：主库快照 quick_check 不通过（true = 已暂停删除旧备份） */
  integrityWarning: boolean;
}
interface BackupInfo {
  dbBytes: number;
  assetFiles: number;
  assetBytes: number;
  counts: BackupCounts;
  backupDir: string;
  lastAuto?: LastAutoBackup | null;
  /** D235：时钟回拨现场探测（备份目录里建于「未来」的备份份数与最晚时间；每次 backup:info 现取） */
  clockSkew?: { suspected: boolean; count: number; latestAt: number | null } | null;
}
interface BackupEntry {
  file: string;
  path: string;
  label: string;
  createdAt: number;
  includesAIConfig: boolean;
  counts: BackupCounts | null;
  assetFiles: number | null;
  sizeBytes: number;
  valid: boolean;
}

function backupAPI() {
  return (window as unknown as {
    backupAPI?: {
      info: () => Promise<BackupInfo>;
      create: (opts: { includeAIConfig: boolean }) => Promise<{ ok: boolean; file?: string; error?: string; skipped?: boolean }>;
      list: () => Promise<{ backupDir: string; backups: BackupEntry[] }>;
      pickDir: () => Promise<string | null>;
      openDir: () => Promise<boolean>;
      pickFile: () => Promise<string | null>;
      // C-38c（审计）：备份 meta 预览——fromOtherDevice = 备份来自另一台设备（只提示，不阻止）
      meta: (file: string) => Promise<{
        ok: boolean;
        fromOtherDevice: boolean;
        deviceId: string | null;
        schemaVersion: number | null;
        // D248（T13）：BDI 是否包含 / 跨库快照偏差 / 是否早于清除边界（确认框提示用）
        behavior?: { included: boolean; reason: string | null; snapshotAt: number | null; crossDbSkewMs: number; skipsRestore: boolean } | null;
      }>;
      restore: (file: string) => Promise<{ ok: boolean; error?: string; needsRestart?: boolean; safetyFile?: string | null }>;
      // C-39（审计）：导出到 Anki Phase 1（TSV + 媒体，单向）；openAnkiDir 打开最近一次导出目录（主进程记忆）
      exportAnki: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; dir?: string; basic?: number; cloze?: number; skipped?: number; media?: number; warnings?: number }>;
      openAnkiDir: () => Promise<boolean>;
      relaunch: () => void;
      // C-23：主库快照完整性检查不通过的主进程推送（payload = { message, integrity }）
      onIntegrityWarning?: (callback: (payload: { message: string; integrity?: Record<string, string> }) => void) => () => void;
    };
  }).backupAPI!;
}

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const BACKUP_LABEL: Record<string, string> = { manual: "手动", auto: "自动", safety: "安全" };

// ---------- 日志（v48.75 / D119，设计 docs/design/APP-LOGGING-D119.md）：诊断文件唯一入口 ----------
// logsAPI 访问（preload 暴露；局部断言，先例＝backupAPI）
function logsAPI() {
  return (window as unknown as {
    logsAPI?: { openFolder: () => Promise<boolean> };
  }).logsAPI!;
}

function LogsSection() {
  const T = useT();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  async function openFolder() {
    try {
      const ok = await logsAPI().openFolder();
      setNotice(
        ok
          ? { ok: true, text: T("已在系统文件管理器中打开日志文件夹。") }
          : { ok: false, text: T("打开日志文件夹失败，请重试。") }
      );
    } catch (err) {
      setNotice({ ok: false, text: T("打开日志文件夹失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }) });
    }
  }
  return (
    <SettingsSection
      id="sec-logs"
      title={T("日志")}
      info={
        <SettingsInfo label={T("日志")}>
          {T("软件运行与错误信息记录在本地日志文件中（只含时间、错误消息与运行状态，不含书籍内容）。遇到问题时，可将日志文件发送给开发者协助排查。")}
        </SettingsInfo>
      }
    >
<SettingsGroup>
<div className="settings-row">
        <div className="settings-cell-controls"><button className="btn btn-outline btn-sm" onClick={openFolder}>
          {T("打开日志文件夹")}
        </button></div>
      </div>
{notice && <p className={notice.ok ? "ai-test-ok" : "ai-test-fail"}>{notice.text}</p>}
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- 软件更新（v49.6 / D180）：检查更新唯一 UI 入口（sec-updates） ----------
// 状态快照与事件同构自 electron/updater.js（update:status / update:event）；
// source 分流：github＝完整流程；store＝MSIX 包身份，商店托管更新（自更新禁用）；
// dev＝开发模式；unconfigured＝打包时未写入更新源（占位 slug）；
// unsupported＝Linux deb/rpm 安装不自更新（C-30，提示走软件包管理器）。
type UpdateSource = "github" | "store" | "dev" | "unconfigured" | "unsupported";
type UpdateSiteStatus = "pending" | "ok" | "failed" | "older";
type UpdateRoute = "github" | "cnb" | null;
type UpdateStateName =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "error";
interface UpdateInfoLite {
  version?: string;
  releaseName?: string;
  releaseDate?: string;
}
interface UpdateProgressLite {
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
}
interface UpdateSnapshot {
  source: UpdateSource;
  enabled: boolean;
  currentVersion: string;
  state: UpdateStateName;
  info: UpdateInfoLite | null;
  progress: UpdateProgressLite | null;
  error: string | null;
  revision: number;
  sources: { github: UpdateSiteStatus; cnb: UpdateSiteStatus };
  route: UpdateRoute;
  phase: string;
  reason: string | null;
  canInstall: boolean;
}
type UpdateEventPayload = {
  type: UpdateStateName;
} & UpdateSnapshot;

// preload 暴露（局部断言，先例＝backupAPI）
function updateAPI() {
  return (window as unknown as {
    updateAPI?: {
      status: () => Promise<UpdateSnapshot>;
      check: () => Promise<UpdateSnapshot>;
      download: () => Promise<UpdateSnapshot>;
      install: () => Promise<boolean>;
      openRelease: () => Promise<boolean>;
      onEvent: (cb: (e: UpdateEventPayload) => void) => () => void;
    };
  }).updateAPI!;
}

const UPDATE_SOURCE_HINT: Record<UpdateSource, string> = {
  github: "更新同时检查 GitHub 与 CNB；发现新版本后，下载与重启安装均需你确认。",
  store: "当前版本由 Microsoft Store 安装，更新由商店自动管理，无需手动检查。",
  dev: "开发模式不检查更新。",
  unconfigured: "打包时未写入更新源（发布前需在 electron-builder.yml 填写 GitHub 仓库并重新打包）。",
  unsupported: "当前由系统软件包管理器（deb/rpm）安装，应用内不自更新，请通过软件包管理器更新。"
};

function routeLabel(route: UpdateRoute): string {
  return route === "cnb" ? "CNB" : route === "github" ? "GitHub" : "";
}

function updateReasonText(reason: string | null | undefined, T: ReturnType<typeof useT>): string {
  return T(updateReasonMessage(reason));
}

function sourceProgressText(snap: UpdateSnapshot, T: ReturnType<typeof useT>): string {
  const text = updateSourceProgress(snap);
  return text ? T(text.key, text.params) : "";
}

function UpdateSection() {
  const T = useT();
  const [snap, setSnap] = useState<UpdateSnapshot | null>(null);
  const [autoOn, setAutoOn] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    const api = updateAPI();
    if (!api) return;
    void api.status().then((s) => {
      if (alive) setSnap((prev) => acceptUpdateSnapshot(prev, s) as UpdateSnapshot | null);
    });
    void settingsStore.get<unknown>("app", "updateAutoCheck", true).then((v) => {
      if (alive) setAutoOn(v !== false);
    });
    const off = api.onEvent((e) => {
      if (!alive) return;
      setSnap((prev) => acceptUpdateSnapshot(prev, snapshotFromEvent(e) as UpdateSnapshot) as UpdateSnapshot | null);
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (!snap || autoOn === null) return null;

  const isGithub = snap.source === "github";
  const st = snap.state;
  const checking = st === "checking";
  const downloading = st === "downloading";
  const busy = checking || downloading;
  const routeName = routeLabel(snap.route);
  let manualOnly = false;

  // 状态行（github 渠道下随检查-下载状态机流转；其余渠道只显示说明）
  let statusLine = "";
  if (isGithub) {
    if (st === "checking") {
      statusLine = sourceProgressText(snap, T) || T("正在同时检查 GitHub 和 CNB…");
    } else if (st === "not-available") {
      if (snap.reason === "not-applicable") statusLine = T("暂时没有适用于此设备的更新。");
      else if (snap.reason === "higher-version-pending") statusLine = T("新版本尚未就绪，请稍后重新检查。");
      else if (snap.sources.github === "ok" && snap.sources.cnb === "ok") statusLine = T("已是最新版本。");
      else statusLine = T("该来源暂未发现更新。");
    } else if (st === "available") {
      if (!snap.canInstall) {
        manualOnly = true;
        statusLine = T("发现新版本 v{version}，请前往发布页手动下载。", { version: snap.info?.version ?? "?" });
      } else {
        statusLine = T("发现新版本 v{version}，可下载安装。", { version: snap.info?.version ?? "?" });
        if (snap.reason === "higher-version-pending") statusLine += T("另一来源的更高版本尚未就绪。");
      }
    } else if (st === "downloading") {
      if (snap.phase === "probing") statusLine = T("正在选择下载线路…");
      else if (snap.phase === "switching") statusLine = T("已切换到 {route}，正在继续下载", { route: routeName || "GitHub" });
      else if (snap.phase === "restarting") statusLine = T("安装包校验未通过，正在重新下载…");
      else if (snap.phase === "verifying") statusLine = T("正在校验更新包…");
      else if (routeName) {
        const pct = snap.progress?.percent;
        const speed = formatUpdateSpeed(snap.progress?.bytesPerSecond);
        // 向下取整：没下完之前不显示 100%
        if (pct === undefined || pct === null) statusLine = T("正在通过 {route} 下载…", { route: routeName });
        else if (speed) statusLine = T("正在通过 {route} 下载 · {pct}% · {speed}", { route: routeName, pct: Math.floor(pct), speed });
        else statusLine = T("正在通过 {route} 下载 · {pct}%", { route: routeName, pct: Math.floor(pct) });
      } else statusLine = T("正在下载更新…");
    } else if (st === "downloaded") {
      if (!snap.canInstall) {
        manualOnly = true;
        statusLine = T("发现新版本 v{version}，请前往发布页手动下载。", { version: snap.info?.version ?? "?" });
      } else {
        statusLine = T("更新包已就绪（v{version}），请确认重启并安装。", { version: snap.info?.version ?? "?" });
      }
    } else if (st === "error") {
      const reason = snap.reason ?? snap.error;
      statusLine = snap.info && snap.canInstall && updateReasonMessage(reason) === updateReasonMessage("network")
        ? T("下载没有完成，已下载的部分会保留。可以重试，或使用下方的手动下载。")
        : updateReasonText(reason, T);
    } else if (!autoOn) {
      statusLine = T("更新联网已关闭。");
    }
  }

  // 非检查/下载阶段：单站失败或另一来源尚未同步只作静默说明，不产生红条
  const siteNote = isGithub && !busy && st !== "error" ? sourceProgressText(snap, T) : "";
  const percent = downloading ? snap.progress?.percent : undefined;
  // D469：下载失败后候选仍在，直接重试并从已下载处继续；检查失败时没有版本信息，只能重新检查
  const canRetry = st === "error" && Boolean(snap.info) && snap.canInstall;

  return (
    <SettingsSection id="sec-updates" title={T("软件更新")}>
<SettingsGroup>
<p className="form-hint">
        {T("当前版本 v{version}。", { version: snap.currentVersion })}{T(UPDATE_SOURCE_HINT[snap.source])}
      </p>
{isGithub && (
        <>
          <p className="form-hint" data-update-dual-source="1">
            {T("同时检查 GitHub 和 CNB，下载时自动选择线路。")}
          </p>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              {T("自动检查更新")}
              <SettingsInfo label={T("自动检查更新")}>
                {T("启动 30 秒后同时查询 GitHub 与 CNB 的最新发布版本（只检查、不下载）；关闭后停止全部更新联网，开启后可手动检查。检查请求不含任何个人数据。")}
              </SettingsInfo>
            </span></div>
<div className="settings-cell-controls">
            <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("自动检查更新")}>
              <button
                className={autoOn ? "active" : ""}
                onClick={() => {
                  setAutoOn(true);
                  void settingsStore.set("app", "updateAutoCheck", true);
                }}
              >
                {T("开启")}
              </button>
              <button
                className={!autoOn ? "active" : ""}
                onClick={() => {
                  setAutoOn(false);
                  void settingsStore.set("app", "updateAutoCheck", false);
                }}
              >
                {T("关闭")}
              </button>
            </div></div>
          </div>
          <div className="settings-row">
            <div className="settings-cell-label"><span className="settings-row-label">
              <span data-update-status="1">{statusLine}</span>
              {siteNote && (
                <span className="form-hint" data-update-sources="1">
                  {siteNote}
                </span>
              )}
              {percent !== undefined && percent !== null && (
                <span
                  className="update-progress"
                  role="progressbar"
                  aria-label={T("下载更新")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.floor(percent)}
                >
                  <b style={{ transform: `scaleX(${percent / 100})` }} />
                </span>
              )}
            </span></div>
<div className="settings-cell-controls">
            {st === "available" && snap.canInstall ? (
              <button
                className="btn btn-secondary btn-sm"
                data-action="download-update"
                disabled={!autoOn}
                onClick={() => {
                  void updateAPI().download();
                }}
              >
                {T("下载更新")}
              </button>
            ) : st === "downloaded" && snap.canInstall ? (
              <button
                className="btn btn-secondary btn-sm"
                data-action="install-update"
                onClick={() => {
                  void updateAPI().install();
                }}
              >
                {T("重启并安装")}
              </button>
            ) : manualOnly ? (
              <button
                className="btn btn-secondary btn-sm"
                data-action="open-release"
                onClick={() => {
                  void updateAPI().openRelease();
                }}
              >
                {T("打开发布页下载")}
              </button>
            ) : canRetry ? (
              <button
                className="btn btn-secondary btn-sm"
                data-action="retry-update"
                disabled={!autoOn}
                onClick={() => {
                  void updateAPI().download();
                }}
              >
                {T("重试下载")}
              </button>
            ) : st === "error" ? (
              <button
                className="btn btn-outline btn-sm"
                disabled={!autoOn}
                onClick={() => {
                  void updateAPI().check();
                }}
              >
                {T("重新检查")}
              </button>
            ) : (
              <button
                className="btn btn-outline btn-sm"
                disabled={!autoOn || busy}
                onClick={() => {
                  void updateAPI().check();
                }}
              >
                {!autoOn ? T("开启后可检查更新") : downloading ? T("下载中…") : checking ? T("检查中…") : T("检查更新")}
              </button>
            )}</div>
          </div>
        </>
      )}
</SettingsGroup>
{snap.source !== "store" && <ManualDownloadGroup />}
</SettingsSection>
  );
}

// v49.296 / D469：自动更新不成功时的出路。地址是公开仓库主页，target=_blank 由主进程交系统浏览器（D293 同款）。
const CNB_REPO_URL = "https://cnb.cool/nutation-releases/Nutation";

function ManualDownloadGroup() {
  const T = useT();
  const repos = [
    { id: "cnb", name: "CNB", tag: T("国内推荐"), url: CNB_REPO_URL, icon: <IconCloud size={20} /> },
    { id: "github", name: "GitHub", tag: T("海外推荐"), url: REPO_URL, icon: <IconGithub size={20} /> }
  ];
  return (
    <SettingsGroup title={T("手动下载")}>
      <p className="form-hint">
        {T("自动更新不成功时，可在浏览器打开任一仓库，从「Releases」下载最新安装包，直接覆盖安装。两处内容相同，学习数据不受影响。")}
      </p>
      <ul className="update-repos">
        {repos.map((repo) => (
          <li key={repo.id}>
            <a className="update-repo" data-update-repo={repo.id} href={repo.url} target="_blank" rel="noreferrer">
              <span className="update-repo-icon" aria-hidden="true">{repo.icon}</span>
              <span className="update-repo-text">
                <span className="update-repo-name">
                  {repo.name}
                  <span className="update-repo-tag">{repo.tag}</span>
                </span>
                <span className="update-repo-url">{repo.url.replace(/^https?:\/\//, "")}</span>
              </span>
              <span className="update-repo-go" aria-hidden="true"><IconArrowUpRight size={16} /></span>
            </a>
          </li>
        ))}
      </ul>
    </SettingsGroup>
  );
}

function GenuiImageCacheRow() {
  const T = useT();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<number | "failed" | null>(null);
  const api = (window as Window & { genuiImageAPI?: { clearCache: () => Promise<{ freed: number }> } }).genuiImageAPI;

  async function clearCache() {
    if (!api) {
      setResult("failed");
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const { freed } = await api.clearCache();
      setResult(freed);
    } catch {
      setResult("failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-row settings-row-wrap settings-row-end">
      <div className="settings-cell-controls"><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void clearCache()}>
        {T("清除图片缓存")}
      </button>
      <span className="form-hint" role="status">
        {result === "failed" ? T("未能清除图片缓存。") : result !== null ? T("已清除 {n} 张图片缓存。", { n: result }) : null}
      </span></div>
    </div>
  );
}

// ---------- 关于（v49.7 / D181）：应用信息 + 开源许可清单 ----------
// 纯信息节：零设置键；唯一交互＝项目主页外链（D293，不进设置存储、不发请求）。
// 许可清单为静态数据手工维护，口径＝运行时直接依赖
// （不列构建期工具与测试依赖）；许可类型以 node_modules 各包 package.json 实测为准；
// 不写版本号——版本随升级漂移，清单只固化「用了什么、什么许可」。版本号复用
// update:status 快照（currentVersion，真源 package.json version，D180），不新增 IPC。
// v49.126 / D293：项目主页——地址只写这一处，可见文本由它派生（去掉协议前缀）。
// 外链一律 target=_blank：主进程 setWindowOpenHandler 把 http(s) 交系统浏览器并拒绝开新窗
//（electron/main.js），渲染层永不自行导航（v20 既有契约）。零新 IPC / 零新设置键。
const REPO_URL = "https://github.com/xiongdy54/Nutation";

const OSS_ITEMS: Array<{ name: string; license: string; note?: string }> = [
  { name: "Electron", license: "MIT", note: "应用框架（含 Chromium / Node.js）" },
  { name: "React · React DOM", license: "MIT", note: "界面框架" },
  { name: "better-sqlite3", license: "MIT", note: "SQLite 存储" },
  { name: "sql.js", license: "MIT", note: "SQLite（WASM）" },
  { name: "ts-fsrs", license: "MIT", note: "FSRS 调度内核" },
  { name: "fsrs-rs-nodejs", license: "MIT", note: "FSRS 参数优化（Rust）" },
  { name: "pdfjs-dist", license: "Apache-2.0", note: "PDF 引擎" },
  { name: "epub-ts", license: "BSD-2-Clause", note: "EPUB 解析（@likecoin/epub-ts）" },
  { name: "mammoth", license: "BSD-2-Clause", note: "Word 导入" },
  { name: "Readability", license: "Apache-2.0", note: "正文提取（@mozilla/readability）" },
  { name: "Milkdown", license: "MIT", note: "Markdown 编辑器 · 基于 ProseMirror（@milkdown/kit · @milkdown/react）" },
  { name: "react-markdown", license: "MIT", note: "Markdown 渲染（remark / rehype / unified 管线）" },
  { name: "markdown-it", license: "MIT", note: "Markdown 解析" },
  { name: "pele", license: "MIT", note: "Mermaid 图表渲染（obsidianmd/pele）" },
  { name: "turndown", license: "MIT", note: "HTML → Markdown" },
  { name: "micromark-extension-mark", license: "ISC" },
  { name: "github-slugger", license: "ISC" },
  { name: "KaTeX", license: "MIT", note: "数学公式渲染" },
  { name: "DOMPurify", license: "MPL-2.0 / Apache-2.0", note: "HTML 净化" },
  { name: "JSZip", license: "MIT / GPL-3.0", note: "ZIP 处理" },
  { name: "electron-updater", license: "MIT", note: "检查更新" },
  { name: "diagram-design", license: "MIT", note: "图表样式参考（cathrynlavery/diagram-design）" }
];

function AboutSection() {
  const T = useT();
  const [version, setVersion] = useState("");

  useEffect(() => {
    let alive = true;
    const api = updateAPI();
    void api
      .status()
      .then((s) => {
        if (alive) setVersion(s.currentVersion);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <SettingsSection
      id="sec-about"
      title={T("关于")}
      info={
        <SettingsInfo label={T("关于")}>
          {T("本地优先的桌面渐进阅读学习软件：你的数据全部保存在本机，不上传开发者服务器；核心功能离线可用，在线功能（AI 服务、在线配图、在线知识全谱、检查更新）可单独开关，关闭即零请求。")}
        </SettingsInfo>
      }
    >
<SettingsGroup>
<div className="about-head">
        <span className="about-name">
          <span>{"Nutation"}{version ? T(" · 版本 v{version}", { version }) : ""}</span>
          {/* v49.173 / D343：更新日志常驻入口（面板由 App 持有，叠在设置之上） */}
          <button type="button" className="about-changelog" onClick={requestOpenChangelog}>
            {T("更新日志")}
          </button>
        </span>
        <a className="about-repo" href={REPO_URL} target="_blank" rel="noreferrer">
          <IconGithub size={16} />
          <span>{REPO_URL.replace(/^https?:\/\//, "")}</span>
        </a>
      </div>
</SettingsGroup>
<SettingsGroup title={T("开源许可")} info={<><SettingsInfo label={T("开源许可")}>
          {T("本应用构建于以下开源项目之上，感谢原作者与贡献者。")}
          {" "}
          {T("清单覆盖运行时直接依赖；各组件的完整许可证文本与版权声明，以其官方发布页为准。")}
        </SettingsInfo></>}>
<ul className="oss-list">
        {OSS_ITEMS.map((it) => (
          <li key={it.name}>
            {/* 主行（名称 + 许可证两端对齐）+ meta 说明行——书架图注/批注条目同款两行语言 */}
            <span className="oss-head">
              <span className="oss-name">{it.name}</span>
              <span className="oss-lic">{it.license}</span>
            </span>
            {it.note && <span className="oss-note">{T(it.note)}</span>}
          </li>
        ))}
      </ul>
</SettingsGroup>
<SettingsGroup>
<GenuiImageCacheRow />
</SettingsGroup>
</SettingsSection>
  );
}

// ---------- D206：设置页置顶通知框（有待告知内容才渲染；级别与数据源见 src/lib/settingsNotices.ts） ----------
function noticeText(n: SettingsNotice, T: ReturnType<typeof useT>): string {
  switch (n.kind) {
    case "update":
      return T("发现新版本 v{version}，可到「软件更新」下载安装。", n.params);
    case "update-ready":
      return T("更新包已就绪（v{version}），请到「软件更新」确认重启并安装。", n.params);
    case "update-error":
      return T("更新失败：{reason}", {
        reason: updateReasonText(String(n.params?.reason ?? ""), T)
      });
    case "backup-failed":
      return T("自动备份失败：{msg}", n.params);
    case "backup-integrity":
      return T("数据库完整性检查发现问题，已暂停删除旧备份。请先不要清理备份，并导出诊断信息。");
    case "clock-skew":
      // D235：有现场数据时给出可核对的份数与最晚时间（时间改正后这些备份仍在，会挡住对应日期的自动备份）
      if (n.params && Number(n.params.count) > 0) {
        return T("有 {count} 份备份的时间晚于当前系统时间（最晚 {date}），系统时钟可能被回拨过。请核对系统时间；若时间无误，到这些日期时当天的自动备份会被跳过，可打开备份文件夹核对。", {
          count: n.params.count,
          date: Number(n.params.latestAt) > 0 ? fmtTime(Number(n.params.latestAt)) : "?"
        });
      }
      return T("检测到系统时钟可能被回拨过，请核对系统时间，否则自动备份可能多日停摆。");
    case "backup-none":
      return T("还没有任何备份，建议立即创建一份。");
    case "backup-stale":
      return T("已 {days} 天没有备份，建议立即备份一次。", n.params);
  }
}

// 「处理」按钮去向：滚到对应区块；带 flash 的再让目标按钮闪烁高亮（点击或滚出视口才停）
const NOTICE_TARGETS: Partial<Record<SettingsNoticeKind, { sectionId: string; flashAction?: string }>> = {
  update: { sectionId: "sec-updates", flashAction: "download-update" },
  "update-ready": { sectionId: "sec-updates" },
  "update-error": { sectionId: "sec-updates" },
  "backup-failed": { sectionId: "sec-backup" },
  // backup-integrity（C-23）：处置是「保留备份 + 导出诊断信息」，应用内无对应可操作按钮，不给「处理」入口
  "backup-none": { sectionId: "sec-backup", flashAction: "backup-now" },
  "backup-stale": { sectionId: "sec-backup", flashAction: "backup-now" },
  // clock-skew（D235）：改时间要去系统设置；应用内可做的是打开备份文件夹核对建于「未来」的备份
  "clock-skew": { sectionId: "sec-backup", flashAction: "open-backup-dir" }
};

function SettingsNotices({ onJump }: { onJump?: (sectionId: string) => void }) {
  const T = useT();
  const [notices, setNotices] = useState<SettingsNotice[]>([]);
  // 关闭＝本会话内忽略该条（重开设置页即复位；条件本身未消除，下轮打开仍会提示）
  const [dismissed, setDismissed] = useState<ReadonlySet<SettingsNoticeKind>>(new Set());
  const stopFlashRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let alive = true;
    const backup: Pick<SettingsNoticesInput, "lastAuto" | "clockSkew" | "latestBackupAt"> = {};
    let update: { revision: number; state: string | null; version: string | null; reason: string | null } = {
      revision: -1,
      state: null,
      version: null,
      reason: null
    };
    const recompute = () => {
      if (!alive) return;
      setNotices(
        computeSettingsNotices({
          lastAuto: backup.lastAuto,
          clockSkew: backup.clockSkew,
          latestBackupAt: backup.latestBackupAt,
          updateState: update.state,
          updateVersion: update.version,
          updateReason: update.reason
        })
      );
    };
    const applyUpdate = (snapshot: {
      revision?: number;
      state: string;
      info?: { version?: string } | null;
      reason?: string | null;
      error?: string | null;
    }) => {
      const fields = noticeUpdateFields(snapshot, update.revision);
      if (!fields) return;
      update = {
        revision: fields.revision,
        state: fields.updateState,
        version: fields.updateVersion,
        reason: fields.updateReason
      };
      recompute();
    };
    const loadBackup = async () => {
      const bapi = backupAPI();
      if (bapi) {
        // info 与 list 分别取：backupDir 坏掉（不可读/指向文件）时 list 会 reject——
        // 那正是最需要红框（自动备份失败）的场景，不能让一个源拖垮另一个
        const [infoR, listR] = await Promise.allSettled([bapi.info(), bapi.list()]);
        if (infoR.status === "fulfilled") {
          backup.lastAuto = infoR.value.lastAuto ?? null;
          backup.clockSkew = infoR.value.clockSkew;
        }
        if (listR.status === "fulfilled") {
          // D235：建于「未来」的备份（时钟回拨遗留）不算「最近一次备份」，否则「已 N 天没有备份」永不触发
          backup.latestBackupAt = latestSaneBackupAt(listR.value.backups.map((b) => b.createdAt));
        }
      }
      recompute();
    };
    const loadUpdate = async () => {
      const uapi = updateAPI();
      if (uapi) {
        try {
          applyUpdate(await uapi.status());
        } catch { /* 同上 */ }
      }
    };
    const off = updateAPI()?.onEvent((event) => {
      if (alive) applyUpdate({ ...event, state: event.type });
    });
    void loadBackup();
    void loadUpdate();
    const timer = window.setInterval(() => {
      void loadBackup();
      void loadUpdate();
    }, 60000);
    return () => {
      alive = false;
      if (off) off();
      window.clearInterval(timer);
    };
  }, []);

  // 卸载（关闭设置页）时兜底清掉闪烁态
  useEffect(() => () => stopFlashRef.current?.(), []);

  const startFlash = (action: string) => {
    stopFlashRef.current?.();
    const btn = document.querySelector<HTMLElement>(`[data-action="${action}"]`);
    if (!btn) return; // 目标按钮不在场（如更新态不含下载钮）→ 只滚动不闪烁
    const reduce = motionPreference() === "off";
    btn.classList.add(reduce ? "flash-hold" : "flash-blink");
    const onBtnClick = () => stopFlashRef.current?.();
    btn.addEventListener("click", onBtnClick);
    // 滚出视口即停（用户规格）。先「入画」武装再检测离画——smooth 滚动途中按钮起初在视口外，不能误停
    let armed = false;
    let raf = 0;
    const check = () => {
      const r = btn.getBoundingClientRect();
      const inView = r.bottom > 0 && r.top < window.innerHeight;
      if (!armed && inView) armed = true;
      else if (armed && !inView) { stopFlashRef.current?.(); return; }
      raf = requestAnimationFrame(check);
    };
    stopFlashRef.current = () => {
      btn.classList.remove("flash-blink", "flash-hold");
      btn.removeEventListener("click", onBtnClick);
      cancelAnimationFrame(raf);
      stopFlashRef.current = null;
    };
    raf = requestAnimationFrame(check);
  };

  const handle = (n: SettingsNotice) => {
    const t = NOTICE_TARGETS[n.kind];
    if (!t) return;
    // v49.253 / D426：分页模式下目标节可能不在当前页——先切页，等可见后再滚动与闪烁
    onJump?.(t.sectionId);
    const reveal = () => {
      const sec = document.getElementById(t.sectionId);
      if (!sec) return;
      const reduce = motionPreference() === "off";
      sec.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      if (t.flashAction) startFlash(t.flashAction);
    };
    requestAnimationFrame(() => requestAnimationFrame(reveal));
  };

  const visible = notices.filter((n) => !dismissed.has(n.kind));
  if (visible.length === 0) return null;
  return (
    <div className="settings-notices" role="status">
      {visible.map((n) => {
        const t = NOTICE_TARGETS[n.kind];
        return (
          <div key={n.kind} className="settings-notice" data-level={n.level}>
            <span className="settings-notice-text">{noticeText(n, T)}</span>
            <span className="settings-notice-actions">
              {t && (
                <button className="btn btn-outline btn-sm" onClick={() => handle(n)}>
                  {T("处理")}
                </button>
              )}
              <button
                className="icon-btn settings-notice-close"
                title={T("关闭提醒")}
                aria-label={T("关闭提醒")}
                onClick={() => setDismissed((s) => new Set(s).add(n.kind))}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function BackupSection() {
  const T = useT();
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [list, setList] = useState<{ backupDir: string; backups: BackupEntry[] } | null>(null);
  const [autoOn, setAutoOn] = useState(true);
  const [keep, setKeep] = useState(7);
  const [includeKey, setIncludeKey] = useState(false);
  const [busy, setBusy] = useState<"" | "backup" | "restore" | "anki">("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmFile, setConfirmFile] = useState<{
    path: string;
    name: string;
    fromOtherDevice?: boolean;
    // D248（T13）：备份内 BDI 状态（确认框提示用）
    behavior?: { included: boolean; crossDbSkewMs: number; skipsRestore: boolean } | null;
  } | null>(null);
  const [restored, setRestored] = useState(false);
  // C-39（审计）：导出到 Anki 的最近一次结果（成功后显示统计与「打开文件夹」）
  const [ankiResult, setAnkiResult] = useState<{ basic: number; cloze: number; skipped: number } | null>(null);

  useEffect(() => {
    reload();
    settingsStore.get<boolean>("app", "autoBackupEnabled", true).then(setAutoOn);
    settingsStore.get<number>("app", "autoBackupKeep", 7).then((v) => setKeep(Number(v) || 7));
  }, []);

  async function reload() {
    const api = backupAPI();
    if (!api) return;
    const [i, l] = await Promise.all([api.info(), api.list()]);
    setInfo(i);
    setList(l);
  }

  async function toggleAuto(on: boolean) {
    setAutoOn(on);
    await settingsStore.set("app", "autoBackupEnabled", on);
  }

  async function changeKeep(n: number) {
    const v = Math.max(1, Math.min(90, Math.round(n) || 7));
    setKeep(v);
    await settingsStore.set("app", "autoBackupKeep", v);
  }

  async function changeDir() {
    const dir = await backupAPI().pickDir();
    if (!dir) return;
    await settingsStore.set("app", "backupDir", dir);
    await reload();
  }

  // C-39（审计）：导出到 Anki（dialog 选目录 → 主进程写 TSV + media；界面不出现「牌组」一词，D157）
  async function doExportAnki() {
    setBusy("anki");
    setNotice(null);
    try {
      const r = await backupAPI().exportAnki();
      if (r && r.ok) {
        setAnkiResult({ basic: r.basic ?? 0, cloze: r.cloze ?? 0, skipped: r.skipped ?? 0 });
      } else if (r && r.canceled) {
        // 用户取消选择目录：不是错误，不打扰
      } else {
        setNotice({ ok: false, text: T("导出失败：{msg}", { msg: (r && r.error) || "" }) });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
    setBusy("");
  }

  async function doBackup() {
    setBusy("backup");
    setNotice(null);
    try {
      const r = await backupAPI().create({ includeAIConfig: includeKey });
      if (r.ok) {
        setNotice({
          ok: true,
          text: r.skipped ? T("今日自动备份已存在，无需重复。") : T("备份完成：{file}", { file: r.file?.split(/[\\/]/).pop() ?? "" })
        });
        await reload();
      } else {
        setNotice({ ok: false, text: T("备份失败：{msg}", { msg: r.error ?? "" }) });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
    setBusy("");
  }

  async function doRestore() {
    if (!confirmFile) return;
    setBusy("restore");
    setNotice(null);
    try {
      const r = await backupAPI().restore(confirmFile.path);
      if (r.ok) {
        setRestored(true);
        setConfirmFile(null);
        setNotice({
          ok: true,
          text: T("恢复完成（当前数据已安全备份至 {file}）。重启应用后生效——重启前请勿继续使用软件。", { file: r.safetyFile?.split(/[\\/]/).pop() ?? "" })
        });
        await reload();
      } else {
        setNotice({ ok: false, text: T("恢复失败：{msg}", { msg: r.error ?? "" }) });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
    setBusy("");
  }

  async function pickRestoreFile() {
    const file = await backupAPI().pickFile();
    if (!file) return;
    // C-38c（审计）：恢复前读备份 meta——备份来自另一台设备时在确认框多提示一句（只提示，不阻止）
    let fromOtherDevice = false;
    let behavior: { included: boolean; crossDbSkewMs: number; skipsRestore: boolean } | null = null;
    try {
      const m = await backupAPI().meta(file);
      fromOtherDevice = !!(m && m.fromOtherDevice);
      // D248（T13）：BDI 状态仅在确实可判定时提示
      if (m && m.behavior && m.behavior.included !== undefined) {
        behavior = {
          included: !!m.behavior.included,
          crossDbSkewMs: m.behavior.crossDbSkewMs || 0,
          skipsRestore: !!m.behavior.skipsRestore
        };
      }
    } catch { /* 读不到 meta 按同机处理，不阻塞恢复流程 */ }
    setConfirmFile({ path: file, name: file.split(/[\\/]/).pop() ?? file, fromOtherDevice, behavior });
  }

  return (
    <SettingsSection id="sec-backup" title={T("数据备份与恢复")}>
<SettingsGroup>
{info && (
        <p className="form-hint">
          {T("当前数据：")}{T("{n} 本书", { n: info.counts.items })} ·{" "}
          {T("{n} 张卡", { n: info.counts.cards })} ·{" "}
          {T("{n} 条摘录", { n: info.counts.extracts })}（{T("库")}{" "}
          <span className="mono">{fmtBytes(info.dbBytes)}</span>，{T("资产")}{" "}
          <span className="mono">{fmtBytes(info.assetBytes)}</span>）
        </p>
      )}
<div className="backup-toolbar settings-toolbar">
        <button className="btn btn-primary btn-sm" disabled={busy !== "" || restored} data-action="backup-now" onClick={doBackup}>
          {busy === "backup" ? T("备份中…") : T("立即备份")}
        </button>
        <label className="backup-checkline">
          <input type="checkbox" checked={includeKey} onChange={(e) => setIncludeKey(e.target.checked)} />
          {T("包含 AI Key（ai-config.json，默认不备）")}
        </label>
        <button className="btn btn-outline btn-sm" data-action="open-backup-dir" onClick={() => backupAPI().openDir()}>{T("打开备份文件夹")}</button>
        <button className="btn btn-outline btn-sm" onClick={changeDir}>{T("更改备份位置")}</button>
      </div>
{list && (
        <p className="form-hint settings-block">
          {T("备份位置：")}<span className="mono">{list.backupDir}</span>
        </p>
      )}
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">{T("每日首次启动自动备份")}</span></div>
        <div className="settings-cell-controls">
          <div className="seg-tabs seg-tabs-sm" role="group" aria-label={T("自动备份开关")}>
            <button className={autoOn ? "active" : ""} onClick={() => toggleAuto(true)}>{T("开")}</button>
            <button className={!autoOn ? "active" : ""} onClick={() => toggleAuto(false)}>{T("关")}</button>
          </div>
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">{T("保留")}<SettingsInfo label={T("保留")}>{T("超出份数时自动删除最旧的备份。")}</SettingsInfo></span></div>
        <div className="settings-cell-controls">
          <input
            className="mono input-num input-num-md"
            type="number"
            min={1}
            max={90}
            value={keep}
            onChange={(e) => changeKeep(Number(e.target.value))}
          />
          <span className="settings-unit">{T("份")}</span>
        </div>
      </div>
</SettingsGroup>

<SettingsGroup>
{confirmFile && (
        <div className="restore-confirm">
          <p className="restore-confirm-title">{T("确认恢复")}</p>
          <p className="form-hint">
            {T("将用「{name}」覆盖当前全部数据（书架、卡片、复习记录、摘录、设置）。恢复前会自动安全备份当前数据；完成后需重启应用生效，重启前请勿继续使用软件。", { name: confirmFile.name })}
            {confirmFile.fromOtherDevice && <>{" "}{T("此备份来自另一台设备。")}</>}
            {confirmFile.behavior && !confirmFile.behavior.included && (
              <>{" "}{T("此备份不含学习行为数据；恢复后现有学习行为数据将被隔离，不会与恢复后的书架混用。")}</>
            )}
            {confirmFile.behavior && confirmFile.behavior.included && confirmFile.behavior.skipsRestore && (
              <>{" "}{T("此备份早于你清除学习行为数据的时间，学习行为数据不会被还原。")}</>
            )}
            {confirmFile.behavior && confirmFile.behavior.included && !confirmFile.behavior.skipsRestore && confirmFile.behavior.crossDbSkewMs > 5000 && (
              <>{" "}{T("备份内书架数据与学习行为数据的快照存在 {s} 秒偏差，边界日的指标可能错位。", { s: Math.round(confirmFile.behavior.crossDbSkewMs / 1000) })}</>
            )}
          </p>
          <div className="settings-row">
            <div className="settings-cell-controls"><button className="btn btn-danger btn-sm" disabled={busy !== ""} onClick={doRestore}>
              {busy === "restore" ? T("恢复中…") : T("确认恢复")}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => setConfirmFile(null)} autoFocus>{T("取消")}</button></div>
          </div>
        </div>
      )}
{notice && <p className={notice.ok ? "ai-test-ok" : "ai-test-fail"}>{notice.text}</p>}
{restored && (
        <div className="settings-row settings-block">
          <div className="settings-cell-controls"><button className="btn btn-primary btn-sm" onClick={() => backupAPI().relaunch()}>{T("重启应用")}</button></div>
        </div>
      )}
{list && list.backups.length > 0 && (
        <div className="backup-list">
          {list.backups.map((b) => (
            <div className="backup-row" key={b.path}>
              <div className="backup-row-main">
                <span className="backup-row-title">
                  <span className="backup-tag">{T(BACKUP_LABEL[b.label] || b.label)}</span>
                  {fmtTime(b.createdAt)}
                  {b.includesAIConfig && T(" · 含 Key")}
                  {!b.valid && T(" · 清单损坏")}
                </span>
                <span className="backup-row-sub">
                  {fmtBytes(b.sizeBytes)}
                  {b.counts ? T(" · {items} 书 · {cards} 卡", { items: b.counts.items, cards: b.counts.cards }) : ""}
                  {typeof b.assetFiles === "number" ? T(" · {n} 资产", { n: b.assetFiles }) : ""}
                </span>
              </div>
              <button
                className="btn btn-danger-outline btn-sm"
                disabled={busy !== "" || restored}
                onClick={() => setConfirmFile({ path: b.path, name: b.file })}
              >
                {T("恢复")}
              </button>
            </div>
          ))}
        </div>
      )}
<div className="settings-row settings-block">
        <div className="settings-cell-controls"><button className="btn btn-danger-outline btn-sm" disabled={restored} onClick={pickRestoreFile}>
          {T("从备份文件恢复…")}
        </button></div>
      </div>
</SettingsGroup>

<SettingsGroup title={T("导出到 Anki")} info={<SettingsInfo label={T("导出到 Anki")}>
            {T("生成可在 Anki 中导入的文件（问答卡、填空卡与图片；图片遮挡卡暂不支持）。")}
          </SettingsInfo>}>
  <div className="settings-toolbar settings-toolbar-end">
    <button className="btn btn-outline btn-sm" disabled={busy !== ""} onClick={doExportAnki}>
          {busy === "anki" ? T("导出中…") : T("导出到 Anki…")}
        </button>
        {ankiResult && (
          <button className="btn btn-outline btn-sm" onClick={() => backupAPI().openAnkiDir()}>{T("打开文件夹")}</button>
        )}
  </div>
  {ankiResult && (
        <p className="form-hint">
          {T("已导出：问答 {basic} 张、填空 {cloze} 张、跳过 {skipped} 张。", { basic: ankiResult.basic, cloze: ankiResult.cloze, skipped: ankiResult.skipped })}
        </p>
      )}
</SettingsGroup>
</SettingsSection>
  );
}

// 云端 / 自定义接口发音配置：密钥仅经主进程加密保存，界面从不读取已保存的明文。
function TtsProviderOptions() {
  const T = useT();
  return <>
      <option value="system">{T("系统语音")}</option>
      <optgroup label={T("自定义接口")}><option value="local">{T("OpenAI 兼容 TTS（同步）")}</option><option value="httptask">{T("HTTP 异步任务 TTS（提交 / 轮询）")}</option></optgroup>
      <optgroup label={T("国际服务")}><option value="gemini">Gemini</option><option value="azure">Azure</option><option value="openai">OpenAI / {T("兼容服务")}</option><option value="google">Google Cloud</option><option value="elevenlabs">ElevenLabs</option></optgroup>
      <optgroup label={T("国内服务")}><option value="volc">{T("豆包 Seed TTS 3.0")}</option><option value="qwen">{T("阿里云百炼 Qwen TTS")}</option><option value="stepfun">{T("阶跃星辰 StepAudio 3")}</option></optgroup>
  </>;
}

/** 按语言指定服务 / 模型 / 音色：阅读时识别或选中该语言即自动套用（主进程 synthesize 解析） */
function TtsLangRules({ config, update }: { config: any; update: (patch: Record<string, unknown>) => Promise<boolean> }) {
  const T = useT();
  const rules = (config.byLang ?? {}) as Record<string, TtsLangRule>;
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>(() => window.speechSynthesis?.getVoices() ?? []);
  const [taskModels, setTaskModels] = useState<TtsModel[]>([]);
  const [taskVoices, setTaskVoices] = useState<TtsVoice[]>([]);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState<{ lang: string; text: string } | null>(null);
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth?.addEventListener) return;
    const sync = () => setSystemVoices(synth.getVoices());
    sync();
    synth.addEventListener("voiceschanged", sync);
    return () => synth.removeEventListener("voiceschanged", sync);
  }, []);
  const save = (lang: string, rule: TtsLangRule | null) => { setStatus(null); return update({ byLang: { [lang]: rule } }); };
  const loadTask = async (lang: string, provider: string) => {
    setBusy(`load-${lang}`);
    setStatus(null);
    try {
      const [m, v] = await Promise.all([window.ttsAPI!.listModels(provider), window.ttsAPI!.listVoices(provider)]);
      if (m.ok) setTaskModels(m.models);
      if (v.ok) setTaskVoices(v.voices);
      else setStatus({ lang, text: v.message || v.code });
    } catch (e) {
      setStatus({ lang, text: e instanceof Error ? e.message : T("加载失败") });
    } finally { setBusy(""); }
  };
  const test = async (l: LangSpeech) => {
    setBusy(`test-${l.lang}`);
    setStatus(null);
    try {
      // 用该语言对自身的称呼作试听文本（日本語 / français…）
      const text = new Intl.DisplayNames([l.lang], { type: "language" }).of(l.lang) || l.lang;
      const r = await ensureClip(text, { lang: l.lang, kind: "sentence" });
      if (r.ok) {
        if (!await playSrc(r.src, undefined, r.src, r.provider === "local" ? "local" : "cloud")) throw new Error(T("无法播放测试音频"));
      } else if (r.code === "system") void speak(text, { lang: l.lang, kind: "sentence" });
      else throw new Error(r.message || r.code);
    } catch (e) {
      setStatus({ lang: l.lang, text: e instanceof Error ? e.message : T("测试失败") });
    } finally { setBusy(""); }
  };
  return <SettingsGroup title={T("各语言的模型与音色")}>
  <div className="tts-lang-head" aria-hidden="true">
    <span>{T("语音服务")}</span>
    <span>{T("模型")}</span>
    <span>{T("音色")}</span>
  </div>
  {LANGS.filter((l) => rules[l.lang]).map((l) => {
      const rule = rules[l.lang];
      const id = `tts-lang-${l.lang}`;
      const models: TtsModel[] = rule.provider === "httptask" ? taskModels : (config.models?.[rule.provider] ?? []).map((m: string) => ({ id: m, name: m }));
      const voices: TtsVoice[] = rule.provider === "httptask" ? taskVoices
        : rule.provider === "system" ? systemVoices.filter((v) => baseLangOf(v.lang) === l.lang).map((v) => ({ id: v.name, name: v.name, locale: v.lang, gender: "" }))
        : [];
      const hasModel = !["system", "azure", "google"].includes(rule.provider);
      return <div className="tts-lang-rule" role="group" aria-label={T(l.name)} key={l.lang}>
          <span className="tts-lang-rule-name">{T(l.name)}</span>
          <select aria-label={T("语音服务")} value={rule.provider} onChange={(e) => void save(l.lang, { provider: e.target.value, model: "", voice: "" })}><TtsProviderOptions /></select>
          {hasModel ? <TtsVoicePicker id={`${id}-model`} key={`${rule.provider}-model-${rule.model}`} defaultValue={rule.model} placeholder={T("模型（留空沿用服务设置）")} voices={models.map((m) => ({ ...m, locale: "", gender: "" }))} showDetails={false} toggleLabel={T("模型")} onCommit={(model) => void save(l.lang, { ...rule, model })} /> : <span />}
          <TtsVoicePicker id={`${id}-voice`} key={`${rule.provider}-voice-${rule.voice}`} defaultValue={rule.voice} placeholder={T("音色（留空沿用服务设置）")} voices={voices} toggleLabel={T("音色")} onCommit={(voice) => void save(l.lang, { ...rule, voice })} />
          <div className="tts-lang-actions">
            {rule.provider === "httptask" && <button className="settings-icon-btn" type="button" title={T("加载音色")} aria-label={T("加载音色")} aria-busy={busy === `load-${l.lang}`} disabled={!!busy} onClick={() => void loadTask(l.lang, rule.provider)}><IconRegenerate size={16} /></button>}
            <button className="settings-icon-btn" type="button" title={T("测试")} aria-label={T("测试")} aria-busy={busy === `test-${l.lang}`} disabled={!!busy} onClick={() => void test(l)}><IconVolume size={16} /></button>
            <button className="settings-icon-btn" type="button" title={T("移除")} aria-label={T("移除")} onClick={() => void save(l.lang, null)}><IconClose size={16} /></button>
          </div>
          {rule.provider !== "system" && !ttsProviderReady(config, rule.provider) && <p role="status">{T("该服务尚未配置：请先在上方「语音服务」选中它并填写连接信息，再切回默认服务。")}</p>}
          {status?.lang === l.lang && <p role="status">{status.text}</p>}
        </div>;
    })}
  <label className="settings-row">
    <div className="settings-cell-label"><span className="settings-row-label">
      {T("添加语言")}
      <SettingsInfo label={T("添加语言")}>{T("为某种语言单独指定语音服务、模型与音色，朗读该语言时自动使用；未添加的语言沿用上方的默认服务。")}</SettingsInfo>
    </span></div>
<div className="settings-cell-controls">
    <select value="" onChange={(e) => { if (e.target.value) void save(e.target.value, { provider: config.provider, model: "", voice: "" }); }}>
      <option value="">{T("选择语言")}</option>
      {LANGS.filter((l) => !rules[l.lang]).map((l) => <option key={l.lang} value={l.lang}>{T(l.name)}</option>)}
    </select></div>
  </label>
</SettingsGroup>;
}

function TtsSection() {
  const T = useT();
  const prefs = useTtsPrefs();
  const [config, setConfig] = useState<any>(null);
  const [stats, setStats] = useState<{bytes: number; files: number; limitMB: number} | null>(null);
  const [key, setKey] = useState("");
  const [voices, setVoices] = useState<TtsVoice[]>([]);
  const [voicesBusy, setVoicesBusy] = useState(false);
  const [voicesNotice, setVoicesNotice] = useState("");
  const [models, setModels] = useState<Array<{ id: string; name: string }>>([]);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsNotice, setModelsNotice] = useState("");
  const [connection, setConnection] = useState({ baseUrl: "", model: "", voice: "", protocolId: "", protocolVersion: 0 });
  const [discoverPhase, setDiscoverPhase] = useState<"idle" | "checking" | "identified" | "choose" | "none" | "failed" | "ready" | "stale">("idle");
  const [discoverNotice, setDiscoverNotice] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const connectionRevision = useRef(0);
  const hydrated = useRef(false);
  const hydrateConnection = (value: any) => {
    const source = value?.httptask?.pending || value?.httptask || {};
    setConnection({
      baseUrl: source.baseUrl || "",
      model: source.model || "",
      voice: source.voice || "",
      protocolId: source.protocolId || "",
      protocolVersion: Number(source.protocolVersion) || 0
    });
  };
  const refresh = async () => {
    if (!window.ttsAPI) return;
    const [c, st] = await Promise.all([window.ttsAPI.getConfig(), window.ttsAPI.stats()]);
    setConfig(c);
    setStats(st);
    if (!hydrated.current) {
      hydrateConnection(c);
      const active = c.httptask?.pending ? null : c.httptask?.discovery;
      if (active?.protocolId) setDiscoverPhase(active.fresh ? "ready" : "stale");
      hydrated.current = true;
    }
  };
  useEffect(() => { void refresh().catch(() => setNotice(T("无法读取发音设置"))); }, []);
  const update = (patch: Record<string, unknown>, onError?: (message: string) => void): Promise<boolean> => {
    const job = saveQueue.current.catch(() => undefined).then(async () => {
      try {
        if (window.ttsAPI) setConfig(await window.ttsAPI.setConfig(patch));
        return true;
      } catch (e) {
        const message = (e instanceof Error ? e.message : "")
          .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "")
          || T("发音设置保存失败");
        setNotice(message);
        onError?.(message);
        return false;
      }
    });
    saveQueue.current = job.then(() => undefined, () => undefined);
    return job;
  };
  const persistConnection = async (
    next = connection,
    includeKey = false,
    tokenValue = key,
    onError?: (message: string) => void
  ): Promise<boolean> => {
    const revision = connectionRevision.current;
    const pending: Record<string, unknown> = {
      baseUrl: next.baseUrl,
      model: next.model,
      voice: next.voice,
      protocolId: next.protocolId
    };
    if (next.protocolId) pending.protocolVersion = next.protocolVersion;
    if (includeKey) pending.key = tokenValue;
    const saved = await update({ httptask: { pending } }, onError);
    if (saved && revision === connectionRevision.current) {
      setConnection(next);
      if (includeKey) setKey("");
    }
    return saved;
  };
  const invalidateListState = () => {
    connectionRevision.current += 1;
    setModels([]);
    setVoices([]);
    setModelsNotice("");
    setVoicesNotice("");
    setDiscoverPhase("idle");
    setDiscoverNotice("");
  };
  const editConnection = (patch: Partial<typeof connection>) => {
    const next = { ...connection, ...patch };
    if (next.baseUrl !== connection.baseUrl || next.protocolId !== connection.protocolId) invalidateListState();
    setConnection(next);
  };
  const editKey = (value: string) => {
    if (value !== key) invalidateListState();
    setKey(value);
  };
  const detectConnection = async () => {
    const revision = connectionRevision.current;
    setDiscoverPhase("checking");
    setDiscoverNotice("");
    if (!await persistConnection(connection, Boolean(key.trim()), key, setDiscoverNotice)) {
      setDiscoverPhase("failed");
      return;
    }
    if (revision !== connectionRevision.current) return;
    let result;
    try {
      result = await withTimeout(window.ttsAPI!.discover("httptask"), 35000, T("检测接口"));
    } catch (error) {
      setDiscoverPhase("failed");
      setDiscoverNotice(error instanceof Error ? error.message : T("检测失败"));
      return;
    }
    if (revision !== connectionRevision.current) return;
    if (!result.ok) {
      setDiscoverPhase("failed");
      setDiscoverNotice(result.message || result.code);
      return;
    }
    if (result.status === "matched" && result.matches.length === 1) {
      const match = result.matches[0];
      const next = { ...connection, protocolId: match.id, protocolVersion: match.version };
      setConnection(next);
      if (!await persistConnection(next)) {
        setDiscoverPhase("failed");
        return;
      }
      setDiscoverPhase("identified");
      setDiscoverNotice(T("已识别接口：{name}", { name: match.displayName }));
      return;
    }
    if (result.status === "multiple") {
      setDiscoverPhase("choose");
      setDiscoverNotice(T("发现多个匹配接口，请选择一种内置接口类型。"));
      return;
    }
    setDiscoverPhase("none");
    setDiscoverNotice(result.message || T("未发现受支持的异步任务协议。"));
  };
  const loadModels = async () => {
    const revision = connectionRevision.current;
    setModelsBusy(true);
    setModelsNotice("");
    try {
      if (!connection.protocolId) throw new Error(T("请先检测接口，或选择一种内置接口类型。"));
      if (!await persistConnection(connection, Boolean(key.trim()), key, setModelsNotice)) return;
      if (revision !== connectionRevision.current) return;
      const result = await withTimeout(window.ttsAPI!.listModels("httptask"), 35000, T("加载模型"));
      if (revision !== connectionRevision.current) return;
      if (!result.ok) throw new Error(result.message || result.code);
      setModels(result.models);
      setModelsNotice(result.models.length
        ? T("已加载 {count} 个模型。", { count: result.models.length })
        : T("服务未返回可选模型，请手工输入。"));
    } catch (error) {
      setModelsNotice(T("加载模型失败：{message}", { message: error instanceof Error ? error.message : T("加载失败") }));
    } finally {
      setModelsBusy(false);
    }
  };
  const loadVoices = async () => {
    const revision = connectionRevision.current;
    setVoicesBusy(true);
    setVoicesNotice("");
    try {
      if (!connection.protocolId) throw new Error(T("请先检测接口，或选择一种内置接口类型。"));
      if (!await persistConnection(connection, Boolean(key.trim()), key, setVoicesNotice)) return;
      if (revision !== connectionRevision.current) return;
      const result = await withTimeout(window.ttsAPI!.listVoices("httptask"), 35000, T("加载音色"));
      if (revision !== connectionRevision.current) return;
      if (!result.ok) throw new Error(result.message || result.code);
      setVoices(result.voices);
      setVoicesNotice(result.voices.length
        ? T("已加载 {count} 个音色。", { count: result.voices.length })
        : T("服务未返回可选音色，请手工输入。"));
    } catch (error) {
      setVoicesNotice(T("加载音色失败：{message}", { message: error instanceof Error ? error.message : T("加载失败") }));
    } finally {
      setVoicesBusy(false);
    }
  };
  const activateConnection = async (): Promise<boolean> => {
    if (!await persistConnection(connection, Boolean(key.trim()), key, setDiscoverNotice)) return false;
    const activated = await update({ httptask: { activate: true } }, (message) => setDiscoverNotice(message));
    if (!activated) {
      setDiscoverPhase("failed");
      return false;
    }
    setKey("");
    setDiscoverPhase("identified");
    setDiscoverNotice(T("连接已保存并使用，可测试发音。"));
    return true;
  };
  const cancelDraft = async () => {
    if (!await update({ httptask: { pending: null } })) return;
    invalidateListState();
    const active = config.httptask;
    setConnection({
      baseUrl: active?.baseUrl || "",
      model: active?.model || "",
      voice: active?.voice || "",
      protocolId: active?.protocolId || "",
      protocolVersion: Number(active?.protocolVersion) || 0
    });
    setModels([]);
    setVoices([]);
    setModelsNotice("");
    setVoicesNotice("");
    setDiscoverPhase("idle");
    setDiscoverNotice(T("已放弃新配置，原连接保持不变。"));
  };
  if (!config) return <SettingsSection id="sec-tts" title={T("发音与朗读")}>
<SettingsGroup>
<p>{notice || T("加载中…")}</p>
</SettingsGroup>
</SettingsSection>;
  const provider = config.provider as "system" | "local" | "httptask" | "gemini" | "azure" | "openai" | "google" | "elevenlabs" | "volc" | "qwen" | "stepfun";
  const localLike = provider === "local" || provider === "httptask";
  const cloudProvider = provider !== "system" && !localLike;
  const asyncProtocols: Array<{ id: string; displayName: string; version: number; supportsModels?: boolean; supportsVoices?: boolean }> = config.asyncProtocols || [];
  const selectedProtocol = asyncProtocols.find((item) => item.id === connection.protocolId);
  const protocolSupportsModels = selectedProtocol?.supportsModels !== false;
  const protocolSupportsVoices = selectedProtocol?.supportsVoices !== false;
  const hasLegacyTask = Boolean(config.httptask?.profile);
  const hasDraft = Boolean(config.httptask?.pending);
  const keyUrl = ttsKeyUrl(provider, config.openai?.baseUrl || "");
  const accentNotice = ttsAccentNotice(provider, config);
  const field = (name: string, label: string, placeholder?: string) => <label className="settings-row" key={`${provider}-${name}`}><div className="settings-cell-label"><span className="settings-row-label">{T(label)}</span></div>
<div className="settings-cell-controls"><input id={`tts-${provider}-${name}`} key={`${provider}-${name}-${config[provider]?.[name]}`} defaultValue={config[provider]?.[name] || ""} placeholder={placeholder ? T(placeholder) : undefined} onBlur={e => { if (e.target.value !== config[provider]?.[name]) void update({ [provider]: { [name]: e.target.value } }); }} /></div></label>;
  // v49.253 / D426：原逐条 <p> 说明原文收进「语音服务」行 ⓘ 浮层（同一批 T() 键，文案零改动）
  const voiceNotes: string[] = ["语言自动识别可能有误，可手动切换。口音效果取决于语音服务。"];
  if (provider === "local") {
    voiceNotes.push("同步单请求接口：每次合成直接向兼容 OpenAI 的音频接口返回音频；软件不会下载模型或启动外部程序。");
    voiceNotes.push("服务地址只允许 localhost、127.0.0.1 或 ::1；请先在外部程序中加载所需模型。");
  }
  if (provider === "httptask") {
    voiceNotes.push("填写服务地址和必要令牌，再点击“检测接口”。打开设置页不会自动联网。");
    voiceNotes.push("检测只读取接口能力，不发送朗读文字。协议识别成功后可分别加载模型与音色，也可手工输入。");
    voiceNotes.push("文字会发送到所配置的服务及其上游；是否离线或在本机运行取决于该服务。");
  }
  if (provider === "elevenlabs") voiceNotes.push("音色留空时按语言、口音与性别自动选择；也可填写 ElevenLabs 音色 ID。");
  if (provider === "volc") voiceNotes.push("火山引擎控制台创建 API Key；音色需属于 Seed TTS 3.0。");
  if (provider === "qwen") voiceNotes.push("阿里云百炼控制台获取 API Key 与工作空间 ID；模型使用 Qwen-Audio-TTS。");
  if (provider === "stepfun") voiceNotes.push("阶跃星辰控制台创建 API Key；单次最多 1000 字符。");
  voiceNotes.push(config.encryptionStrength === "secure" ? "密钥由系统密钥库加密保存。" : "系统密钥库不可用，密钥仅在本次运行中保留。");
  // 测试发音与「保存并使用」同在末组的动作行；httptask 的主动作由调用处传入
  const testRow = (primary?: ReactNode) => <div className="settings-toolbar settings-toolbar-end"><button className="btn btn-outline btn-sm" type="button" disabled={busy} onClick={async () => {
      setBusy(true); setNotice("");
      try {
        if (provider === "system") { void speak("Hello, this is a pronunciation test.", { lang: "en" }); setNotice(T("正在播放测试语音")); }
        else {
          if (provider === "httptask") {
            if (!await activateConnection()) return;
          } else {
            const typedKey = key.trim();
            if (typedKey) {
              if (!await update({ [provider]: { key: typedKey } })) throw new Error(T("发音设置保存失败"));
              setKey("");
            }
          }
          if (provider === "local") {
            const valueOf = (name: string) => (document.getElementById(`tts-local-${name}`) as HTMLInputElement | null)?.value ?? config.local?.[name] ?? "";
            if (!await update({ local: { baseUrl: valueOf("baseUrl"), model: valueOf("model"), voice: valueOf("voice") } })) {
              throw new Error(T("发音设置保存失败"));
            }
          }
          const result = await withTimeout(window.ttsAPI!.test(provider), provider === "httptask" ? 130000 : 45000, T("测试"));
          if (!result.ok) throw new Error(result.message || result.code);
          setNotice(T("正在播放测试语音"));
          if (!await playSrc(result.src, undefined, result.src, result.provider === "local" ? "local" : "cloud")) throw new Error(T("无法播放测试音频"));
        }
      } catch (e) { setNotice(e instanceof Error ? e.message : T("测试失败")); } finally { setBusy(false); void refresh(); }
    }}>{busy ? T("测试中…") : T("测试发音")}</button>{notice && <span role="status">{notice}</span>}{primary}</div>;
  const keyRow = <div className="settings-row"><div className="settings-cell-label"><label className="settings-row-label" htmlFor="tts-key">{localLike ? T("访问令牌（可选）") : "API Key"}</label></div>
<div className="settings-cell-controls"><input id="tts-key" type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder={config[provider]?.hasKey ? T(localLike ? "已保存；输入新令牌可替换" : "已保存；输入新 Key 可替换") : T(localLike ? "服务要求鉴权时填写" : "输入 API Key")} />{key.trim() && <button className="btn btn-outline btn-sm" type="button" onClick={() => { void update({ [provider]: { key: key.trim() } }).then(saved => { if (saved) setKey(""); }); }}>{T("保存")}</button>}{config[provider]?.hasKey && <button className="btn btn-outline btn-sm" type="button" onClick={() => void update({ [provider]: { key: "" } })}>{T("删除")}</button>}</div></div>;
  return <SettingsSection id="sec-tts" title={T("发音与朗读")}>
<SettingsGroup>
<label className="settings-row">
      <div className="settings-cell-label"><span className="settings-row-label">
        {T("语音服务")}
        <SettingsInfo label={T("语音服务")}>
          {voiceNotes.map((n) => <p key={n}>{T(n)}</p>)}
        </SettingsInfo>
      </span>{accentNotice && <span className="form-hint settings-meta-warn">{accentNotice}</span>}</div>
<div className="settings-cell-controls">
      <select value={provider} onChange={e => { setKey(""); invalidateListState(); void update({ provider: e.target.value }); }} className="settings-select-wide">
        <TtsProviderOptions />
      </select></div>
    </label>
{provider === "system" && testRow()}
</SettingsGroup>
      {provider === "httptask" && <>
<SettingsGroup title={T("连接")}>
        {hasLegacyTask && <p role="status">{T("旧版自定义协议连接仍可使用；完成并启用新连接前不会覆盖它。")}</p>}
        <label className="settings-row"><div className="settings-cell-label"><span className="settings-row-label">{T("服务地址")}</span></div>
<div className="settings-cell-controls"><input id="tts-httptask-baseUrl" value={connection.baseUrl} placeholder="https://api.example.com" onChange={e => editConnection({ baseUrl: e.target.value })} onBlur={() => void persistConnection()} /></div></label>
        <div className="settings-row">
          <div className="settings-cell-label"><label className="settings-row-label" htmlFor="tts-key">{T("访问令牌")}</label></div>
<div className="settings-cell-controls">
          <input id="tts-key" type="password" autoComplete="off" value={key} onChange={e => editKey(e.target.value)} placeholder={(config.httptask?.pending?.hasKey || config.httptask?.hasKey) ? T("已保存；输入新令牌可替换") : T("输入服务提供的访问令牌")} />
          {key.trim() && <button className="btn btn-outline btn-sm" type="button" onClick={() => void persistConnection(connection, true, key, setDiscoverNotice).then(saved => { if (saved) invalidateListState(); })}>{T("保存")}</button>}
          {(config.httptask?.pending?.hasKey || config.httptask?.hasKey) && <button className="btn btn-outline btn-sm" type="button" onClick={() => void persistConnection(connection, true, "", setDiscoverNotice).then(saved => { if (saved) invalidateListState(); })}>{T("删除")}</button>}</div>
        </div>
        <div className="settings-row"><div className="settings-cell-label">
          <span className="settings-row-label"><label htmlFor="tts-httptask-protocol">{T("接口类型")}</label><SettingsInfo label={T("接口类型")}>{T("接口类型由应用内置并经过固定契约验证；未识别的服务会明确提示不支持。")}</SettingsInfo></span>
          {discoverNotice && <span className="form-hint" role="status">{discoverNotice}</span>}
          {discoverPhase === "choose" && <span className="form-hint" role="status">{T("请选择一种内置接口类型。")}</span>}
        </div>
<div className="settings-cell-controls"><select id="tts-httptask-protocol" value={connection.protocolId} onChange={e => {
          const selected = asyncProtocols.find((item) => item.id === e.target.value);
          const next = { ...connection, protocolId: selected?.id || "", protocolVersion: selected?.version || 0 };
          invalidateListState();
          setConnection(next);
          void persistConnection(next);
        }}>
          <option value="">{T("自动检测")}</option>
          {asyncProtocols.map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
        </select><button className="btn btn-outline btn-sm" type="button" disabled={discoverPhase === "checking"} onClick={() => void detectConnection()}>{discoverPhase === "checking" ? T("检测中…") : T("检测接口")}</button>{hasDraft && <button className="btn btn-outline btn-sm" type="button" onClick={() => void cancelDraft()}>{T("放弃新配置")}</button>}</div></div>
</SettingsGroup>
<SettingsGroup title={T("模型与音色")}>
        {protocolSupportsModels ? <div className="settings-row">
          <div className="settings-cell-label"><label className="settings-row-label" htmlFor="tts-httptask-model">{T("模型")}</label></div>
<div className="settings-cell-controls">
          <TtsVoicePicker
            id="tts-httptask-model"
            key={`httptask-model-${connection.model}-${models.length}`}
            defaultValue={connection.model}
            placeholder={T("选择加载结果，或手工输入模型标识")}
            voices={models.map((model) => ({ id: model.id, name: model.name, locale: "", gender: "" }))}
            showDetails={false}
            toggleLabel={T("模型")}
            onCommit={value => {
              const next = { ...connection, model: value };
              setConnection(next);
              void persistConnection(next);
            }}
          />
          <button className="btn btn-outline btn-sm" type="button" disabled={modelsBusy || !connection.protocolId} onClick={() => void loadModels()}>{modelsBusy ? T("加载中…") : T("加载模型")}</button></div>
        </div> : <p className="form-hint">{T("该接口不需要模型。")}</p>}
        {modelsNotice && <p role="status">{modelsNotice}</p>}
        <div className="settings-row">
          <div className="settings-cell-label"><label className="settings-row-label" htmlFor="tts-httptask-voice">{T("音色")}</label></div>
<div className="settings-cell-controls">
          <TtsVoicePicker
            id="tts-httptask-voice"
            key={`httptask-voice-${connection.voice}-${voices.length}`}
            defaultValue={connection.voice}
            placeholder={T("选择加载结果，或手工输入音色标识")}
            voices={voices}
            toggleLabel={T("音色")}
            onCommit={value => {
              const next = { ...connection, voice: value };
              setConnection(next);
              void persistConnection(next);
            }}
          />
          {protocolSupportsVoices && <button className="btn btn-outline btn-sm" type="button" disabled={voicesBusy || !connection.protocolId} onClick={() => void loadVoices()}>{voicesBusy ? T("加载中…") : T("加载音色")}</button>}</div>
        </div>
        {voicesNotice && <p role="status">{voicesNotice}</p>}
        {testRow(<button type="button" className="btn btn-primary btn-sm" onClick={() => void activateConnection()}>{T("保存并使用")}</button>)}
</SettingsGroup>
      </>}
      {provider === "local" && <>
<SettingsGroup title={T("连接")}>
        {field("baseUrl", "服务地址", "http://127.0.0.1:8080/v1")}
        {keyRow}
</SettingsGroup>
<SettingsGroup title={T("模型与音色")}>
        {field("model", "模型标识", "例如：voxcpm2")}
        {field("voice", "音色", "留空则不发送")}
        {testRow()}
</SettingsGroup>
      </>}
      {cloudProvider && <>
<SettingsGroup title={T("连接")} info={keyUrl ? <a className="settings-group-link" href={keyUrl} target="_blank" rel="noreferrer">{T("获取 API Key")}</a> : undefined}>
        {provider === "openai" && field("baseUrl", "服务地址")}
        {keyRow}
        {provider === "openai" && !keyUrl && <p className="form-hint">{T("请到所选兼容服务商的控制台获取 API Key。")}</p>}
        {(provider === "gemini" || provider === "openai") && <label className="check-inline"><input type="checkbox" checked={!!config[provider].reuseAi} onChange={e => void update({ [provider]: { reuseAi: e.target.checked } })} />{T("复用 AI 服务中的同厂商 Key（可用时）")}</label>}
        {provider === "qwen" && field("workspaceId", "工作空间 ID", "llm-…")}
        {provider === "qwen" && !config.qwen?.workspaceId && <p role="status">{T("使用阿里云百炼前必须填写工作空间 ID。")}</p>}
        {provider === "azure" && field("region", "区域")}
        {provider === "qwen" && field("region", "区域", "cn-beijing")}
</SettingsGroup>
<SettingsGroup title={provider === "azure" || provider === "google" ? T("音色") : T("模型与音色")}>
        {provider !== "azure" && provider !== "google" && field("model", "模型")}
        {provider === "openai" && field("voice", "音色")}
        {["elevenlabs", "volc", "qwen", "stepfun"].includes(provider) && field("voice", "音色", "留空自动选择")}
        <label className="settings-row"><div className="settings-cell-label"><span className="settings-row-label">{T("声音")}</span></div>
<div className="settings-cell-controls"><select value={config.gender} onChange={e => void update({ gender: e.target.value })}><option value="female">{T("女声")}</option><option value="male">{T("男声")}</option></select></div></label>
        {testRow()}
</SettingsGroup>
      </>}
<TtsLangRules config={config} update={update} />
<SettingsGroup title={T("默认口音")}>
<div className="settings-accent-grid">{LANGS.filter(l => l.variants.length > 1).map(l => <label className="settings-accent-cell" key={l.lang}><span className="settings-row-label">{T(l.name)}</span><select value={l.variants.some(v => v.id === prefs.accents[l.lang]) ? prefs.accents[l.lang] : l.defaultVariant} onChange={e => setAccentPref(l.lang, e.target.value)}>{l.variants.map(v => <option key={v.id} value={v.id}>{T(v.label)}</option>)}</select></label>)}</div>
</SettingsGroup>
<SettingsGroup title={T("音频缓存")}>
<label className="settings-row"><div className="settings-cell-label"><span className="settings-row-label">{T("缓存上限（MB）")}</span></div>
<div className="settings-cell-controls"><input className="mono input-num" type="number" min={50} max={4000} key={config.cacheLimitMB} defaultValue={config.cacheLimitMB} onBlur={e => { const n = Number(e.target.value); if (n >= 50 && n <= 4000) void update({ cacheLimitMB: n }); else { e.target.value = String(config.cacheLimitMB); setNotice(T("缓存上限须为 50–4000 MB")); } }} /></div></label>
<div className="settings-toolbar settings-toolbar-between"><span className="settings-meta mono">{stats ? `${stats.files} · ${(stats.bytes / 1048576).toFixed(1)} MB` : "—"}</span><button className="btn btn-outline btn-sm" type="button" onClick={() => void window.ttsAPI?.clearCache().then(refresh).catch(() => setNotice(T("清空缓存失败")))}>{T("清空音频缓存")}</button></div>
</SettingsGroup>
</SettingsSection>;
}

// ---------- 词典与查词（v32，D31；v48.70/D114 由「词典/下载」改名）----------
const DICT_LOCAL_IMPORT_ID = "__local_import__"; // 与主进程 dict:importFile 的进度通道 id 一致
function DictSection() {
  const T = useT();
  const [mode, setMode] = useState<"local" | "online" | "auto">("auto");
  const [audioSource, setAudioSource] = useState<"tts" | "online">("tts");
  const [autoSpeak, setAutoSpeak] = useState(false);
  // v49.254 / D427：需要练习拼写的语言（AI 制卡据此产出输入题）
  const [spellLangs, setSpellLangs] = useState<string[]>([]);
  const [sources, setSources] = useState<{ id: string; name: string; format: string; lang?: string; enabled: number; entry_count: number; path?: string; external?: boolean; partial?: boolean; saving?: boolean; state?: "ready" | "missing" | "stale" }[]>([]);
  const [progress, setProgress] = useState<Record<string, { progress: number; state: string; count?: number }>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [importName, setImportName] = useState<string | null>(null);

  useEffect(() => {
    settingsStore.get<string>("app", "dictMode", "auto").then((v) => {
      if (v === "local" || v === "online" || v === "auto") setMode(v);
    });
    settingsStore.get<"tts" | "online">("app", "dictAudioSource", "tts").then((v) => {
      if (v === "tts" || v === "online") setAudioSource(v);
    });
    // v48.58（D99）：自动发音默认开（v32 追记六「默认关」作废；显式存过 false 的库不受影响）
    settingsStore.get<boolean>("app", "dictAutoSpeak", true).then((v) => setAutoSpeak(!!v));
    settingsStore.get<string[]>("app", "spellingLangs", []).then((v) => setSpellLangs(Array.isArray(v) ? v.map(String) : []));
    refreshSources();
    const off = window.dictAPI?.onDownloadProgress((msg) => {
      setProgress((p) => ({ ...p, [msg.id]: { progress: msg.progress, state: msg.state, count: msg.count } }));
      if (msg.state === "done" || msg.state === "done-capped") {
        setBusy(null);
        setNotice(
          msg.state === "done-capped"
            ? T("词典已下载并建好索引（已索引 {n} 词条，达到安全上限有截断），选中单词即可查词", { n: msg.count ?? 0 })
            : T("词典已下载并建好索引（共 {n} 词条），选中单词即可查词（本地优先于在线超时）", { n: msg.count ?? 0 })
        );
        refreshSources();
      }
      if (msg.state === "saved") {
        setBusy(null);
        setNotice(T("文件已下载，但该格式暂不支持自动建索引（已存于 dicts 目录）"));
      }
      if (msg.state === "error") setBusy(null);
    });
    return off;
  }, []);

  async function refreshSources() {
    try {
      const list = (await window.dictAPI?.sources()) as typeof sources;
      setSources(Array.isArray(list) ? list : []);
    } catch { /* 忽略 */ }
  }

  async function changeMode(m: "local" | "online" | "auto") {
    setMode(m);
    await settingsStore.set("app", "dictMode", m);
  }

  async function changeAudioSource(v: "tts" | "online") {
    setAudioSource(v);
    await settingsStore.set("app", "dictAudioSource", v);
  }

  async function changeAutoSpeak(v: boolean) {
    setAutoSpeak(v);
    await settingsStore.set("app", "dictAutoSpeak", v);
  }

  async function download(item: DictCatalogItem) {
    if (!window.dictAPI || busy) return;
    setBusy(item.id);
    setNotice(null);
    setProgress((p) => ({ ...p, [item.id]: { progress: 0, state: "downloading" } }));
    try {
      await window.dictAPI.download({ id: item.id, url: item.url, mirrorUrl: item.mirrorUrl, format: item.format, name: item.name, estBytes: item.estBytes });
    } catch (err) {
      setBusy(null);
      setProgress((p) => ({ ...p, [item.id]: { progress: 0, state: "error" } }));
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function importLocal(kind: "file" | "folder" = "file") {
    if (!window.dictAPI || busy) return;
    const picked = kind === "folder" ? await window.dictAPI.pickFolder() : await window.dictAPI.pickFile();
    if (picked) await runImport(picked);
  }

  async function runImport(picked: { name: string; path: string }) {
    if (!window.dictAPI || busy) return;
    setNotice(null);
    setBusy(DICT_LOCAL_IMPORT_ID);
    setImportName(picked.name);
    setProgress((p) => ({ ...p, [DICT_LOCAL_IMPORT_ID]: { progress: 0, state: "parsing", count: 0 } }));
    try {
      const r = await window.dictAPI.importFile(picked.path);
      setNotice(r ? T("已导入「{name}」（{n} 词条），可在阅读器选中查词", { name: r.name, n: r.count }) + (r.failed?.length ? T("；未能导入：{list}", { list: r.failed.join("；") }) : "") : T("导入取消"));
      refreshSources();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      setImportName(null);
      setProgress((p) => {
        const next = { ...p };
        delete next[DICT_LOCAL_IMPORT_ID];
        return next;
      });
    }
  }

  const imp = progress[DICT_LOCAL_IMPORT_ID];

  return (
    <SettingsSection id="sec-dict" title={T("词典与查词")}>
<SettingsGroup>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("词典来源")}
          <SettingsInfo label={T("词典来源")}>{T("本地＝不联网；在线＝Free Dictionary / Jisho；自动＝在线优先，失败/超时回落本地。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs" role="radiogroup" aria-label={T("词典来源")}>
          {(["local", "online", "auto"] as const).map((m) => (
            <button key={m} className={mode === m ? "active" : ""} onClick={() => changeMode(m)}>
              {m === "local" ? T("本地词典") : m === "online" ? T("在线词典") : T("自动")}
            </button>
          ))}
        </div></div>
      </div>
</SettingsGroup>
<SettingsGroup title={T("查词面板")} info={<SettingsInfo label={T("查词面板")}>{T("选择查词时显示的内容和候选卡片，右侧即时预览。词典没有对应内容时，相应卡片不会出现。")}</SettingsInfo>}>
<DictComposer />
</SettingsGroup>
<SettingsGroup title={T("单词卡发音")}>
<div className="settings-row">
        <div className="settings-cell-label"><span className="settings-row-label">
          {T("发音来源")}
          <SettingsInfo label={T("发音来源")}>{T("TTS＝优先使用「发音与朗读」的云端服务，失败或未配置时回退系统语音（Windows 需语言语音包）；在线＝真人音频，缺失时回落 TTS。")}</SettingsInfo>
        </span></div>
<div className="settings-cell-controls">
        <div className="seg-tabs" role="radiogroup" aria-label={T("发音来源")}>
          <button className={audioSource === "tts" ? "active" : ""} onClick={() => changeAudioSource("tts")}>{T("TTS（云端优先）")}</button>
          <button className={audioSource === "online" ? "active" : ""} onClick={() => changeAudioSource("online")}>{T("在线音频")}</button>
        </div></div>
      </div>
<div className="settings-row">
        <div className="settings-cell-controls"><label className="check-inline">
          <input type="checkbox" checked={autoSpeak} onChange={(e) => changeAutoSpeak(e.target.checked)} />
          {T("自动发音（出到单词卡即朗读，无需手动点击）")}
        </label></div>
      </div>
</SettingsGroup>
<SettingsGroup title={T("需要练习拼写的语言")} info={<SettingsInfo label={T("需要练习拼写的语言")}>{T("勾选后，AI 制作这些语言的单词卡时会加入要求输入拼写的卡片。")}</SettingsInfo>}>
<div className="settings-row check-row">
        {["en", "ja", "ko", "fr", "de", "es", "ru"].map((l) => (
          <label key={l} className="check-inline">
            <input
              type="checkbox"
              checked={spellLangs.includes(l)}
              onChange={() => {
                const next = spellLangs.includes(l) ? spellLangs.filter((x) => x !== l) : [...spellLangs, l];
                setSpellLangs(next);
                void settingsStore.set("app", "spellingLangs", next);
              }}
            />
            {T(languageLabel(l))}
          </label>
        ))}
      </div>
</SettingsGroup>
<SettingsGroup title={T("一键下载")} info={<><SettingsInfo label={T("一键下载")}>{T("版权不明的第三方包（StarDict 朗道/牛津等）仅本地导入；Wiktionary 全量仅在线 API。")}</SettingsInfo></>}>
{DICT_CATALOG.filter((c) => c.suitable === "download").map((c) => {
        const pg = progress[c.id];
        return (
          <div key={c.id} className="dict-catalog-row">
            <div>
              <div><strong>{c.name}</strong> <span className="mono">{T(c.estSizeLabel)}</span> <span className="dict-tag">{T(c.recommendLevel)}</span></div>
              <div className="form-hint">{T(c.desc)}{T(c.recommend)}（{c.license}，{T(c.updateFreq)}）</div>
              {pg && (pg.state === "downloading" || pg.state === "indexing") && (
                <div className="mono">
                  {pg.state === "downloading" ? T("下载中… {pct}%", { pct: pg.progress }) : T("建索引中… 已 {n} 词条（期间界面保持响应）", { n: pg.count ?? 0 })}
                </div>
              )}
            </div>
            <button className="btn btn-outline btn-sm" disabled={busy === c.id} onClick={() => download(c)}>
              {busy === c.id ? T("下载中…") : sources.some((s) => s.name === c.name) ? T("更新") : T("下载")}
            </button>
          </div>
        );
      })}
<div className="settings-row">
        <div className="settings-cell-controls"><button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => void importLocal()}>{T("本地导入词典文件…")}</button>
          <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => void importLocal("folder")}>{T("导入词典文件夹…")}</button>
          <SettingsInfo label={T("导入词典文件夹…")}>{T("自动找出文件夹里的全部 MDict 词典（.mdx），取用其中的文字、音标、发音和图片。词典会完整存进软件，导入后原文件可以移动或删除。备份不包含这些词典，换电脑后需重新导入。")}</SettingsInfo></div>
      </div>
{importName && (
        <p className="form-hint" data-testid="dict-import-progress">
          {imp?.state === "indexing"
            ? T("正在导入「{name}」并建索引… 已 {n} 词条（期间界面可能变慢）", { name: importName, n: imp?.count ?? 0 })
            : (imp?.count ?? 0) > 0
              ? T("正在导入「{name}」… 已扫描 {n} 行", { name: importName, n: imp?.count ?? 0 })
              : T("正在导入「{name}」…（大词典约需 1–3 分钟）", { name: importName })}
        </p>
      )}
{notice && <p className="form-hint">{notice}</p>}
</SettingsGroup>
{sources.length > 0 && (
  <SettingsGroup title={T("已安装词典")}>
{sources.map((s) => (
            <div key={s.id} className="dict-catalog-row">
              <div>
                <strong>{s.name}</strong> <span className="mono">{s.format}{s.lang ? ` · ${s.lang}` : ""} · {T("{n} 词条", { n: s.entry_count })}</span>
                {s.state === "missing" && <div className="form-hint">{T("软件里没有这部词典的文件，请重新导入。")}</div>}
                {s.partial && !s.saving && <div className="form-hint">{T("这部词典没有存完整，部分图片和发音可能缺失。请从原词典文件重新导入。")}</div>}
                {s.external && !s.partial && s.state !== "missing" && <div className="form-hint">{s.saving ? T("正在存进软件，完成前请勿移动或删除原文件。") : T("还没有存进软件，移动或删除原文件后将无法使用。")}</div>}
                {s.state === "stale" && <div className="form-hint">{T("索引缺失或词典文件已更新，需要重建索引。")}</div>}
                {Number(s.entry_count) === 0 && <div className="form-hint">{T("未建索引——点右侧「更新」重新下载解析，或删除后本地导入。")}</div>}
              </div>
              <div className="row-actions">
                {s.external && !s.partial && s.state !== "missing" && !s.saving && s.path && (
                  <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => void runImport({ name: s.name, path: s.path! })}>{T("存进软件")}</button>
                )}
                {s.state === "stale" && (!s.external || s.partial) && s.path && (
                  <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => void runImport({ name: s.name, path: s.path! })}>{T("重建索引")}</button>
                )}
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => window.dictAPI?.toggleSource(s.id, !s.enabled).then(refreshSources)}
                >
                  {s.enabled ? T("停用") : T("启用")}
                </button>
                <button
                  className="btn btn-outline btn-sm"
                  onClick={() => window.dictAPI?.removeSource(s.id).then(refreshSources)}
                >
                  {T("删除")}
                </button>
              </div>
            </div>
          ))}
</SettingsGroup>
)}
</SettingsSection>
  );
}

// ---------- M4 快捷键自定义（§9.1 M4）：键位捕获 + 冲突检测 + 恢复默认，落 settings.app.keybindings ----------
function ShortcutsSection() {
  const T = useT();
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [capturing, setCapturing] = useState<string | null>(null); // 正在捕获新键位的命令 id
  const [conflict, setConflict] = useState<{ id: string; with: string } | null>(null);
  const capturingRef = useRef<string | null>(null);
  capturingRef.current = capturing;

  useEffect(() => {
    commandRegistry.init().then(() => setBindings(commandRegistry.getAllBindings()));
  }, []);

  // 捕获期间抑制全局快捷键分发（否则捕获 "1" 时会给弹窗下层的复习卡真实评分）
  useEffect(() => {
    if (!capturing) return;
    commandRegistry.pushSuppress("kb-capture");
    return () => commandRegistry.popSuppress("kb-capture");
  }, [capturing]);

  // 键位捕获：按下任意组合键（Esc 取消）；纯修饰键继续等待；冲突拒绝保存
  useEffect(() => {
    if (!capturing) return;
    function onKey(e: KeyboardEvent) {
      if (isImeComposing(e)) return; // 组字中的按键属于输入法，不捕获成键位（含 Esc 取消组字）
      e.preventDefault();
      e.stopPropagation();
      const target = capturingRef.current;
      if (!target) return;
      if (e.key === "Escape") {
        setCapturing(null);
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return;
      setCapturing(null);
      const hit = commandRegistry.conflictWith(combo, target);
      if (hit) {
        setConflict({ id: target, with: hit.title });
        return;
      }
      setConflict(null);
      void commandRegistry.setOverride(target, combo).then(() => setBindings(commandRegistry.getAllBindings()));
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [capturing]);

  async function resetOne(id: string) {
    setConflict(null);
    await commandRegistry.setOverride(id, null);
    setBindings(commandRegistry.getAllBindings());
  }

  async function resetAllBindings() {
    setConflict(null);
    setCapturing(null);
    await commandRegistry.resetAll();
    setBindings(commandRegistry.getAllBindings());
  }

  const groups: Array<["阅读" | "复习", CommandDef[]]> = [
    ["阅读", commandRegistry.COMMANDS.filter((c) => c.scene === "阅读")],
    ["复习", commandRegistry.COMMANDS.filter((c) => c.scene === "复习")]
  ];

  return (
    <SettingsSection
      id="sec-shortcuts"
      title={T("快捷键")}
      info={
        <SettingsInfo label={T("快捷键")}>
          {T("点键位框后按新组合键（Esc 取消）；与其他动作冲突的键位不会被保存；输入框内的编辑键不受影响。")}
        </SettingsInfo>
      }
    >
<SettingsGroup title={T("应用内快捷键")}>
<div className="settings-toolbar"><button className="btn btn-outline btn-sm" onClick={resetAllBindings}>{T("全部恢复默认")}</button></div>
{groups.map(([label, defs]) => (
        <div key={label} className="kb-group">
          <div className="kb-group-label mono">{T(label)}</div>
          {defs.map((def) => {
            const binding = bindings[def.id] ?? def.defaultKey;
            const customized = binding !== def.defaultKey;
            const conflictMsg = conflict?.id === def.id ? T("与「{title}」冲突", { title: conflict.with }) : null;
            return (
              <div className="kb-row" key={def.id}>
                <span className="kb-row-title">{T(def.title)}</span>
                {conflictMsg && <span className="kb-conflict">{conflictMsg}</span>}
                <button
                  className={`kb-key mono${capturing === def.id ? " capturing" : ""}`}
                  title={T("点击后按下新键位")}
                  onClick={() => { setConflict(null); setCapturing(def.id); }}
                >
                  {capturing === def.id ? T("按下新键…") : displayCombo(binding)}
                </button>
                <button
                  className="btn btn-secondary btn-sm kb-reset"
                  disabled={!customized}
                  title={T("恢复默认键位")}
                  onClick={() => resetOne(def.id)}
                >
                  {T("恢复")}
                </button>
              </div>
            );
          })}
        </div>
      ))}
</SettingsGroup>
<GlobalShortcutsBlock />
</SettingsSection>
  );
}

// ---------- v36（M8-A，§5.4 / D34）：全局快捷键组 + 随系统启动 ----------
// v48.114（D159）：快速记录行与「失焦自动隐藏」子行随功能暂时移除（配置形状 quickCapture 字段保留，
// 主进程 readShortcutConfig 闸下强制关闭）；「添加学习材料」「制卡台」两行不受影响。
// 三条纪律：① 注册失败必须可见（`globalShortcut.register` 被占用时返回 false，静默失效最伤用户）；
// ② 键位候选要与应用内键位（CommandRegistry）及另一全局键互不冲突——全局键会在**系统层**吞掉按键，
//    否则「设置里看着没问题、应用内动作却静默失效」；
// ③ 无修饰键一律拒绝（单键全局快捷键会吞掉正常输入）。

interface GlobalShortcutsConfig {
  quickCapture: { enabled: boolean; accelerator: string; hideOnBlur: boolean };
  addMaterial: { enabled: boolean; accelerator: string };
  /** D123：独立制卡台窗口 */
  workbench: { enabled: boolean; accelerator: string };
  /** D456：查词小窗 */
  quickDict: { enabled: boolean; accelerator: string };
  autoLaunch: boolean;
}

const DEFAULT_GLOBAL_SHORTCUTS: GlobalShortcutsConfig = {
  // 审计 C-26 步骤 4（D-03=B）：与主进程 quickCapture.js 的平台分支默认值保持一致
  quickCapture: { enabled: true, accelerator: IS_MAC ? "Cmd+Shift+Space" : "Ctrl+Alt+Space", hideOnBlur: true },
  addMaterial: { enabled: true, accelerator: "Ctrl+Alt+N" },
  workbench: { enabled: true, accelerator: "Ctrl+Alt+K" },
  quickDict: { enabled: true, accelerator: "Ctrl+Alt+D" },
  autoLaunch: false
};

type GlobalTarget = "quickCapture" | "addMaterial" | "workbench" | "quickDict";

function shortcutStateLabel(s: { enabled: boolean; registered: boolean; error: string | null } | undefined, T: (k: string) => string): {
  text: string;
  cls: string;
} {
  if (!s) return { text: "—", cls: "" };
  if (!s.enabled) return { text: T("已关闭"), cls: "" };
  if (s.registered) return { text: T("已注册"), cls: " on" };
  return { text: s.error ? T("被占用") : T("未注册"), cls: " err" };
}

// D123：关闭主窗口＝收进系统托盘（默认开）；关闭则点关闭按钮直接退出应用
function TrayRow() {
  const T = useT();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    // C-28（D-09）：未设置时的默认显示按平台——与主进程 closeToTrayEnabled（electron/closeToTray.js）同规：
    // win/mac 开、linux 关（GNOME 默认无托盘区）。平台探测走 navigator（与 src/lib/commands.ts IS_MAC 同法，
    // 保证 system-node 环境可加载）。存储值恒为归一后的 boolean（主进程写侧 closeToTrayEnabled），v !== false 足够。
    // D224：开发模式（Vite dev）默认关——与主进程 --dev-server 默认一致，避免设置页显示「收托盘」但关窗直接退出。
    const platform = typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent || "" : "";
    const defaultCloseToTray = import.meta.env.DEV ? false : !/Linux/i.test(platform);
    void settingsStore.get<unknown>("app", "closeToTray", defaultCloseToTray).then((v) => setOn(v !== false));
  }, []);
  if (on === null) return null;
  return (
    <div className="kb-row">
      <label className="kb-row-title gs-check">
        <input
          type="checkbox"
          data-close-to-tray
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            void settingsStore.set("app", "closeToTray", e.target.checked);
          }}
        />
        {T("关闭窗口时收进系统托盘继续运行（托盘菜单「退出」才真正退出）")}
      </label>
    </div>
  );
}

// v49.171（D341）：无障碍支持（默认关）。关闭＝主进程启动时追加 --disable-renderer-accessibility，
// 外部无障碍客户端不再拖慢阅读滚动；启动参数只在启动时生效，改动后提示重启。
// 默认值与主进程 accessibilitySupportEnabled（electron/accessibilitySupport.js）同规：仅严格 true 为开。
function AccessibilityRow() {
  const T = useT();
  const [on, setOn] = useState<boolean | null>(null);
  const [atLaunch, setAtLaunch] = useState<boolean | null>(null);
  useEffect(() => {
    void settingsStore.get<unknown>("app", "accessibilitySupport", false).then((v) => {
      setOn(v === true);
      setAtLaunch(v === true);
    });
  }, []);
  if (on === null) return null;
  const pending = atLaunch !== null && on !== atLaunch;
  return (
    <div className="kb-row">
      <label className="kb-row-title gs-check">
        <input
          type="checkbox"
          data-accessibility-support
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            void settingsStore.set("app", "accessibilitySupport", e.target.checked);
          }}
        />
        {T("无障碍支持（供屏幕阅读器等辅助工具读取界面；关闭可避免这类工具拖慢阅读滚动）")}
      </label>
      {pending ? (
        <button className="btn btn-outline btn-sm" data-accessibility-relaunch onClick={() => backupAPI().relaunch()}>
          {T("重启后生效 · 立即重启")}
        </button>
      ) : null}
    </div>
  );
}

const IS_WINDOWS = /Win/i.test(navigator.platform || navigator.userAgent || "");

// D456：无法直接读取选区的软件里，是否允许用复制的方式取词（默认开；主进程读侧同规：仅 false 为关）
function GrabCopyRow({ disabled }: { disabled: boolean }) {
  const T = useT();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    void settingsStore.get<unknown>("app", "dictGrabCopy", true).then((v) => setOn(v !== false));
  }, []);
  if (on === null) return null;
  return (
    <div className="kb-row">
      <label className="kb-row-title gs-check">
        <input
          type="checkbox"
          data-dict-grab-copy
          disabled={disabled}
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            void settingsStore.set("app", "dictGrabCopy", e.target.checked);
          }}
        />
        {T("读不到选中文字时，用复制的方式取词（随后还原剪贴板；所选文字可能留在 Win+V 历史里）")}
      </label>
    </div>
  );
}

function GlobalShortcutsBlock() {
  const T = useT();
  const [cfg, setCfg] = useState<GlobalShortcutsConfig>(DEFAULT_GLOBAL_SHORTCUTS);
  const [status, setStatus] = useState<ShortcutStatus | null>(null);
  const [capturing, setCapturing] = useState<GlobalTarget | null>(null);
  const [conflict, setConflict] = useState<{ target: GlobalTarget; message: string } | null>(null);
  const capturingRef = useRef<GlobalTarget | null>(null);
  capturingRef.current = capturing;
  const cfgRef = useRef<GlobalShortcutsConfig>(DEFAULT_GLOBAL_SHORTCUTS);
  cfgRef.current = cfg;

  useEffect(() => {
    void (async () => {
      await commandRegistry.init();
      const saved = await settingsStore.get<Partial<GlobalShortcutsConfig>>("app", "globalShortcuts", {});
      const next: GlobalShortcutsConfig = {
        quickCapture: { ...DEFAULT_GLOBAL_SHORTCUTS.quickCapture, ...(saved.quickCapture || {}) },
        addMaterial: { ...DEFAULT_GLOBAL_SHORTCUTS.addMaterial, ...(saved.addMaterial || {}) },
        workbench: { ...DEFAULT_GLOBAL_SHORTCUTS.workbench, ...(saved.workbench || {}) },
        quickDict: { ...DEFAULT_GLOBAL_SHORTCUTS.quickDict, ...(saved.quickDict || {}) },
        autoLaunch: saved.autoLaunch === true
      };
      setCfg(next);
      setStatus(await shortcutsApi.status());
    })();
  }, []);

  // 捕获期间抑制应用内键位分发（否则捕获 "1" 会给弹窗下层的复习卡评分）
  useEffect(() => {
    if (!capturing) return;
    commandRegistry.pushSuppress("global-kb-capture");
    return () => commandRegistry.popSuppress("global-kb-capture");
  }, [capturing]);

  async function persist(next: GlobalShortcutsConfig, target?: GlobalTarget) {
    setCfg(next);
    await settingsStore.set("app", "globalShortcuts", next); // 主进程 settings:set 会即时重注册
    const st = await shortcutsApi.status();
    setStatus(st);
    if (target && st) {
      const err = st[target].error;
      if (err) setConflict({ target, message: err });
    }
  }

  useEffect(() => {
    if (!capturing) return;
    function onKey(e: KeyboardEvent) {
      if (isImeComposing(e)) return; // 组字中的按键属于输入法，不捕获成键位（含 Esc 取消组字）
      e.preventDefault();
      e.stopPropagation();
      const target = capturingRef.current;
      if (!target) return;
      if (e.key === "Escape") {
        setCapturing(null);
        setConflict(null);
        return;
      }
      const combo = eventToCombo(e);
      if (!combo) return;
      const isFnKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(combo);
      if (!combo.includes("+") && !isFnKey) {
        setConflict({ target, message: T("需带 Ctrl / Alt / Shift 修饰键（或使用 F1–F24）") });
        return;
      }
      setCapturing(null);
      const current = cfgRef.current;
      const others = (["quickCapture", "addMaterial", "workbench", "quickDict"] as const)
        .filter((k) => k !== target)
        .map((k) => current[k].accelerator);
      if (others.includes(combo)) {
        setConflict({ target, message: T("与另一个全局快捷键相同") });
        return;
      }
      const hit = commandRegistry.conflictWith(combo, "");
      if (hit) {
        setConflict({ target, message: T("与应用内「{title}」冲突", { title: hit.title }) });
        return;
      }
      setConflict(null);
      const next: GlobalShortcutsConfig = { ...current, [target]: { ...current[target], accelerator: combo } };
      void persist(next, target);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [capturing]);

  const add = shortcutStateLabel(status?.addMaterial, T);
  const wbs = shortcutStateLabel(status?.workbench, T);
  const qds = shortcutStateLabel(status?.quickDict, T);

  function renderKeyButton(target: GlobalTarget, enabled: boolean) {
    const binding = cfg[target].accelerator;
    const isDefault = binding === DEFAULT_GLOBAL_SHORTCUTS[target].accelerator;
    const reset = () => {
      const current = cfgRef.current;
      const next: GlobalShortcutsConfig = {
        ...current,
        [target]: { ...current[target], accelerator: DEFAULT_GLOBAL_SHORTCUTS[target].accelerator }
      };
      setConflict(null);
      void persist(next, target);
    };
    return (
      <>
        <button
          className={`kb-key mono${capturing === target ? " capturing" : ""}`}
          title={enabled ? T("点击后按下新组合键") : T("该快捷键已关闭")}
          disabled={!enabled}
          onClick={() => {
            setConflict(null);
            setCapturing(target);
          }}
        >
          {capturing === target ? T("按下新键…") : displayCombo(binding)}
        </button>
        <button className="btn btn-secondary btn-sm kb-reset" disabled={isDefault} title={T("恢复默认")} onClick={reset}>
          {T("恢复")}
        </button>
      </>
    );
  }

  return (
    <div id="sec-global">
<SettingsGroup title={T("全局快捷键")} info={<><SettingsInfo label={T("全局快捷键")}>
          {T("软件无焦点时也生效（需运行中，可配合「随系统启动」）；状态「被占用」＝系统层冲突，换一个组合即可。")}
        </SettingsInfo></>}>
<div className="kb-group">
        {/* v48.114（D159）：快速记录行与「失焦自动隐藏」子行随功能暂时移除（配置字段与主进程闸保留，重实装时回插） */}

        <div className="kb-row">
          <label className="kb-row-title gs-check">
            <input
              type="checkbox"
              checked={cfg.addMaterial.enabled}
              onChange={(e) => void persist({ ...cfg, addMaterial: { ...cfg.addMaterial, enabled: e.target.checked } })}
            />
            {T("添加学习材料（弹出「添加书籍」）")}
          </label>
          {conflict?.target === "addMaterial" && <span className="kb-conflict">{conflict.message}</span>}
          {renderKeyButton("addMaterial", cfg.addMaterial.enabled)}
          <span className={`gs-state mono${add.cls}`}>{add.text}</span>
        </div>

        <div className="kb-row">
          <label className="kb-row-title gs-check">
            <input
              type="checkbox"
              checked={cfg.workbench.enabled}
              onChange={(e) => void persist({ ...cfg, workbench: { ...cfg.workbench, enabled: e.target.checked } })}
            />
            {T("制卡台（弹出独立窗口：手动制卡 / AI 制卡 / AI 解释）")}
          </label>
          {conflict?.target === "workbench" && <span className="kb-conflict">{conflict.message}</span>}
          {renderKeyButton("workbench", cfg.workbench.enabled)}
          <span className={`gs-state mono${wbs.cls}`}>{wbs.text}</span>
        </div>

        <div className="kb-row">
          <label className="kb-row-title gs-check">
            <input
              type="checkbox"
              checked={cfg.quickDict.enabled}
              onChange={(e) => void persist({ ...cfg, quickDict: { ...cfg.quickDict, enabled: e.target.checked } })}
            />
            {IS_WINDOWS ? T("查词（在任何软件里查选中的词，没有选中时查鼠标下的词）") : T("查词（弹出查词小窗）")}
          </label>
          {conflict?.target === "quickDict" && <span className="kb-conflict">{conflict.message}</span>}
          {renderKeyButton("quickDict", cfg.quickDict.enabled)}
          <span className={`gs-state mono${qds.cls}`}>{qds.text}</span>
        </div>
        {IS_WINDOWS && <GrabCopyRow disabled={!cfg.quickDict.enabled} />}

        <div className="kb-row">
          <label className="kb-row-title gs-check">
            <input
              type="checkbox"
              checked={cfg.autoLaunch}
              onChange={(e) => void persist({ ...cfg, autoLaunch: e.target.checked })}
            />
            {T("随系统启动（开机自动运行，保证全局快捷键随时可用）")}
          </label>
          <span className={`gs-state mono${status?.autoLaunch ? " on" : ""}`}>
            {status?.autoLaunch ? T("已开启") : T("已关闭")}
          </span>
        </div>
      </div>
<TrayRow />
<AccessibilityRow />
<div className="settings-row settings-block">
        <div className="settings-cell-controls">{/* v48.114（D159）：「试一下快速记录」随功能暂时移除（shortcutsApi.toggleCapture 保留在 lib/journal.ts） */}
        <button className="btn btn-outline btn-sm" onClick={() => void window.windowAPI?.workbench?.("toggle")}>
          {T("试一下制卡台窗口")}
        </button>
        <button className="btn btn-outline btn-sm" onClick={() => window.quickDictAPI?.open()}>
          {T("试一下查词小窗")}
        </button></div>
      </div>
</SettingsGroup>
</div>
  );
}

// ---------- 主题插件（v48.89 / D132，设计 docs/design/PLUGIN-SYSTEM-D132.md §8）：sec-appearance 子块 ----------
// 插件来自 <userData>/plugins/ 文件夹（宿主 fail-closed 校验），本期仅支持主题（type:theme）；
// 启用 = 激活为当前主题（与内置皮肤双槽互斥，激活一方清另一方）；可调项值落 settingsStore
// 的 `plugin.<id>` 层唯一键 `values`，改动经 settings/changed → 注入链重拉即时生效（§5.3）。
// 无「卸载」钮（§2.2 第 7 条：删除由用户在文件管理器完成，删后重新扫描即消失）。
interface PluginSettingDef {
  id: string;
  name: string;
  type: "toggle" | "range" | "dropdown" | "color" | "text";
  default: unknown;
  description?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { label: string; value: string }[];
}
interface PluginListItem {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  type: string;
  status: "ok" | "error";
  reason?: string;
  active: boolean;
  settingsSchema: PluginSettingDef[];
}

/** #rgb → #rrggbb（HTML color input 只认 7 字符值）；非法回落原值 */
function hex6(hex: string): string {
  const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex.trim());
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}` : hex;
}

function ThemePluginsBlock() {
  const T = useT();
  const [plugins, setPlugins] = useState<PluginListItem[]>([]);
  const [valuesMap, setValuesMap] = useState<Record<string, Record<string, unknown>>>({});
  const [actErr, setActErr] = useState<{ id: string; reason: string } | null>(null);

  const reload = useRef(async () => {
    const api = window.pluginsAPI;
    if (!api) return;
    try {
      const list = (await api.list()) as PluginListItem[];
      setPlugins(Array.isArray(list) ? list : []);
      // 显示侧拉各插件 values（生效侧由宿主 assembleVars 读侧归一，§4.5 双侧纪律）
      const next: Record<string, Record<string, unknown>> = {};
      for (const p of Array.isArray(list) ? list : []) {
        if (!p || p.status !== "ok") continue;
        next[p.id] = (await settingsStore.get<Record<string, unknown>>("plugin." + p.id, "values", {})) || {};
      }
      setValuesMap(next);
    } catch {
      /* 无桥窗口 / 扫描失败：静默空列表 */
    }
  });

  useEffect(() => {
    void reload.current();
    const offPush = window.pluginsAPI?.onChanged?.(() => void reload.current());
    const offEvt = eventBus.on("settings/changed", (p) => {
      const scope = (p as { scope?: string } | null)?.scope || "";
      if (scope.startsWith("plugin.")) void reload.current();
    });
    return () => {
      offPush?.();
      offEvt();
    };
  }, []);

  if (!window.pluginsAPI) return null;

  async function setValues(pluginId: string, settingId: string, value: unknown) {
    const next = { ...(valuesMap[pluginId] || {}), [settingId]: value };
    setValuesMap({ ...valuesMap, [pluginId]: next });
    await settingsStore.set("plugin." + pluginId, "values", next);
    // settingsStore.set 内广播 settings/changed → 注入链重拉即时生效（无需在此另发事件）
  }

  async function activate(id: string) {
    setActErr(null);
    const r = await window.pluginsAPI?.setActive(id);
    if (r && !r.ok) setActErr({ id, reason: r.reason || T("激活失败") });
    await reload.current();
  }

  async function deactivate() {
    setActErr(null);
    await window.pluginsAPI?.setActive("");
    await reload.current();
  }

  // 审计 #3：「重新扫描」必须真的重扫目录——plugins:list 走 listRecords(false)（读缓存），
  // 只有 plugins:rescan 走 listRecords(true)。先强制重扫再拉列表（宿主 rescan 内的广播也会
  // 触发一次 reload，两次都是只读幂等，不另加去重）。
  async function rescan() {
    try {
      await window.pluginsAPI?.rescan();
    } catch {
      /* 无桥窗口 / 扫描失败：仍拉一次列表，沿用既有静默口径 */
    }
    await reload.current();
  }

  const settingValue = (p: PluginListItem, s: PluginSettingDef): unknown => {
    const v = valuesMap[p.id]?.[s.id];
    return v === undefined ? s.default : v;
  };

  return (
    <SettingsGroup title={T("主题插件")} info={<><SettingsInfo label={T("主题插件")}>
          {T("主题插件来自应用数据目录的 plugins 文件夹（本期仅支持主题插件 type:theme，样式经宿主校验后注入）。与内置皮肤互斥——启用一方即停用另一方。")}
        </SettingsInfo></>}>
  {plugins.length === 0 ? (
    <div className="settings-toolbar settings-toolbar-between">
      <span className="settings-meta">{T("尚未发现插件：把插件文件夹放入 plugins 目录后点「重新扫描」。")}</span>
      <div className="settings-inline-group">
  <button type="button" className="btn btn-outline btn-sm" data-plugin-open-folder onClick={() => void window.pluginsAPI?.openFolder()}>
          {T("打开插件文件夹")}
        </button>
  <button type="button" className="btn btn-outline btn-sm" data-plugin-rescan onClick={() => void rescan()}>
          {T("重新扫描")}
        </button>
</div>
    </div>
  ) : (
    <div className="plugin-list">
        {plugins.map((p) => (
          <div key={p.id} className="plugin-item" data-plugin-item={p.id}>
            <div className="plugin-item-main">
              <span className="plugin-item-name">{p.name}</span>
              {p.version && <span className="plugin-item-meta mono">v{p.version}</span>}
              {p.author && <span className="plugin-item-meta">{p.author}</span>}
              {p.status === "ok" ? (
                p.active ? (
                  <button type="button" className="plugin-text-btn" data-plugin-deactivate onClick={() => void deactivate()}>
                    {T("停用")}
                  </button>
                ) : (
                  <button type="button" className="plugin-text-btn" data-plugin-activate onClick={() => void activate(p.id)}>
                    {T("启用")}
                  </button>
                )
              ) : (
                <button type="button" className="plugin-text-btn" disabled title={p.reason}>
                  {T("启用")}
                </button>
              )}
              <span className="plugin-item-state">{p.active ? T("已激活") : p.status === "ok" ? T("未激活") : T("校验失败")}</span>
            </div>
            {p.status === "error" && <p className="plugin-item-reason">{p.reason}</p>}
            {p.status === "ok" && actErr?.id === p.id && <p className="plugin-item-reason">{actErr.reason}</p>}
            {p.status === "ok" && p.description && <p className="form-hint">{p.description}</p>}
            {p.status === "ok" && (p.settingsSchema?.length || 0) > 0 && (
              <div className="plugin-settings" data-plugin-settings={p.id}>
                {p.settingsSchema.map((s) => {
                  const v = settingValue(p, s);
                  return (
                    <div key={s.id} className="settings-row" data-plugin-setting={`${p.id}:${s.id}`}>
                      <div className="settings-cell-label"><span className="settings-row-label" title={s.description || s.name}>
                        {s.name}
                      </span></div>
<div className="settings-cell-controls">
                      {s.type === "toggle" && (
                        <input
                          type="checkbox"
                          checked={v === true}
                          onChange={(e) => void setValues(p.id, s.id, e.target.checked)}
                        />
                      )}
                      {s.type === "range" && (
                        <input
                          type="range"
                          min={s.min ?? 0}
                          max={s.max ?? 100}
                          step={s.step ?? 1}
                          value={Number(v) || 0}
                          onChange={(e) => void setValues(p.id, s.id, Number(e.target.value))}
                        />
                      )}
                      {s.type === "dropdown" && (
                        <select
                          value={String(v ?? "")}
                          onChange={(e) => void setValues(p.id, s.id, e.target.value)}
                        >
                          {(s.options || []).map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {s.type === "color" && (
                        <input
                          type="color"
                          value={hex6(String(v ?? "#000000"))}
                          onChange={(e) => void setValues(p.id, s.id, e.target.value)}
                        />
                      )}
                      {s.type === "text" && (
                        <BufferedInput
                          type="text"
                          maxLength={100}
                          value={String(v ?? "")}
                          delay={400}
                          onValueChange={(nv) => void setValues(p.id, s.id, nv)}
                        />
                      )}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
  )}
  {plugins.length > 0 && (
    <div className="settings-toolbar settings-toolbar-end">
      <div className="settings-inline-group">
  <button type="button" className="btn btn-outline btn-sm" data-plugin-open-folder onClick={() => void window.pluginsAPI?.openFolder()}>
          {T("打开插件文件夹")}
        </button>
  <button type="button" className="btn btn-outline btn-sm" data-plugin-rescan onClick={() => void rescan()}>
          {T("重新扫描")}
        </button>
</div>
    </div>
  )}
</SettingsGroup>
  );
}

// v49.253 / D426：左栏图标（复用既有图标组件，不新增内联 svg 计数）
function navIcon(id: string) {
  return <IconSettingsNav name={id} />;
}

export default function SettingsPanel({
  theme,
  themeMode,
  onThemeChange,
  skinId,
  onSkinChange,
  accentColor,
  onAccentChange,
  motionSetting,
  onMotionChange,
  onClose
}: Props) {
  const T = useT();
  const [activeNav, setActiveNav] = useState("appearance");
  const layoutRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // D120 §8.1：出场两步走——Esc / 遮罩点击 / 关闭按钮收口到同一 requestClose；
  // data-show 只挂在 modal 容器级（backdrop/panel），13 个 sec-* 区块仍常挂载，内部结构不动
  const { show, requestClose } = useDismiss(onClose);
  const panelRef = useDialogA11y<HTMLDivElement>(requestClose);
  const backdrop = useOverlayBackdrop(panelRef, requestClose);

  // v49.253 / D426：每模块一页——导航切换只改 activeNav，由 .settings-content 的
  // data-active-section 以 CSS 显示当前节（全部区块常挂载，数据加载 / 状态 / 副作用零变化）。
  // 原长页滚动同步高亮（scroll-spy）随长页退役；切页后滚动归零并把焦点交给目标页 h3
  // （tabindex=-1，屏幕阅读器可达，设计稿 §6.3）；prefers-reduced-motion 下瞬时归零。
  const jumpTo = (id: string) => {
    const reduce = motionPreference() === "off";
    if (id === activeNav) {
      contentRef.current?.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      layoutRef.current?.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      return;
    }
    setActiveNav(id);
    requestAnimationFrame(() => {
      contentRef.current?.scrollTo({ top: 0, behavior: "auto" });
      layoutRef.current?.scrollTo({ top: 0, behavior: "auto" });
      document.getElementById(`sec-${id}`)?.querySelector("h3")?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="modal-backdrop" data-show={show ? "in" : "out"} {...backdrop}>
      <div
        className="modal-panel modal-panel-wide settings-panel"
        data-ui="dialog"
        data-show={show ? "in" : "out"}
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={T("设置")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-layout modal-scroll" ref={layoutRef}>
          <aside className="settings-rail">
            <div className="modal-header settings-rail-head">
              <h2>{T("设置")}</h2>
              <button className="icon-btn modal-close" title={T("关闭")} aria-label={T("关闭设置")} onClick={requestClose}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>
            <nav className="settings-nav" data-ui="sidebar" aria-label={T("设置分区")}>
              {SECTION_GROUPS.map((g) => (
                <Fragment key={g.label}>
                  {/* 组标题：非交互 div，不进 Tab 序、不进 .settings-nav button 查询集（§5.4） */}
                  <div className="settings-nav-group">{T(g.label)}</div>
                  {g.items.map((s) => (
                    <button
                      key={s.id}
                      className={activeNav === s.id ? "active" : ""}
                      aria-current={activeNav === s.id ? "true" : undefined}
                      onClick={() => jumpTo(s.id)}
                    >
                      <span className="settings-nav-icon" aria-hidden="true">{navIcon(s.id)}</span>
                      <span>{T(s.label)}</span>
                    </button>
                  ))}
                </Fragment>
              ))}
            </nav>
          </aside>

          <div className="settings-content" ref={contentRef} data-active-section={activeNav}>
            <SettingsNotices onJump={(sectionId) => setActiveNav(sectionId.replace(/^sec-/, ""))} />
            <SettingsSection id="sec-appearance" title={T("主题与颜色")}>
<SettingsGroup>
<div className="settings-row">
  <div className="settings-cell-label"><span className="settings-row-label">{T("主题模式")}</span></div>
<div className="settings-cell-controls">
  <div className="seg-tabs" data-ui="seg-tabs">
                <button className={themeMode === "light" ? "active" : ""} onClick={() => onThemeChange("light")}>
                  {T("浅色")}
                </button>
                <button className={themeMode === "dark" ? "active" : ""} onClick={() => onThemeChange("dark")}>
                  {T("深色")}
                </button>
                <button className={themeMode === "system" ? "active" : ""} onClick={() => onThemeChange("system")}>
                  {T("跟随系统")}
                </button>
              </div></div>
</div>
</SettingsGroup>
<SettingsGroup title={T("皮肤")} className="settings-group-skins">
<div className="skin-list skin-cards">
                {SKINS.map((s) => {
                  const m = s.manifest;
                  const chromeShort = typeof navigator !== "undefined" && m.requiresChrome
                    ? (() => {
                        const v = /Chrom(?:e|ium)\/(\d+)/.exec(navigator.userAgent)?.[1];
                        return v ? Number(v) < m.requiresChrome : false;
                      })()
                    : false;
                  const motionLabel = { none: T("无动效"), subtle: T("动效：轻"), rich: T("动效：丰富") }[m.features?.motion ?? "subtle"];
                  return (
                    <button
                      key={m.id}
                      className={`skin-card${skinId === m.id ? " active" : ""}${chromeShort ? " disabled" : ""}`}
                      disabled={chromeShort}
                      title={chromeShort ? T("需要 Chromium ≥ {n}", { n: m.requiresChrome }) : m.description ? T(m.description) : undefined}
                      onClick={() => onSkinChange(m.id)}
                    >
                      <span className="skin-card-preview" aria-hidden="true">
                        {m.preview.light.slice(0, 4).map((c, i) => (
                          <i key={i} style={{ background: c }} />
                        ))}
                      </span>
                      <span className="skin-card-name">{T(m.name)}</span>
                      <span className="skin-card-meta">{m.tagline ? T(m.tagline) : motionLabel}</span>
                    <span className="skin-card-check" aria-hidden="true">{skinId === m.id ? <IconCheck size={16} /> : null}</span>
                      </button>
                  );
                })}
              </div>
</SettingsGroup>
<ThemePluginsBlock />
<SettingsGroup>
{SKINS.find((s) => s.manifest.id === skinId)?.manifest.accentPolicy !== "locked" && (
  <div className="settings-row accent-row">
          <div className="settings-cell-label"><span className="settings-row-label">{T("强调色")}</span></div>
<div className="settings-cell-controls">
                    <input
                      type="color"
                      value={accentColor || SKINS.find((s) => s.manifest.id === skinId)?.manifest.defaultAccent?.[theme] || "#166a59"}
                      onChange={(e) => onAccentChange(e.target.value)}
                    />
                    <button className="btn btn-secondary btn-sm" onClick={() => onAccentChange("")}>{T("恢复默认")}</button></div>
                  </div>
)}
<div className="settings-row">
  <div className="settings-cell-label"><span className="settings-row-label">{T("动画")}</span></div>
<div className="settings-cell-controls">
  <div className="seg-tabs">
                <button className={motionSetting === "system" ? "active" : ""} onClick={() => onMotionChange("system")}>
                  {T("跟随系统")}
                </button>
                <button className={motionSetting === "off" ? "active" : ""} onClick={() => onMotionChange("off")}>
                  {T("关闭动画")}
                </button>
              </div></div>
</div>
</SettingsGroup>
</SettingsSection>

            {/* v49.8（D182）：界面语言（sec-language，唯一切换入口）——与左栏导航一致，「界面」组内紧跟主题与颜色 */}
            <LanguageSection />

            <ReaderSection />

            {/* 复习与调度（D114 §5.2）：摘录复习 → 每日上限 → 调度规则 → 卡面与标签 → FSRS */}
            <ExtractReviewSection />
            <LimitsSection />
            <ScheduleSection />
            <CardTagsSection />
            <FSRSSection />

            {/* 智能 */}
            <AISection />
            <DictSection />
            <TtsSection />
            <KgVectorSettings />
            <SourceTermsSection />
            <KgAtlasSettings />
            {/* v48.114（D159）：<MemorySection />（sec-memory）随用户记忆功能暂时移除，代码保留待重实装 */}

            {/* 数据与效率 */}
            <BackupSection />
            <BehaviorSection />
            <LogsSection />
            <UpdateSection />
            <ShortcutsSection />
            <DashboardSection />
            {/* v48.81（D125，用户指令）：实验功能——学习者知识模型设置迁入（sec-learner 子块 id 保留），
                与既有实验项同带「早期开发阶段」标识；左栏按钮 14 → 15 */}
            <SettingsSection id="sec-lab" title={T("实验功能")}>
              <p className="form-hint">{T("实验功能 · 早期开发阶段。")}</p>
              <div id="sec-learner">
                <LearnerBlock />
              </div>
            </SettingsSection>

            {/* 关于：应用信息、开源许可和图片缓存操作 */}
            <AboutSection />
          </div>
        </div>
      </div>
    </div>
  );
}
