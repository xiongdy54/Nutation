// CardGeneratorProvider（文档§3.17）+ Cloze 解析 + CardLintEngine（§3.18/§8.4）
import { aiGateway, type ChatMessage } from "./ai";
import { formatRelatedCardLine, needsAttribution, normalizeQualifier, type CardQualifier } from "./disambiguateText";
// v48.77（D121）：纯函数集中在零依赖文件，便于 node 单测；此处再导出供渲染层统一从 cards 取
export { formatRelatedCardLine, needsAttribution, normalizeQualifier } from "./disambiguateText";
export type { CardQualifier, QualifierStance } from "./disambiguateText";
// v48.77（D121 §3.2）：辨析弹窗编辑落库的字段语义（纯函数，零依赖文件；ReviewView/DisambiguateModal 共用）
export { applyCardTextEdit } from "./disambiguateUi";
import { clampPct, normalizeShape, occlusionShapes, type OcclusionShape } from "./occlusion";
import { settingsStore } from "./settings";
import { extractAnswer, typedAnswerProblem, wrapAnswer, type AnswerSpec } from "./typedAnswer";
import { languageLabel } from "./dict";
import { mediaPreviewText } from "./media/mediaSegments";
// v49.8（D182）：AI 输出语言随界面语言（general explain 注入指令行；zh-CN 零变化）
import { getLocale } from "./i18n";
// v48.51（D91）：简明解读的 CLP pack 注入（回退链 + 格式化）
import { formatProfile, resolveProfile, steOutputLang, steOutputLangName } from "./steProfiles";
import { parseSteJson, renderSteMarkdown, renderStePartial, splitSentences, steLimitText, steLint, steNeedsRepair, steOutLangOf, steRepairPrompt, steScore, type SteLintContext } from "./steJson";
import { steExampleBlock, steExampleBlockV7 } from "./steExamples";
// v48.60（D101）：标签规范常量（L17 与 tags.ts 同源，禁第二份阈值）
import { TAG_MAX_DEPTH, TAG_MAX_LEN, TAG_MAX_PER_CARD, type TagVocabEntry } from "./tags";
import { decide, ans, type DecisionSpec } from "./decisions";
import { STE_BLOCKED_KINDS, presentationAppendix } from "./genui/prompt";
import { plainLangName } from "./genui/parseDetail";
import type { ExplainType } from "./explainTypes";
import type { PresentationPlan } from "./genui/prompt";
// v49.135（D302）：解释 / 制卡共用的语境包（来源行 + 前后文）
import { explainContextBlocks, explainGroundText, formatSourceLine, type ExplainContext } from "./explainContext";
export type { ExplainContext } from "./explainContext";
// v49.237 / D409：内联媒体令牌（AI 输出净化 + 落库统一固化）
import { stripAiMedia, matchMarkdownLinks, isAudioHref } from "./media/audioToken";
import { materializeMedia, mightNeedMaterialize, resolveMediaOwnerKey } from "./media/materialize";

declare global {
  interface Window {
    promptsAPI?: { get: (scope: string) => Promise<{ id: string; content: string; version?: number; situation_required?: number } | null>; list: () => Promise<unknown[]> };
    cardsAPI?: {
      create: (card: unknown) => Promise<{ id: string }>;
      update: (card: unknown) => Promise<boolean>;
      get: (id: string) => Promise<unknown>;
      /** v48.61（D103）：生成信息区只读 join（card + 批次 + 提示词 + card_issues） */
      genInfo?: (id: string) => Promise<unknown>;
      listDue: () => Promise<unknown[]>;
      todayQueue?: (now?: number) => Promise<unknown>;
      listAll: () => Promise<unknown[]>;
      /** C-18c：extractId → 已制卡数（主进程 SQL 聚合，替代渲染层 listAll 全量计数） */
      countByExtract?: () => Promise<Record<string, number>>;
      /** C-18c：带 knowledgePointId 的卡子集（KnowledgeManager 专用，形状同 listAll） */
      listWithKnowledgePoint?: () => Promise<unknown[]>;
      /** v48.67（D111 §6.8-6 数据通道）：主进程过滤 + 分页取数（meta/ids 轻量行集 + 行窗口按需取） */
      listMeta?: () => Promise<unknown>;
      queryIds?: (query: string) => Promise<unknown>;
      getWindow?: (ids: string[]) => Promise<unknown[]>;
      siblingGroup?: (key: string) => Promise<unknown[]>;
      deferredToday?: (now?: number) => Promise<unknown>;
      remove: (id: string) => Promise<boolean>;
      review: (cardId: string, fsrsState: unknown, rating: string, durationMs?: number, fsrsBefore?: unknown) => Promise<boolean>;
      lastUndoableReview: () => Promise<unknown>;
      undoReview: () => Promise<unknown>;
      persistNow: () => Promise<boolean>;
      skip: (cardId: string) => Promise<boolean>;
      setSuspended: (id: string, suspended: boolean, reason?: string) => Promise<boolean>;
      /** v48.22（D58 §6.8-6）：卡片批量（单事务；op = suspend|resume|postpone|delete；v48.60/D102 增 archive|restore） */
      batch: (op: string, ids: string[], payload?: unknown) => Promise<unknown>;
      /** v48.60（D101）：标签写入（items=[{id,tags[]}]，渲染层算好每卡终值） */
      setTags?: (items: Array<{ id: string; tags: string[] }>) => Promise<unknown>;
      /** v48.60（D101）：标签词表（cards.tags_json ∪ extracts.tag_json 派生） */
      listTags?: () => Promise<Array<{ display: string; cardCount: number; extractCount: number; lastUsedAt: number }>>;
      updateLeech: (id: string, patch: Record<string, unknown>) => Promise<boolean>;
      resolveLeech: (id: string, resolution: string, updates?: unknown) => Promise<boolean>;
      listLeech: () => Promise<unknown[]>;
    };
    issuesAPI?: {
      add: (issue: unknown) => Promise<{ id: string }>;
      /** v49.110（D276）：批量写——主进程单事务单 checkpoint；逐条结果 ({id}|false) 按入参顺序 */
      addMany?: (issues: unknown[]) => Promise<Array<{ id: string } | false>>;
      list: (cardId: string) => Promise<unknown[]>;
      resolve: (id: string) => Promise<boolean>;
    };
    batchesAPI?: {
      create: (batch: unknown) => Promise<{ id: string }>;
      setStatus: (id: string, status: string) => Promise<boolean>;
      /** v48.77（D121 §3.2）：批次行只读（辨析弹窗取 sourceText 作原文） */
      get?: (id: string) => Promise<{ sourceText?: string | null } | null>;
    };
    assetsAPI?: {
      pickOcclusionImage: (ownerKey: string) => Promise<{ itemId: string; filename: string; assetPath: string; dataUrl: string } | null>;
      /** D122 截图：截取当前窗口内视口矩形（CSS px）→ PNG dataURL；失败/越界返回 null */
      captureRegion?: (rect: { x: number; y: number; width: number; height: number }) => Promise<string | null>;
      /** D123 修订 3：整屏框选截图（制卡台「图片挖空」）；取消/失败 ⇒ null */
      captureScreen?: () => Promise<string | null>;
      /** v25：把渲染层已拿到的图片字节（如正文图片/选区裁剪）落盘入 assets 表 */
      saveImage: (
        ownerKey: string,
        ext: string,
        base64: string,
        kind?: string
      ) => Promise<{ itemId: string; filename: string; assetPath: string } | null>;
      /** v49.237 / D409：本地音频文件落盘（mp3|wav|ogg|m4a，≤10MB） */
      saveAudio?: (
        ownerKey: string,
        ext: string,
        base64: string,
        kind?: string
      ) => Promise<{ itemId: string; filename: string; assetPath: string } | { error: string } | null>;
      /** v49.237 / D409：远程 http(s) 媒体经主进程下载固化 */
      fetchRemote?: (ownerKey: string, url: string, kind?: string) => Promise<{ assetPath: string } | { error: string } | null>;
    };
    similarityAPI?: { find: (text: string, k?: number) => Promise<{ cardId: string; score: number; front: string }[]> };
  }
}

// ---------- Cloze：Anki 语法解析 ----------
export interface ClozeParse {
  ords: number[];
  render(hiddenOrd: number | number[] | null): string;
  /** v30（D27）：渲染并返回被遮 ord 的文本顺序（多空同答卡用于 […]↔ord 对位与答案排序） */
  renderDetail(hiddenOrds: number[] | null): { text: string; maskedOrds: number[] };
}

export function parseCloze(text: string): ClozeParse {
  // B-6（审计）：原正则缺 s 标志，`.` 不跨行 → 答案含换行的挖空**一个都匹配不到**：
  // ords 为空（L9 lint 也数不到空、不报警）、正面原样吐出 {{c1::答案}}（直接泄题）、背面为空串。
  const re = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
  const ords = new Set<number>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) ords.add(Number(m[1]));
  const normalize = (hiddenOrd: number | number[] | null): Set<number> | null => {
    if (hiddenOrd === null) return null;
    return new Set(Array.isArray(hiddenOrd) ? hiddenOrd : [hiddenOrd]);
  };
  const renderWith = (hiddenOrd: number | number[] | null) => {
    const mask = normalize(hiddenOrd);
    const maskedOrds: number[] = [];
    const out = text.replace(/\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g, (_s, ordStr, content, hint) => {
      const ord = Number(ordStr);
      // 正面一律完全遮蔽 […...]：hint 不上正面（hint 曾泄漏半个答案，用户反馈 #3）
      if (mask === null || !mask.has(ord)) return content;
      if (!maskedOrds.includes(ord)) maskedOrds.push(ord);
      return "[…]";
    });
    return { text: out, maskedOrds };
  };
  return {
    ords: [...ords].sort((a, b) => a - b),
    render(hiddenOrd) {
      return renderWith(hiddenOrd).text;
    },
    renderDetail(hiddenOrds) {
      return renderWith(hiddenOrds ?? []);
    }
  };
}

export function extractClozeAnswer(text: string, ord: number): string {
  // 注意：ord 内联进正则后没有 (\d+) 组——m[1]=content、m[2]=hint（与 parseCloze 的
  // replace 回调组序不同，后者多一个 (\d+) 组；v15 前错按 replace 组序取 m[2]/m[3]，
  // 导致无 hint 的 v3 卡背面恒为空串，违反「答案区只含挖空内容」契约）
  // B-6（审计）：同上补跨行；B-9（审计）：同卡重复 ord 时用非全局正则只取第一个，
  // 导致「被要求填两个空、却只看得到第一个空的答案」—— 第二个空的答案永久丢失。
  // 改为全局取全并按出现顺序拼接。
  const re = new RegExp(`\\{\\{c${ord}::([\\s\\S]*?)(?:::([\\s\\S]*?))?\\}\\}`, "g");
  // B-9（审计）：同卡重复 ord 时逐次取全，拼接返回，避免后来的空答案丢失。
  const parts: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) parts.push((m[1] ?? "") + (m[2] ? `（${m[2]}）` : ""));
  return parts.join(" / ");
}

/** v30（D27）多空同答卡：按传入 ord 序逐个取答案（每空一条，含 hint 拼回） */
export function extractClozeAnswers(text: string, ords: number[]): string[] {
  return ords.map((o) => extractClozeAnswer(text, o));
}

export function formatClozeAnswers(text: string, ords: number[]): string {
  const answers = extractClozeAnswers(text, ords);
  const numbers = "①②③④⑤⑥⑦⑧⑨⑩";
  return answers.length > 1 ? answers.map((answer, i) => `${numbers[i] ?? "·"} ${answer}`).join("　") : answers[0] ?? "";
}

/** v49.237 / D409 §2.3：选区 [start,end) 是否覆盖音频令牌或图片（ClozeField 挖空工具据此拒绝并提示「媒体不能被挖空」） */
export function selectionCoversMedia(text: string, start: number, end: number): boolean {
  if (end <= start) return false;
  for (const m of matchMarkdownLinks(text)) {
    if (!m.image && !isAudioHref(m.href)) continue;
    const s = m.index;
    const e = m.index + m.raw.length;
    if (start < e && end > s) return true;
  }
  return false;
}

/**
 * v30（D27）一卡多空的形态落地：
 * - together（缺省）：单卡同答，clozeOrds 留空（渲染端约定：空=遮全部 ord，且随编辑后的实际文本走）；
 * - per-blank：拆成每空一张独立卡（各自独立 FSRS 调度），每张 clozeOrds=[自己的 ord]——
 *   渲染时遮自己那空、其余空以原文显示，背面只给本空答案（用户钦定两形态）。
 * 非 cloze 草稿或单空卡一律原样返回（包一层保持调用方逻辑统一）。
 */
export function expandClozeDraft(d: CardDraft): CardDraft[] {
  if (d.cardType !== "cloze") return [d];
  const text = d.cloze || d.front || "";
  const ords = parseCloze(text).ords;
  if (d.clozeMode !== "per-blank" || ords.length <= 1) return [d];
  return ords.map((o, i) => ({ ...d, ord: i, clozeOrds: [o] }));
}

// ---------- CardGeneratorProvider ----------
export interface OcclusionRegion {
  ord: number;
  label: string;
  x: number; // 相对图片宽度的百分比 0-100
  y: number;
  w: number;
  h: number;
  /** v25：用户手绘形状（矩形/椭圆/多边形）；AI 识别的区域无此字段（等价矩形） */
  shape?: OcclusionShape;
}

export interface CardDraft {
  cardType: string;
  knowledgePointId?: string;
  contextPrefix?: string;
  domain?: string[];
  front: string;
  back: string;
  /** v49.239 / D412：AI 制卡附带的背面原声附件（朗读选区原声）；候选卡不显示，接受时落 cards.back_attachment_markdown */
  backAttachmentMarkdown?: string | null;
  /** v49.254 / D427：输入题的核对方式；接受时随卡落 cards.answer_spec_json */
  answerSpec?: AnswerSpec | null;
  /** v49.241 / D414：机械候选草稿携带的词典快照（朗读台「词典四卡」）；接受时随卡落 cards.dict_json */
  dictJson?: CardRecord["dictJson"];
  /** v49.250 / D423：机械候选草稿自带的同源键（语句拆解按学习点同源）；接受时作为显式键传入 */
  siblingKey?: string;
  cloze?: string | null;
  /** v30（D27）：一卡多空的考察形态——together=同答（一起回忆，缺省）；per-blank=分答（拆成每空一张卡） */
  clozeMode?: "together" | "per-blank" | null;
  /** v30（D27）：分答拆卡后本卡要遮蔽的 ord 集（同答卡留空=遮全部；落库进 cards.cloze_ords） */
  clozeOrds?: number[];
  example?: string | null;
  mnemonic?: string | null;
  // M1.1 图片挖空卡：图片遮挡区域（随 draft 带给确认面板，接受时落 occlusionJson）
  ord?: number;
  occlusion?: { assetPath: string; ord: number; rects: { x: number; y: number; w: number; h: number; ord: number }[]; shapes?: OcclusionShape[] | null; label?: string; regionScope?: string } | null;
  sourceRef?: { title?: string; author?: string; url?: string | null; page?: number | null } | null;
  dateStamp?: string | null;
  prioritySuggestion?: number;
  ruleNotes?: string[];
  warnings?: string[];
  // v46（M14-UM2，R20）：AI 引用的记忆行（逐字抄录）+ 本地子串校验结果（undefined=本卡未走记忆链路）
  memoryRef?: string | null;
  memoryRefValid?: boolean;
  // v48.60（D101）：用户标签（四入口写入；AI 草稿 v1 恒空——建议标签属批 F，须走 prompt-lab 闭环）
  tags?: string[];
  // v48.77（D121 §2.6，R21）：AI 自报的归属/限定（不入库，仅批次 result_json 留痕与确认面板标签）
  qualifier?: CardQualifier | null;
  // v49.138 / D305（R22，知识图谱 G4）：侧面与知识点归属。归属在草稿展示前由本地裁决解析（已有 / 新），
  // 接受卡片即确认：新知识点此刻才建；null＝用户取消归属（卡仍可接受，不进图谱）
  facet?: KgFacet | null;
  kpAttribution?: KpAttribution | null;
}

