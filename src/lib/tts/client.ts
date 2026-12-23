// D392：发音客户端——云端或外部本机 TTS（主进程 ttsAPI，带缓存）优先，失败 / 未配置回落系统语音（Web Speech）。
// 单例播放器：同一时刻只播一段；状态（加载 / 播放 / 进度）供 UI 订阅（useSyncExternalStore）。
// 口音偏好（每语言默认口音）与语速存于 settingsStore app 区。
import { useSyncExternalStore } from "react";
import { settingsStore } from "../settings";
import { baseLangOf, detectLang, langSpeech, resolveVariant, type AccentVariant } from "./accents";

export type TtsKind = "word" | "sentence" | "passage";
export interface TtsInput {
  text: string;
  lang?: string;
  accent?: string;
  locale?: string;
  hint?: string;
  steer?: boolean;
  voiceSearch?: string;
  providerLocale?: { google?: string; azure?: string };
  kind?: TtsKind;
}
export type TtsSynthResult =
  | { ok: true; src: string; provider: string; voice?: string; accentMode: "voice" | "style" | "none"; cached?: boolean; same?: boolean }
  /** voice：code=system 时，该语言指定的系统语音名 */
  | { ok: false; code: string; message?: string; voice?: string };
/** 某语言单独使用的服务 / 模型 / 音色；模型与音色留空＝沿用该服务的设置 */
export interface TtsLangRule {
  provider: string;
  model: string;
  voice: string;
}
export interface TtsVoice {
  id: string;
  name: string;
  locale: string;
  gender: string;
}
export interface TtsModel {
  id: string;
  name: string;
}
export interface TtsProtocolDescriptor {
  id: string;
  displayName: string;
  version: number;
  capabilityVersion?: number;
  supportsModels?: boolean;
  supportsVoices?: boolean;
}
export type TtsVoiceListResult =
  | { ok: true; voices: TtsVoice[]; incomplete?: boolean; truncated?: boolean }
  | { ok: false; code: string; message?: string };
export type TtsModelListResult =
  | { ok: true; models: TtsModel[]; truncated?: boolean }
  | { ok: false; code: string; message?: string };
export type TtsDiscoverResult =
  | { ok: true; status: "matched" | "multiple" | "none"; matches: TtsProtocolDescriptor[]; message?: string }
  | { ok: false; code: string; message?: string };

declare global {
  interface Window {
    ttsAPI?: {
      getConfig: () => Promise<any>;
      setConfig: (partial: Record<string, unknown>) => Promise<any>;
      synthesize: (input: TtsInput, opts?: { cacheOnly?: boolean; provider?: string; bypassCache?: boolean; regenerate?: boolean }) => Promise<TtsSynthResult>;
      pin: (input: { src: string; ownerKey: string }) => Promise<{ assetPath?: string; error?: string }>;
      replaceAsset?: (input: { from: string; to: string }) => Promise<{ ok: boolean; cards?: number; extracts?: number; journal?: number; error?: string }>;
      test: (provider?: string) => Promise<TtsSynthResult>;
      discover: (provider: string) => Promise<TtsDiscoverResult>;
      listModels: (provider: string) => Promise<TtsModelListResult>;
      listVoices: (provider: string) => Promise<TtsVoiceListResult>;
      clearCache: () => Promise<{ freedBytes: number }>;
      stats: () => Promise<{ bytes: number; files: number; limitMB: number }>;
    };
  }
}

