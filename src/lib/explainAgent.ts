// v49.278 / D451：AI 解释的本地编排器（ExplainAgent）。
// 固定流程、不自主调用工具：按内容类型选定组件与顺序 → 各组件一路请求并发 → 本地校验 → 按该顺序拼装。
// v49.279 / D452：顺序不再只有一种，见 explainTypes.ts；类型待 AI 复核时，正文先按本地判断开始写，判断一致就直接用。
// v49.280 / D453：plan.compose 存在时由 AI 出编排单（讲哪几节、用哪些组件、怎么排），本地只把关；编排失败才用上面的固定版式。
import { aiGateway, type ChatMessage } from "./ai";
import { t } from "./i18n";
import { stripAiMedia } from "./media/audioToken";
import { EXPLAIN_TYPES, type ExplainType, type LaneId, type Slot } from "./explainTypes";
import { AUTO_KINDS, NONE, autoSystem, componentSystem, entitySystem, parseMessages, textSystem, type PresentationKind, type PresentationPlan, type TextCover, type TextSection } from "./genui/prompt";
import { OUTLINE_USES, directSystem, outlineSystem, outlineTextSystem } from "./genui/outline";
import { chartGrounded } from "./genui/numbers";
import { FIXED_LAYOUT_MARK, UI_KIND_LABEL, groundBlock, parseUIBlock, type ImageCandidate } from "./genui/spec";

/** 事实类内容的温度（与 cards.ts 的 STE_TEMPERATURE 同值） */
const EXACT = 0.1;
/** 同时进行的附加请求上限（正文那一路不计）；本地模型与刚被限流时为 1 */
const LANE_LIMIT = 4;
const RATE_LIMIT_COOL_MS = 60_000;
const RATE_LIMIT_WAIT_MS = 1200;

const LANES: ReadonlySet<string> = new Set<LaneId>(["parse", "entities", "main", "extra", "glossary"]);
const isText = (x: Slot): x is TextSection => !LANES.has(x);

export interface ExplainRoute {
  /** 正文分段；空＝整段作答（追问 / 用户改写过的模板） */
  sections: TextSection[];
  lanes: { id: LaneId; kind?: PresentationKind }[];
  /** 从上到下的排列 */
  order: Slot[];
  cover?: TextCover;
}

/** 追问类型 → 固定组件（最先匹配者生效） */
const ASK_ROUTE: [RegExp, PresentationKind][] = [
  [/通俗|大白话|打个比方|类比|比喻|\bELI5\b|simple terms/i, "analogy"],
  [/严格定义|精确定义|区别|对比|比较|\bdifferences?\b|\bcompare\b/i, "compare"],
  [/举(个|几个|一个)?例|例子|实例|反例|\bexamples?\b/i, "examples"],
  [/为什么|原因|机制|\bwhy\b/i, "flow"]
];