import { senseVerdict, quoteInSource, termMatchOf, kpLabelLint, normRel, formatCandidateLine, formatSenseExamples, type SenseRel, type DiscernReason, type KpLint, type SenseCandidate, type SenseExample } from "./kgSense";
export type KgFacet = "definition" | "why" | "example" | "contrast" | "relation";
const KG_FACETS: KgFacet[] = ["definition", "why", "example", "contrast", "relation"];
export interface KpAttribution {
  /** AI 输出的批内 id（kp1…） */
  key: string;
  label: string;
  definition: string | null;
  kind: "concept" | "principle" | "method" | "fact" | null;
  /** 本地裁决命中的已有知识点；null＝新 */
  kpId: string | null;
  kpLabel: string | null;
  /** v49.140 / D307：语义匹配档给出的最相近已有知识点（只提示，用户点了才改挂） */
  suggest?: { kpId: string; label: string } | null;
  /** v49.143 / D311：全谱节点（"Q123"）；null＝全谱里没有含义相同的 → 接受时建为私有节点 */
  atlasId?: string | null;
  /** 全谱节点的消歧短语（草稿标签悬停显示） */
  atlasGloss?: string | null;
  /** v49.149 / D318：与 atlasId 的对照类型；缺省（旧草稿）＝same */
  atlasRel?: SenseRel | null;
  /** 材料原术语（AI 输出 term；旧格式退回 label） */
  term?: string | null;
  /** 支撑定义的材料原句（已核验命中材料时才保留） */
  quote?: string | null;
  /** 粒度提示（只提示，不阻断） */
  lint?: KpLint[];
  /** 辨析卡：本地裁决为 discern 时给出；chosen＝用户已点选 */
  sense?: KpSense | null;
}

/** v49.149 / D318 辨析卡数据（设计 §3.4） */
export interface KpSense {
  aiRel: SenseRel | null;
  reasons: DiscernReason[];
  contrast: string | null;
  candidate: { id: string; label: string; gloss: string | null; def: string | null; matchedGloss: string | null };
  chosen?: SenseRel | "none" | null;
}

/** v49.143 / D311：全谱候选（本地字典召回，§6.2 第 1 步）；v49.149 / D318 增定义与命中方式 */
export interface AtlasCandidate extends SenseCandidate {
  gloss: string | null;
}

/** R22 归一：facet 封闭五值（非法 → null） */
export function normalizeFacet(v: unknown): KgFacet | null {
  return KG_FACETS.includes(v as KgFacet) ? (v as KgFacet) : null;
}

type KgBridge = {
  resolveAttribution(items: { key: string; label: string; atlasId?: string | null; atlasRel?: SenseRel | null }[]): Promise<{ key: string; label: string; kpId: string | null; kpLabel: string | null; suggest?: { kpId: string; label: string } | null }[]>;
  ensurePoint(p: { label: string; kpId?: string | null; definition?: string | null; kind?: string | null; sourceRef?: unknown; atlasId?: string | null; atlasRel?: SenseRel | null }): Promise<{ id: string; created: boolean }>;
  recentLabels(limit?: number, text?: string): Promise<string[]>;
  labelDefs?(labels: string[]): Promise<Record<string, string>>;
  senseExamples?(limit?: number): Promise<SenseExample[]>;
  atlasCandidates?(text: string, opts?: { limit?: number }): Promise<AtlasCandidate[]>;
  atlasSearch?(q: string, opts?: { limit?: number }): Promise<(AtlasCandidate & { exact?: boolean })[]>;
};
function kgBridge(): KgBridge | null {
  return ((window as unknown as { kgAPI?: KgBridge }).kgAPI) ?? null;
}

/**
 * R22 归属解析（设计稿 §4.2 第 2 步，草稿展示前）：knowledgePoints[].label → 本地裁决 → 挂到每张卡。
 * 语言词汇模式不做归属（Q6）；无 label 的旧格式输出静默跳过（退回既有簇键链路）。
 */
export async function attachKpAttribution(result: GenResult, mode: string, atlas?: Map<string, AtlasCandidate>, sourceText = ""): Promise<void> {
  for (const c of result.cards) c.facet = normalizeFacet((c as { facet?: unknown }).facet);
  if (mode === "card-vocab") return;
  const api = kgBridge();
  const kps = (result.knowledgePoints || []).filter((k) => k && typeof k.label === "string" && k.label.trim());
  if (!api || kps.length === 0) return;
  // v49.143 / D311：atlasId 只认本次注入的候选（越界＝AI 编造 → 作废，按「全谱里没有」处理）
  // D315 修订「核心库不是全谱」：AI 没抄回编号的知识点，再按材料术语走一遍全谱搜索（本地没有时会同时查在线），
  // 恰好一个「完全相同」命中才作为候选（尽力而为：并发 ≤4，任何错误吞掉）——是否等同交给 senseVerdict（D318）。
  const termOf = (k: GenResult["knowledgePoints"][number]) => String((typeof k.term === "string" && k.term.trim()) || k.label).trim();
  const fromMap = (k: GenResult["knowledgePoints"][number]): AtlasCandidate | null => {
    const raw = typeof k.atlasId === "string" ? k.atlasId.trim().toUpperCase() : "";
    return raw && atlas ? atlas.get(raw) ?? null : null;
  };
  const byName = new Map<string, AtlasCandidate>();
  {
    // AI 明确判为「都不是」（给了 atlasRel 字段且为 null）的不再回退搜索；旧格式（无 atlasRel 字段）照旧回退
    const todo = kps.filter((k) => !fromMap(k) && !("atlasRel" in k && k.atlasRel === null && "unsure" in k));
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const k = todo[next++];
        try {
          const r = (await api.atlasSearch?.(termOf(k).replace(/[《》]/g, "").trim(), { limit: 5 })) || [];
          const ex = r.filter((x) => x.exact);
          if (ex.length === 1) byName.set(String(k.id), ex[0]);
        } catch {
          /* 尽力而为 */
        }
      }
    };
    if (api.atlasSearch) await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
  }
  // v49.149 / D318：本地裁决——何时静默接受、何时出辨析卡（src/lib/kgSense.ts senseVerdict）
  const plans = kps.map((k) => {
    const mapped = fromMap(k);
    const cand = mapped ?? byName.get(String(k.id)) ?? null;
    const viaFallback = !mapped && !!cand;
    const term = termOf(k);
    // 旧格式（R22 v10，无 atlasRel 字段）给了编号＝含义完全相同
    const aiRel = viaFallback ? null : cand ? normRel(k.atlasRel) ?? ("atlasRel" in k ? null : "same") : null;
    // 旧格式（无 atlasRel 字段 / 自定义模板没有 quote）不因缺引句而降级（审查建议 5）
    const legacy = !("atlasRel" in k);
    const quoteOk = legacy || quoteInSource(k.quote, sourceText);
    const tm = cand ? termMatchOf(term, cand) : { termIsLabel: false, termMatchType: null };
    const hasCandidate = !!cand && (viaFallback || aiRel != null || k.unsure === true);
    const v = senseVerdict({ rel: aiRel, unsure: k.unsure === true, quoteOk, hasCandidate, viaFallback, ...tm });
    const candLabel = cand ? cand.zh || cand.en || cand.ja || cand.id : "";
    const label = v.rel === "same" && cand ? candLabel || term : v.mode === "discern" || v.rel ? term : String(k.label);
    return { k, cand, term, v, quoteOk, label, candLabel };
  });
  let resolved: Awaited<ReturnType<KgBridge["resolveAttribution"]>> = [];
  try {
    resolved = await api.resolveAttribution(plans.map((p) => ({ key: String(p.k.id), label: p.label, atlasId: p.v.rel && p.cand ? p.cand.id : null, atlasRel: p.v.rel && p.cand ? p.v.rel : null })));
  } catch {
    return; // 裁决失败：草稿照常展示，不带归属（不阻断制卡）
  }
  const byKey = new Map<string, KpAttribution>();
  plans.forEach((p, i) => {
    const r = resolved[i];
    if (!r || !r.label) return;
    const k = p.k;
    const kind = ["concept", "principle", "method", "fact"].includes(String(k.kind)) ? (k.kind as KpAttribution["kind"]) : null;
    const definition = k.definition ? String(k.definition).trim() || null : null;
    const a = p.cand && p.v.rel ? p.cand : null;
    const sense: KpSense | null =
      p.v.mode === "discern" && p.cand
        ? {
            aiRel: p.v.aiRel,
            reasons: p.v.reasons,
            contrast: typeof k.contrast === "string" && k.contrast.trim() ? k.contrast.trim() : null,
            candidate: { id: p.cand.id, label: p.candLabel, gloss: p.cand.gloss ?? p.cand.glossEn ?? null, def: p.cand.def ?? p.cand.defEn ?? null, matchedGloss: p.cand.matchedGloss ?? null },
            chosen: null
          }
        : null;
    byKey.set(String(k.id), {
      key: String(k.id),
      label: r.label,
      definition,
      kind,
      kpId: r.kpId,
      kpLabel: r.kpLabel,
      suggest: r.suggest ?? null,
      atlasId: a ? a.id : null,
      atlasGloss: a ? a.gloss ?? a.glossEn ?? null : null,
      atlasRel: a ? p.v.rel : null,
      term: p.term,
      quote: typeof k.quote === "string" && quoteInSource(k.quote, sourceText) ? k.quote.trim() : null,
      lint: kpLabelLint(r.label, definition),
      sense
    });
  });
  for (const c of result.cards) {
    const a = c.knowledgePointId ? byKey.get(String(c.knowledgePointId)) : undefined;
    if (a) c.kpAttribution = { ...a };
  }
}

/**
 * v49.143 / D311【全谱候选知识点】注入块：材料文本在全谱里的字典召回（本地、确定性），每行「编号｜名称｜说明」。
 * 返回块文本与候选表（用于校验 AI 抄回的编号）；全谱不可用时返回空。
 */
export async function atlasCandidateBlock(mode: string, sourceText: string): Promise<{ block: string; map: Map<string, AtlasCandidate> }> {
  const map = new Map<string, AtlasCandidate>();
  if (mode === "card-vocab" || !sourceText.trim()) return { block: "", map };
  try {
    const list = (await kgBridge()?.atlasCandidates?.(sourceText, { limit: 40 })) || [];
    for (const c of list) map.set(c.id.toUpperCase(), c);
    if (!list.length) return { block: "", map };
    // v49.149 / D318（R22 v11）：每行带定义与命中方式（材料里的术语是它的标签 / 同义 / 译名分化 / 未分类别名…）
    const lines = list.map((c) => formatCandidateLine(c));
    return { block: `【全谱候选知识点（编号｜名称｜类别，说明｜定义｜材料里的术语是它的哪种名称；按定义判断 atlasRel，名字相同不等于含义相同）】\n${lines.join("\n")}`, map };
  } catch {
    return { block: "", map };
  }
}

/** 【用户已有知识点】注入块（R22：同义沿用原名）；取不到返回空串 */
export async function knownKpBlock(mode: string, sourceText = ""): Promise<string> {
  if (mode === "card-vocab") return "";
  try {
    // v49.140 / D307：按与本次材料最相近排序（字面二元组；开启向量档时叠加语义相似度）
    const labels = (await kgBridge()?.recentLabels(40, sourceText)) || [];
    if (!labels.length) return "";
    // v49.149 / D318：名称后附定义摘要（按定义判断「同名不同义 / 异名同义」）
    let defs: Record<string, string> = {};
    try {
      defs = (await kgBridge()?.labelDefs?.(labels)) || {};
    } catch {
      defs = {};
    }
    return `【用户已有知识点（含义相同必须沿用原名；括号内是定义摘要）】\n${labels.map((l) => (defs[l] ? `${l}（${defs[l]}）` : l)).join("、")}`;
  } catch {
    return "";
  }
}

/** v49.149 / D318【你过去的辨析】块：用户在辨析卡上亲自确认的判断（≤6 条）；没有或取不到返回空串 */
export async function senseExamplesBlock(mode: string): Promise<string> {
  if (mode === "card-vocab") return "";
  try {
    return formatSenseExamples((await kgBridge()?.senseExamples?.(6)) || []);
  } catch {
    return "";
  }
}

export interface GenResult {
  knowledgePoints: { id: string; summary: string; label?: string; term?: string | null; definition?: string | null; kind?: string; atlasId?: string | null; atlasRel?: string | null; unsure?: boolean; quote?: string | null; contrast?: string | null }[];
  blockReasons: string[];
  cards: CardDraft[];
  regions?: OcclusionRegion[];
}

export type CardGenMode = "auto" | "card-generation" | "card-formula" | "card-seq" | "card-enum" | "card-literature" | "card-mnemonic" | "card-contrast" | "card-wording" | "card-basic" | "card-occlusion" | "card-vocab" | /** v48.5（M15，用户制卡语义拍板）：导图节点「就此制卡」专用——对作者组织结构出题，auto 不路由到它 */ "card-structure";

// ---------- 材料类型路由（M1.2，本地规则先行） ----------
// 类型→原则→提示词→默认形式映射（§6.3.10；映射表待用户确认后写入文档）：
//   concept 概念论述  → card-generation → 问答（可在确认区转翻转问答）
//   formula 公式推导  → card-formula   → 问答（LaTeX）
//   sequence 流程背诵 → card-seq       → 问答（seq 续写）
//   enumeration 枚举  → card-enum      → 挖空
//   image   图片材料  → card-occlusion → 图片挖空（独立链路 generateOcclusionCards）
//   vocab   词汇/单词 → card-vocab     → 单词四卡（M7：看中→外/看外→中/听音/原句挖空）
export type MaterialType = "concept" | "formula" | "sequence" | "enumeration" | "image" | "literature" | "vocab";

export interface MaterialRoute {
  materialType: MaterialType;
  scope: CardGenMode;
  label: string;
  defaultForm: string;
}

