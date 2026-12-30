// v49.291 / D464：AI 解释的本地编排。一个主笔写整篇；写到需要组件的地方写一行信号，这里立即并行去做，
// 先占位、做好即填入，做不成就收起。讲什么、怎么排由主笔决定，本地只负责：认信号、去重、限并发、核对组件内容。
import { aiGateway, type ChatMessage } from "./ai";
import { t } from "./i18n";
import { stripAiMedia } from "./media/audioToken";
import { NONE, parseMessages } from "./genui/prompt";
import { dictFence, lookupSelection, lookupWords } from "./genui/dictLocal";
import { SIGNAL_ALIAS, isWriterKind, kindSystem, writerSystem, type WriterKind } from "./genui/writer";
import { diagramNumbers, parseDiagram } from "./genui/diagram";
import { chartGrounded, comparableQuantities } from "./genui/numbers";
import { shouldParse } from "./genui/parseDetail";
import { FIXED_LAYOUT_MARK, UI_KIND_LABEL, groundBlock, parseUIBlock } from "./genui/spec";

/** 事实类内容的温度（与 cards.ts 的 STE_TEMPERATURE 同值） */
const EXACT = 0.1;
/** 同时进行的组件请求上限（正文那一路不计）；本地模型与刚被限流时为 1 */
const LANE_LIMIT = 6;
/** 只防失控，不是设计上的数量限制 */
const MAX_COMPONENTS = 16;
/** 选词后先查本机词典，至多等这么久再请主笔动笔 */
const DICT_WAIT_MS = 800;
const RATE_LIMIT_COOL_MS = 60_000;
const RATE_LIMIT_WAIT_MS = 1200;