const ASK_ORDER: Slot[] = ["parse", "direct", "entities", "main", "extra", "glossary"];
/** 路由（纯函数、零请求）：由内容类型与追问决定用哪些组件、怎么排 */
export function routeExplain(input: { text: string; question: string; plan: PresentationPlan; structured: boolean; hasSurrounding: boolean }): ExplainRoute {
  const { plan } = input;
  const q = input.question.trim();
  const type: ExplainType = plan.type ?? (plan.parse ? "sentence" : "general");
  const def = EXPLAIN_TYPES[type];
  const parse = q ? !!plan.parse : type === "sentence";
  let order: Slot[] = q ? ASK_ORDER : [...def.order];
  const has = (x: Slot) => order.includes(x);
  const lanes: ExplainRoute["lanes"] = [];
  if (parse) lanes.push({ id: "parse" });
  // 语句拆解已含术语与句子成分，不再重复
  const kinds = plan.kinds.filter((k) => k !== "glossary" && k !== "image" && !(parse && k === "breakdown"));
  if (q) {
    const asked = ASK_ROUTE.find(([re]) => re.test(q))?.[1];
    const [main, extra] = [...new Set(asked ? [asked, ...kinds.filter((k) => k === "formula")] : kinds)];
    if (main) lanes.push({ id: "main", kind: main });
    else if (plan.catalog && !parse) lanes.push({ id: "main" });
    if (extra) lanes.push({ id: "extra", kind: extra });
  } else if (def.main) {
    // 原理流程：判断为步骤时用步骤，否则流程图
    const steps = type === "process" && (plan.visual ? plan.visual === "steps" : kinds[0] === "steps");
    lanes.push({ id: "main", kind: steps ? "steps" : def.main });
    if (def.extra) lanes.push({ id: "extra", kind: def.extra });
  } else if (has("main") && plan.visual !== null) {
    const [main, extra] = [...new Set([...(plan.visual ? [plan.visual] : []), ...(plan.visual ? kinds.filter((k) => k === "formula") : kinds)])];
    if (main) lanes.push({ id: "main", kind: main });
    else if (plan.catalog) lanes.push({ id: "main" }); // 判断不出 → 让模型从固定清单里挑一个或不用
    if (extra) lanes.push({ id: "extra", kind: extra });
  }
  if (has("entities") && (plan.persons || plan.imagesOn)) lanes.push({ id: "entities" });
  if (!q && has("glossary") && plan.catalog && input.text.trim().length >= 12) lanes.push({ id: "glossary", kind: "glossary" });
  let sections = q || !input.structured ? [] : order.filter(isText).filter((x) => x !== "context" || input.hasSurrounding);
  if (!q && !input.structured) {
    // 整段作答：放在第一个文字段的位置
    const at = order.findIndex(isText);
    order = order.flatMap((x, i): Slot[] => (i === at ? ["direct"] : isText(x) ? [] : [x]));
    sections = [];
  }
  const kind = lanes.find((l) => l.id === "main")?.kind;
  const cover: TextCover | undefined = parse ? "parse" : !q && (kind === "lexeme" || kind === "classical" || kind === "argument") ? kind : undefined;
  return { sections, lanes, order, cover };
}

const SECTION_TAG = /^[ \t]*\[\[(direct|meaning|origin|points|intuition|reading|limits|context)\]\][ \t]*/gim;
/** 按标记切开正文；没有任何标记 → 整段归入第一段 */
export function splitSections(raw: string, first: TextSection = "direct"): Partial<Record<TextSection, string>> {
  const src = raw.replace(/(^|\n)[ \t]*\[{1,2}[a-z]*\]?$/, "$1"); // 流式中写了一半的标记不显示
  const hits = [...src.matchAll(SECTION_TAG)];
  if (!hits.length) return { [first]: src.trim() };
  const out: Partial<Record<TextSection, string>> = {};
  const lead = src.slice(0, hits[0].index).trim();
  hits.forEach((h, i) => {
    const key = h[1].toLowerCase() as TextSection;
    const body = src.slice((h.index ?? 0) + h[0].length, hits[i + 1]?.index ?? src.length).trim();
    out[key] = [i === 0 ? lead : "", out[key], body].filter(Boolean).join("\n\n");
  });
  return out;
}

const SECTION_TITLE: Record<Exclude<TextSection, "direct">, string> = {
  meaning: "在这里的意思", origin: "来历", points: "要点", intuition: "直观理解", reading: "怎么读这些数据", limits: "前提与局限", context: "语境"
};
/** 正文那一路不听要求也写了组件时去掉（含流式中尚未写完的一段），否则界面会出现两份 */
const BODY_COMPONENT = /```(?:nui|mermaid)[^\n]*(?:\n[\s\S]*?(?:\n```|$)|$)|```[a-z]*\s*\n\s*\{\s*"type"\s*:[\s\S]*?(?:\n```|$)/g;