export const MATERIAL_ROUTES: Record<MaterialType, MaterialRoute> = {
  concept: { materialType: "concept", scope: "card-generation", label: "概念论述", defaultForm: "问答" },
  formula: { materialType: "formula", scope: "card-formula", label: "公式推导", defaultForm: "问答" },
  sequence: { materialType: "sequence", scope: "card-seq", label: "流程背诵", defaultForm: "顺序续写" },
  enumeration: { materialType: "enumeration", scope: "card-enum", label: "枚举清单", defaultForm: "挖空" },
  image: { materialType: "image", scope: "card-occlusion", label: "图片材料", defaultForm: "图片挖空" },
  literature: { materialType: "literature", scope: "card-literature", label: "文学/诗歌背诵", defaultForm: "问答" },
  vocab: { materialType: "vocab", scope: "card-vocab", label: "词汇/单词", defaultForm: "单词四卡" }
};

// 模式自动路由（§8.2.3）：在 detectMode 基础上给出材料类型语义（既有正则保持一致）
export function detectMode(text: string): CardGenMode {
  if (/[=\\]|\d\s*[+\-*/^]\s*\d|\$\\?/.test(text) && /(公式|方程|=\s*\S|\\frac|\\sum)/.test(text)) return "card-formula";
  if (/(步骤|流程|时间线|顺序|第一章.*第二章|首先.*然后.*最后)/.test(text)) return "card-seq";
  if (/(列出|有哪些|分别|包括以下|：[^\n]*、[^\n]*、)/.test(text)) return "card-enum";
  return "card-generation";
}

// 诗词版式信号（v16-b/c 扩展）：纯本地启发式，宁缺毋滥——不确定时落到 concept，
// 由 UI 的手动覆盖兜底（识别机制研究与改进结论见 docs/M1-prompt-coverage-report.md §4.4）。
// 识别是确定性函数：同一份文本必然同一结果；对粘贴格式（分行/整段/有无标题）的鲁棒性靠多路径覆盖。
function verseSignals(text: string): boolean {
  const t = text.trim();
  if (t.length < 20) return false;
  // 流程类材料排除（步骤编号与诗行形态可能重叠）
  if (/(第[一二三四五六七八九十\d]+\s*步|步骤\s*\d)/.test(t)) return false;
  const strongInHead = /(词牌|宋词|唐诗|五言|七言|律诗|绝句|上阕|下阕|上片|下片|词曰|诗曰)/.test(t.slice(0, 30));
  const strong = strongInHead || /(词牌|宋词|唐诗|五言|七言|律诗|绝句|上阕|下阕|上片|下片|词曰|诗曰)/.test(t.slice(0, 200));
  const ciTitle = /《[^《》\n]{1,8}·[^《》\n]{1,12}》/.test(t.slice(0, 40)); // 如《雨霖铃·寒蝉凄切》
  const titled = /《[^《》\n]{1,12}》/.test(t.slice(0, 30)) || ciTitle;
  const lines = t.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const punctEndRate = lines.length
    ? lines.filter((l) => /[，。！？；：、]$/.test(l)).length / lines.length
    : 0;
  // ⓪ 标记兜底（v16-c 加固）：标题区有词牌/诗体标识词或《词牌·题》式标题时，
  // 多行形态（各行 ≤34 字，覆盖上下阕长行）即判诗词——词的分行粘贴行长不一，不苛求短行比例
  if (strongInHead || ciTitle) {
    if (lines.length >= 2 && lines.every((l) => l.length <= 34)) return true;
  }
  // ① 近体诗（唐诗/律诗/绝句）：≥4 行，去标点后统一 5 或 7 字，过半行带句读
  if (lines.length >= 4) {
    const stripped = lines.map((l) => l.replace(/[\s，。！？、；：…—·""''?!]/g, ""));
    const uniform = stripped.every((s) => s.length === 5) || stripped.every((s) => s.length === 7);
    if (uniform && punctEndRate >= 0.5) return true;
  }
  // ② 诗行密度（现代自由诗/词分行粘贴）：≥4 行（无标题/诗体标识时 ≥6 行），
  //    八成行为 ≤20 字的非列表行，且过半行带句读（排除无标点清单）
  if (lines.length >= (strong || titled ? 4 : 6)) {
    const short = lines.filter(
      (l) => l.length <= 20 && !/^\d+[.、)）]\s*/.test(l) && !/^[•●■▪○◆]\s*/.test(l)
    ).length;
    if (short / lines.length >= 0.8 && punctEndRate >= 0.4) return true;
  }
  // ③ 单段粘贴的词（词牌/诗体标识 + 短句密度）：剔除书名号标题后句号切分平均句长 ≤14 字
  if (strong || titled) {
    const body = t.replace(/《[^《》]*》/g, "");
    const sentences = body.split(/[。！？]/).map((s) => s.trim()).filter(Boolean);
    const avg = sentences.length ? sentences.reduce((a, s) => a + s.length, 0) / sentences.length : 99;
    if (sentences.length >= 8 && avg <= 14) return true;
  }
  return false;
}

export function detectMaterialType(text: string): MaterialRoute {
  if (verseSignals(text)) return MATERIAL_ROUTES.literature;
  // v32（M7）：纯单词形直判词汇（确定性本地函数）——
  // 仅 1–2 token、无中文标点长句、无公式符号，**且含外文字符**（ASCII 字母/假名/韩文）；
  // 纯中文短句仍走既有分支（M1 回归保护：如「列出有哪些因素」不得误判 vocab）
  const t = String(text ?? "").normalize("NFKC").trim();
  if (
    t && t.length <= 34 && t.split(/\s+/).length <= 2 &&
    !/[，。！？；：、]/.test(t) && !/[=\\$]/.test(t) && !/(公式|方程|步骤|流程|列出|有哪些)/.test(t) &&
    /[A-Za-z\u3040-\u30ff\uac00-\ud7af]/.test(t)
  ) {
    return MATERIAL_ROUTES.vocab;
  }
  const mode = detectMode(text);
  const byMode: Partial<Record<CardGenMode, MaterialType>> = {
    "card-formula": "formula",
    "card-seq": "sequence",
    "card-enum": "enumeration",
    "card-generation": "concept"
  };
  return MATERIAL_ROUTES[byMode[mode] ?? "concept"];
}

// ---------- AI 材料类型路由（auto 模式；本地正则仅作兜底） ----------
// 本地正则只认少数关键词，真实材料几乎都落到 concept——auto 改由 AI 判型：
// 词汇/诗词两类本地信号精确，直接采纳不发请求；其余走一次极短的分类调用（只回一个英文键，
// temperature 0），失败/超时/回包不可解析一律回落本地 detectMaterialType，绝不阻断制卡。
const AI_ROUTE_KEYS = ["concept", "formula", "sequence", "enumeration", "literature", "vocab"] as const;

export function parseRouteReply(raw: string): MaterialType | null {
  const m = String(raw ?? "").toLowerCase().match(/\b(concept|formula|sequence|enumeration|literature|vocab)\b/);
  return m ? (m[1] as MaterialType) : null;
}

const ROUTE_SYSTEM_PROMPT = [
  "你是学习软件的材料分类器。把用户给出的【材料】归入下列唯一一类，只输出该类的英文键，不要任何其他文字：",
  "- concept：概念、定义、原理、论述、因果、观点、事实陈述等需要理解的内容（拿不准时选它）；",
  "- formula：以公式、定理、方程、推导、计算步骤为核心，含数学/物理/化学符号表达式；",
  "- sequence：有先后次序的流程、步骤、时间线、阶段，次序本身是需要记忆的重点；",
  "- enumeration：并列的清单、分类、要点列表（如「有哪几类/包括…」），需要逐项记全；",
  "- literature：诗、词、曲、文言或需要逐字背诵的文学原文；",
  "- vocab：外语单词、短语、词条释义。",
  "判断依据是材料的内容形态与学习目标，而不是个别关键词。"
].join("\n");

// D299：材料路由迁入判断层——提示词与解析逐字沿用（spec.llm），行为不变；
// 将来接判断模型 / 托管用量：只换后端，本函数与调用方零改动。
const MATERIAL_TYPE_SPEC: DecisionSpec = {
  id: "material-type",
  version: 1,
  primary: "material_type",
  questions: {
    material_type: {
      type: "choice",
      instructions: "这段学习材料属于哪一类？判断依据是内容形态与学习目标，而不是个别关键词。",
      criteria: {
        concept: "概念、定义、原理、论述、因果、观点、事实陈述等需要理解的内容（拿不准时选它）",
        formula: "以公式、定理、方程、推导、计算步骤为核心",
        sequence: "有先后次序的流程、步骤、时间线、阶段，次序本身是记忆重点",
        enumeration: "并列的清单、分类、要点列表，需要逐项记全",
        literature: "诗、词、曲、文言或需要逐字背诵的文学原文",
        vocab: "外语单词、短语、词条释义",
        other: "以上都不合适（按 concept 处理）"
      }
    }
  },
  thresholds: { calibrated: { auto: 0.7, confirm: 0.5 }, uncalibrated: { auto: 0.5, confirm: 0 } },
  local: (input) => ({ material_type: ans.choice(detectMaterialType(input.text).materialType, 0.5) }),
  // 词汇/诗词两类本地信号精确：直接采纳、不发请求（原行为）
  shouldEscalate: (local) => local.material_type?.value !== "vocab" && local.material_type?.value !== "literature",
  llm: {
    system: ROUTE_SYSTEM_PROMPT,
    user: (input) => {
      const text = input.text;
      const sample = text.length > 1500 ? `${text.slice(0, 1200)}\n……\n${text.slice(-300)}` : text;
      return `【材料】\n${sample}`;
    },
    parse: (raw) => {
      const key = parseRouteReply(raw);
      return key && (AI_ROUTE_KEYS as readonly string[]).includes(key) ? { material_type: ans.choice(key, 0.8) } : null;
    },
    temperature: 0,
    timeoutMs: 8000,
    feature: "card_gen"
  },
  backends: ["llm", "local"]
};

export async function routeMaterialType(
  text: string,
  onCancelRegister?: (cancel: () => void) => void,
  timeoutMs = 8000
): Promise<{ route: MaterialRoute; by: "local" | "ai" | "fallback" }> {
  const local = detectMaterialType(text);
  try {
    const res = await decide(MATERIAL_TYPE_SPEC, { text }, { onCancelRegister, timeoutMs });
    const key = String(res.answers.material_type?.value ?? "");
    const route = key in MATERIAL_ROUTES ? MATERIAL_ROUTES[key as MaterialType] : local;
    if (res.backend !== "local") return { route, by: "ai" };
    return { route: local, by: res.fellBack ? "fallback" : "local" };
  } catch {
    return { route: local, by: "fallback" };
  }
}

// ---------- 「后续可补」注记解析（v16 递进补卡交互） ----------
// v4 候选（G8 首轮克制多轮递进）要求模型把「该知识点后续还值得补哪些卡」写进
// knowledgePoints[].summary 的括号注记，形如：
//   "逊色的原因：中国哲学家之『不为』，非尽『不能』（后续可补：『不为/不能』的出处卡、原文语境卡）"
export interface FollowUpGroup {
  kpTitle: string; // 去掉注记后的知识点摘要
  items: string[]; // 每一项「后续可补」方向
}

export function parseFollowUps(summaries: unknown): FollowUpGroup[] {
  const out: FollowUpGroup[] = [];
  for (const raw of Array.isArray(summaries) ? summaries : []) {
    const s = String((raw as { summary?: unknown })?.summary ?? raw ?? "");
    const m = s.match(/[（(]后续可补[:：]([^）)]*)[）)]/);
    if (!m || !m[1].trim()) continue;
    const items = m[1]
      .split(/[、，,;；]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (items.length === 0) continue;
    out.push({ kpTitle: s.replace(/[（(]后续可补[:：][^）)]*[）)]/g, "").trim(), items });
  }
  return out;
}

/** v49.254 / D427：AI 输出的输入题 → 落库形状。模型只给答案原文，代码包装由本机完成；
 *  不适合逐字输入的降为问答题并提示，不让整批草稿作废。 */
function normalizeTypedDraft(c: CardDraft): void {
  if (c.cardType !== "typed") return;
  const raw = c as CardDraft & { answerNote?: unknown };
  // 模型仍可能自己加了代码标记：剥掉再包
  const answer = extractAnswer(c.back)?.answer ?? String(c.back ?? "");
  const note = typeof raw.answerNote === "string" ? stripAiMedia(raw.answerNote) : "";
  const problem = typedAnswerProblem(answer);
  c.cloze = null;
  if (problem) {
    c.cardType = "qa";
    c.answerSpec = null;
    if (note) c.back = `${c.back}\n\n${note}`;
    const old = c.warnings as unknown;
    c.warnings = [...(Array.isArray(old) ? old.map(String) : typeof old === "string" && old ? [old] : []), `已改为问答题：${problem}`];
    return;
  }
  c.back = wrapAnswer(answer, note);
  c.answerSpec = { v: 1, kind: "text" };
}

/** D427：草稿在问答题与输入题之间切换（只用于尚未接受的草稿——接受后互转会改变已有记忆数据的回忆任务）。
 *  返回 null＝答案不适合逐字输入。 */
export function switchTypedDraft(d: CardDraft): Partial<CardDraft> | null {
  if (d.cardType === "typed") return { cardType: "qa", answerSpec: null };
  const got = extractAnswer(d.back);
  const answer = got?.answer ?? mediaPreviewText(d.back).trim();
  if (typedAnswerProblem(answer)) return null;
  return { cardType: "typed", answerSpec: { v: 1, kind: "text" }, back: wrapAnswer(answer, got?.note ?? "") };
}

/** C-09：单张 AI 草稿的形状校验。提示词用 front/back，DB 侧快照用 frontMarkdown/backMarkdown，两套命名都要认。
 *  cloze 卡以挖空文本（cloze 或 front 里的 {{cN::}}）为准，背面允许留空。 */
