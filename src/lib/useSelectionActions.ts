import { pinClip } from "./tts/client";
// 选区五动作的唯一编排面（批 4 Task 7，R30）：摘录页与阅读器共用同一份实现。
// 本文件**不含任何 DOM 结构**——菜单/面板由宿主渲染，这里只管状态与动作。
// 抽出前这些实现在 Reader.tsx 内（闭包耦合内核/滚动容器/锚点）；抽出方式＝把它们真正
// 依赖的宿主能力收敛成 adapter（见 SelectionActionsAdapter），逐条替换调用，行为零改动。
import { rubyReading } from "./reader/furiganaText";
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import {
  cardGenerator,
  lintCard,
  cardsApi,
  parseCloze,
  createAcceptedCard,
  applyCardAttachment,
  buildSourceRef,
  detectMaterialType,
  expandClozeDraft,
  burySourceTextLimit,
  buildRelatedCardsContext,
  siblingKeyFor,
  requestOcclusionResult,
  MATERIAL_ROUTES,
  routeMaterialType,
  type CardDraft,
  type CardImageAttachment,
  type CardGenMode,
  type ExplainContext,
  type MaterialRoute,
  type OcclusionRegion
} from "./cards";
import type { ImageResolveResult } from "./genui/imageAPI";
import { paragraphContext } from "./selectionContext";
import { buildVocabCardDrafts, isVocabSelection, mostlyJapanese, resolveLookupLanguage, type DictionaryEntry, type ReadingContext, type VocabDraft } from "./dict";
import { buildManager, buildReadingContext, lookupWord } from "./dictClient";
import { registerQuickDictHost } from "./quickDict";
import { libraryApi } from "./library";
import { normalizeShape, shapeBBox, type OcclusionRect, type OcclusionShape, type OcclusionViewerHandoff } from "./occlusion";
import { eventBus } from "./eventbus";
import { clearUnusedPendingDockShift, getLastWorkbenchOpen, prepareDockToggle } from "./workbenchLayout";
import { t, useT } from "./i18n";
import { track } from "./behavior/track";
import type { DictPanelState } from "../components/DictPanel";
import type { OcclusionEditorSubmit } from "../components/editor/OcclusionEditor";
import type { ManualCardPayload } from "../components/ManualCardEditor";
import { createManualCard } from "./manualCard";
import type { AnswerSpec } from "./typedAnswer";
import { normalizeTags } from "./tags";
// v48.63（D107）：标签功能总开关
import { useTagsEnabled } from "./tagSettings";
// v48.80（D124 / 设计稿 §11.5）：查词埋点（dict_lookup → 学习者模型词项状态）
import { learnerApi, learnerSettings } from "./learner";
import { routeExplainMode, type ExplainModePref } from "./explainRouter";
import { settingsStore } from "./settings";
import type { ExtractSpan } from "./readingWorkflow";
import { decide, recordDecisionOverride, CARD_INTENT_SPEC, PRESENTATION_SPEC, presentationKinds, yes, type DecisionAnswers } from "./decisions";
import { aiGateway } from "./ai";
import { flattenNuiFences, imageBlockToMarkdown, type ImageBlock, type ParseBlock, type ParseItem } from "./genui/spec";
import { plainLangName, shouldParse, type ParseDetail } from "./genui/parseDetail";
import type { PickRequest, PickResult } from "./genui/parsePick";
import { isForeignSpeakable } from "./tts/accents";
import type { PresentationPlan } from "./genui/prompt";
import { CERTAIN, EXPLAIN_TYPE_SPEC, FIXED_TYPES, TYPE_TEXT_MAX, TYPE_TIMEOUT_MS, isExplainType, visualOf, type ExplainType } from "./explainTypes";
import type { ImageCandidate } from "./genui/spec";
import "./genui/imageAPI";
import { readExplainOutline, readGenuiAutoCards } from "./genuiSettings";

/**
 * 图片区域选区的提交载荷（百分比坐标，与 occlusion_json 同口径）。
 * 审计 #63c：原定义在 `components/reader/ImageFocus.tsx`——该覆盖层已随 D98/R1 退役
 * （正文图片点击直进挖空编辑器），零渲染点，唯一存活的是本类型。类型移到唯一消费方
 * （submitRegionCards / submitRegionManual）所在的本模块，组件本体删除。
 */
export interface ImageFocusSubmit {
  shape: OcclusionShape;
  bbox: OcclusionRect;
  /** D98：「挖空编辑」提交时附图片聚焦层的显示框，供编辑器 FLIP 承接（视口坐标） */
  origin?: { x: number; y: number; width: number; height: number };
}

/** 宿主注入面：钩子只从这些函数取值，不反向持有宿主 UI 状态 */
export interface SelectionActionsAdapter {
  /** 本次动作的目标文本（多段选择＝主进程拼接后的文本）；无选区返回 null */
  selectionText: () => string | null;
  /** 多段选择的原始采集物（单段宿主可返回 undefined） */
  selectionSpans: () => ExtractSpan[] | undefined;
  /** 选区含注音时的 ruby 形式（<ruby>汉字<rt>读音</rt></ruby>）；无注音返回 null / 不提供 */
  selectionRuby?: () => string | null;
  /** 多段累计的偏移区间（v48.38 / D78，摘录页）：落库时 ≥2 段才写入 contextRef.parentRange（单段路径逐字节不变）；须在 clearSelection 前取 */
  selectionRanges?: () => Array<{ start: number; end: number }> | null;
  /** 制卡用的 contextRef（含锚点覆盖与引擎 locator 降级），动作执行时求值 */
  contextRef: () => Record<string, unknown> | null;
  /** 当前阅读位置的事实源（只看 documentId / extractId 两个键） */
  sourceContext: () => { documentId?: string; extractId?: string };
  /** 提示词与面板上的来源标签：title＝解释侧栏用，sourceTitle/section＝制卡用 */
  labels: { title?: string; sourceTitle?: string; /** D121 §1.3：书籍作者（有值才写入 sourceRef.author） */ sourceAuthor?: string; section?: string };
  /** assets 表归属键（本书/本文档） */
  ownerKey: () => string;
  /** 本书 id（查词语言路由的书籍级信号按它取） */
  itemId?: string | null;
  /** D121 §2.2：章节路径（顶层→当前），动作时求值；取不到返回 []（则回落 labels.section） */
  sectionPath?: () => string[];
  /** D121 §2.3：选区前 2 段/后 1 段；**必须在 clearSelection 之前调用** */
  selectionSurrounding?: () => { before: string; after: string } | null;
  /** 本次制卡的完整源文本（短材料锚点键的长度门控输入） */
  sourceTextRef: MutableRefObject<string>;
  /** D456：选区所在段落与起点位置；取不到返回 null（回落到 bodyText 中第一次出现处） */
  selectionPassage?: () => { text: string; offset: number } | null;
  /** 正文全文（查词原句上下文的定位底本） */
  bodyText?: string;
  /** D441：手动查词没有原句时，用当前正文判断纯汉字词是不是日语（缺省用 bodyText） */
  loadedText?: () => string;
  /** 查词定位：内核选区优先，回落到进入时的跳转锚 */
  lookupLocator: () => { cfi?: string | null; pageIndex?: number | null };
  /** 原句上下文的锚点兜底：内核选区锚点 > 制卡锚点 */
  anchorText: () => string | null;
  /** 选区锚点快照（跳转原文用） */
  rememberAnchor: (text: string) => void;
  /** 收菜单 + 清选区（引擎与 markdown 两分支语义不同，由宿主给） */
  clearSelection: () => void;
  /** 图片入口无文本选区：清掉残留锚点，避免把旧锚点挂到新卡上 */
  clearAnchor: () => void;
  /** 资源库选图入口：另清内核选区记录 */
  clearKernelSelection?: () => void;
  /** 建卡来源：engine=正文图片（可跳转）/ library=资源库选图（无定位锚） */
  occlusionSourceRef: MutableRefObject<"engine" | "library">;
  showToast: (msg: string) => void;
  /** 标记浮层「就此制卡」用的源锚装配（宿主持有内核选区几何） */
  buildSourceAnchor: (text: string) => Record<string, unknown> | null;
  /**
   * 批注/高亮的落库父级（规格 §3.4 两宿主不同）：
   * 阅读器＝按 sourceContext 分流（根摘录 anchor 到 document、子摘录 anchor 到父摘录）；
   * 摘录页＝**恒挂在当前卡上**（parentType:"extract"、parentId＝当前卡 id、parentRange＝所选区间）。
   * 不传则回落到阅读器口径。
   */
  annotateParent?: () => {
    parentType: "document" | "extract";
    parentId: string;
    documentId: string;
    /**
     * 追加到 contextRef 的层级身份键（与既有的「子摘录」同形）：
     * `{extractId, parentExtractId, rootExtractId, parentRange}`。
     * **父卡坐标下的引文范围必须走 `parentRange`**，不能当成本行自己的 `quoteRange`——
     * 后者是**本条正文**的坐标（落库按本条长度归一，父坐标会被当作越界整段丢掉，实测踩过）。
     */
    contextRefPatch?: Record<string, unknown>;
  } | null;
  /** 手动制卡浮层提交/取消后的一次性收尾（宿主清 contextRef 覆盖值） */
  onManualSettled?: () => void;
  /** 图片聚焦层（宿主状态）：动作从这里取聚焦图，并回写忙态/关闭 */
  focus: {
    get: () => { dataUrl: string; alt: string; contextText?: string } | null;
    close: () => void;
    setBusy: (busy: boolean) => void;
  };
  /**
   * v49.99（D265）制卡台「图片挖空」的内部截图源：阅读器截阅读区、摘录页截当前卡面，
   * **不隐藏软件窗口**；不提供＝回落到 assetsAPI.captureScreen 整屏框选（独立制卡台窗口，
   * 其窗口内没有阅读内容可截，隐藏窗口是唯一入口）。
   */
  captureWorkbenchImage?: () => Promise<{ dataUrl: string; alt: string } | null>;
}

/** v25：按选区包围盒裁剪（AI 需要「只看选区内容」的图片；坐标以原图百分比给出） */
function cropImageDataUrl(dataUrl: string, bbox: OcclusionRect): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) {
        reject(new Error(t("图片尺寸不可用")));
        return;
      }
      const sx = Math.max(0, Math.floor((bbox.x / 100) * w));
      const sy = Math.max(0, Math.floor((bbox.y / 100) * h));
      const sw = Math.max(1, Math.min(w - sx, Math.round((bbox.w / 100) * w)));
      const sh = Math.max(1, Math.min(h - sy, Math.round((bbox.h / 100) * h)));
      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error(t("画布不可用")));
        return;
      }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error(t("图片解码失败")));
    img.src = dataUrl;
  });
}

/** 一批候选的标识（编辑、接受不改变它） */
export function panelRunKey(p: Pick<AiPanelState, "kind" | "text" | "batchId" | "startedAt"> | null | undefined): string {
  return p ? [p.kind, p.batchId ?? "", p.startedAt ?? "", p.text].join("|") : "";
}
const draftKey = (d: CardDraft) => [d.cardType, d.contextPrefix ?? "", d.cloze || d.front, d.back].join("|");

/** AI 面板状态（原 Reader.tsx 内联类型，逐字搬入） */
export interface AiPanelState {
  kind: "explain" | "cards" | "occlusion";
  text: string;
  /** v48（M15，D41-⑥）：本批卡片来自哪个导图节点（就此制卡溯源） */
  mindmapNodeId?: string;
  /** v48.51（D91 §5.2）：解释面板携带的解读方式三态（auto=路由器解析；切换器显示用） */
  explainMode?: ExplainModePref;
  /** v49.279 / D452：选文的内容类型；auto＝软件判断，否则为用户选定 */
  explainType?: { type: ExplainType; auto: boolean; /** 正在等 AI 复核或编排 */ judging?: boolean; /** D453：由 AI 编排，type 只是本地初判 */ composed?: boolean };
  /** D452：还在生成的部分（中文键） */
  pendingParts?: string[];
  answer?: string;
  drafts?: CardDraft[];
  accepted?: Set<number>;
  blockReasons?: string[];
  batchId?: string;
  attachment?: CardImageAttachment;
  /** v49.241 / D414：朗读台「词典四卡」本地模板候选（隐藏材料类型选择 / 重跑与预览 lint） */
  localVocab?: boolean;
  /** v49.250 / D423：本地候选的来源说明（缺省＝词典四卡） */
  localTitle?: string;
  running: boolean;
  progress?: number;
  thinking?: number;
  startedAt?: number;
  searching?: boolean;
  searched?: boolean;
  error?: string;
  /** D369：本轮解释的图片候选与仅用于图片落地校验的出处。 */
  imageCandidates?: readonly ImageCandidate[];
  groundSource?: string;
  // M1.2：材料类型路由展示与手动覆盖
  mode?: CardGenMode;
  routeLabel?: string;
  routeForm?: string;
  // M1.1：图片挖空面板
  image?: { dataUrl: string; assetPath: string };
  regions?: OcclusionRegion[];
  // v16 递进补卡（「后续可补」注记 → 询问 AI / 直接制卡）
  kps?: { id: string; summary: string }[];
  supplemental?: Set<number>;
  followUpBusy?: string[];
  followUpStarted?: Record<string, number | undefined>;
  followUpErrors?: Record<string, string>;
  explorations?: {
    id: number;
    item: string;
    kpTitle: string;
    question: string;
    /** D123：条目被用户编辑后，解释所属的原始条目文本（行内按它归位） */
    srcKey?: string;
    answer?: string;
    running: boolean;
    startedAt?: number;
    thinking?: number;
    error?: string;
    imageCandidates?: readonly ImageCandidate[];
  }[];
}

/** D123：AI 解释页的自由追问线程（独立于 aiPanel：制卡面板在场时追问也不会冲掉草稿） */
export interface AskThreadItem {
  id: number;
  q: string;
  /** D300：本轮模型实际看到的材料（选文 + 承接的前文问答），供组件落地校验；归档条目无此字段（q 即原文） */
  src?: string;
  imageCandidates?: readonly ImageCandidate[];
  groundSource?: string;
  answer?: string;
  running: boolean;
  startedAt?: number;
  thinking?: number;
  /** D452：还在生成的部分（中文键） */
  pendingParts?: string[];
  error?: string;
}

/** 母语（学习者设置；读取失败按中文） */
async function readNativeLangs(): Promise<string[]> {
  try {
    const langs = (await learnerSettings.read()).effectiveNativeLangs;
    return langs.length ? langs : ["zh"];
  } catch {
    return ["zh"];
  }
}

export type SelectionActions = ReturnType<typeof useSelectionActions>;

/** D299：材料类型下拉值 → material-type 判断的选项键（auto 不是改判） */
const MODE_TO_MATERIAL: Partial<Record<CardGenMode, string>> = {
  "card-generation": "concept",
  "card-formula": "formula",
  "card-seq": "sequence",
  "card-enum": "enumeration",
  "card-literature": "literature"
};