// ---------------- 偏好 ----------------
let accentPrefs: Record<string, string> = {};
let rate = 1;
let prefsLoading: Promise<void> | null = null;
let prefsRevision = 0;
const prefListeners = new Set<() => void>();
let prefSnap = { accents: accentPrefs, rate };
/** 读侧归一：丢弃未知语言 / 未知变体 id，避免设置页出现空白选中项。 */
export function sanitizeAccents(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [lang, id] of Object.entries(input as Record<string, unknown>)) {
    if (lang === "__proto__" || lang === "constructor" || lang === "prototype") continue;
    if (typeof id !== "string") continue;
    const ls = langSpeech(lang);
    if (ls && ls.variants.some((v) => v.id === id)) out[ls.lang] = id;
  }
  return out;
}
function emitPrefs() {
  prefSnap = { accents: accentPrefs, rate };
  prefListeners.forEach((f) => f());
}
function loadPrefs(): Promise<void> {
  if (prefsLoading) return prefsLoading;
  const revision = prefsRevision;
  prefsLoading = (async () => {
    try {
      const saved = await settingsStore.get<unknown>("app", "ttsAccents", {});
      const r = Number(await settingsStore.get<number>("app", "ttsRate", 1));
      const clean = sanitizeAccents(saved);
      if (revision === prefsRevision) { accentPrefs = clean; rate = r === 0.8 || r === 0.6 ? r : 1; }
      else accentPrefs = { ...clean, ...accentPrefs };
    } catch { /* defaults */ }
    emitPrefs();
  })();
  return prefsLoading;
}
export function setAccentPref(lang: string, variantId: string) {
  const ls = langSpeech(lang);
  if (!ls || !ls.variants.some((v) => v.id === variantId)) return;
  prefsRevision++;
  accentPrefs = { ...accentPrefs, [ls.lang]: variantId };
  void settingsStore.set("app", "ttsAccents", accentPrefs);
  emitPrefs();
}
export function setTtsRate(r: number) {
  prefsRevision++;
  rate = r === 0.8 || r === 0.6 ? r : 1;
  void settingsStore.set("app", "ttsRate", rate);
  emitPrefs();
}
export function useTtsPrefs() {
  void loadPrefs();
  return useSyncExternalStore(
    (f) => (prefListeners.add(f), () => prefListeners.delete(f)),
    () => prefSnap,
    () => prefSnap
  );
}
export function variantFor(lang: string | undefined, text: string, explicit?: string | null): AccentVariant {
  return resolveVariant(lang || detectLang(text), accentPrefs, explicit);
}

// ---------------- 播放器 ----------------
export interface PlayerState {
  status: "idle" | "loading" | "playing";
  /** 当前播放的标识（调用方给的 id，便于高亮哪一句 / 哪个词） */
  id: string | null;
  /** 0–1，按时长估计（系统语音时用 onboundary 字符位置换算） */
  progress: number;
  via: "cloud" | "local" | "system" | null;
  notice: string | null;
}
let state: PlayerState = { status: "idle", id: null, progress: 0, via: null, notice: null };
/** 去掉 progress 的稳定快照：进度变化不触发订阅者重渲染（逐词高亮按帧直读进度，不走 React） */
type PlayerMeta = Omit<PlayerState, "progress">;
let metaState: PlayerMeta = { status: state.status, id: state.id, via: state.via, notice: state.notice };
const listeners = new Set<() => void>();
function setState(p: Partial<PlayerState>) {
  state = { ...state, ...p };
  if (metaState.status !== state.status || metaState.id !== state.id || metaState.via !== state.via || metaState.notice !== state.notice) {
    metaState = { status: state.status, id: state.id, via: state.via, notice: state.notice };
  }
  listeners.forEach((f) => f());
}
export function usePlayer(): PlayerState {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => state,
    () => state
  );
}
/** 只关心状态 / 标识 / 通道 / 提示的消费口：进度更新时快照不变，不触发重渲染 */
export function usePlayerMeta(): PlayerMeta {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => metaState,
    () => metaState
  );
}
/** 非 React 路径读取当前播放快照（D409 媒体令牌播放器用） */
export function playerSnapshot(): PlayerState {
  return state;
}

let audio: HTMLAudioElement | null = null;
/** 当前播放的实时进度（0–1）：音频按帧直读 currentTime（不触发 React 重渲染）；系统语音退回 onboundary 进度 */
export function playerProgressNow(): number {
  if (state.via !== "system" && audio && !audio.paused && !audio.ended && Number.isFinite(audio.duration) && audio.duration > 0) {
    const p = audio.currentTime / audio.duration;
    if (Number.isFinite(p)) return p <= 0 ? 0 : p >= 1 ? 1 : p;
  }
  return state.progress;
}
let token = 0;
const clipMemo = new Map<string, Promise<TtsSynthResult>>();