function cardDraftProblem(c: unknown): string | null {
  if (!c || typeof c !== "object" || Array.isArray(c)) return "不是卡片对象";
  const o = c as Record<string, unknown>;
  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v;
    }
    return "";
  };
  const front = pick("frontMarkdown", "front", "noteText");
  const back = pick("backMarkdown", "back");
  const cardType = typeof o.cardType === "string" ? o.cardType.trim() : "";
  if (cardType === "cloze") {
    const cloze = pick("cloze");
    if (!front && !cloze) return "cloze 卡缺挖空文本";
    if (!cloze && !/\{\{c\d+::/.test(front)) return "cloze 卡缺挖空文本";
    return null;
  }
  if (!front) return "缺题面（front）";
  if (!back) return "缺答案（back）";
  return null;
}

// 导出供提示词测试台（prompt-lab）复用同一 JSON 容错逻辑
export function extractJson(raw: string): GenResult {
  const text = String(raw ?? "");
  const candidates: string[] = [];
  // 旧策略：首 { 到尾 }（模型在 JSON 前无杂质、后无杂质时最直接）
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  // v16 加固：括号平衡扫描——模型常在 JSON 之后追加说明文字（曾致「Unexpected non-whitespace
  // character after JSON」），取第一个顶层平衡的 JSON 对象，不受尾部杂质影响
  let depth = 0;
  let inStr = false;
  let esc = false;
  let objStart = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart >= 0) {
        candidates.push(text.slice(objStart, i + 1));
        objStart = -1;
      }
    }
  }
  let lastErr: unknown = null;
  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as GenResult;
      if (!Array.isArray(parsed.cards)) throw new Error("AI 返回缺少 cards 数组");
      // C-09（§4.4.5「不产出半成品」）：形状不可信的响应整批丢弃，绝不把半卡/空卡当草稿落库。
      // F41 口径＝宁可全丢，不可半落——同一批里只要有一张残缺，剩余卡片也不可信。
      const badIndex = parsed.cards.findIndex((c) => cardDraftProblem(c) !== null);
      if (badIndex >= 0) {
        const bad = new Error(`AI 返回的卡片不完整（第 ${badIndex + 1} 张：${cardDraftProblem(parsed.cards[badIndex])}），本批已整批丢弃，请重新生成`);
        (bad as Error & { code?: string }).code = "card_shape";
        throw bad;
      }
      // v49.237 / D409：AI 输出只允许 nuispeak: 令牌——其余媒体链接（bookasset/nuitts/nuiimg/http(s) 音频）降级为纯文本
      for (const c of parsed.cards) {
        const raw = c as unknown as Record<string, unknown>;
        for (const k of ["front", "back", "cloze", "mnemonic", "example"]) {
          // D427：输入题的 back 是待逐字核对的原文，会被包进代码，不做媒体改写
          if (typeof raw[k] === "string" && !(k === "back" && raw.cardType === "typed")) raw[k] = stripAiMedia(raw[k] as string);
        }
        normalizeTypedDraft(c);
      }
      return parsed;
    } catch (err) {
      lastErr = err;
    }
  }
  // 形状错误已自带可执行文案，不再套「未返回有效 JSON」前缀
  if (lastErr instanceof Error && (lastErr as Error & { code?: string }).code === "card_shape") throw lastErr;
  throw new Error(`AI 未返回有效 JSON：${lastErr instanceof Error ? lastErr.message : "未找到 JSON 对象"}`);
}

/** D98（v48.57）：card-occlusion 请求公共段（模板装配 + 多模态调用 + JSON 解析）——
 *  generateOcclusionCards 与编辑器「AI 挖空建议层」（OcclusionEditor 直读，零批次创建）
 *  共用同一装配，语义不分流（同一份事实不允许两套解释）。 */
export async function requestOcclusionResult(
  image: { dataUrl: string },
  context: { title?: string; section?: string; focus?: string; contextText?: string },
  onProgress?: (chars: number) => void,
  onThinking?: (thinkChars: number) => void,
  /** v48.74（D118 §3④）：注册一次性取消闭包（ai:abort） */
  onCancelRegister?: (cancel: () => void) => void
): Promise<{ result: GenResult; templateId: string }> {
  const tpl = await window.promptsAPI?.get("card-occlusion");
  if (!tpl) throw new Error("提示词模板缺失（card-occlusion）");
  const textParts = [
    "【任务】识别图片中适合记忆测试的内容并给出遮挡区域（坐标为相对图片尺寸的百分比）。",
    // v25：用户已手绘区域的场景——图片是用户选区的裁剪，模型只负责读出该区域内容；
    // 指令经请求装配注入（与 generateCards 的 context.focus 同机制），提示词模板不变
    context.focus ? `【用户已选定的遮挡区域】${context.focus}` : "",
    // v29（D26）：图片周边文字上下文——相关则结合出题，无关则由模型忽略
    context.contextText ? `【图片周边文字上下文（图片上方 1 段 + 下方 2 段）】\n${context.contextText}\n（若与图片内容相关，可结合上下文出题；无关则忽略）` : "",
    context.title ? `【来源】《${context.title}》${context.section ? " · " + context.section : ""}` : ""
  ].filter(Boolean);
  const userContent: ({ type: "image_url"; image_url: { url: string } } | { type: "text"; text: string })[] = [
    { type: "image_url", image_url: { url: image.dataUrl } },
    { type: "text", text: textParts.join("\n") }
  ];
  let acc = "";
  const raw = await aiGateway.chat(
    [
      { role: "system", content: tpl.content },
      { role: "user", content: userContent }
    ],
    onProgress
      ? (a) => {
          acc = a;
          onProgress(a.length);
        }
      : undefined,
    0.2,
    onThinking,
    onCancelRegister,
    "card_gen"
  );
  return { result: extractJson(raw || acc), templateId: tpl.id };
}

// ---------- v49.134（D301）：简明解读结构化生成 + 校验 + 定向修复 ----------
/** 简明解读温度（精度任务） */
export const STE_TEMPERATURE = 0.1;
/** v49.135（D302）：通用解读温度（保真任务；此前 0.7） */
export const EXPLAIN_TEMPERATURE = 0.3;
/** 违规时的修复回合上限（D450：3 → 1；首轮不思考，修复轮改用低强度思考；取两轮中违规较少的一份） */
export const STE_MAX_REPAIRS = 1;

async function runSteStructured(
  base: ChatMessage[],
  ctx: SteLintContext,
  onDelta?: (acc: string, delta: string) => void,
  onThinking?: (thinkChars: number) => void,
  onCancelRegister?: (cancel: () => void) => void
): Promise<string> {
  let best: { md: string; score: number } | null = null;
  let lastRaw = "";
  let messages = base;
  for (let round = 0; round <= STE_MAX_REPAIRS; round++) {
    // 首轮流式：残缺 JSON 边到边渲染；修复轮不流式（避免已显示的完整结果闪回半成品），结束后整体替换
    const stream =
      round === 0 && onDelta
        ? (acc: string) => {
            if (ctx.followUp && !/"answer"/.test(acc)) return;
            const md = renderStePartial(acc, ctx.outLang);
            if (md) onDelta(md, "");
          }
        : undefined;
    const raw = await aiGateway.chat(messages, stream, STE_TEMPERATURE, onThinking, onCancelRegister, "ste", { escalate: round > 0 });
    lastRaw = raw;
    const { doc } = parseSteJson(raw);
    const v = steLint(doc, ctx);
    if (doc && (ctx.followUp ? !!doc.answer?.length : true)) {
      const score = steScore(v);
      if (!best || score < best.score) best = { md: renderSteMarkdown(doc, ctx.outLang), score };
    }
    if (!steNeedsRepair(v)) break;
    if (round < STE_MAX_REPAIRS) {
      // 只带上一轮输出与违规清单（不累积全部历史，控制 token）
      messages = [...base, { role: "assistant", content: raw }, { role: "user", content: steRepairPrompt(v, ctx.followUp) }];
    }
  }
  // 模型完全没按 JSON 输出（如用户接的模型不支持）：原样返回其 Markdown 文本
  const final = best?.md ?? (renderStePartial(lastRaw, ctx.outLang) || lastRaw);
  onDelta?.(final, "");
  return final;
}

/** D450：非拉丁文字（日、韩、俄、阿……）的拆解要写读音与活用，不思考时经常出错 → 首次就用低强度思考 */
const NON_LATIN_LETTER = /[^\p{Script=Latin}\P{L}]/u;