// ---------- 信号 ----------
export interface Signal {
  kind: WriterKind;
  what: string;
  points: string;
  /** 去重与占位用；同一个东西只做一次 */
  key: string;
}
export type Segment = { text: string } | { signal: Signal };
const SIGNAL = /[`*]*\[\[[ \t]*([a-z]+)[ \t]*(?:[|｜]([^\n]*?))?\]\][`*]*/g;
/** 流式中写了一半的信号不显示 */
const UNFINISHED = /[`*]*\[(?:\[(?:(?!\]\])[^\n])*)?$/;
/** 主笔不听要求直接写了组件：去掉（含尚未写完的一段），否则源码会露在正文里 */
const RAW_COMPONENT = /```(?:nui|mermaid)[^\n]*(?:\n[\s\S]*?(?:\n```|$)|$)|```[a-z]*\s*\n\s*\{\s*"type"\s*:[\s\S]*?(?:\n```|$)/g;
/** 一次解释里只会有一个的组件 */
const ONCE: ReadonlySet<WriterKind> = new Set<WriterKind>(["parse", "classical", "argument"]);
const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
const clip = (s: string | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** 把主笔写的内容切成文字与信号。信号写在行内时，组件放在这一行之后；重复、未知或不可用的信号去掉 */
export function parseDraft(raw: string, allow: (kind: WriterKind) => boolean = () => true): Segment[] {
  const src = raw.replace(RAW_COMPONENT, "").replace(UNFINISHED, "");
  const out: Segment[] = [];
  const seen = new Set<string>();
  let text: string[] = [];
  let fenced = false;
  const flush = () => {
    const body = text.join("\n").trim();
    if (body) out.push({ text: body });
    text = [];
  };
  for (const line of src.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (fenced || !line.includes("[[")) { text.push(line); continue; }
    const found: Signal[] = [];
    const left = line.replace(SIGNAL, (whole, said: string, rest: string | undefined) => {
      const name = SIGNAL_ALIAS[said] ?? said; // 词条先查本机词典；流程、步骤等都归图表
      if (!isWriterKind(name)) return rest === undefined ? whole : "";
      const [what, ...more] = (rest ?? "").split(/[|｜]/);
      const signal = { kind: name, what: clip(what, 160), points: clip(more.join("；"), 300) };
      const subject = fold(signal.what);
      const key = ONCE.has(name) ? name : `${name === "entity" || name === "image" ? "thing" : name}:${subject}`;
      if (!allow(name) || seen.has(key) || seen.size >= MAX_COMPONENTS || (!subject && !ONCE.has(name))) return "";
      seen.add(key);
      found.push({ ...signal, key });
      return "";
    });
    if (left.replace(/^[\s>*+-]+/, "").trim()) text.push(left.trimEnd());
    if (found.length) {
      flush();
      out.push(...found.map((signal) => ({ signal })));
    }
  }
  flush();
  return out;
}

/** 数量内容主笔没有配图时补一个图表：放在第一段之后（D467） */
export function addChart(segs: readonly Segment[], quantities: readonly string[]): Segment[] {
  if (!quantities.length || segs.some((s) => "signal" in s && (s.signal.kind === "chart" || s.signal.kind === "scale"))) return [...segs];
  const at = segs.findIndex((s) => "text" in s);
  if (at < 0) return [...segs];
  const text = (segs[at] as { text: string }).text;
  const cut = text.indexOf("\n\n");
  const split = cut > 0 && !text.slice(0, cut).includes("```");
  const head = split ? text.slice(0, cut) : text, tail = split ? text.slice(cut).trim() : "";
  const signal: Signal = { kind: "chart", what: "选文里的数量关系", points: `把这些数量画出来，让读者一眼看出大小、变化或构成：${quantities.join("；")}`.slice(0, 300), key: "chart:auto" };
  return [...segs.slice(0, at), { text: head }, { signal }, ...(tail ? [{ text: tail }] : []), ...segs.slice(at + 1)];
}

/** 拼出要显示的 Markdown。语句拆解始终在最上方（D434） */
export function composeDraft(segs: readonly Segment[], done: ReadonlyMap<string, string>): string {
  const top: string[] = [], rest: string[] = [];
  for (const s of segs) {
    if ("text" in s) { rest.push(stripAiMedia(s.text)); continue; }
    const { key, kind, what } = s.signal;
    const md = done.get(key) ?? "```nui\n" + JSON.stringify({ type: "pending", kind, label: kind === "parse" ? "" : what.slice(0, 40) }) + "\n```";
    if (md) (kind === "parse" ? top : rest).push(md);
  }
  const parts = [...top, ...rest];
  return parts.length ? [FIXED_LAYOUT_MARK, ...parts].join("\n\n") : "";
}

/** 取出一路回答里通过本地核对的组件；材料不适合 → null（不重试），不合格 → 空串 */
export function validBlocks(raw: string, allowed: (type: string) => boolean, source: string, max: number, ground = source): string | null {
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
    if (!groundBlock(r.block, ground, { groundSource: source })) continue;
    // D453：汉字数字、万 / 亿、几成等写法换算后再比；由材料数字算出的也认
    if (r.block.type === "chart" && !chartGrounded(r.block.series.flatMap((x) => x.values.filter((v) => typeof v === "number")), r.block.unit, source)) continue;
    ok.push("```nui\n" + body + "\n```");
  }
  return ok.slice(0, max).join("\n\n");
}

/** 图表的核对：至多两张、类型不同；不合格时给出原因，交给 AI 改一次 */
export function validCharts(raw: string, source: string, ground: string): { md: string; error: string } | null {
  if (new RegExp(`^\\W*${NONE}\\W*$`).test(raw.trim())) return null;
  const ok = new Map<string, string>();
  let error = "没有按格式输出代码块";
  const fences = [...raw.matchAll(/```[a-z]*[^\n]*\n([\s\S]*?)(?:\n```|$)/g)].map((m) => m[1].trim());
  for (const body of fences.length ? fences : [raw.trim()]) {
    let o: unknown;
    try { o = JSON.parse(body); } catch { error = "JSON 不完整或格式错误"; continue; }
    if (!o || typeof o !== "object" || Array.isArray(o)) continue;
    const r = parseDiagram(o as Record<string, unknown>);
    if (!r.ok) { error = r.error; continue; }
    if (!groundBlock(r.block, ground, { groundSource: source })) { error = "还留着〈…〉占位"; continue; }
    if (!chartGrounded(diagramNumbers(r.block), r.block.unit, source)) { error = "有的数字在材料里找不到，也不能由材料里的数字算出。改用材料里的数字，或换成不需要数字的图"; continue; }
    if (!ok.has(r.block.kind)) ok.set(r.block.kind, "```nui\n" + JSON.stringify(r.block) + "\n```");
  }
  return { md: [...ok.values()].slice(0, 2).join("\n\n"), error };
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
let researchSeq = 0;

export interface ExplainAgentInput {
  text: string;
  question: string | null;
  /** 来源行与前后文（explainContextBlocks 的结果） */
  blocks: string[];
  /** reader-explain 模板 */
  system: string;
  langLine: string;
  outLang: string;
  /** 配图开关 */
  images: boolean;
  /** 母语；其余语言的句子固定先出语句拆解。缺省按中文 */
  nativeLangs?: readonly string[];
  temperature: number;
  onDelta?: (acc: string) => void;
  /** 还在生成的部分（中文键）；空数组＝全部完成 */
  onPending?: (parts: string[]) => void;
  onThinking?: (n: number) => void;
  onCancelRegister?: (cancel: () => void) => void;
}

export async function runExplainAgent(input: ExplainAgentInput): Promise<string> {
  const { text, blocks, outLang } = input;
  const question = input.question ?? "";
  const selected = [text, question].filter(Boolean).join("\n");
  const source = [text, ...blocks, question].filter(Boolean).join("\n");
  // 固定内容全部进 system，变动内容只在 user：命中服务商的前缀缓存
  const material = [`【选中文本】\n${text}`, ...blocks, question ? `【用户追问】${question}` : ""].filter(Boolean).join("\n\n");

  const cancels = new Set<() => void>();
  let cancelled = false;
  input.onCancelRegister?.(() => {
    cancelled = true;
    const all = [...cancels];
    cancels.clear();
    all.forEach((c) => c());
  });
  const stopped = () => cancelled;
  const [local, research] = await Promise.all([
    aiGateway.getConfig().then((c) => c?.preset === "local", () => false),
    window.lookupAPI?.getConfig().then((c) => c.ready, () => false) ?? false
  ]);
  const chat = async (messages: ChatMessage[], o: { temperature: number; stream?: (acc: string) => void; lane?: { policy: "parse" | "component"; escalate?: boolean } }) => {
    if (cancelled) throw new Error("已取消");
    let mine: (() => void) | null = null;
    try {
      // 组件请求记为 other：一次解释在行为统计里只算一次
      return await aiGateway.chat(messages, o.stream, o.temperature, o.lane ? undefined : input.onThinking, (c) => { mine = c; cancels.add(c); }, o.lane ? "other" : "explain", o.lane);
    } finally {
      if (mine) cancels.delete(mine);
    }
  };

  // ---------- 各组件 ----------
  const translate = async (policy: "parse" | "component") =>
    stripAiMedia((await chat([{ role: "system", content: `把用户给出的文字译成通顺的${outLang}。只输出译文。` }, { role: "user", content: text }], { temperature: EXACT, lane: { policy } })).trim());
  const lookup = async (s: Signal): Promise<string> => {
    const id = `explain-${Date.now()}-${++researchSeq}`;
    const stop = () => window.lookupAPI?.abort(id);
    cancels.add(stop);
    try {
      const got = await window.lookupAPI?.research(id, { query: s.what, goal: s.points || s.what, outLang });
      return got ? "```nui\n" + JSON.stringify({ type: "research", query: s.what, ...got }) + "\n```" : "";
    } finally {
      cancels.delete(stop);
    }
  };
  const make = async (s: Signal, written: string): Promise<string> => {
    const { kind } = s;
    if (kind === "research") return lookup(s);
    if (kind === "dict") {
      const src = fold(selected);
      const words = s.what.split(/[、,，;；/]+/).filter((w) => fold(w) && src.includes(fold(w)) && !shown.has(fold(w)));
      if (!words.length) return "";
      const { found, missing } = await lookupWords(words, source);
      // 本机词典没有收录的才交给 AI；其中一部分查到时，查到的先显示
      const local = found.length ? dictFence(found) : "";
      if (!missing.length || cancelled) return local;
      if (local) { done.set(s.key, local); emit(); }
      const rest = await component(missing.length === 1 && !found.length ? "lexeme" : "glossary", { ...s, what: missing.join("、") }, written).catch(() => "");
      return [local, rest].filter(Boolean).join("\n\n");
    }
    if (kind === "parse") {
      const messages = parseMessages(text, [...blocks, ...(s.points ? [`【讲解重点】${s.points}`] : [])], outLang);
      for (const escalate of NON_LATIN_LETTER.test(text) ? [true] : [false, true]) {
        const ok = validBlocks(await chat(messages, { temperature: EXACT, lane: { policy: "parse", escalate } }), (k) => k === "parse", text, 2);
        if (ok) return ok;
      }
      return translate("parse"); // 正文按约定不写译文：拆解做不成时补一份
    }
    return component(kind, s, written);
  };
  const component = async (kind: Exclude<WriterKind, "parse" | "dict" | "research">, s: Signal, written: string): Promise<string> => {
    const user = [
      material,
      written ? `【正文已写到这里】\n${written}` : "",
      `【要生成的内容】${s.what}${s.points ? `\n【要点】${s.points}` : ""}\n正文已经讲过的不要重复。`
    ].filter(Boolean).join("\n\n");
    // 词条与原文注释只认选文与追问本身，不认前后文；术语等可以来自讲解
    const from = kind === "lexeme" || kind === "classical" ? selected : source;
    const ground = [source, written, s.what, s.points].join("\n");
    if (kind === "chart") {
      const ask: ChatMessage[] = [{ role: "system", content: kindSystem(kind, outLang) }, { role: "user", content: user }];
      for (const escalate of [false, true]) {
        const raw = await chat(ask, { temperature: EXACT, lane: { policy: "component", escalate } });
        const got = validCharts(raw, source, ground);
        if (!got || got.md) return got?.md ?? "";
        ask.push({ role: "assistant", content: raw.slice(0, 6000) }, { role: "user", content: `这张图用不了：${got.error}。改正后重新输出完整的代码块。` });
      }
      return "";
    }
    for (const escalate of kind === "glossary" ? [false] : [false, true]) {
      const got = validBlocks(await chat([{ role: "system", content: kindSystem(kind, outLang) }, { role: "user", content: user }], { temperature: EXACT, lane: { policy: "component", escalate } }), (k) => k === kind, from, 1, ground);
      if (got) return got;
      if (got === null) break;
    }
    return kind === "classical" ? translate("component") : "";
  };

  // ---------- 主笔 ----------
  /** 软件已先行显示的词（选中的就是词或词组时） */
  const shown = new Set<string>();
  let lead: Segment[] = [];
  const allow = (k: WriterKind) => (k !== "image" || input.images) && (k !== "research" || research) && (k !== "parse" || !lead.length);
  let segs: Segment[] = [];
  let writing = true;
  const done = new Map<string, string>();
  const jobs = new Map<string, Promise<void>>();
  const emit = () => {
    if (cancelled) return;
    const names = segs.flatMap((s) => ("signal" in s && !done.has(s.signal.key) ? [UI_KIND_LABEL[s.signal.kind]] : []));
    input.onPending?.([...new Set([...(writing ? ["正文"] : []), ...names])]);
    const md = composeDraft(segs, done);
    if (md) input.onDelta?.(md);
  };
  const start = (signal: Signal, before: string) => {
    if (jobs.has(signal.key)) return;
    jobs.set(signal.key, (async () => {
      let md = "";
      try {
        md = await withSlot(local ? 1 : LANE_LIMIT, () => retryRateLimit(() => make(signal, before), stopped));
      } catch { /* 组件失败不影响正文 */ }
      done.set(signal.key, md);
      emit();
    })());
  };
  /** 正文写到哪里，组件就从哪里开始做；本地模型一次只能算一路，等正文写完再依次做 */
  const dispatch = () => {
    if (local && writing) return;
    let written = "";
    for (const s of segs) {
      if ("text" in s) { written += (written ? "\n\n" : "") + s.text; continue; }
      start(s.signal, written);
    }
  };
  const take = (raw: string) => {
    const draft = writing ? parseDraft(raw, allow) : addChart(parseDraft(raw, allow), quantities);
    // 外语句子只用语句拆解，不与词典组件并存
    const parsing = [...lead, ...draft].some((s) => "signal" in s && s.signal.kind === "parse");
    segs = [...lead, ...draft.filter((s) => !("signal" in s && s.signal.kind === "dict" && (parsing || (shown.size > 0 && s.signal.what.split(/[、,，;；/]+/).every((w) => shown.has(fold(w)))))))];
    dispatch();
    emit();
  };
  // D465：选中的就是词或词组时，本机词典的内容先显示；追问不重复显示
  const early = question ? [] : await Promise.race([lookupSelection(text, source).catch(() => []), new Promise<never[]>((r) => setTimeout(() => r([]), DICT_WAIT_MS))]);
  if (cancelled) throw new Error("已取消");
  if (early.length) {
    early.forEach((w) => shown.add(fold(w.word)));
    lead = [{ signal: { kind: "dict", what: text, points: "", key: "dict:selection" } }];
    done.set("dict:selection", dictFence(early));
    jobs.set("dict:selection", Promise.resolve());
    segs = lead;
    emit();
  }
  // D467：外语句子由本地判断，固定先出语句拆解，与正文并行；本地模型一次只能算一路，先做完它
  const parseFirst = !early.length && shouldParse(text, question, input.nativeLangs?.length ? input.nativeLangs : ["zh"]);
  if (parseFirst) {
    const signal: Signal = { kind: "parse", what: "", points: "", key: "parse" };
    lead = [{ signal }];
    segs = lead;
    start(signal, "");
    emit();
    if (local) await jobs.get("parse");
    if (cancelled) throw new Error("已取消");
  }
  const quantities = question ? [] : comparableQuantities(text);
  const hints = [
    parseFirst ? "【软件已显示的语句拆解】整句译文，以及词语、搭配、句型的逐项讲解，已由软件显示在回答最上方。正文不写整句译文，不逐词解释，也不要点名 dict；只讲这句话想表达什么、难在哪里、放在上下文里起什么作用。" : "",
    quantities.length ? `【选文里可比较的数量】${quantities.join("；")}\n请在第一段之后写一行 chart（数量级差距很大时用 scale），把它们画出来；正文不要逐个复述这些数字。` : ""
  ].filter(Boolean).map((x) => `\n\n${x}`).join("");
  const known = early.length ? `\n\n【软件已显示的词典内容】\n${early.map((w) => `${w.word}${w.reading ? `（${w.reading}）` : ""}：${w.gloss}`).join("\n")}` : "";
  const messages: ChatMessage[] = [
    { role: "system", content: input.system + writerSystem({ images: input.images, research }) },
    { role: "user", content: input.langLine + material + known + hints + `\n\n${question ? "请回答追问" : "请解释这段文字"}。需要组件的地方，按约定单独写一行 [[组件名|对象|要点]]。` }
  ];
  try {
    const raw = await retryRateLimit(() => chat(messages, { temperature: input.temperature, stream: (acc) => { if (!cancelled) take(acc); } }), stopped);
    writing = false;
    take(raw);
  } catch (err) {
    cancelled = true;
    [...cancels].forEach((c) => c());
    throw err;
  }
  if (segs.length <= lead.length) throw new Error(t("AI 没有返回内容，请再试一次。"));
  await Promise.all(jobs.values()); // 正文已完成：此时停止只放弃还没好的组件
  return composeDraft(segs, new Map([...jobs.keys()].map((k) => [k, done.get(k) ?? ""])));
}