function requestOf(text: string, opts: { lang?: string; accent?: string; kind?: TtsKind }): TtsInput {
  const v = variantFor(opts.lang, text, opts.accent);
  return {
    text,
    lang: opts.lang,
    accent: v.id,
    locale: v.locale,
    hint: v.hint,
    steer: v.steer,
    voiceSearch: v.voiceSearch,
    providerLocale: { google: v.google, azure: v.azure },
    kind: opts.kind ?? (/\s/.test(text.trim()) ? "sentence" : "word")
  };
}

/** 取（或合成）一段音频；同一请求并发复用 */
export function ensureClip(text: string, opts: { lang?: string; accent?: string; kind?: TtsKind; cacheOnly?: boolean } = {}): Promise<TtsSynthResult> {
  const api = window.ttsAPI;
  if (!api) return Promise.resolve({ ok: false, code: "system" });
  if (text.trim().length > 1200) return Promise.resolve({ ok: false, code: "toolong" });
  const req = requestOf(text, opts);
  const key = JSON.stringify([req.accent, req.locale, req.kind, req.text, opts.cacheOnly ? 1 : 0]);
  const hit = clipMemo.get(key);
  if (hit) return hit;
  const p = api.synthesize(req, { cacheOnly: opts.cacheOnly }).catch((e): TtsSynthResult => ({ ok: false, code: "network", message: String(e?.message ?? e) }));
  clipMemo.set(key, p);
  void p.then(() => {
    if (clipMemo.get(key) === p) clipMemo.delete(key); // 只合并并发请求；配置或缓存变化立即生效
  });
  return p;
}

/** 预取（不播放）：多句朗读时提前合成后几句 */
export function prefetch(text: string, opts: { lang?: string; accent?: string; kind?: TtsKind } = {}) {
  void ensureClip(text, opts);
}

let seqGen = 0;
/** 外部停止：同时打断正在进行的逐句连读 */
export function stop() {
  seqGen++;
  halt();
}
let pendingResolve: ((v: boolean) => void) | null = null;
let pendingSystemResolve: (() => void) | null = null;
function halt() {
  token++;
  const pr = pendingResolve;
  pendingResolve = null;
  pr?.(true);
  const sr = pendingSystemResolve;
  pendingSystemResolve = null;
  sr?.();
  try {
    audio?.pause();
  } catch { /* noop */ }
  try {
    window.speechSynthesis?.cancel();
  } catch { /* noop */ }
  setState({ status: "idle", id: null, progress: 0 });
}

function pickSystemVoice(locale: string, exactOnly = false): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const want = locale.toLowerCase();
  const base = want.split("-")[0];
  const score = (v: SpeechSynthesisVoice) => (/natural|neural|online|premium|enhanced/i.test(v.name) ? 2 : 0) + (v.localService ? 0 : 1);
  const exact = voices.filter((v) => v.lang.toLowerCase().replace("_", "-") === want).sort((a, b) => score(b) - score(a));
  if (exact[0] || exactOnly) return exact[0] ?? null;
  const same = voices.filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base).sort((a, b) => score(b) - score(a));
  return same[0] ?? null;
}

function speakSystem(text: string, locale: string, my: number, id: string | null, preferred?: string, exactOnly = false): Promise<"exact" | "approx" | "none"> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) return resolve("none");
    synth.cancel();
    pendingSystemResolve = () => resolve("none");
    const u = new SpeechSynthesisUtterance(text);
    const named = preferred ? synth.getVoices().find((x) => x.name === preferred) : undefined;
    const v = named && (!exactOnly || named.lang.toLowerCase().replace("_", "-") === locale.toLowerCase()) ? named : pickSystemVoice(locale);
    if (v) {
      u.voice = v;
      u.lang = v.lang;
    } else u.lang = locale;
    u.rate = rate * 0.95;
    const exact = !!v && v.lang.toLowerCase().replace("_", "-") === locale.toLowerCase();
    u.onboundary = (e) => {
      if (my === token) setState({ progress: Math.min(1, e.charIndex / Math.max(1, text.length)) });
    };
    const done = () => {
      if (my === token) pendingSystemResolve = null;
      if (my === token) setState({ status: "idle", id: null, progress: 0 });
      resolve(v ? (exact ? "exact" : "approx") : "approx");
    };
    u.onend = done;
    u.onerror = done;
    setState({ status: "playing", id, via: "system" });
    synth.speak(u);
  });
}