export const cardGenerator: {
  generateCards(
    sourceText: string,
    context: {
      title?: string;
      section?: string;
      /** v48.77（D121 §2.1）：书籍作者（并入【来源】） */
      author?: string;
      /** v48.77（D121 §2.2）：章节路径（顶层→当前）；给出时优先于 section */
      sectionPath?: string[];
      /** v48.77（D121 §2.3）：选区前后文（仅用于判断归属/前提，禁止对其出卡） */
      surrounding?: { before: string; after: string } | null;
      /** v48.77（D121 §2.4）：相关已有卡（含答案）单行文本 */
      relatedCards?: string[];
      sourceRef?: { title?: string } | null;
      existingCards?: string[];
      existingCardsLimit?: number;
      userProfile?: string;
      webContext?: string;
      focus?: string;
      /** v46（UM-2）：本书已有卡 UDC 域分布的检索键 */
      documentId?: string | null;
    },
    mode: CardGenMode,
    onProgress?: (chars: number) => void,
    onThinking?: (thinkChars: number) => void,
    /** v48.74（D118 §3④）：注册一次性取消闭包（ai:abort） */
    onCancelRegister?: (cancel: () => void) => void
  ): Promise<{ batchId: string; result: GenResult; templateId: string | null }>;
  generateOcclusionCards(
    image: { dataUrl: string; assetPath: string },
    context: {
      title?: string;
      section?: string;
      /** v25：请求装配注入的补充指令（如「已由用户选定遮挡区域」），提示词模板不变 */
      focus?: string;
      /** v25：用户在图片上手动选定的区域（百分比，相对原图）——遮挡区域以它为准，模型只负责读出内容 */
      presetRegion?: { rect: { x: number; y: number; w: number; h: number }; shape?: OcclusionShape | null; label?: string };
      /** v29（D26）：图片周边文字上下文（上 1 段下 2 段），AI 相关则用无关则忽略 */
      contextText?: string;
    },
    onProgress?: (chars: number) => void,
    onThinking?: (thinkChars: number) => void,
    /** v48.74（D118 §3④）：注册一次性取消闭包（ai:abort） */
    onCancelRegister?: (cancel: () => void) => void
  ): Promise<{ batchId: string; result: GenResult; templateId: string | null }>;
  explain(
    sourceText: string,
    /** v49.135（D302）：ExplainContext＝来源（书名 · 作者 · 章节路径）+ 前后文；字符串＝旧语义来源行 */
    context: string | ExplainContext,
    question: string | null,
    onDelta?: (acc: string) => void,
    onThinking?: (thinkChars: number) => void,
    /** v48.51（D91）：mode=ste 走 reader-explain-ste（简明解读）；缺省 general 走既有 reader-explain（逐字不动） */
    opts?: { mode?: "general" | "ste"; matLang?: string; /** D299：判断层的呈现计划（通用 / 简明解读都注入组件说明；缺省不注入） */ presentation?: PresentationPlan; /** D452：还在生成的部分 / 确定下来的内容类型 */ onPending?: (parts: string[]) => void; onType?: (type: ExplainType) => void; /** D453：已按 AI 的编排单生成 */ onComposed?: () => void },
    /** v48.74（D118 §3④）：注册一次性取消闭包（ai:abort） */
    onCancelRegister?: (cancel: () => void) => void
  ): Promise<string>;
  /** v48.101（D146）：手动制卡「带入 AI 回答」——无既有回答时按制卡规则对问题直答（流式）。
      内联系统提示词（最小信息/目标 ≤15 字/只输出答案本身/与问题同语言/不编造出处），
      非 §7.4 受管模板族、零播种；context＝材料引用（如 manualQuote），仅作参考语境。 */
  answerForCard(
    question: string,
    context?: string,
    onDelta?: (acc: string) => void,
    onCancelRegister?: (cancel: () => void) => void
  ): Promise<string>;
} = {
  async generateCards(sourceText, context, mode, onProgress, onThinking, onCancelRegister) {
    const resolved = mode === "auto" ? detectMode(sourceText) : mode;
    const tpl = await window.promptsAPI?.get(resolved);
    if (!tpl) throw new Error("提示词模板缺失");
    // v48.61（D103，D94 设计稿 §3.2）：生成时模型名快照进批次 context_json.model——
    // 卡详情生成信息区按批次如实展示；存量批次（无快照）显示「—」，不猜
    const aiCfg = await aiGateway.getConfig().catch(() => null);
    const sys = tpl.content;
    // v46（M14-UM2，R20 v44 原则制）：模板 situationRequired=1 时装配【用户记忆】块
    // （memory:retrieve 内部做开关/无 Key 检查；未命中/未开启 → block=null → 零注入零提示）
    let memoryBlock: string | null = null;
    if (Number((tpl as { situation_required?: number }).situation_required) === 1) {
      const mem = await window.memoryAPI?.retrieve({
        documentId: context.documentId ?? null,
        title: context.title ?? "",
        section: context.section ?? "",
        text: sourceText
      });
      if (mem?.ok && mem.block) memoryBlock = mem.block;
    }
    // v48.77（D121 §2.1）：来源行 = 书名 · 作者 · 章节路径（sectionPath 优先于 section）
    // v49.135（D302）：与 AI 解释共用 formatSourceLine（输出逐字不变）
    const sourceLine = formatSourceLine(context);
    // v49.138 / D305（R22）：已有知识点名称（模板外注入）
    const kpBlock = await knownKpBlock(resolved, sourceText);
    // v49.143 / D311（R22 v10）：全谱候选（AI 只能从中抄编号）
    const atlasCand = await atlasCandidateBlock(resolved, sourceText);
    // v49.149 / D318（R22 v11）：用户亲自确认过的辨析（只在有全谱候选时注入）
    const senseBlock = atlasCand.block ? await senseExamplesBlock(resolved) : "";
    const sur = context.surrounding;
    const surroundingBlock =
      sur && (sur.before || sur.after)
        ? `【前后文（只用于判断这段话是谁的观点、在什么前提下成立；禁止对前后文出卡）】\n${sur.before}\n〔选区〕\n${sur.after}`
        : "";
    // v49.254 / D427：用户明确勾选的「需要练习拼写的语言」（不从用户记忆推断）
    const spellLangs = await settingsStore.get<string[]>("app", "spellingLangs", []);
    const spellBlock = Array.isArray(spellLangs) && spellLangs.length
      ? `【需要练习拼写的语言】\n${spellLangs.map((l) => languageLabel(String(l))).join("、")}` : "";
    const relatedLines = (context.relatedCards ?? []).filter(Boolean).slice(0, 6);
    const user = [
      `【材料】\n${sourceText}`,
      sourceLine,
      surroundingBlock,
      // v16：补充制卡指令（「后续可补」递进补卡用）——提示词模板不变，仅装配请求时注入
      context.focus ? `【本次制卡重点（补充制卡）】\n${context.focus}` : "",
      context.webContext ? `【联网检索到的事件背景（仅供理解，禁止编造来源）】\n${context.webContext}` : "",
      context.existingCards?.length ? `【用户已有卡片（注意 R10 联想与干扰提示，禁止重复或换皮）】\n${context.existingCards.slice(0, context.existingCardsLimit ?? 10).join("\n")}` : "",
      relatedLines.length ? `【相关已有卡（含答案，用于发现答案冲突与限定缺失；禁止重复或换皮）】\n${relatedLines.join("\n")}` : "",
      context.userProfile ? `【用户画像（R9 个性化例子优先用）】\n${context.userProfile}` : "",
      memoryBlock || "",
      spellBlock,
      kpBlock,
      atlasCand.block,
      senseBlock
    ]
      .filter(Boolean)
      .join("\n\n");
    let acc = "";
    const raw = await aiGateway.chat(
      [
        { role: "system", content: sys },
        { role: "user", content: user }
      ],
      onProgress
        ? (a) => {
            acc = a;
            onProgress(a.length);
          }
        : undefined,
      0.4,
      onThinking,
      onCancelRegister,
      "card_gen"
    );
    const result = extractJson(raw || acc);
    // v30（D27）：per-blank 多空卡在入确认面板前拆成每空一张（独立 FSRS 调度）
    // v48.77（D121 §2.6）：qualifier 归一（非法 stance → null；不入库，仅留痕/面板标签）
    for (const c of result.cards) c.qualifier = normalizeQualifier((c as { qualifier?: unknown }).qualifier);
    result.cards = result.cards.flatMap((c) => expandClozeDraft(c));
    // v49.138 / D305（R22）：侧面归一 + 知识点归属本地裁决（草稿展示前，接受卡片即确认）
    await attachKpAttribution(result, resolved, atlasCand.map, sourceText);
    // v46（M14-UM2，§4.18-10）：memoryRef 本地子串校验（只验存在性，非相关性判定）——
    // 成功=「情境来自记忆」，失败=「情境来源存疑」（确认面板标注、接受时二次确认，不阻断）
    if (memoryBlock) {
      for (const c of result.cards) {
        const ref = typeof c.memoryRef === "string" ? c.memoryRef.trim().slice(0, 500) : "";
        if (ref) c.memoryRefValid = memoryBlock.includes(ref);
      }
    }
    // v48.77（D121 §2.1）：批次留痕只存计数/布尔，不存前后文与相关卡全文（避免批次表膨胀）
    const { surrounding: _sur, relatedCards: _rel, ...ctxForBatch } = context;
    void _sur;
    void _rel;
    const batch = await window.batchesAPI?.create({
      scope: resolved,
      sourceText,
      context: {
        ...ctxForBatch,
        authorPresent: Boolean(context.author),
        sectionPath: context.sectionPath ?? [],
        surroundingChars: sur ? (sur.before?.length ?? 0) + (sur.after?.length ?? 0) : 0,
        relatedCardsCount: relatedLines.length,
        // v48.61（D103）：生成时模型名快照（生成信息区展示用；诊断留痕同批装配）
        model: aiCfg?.model ?? null,
        // 诊断留痕：确认联网背景是否真的进入了上下文
        webContextChars: context.webContext ? context.webContext.length : 0,
        webContextPreview: context.webContext ? context.webContext.slice(0, 200) : "",
        // v46：记忆注入留痕（审计 §1.9）
        memoryInjected: Boolean(memoryBlock),
        memoryBlockChars: memoryBlock ? memoryBlock.length : 0
      },
      promptTemplateId: tpl.id,
      result
    });
    return { batchId: batch?.id || "", result, templateId: tpl.id };
  },

  // M1.1（v15，D16）：图片挖空生成链路——图片已入库，把 dataURL 交 GLM 多模态识别遮挡区域，
  // 返回 regions（归一化百分比坐标）+ 每区域一张 imageOcclusion 草稿（rects 共享同一 occlusionJson）
  async generateOcclusionCards(image, context, onProgress, onThinking, onCancelRegister) {
    const { result, templateId: tplId } = await requestOcclusionResult(image, context, onProgress, onThinking, onCancelRegister);
    const preset = context.presetRegion;
    if (preset) {
      // v29 D26 选区即画布：模型 cards[] 逐张处理——
      // imageOcclusion：card.regions（选区图百分比）→ 映射全图 + 钳制 → 每卡自带 rects
      //   （单挖空 1 块；多挖空多块同遮同答）；qa：occlusionJson 挂图、rects 空数组、front 存题面。
      // 裁剪坐标 → 全图坐标映射：fullX = px + rx × pw / 100（D26 公式），映射后钳制 [0,100]。
      // 0 张有效卡 → 回退 D25 旧语义（整选区单卡），流程不死路。
      const px = clampPct(preset.rect.x);
      const py = clampPct(preset.rect.y);
      const pw = Math.max(1, Math.min(100 - px, clampPct(preset.rect.w)));
      const ph = Math.max(1, Math.min(100 - py, clampPct(preset.rect.h)));
      const toFullX = (rx: number, rw: number) => {
        const x = px + (clampPct(rx) * pw) / 100;
        const w = (clampPct(rw) * pw) / 100;
        return { x, w };
      };
      const toFullY = (ry: number, rh: number) => {
        const y = py + (clampPct(ry) * ph) / 100;
        const h = (clampPct(rh) * ph) / 100;
        return { y, h };
      };
      const mappedCards: CardDraft[] = [];
      const mappedRegions: OcclusionRegion[] = [];
      let ordSeq = 0;
      // v2 模型输出：每卡自带 regions（选区图百分比坐标）——CardDraft 类型无此字段，经 raw 视图读取
      type RawRegion = { ord?: number; label?: string; x?: number; y?: number; w?: number; h?: number };
      type RawCard = CardDraft & { regions?: RawRegion[] };
      for (const rawCardRaw of result.cards ?? []) {
        const rawCard = rawCardRaw as RawCard;
        if (rawCard.cardType === "qa") {
          // 看图问答卡：挂图无遮挡（rects 空数组），front 存题面文字
          mappedCards.push({
            ...rawCard,
            cardType: "imageOcclusion",
            ord: ordSeq,
            occlusion: { assetPath: image.assetPath, ord: ordSeq, rects: [], shapes: null, label: "" }
          });
          ordSeq += 1;
          continue;
        }
        // 遮挡卡：模型返回的每卡 regions（选区图坐标）映射回全图坐标
        const cardRegions = (rawCard.regions ?? []).map((r, i) => {
          const fx = toFullX(Number(r.x) || 0, Number(r.w) || 0);
          const fy = toFullY(Number(r.y) || 0, Number(r.h) || 0);
          // 过滤映射后 <1% 的退化区域（含越界裁剪），再钳制入界
          if (fx.w < 1 || fy.h < 1) return null;
          const x = clampPct(fx.x);
          const y = clampPct(fy.y);
          return {
            ord: i,
            label: String(r.label ?? ""),
            x: Math.round(x * 10) / 10,
            y: Math.round(y * 10) / 10,
            w: Math.round(Math.min(100 - x, fx.w) * 10) / 10,
            h: Math.round(Math.min(100 - y, fy.h) * 10) / 10
          };
        }).filter((r): r is NonNullable<typeof r> => r !== null);
        if (cardRegions.length === 0) continue; // 无有效区域的遮挡卡丢弃
        const rects = cardRegions.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, ord: r.ord }));
        mappedCards.push({
          ...rawCard,
          cardType: "imageOcclusion",
          ord: ordSeq,
          occlusion: {
            assetPath: image.assetPath,
            ord: ordSeq,
            rects,
            shapes: null,
            label: String(rawCard.back ?? cardRegions.map((r) => r.label).join("；"))
          }
        });
        for (const r of cardRegions) mappedRegions.push({ ...r, ord: mappedRegions.length });
        ordSeq += 1;
      }
      if (mappedCards.length > 0) {
        result.cards = mappedCards;
        result.regions = mappedRegions;
        const batch0 = await window.batchesAPI?.create({
          scope: "card-occlusion",
          sourceText: `[图片选区] ${image.assetPath}`,
          context: { ...context, imageAsset: image.assetPath, userRegion: true, d26Mapped: true },
          promptTemplateId: tplId,
          result
        });
        return { batchId: batch0?.id || "", result, templateId: tplId };
      }
      // 回退 D25 旧语义：模型未产出有效卡 → 整选区单卡（流程不死路）
      const rect = {
        x: clampPct(preset.rect.x),
        y: clampPct(preset.rect.y),
        w: Math.max(1, Math.min(100 - clampPct(preset.rect.x), clampPct(preset.rect.w))),
        h: Math.max(1, Math.min(100 - clampPct(preset.rect.y), clampPct(preset.rect.h)))
      };
      const shape = preset.shape ? normalizeShape({ ...preset.shape, ord: 0 }) : null;
      const rects = [{ x: rect.x, y: rect.y, w: rect.w, h: rect.h, ord: 0 }];
      const first = (result.cards ?? [])[0];
      // 模型零卡也产出整选区单卡（流程不死路；back 用模型内容或空）
      const fallbackCard: CardDraft = {
        ...(first ?? {}),
        cardType: "imageOcclusion",
        ord: 0,
        front: first?.front || "图中遮挡区域对应的是什么？",
        back: first?.back || preset.label || "",
        occlusion: {
          assetPath: image.assetPath,
          ord: 0,
          rects,
          shapes: shape ? [shape] : null,
          label: String(first?.back ?? preset.label ?? "")
        }
      };
      const cards = [fallbackCard];
      result.cards = cards;
      result.regions = [
        { ord: 0, label: String(cards[0].back ?? preset.label ?? ""), ...rect, shape: shape ?? undefined }
      ];
      const batch0 = await window.batchesAPI?.create({
        scope: "card-occlusion",
        sourceText: `[图片选区] ${image.assetPath}`,
        context: { ...context, imageAsset: image.assetPath, userRegion: true, d26Fallback: true },
        promptTemplateId: tplId,
        result
      });
      return { batchId: batch0?.id || "", result, templateId: tplId };
    }
    // 区域规范化：坐标钳制 0-100、w/h 下限 1，防模型越界导致遮挡框不可见
    const regions = (result.regions ?? []).map((r, i) => {
      const x = clampPct(r.x);
      const y = clampPct(r.y);
      const w = Math.max(1, Math.min(100 - x, clampPct(r.w)));
      const h = Math.max(1, Math.min(100 - y, clampPct(r.h)));
      return {
        ord: Number.isFinite(Number(r.ord)) ? Math.max(0, Math.round(Number(r.ord))) : i,
        label: String(r.label ?? ""),
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        w: Math.round(w * 10) / 10,
        h: Math.round(h * 10) / 10
      };
    });
    if (result.cards?.length && regions.length === 0) {
      throw new Error("模型未返回遮挡区域（regions 为空），请换一张更清晰的图片重试");
    }
    const rects = regions.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h, ord: r.ord }));
    for (const card of result.cards) {
      if (card.cardType === "imageOcclusion") {
        const region = regions.find((r) => r.ord === card.ord);
        // v30：rects 为全图所有区域共享（cardOrd 选中考察区，其余 ink 高亮旧语义）——显式标记 regionScope
        card.occlusion = { assetPath: image.assetPath, ord: card.ord ?? 0, rects, label: region?.label, regionScope: "shared" };
      }
    }
    const batch = await window.batchesAPI?.create({
      scope: "card-occlusion",
      sourceText: `[图片] ${image.assetPath}`,
      context: { ...context, imageAsset: image.assetPath, regionCount: regions.length },
      promptTemplateId: tplId,
      result
    });
    return { batchId: batch?.id || "", result, templateId: tplId };
  },

  async explain(sourceText, context, question, onDelta, onThinking, opts, onCancelRegister) {
    // v48.51（D91 §6.3）：mode=ste → reader-explain-ste 模板 + 双 pack 注入（分析 pack 按材料语言回退链
    // 解析，输出 pack 恒 zh-Hans=界面语言）；general（缺省）→ 既有 reader-explain 路径逐字不动。
    if (opts?.mode === "ste") {
      const tpl = await window.promptsAPI?.get("reader-explain-ste");
      if (!tpl) throw new Error("提示词模板缺失（reader-explain-ste）");
      const matLang = String(opts.matLang ?? "").trim();
      const analysis = resolveProfile(matLang);
      // v49.8（D182）：输出语言随界面语言（zh-CN 行为与原 STE_OUTPUT_LANG 恒等）
      // v49.76（D247）：模板级 {{OUTPUT_LANG_NAME}} 注入——v4 起全体输出（正文/节标题/标签/说明/追问）按母语
      const outLang = steOutputLang();
      const output = resolveProfile(outLang);
      const lang = steOutLangOf(outLang);
      // v49.134（D301）：v5 模板＝结构化 JSON（含 "explanations"）；用户自改过的旧式模板仍走 Markdown 直出（不校验）
      // v49.164（D334）：v7 模板＝逐句 STE 改写（含 "rewrites"）——校验按 v7 契约（英文层 / 术语锁定）
      const contract: "v6" | "v7" = tpl.content.includes('"rewrites"') ? "v7" : "v6";
      const structured = contract === "v7" || tpl.content.includes('"explanations"');
      const sys = tpl.content
        // v49.76（D247）：{{OUTPUT_LANG_NAME}} 在模板中出现多次，必须全量替换（replace 只换首处）
        .split("{{OUTPUT_LANG_NAME}}").join(steOutputLangName(outLang))
        .replace("{{ANALYSIS_PROFILE}}", formatProfile(analysis))
        .replace("{{OUTPUT_PROFILE}}", formatProfile(output))
        .split("{{SENTENCE_LIMIT}}").join(steLimitText(lang))
        // D334：v7 范例按材料语言选「同语言 / 跨语言」一份
        .split("{{EXAMPLE}}").join(contract === "v7" ? steExampleBlockV7(lang, matLang, sourceText) : steExampleBlock(lang));
      // D301：程序切句——模型按编号逐句解释，校验按编号核对组数
      const split = splitSentences(sourceText);
      const sentences = split.length ? split : [String(sourceText ?? "").trim()];
      const user = [
        structured ? `【原句】（共 ${sentences.length} 句）\n${sentences.map((s, i) => `[${i + 1}] ${s}`).join("\n")}` : `【选中文本】\n${sourceText}`,
        // v49.135（D302）：来源行 + 前后文（⟦⟧ 标出原句位置）
        ...explainContextBlocks(sourceText, context),
        `【材料语言】${matLang || (structured ? "未标注——请自检材料语言并写入 matLang" : "未标注——请自检材料语言并在 <!--ste:matLang=…--> 标记中报告")}`,
        `【解读语言】${outLang}（${steOutputLangName(outLang)}）`,
        // v48.74（D118 追加）：追问必须送达——此前 ste 分支丢掉 question，四个追问按钮与
        // 初次解读发出的请求逐字相同 ⇒ 回复几乎一样（模板侧另有「追问直答」条款配合）
        question ? `【用户追问】${question}` : ""
      ]
        .filter(Boolean)
        .join("\n\n");
      // D451：组件说明是固定内容 → 放 system 命中前缀缓存；本次优先哪几种只在 user 里点名
      const steKinds = question ? [] : (opts.presentation?.kinds ?? []).filter((k) => !STE_BLOCKED_KINDS.has(k) && !(contract === "v7" && k === "glossary"));
      const steAppendix =
        // D299 第三轮：简明解读同样可用组件（未传呈现计划时为空串——提示词基线逐字不变）；
        // D301：追问直答不带组件；结构化模式下组件写进 JSON components
        (question ? "" : presentationAppendix([], { catalog: opts.presentation?.catalog ?? false, ste: true, persons: opts.presentation?.persons, exclude: contract === "v7" ? ["glossary"] : [] }));
      // v48.103（D148）：受控语言改写是精度任务，0.7→0.3；v49.134（D301）：再降到 0.1（同输入多次生成的差异是「不稳定」的直接来源）。
      const base: ChatMessage[] = [
        { role: "system", content: sys + (steAppendix ? "\n" + steAppendix : "") },
        { role: "user", content: user + (steKinds.length ? `\n\n【优先考虑的组件】${steKinds.map((k) => (k === "flow" ? "mermaid 流程图" : k)).join("、")}` : "") }
      ];
      // v49.237 / D409：AI 解释输出只允许 nuispeak: 令牌，其余媒体链接经 stripAiMedia 降级为纯文本
      const cleanDelta = onDelta ? (acc: string) => onDelta(stripAiMedia(acc)) : undefined;
      if (!structured) return stripAiMedia(await aiGateway.chat(base, cleanDelta, STE_TEMPERATURE, onThinking, onCancelRegister, "ste"));
      // D334：施动者核对的出处＝原句 + 来源字段原值 + 前后文（不含提示词标签）
      const groundCtx = explainGroundText(context);
      return stripAiMedia(await runSteStructured(base, { outLang, sentences, source: sourceText, followUp: !!question, context: groundCtx, contract }, cleanDelta, onThinking, onCancelRegister));
    }
    const tpl = await window.promptsAPI?.get("reader-explain");
    const sys = tpl?.content || "你是阅读助手。";
    // v49.8（D182）：输出语言随界面语言——zh-CN 保持原文零变化（测试基线），其余语言注入指令行
    const langLine = getLocale() === "zh-CN" ? "" : `【输出语言】${steOutputLangName()}\n\n`;
    // v49.135（D302）：来源行 + 前后文（⟦⟧ 标出选文位置）；空段落不再留空行
    const blocks = explainContextBlocks(sourceText, context);
    // v49.278（D451）：带呈现计划 → 本地编排器（固定组件、固定顺序、各路并发）
    if (opts?.presentation) {
      const { runExplainAgent } = await import("./explainAgent"); // 按需加载，不进首屏
      return runExplainAgent({ text: sourceText, question, blocks, system: sys, langLine, outLang: plainLangName(steOutputLangName()), plan: opts.presentation, temperature: EXPLAIN_TEMPERATURE, onDelta, onThinking, onCancelRegister,
        onPending: opts.onPending, onType: opts.onType, onComposed: opts.onComposed,
        plain: (register) => cardGenerator.explain(sourceText, context, question, onDelta, onThinking, { ...opts, mode: "ste" }, register) });
    }
    const user = langLine + [`【选中文本】\n${sourceText}`, ...blocks, question ? `【用户追问】${question}` : "请解释这段文字。"].join("\n\n");
    // v49.237 / D409：AI 解释输出只允许 nuispeak: 令牌，其余媒体链接经 stripAiMedia 降级为纯文本
    const cleanDelta = onDelta ? (acc: string) => onDelta(stripAiMedia(acc)) : undefined;
    return stripAiMedia(
      await aiGateway.chat(
        [{ role: "system", content: sys }, { role: "user", content: user }],
        cleanDelta,
        // v49.135（D302）：解释是保真任务，0.7→0.3（同一输入时对时错的直接来源）
        EXPLAIN_TEMPERATURE,
        onThinking,
        onCancelRegister,
        "explain"
      )
    );
  },

  // v48.101（D146）：手动制卡「带入 AI 回答」生成链——按制卡规则对问题直答。
  // 只输出答案本身（最小信息原则）：无前缀、无铺垫、目标 ≤15 字；同语言作答；不编造出处。
  async answerForCard(question, context, onDelta, onCancelRegister) {
    const sys = [
      "你是间隔重复学习软件的制卡助手。用户正在手动制卡的问答题上请求生成答案。",
      "请严格遵守以下制卡规则作答：",
      "- 只输出答案本身：不重复问题、不加「答案：」等任何前缀、不写解释铺垫与客套；",
      "- 简短直接：优先一句话（目标 15 字以内），枚举类问题用顿号列出关键词，宁短勿长；",
      "- 与问题相同的语言作答；",
      "- 不确定时给出最主流的答案，禁止编造出处与数字。"
    ].join("\n");
    const user = [
      `【问题】\n${question}`,
      context ? `【材料引用（作答优先依据；未涵盖时可用通识补充）】\n${context}` : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    const cleanDelta = onDelta ? (acc: string) => onDelta(stripAiMedia(acc)) : undefined;
    return stripAiMedia(
      await aiGateway.chat(
        [
          { role: "system", content: sys },
          { role: "user", content: user }
        ],
        cleanDelta,
        0.4,
        undefined,
        onCancelRegister,
        "card_gen"
      )
    );
  }
};