type Slots = Partial<Record<LaneId, string>>;
const laneKind = (l: ExplainRoute["lanes"][number]) => (l.id === "parse" ? "parse" : l.id === "main" || l.id === "extra" ? l.kind : undefined);
/** 按路由给出的顺序拼装；确定会出现的组件先占位，可有可无的（术语、人物、模型自选）生成好再出现 */
export function composeExplain(route: ExplainRoute, text: string, slots: Slots, pending: ReadonlySet<LaneId>, source = ""): string {
  const first = route.order.find(isText) ?? "direct";
  const body = splitSections(stripAiMedia(text.replace(BODY_COMPONENT, "").trim()), first);
  // 模型写了没要求的段落：并入第一段，不丢内容
  const tagged = text.search(SECTION_TAG) >= 0; // 没按标记作答：整段原样显示，不冠小标题
  const stray = (Object.keys(body) as TextSection[]).filter((k) => !route.order.includes(k));
  if (stray.length) body[first] = [...stray.map((k) => body[k]), body[first]].filter(Boolean).join("\n\n");
  // 来历里的书名材料中没有、本地也核对不了：如实标明
  if (body.origin && [...body.origin.matchAll(/《([^》]+)》/g)].some((m) => !source.includes(m[1]))) body.origin += `\n\n*${t("出处由 AI 给出，未核实。")}*`;
  if (!Object.values(body).some(Boolean) && !Object.values(slots).some(Boolean)) return "";
  const parts = route.order.map((x) => {
    if (isText(x)) return !body[x] ? "" : x === "direct" || !tagged ? body[x] : `**${t(SECTION_TITLE[x])}**\n\n${body[x]}`;
    if (slots[x]) return slots[x];
    const lane = pending.has(x) ? route.lanes.find((l) => l.id === x) : undefined;
    const kind = lane && laneKind(lane);
    return kind ? `\`\`\`nui\n{"type":"pending","kind":"${kind}"}\n\`\`\`` : "";
  }).filter(Boolean);
  return parts.length ? [FIXED_LAYOUT_MARK, ...parts].join("\n\n") : "";
}
/** 还没好的部分的名称（中文键，界面翻译） */
export function pendingNames(route: ExplainRoute, pending: ReadonlySet<LaneId>, textDone: boolean): string[] {
  const names = route.lanes.filter((l) => pending.has(l.id)).map((l) => {
    const kind = laneKind(l);
    return kind ? UI_KIND_LABEL[kind] : l.id === "entities" ? "人物与配图" : l.id === "glossary" ? "术语表" : "图示";
  });
  return [...new Set([...(textDone ? [] : ["正文"]), ...names])];
}

/** 取出一路回答里通过本地校验的组件；材料不适合 → null（不重试），不合格 → 空串 */
export function validBlocks(raw: string, allowed: (type: string) => boolean, source: string, max: number): string | null {
  if (new RegExp(`^\\W*${NONE}\\W*$`).test(raw.trim())) return null;
  const ok: string[] = [];
  const fences = [...raw.matchAll(/```([a-z]*)[^\n]*\n([\s\S]*?)(?:\n```|$)/g)].map((m) => [m[1], m[2].trim()]);
  for (const [lang, body] of fences.length ? fences : [["", raw.trim()]]) {
    if (lang === "mermaid" || /^(flowchart|graph)\b/.test(body)) {
      if (allowed("flow") && /^(flowchart|graph)\b/.test(body) && body.includes("-->") && !/[〈〉]/.test(body)) ok.push("```mermaid\n" + body + "\n```");
      continue;
    }
    const r = parseUIBlock(body);
    if (!r.ok || !allowed(r.block.type)) continue;
    if (!groundBlock(r.block, source, { groundSource: source })) continue;
    // D453：汉字数字、万 / 亿、几成等写法换算后再比；由材料数字算出的也认
    if (r.block.type === "chart" && !chartGrounded(r.block.series.flatMap((x) => x.values.filter((v) => typeof v === "number")), r.block.unit, source)) continue;
    ok.push("```nui\n" + body + "\n```");
  }
  return ok.slice(0, max).join("\n\n");
}