// ---------------- 有没有能读这种语言的语音（v49.251 / D424） ----------------
/** 名字宁可不读也不读错：系统缺该语言语音时，speakSystem 会用默认语音去念 */
export interface VoiceNeed {
  locale: string;
  /** 只认该地区的语音（粤语不能用普通话语音代读） */
  exact?: boolean;
}
/** 默认服务（键 ""）与各语言单独配置的服务是否可用 */
let cloudReady: Record<string, boolean> = {};
let voiceRevision = 0;
let voiceWatching = false;
const voiceListeners = new Set<() => void>();
const voiceChanged = () => { voiceRevision++; voiceListeners.forEach((f) => f()); };
/** 该服务是否已填好必要连接信息（系统语音不算） */
export function ttsProviderReady(cfg: any, provider: string): boolean {
  const own = cfg?.[provider];
  if (!own) return false;
  return provider === "local" || provider === "httptask" ? !!own.baseUrl : !!(own.hasKey || (own.reuseAi && own.aiKeyAvailable));
}
/** 重新读取发音服务设置（用户可能刚在设置里配好） */
export async function refreshVoices(): Promise<void> {
  const ready: Record<string, boolean> = {};
  try {
    const cfg = await window.ttsAPI?.getConfig();
    ready[""] = ttsProviderReady(cfg, cfg?.provider);
    for (const [lang, rule] of Object.entries((cfg?.byLang ?? {}) as Record<string, TtsLangRule>)) ready[lang] = ttsProviderReady(cfg, rule.provider);
  } catch { /* 读不到设置＝只看系统语音 */ }
  if (JSON.stringify(ready) === JSON.stringify(cloudReady)) return;
  cloudReady = ready;
  voiceChanged();
}
function watchVoices(cb: () => void) {
  if (!voiceWatching) {
    voiceWatching = true;
    window.speechSynthesis?.addEventListener?.("voiceschanged", voiceChanged);
    void refreshVoices();
  }
  voiceListeners.add(cb);
  return () => { voiceListeners.delete(cb); };
}
/** 语音列表尚未装载时按「有」处理，点击时再由 speak(strictVoice) 把关 */
export function canVoice(need: VoiceNeed): boolean {
  if (cloudReady[baseLangOf(need.locale)] ?? cloudReady[""]) return true;
  if (!window.speechSynthesis) return false;
  return !window.speechSynthesis.getVoices().length || !!pickSystemVoice(need.locale, need.exact);
}
export function useVoice(need: VoiceNeed | undefined): boolean {
  useSyncExternalStore(watchVoices, () => voiceRevision, () => voiceRevision);
  return !need || canVoice(need);
}

const FAIL_NOTICE: Record<string, string> = {
  nokey: "云端发音未配置 Key，已用系统语音",
  auth: "云端发音 Key 无效，已用系统语音",
  quota: "云端发音额度不足，已用系统语音",
  network: "云端发音网络不可用，已用系统语音",
  timeout: "云端发音超时，已用系统语音",
  toolong: "文本较长，已用系统语音完整朗读",
  local_config: "本机 TTS 未配置，已用系统语音",
  local_network: "本机 TTS 服务未启动或无法连接，已用系统语音",
  local_timeout: "本机 TTS 超时，已用系统语音",
  local_auth: "本机 TTS 访问令牌无效或权限不足，已用系统语音",
  local_service: "本机 TTS 服务返回错误，已用系统语音",
  local_audio: "本机 TTS 返回的音频无效，已用系统语音"
};

export interface SpeakOutcome {
  via: "cloud" | "local" | "system" | "none";
  /** 口音是否可靠：voice＝真口音音色；style＝靠风格提示；none/approx＝不保证 */
  accentMode: "voice" | "style" | "none" | "approx";
  src?: string;
  notice?: string;
  /** strictVoice 下没有该语言的语音，未朗读 */
  noVoice?: boolean;
}