// ---------- CardLintEngine（§8.4，纯本地静态规则） ----------
export interface LintIssue {
  ruleId: string;
  severity: "error" | "warn" | "info";
  message: string;
}

const CHANGEABLE = /(统计|版本|价格|政策|截至|目前|当前|最新)/;
/** D123 修订 4：手动制卡「标注日期」自动勾选的判据（与 L12 lint 同一份正则，口径一致） */
export function needsDateStamp(text: string): boolean {
  return CHANGEABLE.test(text);
}

export function lintCard(draft: {
  front?: string;
  back?: string;
  cardType?: string;
  cloze?: string | null;
  contextPrefix?: string | null;
  sourceRef?: unknown;
  dateStamp?: string | null;
  knowledgePointId?: string | null;
  clusterSize?: number;
  occlusion?: { assetPath?: string; rects?: unknown[]; shapes?: (OcclusionShape | null | undefined)[] | null } | null;
  tags?: string[] | null;
}): LintIssue[] {
  const issues: LintIssue[] = [];
  const front = draft.front || "";
  const back = draft.back || "";
  const cloze = draft.cloze || "";

  // L11（v15 语义修正）：遮挡卡缺的是「资产/区域」，不再误判 front 文本；
  // v25：区域既可由 rects 表达，也可由 shapes（矩形/椭圆/多边形）表达，二者取其一即算有效；
  // v29（D26）：放宽为「有 asset 即有效」——看图问答卡（rects 空数组挂图）合法
  if (
    draft.cardType === "imageOcclusion" &&
    !(draft.occlusion && draft.occlusion.assetPath)
  ) {
    issues.push({ ruleId: "L11", severity: "error", message: "图像遮挡卡缺少图像资产" });
  }
  if (back.replace(/\s/g, "").length > 60) {
    issues.push({ ruleId: "L1", severity: "warn", message: "back 信息过载（>60字），考虑拆分（规则4 最小信息）" });
  }
  if (/^(是|否|对|错|正确|错误|true|false)\.?$/i.test(back.trim())) {
    issues.push({ ruleId: "L2", severity: "warn", message: "是否题（规则：避免判断题）" });
  }
  if (/(有哪些|列举|分别列出)/.test(front)) {
    issues.push({ ruleId: "L3", severity: "warn", message: "集合型问法（规则9 避免集合）" });
  }
  if (cloze) {
    const holes = cloze.match(/\{\{c\d+::/g);
    if (holes && holes.length > 2) {
      issues.push({ ruleId: "L9", severity: "warn", message: "单卡挖空 >2 处（规则4/5）" });
    }
  }
  if (!draft.contextPrefix) {
    issues.push({ ruleId: "L5", severity: "info", message: "缺 contextPrefix 上下文前缀（规则16）" });
  }
  if (!draft.sourceRef) {
    issues.push({ ruleId: "L6", severity: "info", message: "缺来源 sourceRef（规则18）" });
  }
  if (front.length > 80) {
    issues.push({ ruleId: "L10", severity: "warn", message: "front 过长（>80字），模式匹配风险（规则12）" });
  }
  if (draft.knowledgePointId && draft.clusterSize === 1) {
    issues.push({ ruleId: "L8", severity: "info", message: "孤儿卡（该知识点下仅此一张）" });
  }
  if (!draft.dateStamp && CHANGEABLE.test(front + back)) {
    issues.push({ ruleId: "L12", severity: "info", message: "易变内容建议加 dateStamp（规则19）" });
  }
  // L16 宽容度标注（M1 覆盖报告缺口 L-C，对应 R2/R5 的 G7）：集合/开放式问法必须给出
  // 可字面判定的合格线，否则「答对」无法判定。
  const isCollectionAsk = /(列出|列举|有哪些|分别|包括|哪几种|几种)/.test(front);
  const hasTolerance = /(至少|最少|任一|之一|任意|不限于)/.test(front + back);
  if (isCollectionAsk && !hasTolerance) {
    issues.push({
      ruleId: "L16",
      severity: "warn",
      message: "开放式/集合型答案缺合格线标注（R5/R2 G7）——front 注明「至少回忆 N 种」，使答对可判定"
    });
  }
  // L13 前缀泄题：contextPrefix 的内容词与答案重叠（文档 §8.4 v10）
  const frontClean = front.replace(/\s/g, "");
  const backClean = back.replace(/\s/g, "");
  const prefix = (draft.contextPrefix || "").replace(/[:：\s]/g, "");
  if (prefix && prefix.length >= 2) {
    if (backClean.includes(prefix) || frontClean.replace(prefix, "").includes(prefix)) {
      issues.push({
        ruleId: "L13",
        severity: "warn",
        message: "前缀泄题：前缀与答案/问题内容重复，会直接提示答案（规则16）"
      });
    }
  }
  // L14 实体全名疑似缩略（R16 v10.1）：单字「X 说/认为/…」式姓氏引用，或中间点名单侧缺失
  const text = frontClean + backClean;
  if (/[\u4e00-\u9fa5]{1}(?=(说|指出|认为|主张|提出|批评|表示|写道|在《))/.test(text) && !/[•·]|\(|（/.test(text.slice(0, 30))) {
    // 粗筛：出现「单字+言说动词」且上下文无全名结构 — 提示确认
    issues.push({
      ruleId: "L14",
      severity: "warn",
      message: "疑似人名缩略（R16）：请确认使用完整全名（如「迈克尔·杨」而非「杨」）"
    });
  }
  // L17 标签超限（v48.60 / D101）：数量/长度/深度超限提示；阈值与 src/lib/tags.ts 同源（禁第二份）
  const tags = draft.tags ?? [];
  if (tags.length > TAG_MAX_PER_CARD) {
    issues.push({ ruleId: "L17", severity: "info", message: `标签超过 ${TAG_MAX_PER_CARD} 个，建议收敛到高频使用的少数标签` });
  }
  const overLen = tags.filter((t) => [...String(t)].length > TAG_MAX_LEN);
  if (overLen.length > 0) {
    issues.push({ ruleId: "L17", severity: "info", message: `标签超过 ${TAG_MAX_LEN} 字：「${overLen[0]}…」` });
  }
  const overDepth = tags.filter((t) => String(t).split("::").length > TAG_MAX_DEPTH);
  if (overDepth.length > 0) {
    issues.push({ ruleId: "L17", severity: "info", message: `标签层级超过 ${TAG_MAX_DEPTH} 层：「${overDepth[0]}」` });
  }
  // L18 观点性措辞缺归属（v48.77 / D121 §4.3，info 不阻断）：AI 卡与手动卡一视同仁；
  // 挖空卡 front 即带 {{cN::}} 的原文，needsAttribution 内部先剥语法
  if (needsAttribution(front || cloze, draft.contextPrefix)) {
    issues.push({
      ruleId: "L18",
      severity: "info",
      message: "含观点性措辞但未写明是谁的观点或在什么前提下成立（如「桑德尔认为…」「在…看来」）"
    });
  }
  return issues;
}

// ---------- 相似检索（§3.19） ----------
export const similaritySearch = {
  async findSimilar(cardText: string, k = 3) {
    return (await window.similarityAPI?.find(cardText, k)) ?? [];
  }
};

/**
 * v48.77（D121 §2.4）：相关已有卡语境（纯本地、零网络）——findSimilar(选区, 6) → cardsApi.get →
 * 过滤已删除/归档 → 单行格式（含答案，供 R21 发现答案冲突与限定缺失）。失败静默返回 []。
 */
export async function buildRelatedCardsContext(text: string): Promise<string[]> {
  try {
    const t = (text || "").trim();
    if (!t) return [];
    const hits = await similaritySearch.findSimilar(t.slice(0, 600), 6);
    const lines: string[] = [];
    for (const h of hits) {
      const card = await cardsApi.get(h.cardId).catch(() => null);
      if (!card) continue;
      if ((card as { isDeleted?: boolean }).isDeleted) continue;
      if (card.status === "archived") continue;
      lines.push(formatRelatedCardLine(card));
      if (lines.length >= 6) break;
    }
    return lines;
  } catch {
    return [];
  }
}

// ---------- 卡片持久化封装 ----------
/** v48.67（D111 §6.8-6 数据通道）：主进程轻量行集——无题面/答案/备注大列，排序/预设/页签/锚点闭包/按书 scope 全在渲染层消费 */
export interface BrowserMetaRow {
  id: string;
  bookId: string | null;
  docTitle: string | null;
  extractId: string | null;
  priority: number;
  status: string | null;
  cardType: string;
  fsrsState: string;
  suspended: boolean;
  isLeech: boolean;
  due: number | null;
  lapses: number;
  reps: number;
  mem: 0 | 1;
  createdAt: number;
  /** D158：卡片标签（无标签时省略）；仅供方案表格过滤 */
  tags?: string[];
  /** D158：卡片所挂知识点 id（未挂时省略）；仅供方案表格过滤 */
  kpId?: string;
}
export interface BrowserBooksEntry { id: string; title: string }
export interface BrowserMetaResult { fp: string; total: number; meta: BrowserMetaRow[]; books: BrowserBooksEntry[] }
export interface BrowserQueryResult { fp: string; meta: BrowserMetaRow[] }

/** v34（M12，§4.2-20）：今日队列视图——「今日该复习什么」的唯一口径（队列与统计同源） */
export interface TodayQueue {
  cards: (CardRecord & { docTitle?: string })[];
  deferred: (CardRecord & {
    docTitle?: string;
    /** 延后原因：kind=reviewed（同源卡今日已评分）/ revealed（同组今日放行名额已被占） */
    deferReason?: { siblingKey: string; kind: "reviewed" | "revealed"; siblingCardId: string | null; siblingFront: string };
  })[];
  now: number;
}

/** 延后原因：kind=reviewed（同源卡今日已评分）/ revealed（同组今日放行名额已被占） */
export type DeferredReason = NonNullable<TodayQueue["deferred"][number]["deferReason"]>;

/** v49.237 / D409：落库前把卡片文本字段里的草稿期媒体固化为 bookasset://（统一收口点，调用方无感） */
async function materializeCardRecord(card: unknown): Promise<unknown> {
  if (!card || typeof card !== "object") return card;
  const c = card as Record<string, unknown>;
  const keys = ["frontMarkdown", "backMarkdown", "backAttachmentMarkdown", "noteText", "mnemonic", "example"] as const;
  const texts = keys.map((k) => (typeof c[k] === "string" ? (c[k] as string) : ""));
  if (!texts.some((t) => mightNeedMaterialize(t))) return card;
  const ref = c.contextRef as { documentId?: string } | null | undefined;
  const ownerKey = await resolveMediaOwnerKey(texts, ref && typeof ref === "object" ? ref.documentId ?? null : null);
  const dictAudio = (c.dictJson as { audio?: string | null } | null | undefined)?.audio ?? null;
  const next: Record<string, unknown> = { ...c };
  for (const k of keys) {
    const v = c[k];
    if (typeof v !== "string" || !v) continue;
    const r = await materializeMedia(v, ownerKey, { dictAudio });
    if (r.markdown !== v) next[k] = r.markdown;
  }
  return next;
}

export const cardsApi = {
  create: async (card: unknown) => {
    const prepared = await materializeCardRecord(card);
    const r = (await window.cardsAPI?.create(prepared)) ?? { id: "" };
    // v49.0 / D174：ui/card-created（皮肤 API，建卡成功；cardsApi.create 为全建卡路径汇点）
    if (r?.id) {
      try {
        const { eventBus } = await import("./eventbus");
        const { UI_EVENTS } = await import("../skins/runtime/uiEvents");
        eventBus.emit(UI_EVENTS.cardCreated, {});
      } catch { /* 皮肤事件可选 */ }
    }
    return r;
  },
  update: async (card: unknown) => (await window.cardsAPI?.update(await materializeCardRecord(card))) ?? false,
  get: async (id: string) => ((await window.cardsAPI?.get(id)) ?? null) as CardRecord | null,
  /** v48.61（D103）：生成信息区只读 join（AI 卡批次/提示词/当时 CardLint） */
  genInfo: async (id: string) => ((await window.cardsAPI?.genInfo?.(id)) ?? null) as CardGenInfo | null,
  listDue: async () => ((await window.cardsAPI?.listDue()) ?? []) as (CardRecord & { docTitle?: string })[],
  // v34（M12，§4.2-20）：今日队列视图（放行卡 + 同源暂缓清单；ReviewView/CardBrowser 消费）
  todayQueue: async (now?: number) =>
    ((await window.cardsAPI?.todayQueue?.(now)) ?? { cards: [], deferred: [], now: Date.now() }) as TodayQueue,
  listAll: async () => ((await window.cardsAPI?.listAll()) ?? []) as (CardRecord & { docTitle?: string })[],
  // C-18c：计数/分组专用（主进程聚合，不再全量取卡到渲染层）
  countByExtract: async () =>
    ((await window.cardsAPI?.countByExtract?.()) ?? {}) as Record<string, number>,
  listWithKnowledgePoint: async () =>
    ((await window.cardsAPI?.listWithKnowledgePoint?.()) ?? []) as (CardRecord & { docTitle?: string })[],
  // v48.67（D111 §6.8-6 数据通道）：主进程过滤 + 分页取数
  listMeta: async () =>
    ((await window.cardsAPI?.listMeta?.()) ?? { fp: "", total: 0, meta: [], books: [] }) as BrowserMetaResult,
  queryIds: async (query: string) =>
    ((await window.cardsAPI?.queryIds?.(query)) ?? { fp: "", meta: [] }) as BrowserQueryResult,
  getWindow: async (ids: string[]) => ((await window.cardsAPI?.getWindow?.(ids)) ?? []) as (CardRecord & { docTitle?: string })[],
  siblingGroup: async (key: string) => ((await window.cardsAPI?.siblingGroup?.(key)) ?? []) as (CardRecord & { docTitle?: string })[],
  deferredToday: async (now?: number) =>
    ((await window.cardsAPI?.deferredToday?.(now)) ?? []) as Array<{ id: string; deferReason: DeferredReason }>,
  remove: async (id: string) => (await window.cardsAPI?.remove(id)) ?? false,
  // v22 撤销评分：review 传 fsrsBefore（评分前 FSRS 快照）方可撤销
  review: async (cardId: string, fsrsState: unknown, rating: string, durationMs?: number, fsrsBefore?: unknown) => {
    await window.cardsAPI?.review(cardId, fsrsState, rating, durationMs, fsrsBefore);
  },
  lastUndoableReview: async () =>
    (await window.cardsAPI?.lastUndoableReview()) as { logId: string; cardId: string; rating: string; reviewedAt: number } | null,
  undoReview: async () =>
    (await window.cardsAPI?.undoReview()) as
      | { ok: true; card: CardRecord; rating: string }
      | { ok: false; reason: string },
  // v23（§4.4.9）：persist 失败后的纯持久化重试（只重试持久化，绝不重执行业务 mutation）
  persistNow: async () => (await window.cardsAPI?.persistNow()) ?? false,
  skip: async (cardId: string) => {
    await window.cardsAPI?.skip(cardId);
  },
  setSuspended: async (id: string, suspended: boolean, reason?: string) =>
    (await window.cardsAPI?.setSuspended(id, suspended, reason)) ?? false,
  /** v48.22（D58 §6.8-6）：卡片批量（单事务 + 单次落盘） */
  batch: async (op: string, ids: string[], payload?: unknown): Promise<{ ok: boolean; count?: number; reason?: string }> =>
    ((await window.cardsAPI?.batch(op, ids, payload)) ?? { ok: false, reason: "API 不可用" }) as { ok: boolean; count?: number; reason?: string },
  /** v48.60（D101）：标签写入——items=[{id,tags[]}]（渲染层用 tags.ts 算好每卡终值，主进程只存储） */
  setTags: async (items: Array<{ id: string; tags: string[] }>): Promise<{ ok: boolean; count?: number; reason?: string }> =>
    ((await window.cardsAPI?.setTags?.(items)) ?? { ok: false, reason: "API 不可用" }) as { ok: boolean; count?: number; reason?: string },
  /** v48.60（D101）：标签词表（cards.tags_json ∪ extracts.tag_json 派生，主进程只读现算） */
  listTags: async (): Promise<TagVocabEntry[]> => ((await window.cardsAPI?.listTags?.()) ?? []) as TagVocabEntry[],
  updateLeech: async (id: string, patch: Record<string, unknown>) =>
    (await window.cardsAPI?.updateLeech(id, patch)) ?? false,
  resolveLeech: async (id: string, resolution: string, updates?: unknown) =>
    (await window.cardsAPI?.resolveLeech(id, resolution, updates)) ?? false,
  listLeech: async () => ((await window.cardsAPI?.listLeech()) ?? []) as CardRecord[],
  addIssue: async (issue: unknown) => (await window.issuesAPI?.add(issue)) ?? { id: "" },
  /** v49.110（D276，审计 #56）：批量写卡片问题——主进程单事务、恰一次 checkpoint（N 条逐条单写 = N 次）。
   *  逐条语义与 addIssue 一致，结果按入参顺序（{id} | false）；旧 preload 无 addMany 时回落逐条单写（行为不变）。 */
  addIssues: async (issues: unknown[]): Promise<Array<{ id: string } | false>> => {
    if (window.issuesAPI?.addMany) return (await window.issuesAPI.addMany(issues)) ?? [];
    const out: Array<{ id: string } | false> = [];
    for (const issue of issues) out.push(await cardsApi.addIssue(issue));
    return out;
  },
  listIssues: async (cardId: string) => ((await window.issuesAPI?.list(cardId)) ?? []) as CardIssueRecord[],
  resolveIssue: async (id: string) => (await window.issuesAPI?.resolve(id)) ?? false,
  setBatchStatus: async (id: string, status: string) => {
    await window.batchesAPI?.setStatus(id, status);
  }
};

export interface CardRecord {
  id: string;
  noteText: string;
  cardType: string;
  clozeOrds: number[];
  cardOrd: number;
  frontMarkdown: string;
  backMarkdown: string;
  /** v49.239 / D412：背面原声附件（独立列；空/NULL=无附件，旧卡不回填） */
  backAttachmentMarkdown?: string | null;
  /** v49.254 / D427：输入题的核对方式（非输入题为 null） */
  answerSpec?: AnswerSpec | null;
  contextPrefix: string | null;
  contextRef: {
    documentId?: string;
    extractId?: string;
    anchorText?: string;
    anchorRatio?: number;
    /** 阅读内核定位（v20）：结构级 CFI（绑定特定文档结构，非永久 ID） */
    cfi?: string;
    /** 章节索引兜底 */
    chapterIndex?: number;
    /** PDF 系页码定位（0 基，v28；v35 前类型漏声明但运行时已有） */
    pageIndex?: number;
    /** 生成该锚点时的阅读引擎版本（回归归因用） */
    readerEngineVersion?: string;
    /** 图片来源（v35）：engine=正文图片（可跳转）/ library=资源库选图（图不在书中，无定位锚） */
    imageSource?: "engine" | "library";
    /** 正文图片锚（v35）：alt/周边文字，用于阅读器端 locateImage 找回原图 */
    imageAnchor?: { alt?: string; contextText?: string };
    /** v48（M15，D41-⑥）：来源导图节点 id——学习状态只读映射与溯源（重生成沿 remap 解析） */
    mindmapNodeId?: string;
  } | null;
  mnemonic: string | null;
  example: string | null;
  sourceRef: { title?: string; author?: string; url?: string | null; page?: number | null } | null;
  dateStamp: string | null;
  priority: number;
  tags: string[];
  /** v48.60（D102，§4.1）：卡片生命周期（active/archived；NULL 视同 active） */
  status?: string | null;
  domain: string[];
  knowledgePointId: string | null;
  /** v25：rects 恒为包围盒（兼容旧渲染）；shapes 为精确轮廓（矩形/椭圆/多边形）；
   *  v30：regionScope="shared"=旧 v1 共享区域链路（json 含全图所有区域，按 cardOrd 单区高亮）；缺省=每卡自带（全 accent） */
  occlusionJson: {
    rects: { x: number; y: number; w: number; h: number; ord: number }[];
    assetPath: string;
    shapes?: OcclusionShape[] | null;
    regionScope?: string;
  } | null;
  // §4.1 契约：fsrs_json 全字段持久化（含 S/D/reps/lastReview）
  fsrs: { state?: string; due?: number; lapses?: number; reps?: number; stability?: number; difficulty?: number; learningSteps?: number; lastReview?: number | null };
  /** 仅写入意图标记（不落库）：updateCard 据此放行「重置为新卡」这一有意的调度后退（审计 A-1） */
  resetToNew?: boolean;
  leech: { isLeech?: boolean; suspended?: boolean; suspendedAt?: number | null; resolution?: string } | null;
  generatedBy: string;
  /** v34（M12，§4.16）：同源组标识——同一制卡来源单元的多张卡共享；NULL=不参与延后。只服务今日队列视图，不参与 FSRS */
  siblingKey: string | null;
  genBatchId: string | null;
  /** v46（M14-UM2，§4.18-10）：记忆溯源——{line: 逐字引用的记忆行, verified: 本地子串校验结果}；null=未用记忆 */
  memoryRefJson?: { line: string; verified: boolean } | null;
  /** v32（M7）：词典条目快照（providerId/word/normalizedWord/language/audio/kind…）——单词卡发音、溯源与按钮入位用 */
  dictJson: { providerId?: string; word?: string; speech?: string; normalizedWord?: string; language?: string; audio?: string | null; kind?: string; kinds?: string[]; snapshotAt?: number } | null;
  createdAt: number;
  updatedAt: number;
}

export interface CardIssueRecord {
  id: string;
  card_id: string;
  rule_id: string;
  severity: string;
  message: string;
  source: string;
  status: string;
}

/** v48.61（D103，D94 设计稿 §3.2）：生成信息区只读 join（cards:genInfo 输出） */
export interface CardGenInfo {
  card: CardRecord;
  /** 生成批次；手动卡 / gen_batch_id 缺失 / 批次行不存在时为 null */
  batch: {
    id: string;
    scope: string;
    status: string;
    createdAt: number;
    /** 生成时模型名快照（v48.61 起写入批次 context_json.model）；存量批次为 null（如实显示「—」） */
    model: string | null;
    promptTemplateId: string | null;
  } | null;
  /** 当时使用的提示词模板（scope/名称/版本）；批次或模板行缺失时为 null */
  template: { id: string; scope: string; name: string; version: number; isDefault: boolean; createdAt: number } | null;
  /** card_issues 按 card_id 全量（含已解决；「当时 CardLint 结果」） */
  issues: CardIssueRecord[];
}

// ---------- 易混对比卡（v30 D29 候选增强）：以当前卡为基准，AI 从已有卡语义检索易混卡后走对比模板产三件套 ----------

/**
 * v48.77（D121）：生成链路已不再调用本函数（改显式 A/B）；仅因 tests/m1.test.cjs（经预构建 bundle）仍断言其行为而保留导出。
 * 对比卡候选清单（纯函数供测试）：只排除基准卡本身——挂起卡保留（用户「标记并暂停」常是
 * 「疑似重复之后处理」，正是对比卡最该找回的候选，v30 复审修正）。排序=与基准卡同主领域的卡
 * 优先（易混是同领域现象），同域内按创建新→旧（listAll 序）；挖空卡展开显示；图片卡 front 无
 * 区分度改用 back；逐条截断 50 字、文本去重、总量 cap 500（个人库多年一般不超此数，接近全覆盖）。
 */
export function buildContrastCandidates(
  cards: {
    id: string;
    cardType: string;
    frontMarkdown: string;
    noteText: string;
    backMarkdown: string;
    domain?: string[] | null;
    leech?: { suspended?: boolean } | null;
  }[],
  baseId: string,
  baseDomain: string[] = [],
  cap = 500
): string[] {
  const primary = baseDomain[0] || "";
  const sameDomain: string[] = [];
  const rest: string[] = [];
  const seen = new Set<string>();
  for (const c of cards) {
    if (c.id === baseId) continue;
    let text: string;
    if (c.cardType === "cloze") text = parseCloze(c.frontMarkdown || c.noteText).render(null);
    else if (c.cardType === "imageOcclusion") text = `[图片卡] ${c.backMarkdown || c.noteText || ""}`;
    else text = c.frontMarkdown || c.noteText;
    text = text.replace(/\s+/g, " ").trim().slice(0, 50);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    (primary && c.domain && c.domain[0] === primary ? sameDomain : rest).push(text);
  }
  return [...sameDomain, ...rest].slice(0, cap);
}

/** 对比卡的一侧（卡 A / 卡 B）：用户已在辨析弹窗确定的易混对 */
export interface ContrastSide {
  front: string;
  back: string;
  title?: string | null;
  author?: string | null;
  anchor?: string | null;
}

function contrastSideBlock(label: "A" | "B", s: ContrastSide): string {
  const source = s.title
    ? `《${s.title}》${s.author ? " · " + s.author : ""}${s.anchor ? " · " + s.anchor : ""}`
    : "未知";
  return [`【卡 ${label}】`, `问题：${s.front}`, `答案：${s.back}`, `来源：${source}`].join("\n");
}

/**
 * 以用户确定的易混对 A/B 生成对比卡三件套（v30 D29；v48.77 D121 §3.3 ④ 改显式 A/B）：
 * material = A、B 两张卡的问题/答案/来源完整文本（不再发候选清单、不再让模型盲选 B），
 * focus = A、B 已由用户确定为易混对，按对比卡规则产三件套。提示词模板用 card-contrast
 * （front 自带「对照:A vs B」前缀），模板内容不变。title 取 A 的来源。
 */
export async function generateContrastDrafts(
  pair: { a: ContrastSide; b: ContrastSide },
  onProgress?: (chars: number) => void,
  onThinking?: (thinkChars: number) => void
): Promise<{ batchId: string; drafts: CardDraft[] }> {
  const material = `${contrastSideBlock("A", pair.a)}\n\n${contrastSideBlock("B", pair.b)}`;
  const focus = "这是对比卡生成：上面的【材料】是用户已确定的易混对（卡 A 与卡 B）。按对比卡规则产三件套（A 与 B 的区别 / A 的关键特征 / B 的关键特征）；禁止另选对照卡，禁止硬凑。";
  const { batchId, result } = await cardGenerator.generateCards(
    material,
    { title: pair.a.title ?? undefined, author: pair.a.author ?? undefined, focus },
    "card-contrast",
    onProgress,
    onThinking
  );
  return { batchId, drafts: result.cards };
}

/**
 * M7 单词制卡（v32，D31）：词典条目 + 阅读原句 → card-vocab 走七步管线产四卡；
 * 无 Key/失败时调用方可回退本地 buildVocabDrafts（词典候选卡走本地快照）。
 */
export async function generateVocabDrafts(
  entry: { word: string; reading?: string | null; pronunciation?: string | null; definitions: string[]; partOfSpeech?: string[]; examples?: string[]; source: string },
  sentence: string,
  onProgress?: (chars: number) => void,
  onThinking?: (thinkChars: number) => void
): Promise<{ batchId: string; drafts: CardDraft[] }> {
  const material = [
    `【词典条目】${entry.word}${entry.reading ? `（${entry.reading}）` : ""}${entry.pronunciation ? ` ${entry.pronunciation}` : ""}`,
    `释义：${entry.definitions.slice(0, 3).join("；")}`,
    entry.partOfSpeech?.length ? `词性：${entry.partOfSpeech.join("/")}` : "",
    `【阅读原句】${sentence}`,
    `【来源】${entry.source}`,
  ].filter(Boolean).join("\n");
  const { batchId, result } = await cardGenerator.generateCards(
    material,
    { title: entry.source },
    "card-vocab",
    onProgress,
    onThinking
  );
  return { batchId, drafts: result.cards };
}

/**
 * v34（M12，D33/§4.16）：同源组键建立（确定性，禁 AI 判定）。
 * 优先级：① 显式键（调用点给的结构性单元：翻转对 act:flip-* / 单词查词 / 对比动作 / 同图 img:*）
 * → ② 来源锚点键 src:<documentId>:<extractId|hash(anchorText)>，仅当制卡源文本 ≤ limit（短材料）
 * → ③ 无锚点但一次动作拆出多卡（per-blank 分答）→ act:split-<id>（结构性同源必须错日，与长度无关）
 * → ④ null（不参与延后：长选区各卡锚定不同知识点；无锚点单卡无同源对象）。
 * 纯函数：键规则矩阵由 tests/m12.test.cjs 锁定。
 */
export function siblingKeyFor(opts: {
  explicitKey?: string | null;
  contextRef?: { documentId?: string; extractId?: string; anchorText?: string } | null;
  sourceText?: string | null;
  limit?: number;
  /** 一次动作拆出的卡数（per-blank 分答拆卡 >1 时即使无锚点也必须建组，§4.16 item 5） */
  splitCount?: number;
  genId?: () => string;
}): string | null {
  if (opts.explicitKey) return opts.explicitKey;
  const genId = opts.genId ?? (() => globalThis.crypto?.randomUUID?.() ?? `r${Math.random().toString(36).slice(2)}`);
  const ref = opts.contextRef;
  if (ref?.documentId) {
    const srcLen = (opts.sourceText ?? "").length;
    const limit = Number.isInteger(opts.limit) && (opts.limit as number) > 0 ? (opts.limit as number) : 300;
    if (srcLen > limit) return null; // 长选区不建键（§4.16 item 5：避免「每天只准学一张」的阻塞）
    const anchorPart = ref.extractId || `h${fnv1a(ref.anchorText || "")}`;
    return `src:${ref.documentId}:${anchorPart}`;
  }
  if ((opts.splitCount ?? 1) > 1) return `act:split-${genId()}`;
  return null;
}

// FNV-1a 32 位：锚点文本 → 稳定短哈希（无 Node 依赖，渲染层/测试 bundle 通用）
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** v34（M12）：短材料阈值（settings.app.siblingBury.sourceTextLimit，默认 300）——制卡调用点统一经此读取 */
export async function burySourceTextLimit(): Promise<number> {
  try {
    const sb = await settingsStore.get<{ sourceTextLimit?: number } | null>("app", "siblingBury", null);
    if (sb && Number.isInteger(sb.sourceTextLimit) && (sb.sourceTextLimit as number) > 0) return sb.sourceTextLimit as number;
  } catch { /* 设置缺失用默认 */ }
  return 300;
}

/** D121 §1.3：sourceRef 装配——title 默认 sourceTitle；author 仅非空才写（已有 author 不覆盖） */
export function buildSourceRef(
  existing: CardRecord["sourceRef"] | undefined,
  sourceTitle?: string | null,
  sourceAuthor?: string | null
): CardRecord["sourceRef"] {
  const base = existing || (sourceTitle ? { title: sourceTitle } : null);
  if (!base) return null;
  const a = String(sourceAuthor ?? "").trim();
  if (a && !base.author) return { ...base, author: a };
  return base;
}

/**
 * AI 草稿接受入库（Reader 确认面板 / 复习对比卡确认框共用）：per-blank 展开、lint、S1 相似检索、落库。
 * 返回新建卡 id 列表（per-blank 拆卡时多张）。sourceTitle/contextRef 供来源与跳转原文锚点；
 * dictJson（M7 词典快照）随插入一次写入——cards:update 是全行 UPDATE，建卡后绝不能用 partial
 * 对象二次 update（曾把 front/back 等 17 列清空，用户实测 4 张空白卡）。
 * v34（M12）：siblingKey=调用点显式同源键（翻转对/单词四卡/对比动作）；sourceText=本次制卡源文本
 * （短材料锚点键的长度门控输入）；缺省时由 contextRef+sourceText 推导，per-blank 拆卡自动继承同键。
 */
/** 制卡时追加到题面或背面的组件 Markdown（D369 图片挖空 / D392 发音块共用）。
 *  v49.239 / D412：`kind:"audio"`＝朗读选区原声附件（不拼进 back，独立存 backAttachmentMarkdown）。 */
export type CardImageAttachment = { placement: "front" | "back"; markdown: string; kind?: "audio" };

/**
 * v49.237 / D409：附件在候选卡生成完成时按 placement 预拼到草稿（单一拼接点——预览与入库同一份文本，
 * 接受时不再二次追加）。cloze 卡背面为空时先按挖空答案格式化再追加（D369 语义不变）。
 * v49.239 / D412：`kind:"audio"` 的附件只写草稿 `backAttachmentMarkdown`（候选卡不显示、不污染 back），
 * 接受时由 createAcceptedCard 落独立列 `cards.back_attachment_markdown`。
 */
export function applyCardAttachment(d: CardDraft, attachment?: CardImageAttachment | null): CardDraft {
  if (!attachment || !attachment.markdown) return d;
  if (attachment.kind === "audio") {
    return { ...d, backAttachmentMarkdown: attachment.markdown };
  }
  const front = d.front || d.cloze || "";
  if (attachment.placement === "front") {
    return { ...d, front: [front, attachment.markdown].filter(Boolean).join("\n\n") };
  }
  const parsed = d.cardType === "cloze" && !(d.back || "").trim() ? parseCloze(front) : null;
  const ords = d.clozeOrds && d.clozeOrds.length ? d.clozeOrds : parsed ? parsed.ords : [];
  const back = parsed ? formatClozeAnswers(front, parsed.renderDetail(ords).maskedOrds) : (d.back || "");
  return { ...d, back: [back, attachment.markdown].filter(Boolean).join("\n\n") };
}

export async function createAcceptedCard(
  d: CardDraft,
  ctx: { sourceTitle?: string | null; /** D121 §1.3：书籍作者（非空才写入 sourceRef.author） */ sourceAuthor?: string | null; contextRef?: CardRecord["contextRef"]; dictJson?: unknown; siblingKey?: string | null; sourceText?: string | null; genBatchId?: string | null } = {}
): Promise<string[]> {
  const expanded = expandClozeDraft(d);
  const siblingKey = siblingKeyFor({
    explicitKey: ctx.siblingKey,
    contextRef: ctx.contextRef,
    sourceText: ctx.sourceText,
    limit: await burySourceTextLimit(),
    splitCount: expanded.length
  });
  const ids: string[] = [];
  // v49.138 / D305（设计稿 §4.2 第 4–5 步）：接受即确认归属——新知识点此刻才建（含 AI 第 1 版定义），卡片写正式 id
  let attributedKpId: string | null = null;
  if (d.kpAttribution && d.kpAttribution.label) {
    try {
      const r = await kgBridge()?.ensurePoint({
        label: d.kpAttribution.label,
        kpId: d.kpAttribution.kpId,
        definition: d.kpAttribution.definition,
        kind: d.kpAttribution.kind,
        sourceRef: ctx.contextRef || d.kpAttribution.quote ? { documentId: ctx.contextRef ? (ctx.contextRef as { documentId?: string }).documentId ?? null : null, ...(d.kpAttribution.quote ? { quote: d.kpAttribution.quote } : {}) } : null,
        atlasId: d.kpAttribution.atlasId ?? null,
        // v49.149 / D318：对照类型（缺省＝same，兼容旧草稿）
        atlasRel: d.kpAttribution.atlasId ? d.kpAttribution.atlasRel ?? "same" : null
      });
      attributedKpId = r?.id ?? null;
    } catch {
      attributedKpId = null; // 建点失败：卡照常入库，退回簇键链路
    }
  }
  for (const dd of expanded) {
    const cloze = dd.cardType === "cloze" ? dd.cloze || "" : "";
    const card = {
      noteText: dd.front || cloze,
      cardType: dd.cardType || "qa",
      frontMarkdown: dd.front || "",
      backMarkdown: dd.back || "",
      // v49.239 / D412：背面原声附件独立列（不混入 back_markdown；旧卡/无附件为 null）
      backAttachmentMarkdown: dd.backAttachmentMarkdown || null,
      answerSpec: dd.cardType === "typed" ? dd.answerSpec ?? null : null,
      // 同答卡存 []（渲染端约定空=遮全部 ord）；分答拆卡后每张带 [自己的 ord]
      clozeOrds: dd.clozeOrds ?? [],
      occlusionJson: dd.occlusion
        ? { rects: dd.occlusion.rects, assetPath: dd.occlusion.assetPath, shapes: dd.occlusion.shapes ?? null, regionScope: dd.occlusion.regionScope }
        : null,
      cardOrd: dd.ord ?? null,
      contextPrefix: dd.contextPrefix || null,
      contextRef: ctx.contextRef ?? null,
      mnemonic: dd.mnemonic || null,
      example: dd.example || null,
      sourceRef: buildSourceRef(dd.sourceRef, ctx.sourceTitle, ctx.sourceAuthor),
      dateStamp: dd.dateStamp || null,
      priority: dd.prioritySuggestion ?? 50,
      // v48.60（D101）：调用方传入的标签（如批注标签继承初值）原样落库；AI 草稿缺省 = []
      tags: dd.tags ?? [],
      domain: dd.domain ?? [],
      knowledgePointId: attributedKpId || dd.knowledgePointId || null,
      facet: normalizeFacet(dd.facet),
      // v41（K2-A，D38）：批次归组——AI 抽取归一的簇键（batch:<id>:<kp>）依据，消除跨材料 kp1 碰撞
      genBatchId: ctx.genBatchId || null,
      dictJson: ctx.dictJson ?? null,
      // v46（M14-UM2，§4.18-10）：记忆溯源——校验成功落 {line, verified:true}；
      // 校验失败但用户仍接受 = {line, verified:false}（浏览页标「来源存疑」，不自动改写）
      memoryRefJson: dd.memoryRef ? { line: dd.memoryRef, verified: dd.memoryRefValid === true } : null,
      siblingKey,
      generatedBy: "ai"
    };
    const issues = lintCard({
      front: card.frontMarkdown,
      back: card.backMarkdown,
      cardType: card.cardType,
      cloze,
      occlusion: card.occlusionJson ? { assetPath: card.occlusionJson.assetPath, rects: card.occlusionJson.rects } : null,
      contextPrefix: card.contextPrefix,
      sourceRef: card.sourceRef,
      dateStamp: card.dateStamp,
      knowledgePointId: card.knowledgePointId,
      tags: card.tags
    });
    // v49.237 / D409：attachment 已在候选卡生成时预拼进草稿（applyCardAttachment），接受时不再二次追加
    const created = await cardsApi.create(card);
    ids.push(created.id);
    // D276（审计 #56）：lint 问题一次批量写（原逐条 addIssue = N 次 checkpoint）；载荷与顺序原样
    await cardsApi.addIssues(issues.map((issue) => ({ cardId: created.id, ...issue, source: "lint" })));
    // 题面只有发音按钮时没有可比较的文字，不做相似检索（否则所有听音卡互相误报）
    const probe = dd.front || cloze;
    const similar = /[\p{L}\p{N}]/u.test(mediaPreviewText(probe)) ? await similaritySearch.findSimilar(probe, 2) : [];
    if (similar.length > 0) {
      await cardsApi.addIssue({
        cardId: created.id,
        ruleId: "S1",
        severity: "warn",
        message: `与已有卡相似（${Math.round(similar[0].score * 100)}%）：「${similar[0].front.slice(0, 30)}…」`,
        source: "lint"
      });
    }
  }
  // v41（K2-A，D38 触发方式①）：制卡顺带——本批接受的卡若带知识点簇，后台静默跑一轮 AI 抽取归一
  // （不阻塞、不弹窗、无 Key 静默跳过；结果以提案形式出现在「知识点」页签）
  if (ids.length) {
    const sources = expanded
      .map((dd) => ({
        knowledgePointId: attributedKpId ? "" : String(dd.knowledgePointId || "").trim(),
        genBatchId: ctx.genBatchId || null,
        documentId: ctx.contextRef?.documentId || null
      }))
      .filter((s) => s.knowledgePointId);
    // v49.141 / D308：制卡后后台「AI 整理」自动排队退役——R22 归属随卡确认；无归属的卡走图谱页「整理已有卡片」
    void sources;
  }
  return ids;
}

/**
 * 是否有可跳转的原文锚点（v35）：任一定位字段存在即 true。
 * 资源库选图（imageSource="library"）恒 false——图不在书中，无定位锚。
 */
export function hasSourceAnchor(ref: CardRecord["contextRef"]): boolean {
  if (!ref || !ref.documentId) return false;
  if (ref.imageSource === "library") return false;
  if (ref.cfi || ref.pageIndex != null || ref.chapterIndex != null) return true;
  if (ref.anchorText && ref.anchorText.trim()) return true;
  if (typeof ref.anchorRatio === "number" && ref.anchorRatio > 0) return true;
  if (ref.imageAnchor && (ref.imageAnchor.alt || ref.imageAnchor.contextText)) return true;
  return false;
}