// ---------- D453：编排单 ----------
/** 等编排单的上限；期间直答已在显示 */
export const OUTLINE_TIMEOUT_MS = 15_000;
/** 编排单已到、直答还没写完时，再等它这么久，好让正文不与它重复 */
const DIRECT_WAIT_MS = 1500;
/** 只防失控，与选文长短无关 */
const MAX_COMPONENTS = 4;
const MAX_TEXTS = 5;
export type OutlineUse = PresentationKind | "person";
export type OutlineItem = { text: string; focus: string } | { use: OutlineUse; focus: string };
export type Outline = { plain: true } | { items: OutlineItem[] };
const isTextItem = (x: OutlineItem): x is { text: string; focus: string } => "text" in x;
const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** 读编排单；格式不对 → null（回落固定版式）。空数组合法：直答已经够了 */
export function parseOutline(raw: string, allow: { persons: boolean; images: boolean; plain: boolean }): Outline | null {
  let v: { plain?: unknown; items?: unknown } | null;
  try {
    v = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  if (allow.plain && v?.plain === true) return { plain: true };
  if (!Array.isArray(v?.items)) return null;
  const items: OutlineItem[] = [];
  const seen = new Set<string>();
  let texts = 0, components = 0;
  for (const it of v.items as Record<string, unknown>[]) {
    const focus = line(it?.focus, 120);
    const title = line(it?.text, 40).replace(/^[#*\s]+|[*：:\s]+$/g, "");
    const use = line(it?.use, 20) as OutlineUse;
    // 模型有时把小节与组件写进同一项：两样都要
    if (title && !seen.has("t:" + title) && texts < MAX_TEXTS) {
      seen.add("t:" + title);
      texts++;
      items.push({ text: title, focus });
    }
    if (Object.prototype.hasOwnProperty.call(OUTLINE_USES, use)) {
      if (seen.has(use) || components >= MAX_COMPONENTS || (use === "person" && !allow.persons) || (use === "image" && !allow.images)) continue;
      seen.add(use);
      components++;
      items.push({ use, focus });
    }
  }
  return v.items.length && !items.length ? null : { items };
}

/** 编排单写给各路看的样子；文字小节带标记 */
export function outlineText(items: readonly OutlineItem[]): string {
  return items.map((it, i) => (isTextItem(it) ? `[[${i + 1}]] 文字「${it.text}」：${it.focus}` : `（${i + 1}）组件 ${it.use}：${it.focus}`)).join("\n");
}

const ORIGIN_TITLE = /来历|来源|出处|典故|词源|语源|由来|origin|etymolog|由来|語源/i;
/** 按编排单拼装。slots 以序号为键 */
export function composeOutline(items: readonly OutlineItem[], direct: string, text: string, slots: ReadonlyMap<number, string>, pending: ReadonlySet<number>, source = ""): string {
  const head = stripAiMedia(direct.replace(BODY_COMPONENT, "").trim()).replace(/^\**直答\**[:：]\**\s*/, "");
  const src = stripAiMedia(text.replace(BODY_COMPONENT, "").trim()).replace(/(^|\n)[ \t]*\[{1,2}\d*\]?$/, "$1");
  const body = new Map<number, string>();
  const first = items.findIndex(isTextItem);
  const hits = [...src.matchAll(/^[ \t]*\[\[(\d+)\]\][ \t]*/gm)];
  const add = (i: number, s: string) => {
    const at = items[i] && isTextItem(items[i]) ? i : first; // 写了没要求的小节：并入第一节，不丢内容
    if (at >= 0 && s.trim()) body.set(at, [body.get(at), s.trim()].filter(Boolean).join("\n\n"));
  };
  add(first, hits.length ? src.slice(0, hits[0].index) : src);
  hits.forEach((h, n) => add(Number(h[1]) - 1, src.slice((h.index ?? 0) + h[0].length, hits[n + 1]?.index ?? src.length)));
  const parts = items.map((it, i) => {
    if (!isTextItem(it)) return slots.get(i) || (pending.has(i) ? `\`\`\`nui\n{"type":"pending","kind":"${it.use}"}\n\`\`\`` : "");
    let s = body.get(i) ?? "";
    // 模型又写了一遍标题：去掉
    const top = s.split("\n", 1)[0], bare = (x: string) => x.replace(/[#*：:「」\s]/g, "");
    if (bare(top).replace(/^文字/, "") === bare(it.text).replace(/^文字/, "")) s = s.slice(top.length).trim();
    if (!s) return "";
    if (ORIGIN_TITLE.test(it.text) && [...s.matchAll(/《([^》]+)》/g)].some((m) => !source.includes(m[1]))) s += `\n\n*${t("出处由 AI 给出，未核实。")}*`;
    return hits.length ? `**${it.text}**\n\n${s}` : s;
  });
  const all = [head, ...parts].filter(Boolean);
  return all.length ? [FIXED_LAYOUT_MARK, ...all].join("\n\n") : "";
}

// ---------- 并发控制（全窗口共用） ----------
let active = 0;
let coolUntil = 0;
const waiting: (() => void)[] = [];
async function withSlot<T>(limit: number, run: () => Promise<T>): Promise<T> {
  while (active >= (Date.now() < coolUntil ? 1 : limit)) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await run();
  } finally {
    active--;
    waiting.splice(0).forEach((r) => r());
  }
}
const isRateLimit = (err: unknown) => (err as { code?: string } | null)?.code === "rate_limit";
/** 被限流：接下来一分钟只跑一路，稍等后重试一次 */
async function retryRateLimit<T>(run: () => Promise<T>, stopped: () => boolean): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!isRateLimit(err) || stopped()) throw err;
    coolUntil = Date.now() + RATE_LIMIT_COOL_MS;
    await new Promise((r) => setTimeout(r, RATE_LIMIT_WAIT_MS));
    if (stopped()) throw err;
    return run();
  }
}

/** 非拉丁文字（日、韩、俄、阿……）的拆解要写读音与活用，不思考时经常出错 → 首次就用低强度思考 */
const NON_LATIN_LETTER = /[^\p{Script=Latin}\P{L}]/u;

export interface ExplainAgentInput {
  text: string;
  question: string | null;
  /** 来源行与前后文（explainContextBlocks 的结果） */
  blocks: string[];
  system: string;
  langLine: string;
  outLang: string;
  plan: PresentationPlan;
  temperature: number;
  onDelta?: (acc: string) => void;
  /** 还在生成的部分；空数组＝全部完成 */
  onPending?: (parts: string[]) => void;
  /** 内容类型已确定 */
  onType?: (type: ExplainType) => void;
  /** D453：已按 AI 的编排单生成 */
  onComposed?: () => void;
  /** 判断为长难句 → 改走简明解读 */
  plain?: (onCancelRegister: (cancel: () => void) => void) => Promise<string>;
  onThinking?: (n: number) => void;
  onCancelRegister?: (cancel: () => void) => void;
}

export async function runExplainAgent(input: ExplainAgentInput): Promise<string> {
  const { text, blocks, outLang } = input;
  const question = input.question ?? "";
  const structured = input.system.includes("【回答结构】");
  const composing = !!input.plan.compose && !question && structured;
  let plan: PresentationPlan = input.plan.compose?.judge && !composing && !question ? { ...input.plan, judge: input.plan.compose.judge() } : input.plan;
  // 用户改写过、不再含默认结构的模板：不强加分段
  const routeOf = (p: PresentationPlan) => routeExplain({ text, question, plan: p, structured, hasSurrounding: blocks.some((b) => b.startsWith("【前后文")) });
  let route = routeOf(plan);
  const source = [text, ...blocks, question].filter(Boolean).join("\n");
  // 固定内容全部进 system，变动内容只在 user：命中服务商的前缀缓存
  const material = [`【选中文本】\n${text}`, ...blocks, question ? `【用户追问】${question}` : ""].filter(Boolean).join("\n\n");

  const cancels = new Set<() => void>();
  let cancelled = false;
  let abort: (e: Error) => void = () => {};
  const aborted = new Promise<never>((_, reject) => { abort = reject; });
  aborted.catch(() => undefined);
  const cancelAll = () => {
    cancelled = true;
    abort(new Error("已停止"));
    const all = [...cancels];
    cancels.clear();
    all.forEach((c) => c());
  };
  input.onCancelRegister?.(cancelAll);
  const chat = async (messages: ChatMessage[], o: { stream?: (acc: string) => void; temperature: number; lane?: { policy: "explain" | "parse" | "component" | "route"; escalate?: boolean }; onCancel?: (c: () => void) => void }) => {
    if (cancelled) throw new Error("已取消");
    let mine: (() => void) | null = null;
    try {
      // 附加请求记为 other：一次解释在行为统计里只算一次
      return await aiGateway.chat(messages, o.stream, o.temperature, o.lane ? undefined : input.onThinking, (c) => { mine = c; cancels.add(c); o.onCancel?.(c); }, o.lane ? "other" : "explain", o.lane);
    } finally {
      if (mine) cancels.delete(mine);
    }
  };

  /** D453：直答已经写好（编排单没拿到，改用固定版式）→ 正文不再写直答 */
  let given = "";
  const finish = (raw: string) => (given ? `[[direct]]\n${given}\n\n${raw}` : raw);
  const textOf = (rt: ExplainRoute) => input.system + textSystem(given ? rt.sections.filter((x) => x !== "direct") : rt.sections, rt.cover);
  let body = "";
  const slots: Slots = {};
  const pending = new Set<LaneId>();
  let textDone = false;
  /** 类型还没定时先不显示 */
  let live = !plan.judge;
  const emit = () => {
    if (cancelled || !live) return;
    input.onPending?.(pendingNames(route, pending, textDone));
    const md = composeExplain(route, body, slots, pending, source);
    if (md) input.onDelta?.(md);
  };

  const ask = (system: string, escalate = false, more = "") =>
    chat([{ role: "system", content: system }, { role: "user", content: material + more }], { temperature: input.temperature, lane: { policy: "component", escalate } });
  const translate = async (policy: "parse" | "component") =>
    stripAiMedia((await chat([{ role: "system", content: `把用户给出的文字译成通顺的${plan.outLang ?? outLang}。只输出译文。` }, { role: "user", content: text }], { temperature: EXACT, lane: { policy } })).trim());
  /** 人物名牌与配图对象 */
  const entities = async (persons: boolean, images: boolean): Promise<string> => {
    const found: ImageCandidate[] = !images ? [] : plan.loadImages ? await plan.loadImages().catch(() => []) : [...(plan.images ?? [])];
    const hints = found.filter((i) => i.kind !== "person").map((i) => i.name);
    const user = material + (hints.length ? `\n\n【本地图库在材料里识别到的名称（仅供参考）】${hints.join("、")}` : "");
    const raw = await chat([{ role: "system", content: entitySystem({ persons, images }) }, { role: "user", content: user }], { temperature: EXACT, lane: { policy: "component" } });
    return validBlocks(raw, (k) => (k === "person" && persons) || (k === "image" && images), source, 5) ?? "";
  };
  /** 一种指定的组件：不合格时用低强度思考重做一次；材料不适合则不显示。more＝编排单里对它的要求 */
  const component = async (kind: PresentationKind, more = ""): Promise<string> => {
    // 词条与原文注释只认选文本身，不认前后文
    const from = kind === "lexeme" || kind === "classical" ? text : source;
    for (let i = 0; i < (kind === "glossary" ? 1 : 2); i++) {
      const got = validBlocks(await ask(componentSystem(kind, outLang, !!more), i > 0, more), (k) => k === kind, from, 1);
      if (got) return got;
      if (got === null) break;
    }
    // 正文按约定不写译文：注释没做成时补一份译文
    return kind === "classical" ? translate("component") : "";
  };
  const runLane = async ({ id, kind }: ExplainRoute["lanes"][number]): Promise<string> => {
    if (id === "parse") {
      const messages = parseMessages(text, blocks, plan.outLang ?? outLang);
      for (const escalate of NON_LATIN_LETTER.test(text) ? [true] : [false, true]) {
        const ok = validBlocks(await chat(messages, { temperature: EXACT, lane: { policy: "parse", escalate } }), (k) => k === "parse", text, 2);
        if (ok) return ok;
      }
      // 拆解始终不合格：至少给出整句译文
      return translate("parse");
    }
    if (id === "entities") return entities(!!plan.persons, !!plan.imagesOn);
    if (!kind) return validBlocks(await ask(autoSystem(outLang)), (k) => (AUTO_KINDS as readonly string[]).includes(k), source, 1) ?? "";
    return component(kind);
  };

  // 正文先发，不等任何本地准备
  const startText = (rt: ExplainRoute) => {
    const system = textOf(rt);
    const run = { system, acc: "", dropped: false, stop: undefined as (() => void) | undefined, done: Promise.resolve("") };
    run.done = retryRateLimit(
      () => chat([{ role: "system", content: system }, { role: "user", content: input.langLine + material + (given ? `\n\n【已显示的直答】\n${given}` : "") + (question ? "" : "\n\n请解释这段文字。") }], {
        temperature: input.temperature,
        onCancel: (c) => { run.stop = c; },
        stream: input.onDelta ? (acc) => { if (run.dropped) return; run.acc = acc; body = finish(acc); emit(); } : undefined
      }),
      () => cancelled || run.dropped
    );
    run.done.catch(() => undefined); // 判断期间先失败：等到真正取用时再报
    return run;
  };
  const drop = (run: ReturnType<typeof startText> | null) => { if (run) { run.dropped = true; run.stop?.(); } };

  // ---------- D453：直答先行，同时出编排单 ----------
  if (plan.compose && composing) {
    const { focus, allowPlain } = plan.compose;
    const allow = { persons: !!plan.persons, images: !!plan.imagesOn, plain: !!allowPlain && !!input.plain };
    let direct = "", rest = "", items: OutlineItem[] = [];
    let dropped = false, directDone = false, bodyDone = false;
    const filled = new Map<number, string>();
    const waitingFor = new Set<number>();
    const show = () => {
      if (cancelled || dropped) return;
      const names = items.flatMap((it, i) => (!isTextItem(it) && waitingFor.has(i) ? [it.use === "person" || it.use === "image" ? "人物与配图" : UI_KIND_LABEL[it.use]] : []));
      input.onPending?.([...new Set([...(bodyDone && directDone ? [] : ["正文"]), ...names])]);
      const md = composeOutline(items, direct, rest, filled, waitingFor, source);
      if (md) input.onDelta?.(md);
    };
    let stopDirect: (() => void) | undefined;
    const directRun = retryRateLimit(
      () => chat([{ role: "system", content: input.system + directSystem }, { role: "user", content: input.langLine + material }], {
        temperature: input.temperature, onCancel: (c) => { stopDirect = c; }, stream: input.onDelta ? (acc) => { direct = acc; show(); } : undefined
      }),
      () => cancelled || dropped
    ).then((r) => { direct = r; directDone = true; show(); return r; });
    directRun.catch(() => undefined);

    const refs = Object.values(EXPLAIN_TYPES).filter((d) => d.order.includes("main") && d.main !== "lexeme").map((d) => `${d.label}（${d.hint}）${d.main ? `：常用 ${[d.main, d.extra].filter(Boolean).join("、")}` : ""}`);
    const want = focus ? `\n\n【用户指定的侧重方向】${EXPLAIN_TYPES[focus].label}：${EXPLAIN_TYPES[focus].hint}。按这个方向安排，但仍不要硬凑组件。` : "";
    let stopOutline: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const outline = await Promise.race([
      retryRateLimit(() => chat([{ role: "system", content: outlineSystem({ refs, persons: allow.persons, images: allow.images, plain: allow.plain, outLang }) }, { role: "user", content: material + want }], { temperature: EXACT, lane: { policy: "route" }, onCancel: (c) => { stopOutline = c; } }), () => cancelled)
        .then((raw) => parseOutline(raw, allow), () => null),
      new Promise<null>((r) => { timer = setTimeout(() => { stopOutline?.(); r(null); }, OUTLINE_TIMEOUT_MS); }),
      aborted
    ]).finally(() => clearTimeout(timer));
    if (cancelled) throw new Error("已停止");

    if (outline && "plain" in outline && input.plain) {
      dropped = true;
      stopDirect?.();
      input.onType?.("plain");
      return input.plain((c) => cancels.add(c));
    }
    if (outline && "items" in outline) {
      input.onComposed?.();
      items = outline.items;
      const texts = items.some(isTextItem);
      bodyDone = !texts;
      let failed = false;
      items.forEach((it, i) => { if (!isTextItem(it)) waitingFor.add(i); });
      show();
      const sheet = `\n\n【编排单】\n${outlineText(items)}`;
      const bodyRun = !texts ? Promise.resolve("") : (async () => {
        await Promise.race([directRun.catch(() => ""), new Promise((r) => setTimeout(r, DIRECT_WAIT_MS))]);
        const user = `${input.langLine}${material}${directDone ? `\n\n【已显示的直答】\n${direct}` : ""}${sheet}`;
        return retryRateLimit(
          () => chat([{ role: "system", content: input.system + outlineTextSystem }, { role: "user", content: user }], {
            temperature: input.temperature, lane: { policy: "explain" }, stream: input.onDelta ? (acc) => { rest = acc; show(); } : undefined
          }),
          () => cancelled
        );
      })();
      // 直答已在屏幕上：后面的正文失败时保留直答并如实说明，不整段报错
      const bodySettled = bodyRun.then((r) => { rest = r; }, () => { if (!cancelled) failed = true; }).then(() => { bodyDone = true; show(); });
      const lanes = items.map(async (it, i) => {
        if (isTextItem(it)) return;
        // 人物与配图合为一次请求，结果放在先出现的那一项
        const pair = it.use === "person" || it.use === "image";
        const at = pair ? items.findIndex((x) => !isTextItem(x) && (x.use === "person" || x.use === "image")) : i;
        try {
          if (at === i) {
            const has = (u: OutlineUse) => items.some((x) => !isTextItem(x) && x.use === u);
            const more = `${sheet}\n\n你负责第 ${i + 1} 项：${it.use}，要帮读者看懂「${it.focus}」。只写这一项，不重复其他项的内容。`;
            filled.set(i, await withSlot(LANE_LIMIT, () => retryRateLimit(() => (pair ? entities(has("person"), has("image")) : component(it.use as PresentationKind, more)), () => cancelled)));
          }
        } catch { /* 组件失败不影响正文 */ }
        waitingFor.delete(i);
        show();
      });
      try {
        await directRun;
      } catch (err) {
        cancelAll();
        throw err;
      }
      await Promise.all([bodySettled, ...lanes]);
      const md = composeOutline(items, direct, rest, filled, new Set(), source);
      return failed ? `${md}\n\n*${t("后面的内容没有生成成功，可以重新解释。")}*` : md;
    }
    // 编排单没拿到：保留直答，后面按本地判断的类型用固定版式
    try {
      given = await directRun;
    } catch (err) {
      cancelAll();
      throw err;
    }
    dropped = true;
    body = finish("");
    route = routeOf(plan);
  }
  let run = plan.type === "plain" ? null : startText(route);
  if (plan.judge) {
    const judged = await Promise.race([plan.judge, aborted]);
    plan = { ...plan, ...judged, judge: undefined };
    route = routeOf(plan);
  }
  if (plan.type) input.onType?.(plan.type);
  if (plan.type === "plain" && input.plain) {
    drop(run);
    return input.plain((c) => cancels.add(c));
  }
  if (!run || run.system !== textOf(route)) {
    drop(run);
    body = finish("");
    run = startText(route);
  }
  live = true;
  route.lanes.forEach((l) => pending.add(l.id));
  emit(); // 判断期间已写出的正文立即显示

  const answer = run.done;
  const rest = (async () => {
    // 本地模型一次只能算一路：等正文写完再依次补组件
    const local = await aiGateway.getConfig().then((c) => c?.preset === "local", () => false);
    if (local) await answer.catch(() => undefined);
    await Promise.all(route.lanes.map(async (lane) => {
      try {
        slots[lane.id] = await withSlot(local ? 1 : LANE_LIMIT, () => retryRateLimit(() => runLane(lane), () => cancelled));
      } catch { /* 附加组件失败不影响正文 */ }
      pending.delete(lane.id);
      emit();
    }));
  })();
  try {
    body = finish(await answer);
  } catch (err) {
    cancelAll();
    throw err;
  }
  textDone = true;
  emit();
  await rest; // 正文已完成：此时停止只放弃还没好的组件
  return composeExplain(route, body, slots, new Set(), source);
}