/** 朗读一段文本：云端或外部本机服务优先（缓存命中即时），失败回落系统语音 */
export async function speak(text: string, opts: { lang?: string; accent?: string; kind?: TtsKind; id?: string; inSequence?: boolean; strictVoice?: VoiceNeed } = {}): Promise<SpeakOutcome> {
  await loadPrefs();
  const t = text.trim();
  if (!t) return { via: "none", accentMode: "none" };
  if (!opts.inSequence) seqGen++;
  halt();
  const my = ++token;
  const id = opts.id ?? t;
  setState({ status: "loading", id, progress: 0, notice: null });
  const v = variantFor(opts.lang, t, opts.accent);
  const r = await ensureClip(t, opts);
  if (my !== token) return { via: "none", accentMode: "none" };
  if (r.ok) {
    const via = r.provider === "local" ? "local" : "cloud";
    const played = await playSrc(r.src, my, id, via);
    if (played) return { via, accentMode: r.accentMode, src: r.src };
  }
  const notice = !r.ok && FAIL_NOTICE[r.code] ? FAIL_NOTICE[r.code] : undefined;
  setState({ notice: notice ?? null });
  if (opts.strictVoice && !pickSystemVoice(opts.strictVoice.locale, opts.strictVoice.exact)) {
    setState({ status: "idle", id: null, progress: 0 });
    return { via: "none", accentMode: "none", notice, noVoice: true };
  }
  const s = await speakSystem(t, v.locale, my, id, !r.ok && r.code === "system" ? r.voice : undefined, opts.strictVoice?.exact);
  return { via: s === "none" ? "none" : "system", accentMode: s === "exact" && !v.steer ? "voice" : "approx", notice };
}

/**
 * D409：启动播放已有音频地址（bookasset:// / nuitts://），**尽快**返回是否成功（play 成功 → true；
 * 404 / 解码失败等 → false），用于媒体令牌「文件缺失时回落 title 的 nuispeak:」判定。
 * 与 speak / playSrc 共用同一个 audio 单例与 token，保证全局同时只播一段。
 */
export function startSrc(src: string, id: string): Promise<boolean> {
  seqGen++;
  halt();
  const my = ++token;
  setState({ status: "loading", id, progress: 0, notice: null });
  return new Promise((resolve) => {
    try {
      if (!audio) audio = new Audio();
      const a = audio;
      a.pause();
      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      a.onplaying = () => {
        if (my === token) setState({ status: "playing", id, via: "cloud" });
        settle(true);
      };
      a.ontimeupdate = () => {
        if (my === token && a.duration > 0) setState({ progress: a.currentTime / a.duration });
      };
      a.onended = () => {
        if (my === token) setState({ status: "idle", id: null, progress: 0 });
      };
      a.onerror = () => {
        if (my === token) setState({ status: "idle", id: null });
        settle(false);
      };
      a.src = src;
      a.playbackRate = rate;
      a.play()
        .then(() => {
          if (my === token) setState({ status: "playing", id, via: "cloud" });
          settle(true);
        })
        .catch(() => {
          if (my === token) setState({ status: "idle", id: null });
          settle(false);
        });
    } catch {
      resolve(false);
    }
  });
}

/** 播放已有音频地址（nuitts:// 缓存或 bookasset:// 固化音频） */
export function playSrc(src: string, my?: number, id: string | null = src, via: "cloud" | "local" = "cloud"): Promise<boolean> {
  if (my === undefined) { seqGen++; halt(); my = ++token; }
  return new Promise((resolve) => {
    try {
      if (!audio) audio = new Audio();
      const a = audio;
      a.pause();
      pendingResolve = resolve;
      a.src = src;
      a.playbackRate = rate;
      a.ontimeupdate = () => {
        if (my === token && a.duration > 0) setState({ progress: a.currentTime / a.duration });
      };
      a.onended = () => {
        if (my === token) setState({ status: "idle", id: null, progress: 0 });
        resolve(true);
      };
      a.onerror = () => { if (my === token) setState({ status: "idle", id: null }); resolve(false); };
      setState({ status: "playing", id, via });
      a.play().catch(() => { if (my === token) setState({ status: "idle", id: null }); resolve(false); });
    } catch {
      resolve(false);
    }
  });
}