export function useSelectionActions(adapter: SelectionActionsAdapter) {
  const { showToast, sourceTextRef, occlusionSourceRef } = adapter;
  // v48.63（D107）：标签功能总开关——AI 卡的批注标签继承与手动表单预填受其控制（关＝不继承不预填）
  const tagsEnabled = useTagsEnabled();
  const T = useT();
  // 动作是渲染期创建的普通函数（与抽出前一致）；回调里一律读最新的 adapter，避免快照过期
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  const A = () => adapterRef.current;

  const [cardsPanel, setCardsPanel] = useState<AiPanelState | null>(null);
  const [explainPanel, setExplainPanel] = useState<AiPanelState | null>(null);
  const aiPanel = (cardsPanel?.running ? cardsPanel : null) ?? (explainPanel?.running ? explainPanel : null) ?? cardsPanel ?? explainPanel;
  const [manualOpen, setManualOpen] = useState(false);
  /** D123：手动表单重置序号（保存/关闭后自增，作为 ManualCardForm 的 key 清空表单；制卡台里表单常驻不再随 manualOpen 卸载） */
  const [manualSeq, setManualSeq] = useState(0);
  /** D123：AI 解释页自由追问线程 */
  const [thread, setThread] = useState<AskThreadItem[]>([]);
  // v48.60（D101 §1.4④）：批注标签继承初值——打开手动表单时从来源摘录读取（表单内可删）
  const [manualTagsInitial, setManualTagsInitial] = useState<string[]>([]);
  // v48.52（D92 §4）：右侧学习坞会话态——首次唤起后常驻挂载（收起≠关闭，dockEverOpened 只进不出）
  // D270：跨页「开着」的意图在挂载时同步取用——新宿主首帧即展开态，页面过渡快照不再等 passive effect。
  const initialDockOpen = getLastWorkbenchOpen();
  const [dockEverOpened, setDockEverOpened] = useState(initialDockOpen);
  const [dockOpen, setDockOpen] = useState(initialDockOpen);
  // D347：在 setDockOpen 之前同步比对实际开态并捕获宿主坐标；独立窗口模式不触发主窗口 FLIP
  const dockOpenRef = useRef(initialDockOpen);
  dockOpenRef.current = dockOpen;
  const windowPlacementRef = useRef(false);
  const [toggleSeq, setToggleSeq] = useState(0);
  useLayoutEffect(() => {
    if (!windowPlacementRef.current) clearUnusedPendingDockShift();
  }, [dockOpen, toggleSeq]);
  // v48.100（D144 #3）：D92 的 dockTab / manualActive / changeDockTab 随旧「解释｜制卡」页签坞退役
  //（僵尸状态收口，无读取方）——页签归属由 SelectionPanels 的 cardsTab 承载；新增解释板块开态通道。
  /** D144 §2.1：解释板块开态（默认收起；发送/内容到达自动展开，把手一键收起/再展开——纯 state，不打断在途流式） */
  const [explainOpen, setExplainOpen] = useState(false);
  // v25：手动制卡的图片选区（从聚焦工具条「手动制卡」进入时携带；D98 起该链路不可达，P1 评估退役）
  const [manualImage, setManualImage] = useState<{
    dataUrl: string;
    alt: string;
    shape: OcclusionShape;
    rect: OcclusionRect;
  } | null>(null);
  // D98（v48.57 R1）：手动图片挖空编辑器会话态——点击正文图片直进（图片聚焦中间层退役）
  const [occlEditor, setOcclEditor] = useState<{
    image: { dataUrl: string; alt: string; contextText?: string };
    origin: { x: number; y: number; width: number; height: number } | null;
    /** D123 修订 3：来自制卡台「图片挖空 → 截图」或 AI 解释配图——编辑器由 SelectionPanels 渲染（阅读器不重复渲染） */
    workbench?: boolean;
    /** D373：来自配图查看器——工具条/图片从原视口矩形滑入图片挖空布局 */
    viewer?: OcclusionViewerHandoff | null;
    /** D440：词典配图——可只裁剪后用作看图卡 */
    imageCard?: { label: string; onUse: (assetPath: string) => void };
  } | null>(null);
  /** 手动制卡引用文本（选区文本，或标记浮层「就此制卡」给出的摘录文本） */
  const [manualQuote, setManualQuote] = useState<string | null>(null);
  // v48.51（D91 §5.3）：解读方式三态（auto=默认；显式选择会话内记忆，切回 auto 恢复自动）
  const [explainMode, setExplainMode] = useState<ExplainModePref>("auto");
  const explainModeRef = useRef<ExplainModePref>("auto");
  explainModeRef.current = explainMode;
  // v48.74（D118 §3③/④）：AI 运行归属守卫 + 取消——
  // aiRunSeq：轮次序号，只有最新一轮的流回调/终态可写面板（主进程 thinkAcc 单调，「已思考」起伏
  // 只能来自僵尸流与新流串台覆盖同一 panel；ai:chat 此前无 abort 通道，旧流在用户放弃后仍存活）。
  // aiCancelRef：当前轮的一次性取消闭包（ai:abort）；新轮开始先取消旧流；stopAIRun 供「停止」按钮。
  const aiRunSeq = useRef({ cards: 0, explain: 0 });
  /** D121 §2.2/§2.3：选区语境包（章节路径 + 前后文）——在 clearSelection 之前由 actAICards 采集，
   *  runAICards / 联网重试 / 补充制卡按 text 命中复用（选区清掉后无法再从宿主重新取） */
  const aiCtxRef = useRef<{ text: string; owner?: string; sectionPath: string[]; surrounding: { before: string; after: string } | null } | null>(null);
  /** v49.135（D302）：AI 解释的选区语境包（同 aiCtxRef 形状）——actAIExplain 在 clearSelection 之前采集，
   *  切换方式重跑 / 追问四式 / 自由追问按 text + 文档命中复用 */
  const explainCtxRef = useRef<{ text: string; owner?: string; sectionPath: string[]; surrounding: { before: string; after: string } | null } | null>(null);
  /** 在清选区之前采集语境（章节路径 + 前后文）；owner＝本书/本文档键，防止跨文档误用 */
  function captureSelectionCtx(text: string) {
    return { text, owner: A().ownerKey(), sectionPath: A().sectionPath?.() ?? [], surrounding: A().selectionSurrounding?.() ?? null };
  }
  /** 正文定位兜底的最短长度：太短的片段在全书中多处出现，定位不可靠 */
  const EXPLAIN_FALLBACK_MIN_CHARS = 8;
  /**
   * v49.135（D302）：AI 解释的语境（来源 + 前后文）。优先用已采集的语境（按 text + 文档命中；
   * prefer="cards" 时制卡语境优先）。没有时：当前选区正是这段文字 → 现取并缓存；否则仅当这段文字
   * 在正文中恰好出现一次（且不太短）才定位段落兜底，兜底结果不缓存；都不满足 → 不带前后文（不猜）。
   */
  function explainContextFor(text: string, prefer: "explain" | "cards" = "explain"): ExplainContext {
    const owner = A().ownerKey();
    const refs = prefer === "cards" ? [aiCtxRef.current, explainCtxRef.current] : [explainCtxRef.current, aiCtxRef.current];
    let cap = refs.find((c) => c && c.text === text && (c.owner === undefined || c.owner === owner)) ?? null;
    if (!cap) {
      if (A().selectionText() === text) {
        cap = captureSelectionCtx(text);
        explainCtxRef.current = cap;
      } else {
        const body = String(A().bodyText ?? "");
        const t = text.trim();
        const unique = body && t.length >= EXPLAIN_FALLBACK_MIN_CHARS && body.indexOf(t) >= 0 && body.indexOf(t) === body.lastIndexOf(t);
        cap = { text, owner, sectionPath: [], surrounding: unique ? paragraphContext(body, t) : null };
      }
    }
    const labels = A().labels;
    return {
      title: labels.sourceTitle || labels.title,
      author: labels.sourceAuthor,
      section: labels.section,
      sectionPath: cap.sectionPath,
      surrounding: cap.surrounding
    };
  }
  const aiCancelRef = useRef<{ cards: (() => void) | null; explain: (() => void) | null }>({ cards: null, explain: null });
  /** 本地制卡（词典 / 语句拆解）的先后序号：查词是异步的，后点的为准 */
  const localRunSeq = useRef(0);
  /** 当前原句里已接受的本地候选 */
  const localAcceptedRef = useRef<{ text: string; keys: Set<string> }>({ text: "", keys: new Set() });
  /** 正在入库的候选：连点「接受」只入库一次 */
  const acceptingRef = useRef(new Set<string>());
  function beginAIRun(kind: "cards" | "explain"): number {
    aiRunSeq.current[kind] += 1;
    if (kind === "cards") localRunSeq.current += 1; // 还在查词的本地制卡让位给这一轮
    aiCancelRef.current[kind]?.();
    aiCancelRef.current[kind] = null;
    return aiRunSeq.current[kind];
  }
  function registerAICancel(kind: "cards" | "explain", seq: number) {
    return (cancel: () => void) => {
      if (seq === aiRunSeq.current[kind]) aiCancelRef.current[kind] = cancel;
    };
  }
  function stopAIRun(kind?: "cards" | "explain") {
    const kinds: Array<"cards" | "explain"> = kind ? [kind] : ["cards", "explain"];
    for (const runKind of kinds) {
      aiCancelRef.current[runKind]?.();
      aiCancelRef.current[runKind] = null;
    }
  }
  const [dictPanel, setDictPanel] = useState<DictPanelState | null>(null);
  const [dictReading, setDictReading] = useState<ReadingContext | null>(null);
  const dictSeqRef = useRef(0); // D441：后一次查询取代前一次；关闭面板后迟到的结果作废
  const dictTypedRef = useRef(""); // 手动输入的词：没有原句与选区
  // v38（D35）：① 本次查词的手动语言切换（新选词重置；ref 供异步 lookup 读最新值，state 供面板高亮）
  const [dictManualLang, setDictManualLang] = useState<string | null>(null);
  const dictManualLangRef = useRef<string | null>(null);
  // ② 书籍语言属性（library_items.lang）——查词语言路由的书籍级信号（未标注为空，靠句子启发）
  const bookLangRef = useRef("");
  const itemIdForLang = adapter.itemId ?? "";
  useEffect(() => {
    let cancelled = false;
    bookLangRef.current = "";
    if (!itemIdForLang) return;
    void libraryApi.list().then((items) => {
      if (!cancelled) bookLangRef.current = items.find((it) => it.id === itemIdForLang)?.lang ?? "";
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [itemIdForLang]);

  function setDictManualLangBoth(lang: string | null) {
    dictManualLangRef.current = lang;
    setDictManualLang(lang);
  }

  // ---------- v48.52（D92 §3.3/§4）：学习坞收展与会话态 ----------
  function commitDockOpen(next: boolean) {
    if (dockOpenRef.current !== next) {
      if (!windowPlacementRef.current) prepareDockToggle();
      dockOpenRef.current = next;
      setToggleSeq((n) => n + 1);
    }
    if (next) setDockEverOpened(true);
    setDockOpen(next);
  }
  /** 任何唤坞动作（工具栏 AI 解释/AI 制卡/制卡、追问、就此制卡）自动展开 */
  function wakeDock() {
    commitDockOpen(true);
  }
  /** 收起 ≠ 关闭：坞体滑出、状态保留（流式/草稿/计时继续），把手仍可展开 */
  function collapseDock() {
    commitDockOpen(false);
  }
  function expandDock() {
    wakeDock();
  }
  /** 按当前最新开态切换（直读 dockOpenRef，避免同批连发读取陈旧渲染闭包） */
  function toggleDock(): boolean {
    const next = !dockOpenRef.current;
    commitDockOpen(next);
    return next;
  }
  // 内容派生（D92 §3.2/§7.5 → D144 §2.1）：**显式点击 > 内容派生**——新 AI 内容到达时唤坞。
  // 「新内容到达」＝ aiPanel.kind 变化（含 null→kind）**或** startedAt 变化（同 kind 重跑）；
  // 无新内容（完成态 startedAt=undefined、同 kind 流式增量）不打扰用户当前所在页签。
  // 页签派生（AI 制卡内容→aicards）在 SelectionPanels 的 cardsTab effect；解释内容到达→
  // 解释板块自动展开在 runExplain / runAsk 入口（§4.3，下）。
  const prevRunRef = useRef({ cards: null as number | null, explain: null as number | null });
  useEffect(() => {
    const cardsStartedAt = typeof cardsPanel?.startedAt === "number" ? cardsPanel.startedAt : null;
    const explainStartedAt = typeof explainPanel?.startedAt === "number" ? explainPanel.startedAt : null;
    const newRun = (cardsStartedAt !== null && cardsStartedAt !== prevRunRef.current.cards) ||
      (explainStartedAt !== null && explainStartedAt !== prevRunRef.current.explain);
    prevRunRef.current = { cards: cardsStartedAt, explain: explainStartedAt };
    if (newRun) commitDockOpen(true);
  }, [cardsPanel?.startedAt, explainPanel?.startedAt]);

  /** v25：选区提交前把整图落盘（assets 表）——卡片 occlusion_json 需要稳定的 assetPath */
  async function ensureImageAsset(dataUrl: string): Promise<string | null> {
    // 制卡台自由截图（页面无归属书籍）：落到固定的 workbench-assets 资产目录（主进程 createAssetForItem 识别）
    const ownerKey = A().ownerKey() || (occlEditor?.workbench ? "workbench-assets" : "");
    if (!ownerKey) {
      showToast(T("无法确定图片归属的书籍"));
      return null;
    }
    const m = /^data:image\/(\w+);base64,(.+)$/.exec(dataUrl);
    if (!m) {
      showToast(T("图片数据不可用"));
      return null;
    }
    const ext = m[1] === "jpeg" ? "jpg" : m[1];
    const saved = await window.assetsAPI?.saveImage(ownerKey, ext, m[2]);
    if (!saved || (saved as { error?: string }).error || !saved.assetPath) {
      showToast((saved as { error?: string } | null)?.error || T("图片保存失败"));
      return null;
    }
    return saved.assetPath;
  }

  // ---------- 手动制卡（Phase 3：引用+可编辑副本模式；v16 翻转问答 = 制卡手段，产两张独立问答卡；
  // M5（v25）：与 AI 制卡同构的字段集——类型选择 / UDC 领域标签 / contextPrefix / 助记 / 知识点分组 / 日期标记，
  // 一律过 CardLintEngine + 相似检索；图片挖空手动卡由正文图片选区进入（front/back 可编辑） ----------

  /** v48.60（D101 §1.4④）：批注标签继承——读来源摘录（D61）的 tag_json 作为制卡标签初值。
   *  继承的是用户自己打的批注标签（非 AI 产出）；无来源摘录/坏 JSON 一律空（不猜）。 */
  function inheritedExtractTags(): Promise<string[]> {
    const extractId = A().sourceContext().extractId;
    if (!extractId) return Promise.resolve([]);
    return (window.workflowAPI?.get(extractId) as Promise<{ tagJson?: string | null } | undefined> | undefined)
      ?.then((ext) => {
        if (!ext?.tagJson) return [];
        try {
          const arr = JSON.parse(ext.tagJson);
          return normalizeTags(Array.isArray(arr) ? arr : []);
        } catch {
          return [];
        }
      })
      .catch(() => []) ?? Promise.resolve([]);
  }
  async function createSingleCard(p: {
    front: string;
    back: string;
    cardType: string;
    cloze?: string;
    priority: number;
    contextPrefix?: string | null;
    domain?: string[];
    mnemonic?: string | null;
    knowledgePointId?: string | null;
    dateStamp?: string | null;
    /** v48.60（D101）：用户标签（调用方已 normalize） */
    tags?: string[];
    occlusionJson?: { rects: { x: number; y: number; w: number; h: number; ord: number }[]; assetPath: string; shapes?: OcclusionShape[] | null; regionScope?: string } | null;
    cardOrd?: number;
    /** 手动多题挖空：每张卡只遮自己的 ord（空＝遮全部，与 AI 同答卡口径一致） */
    clozeOrds?: number[];
    // v34（M12，§4.16）：同源组键——翻转对/同图卡由调用点显式给出；普通卡由 handleManualCard 预先推导
    siblingKey?: string | null;
    /** D427：输入题的核对方式 */
    answerSpec?: AnswerSpec | null;
  }): Promise<string> {
    // D121 §4.2：手动制卡自动写 {title, author}（作者有值才写）
    const sourceRef = buildSourceRef(null, A().labels.sourceTitle, A().labels.sourceAuthor);
    const card = {
      noteText: p.front || p.cloze || "",
      cardType: p.cardType,
      frontMarkdown: p.front,
      backMarkdown: p.back,
      clozeOrds: p.clozeOrds ?? [],
      cardOrd: p.cardOrd ?? 0,
      occlusionJson: p.occlusionJson ?? null,
      contextPrefix: p.contextPrefix || null,
      contextRef: A().contextRef(),
      mnemonic: p.mnemonic || null,
      sourceRef,
      dateStamp: p.dateStamp || null,
      priority: p.priority,
      tags: p.tags ?? [],
      domain: p.domain ?? [],
      knowledgePointId: p.knowledgePointId || null,
      siblingKey: p.siblingKey ?? null,
      answerSpec: p.answerSpec ?? null
    };
    const created = await createManualCard({
      card,
      lint: {
        front: card.frontMarkdown,
        back: card.backMarkdown,
        cardType: card.cardType,
        cloze: p.cloze || null,
        contextPrefix: card.contextPrefix,
        sourceRef,
        dateStamp: card.dateStamp,
        knowledgePointId: card.knowledgePointId,
        occlusion: card.occlusionJson,
        tags: card.tags
      },
      similarity: { text: p.front || p.cloze || "" }
    });
    return created.id;
  }

  /** 返回新建卡 id（翻转对返回第一张；图片挖空/缺选区时 null）——D121 §4.1「保存并辨析」需要 */
  async function handleManualCard(p: ManualCardPayload): Promise<string | null> {
    const meta = {
      contextPrefix: p.contextPrefix || null,
      domain: p.domain ?? [],
      mnemonic: p.mnemonic || null,
      knowledgePointId: p.knowledgePointId || null,
      dateStamp: p.dateStamp || null,
      // v49.45（D216 方案 C③）：滑杆退役后 payload 不带 priority——回落 DB 默认 50（调度不读该字段）
      priority: p.priority ?? 50,
      // v48.60（D101）：表单终值（继承初值已以 chips 形式进表单，用户删了就是删了——提交层不再回填）
      tags: normalizeTags(p.tags ?? [])
    };
    // v34（M12，§4.16）：短材料锚点键——同一句/段的多次制卡（手动或 AI）互为同源，同日只放行一张
    const srcKey = siblingKeyFor({
      contextRef: A().contextRef(),
      sourceText: sourceTextRef.current || null,
      limit: await burySourceTextLimit()
    });
    if (p.mode === "imageOcclusion") {
      if (!p.imageRegion) {
        showToast(T("缺少图片选区，无法创建图片挖空卡"));
        return null;
      }
      const assetPath = await ensureImageAsset(p.imageRegion.dataUrl);
      if (!assetPath) return null;
      const shape = normalizeShape({ ...p.imageRegion.shape, ord: 0 });
      const imgId = await createSingleCard({
        front: p.front.trim() || T("图中遮挡区域对应的是什么？"),
        back: p.back,
        cardType: "imageOcclusion",
        cardOrd: 0,
        // 同图多卡互为同源（结构性，与文本长度无关）：按图片资产分组
        siblingKey: `img:${assetPath}`,
        occlusionJson: {
          assetPath,
          rects: [{ x: p.imageRegion.rect.x, y: p.imageRegion.rect.y, w: p.imageRegion.rect.w, h: p.imageRegion.rect.h, ord: 0 }],
          shapes: [shape]
        },
        ...meta
      });
      eventBus.emit("cards/changed");
      setManualOpen(false);
      setManualImage(null);
      showToast(T("图片挖空卡已创建（复习正面遮挡所选区域）"));
      return imgId;
    }
    if (p.mode === "typed" && p.typedCards?.length) {
      // v49.274 / D447：题面挖空——每个编号一张卡，同一次制出的互为同源
      const groupKey = srcKey ?? (p.typedCards.length > 1 ? `act:typed-${crypto.randomUUID()}` : null);
      let firstId: string | null = null;
      for (const c of p.typedCards) {
        const id = await createSingleCard({ front: c.front, back: c.back, cardType: "typed", answerSpec: p.answerSpec, siblingKey: groupKey, ...meta });
        if (!firstId) firstId = id;
      }
      eventBus.emit("cards/changed");
      setManualOpen(false);
      setManualImage(null);
      showToast(p.typedCards.length > 1 ? T("已创建 {n} 张输入题", { n: p.typedCards.length }) : T("卡片已创建，可在复习视图查看"));
      return firstId;
    }
    if (p.mode === "typed") {
      const typedId = await createSingleCard({ front: p.front, back: p.back, cardType: "typed", answerSpec: p.answerSpec, siblingKey: srcKey, ...meta });
      eventBus.emit("cards/changed");
      setManualOpen(false);
      setManualImage(null);
      showToast(T("卡片已创建，可在复习视图查看"));
      return typedId;
    }
    if (p.mode === "cloze") {
      const cloze = p.cloze || "";
      // F12（v25）修复：挖空卡必须把带 {{cN::}} 标记的文本存进 frontMarkdown——
      // 此前存的是未转换的原文，复习端 parseCloze 找不到挖空 ord，挖空从未遮蔽
      // D123 修订 4（Anki 语义）：不同编号（c1/c2…）＝不同的卡，同编号的多个空＝同一张卡一起遮；
      // 只有一个编号＝单卡（clozeOrds 留空＝遮全部，与旧行为逐字节一致）。
      const ords = parseCloze(cloze).ords;
      if (ords.length <= 1) {
        const clozeId = await createSingleCard({ front: cloze, back: p.back, cardType: "cloze", cloze, siblingKey: srcKey, ...meta });
        eventBus.emit("cards/changed");
        setManualOpen(false);
        setManualImage(null);
        showToast(T("卡片已创建，可在复习视图查看"));
        return clozeId;
      }
      const groupKey = srcKey ?? `act:cloze-${crypto.randomUUID()}`;
      let firstId: string | null = null;
      for (let i = 0; i < ords.length; i++) {
        const id = await createSingleCard({ front: cloze, back: p.back, cardType: "cloze", cloze, cardOrd: i, clozeOrds: [ords[i]], siblingKey: groupKey, ...meta });
        if (!firstId) firstId = id;
      }
      eventBus.emit("cards/changed");
      setManualOpen(false);
      setManualImage(null);
      showToast(T("已创建 {n} 张挖空卡（每个编号一张）", { n: ords.length }));
      return firstId;
    }
    const qaId = await createSingleCard({ front: p.front, back: p.back, cardType: "qa", siblingKey: srcKey, ...meta });
    eventBus.emit("cards/changed");
    setManualOpen(false);
    setManualImage(null);
    showToast("卡片已创建，可在复习视图查看");
    return qaId;
  }

  // ---------- v25 图片选区提交（聚焦工具条 → AI 制卡 / 手动制卡） ----------
  async function submitRegionCards(payload: ImageFocusSubmit) {
    const focused = A().focus.get();
    if (!focused) return;
    A().focus.setBusy(true);
    try {
      const assetPath = await ensureImageAsset(focused.dataUrl);
      if (!assetPath) return;
      const cropDataUrl = await cropImageDataUrl(focused.dataUrl, payload.bbox);
      // 图片入口无文本选区：清掉可能残留的锚点，避免把旧锚点挂到新卡上
      A().clearAnchor();
      // v35：正文图片链路——制卡来源=engine（图片锚点已由点击快照）
      occlusionSourceRef.current = "engine";
      const label = T("[图片选区] {text}", { text: focused.alt || T("正文图片") });
      A().focus.close();
      wakeDock();
      setCardsPanel({
        kind: "occlusion",
        text: label,
        image: { dataUrl: focused.dataUrl, assetPath },
        running: true,
        progress: 0,
        startedAt: Date.now(),
        thinking: 0
      });
      const { batchId, result } = await cardGenerator.generateOcclusionCards(
        { dataUrl: cropDataUrl, assetPath },
        {
          title: A().labels.sourceTitle,
          section: A().labels.section,
          // v29 D26：选区 = AI 的完整图片范围，按制卡原则识别内容类型、自选考察方式，
          // 产出多张混合卡（含一卡多挖空）；regions 为选区图百分比坐标（cards.ts 负责映射回全图）。
          focus: "用户已在你看到的这张图（选区裁剪）上圈定了制卡范围。请结合下方（如提供）图片周边文字上下文，识别图片内容类型与可测试点，按制卡原则自选考察方式，产出多张混合卡：单挖空遮挡卡、一卡多挖空遮挡卡（同卡多个区域同遮同答，如思维导图同分支的多个关键词）、看图问答卡（cardType=qa，正面图+题面文字）。遮挡必须留有可推断线索，禁止把整个选区作为单一遮挡（除非选区内确只有一个测试点）。所有 regions 坐标为这张选区图的百分比。",
          presetRegion: { rect: payload.bbox, shape: payload.shape },
          contextText: focused.contextText
        },
        (chars) => setCardsPanel((p) => (p && p.kind === "occlusion" ? { ...p, progress: chars } : p)),
        (thinkChars) => setCardsPanel((p) => (p && p.kind === "occlusion" ? { ...p, thinking: thinkChars } : p))
      );
      setCardsPanel({
        kind: "occlusion",
        text: label,
        image: { dataUrl: focused.dataUrl, assetPath },
        running: false,
        progress: undefined,
        startedAt: undefined,
        thinking: undefined,
        drafts: result.cards,
        accepted: new Set<number>(),
        blockReasons: result.blockReasons,
        regions: result.regions,
        batchId
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCardsPanel({
        kind: "occlusion",
        text: T("[图片选区] {text}", { text: focused.alt || T("正文图片") }),
        image: undefined,
        running: false,
        startedAt: undefined,
        thinking: undefined,
        error: msg.includes("API Key")
          ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。")
          : msg
      });
    } finally {
      A().focus.setBusy(false);
    }
  }

  function submitRegionManual(payload: ImageFocusSubmit) {
    const focused = A().focus.get();
    if (!focused) return;
    A().focus.close();
    setManualImage({
      dataUrl: focused.dataUrl,
      alt: focused.alt,
      shape: normalizeShape({ ...payload.shape, ord: 0 }),
      rect: payload.bbox
    });
    setManualOpen(true);
  }

  // ---------- D98 手动图片挖空编辑器（v48.57 R1）：点击正文图片直进 → 多遮罩批量落库 ----------
  /** 直进编辑器：图片数据/锚点快照已由点击处理器备好（contextText 供 AI 建议层结合上下文出题） */
  function openOcclusionEditor(
    image: { dataUrl: string; alt: string; contextText?: string },
    origin?: { x: number; y: number; width: number; height: number }
  ) {
    A().clearKernelSelection?.();
    // 正文图片链路：制卡来源=engine（图片锚点已由点击快照，复习端可跳转原文）
    occlusionSourceRef.current = "engine";
    setOcclEditor({ image, origin: origin ?? null });
  }

  /** D372：AI 解释配图 → 图片挖空编辑器（整图作画布，保存后由图片挖空链路落库）。
      配图先经 genui 缓存转 dataURL；不提前落 assets，保存时仍走 submitOcclusionEditor 的统一落盘。 */
  async function startGenuiOcclusion(block: ImageBlock, resolved: ImageResolveResult, viewer?: OcclusionViewerHandoff): Promise<void> {
    if (occlEditor || (manualOpen && manualImage)) {
      showToast(T("请先完成或关闭当前的图片挖空"));
      return;
    }
    const dataUrl = resolved.src ? await window.genuiImageAPI?.dataUrl(resolved.src) : null;
    if (!dataUrl) throw new Error(T("图片数据不可用"));
    A().clearKernelSelection?.();
    occlusionSourceRef.current = "engine";
    setOcclEditor({
      image: { dataUrl, alt: block.subject || block.caption || T("图片") },
      origin: null,
      workbench: true,
      viewer: viewer ?? null
    });
  }

  /** v49.267 / D440：词典配图 → 图片挖空编辑器；也可只裁剪，交回词典做看图卡 */
  async function openDictImage(image: { url: string; alt: string; word: string; onUse: (assetPath: string) => void }): Promise<void> {
    if (occlEditor || (manualOpen && manualImage)) {
      showToast(T("请先完成或关闭当前的图片挖空"));
      return;
    }
    let dataUrl = "";
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = image.url;
      await img.decode();
      const w = img.naturalWidth || 800;
      const h = img.naturalHeight || 800;
      const k = Math.min(1, 2400 / Math.max(w, h));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w * k);
      canvas.height = Math.round(h * k);
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL("image/png");
    } catch {
      showToast(T("图片数据不可用"));
      return;
    }
    A().clearKernelSelection?.();
    occlusionSourceRef.current = "engine";
    setOcclEditor({
      image: { dataUrl, alt: image.alt || image.word },
      origin: null,
      workbench: true,
      imageCard: { label: image.word, onUse: image.onUse }
    });
  }
  /** D440：编辑器里的当前图（可已裁剪）存为本地资产，交回词典做看图卡 */
  async function useOcclusionImageAsCard(dataUrl: string): Promise<void> {
    const assetPath = await ensureImageAsset(dataUrl);
    if (!assetPath) return;
    occlEditor?.imageCard?.onUse(assetPath);
    setOcclEditor(null);
  }

  /** D123 修订 3 / v49.99（D265）：制卡台「图片挖空」→ 弹图片挖空编辑器。
      截图源按宿主分派：宿主提供 captureWorkbenchImage 时截软件内部内容（阅读器＝阅读区、
      摘录页＝当前卡面，均不隐藏窗口）；否则回落主进程整屏框选（独立制卡台窗口专用）。
      取消框选不做任何事。 */
  async function startWorkbenchCapture() {
    // 守卫与 D122 工具栏截图一致：挖空编辑器 / 图片挖空弹窗在场时不再叠加一层
    if (occlEditor || (manualOpen && manualImage)) {
      showToast(T("请先完成或关闭当前的图片挖空"));
      return;
    }
    let shot: { dataUrl: string; alt: string } | null = null;
    try {
      const internal = A().captureWorkbenchImage;
      if (internal) {
        shot = await internal();
      } else {
        const capture = window.assetsAPI?.captureScreen;
        if (!capture) {
          showToast(T("当前环境无法截图"));
          return;
        }
        const dataUrl = await capture();
        if (dataUrl) shot = { dataUrl, alt: T("屏幕截图") };
      }
    } catch {
      // 渲染层 capturePage / 独立窗口整屏链路异常：不落编辑器，给出可见反馈
      showToast(T("截图失败"));
      return;
    }
    if (!shot) return;
    A().clearKernelSelection?.();
    occlusionSourceRef.current = "engine";
    setOcclEditor({ image: { dataUrl: shot.dataUrl, alt: shot.alt }, origin: null, workbench: true });
  }

  function closeOcclusionEditor() {
    setOcclEditor(null);
  }

  /** R1 AI 挖空建议层：直读 card-occlusion 提示词（requestOcclusionResult，零批次创建），
      返回归一化 regions 供编辑器导入为可编辑遮罩。AI 仅建议——不落库。 */
  async function runOcclusionSuggest(dataUrl: string): Promise<OcclusionRegion[]> {
    if (!occlEditor) return [];
    try {
      const { result } = await requestOcclusionResult(
        { dataUrl },
        {
          title: A().labels.sourceTitle,
          section: A().labels.section,
          contextText: occlEditor.image.contextText
        }
      );
      return result.regions ?? [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg.includes("API Key")
        ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。")
        : T("AI 挖空失败：{msg}", { msg }));
      return [];
    }
  }

  /** 批量落库：逐块拆卡（每卡自带单遮罩 / shared=全图区域+cardOrd 单区 accent）或整图一卡（同遮同答）。
      数据契约零变更——复用 occlusion_json 既有字段；同图多卡 siblingKey=图片资产（v34 同源同日埋葬）。
      R1：imageDataUrl=编辑器当前图（可能已经裁剪），资产以它落盘。 */
  async function submitOcclusionEditor(p: OcclusionEditorSubmit) {
    if (!occlEditor) return;
    const assetPath = await ensureImageAsset(p.imageDataUrl);
    if (!assetPath) {
      showToast(T("图片资产落盘失败，未创建卡片"));
      return;
    }
    const shapes = p.masks.map((m, i) => normalizeShape({ ...m, ord: i }));
    if (shapes.length === 0) return;
    // rects 恒为形状包围盒（兼容旧渲染与 L11 校验），shapes 为精确轮廓
    const rects = shapes.map((s) => ({ ...shapeBBox(s), ord: s.ord }));
    const front = p.frontText.trim() || T("图中遮挡区域对应的是什么？");
    const siblingKey = `img:${assetPath}`;
    if (p.mode === "single") {
      await createSingleCard({
        front,
        back: p.masks.map((m) => m.label).filter(Boolean).join("；"),
        cardType: "imageOcclusion",
        cardOrd: 0,
        siblingKey,
        occlusionJson: { assetPath, rects, shapes },
        priority: 50
      });
    } else {
      for (let i = 0; i < shapes.length; i++) {
        await createSingleCard({
          front,
          back: p.masks[i].label || T("区域 {n}", { n: i + 1 }),
          cardType: "imageOcclusion",
          cardOrd: i,
          siblingKey,
          occlusionJson: p.shared
            ? { assetPath, rects, shapes, regionScope: "shared" }
            : { assetPath, rects: [rects[i]], shapes: [shapes[i]] },
          priority: 50
        });
      }
    }
    eventBus.emit("cards/changed");
    setOcclEditor(null);
    showToast(p.mode === "single"
      ? T("图片挖空卡已创建（复习正面遮挡全部区域）")
      : T("已创建 {n} 张图片挖空卡（复习正面遮挡各区域）", { n: shapes.length }));
  }

  // ---------- AI 制卡（Phase 13 主路径；M1.2 材料类型路由） ----------
  // v48（M15，D41-⑥）：opts.focus = 导图结构摘要（注入既有【本次制卡重点】槽，≤1200 字）；
  // opts.mindmapNodeId = 来源导图节点（卡片 context_ref 溯源 + act:mindmap-<nodeId> 同源兄弟键）。
  // 提示词与规则完全沿用既有管线（材料类型路由/确认面板/CardLint/S1/KP 归一），不另起炉灶。
  async function runAICards(rawText: string, webContext?: string, mode: CardGenMode = "auto", opts?: { focus?: string; mindmapNodeId?: string; attachment?: CardImageAttachment; attachmentPending?: Promise<CardImageAttachment | null> }) {
    // D299：材料里的 ```nui 组件 JSON 先展平为 Markdown（表格/公式/列表），不把组件源码喂给制卡模型
    const text = flattenNuiFences(rawText);
    autoCardsAskRef.current = null; // 新一轮制卡默认非「追问自动触发」（runAsk 调用后再标记）
    // 材料类型识别：auto 时由 AI 判型（词汇/诗词本地信号精确则直采；失败回落本地规则），类型可手动覆盖
    let resolved: CardGenMode = mode;
    let shownRoute: MaterialRoute = mode === "auto"
      ? detectMaterialType(text)
      : MATERIAL_ROUTES[resolved === "card-formula" ? "formula" : resolved === "card-seq" ? "sequence" : resolved === "card-enum" ? "enumeration" : resolved === "card-literature" ? "literature" : "concept"];
    // v48.74（D118 §3③）：新一轮开始——取消旧流；此后仅本轮 seq 的回调可写面板
    const seq = beginAIRun("cards");
    setCardsPanel({
      kind: "cards",
      text,
      running: true,
      progress: 0,
      startedAt: Date.now(),
      thinking: 0,
      searched: Boolean(webContext),
      mode,
      // auto 判型进行中不展示本地猜测（常与最终结果不同），判定后再写入
      routeLabel: mode === "auto" ? undefined : shownRoute.label,
      routeForm: mode === "auto" ? undefined : shownRoute.defaultForm,
      mindmapNodeId: opts?.mindmapNodeId,
      attachment: opts?.attachment
    });
    try {
      if (mode === "auto") {
        let routeAborted = false;
        const reg = registerAICancel("cards", seq);
        const routed = await routeMaterialType(text, (cancel) => reg(() => { routeAborted = true; cancel(); }));
        if (seq !== aiRunSeq.current.cards) return;
        if (routeAborted) throw new Error(T("已取消"));
        shownRoute = routed.route;
        resolved = routed.route.scope;
        setCardsPanel((p) => (p && p.kind === "cards" ? { ...p, routeLabel: shownRoute.label, routeForm: shownRoute.defaultForm } : p));
      }
      // D121 §2：语境包——作者/章节路径/前后文/相关已有卡（相关卡纯本地检索，失败静默）
      const cap = aiCtxRef.current && aiCtxRef.current.text === text ? aiCtxRef.current : null;
      const sectionPath = cap?.sectionPath ?? A().sectionPath?.() ?? [];
      const surrounding = cap ? cap.surrounding : A().selectionSurrounding?.() ?? null;
      const relatedCards = await buildRelatedCardsContext(text);
      const { batchId, result } = await cardGenerator.generateCards(
        text,
        {
          title: A().labels.sourceTitle,
          author: A().labels.sourceAuthor,
          section: A().labels.section,
          sectionPath,
          surrounding,
          relatedCards,
          webContext,
          documentId: A().sourceContext().documentId ?? null,
          focus: opts?.focus
        },
        resolved,
        (chars) => {
          if (seq !== aiRunSeq.current.cards) return;
          setCardsPanel((p) => (p && p.kind === "cards" ? { ...p, progress: chars } : p));
        },
        (thinkChars) => {
          if (seq !== aiRunSeq.current.cards) return;
          setCardsPanel((p) => (p && p.kind === "cards" ? { ...p, thinking: thinkChars } : p));
        },
        registerAICancel("cards", seq)
      );
      if (seq !== aiRunSeq.current.cards) return;
      // v49.242 / D415：附件（如朗读原声）与 AI 生成并行准备，此处才等待；失败则不带附件
      const attachment = opts?.attachment ?? (opts?.attachmentPending ? (await opts.attachmentPending.catch(() => null)) ?? undefined : undefined);
      if (seq !== aiRunSeq.current.cards) return;
      setCardsPanel({
        kind: "cards",
        text,
        running: false,
        progress: undefined,
        startedAt: undefined,
        thinking: undefined,
        drafts: result.cards.map((c) => applyCardAttachment(c, attachment)),
        accepted: new Set<number>(),
        blockReasons: result.blockReasons,
        batchId,
        searched: Boolean(webContext),
        mode,
        routeLabel: shownRoute.label,
        routeForm: shownRoute.defaultForm,
        kps: result.knowledgePoints,
        mindmapNodeId: opts?.mindmapNodeId,
        attachment,
        supplemental: new Set<number>(),
        followUpBusy: [],
        followUpStarted: {},
        followUpErrors: {},
        explorations: []
      });
    } catch (err) {
      if (seq !== aiRunSeq.current.cards) return;
      const msg = err instanceof Error ? err.message : String(err);
      setCardsPanel({
        kind: "cards",
        text,
        running: false,
        startedAt: undefined,
        thinking: undefined,
        error: msg.includes("API Key")
          ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。")
          : msg,
        mode,
        routeLabel: shownRoute.label,
        routeForm: shownRoute.defaultForm,
        attachment: opts?.attachment
      });
    }
  }

  // ---------- M1.1 图片挖空（D16：GLM 多模态识别遮挡区域，不做手动遮挡编辑器） ----------
  async function runOcclusionCards() {
    const ownerKey = A().ownerKey();
    if (!ownerKey) {
      showToast(T("无法确定图片归属的书籍"));
      return;
    }
    // 图片入口无文本选区：清掉可能残留的选区锚点，避免把旧锚点挂到新卡上
    A().clearAnchor();
    A().clearKernelSelection?.();
    // v35：资源库选图——图不在书中正文里，只落 imageSource="library"（复习端隐藏跳转原文）
    occlusionSourceRef.current = "library";
    const picked = await window.assetsAPI?.pickOcclusionImage(ownerKey);
    if (!picked) return;
    // v48.74（D118 §3③）：新一轮开始——取消旧流；此后仅本轮 seq 的回调可写面板
    const seq = beginAIRun("cards");
    setCardsPanel({
      kind: "occlusion",
      text: `[图片] ${picked.filename}`,
      image: { dataUrl: picked.dataUrl, assetPath: picked.assetPath },
      running: true,
      progress: 0,
      startedAt: Date.now(),
      thinking: 0
    });
    try {
      const { batchId, result } = await cardGenerator.generateOcclusionCards(
        { dataUrl: picked.dataUrl, assetPath: picked.assetPath },
        { title: A().labels.sourceTitle, section: A().labels.section },
        (chars) => {
          if (seq !== aiRunSeq.current.cards) return;
          setCardsPanel((p) => (p && p.kind === "occlusion" ? { ...p, progress: chars } : p));
        },
        (thinkChars) => {
          if (seq !== aiRunSeq.current.cards) return;
          setCardsPanel((p) => (p && p.kind === "occlusion" ? { ...p, thinking: thinkChars } : p));
        },
        registerAICancel("cards", seq)
      );
      if (seq !== aiRunSeq.current.cards) return;
      setCardsPanel({
        kind: "occlusion",
        text: T("[图片] {name}", { name: picked.filename }),
        image: { dataUrl: picked.dataUrl, assetPath: picked.assetPath },
        running: false,
        progress: undefined,
        startedAt: undefined,
        thinking: undefined,
        drafts: result.cards,
        accepted: new Set<number>(),
        blockReasons: result.blockReasons,
        regions: result.regions,
        batchId
      });
    } catch (err) {
      if (seq !== aiRunSeq.current.cards) return;
      const msg = err instanceof Error ? err.message : String(err);
      setCardsPanel({
        kind: "occlusion",
        text: T("[图片] {name}", { name: picked.filename }),
        image: undefined,
        running: false,
        startedAt: undefined,
        thinking: undefined,
        error: msg.includes("API Key")
          ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。")
          : msg
      });
    }
  }

  async function acceptOcclusionDraft(d: CardDraft, draftIndex: number) {
    if (!d.occlusion || (cardsPanel?.accepted?.has(draftIndex) ?? true)) return;
    const ord = d.ord ?? d.occlusion.ord ?? 0;
    const card = {
      noteText: d.front || T("图中遮挡区域对应的是什么？"),
      cardType: "imageOcclusion",
      frontMarkdown: d.front || T("图中遮挡区域对应的是什么？"),
      backMarkdown: d.back || d.occlusion.label || "",
      clozeOrds: [],
      cardOrd: ord,
      // v25：形状（矩形/椭圆/多边形）随卡落库；rects 恒为包围盒（兼容旧渲染与 L11）
      // v30：regionScope 透传——"shared"=旧共享区域链路（单区高亮），缺省=每卡自带（全 accent）
      occlusionJson: {
        rects: d.occlusion.rects,
        assetPath: d.occlusion.assetPath,
        shapes: d.occlusion.shapes ?? null,
        regionScope: d.occlusion.regionScope
      },
      contextPrefix: d.contextPrefix || null,
      // v35：library=资源库选图（图不在书中）只落 documentId+imageSource，无定位锚——复习端隐藏跳转；
      // engine=正文图片走 enrichedContextRef（imageAnchorRef 快照 → 图片所在章节/页可跳转）
      contextRef: occlusionSourceRef.current === "library"
        ? { ...(A().contextRef() || {}), imageSource: "library" as const }
        : A().contextRef(),
      sourceRef: buildSourceRef(d.sourceRef, A().labels.sourceTitle, A().labels.sourceAuthor),
      dateStamp: d.dateStamp || null,
      priority: d.prioritySuggestion ?? 50,
      tags: [],
      domain: d.domain ?? [],
      knowledgePointId: d.knowledgePointId || null,
      // v34（M12，§4.16）：同图多卡互为同源（D26 同一次选区确认/同一图片资产），结构性、与文本长度无关
      siblingKey: `img:${d.occlusion.assetPath}`,
      generatedBy: "ai"
    };
    const issues = lintCard({
      front: card.frontMarkdown,
      back: card.backMarkdown,
      cardType: card.cardType,
      occlusion: {
        assetPath: card.occlusionJson.assetPath,
        rects: card.occlusionJson.rects,
        shapes: card.occlusionJson.shapes
      },
      contextPrefix: card.contextPrefix,
      sourceRef: card.sourceRef,
      dateStamp: card.dateStamp,
      knowledgePointId: card.knowledgePointId
    });
    const created = await cardsApi.create(card);
    // D276（审计 #56）：lint 问题一次批量写（原逐条 addIssue = N 次 checkpoint）；载荷与顺序原样
    await cardsApi.addIssues(issues.map((issue) => ({ cardId: created.id, ...issue, source: "lint" })));
    setCardsPanel((p) =>
      p && p.drafts ? { ...p, accepted: new Set([...(p.accepted ?? []), draftIndex]) } : p
    );
    eventBus.emit("cards/changed");
    showToast(T("遮挡卡已接受，进 FSRS 队列"));
  }

  // ---------- 联网补充事件背景后重试制卡 ----------
  async function searchAndRetry(text: string) {
    setCardsPanel((p) => (p && p.kind === "cards" ? { ...p, searching: true } : p));
    try {
      const results = await (await import("./ai")).aiGateway.websearch(text.slice(0, 120));
      const webContext = results
        .map((r, i) => `[${i + 1}] ${r.title}\n${r.snippet}`)
        .join("\n\n");
      if (!webContext) {
        setCardsPanel((p) => (p && p.kind === "cards" ? { ...p, searching: false, error: T("未检索到相关背景，建议手动补充来源后再制卡。") } : p));
        return;
      }
      await runAICards(text, webContext, "auto", { attachment: cardsPanel?.attachment });
    } catch (err) {
      setCardsPanel((p) =>
        p && p.kind === "cards"
          ? { ...p, searching: false, error: err instanceof Error ? err.message : String(err) }
          : p
      );
    }
  }

  // ---------- v16 递进补卡：知识点「后续可补」注记 → 询问 AI / 直接制卡 ----------
  const explorationSeqRef = useRef(0);

  function patchExploration(explId: number, patch: Partial<NonNullable<AiPanelState["explorations"]>[number]>) {
    setCardsPanel((p) =>
      p ? { ...p, explorations: (p.explorations ?? []).map((e) => (e.id === explId ? { ...e, ...patch } : e)) } : p
    );
  }

  // 询问 AI 相关内容：解释追加在面板最下方，解释末尾带「直接制卡」
  async function runExploration(item: string, kpTitle: string, srcKey?: string) {
    if (!cardsPanel) return;
    const explId = ++explorationSeqRef.current;
    const question = `就这段文字中的知识点「${kpTitle}」，请解释与「${item}」直接相关的具体内容：若是原因/例子/联系类方向，给出可直接用于制卡的实质内容；若是某个出处、概念或典故，请解释它本身并说明与本段文字的联系。`;
    setCardsPanel((p) =>
      p
        ? {
            ...p,
            explorations: [
              ...(p.explorations ?? []),
              { id: explId, item, kpTitle, question, srcKey, answer: "", running: true, startedAt: Date.now(), thinking: 0 }
            ]
          }
        : p
    );
    try {
      const imagesOn = (await settingsStore.get<boolean>("app", "genuiImages", true).catch(() => true)) !== false;
      const ctx = cardsPanel.text;
      const answer = await cardGenerator.explain(
        cardsPanel.text,
        // v49.135（D302）：复用制卡时采集的语境（来源 + 前后文）
        explainContextFor(cardsPanel.text, "cards"),
        question,
        (acc) => patchExploration(explId, { answer: acc }),
        (thinkChars) => patchExploration(explId, { thinking: thinkChars }),
        { presentation: { kinds: [], catalog: false, loadImages: () => pickImageCandidates(ctx, ""), imagesOn, persons: true } }
      );
      patchExploration(explId, { running: false, answer, startedAt: undefined, thinking: undefined });
    } catch (err) {
      patchExploration(explId, {
        running: false,
        startedAt: undefined,
        thinking: undefined,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  // ---------- D123：AI 解释页自由追问（线程独立于 aiPanel） ----------
  const askSeqRef = useRef(0);
  /** D299：最近一次「追问自动制卡」的追问原文（整批拒绝时回填 card-intent 改判；非自动触发为 null） */
  const autoCardsAskRef = useRef<string | null>(null);
  const threadRef = useRef<AskThreadItem[]>([]);
  threadRef.current = thread;
  function patchThread(id: number, patch: Partial<AskThreadItem>) {
    setThread((t) => t.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }
  async function runAsk(question: string) {
    const q = question.trim();
    if (!q) return;
    const id = ++askSeqRef.current;
    // 材料语境：当前面板的选文（图片挖空占位不算）；无面板＝纯自由对话
    const contextPanel = explainPanel ?? cardsPanel;
    const ctxText = contextPanel && !contextPanel.text.startsWith("[图片]") ? contextPanel.text : "";
    // 承接上文：最近两轮已完成问答（各截 500 字），避免追问脱离前文
    const hist = threadRef.current
      .filter((x) => x.answer && !x.running)
      .slice(-2)
      .map((x) => `问：${x.q}\n答：${flattenNuiFences(x.answer || "").slice(0, 500)}`)
      .join("\n\n");
    const fullQ = hist ? `（此前对话，供承接上文）\n${hist}\n\n现在的问题：${q}` : q;
    wakeDock();
    setExplainOpen(true); // D144 §4.3：追问发送（composer/chips）→ 解释板块自动展开
    const groundSource = [ctxText, q].filter(Boolean).join("\n");
    setThread((t) => [...t, { id, q, src: [ctxText, hist].filter(Boolean).join("\n\n"), groundSource, answer: "", running: true, startedAt: Date.now(), thinking: 0 }]);
    try {
      // D299：制卡意图与呈现组件并行判断（意图仅弱信号时才多一次 LLM 判断；呈现恒本地）
      // 开关 app.genuiAutoCards（默认开）关闭时整段跳过——不判断、不多一次 LLM 调用
      const plan = await pickPresentation(ctxText, q);
      const intentP = readGenuiAutoCards().then((on) => (on ? decide(CARD_INTENT_SPEC, { text: q }) : null)).catch(() => null);
      const answer = await cardGenerator.explain(
        ctxText,
        // v49.135（D302）：有材料选文时带来源 + 前后文；纯自由对话只带来源
        ctxText ? explainContextFor(ctxText) : { title: A().labels.sourceTitle || A().labels.title, author: A().labels.sourceAuthor, section: A().labels.section },
        fullQ,
        (acc) => patchThread(id, { answer: acc }),
        (thinkChars) => patchThread(id, { thinking: thinkChars }),
        { presentation: plan, onPending: (pendingParts) => patchThread(id, { pendingParts }) }
      );
      patchThread(id, { running: false, answer, startedAt: undefined, thinking: undefined, pendingParts: undefined });
      // D299：「顺便帮我制卡」——高置信自动走 AI 制卡（产出仍是待勾选确认的制卡建议，不直接入库）
      const intent = await intentP;
      // 轮次守卫：判断最长要等一次 LLM 往返，期间用户可能已发下一条追问 / 归档了解释——只认最新一轮
      if (id === askSeqRef.current && intent && intent.action === "auto" && yes(intent.answers.wants_cards)) {
        const material = [ctxText, flattenNuiFences(answer)].filter(Boolean).join("\n\n");
        void runAICards(material, undefined, "auto", { focus: "只对讲解中最值得长期记忆的内容制卡（宁少勿滥）" });
        autoCardsAskRef.current = q; // runAICards 同步段已复位该标记，此处再标为「自动触发」
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      patchThread(id, {
        running: false,
        startedAt: undefined,
        thinking: undefined,
        error: msg.includes("API Key") ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。") : msg
      });
    }
  }
  function clearThread() {
    setThread([]);
  }
  // v48.104（D149 ④）：「就此制卡」转场——当前解释面板有已完成的答案则归档为追问线程一条
  //（原文为问、解读全文为答），随后解释板块自动收起到底；跳转 AI 制卡页签后把手仍在场、
  // 解释内容可再展开（修复「就此制卡后解释面板消失且无法再打开」）。无线程内容可归档时也收起。
  function archiveExplainToThread() {
    setExplainOpen(false);
  }

  // 直接制卡：以原选文为材料 +「本次制卡重点」指令 + 已有卡清单（防重复），
  // 生成 1-3 张补充卡追加到卡片清单末尾；contextRef 沿用同一次选区锚点（跳转原文同一位置）
  async function runFollowUpCards(item: string, kpTitle: string, hint?: string) {
    const panel = cardsPanel;
    if (!panel || !panel.drafts) return;
    if ((panel.followUpBusy ?? []).includes(item)) return;
    setCardsPanel((p) =>
      p
        ? {
            ...p,
            followUpBusy: [...(p.followUpBusy ?? []), item],
            followUpStarted: { ...(p.followUpStarted ?? {}), [item]: Date.now() },
            followUpErrors: { ...(p.followUpErrors ?? {}), [item]: "" }
          }
        : p
    );
    try {
      const focus = [
        `这是对同一段材料的补充制卡。知识点「${kpTitle}」的补充方向：「${item}」。`,
        "请只产 1-3 张该方向的补充卡，禁止与已有卡重复或换皮。",
        hint ? `可参考以下解释作为卡面素材（提炼为短答案，禁止照抄长句）：\n${hint.slice(0, 400)}` : ""
      ]
        .filter(Boolean)
        .join("\n");
      const cap = aiCtxRef.current && aiCtxRef.current.text === panel.text ? aiCtxRef.current : null;
      const relatedCards = await buildRelatedCardsContext(panel.text);
      const { result } = await cardGenerator.generateCards(
        panel.text,
        {
          title: A().labels.sourceTitle,
          author: A().labels.sourceAuthor,
          section: A().labels.section,
          sectionPath: cap?.sectionPath,
          surrounding: cap?.surrounding ?? null,
          relatedCards,
          documentId: A().sourceContext().documentId ?? null,
          existingCards: panel.drafts
            .map((d) => d.front || d.cloze || "")
            .filter(Boolean)
            .slice(0, 10),
          focus
        },
        "card-generation"
      );
      setCardsPanel((p) => {
        if (!p || !p.drafts || panelRunKey(p) !== panelRunKey(panel)) return p; // 期间已换成另一批候选
        const start = p.drafts.length;
        const supplemental = new Set(p.supplemental ?? []);
        for (let k = 0; k < result.cards.length; k++) supplemental.add(start + k);
        return {
          ...p,
          drafts: [...p.drafts, ...result.cards],
          supplemental,
          followUpBusy: (p.followUpBusy ?? []).filter((x) => x !== item),
          followUpStarted: { ...(p.followUpStarted ?? {}), [item]: undefined }
        } as typeof p;
      });
      showToast(T("补充卡已生成，请确认后接受"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setCardsPanel((p) =>
        p
          ? {
              ...p,
              followUpBusy: (p.followUpBusy ?? []).filter((x) => x !== item),
              followUpStarted: { ...(p.followUpStarted ?? {}), [item]: undefined },
              followUpErrors: { ...(p.followUpErrors ?? {}), [item]: msg }
            }
          : p
      );
    }
  }

  async function acceptDraft(draft: CardDraft, draftIndex: number, edited?: Partial<CardDraft>) {
    if (cardsPanel?.accepted?.has(draftIndex)) return; // 防重复入队
    const lock = `${panelRunKey(cardsPanel)}#${draftIndex}`;
    if (acceptingRef.current.has(lock)) return;
    acceptingRef.current.add(lock);
    try {
      await acceptDraftOnce(draft, draftIndex, edited);
    } finally {
      acceptingRef.current.delete(lock);
    }
  }

  async function acceptDraftOnce(draft: CardDraft, draftIndex: number, edited?: Partial<CardDraft>) {
    const run = panelRunKey(cardsPanel);
    const localText = cardsPanel?.localTitle ? cardsPanel.text : null;
    const d = { ...draft, ...edited };
    // v48.60（D101 §1.4④）：批注标签继承——草稿无标签时并入来源摘录的批注标签（用户事后可改）；
    // v48.63（D107）：标签总开关关闭时不继承（AI 卡不带标签落库）
    if (tagsEnabled && (!d.tags || d.tags.length === 0)) {
      const inherited = await inheritedExtractTags();
      if (inherited.length) d.tags = inherited;
    }
    // v30：建卡逻辑抽至 createAcceptedCard（与复习对比卡确认框共用）；per-blank 多空草稿在其内拆成每空一张
    // v34（M12）：sourceText 参与短材料锚点键的长度门控——同一句短材料的多角度卡同日只放行一张
    // v41（K2-A，D38）：genBatchId 落库 → 簇键 batch:<id>:<kp>，接受后后台顺带 AI 抽取归一
    const expandedCount = expandClozeDraft(d).length;
    const mmNodeId = cardsPanel?.mindmapNodeId;
    await createAcceptedCard(d, {
      sourceTitle: A().labels.sourceTitle,
      sourceAuthor: A().labels.sourceAuthor,
      contextRef: mmNodeId ? { ...(A().contextRef() || {}), mindmapNodeId: mmNodeId } : A().contextRef(),
      sourceText: cardsPanel?.text ?? null,
      genBatchId: cardsPanel?.batchId ?? null,
      // v49.241 / D414：机械词典四卡草稿携带的词典快照随卡落库（听音按钮 / 自动发音等既有分流）
      dictJson: d.dictJson ?? undefined,
      // v48（M15，D41-⑥）：同一导图节点产出的多卡同日只放行一张（M12 同源延后语义）
      siblingKey: mmNodeId ? `act:mindmap-${mmNodeId}` : d.siblingKey
    });
    if (localText !== null && localAcceptedRef.current.text === localText) localAcceptedRef.current.keys.add(draftKey(draft));
    // 入库期间候选可能已换成另一批，序号不能标到新的一批上
    setCardsPanel((p) =>
      p && p.drafts && panelRunKey(p) === run
        ? { ...p, accepted: new Set([...(p.accepted ?? []), draftIndex]) }
        : p
    );
    eventBus.emit("cards/changed");
    showToast(expandedCount > 1 ? T("已接受，分答拆为 {n} 张卡进 FSRS 队列", { n: expandedCount }) : T("已接受，进 FSRS 队列"));
  }

  async function saveGenuiImage(block: ImageBlock, resolved: ImageResolveResult): Promise<string | null> {
    const ownerKey = A().ownerKey() || "workbench-assets";
    if (!resolved.src || !window.genuiImageAPI?.toAsset) return null;
    const saved = await window.genuiImageAPI.toAsset({ src: resolved.src, ownerKey, subject: block.subject });
    return saved && "assetPath" in saved && /^bookasset:\/\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/.test(saved.assetPath) ? saved.assetPath : null;
  }

  async function genuiImageMarkdown(block: ImageBlock, resolved: ImageResolveResult) {
    const assetPath = await saveGenuiImage(block, resolved);
    if (!assetPath) throw new Error(T("图片保存失败"));
    return imageBlockToMarkdown(block, resolved, assetPath);
  }

  async function rejectAllDrafts() {
    // D299 改判回填：追问自动触发的制卡建议被整批拒绝＝该次「制卡意图」判断有误（只回填日志，不改行为）
    if (autoCardsAskRef.current) {
      recordDecisionOverride("card-intent", autoCardsAskRef.current, { wants_cards: false });
      autoCardsAskRef.current = null;
    }
    if (cardsPanel?.batchId) await cardsApi.setBatchStatus(cardsPanel.batchId, "rejected");
    setCardsPanel(null);
  }

  // ---------- AI 解释（Phase 12；v48.51/D91 解读方式三态 + 本地路由） ----------
  /**
   * v48.51（D91 §5.3 点击行为契约）：点击即执行（无条件）；方式解析 = 显式选择 > auto=本地路由器
   * （`routeExplainMode`，纯前端零请求）。`modeOverride` 供切换器「切换即重跑」（answer 清空重建，
   * 流数据按 requestId 配对不串扰；v48.74（D118 §3③）起面板写路径另有轮次序号守卫——requestId 只保证
   * 流数据不混线，不防旧流终态覆盖新面板）；材料语言取书籍语言标记（缺省时由模型自检并在标记中报告）。
   */
  // D299：解释回答的呈现计划（判断层；当前本地规则、零网络）。本地选中的组件给完整示例并标为优先；
  // 组件目录始终附上、由模型逐条对照触发条件（多几百 token、零额外请求）；判断失败 → 只附目录
  async function pickImageCandidates(text: string, question: string): Promise<ImageCandidate[] & { enabled?: boolean }> {
    try {
      const api = window.genuiImageAPI;
      if (!api) return [];
      const { items, enabled } = await api.candidates(text.slice(0, 4000), question.slice(0, 1000));
      return Object.assign(items.slice(0, 5), { enabled: enabled !== false });
    } catch {
      return [];
    }
  }

  /** D451：只做很快的本地判断；配图候选要查全谱库，交给编排器在正文发出后再取 */
  async function pickPresentation(text: string, question: string, ste = false, native?: string[]): Promise<PresentationPlan> {
    const [langs, kinds, imagesOn] = await Promise.all([
      native ?? readNativeLangs(),
      decide(PRESENTATION_SPEC, { text: text.slice(0, 4000), fields: { question } }, { localOnly: true }).then((res) => presentationKinds(res.answers, text, question, ste), () => []),
      ste ? false : settingsStore.get<boolean>("app", "genuiImages", true).catch(() => true)
    ]);
    // v49.250 / D423：外语句子必出「语句拆解」（简明解读不出）
    const parse = !ste && shouldParse(text, question, langs);
    const outLang = parse ? plainLangName((await import("./steProfiles")).steOutputLangName()) : undefined;
    return { kinds, catalog: true, imagesOn: imagesOn !== false, loadImages: () => pickImageCandidates(text, question), parse, outLang, persons: true };
  }

  /** D454：设置里开了「由 AI 安排解释内容」才编排，否则按 D452 判断类型。
   *  D453：单个生僻字、外语单词、外语语句用固定版式；其余交给 AI 编排，本地初判只在编排失败时用。
   *  D452 的 AI 类型判断留给不能编排的情况（用户改写过模板） */
  async function pickExplainType(text: string, native: string[], allowPlain: boolean): Promise<Pick<PresentationPlan, "type" | "visual" | "judge" | "compose">> {
    const foreign = !isForeignSpeakable(text, native) ? "" : shouldParse(text, "", native) ? "sentence" : "word";
    const head = text.slice(0, TYPE_TEXT_MAX);
    const surrounding = explainContextFor(text).surrounding;
    const input = { text: head, fields: { foreign, surrounding: surrounding ? `${surrounding.before.slice(-300)}⟦选文⟧${surrounding.after.slice(0, 300)}` : "" } };
    const read = (answers: DecisionAnswers) => {
      const v = answers.type?.value;
      const type: ExplainType = isExplainType(v) ? v : "general";
      return { type: type === "plain" && !allowPlain ? ("general" as const) : type, visual: visualOf(answers.visual?.value) };
    };
    const local = EXPLAIN_TYPE_SPEC.local(input);
    const guess = read(local);
    const [onDevice, outline] = await Promise.all([aiGateway.getConfig().then((c) => c?.preset === "local", () => true), readExplainOutline()]);
    const sure = (local.type?.confidence ?? 0) >= CERTAIN;
    if (onDevice || (sure && (!outline || FIXED_TYPES.has(guess.type)))) {
      void decide(EXPLAIN_TYPE_SPEC, input, { localOnly: true }).catch(() => undefined); // 留痕，供改判回填
      return guess;
    }
    const judge = () => (sure ? Promise.resolve(guess) : decide(EXPLAIN_TYPE_SPEC, input, { timeoutMs: TYPE_TIMEOUT_MS }).then((r) => read(isExplainType(r.answers.type?.value) ? r.answers : local), () => guess));
    return outline ? { ...guess, compose: { allowPlain, judge } } : { ...guess, judge: judge() };
  }

  /** D453：手动选的类型＝侧重方向，仍由 AI 编排；需求明确的几种与本地模型用固定版式 */
  async function focusOn(type: ExplainType): Promise<Pick<PresentationPlan, "type" | "compose">> {
    if (!(await readExplainOutline())) return { type };
    const onDevice = await aiGateway.getConfig().then((c) => c?.preset === "local", () => true);
    return onDevice || FIXED_TYPES.has(type) ? { type } : { type, compose: { focus: type } };
  }

  async function runExplain(text: string, question: string | null, modeOverride?: ExplainModePref, typeOverride?: ExplainType) {
    const pref: ExplainModePref = modeOverride ?? explainModeRef.current;
    // v48.74（D118 §3③）：新一轮开始——取消旧流；此后仅本轮 seq 的回调/终态可写面板
    const seq = beginAIRun("explain");
    setThread([]); // D123：新一轮解释＝新语境，旧追问线程退场
    // D450：面板先出现，再做本地准备（配图候选要查全谱库）
    setExplainPanel({
      kind: "explain",
      text,
      explainMode: pref,
      answer: question ? undefined : "",
      groundSource: [text, question ?? ""].filter(Boolean).join("\n"),
      running: true,
      startedAt: Date.now(),
      thinking: 0
    });
    setExplainOpen(true); // D144 §4.3：发送/重跑/外部触发（actAIExplain、FreeSource 解释等）→ 解释板块自动展开
    const native = await readNativeLangs();
    // v49.250 / D423：「自动」下外语材料走普通解释（简明解读没有语句拆解）；手动选定的方式不变
    // D452：没有追问时按内容类型决定；手动选的类型优先，「简明解读」＝长难句
    const picked: Pick<PresentationPlan, "type" | "visual" | "judge" | "compose"> = question ? {} : typeOverride ? await focusOn(typeOverride) : pref === "ste" ? { type: "plain" } : await pickExplainType(text, native, pref === "auto");
    const ste = question ? (pref === "auto" ? routeExplainMode(text) === "ste" && !isForeignSpeakable(text, native) : pref === "ste") : picked.type === "plain" && !picked.compose && !picked.judge;
    const setType = (type: ExplainType, judging = false, composed = false) => {
      if (seq !== aiRunSeq.current.explain) return;
      setExplainPanel((p) => (p && p.kind === "explain" ? { ...p, explainType: { type, auto: !typeOverride && pref !== "ste", judging, composed } } : p));
    };
    if (picked.type) setType(picked.type, !!picked.compose || !!picked.judge, !!picked.compose);
    // D299 第三轮：简明解读同样带组件（初衷是帮助理解）；判断过程不在界面展示（留痕在 decision_log）
    const base = await pickPresentation(text, question ?? "", ste, native);
    const parse = question ? base.parse : picked.type === "sentence";
    const plan: PresentationPlan = { ...base, ...picked, parse, outLang: parse ? base.outLang ?? plainLangName((await import("./steProfiles")).steOutputLangName()) : undefined };
    if (seq !== aiRunSeq.current.explain) return;
    try {
      const answer = await cardGenerator.explain(
        text,
        explainContextFor(text),
        question,
        (acc) => {
          if (seq !== aiRunSeq.current.explain) return;
          setExplainPanel((p) => (p && p.kind === "explain" ? { ...p, answer: acc, running: true } : p));
        },
        (thinkChars) => {
          if (seq !== aiRunSeq.current.explain) return;
          setExplainPanel((p) => (p && p.kind === "explain" ? { ...p, thinking: thinkChars } : p));
        },
        {
          ...(ste ? { mode: "ste" as const } : {}),
          matLang: bookLangRef.current || "",
          presentation: plan,
          onType: (type) => setType(type),
          onComposed: () => picked.type && setType(picked.type, false, true),
          onPending: (pendingParts) => {
            if (seq !== aiRunSeq.current.explain) return;
            setExplainPanel((p) => (p && p.kind === "explain" ? { ...p, pendingParts } : p));
          }
        },
        registerAICancel("explain", seq)
      );
      if (seq !== aiRunSeq.current.explain) return;
      setExplainPanel((p) => p && p.kind === "explain" ? { ...p, answer, running: false, startedAt: undefined, thinking: undefined, pendingParts: undefined } : p);
    } catch (err) {
      if (seq !== aiRunSeq.current.explain) return;
      const msg = err instanceof Error ? err.message : String(err);
      setExplainPanel((p) => ({
        kind: "explain",
        text,
        explainMode: pref,
        explainType: p?.explainType,
        running: false,
        startedAt: undefined,
        thinking: undefined,
        error:
          msg.includes("API Key")
            ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。")
            : msg
      }));
    }
  }

  /** D452：用户改内容类型 → 立即按新类型重做；"auto"＝重新判断。改判记入判断日志 */
  function changeExplainType(t: ExplainType | "auto") {
    const p = explainPanel;
    if (!p || p.kind !== "explain") return;
    if (t === "auto") return void runExplain(p.text, null, explainModeRef.current === "ste" ? "auto" : undefined);
    if (p.explainType?.auto && !p.explainType.composed && p.explainType.type !== t) recordDecisionOverride(EXPLAIN_TYPE_SPEC.id, p.text.slice(0, TYPE_TEXT_MAX), { type: t });
    void runExplain(p.text, null, undefined, t);
  }

  /**
   * v48.51（D91 §5.3.1/§5.2）：解读方式切换（三态，显式选择会话内记忆）。
   * 解释面板在场时切换即重跑（清空答案按新方式重发，与现有追问同一交互语法）。
   */
  function changeExplainMode(m: ExplainModePref) {
    setExplainMode(m);
    explainModeRef.current = m;
    const p = explainPanel;
    if (p && p.kind === "explain") void runExplain(p.text, null, m);
  }

  // ---------- v48.101（D146）：手动制卡「带入 AI 回答」生成链 ----------
  // 无既有回答时按制卡规则对正面问题直答（cardGenerator.answerForCard），流式 acc 经 onDelta
  // 由宿主写入背面字段（ManualFormHandle.setBackValue）；材料引用 manualQuote 作参考语境。
  // 并发门：生成中再点忽略；失败 showToast（AI 未配置＝既有指引文案）。不接 beginAIRun 面板链
  // （不落解释面板、无「停止」钮——输出短，取消需求低，登记于 D146）。
  const [manualAnswerBusy, setManualAnswerBusy] = useState(false);
  const manualAnswerBusyRef = useRef(false);
  async function generateManualAnswer(question: string, onDelta: (acc: string) => void) {
    const q = question.trim();
    if (!q || manualAnswerBusyRef.current) return;
    manualAnswerBusyRef.current = true;
    setManualAnswerBusy(true);
    try {
      await cardGenerator.answerForCard(q, manualQuote ?? undefined, onDelta);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(msg.includes("API Key") ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。") : T("AI 生成答案失败：{msg}", { msg }));
    } finally {
      manualAnswerBusyRef.current = false;
      setManualAnswerBusy(false);
    }
  }

  // ---------- 摘录 ----------
  /**
   * v48.23（D61 §6.8-11）：多段不相邻选择时把原始 spans 一并交给工作流——主进程按 spans 优先
   * 装配 content_markdown 与 quote_range_json（一条批注、多段区间、多组矩形）。
   * 只在**真多段（≥2）**时传：单段路径保持既有载荷逐字节不变。
   */
  async function handleExtract(text: string, spans?: ExtractSpan[], opts?: { parentRange?: Array<{ start: number; end: number }> }) {
    await writeExtract(text, spans, opts);
  }

  /** 摘录/高亮落库的公共装配（kind 分族 + 批注色 + 批注文字；四条落库分支的唯一实现面） */
  async function writeExtract(
    text: string,
    spans?: ExtractSpan[],
    opts?: {
      kind?: "highlight" | "extract";
      color?: string | null;
      comment?: string | null;
      /** 多段累计的偏移区间（v48.38 / D78）：≥2 段才写入 contextRef.parentRange（单段路径逐字节不变） */
      parentRange?: Array<{ start: number; end: number }>;
    }
  ) {
    const { readingWorkflow } = await import("./readingWorkflow");
    // 需求2：摘录同样记录选区锚点（跳转原文用）
    A().rememberAnchor(text);
    const ctx = A().contextRef();
    const multi = spans && spans.length >= 2 ? spans : undefined;
    // v48.24 批3（§4 写入侧）：**根摘录**额外落 `sourceAnchor`（三条腿的容器形态）——文中留痕据此重画。
    // 子摘录（contextRef.extractId）锚在父卡文本里（parentRange），不写源锚。
    const sc = A().sourceContext();
    const sourceAnchor = sc.extractId ? null : A().buildSourceAnchor(text);
    const ctxWithAnchor = sourceAnchor ? { ...(ctx || {}), sourceAnchor } : ctx;
    // 多段落库锚（v48.38 / D78）：累计的偏移区间 ≥2 段才挂——单段/无累计路径 contextRef 逐字节不变
    const ctxWithRanges =
      opts?.parentRange && opts.parentRange.length >= 2 ? { ...ctxWithAnchor, parentRange: opts.parentRange } : ctxWithAnchor;
    const extra = {
      ...(opts?.kind ? { kind: opts.kind } : {}),
      ...(opts?.color ? { annotationColor: opts.color } : {}),
      ...(opts?.comment ? { comment: opts.comment } : {})
    };
    // v48.40（D80）：宿主给定的落库父级**优先**——摘录页「摘录」动作与点色（createAnnotation）同规，
    // 恒挂当前卡（§3.4）。此前只认 sourceContext 两字段：contextRef 为 NULL 的老卡两字段皆空
    // ⇒ 静默不落库但 toast 照弹（用户实测「摘录了却在卡片页找不到」）；有 documentId 的卡则错挂源文档。
    // parentRange 以动作显式入参为准（actExtractSelection 先清选区后落库，annotateParent 闭包里的 faceSel 已为 null）。
    let created = false;
    const parent = A().annotateParent?.();
    if (parent) {
      const patched = {
        ...(ctxWithAnchor || {}),
        ...(parent.contextRefPatch || {}),
        ...(opts?.parentRange && opts.parentRange.length >= 2 ? { parentRange: opts.parentRange } : {})
      };
      await readingWorkflow.create({
        parentType: parent.parentType,
        parentId: parent.parentId,
        documentId: parent.documentId,
        contentMarkdown: text,
        contextRef: patched,
        spans: multi,
        ...extra
      });
      created = true;
    } else if (sc.extractId) {
      await readingWorkflow.create({
        parentType: "extract",
        parentId: sc.extractId,
        documentId: sc.documentId || "",
        contentMarkdown: text,
        contextRef: ctxWithRanges,
        spans: multi,
        ...extra
      });
      created = true;
    } else if (sc.documentId) {
      await readingWorkflow.create({
        parentType: "document",
        parentId: sc.documentId,
        documentId: sc.documentId,
        contentMarkdown: text,
        contextRef: ctxWithRanges,
        spans: multi,
        ...extra
      });
      created = true;
    }
    eventBus.emit("workflow/changed");
    showToast(created ? T("已摘录进学习队列") : T("此处没有可挂靠的来源，未创建摘录"));
  }

  /**
   * R38/R40 点色落库（v48.43/D83）：点色＝按**模式**（highlight＝纯批注不进队列；extract＝摘录+高亮进队列）
   * 与**形式**（highlight 底色 / underline 下划线，`annotation_type`）落库；批注文字随选区菜单的批注框
   * 一次带上（空串/缺省＝无批注），**不再自动弹编辑浮层**（编辑走栏内条目/文中标记点击）。
   * 「摘录」也可由工具栏按钮发起（writeExtract 路径）。返回新条目 id。
   */
  async function createAnnotation(
    text: string,
    spans: ExtractSpan[] | undefined,
    color: string,
    mode: "highlight" | "extract",
    form: "highlight" | "underline",
    comment?: string | null
  ): Promise<string | null> {
    // D248（T7）：批注/高亮动作（成功落库仍由主进程 tap 的 extract.created 记，这里只记用户选区动作）
    track("reader.selection_action", { num: text.length, props: { action: mode === "extract" ? "extract" : "highlight" } });
    const { readingWorkflow } = await import("./readingWorkflow");
    A().rememberAnchor(text);
    const ctx = A().contextRef();
    const multi = spans && spans.length >= 2 ? spans : undefined;
    const sc = A().sourceContext();
    const sourceAnchor = sc.extractId ? null : A().buildSourceAnchor(text);
    const ctxWithAnchor = sourceAnchor ? { ...(ctx || {}), sourceAnchor } : ctx;
    const payload = {
      contentMarkdown: text,
      contextRef: ctxWithAnchor,
      spans: multi,
      kind: mode,
      annotationColor: color,
      annotationType: form,
      ...(comment ? { comment } : {})
    };
    let created: { id: string } | null = null;
    // 宿主给定的落库父级优先（摘录页恒挂当前卡；规格 §3.4 表）
    const parent = A().annotateParent?.();
    if (parent) {
      const patched = parent.contextRefPatch ? { ...(ctxWithAnchor || {}), ...parent.contextRefPatch } : ctxWithAnchor;
      created = await readingWorkflow.create({
        parentType: parent.parentType,
        parentId: parent.parentId,
        documentId: parent.documentId,
        ...payload,
        contextRef: patched
      });
    } else if (sc.extractId) {
      created = await readingWorkflow.create({
        parentType: "extract",
        parentId: sc.extractId,
        documentId: sc.documentId || "",
        ...payload
      });
    } else if (sc.documentId) {
      created = await readingWorkflow.create({
        parentType: "document",
        parentId: sc.documentId,
        documentId: sc.documentId,
        ...payload
      });
    }
    eventBus.emit("workflow/changed");
    return created?.id ?? null;
  }

  // ---------- M4 快捷键动作（§9.1 M4：与下方选区菜单按钮完全同源） ----------
  /** 摘录页的动作：只摘录，不弹制卡/解释面板 */
  async function extractSelection(text: string, spans?: ExtractSpan[]) {
    const parentRange = A().selectionRanges?.() ?? null;
    A().clearSelection();
    await handleExtract(text, spans, parentRange && parentRange.length >= 2 ? { parentRange } : undefined);
  }
  /**
   * v48.52（D92 §3.4 全局制卡）：**去除选区依赖**——无选区＝空表单自由制卡（manualQuote 置空）；
   * 有选区＝quote 预填（既有语义保留）。两种路径都唤坞（自动展开 + 手动暂态占坞体）。
   */
  function actManualCard() {
    const text = A().selectionText();
    if (text) {
      A().rememberAnchor(text);
      // 带注音的选区：卡面预填 ruby 形式（复习时渲染为汉字上方的读音）
      setManualQuote(A().selectionRuby?.() || text);
    } else {
      setManualQuote(null);
    }
    setManualOpen(true);
    wakeDock();
    A().clearSelection();
    // v48.60（D101）：继承初值异步补入（表单打开后 chips 到位即可，不阻塞开坞）；
    // v48.63（D107）：标签总开关关闭时不预填
    setManualTagsInitial([]);
    if (tagsEnabled) {
      void inheritedExtractTags().then((tags) => {
        if (tags.length) setManualTagsInitial(tags);
      });
    }
  }
  function actAICards() {
    const t = A().selectionText();
    if (!t) return;
    A().rememberAnchor(t);
    // D121 §2.3：前后文与章节路径必须在 clearSelection 之前采集
    aiCtxRef.current = captureSelectionCtx(t);
    A().clearSelection();
    wakeDock();
    void runAICards(t, undefined, aiModeRef.current);
  }
  function actAIExplain() {
    const t = A().selectionText();
    if (!t) return;
    // v49.135（D302）：前后文与章节路径必须在 clearSelection 之前采集（同 actAICards）
    explainCtxRef.current = captureSelectionCtx(t);
    A().clearSelection();
    wakeDock();
    void runExplain(t, null);
  }
  function actExtractSelection() {
    const t = A().selectionText();
    if (!t) return;
    const spans = A().selectionSpans();
    // 多段落库锚先采后清（v48.38 / D78）：clearSelection 会重置累计，≥2 段才随落库写入 parentRange
    const parentRange = A().selectionRanges?.() ?? null;
    A().clearSelection();
    void handleExtract(t, spans, parentRange && parentRange.length >= 2 ? { parentRange } : undefined);
  }

  // ---------- M7 查词（v32，D31）：选中单词 → DictPanel（原文即显→Loading→填充/错误），在线绝不阻塞 ----------
  /** 原句上下文：markdown 全文定位选中词前后各 ~120 字（引擎书无 markdown 时用锚点文本兜底） */
  const lookupReadingRef = useRef<{ text: string; reading: string | null } | null>(null);
  const lookupPassageRef = useRef<{ raw: string; text: string; at: number } | null>(null);
  function sentenceContext(raw: string): { text: string; at: number | null } {
    const own = lookupPassageRef.current;
    if (own?.raw === raw) return own;
    const body = String(A().bodyText ?? "");
    const idx = body ? body.indexOf(raw) : -1;
    if (idx < 0) return { text: A().anchorText() || raw, at: null };
    const from = Math.max(0, idx - 400);
    return { text: body.slice(from, idx + raw.length + 400), at: idx - from };
  }
  async function runLookup(forceLocal = false, rawOverride?: string, readingArg?: string | null) {
    const raw = (rawOverride ?? A().selectionText() ?? "").trim();
    if (!raw) return;
    // 重试 / 切语言 / 改用本地仍沿用同一选区的注音读音
    if (readingArg !== undefined) lookupReadingRef.current = { text: raw, reading: readingArg };
    const knownReading = lookupReadingRef.current?.text === raw ? lookupReadingRef.current.reading : null;
    if (!rawOverride && !isVocabSelection(raw)) {
      showToast(T("所选过长，已走 AI 制卡更合适"));
      return;
    }
    const seq = ++dictSeqRef.current;
    const typed = dictTypedRef.current === raw;
    const loc = A().lookupLocator();
    const around = typed ? null : sentenceContext(raw);
    const reading = buildReadingContext({
      selectedText: raw,
      contextText: around?.text ?? "",
      contextOffset: around?.at,
      documentId: A().sourceContext().documentId ?? null,
      cfi: loc.cfi ?? null,
      pageIndex: loc.pageIndex ?? null,
      anchorText: A().anchorText() ?? raw.slice(0, 60),
    });
    const bookLanguage = bookLangRef.current || (typed && mostlyJapanese(A().loadedText?.() ?? A().bodyText ?? "") ? "ja" : "") || undefined;
    const lang = resolveLookupLanguage({ word: raw, sentence: reading.sentence, bookLanguage, manualHint: dictManualLangRef.current });
    const show = (state: Partial<DictPanelState>) => {
      if (seq === dictSeqRef.current) setDictPanel({ selectedText: raw, sentence: reading.sentence, lang, running: false, ...state });
    };
    setDictReading(reading);
    show({ running: true, error: null });
    // v38（D35）：语言路由信号一次备齐——手动切换 > 书籍语言 > 句中假名 > 字面正则，由 resolveLookupLanguage 组合
    const langOpts = {
      languageHint: dictManualLangRef.current ?? undefined,
      bookLanguage,
      sentence: reading.sentence,
      ...(knownReading ? { reading: knownReading } : {}),
    };
    try {
      // v48.80（D124 §11.5）：查词成功埋点——总开关在 IIFE 内判断，绝不阻塞结果显示，失败静默
      const trackLookup = (entry: DictionaryEntry | null | undefined) => {
        if (!entry || !adapter.itemId) return; // 仅阅读器中（有材料 id）且查到词条
        void (async () => {
          try {
            if (!(await learnerSettings.read()).enabled) return;
            await learnerApi.logEvent({
              kind: "dict_lookup",
              lang: String(entry.language || langOpts.bookLanguage || ""),
              libraryItemId: String(adapter.itemId),
              payload: {
                text: raw.slice(0, 64),
                sentence: (reading.sentence || "").slice(0, 400),
                offset: Math.max(0, (reading.sentence || "").indexOf(raw)),
              },
            });
          } catch {
            /* 埋点失败静默，不影响查词 */
          }
        })();
      };
      const { entry } = forceLocal ? await buildManager("local").lookup(raw, langOpts) : await lookupWord(raw, langOpts);
      show({ entry });
      trackLookup(entry);
    } catch (err) {
      show({ error: err instanceof Error ? err.message : String(err) });
    }
  }
  /** D441：不选文字直接打开查词面板 */
  // D456：全局查词快捷键——本页有选区时直接用本页的侧边词典（保留出处），没有则交给查词小窗
  const quickDictRef = useRef((): boolean => false);
  quickDictRef.current = () => {
    if (!A().selectionText()?.trim()) return false;
    actLookupWord();
    return true;
  };
  useEffect(() => registerQuickDictHost(() => quickDictRef.current()), []);
  function openDictPanel() {
    dictSeqRef.current++;
    dictTypedRef.current = "";
    setDictManualLangBoth(null);
    setDictReading(null);
    setDictPanel({ selectedText: "", sentence: "", running: false, autoFocus: true });
  }
  function closeDictPanel() {
    dictSeqRef.current++;
    setDictPanel(null);
  }
  /** D441：查词框输入的词。与之前的选区无关，先清掉，免得卡片挂到旧位置；语言沿用面板上的手动选择 */
  function lookupTyped(text: string) {
    const raw = text.normalize("NFKC").trim();
    if (!raw) return;
    if (!isVocabSelection(raw)) {
      showToast(T("仅支持单个单词或短语（最多 3 个词、30 字以内）"));
      return;
    }
    A().clearSelection();
    A().clearAnchor();
    A().clearKernelSelection?.();
    dictTypedRef.current = raw;
    void runLookup(false, raw, null);
  }
  function actLookupWord() {
    const t = A().selectionText();
    if (!t) return;
    // 注音读音：选区自带振り仮名 / ruby 时按读音兜底查词（furigana.ts）
    const ruby = A().selectionRuby?.() ?? null;
    const known = ruby ? rubyReading(ruby) : null;
    const passage = A().selectionPassage?.();
    lookupPassageRef.current = passage ? { raw: t.trim(), text: passage.text, at: passage.offset + (t.length - t.trimStart().length) } : null;
    A().rememberAnchor(t);
    A().clearSelection();
    setDictManualLangBoth(null); // v38（D35）：新选词重置手动语言
    dictTypedRef.current = "";
    void runLookup(false, t, known);
  }
  // v49.227 / D399：词典候选卡逐张接受；仍是 D18 独立快照卡，经 createAcceptedCard 入库（lint+S1 同 AI 链路）。
  // dictJson 随插入一次写入——cards:update 是全行 UPDATE，建卡后 partial update 曾把内容列清空（空白卡根因）。
  // 每张卡各自带 kind（听音/挖空等按钮入位由 CardFace 按它分流）；kinds=本次接受的一张形式。
  async function acceptVocabCard(entry: DictionaryEntry, ctx: ReadingContext, v: VocabDraft) {
    const dictJson = { providerId: entry.source, word: entry.word, normalizedWord: entry.normalizedWord, language: entry.language, audio: entry.audio ?? null, kind: v.kind, kinds: [v.kind], snapshotAt: Date.now() };
    const d: CardDraft = {
      cardType: v.cardType,
      contextPrefix: v.contextPrefix,
      domain: ["8"],
      front: v.front,
      back: v.back,
      cloze: v.cloze ?? null,
      answerSpec: v.answerSpec ?? null,
      example: v.example,
      sourceRef: A().labels.sourceTitle ? { title: A().labels.sourceTitle } : { title: T("词典:{source}", { source: entry.source }) },
      prioritySuggestion: 50,
      ruleNotes: ["R2", "R14", "R16"],
      warnings: [],
    };
    // v34（M12，§4.16）：同一词的四卡（D31 快照制）来自同一次查词 → 同锚点键互为同源，同日只放行一张；
    // sourceText=查词原词（恒 ≤ 阈值 → 必建键），同一词在同一位置重复制卡也会归入同组
    await createAcceptedCard(d, { sourceTitle: A().labels.sourceTitle ?? entry.source, sourceAuthor: A().labels.sourceAuthor, contextRef: A().contextRef(), dictJson, sourceText: ctx.selectedText || entry.word });
    eventBus.emit("cards/changed");
    showToast(T("已接受，进 FSRS 队列"));
  }

  // v49.241 / D414：朗读台选区「词典四卡」——本地词典优先（零网络即时），未收录回落既有查词设置（仍不经 AI）；
  // 复用词典四种卡型模板，作为候选草稿写入 cardsPanel（制卡台「AI 制卡」页签的既有候选列表）。
  async function makeVocabCards(rawText: string, opts?: { contextText?: string; language?: string }) {
    const raw = String(rawText ?? "").normalize("NFKC").trim();
    if (!raw) return;
    if (!isVocabSelection(raw)) throw new Error(T("仅支持单个单词或短语（最多 3 个词、30 字以内）"));
    const seq = ++localRunSeq.current;
    const loc = A().lookupLocator();
    const reading = buildReadingContext({
      selectedText: raw,
      contextText: opts?.contextText ?? "",
      documentId: A().sourceContext().documentId ?? null,
      cfi: loc.cfi ?? null,
      pageIndex: loc.pageIndex ?? null,
      anchorText: A().anchorText() ?? raw.slice(0, 60)
    });
    const langOpts = { languageHint: opts?.language || undefined, sentence: reading.sentence };
    let entry: DictionaryEntry;
    try {
      entry = (await buildManager("local").lookup(raw, langOpts)).entry;
    } catch {
      entry = (await lookupWord(raw, langOpts)).entry;
    }
    const sourceTitle = A().labels.sourceTitle || T("词典:{source}", { source: entry.source });
    const drafts = buildVocabCardDrafts(entry, reading, { sourceTitle });
    if (seq !== localRunSeq.current) return;
    beginAIRun("cards");
    setCardsPanel({
      kind: "cards",
      text: raw,
      running: false,
      drafts,
      accepted: new Set<number>(),
      blockReasons: [],
      kps: [],
      localVocab: true,
      startedAt: Date.now()
    });
  }

  /**
   * 写入本地候选：每次制卡都换成当前内容的候选，不与上一次的混在一起。
   * 同一原句里已经接受过的卡片仍标为已接受，回头再点同一个词不会重复入库。
   */
  function pushLocalDrafts(text: string, localTitle: string, drafts: CardDraft[]) {
    beginAIRun("cards"); // 仍在生成的 AI 候选不得随后覆盖这一批
    if (localAcceptedRef.current.text !== text) localAcceptedRef.current = { text, keys: new Set() };
    const done = localAcceptedRef.current.keys;
    setCardsPanel({
      kind: "cards",
      text,
      running: false,
      drafts,
      accepted: new Set(drafts.flatMap((d, i) => (done.has(draftKey(d)) ? [i] : []))),
      blockReasons: [],
      kps: [],
      localVocab: true,
      localTitle,
      startedAt: Date.now()
    });
  }

  /** v49.250 / D423：语句拆解 → 固定卡型候选（不经 AI）。词语的读音先查本地词典，查不到不阻塞 */
  async function makeParseCards(block: ParseBlock, picked: ParseItem[]) {
    if (!picked.length) return;
    const seq = ++localRunSeq.current;
    // D432：制卡前先按词典核对原形与读音，卡面不直接采用 AI 的写法
    const items = await (await import("./genui/parseVerify")).verifyParseItems(block, picked);
    const { buildParseDrafts, lookupForms } = await import("./genui/parseCards");
    const dict = new Map<string, DictionaryEntry>();
    const forms = lookupForms(block, items);
    if (forms.length) {
      await Promise.all(
        forms.map(async (form) => {
          try {
            dict.set(form, (await buildManager("local").lookup(form, { languageHint: block.lang, sentence: block.sentence })).entry);
          } catch {
            /* 未收录 / 未装词典：用拆解给出的读音，并在候选卡上提示未核对 */
          }
        })
      );
    }
    if (seq !== localRunSeq.current) return; // 核对期间又点了别的词：只保留最后一次
    pushLocalDrafts(block.sentence, T("语句拆解 · 本地生成（无需 AI）"), buildParseDrafts(block, items, { sourceTitle: A().labels.sourceTitle, dict }));
  }

  async function makeContrastCards(block: ParseBlock, item: ParseItem, detail: ParseDetail) {
    const seq = ++localRunSeq.current;
    const { buildContrastDrafts } = await import("./genui/parseCards");
    if (seq !== localRunSeq.current) return;
    pushLocalDrafts(block.sentence, T("语句拆解 · 本地生成（无需 AI）"), buildContrastDrafts(block, item, detail, { sourceTitle: A().labels.sourceTitle }));
  }

  /** v49.250 / D423：细讲一个条目（按需请求；结果由 ParseView 缓存） */
  async function explainPart(block: ParseBlock, item: ParseItem): Promise<ParseDetail> {
    const [{ detailMessages, parseDetailAnswer }, { aiGateway }, { steOutputLangName }] = await Promise.all([import("./genui/parseDetail"), import("./ai"), import("./steProfiles")]);
    try {
      const answer = await aiGateway.chat(detailMessages(block, item, steOutputLangName()), undefined, 0.2, undefined, undefined, "explain");
      const detail = parseDetailAnswer(answer, item);
      if (!detail) throw new Error(T("没有得到可用的细讲内容，请重试"));
      return detail;
    } catch (err) {
      throw aiSetupError(err);
    }
  }

  /** v49.282 / D455：补充讲解原句中所选的部分（结果由 ParseView 缓存） */
  async function explainPick(req: PickRequest, onStop: (stop: () => void) => void): Promise<PickResult> {
    const [{ runPick }, { aiGateway }, { steOutputLangName }] = await Promise.all([import("./genui/parsePick"), import("./ai"), import("./steProfiles")]);
    try {
      const got = await runPick(
        req,
        steOutputLangName(),
        (messages, escalate, onCancel) => aiGateway.chat(messages, undefined, 0.2, undefined, onCancel, "explain", { policy: "parse", escalate }),
        onStop
      );
      if (!got) throw new Error(T("没有得到可用的讲解，请重试"));
      return got;
    } catch (err) {
      throw aiSetupError(err);
    }
  }

  function aiSetupError(err: unknown): Error {
    const msg = err instanceof Error ? err.message : String(err);
    return new Error(msg.includes("API Key") ? T("AI 服务尚未配置：请先在 设置 → AI 服务 中选择服务、粘贴 API Key 并保存。") : msg);
  }

  // 制卡模式的按书记忆（settings.app.materialTypes）——与面板同源，宿主只读对齐
  const [aiMode, setAiMode] = useState<CardGenMode>("auto");
  const aiModeRef = useRef<CardGenMode>("auto");
  aiModeRef.current = aiMode;
  const materialKey = adapter.itemId || adapter.sourceContext().documentId || "";
  useEffect(() => {
    let cancelled = false;
    if (!materialKey) return;
    void (async () => {
      const { settingsStore } = await import("./settings");
      const map = await settingsStore.get<Record<string, CardGenMode>>("app", "materialTypes", {});
      if (!cancelled && map[materialKey]) setAiMode(map[materialKey]);
    })();
    return () => { cancelled = true; };
  }, [materialKey]);
  function changeAiMode(m: CardGenMode) {
    setAiMode(m);
    // D299 改判回填：AI 制卡页手动改材料类型＝对 material-type 判断的纠正（指纹对回同一份材料；只回填日志）
    const corrected = MODE_TO_MATERIAL[m];
    if (corrected && cardsPanel?.kind === "cards" && cardsPanel.text) recordDecisionOverride("material-type", cardsPanel.text, { material_type: corrected });
    if (materialKey) {
      void import("./settings").then(async ({ settingsStore }) => {
        const map = await settingsStore.get<Record<string, CardGenMode>>("app", "materialTypes", {});
        if (map[materialKey] === m) return;
        void settingsStore.set("app", "materialTypes", { ...map, [materialKey]: m });
      });
    }
  }

  /** 手动制卡浮层关闭/提交后的收尾（宿主清 contextRef 覆盖值并把引用文本复位） */
  function closeManual() {
    setManualQuote(null);
    setManualOpen(false);
    setManualImage(null);
    setManualSeq((n) => n + 1); // D123：制卡台里的表单常驻，靠换 key 清空
    A().onManualSettled?.();
  }

  return {
    // 面板与浮层状态（宿主渲染用）
    aiPanel,
    cardsPanel,
    explainPanel,
    setCardsPanel,
    manualOpen,
    manualImage,
    manualQuote,
    // D123：手动表单重置序号 / AI 解释页自由追问线程
    manualSeq,
    // D123 修订：制卡台「带入选区」——读取当前选区文字（无选区＝null）。
    // v48.102（D147）全界面取文口：先读 window 实时选区（摘录/复习/制卡台/书架等宿主 DOM 面
    // 即时生效——FreeWorkbenchHost 适配器恒空，快照口径在这些界面永远拿不到选区），
    // 空则回退适配器选区（EPUB/PDF 引擎选区在 iframe 里不进 window.getSelection，只有适配器有）。
    readSelectionText: () => {
      const live = (typeof window !== "undefined" ? window.getSelection()?.toString() : "") ?? "";
      const t = live.trim() || (A().selectionText() ?? "").trim();
      return t || null;
    },
    thread,
    runAsk,
    clearThread,
    archiveExplainToThread,
    // v48.101（D146）：「带入 AI 回答」生成链（流式写入背面，落点见 ManualFormHandle.setBackValue）
    generateManualAnswer,
    manualAnswerBusy,
    // v48.60（D101）：手动表单的标签初值（批注标签继承，可删）——宿主透传 ManualCardForm.initialTags
    manualTagsInitial,
    dictPanel,
    openDictPanel,
    closeDictPanel,
    lookupTyped,
    dictReading,
    dictManualLang,
    // v48.52（D92）：学习坞会话态（首次唤起后常驻挂载；收起≠关闭）
    dockEverOpened,
    dockOpen,
    // v48.100（D144 #3）：解释板块开态通道（内容到达自动展开；把手开合由宿主经 setExplainOpen）
    explainOpen,
    setExplainOpen,
    collapseDock,
    expandDock,
    toggleDock,
    setWindowPlacement: (isWindow: boolean) => {
      windowPlacementRef.current = isWindow;
    },
    // v48.51（D91）：解读方式三态（会话内记忆）与切换（面板在场时切换即重跑）
    explainMode,
    changeExplainMode,
    changeExplainType,
    // v48.74（D118 §3④）：生成中「停止」——取消当前在途 AI 请求（ai:abort）
    stopAIRun,
    // 面板回调
    acceptDraft,
    acceptOcclusionDraft,
    rejectAllDrafts,
    runExplain,
    runAICards,
    runOcclusionCards,
    searchAndRetry,
    runFollowUpCards,
    runExploration,
    acceptVocabCard,
    makeVocabCards,
    makeParseCards,
    makeContrastCards,
    explainPart,
    explainPick,
    runLookup,
    setDictManualLangBoth,
    changeAiMode,
    aiMode,
    // 选区动作（菜单与快捷键同源）
    actions: {
      // D248（T7）：选区动作只记「用户发起了什么」；落库成功仍由主进程 tap 记
      manual: () => { track("reader.selection_action", { props: { action: "card" } }); return actManualCard(); },
      aiCards: () => { track("reader.selection_action", { props: { action: "card" } }); return actAICards(); },
      explain: () => { track("reader.selection_action", { props: { action: "explain" } }); return actAIExplain(); },
      extract: () => { track("reader.selection_action", { props: { action: "extract" } }); return actExtractSelection(); },
      extractSelection,
      lookup: () => { track("reader.selection_action", { props: { action: "dict" } }); return actLookupWord(); },
      occlusion: () => {
        track("reader.selection_action", { props: { action: "card" } });
        A().clearSelection();
        wakeDock();
        void runOcclusionCards();
      }
    },
    // 批注（R38/R40：点色落库 + 摘录/高亮共面）
    createAnnotation,
    /** 批注文字落库（Task 11 AnnotationEditor）：null ＝ 清空＝删除批注（条目保留） */
    saveAnnotationComment: async (id: string, comment: string | null) => {
      const { readingWorkflow } = await import("./readingWorkflow");
      await readingWorkflow.updateAnnotations(id, { comment: comment ?? null });
      eventBus.emit("workflow/changed");
    },
    /** 批注颜色落库 */
    saveAnnotationColor: async (id: string, color: string) => {
      const { readingWorkflow } = await import("./readingWorkflow");
      await readingWorkflow.updateAnnotations(id, { annotationColor: color });
      eventBus.emit("workflow/changed");
    },
    /** 标记形式落库（D266：底色 / 下划线，同一条改写 annotation_type） */
    saveAnnotationForm: async (id: string, form: "highlight" | "underline") => {
      const { readingWorkflow } = await import("./readingWorkflow");
      await readingWorkflow.updateAnnotations(id, { annotationType: form });
      eventBus.emit("workflow/changed");
    },
    /** 高亮升级为摘录（D266：同一条 kind=extract；调度字段不重写） */
    upgradeAnnotation: async (id: string) => {
      const { readingWorkflow } = await import("./readingWorkflow");
      await readingWorkflow.updateAnnotations(id, { kind: "extract" });
      eventBus.emit("workflow/changed");
    },
    /** 删除整条（高亮/摘录；UI 侧已含二次确认） */
    removeAnnotation: async (id: string) => {
      const { readingWorkflow } = await import("./readingWorkflow");
      await readingWorkflow.remove(id);
      eventBus.emit("workflow/changed");
    },
    writeExtract,
    // 浮层
    submitRegionCards,
    submitRegionManual,
    handleManualCard,
    // D98 手动图片挖空编辑器
    occlEditor,
    openOcclusionEditor,
    openDictImage,
    useOcclusionImageAsCard,
    startGenuiOcclusion,
    startWorkbenchCapture,
    closeOcclusionEditor,
    submitOcclusionEditor,
    runOcclusionSuggest,
    startManualWith: (text: string) => {
      setManualQuote(text);
      setManualOpen(true);
      wakeDock();
      // v48.60（D101）：继承初值异步补入（同 actManualCard）
      setManualTagsInitial([]);
      void inheritedExtractTags().then((tags) => {
        if (tags.length) setManualTagsInitial(tags);
      });
    },
    genuiImageMarkdown,
    saveSpeechClip: (src: string) => pinClip(src, A().ownerKey() || "workbench-assets"),
    closeManual
  };
}