/** 播放一串片段（逐句 / 组合连读）；任一句被 stop 打断即停止 */
export async function speakSequence(items: { text: string; lang?: string; accent?: string; id?: string }[]) {
  const my = ++seqGen;
  for (let i = 0; i < items.length; i++) {
    const next = items[i + 1];
    if (next) prefetch(next.text, next);
    await speak(items[i].text, { ...items[i], inSequence: true });
    if (seqGen !== my) return; // 中途被别的播放或 stop 打断
  }
}

// ---------------- 重新生成发音 ----------------
export type RegenerateResult =
  | { ok: true; same: boolean; src: string }
  | { ok: false; code: string; message?: string };

/**
 * 重新生成并播放一段发音：与普通播放**同一套**请求参数（requestOf），但让主进程跳过缓存、强制重新合成，
 * 成功后覆盖同一缓存键——之后任何入口再点同一内容都读到新音频。
 * finalize（可选）：把新缓存地址加工为最终播放地址（固化音频用：pin 为新资产 + 改写库内引用），返回 null＝失败。
 * 失败时旧缓存 / 旧资产原样保留；不回落系统语音（用户要的是「换一段」，而不是「听一段别的」）。
 */
export async function regenerateClip(
  text: string,
  opts: { lang?: string; accent?: string; kind?: TtsKind; id: string },
  finalize?: (src: string, same: boolean) => Promise<{ src: string; same: boolean } | { error: string }>
): Promise<RegenerateResult> {
  await loadPrefs();
  const t = text.trim();
  const api = window.ttsAPI;
  if (!t) return { ok: false, code: "request" };
  if (!api) return { ok: false, code: "system" };
  if (t.length > 1200) return { ok: false, code: "toolong" };
  seqGen++;
  halt();
  const my = ++token;
  setState({ status: "loading", id: opts.id, progress: 0, notice: null });
  const settleIdle = () => { if (my === token) setState({ status: "idle", id: null, progress: 0 }); };
  const r = await api
    .synthesize(requestOf(t, opts), { regenerate: true })
    .catch((e): TtsSynthResult => ({ ok: false, code: "network", message: String(e?.message ?? e) }));
  if (my !== token) return { ok: false, code: "cancelled" };
  if (!r.ok) {
    settleIdle();
    return { ok: false, code: r.code, message: r.message };
  }
  let src = r.src;
  let same = !!r.same;
  if (finalize) {
    const f = await finalize(src, same).catch((e) => ({ error: String(e?.message ?? e) }));
    if ("error" in f) {
      settleIdle();
      return { ok: false, code: "persist", message: f.error };
    }
    src = f.src;
    same = f.same;
  }
  if (my !== token) return { ok: true, same, src }; // 已被别的播放打断：结果已落定，只是不再播放
  void playSrc(src, my, opts.id, r.provider === "local" ? "local" : "cloud");
  return { ok: true, same, src };
}

/** 把缓存音频固化为卡片资源（bookasset://），供卡面离线播放 */
export async function pinClip(src: string, ownerKey: string): Promise<string | null> {
  const r = await window.ttsAPI?.pin({ src, ownerKey }).catch(() => null);
  return r && r.assetPath && /^bookasset:\/\//.test(r.assetPath) ? r.assetPath : null;
}

/**
 * 设置页「语音服务」旁的口音能力说明（静态）：把原先每次播放都会出现的口音限制提示移到设置里，
 * 按所选服务的能力给出，播放过程中不再重复提示。
 * 返回中文自然键（由界面经 T 渲染）；null＝该服务按语言 / 口音选择音色，无需额外提示。
 */
export function ttsAccentNotice(provider: string, config: any): string | null {
  if (provider === "local" || provider === "httptask" || provider === "stepfun") return "该服务无法保证所选口音";
  if (provider === "openai") {
    const model = String(config?.openai?.model || "gpt-4o-mini-tts");
    return /gpt-4o.*tts|gpt-.*-tts|^tts-2/i.test(model) ? "口音由模型提示控制，效果可能有偏差" : "该服务无法保证所选口音";
  }
  if (provider === "gemini" || provider === "volc" || provider === "qwen") return "口音由模型提示控制，效果可能有偏差";
  if (provider === "elevenlabs" && config?.elevenlabs?.voice) return "该服务无法保证所选口音";
  return null;
}
