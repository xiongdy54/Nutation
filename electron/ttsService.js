"use strict";
// D392（发音 · 云端 TTS 服务层）：配置与密钥（tts-config.json，Key 只以系统加密形态落盘）、
// 合成（各家服务 + 音色解析 + 失败回退）、内容寻址的磁盘缓存（userData/cache/tts，LRU 修剪）、
// 制卡时把缓存音频固化进书籍资产（assets/，随备份与同步走）。
// 渲染层拿到的永远是 nuitts://c/<sha256>.<ext>（协议只读缓存目录、文件名即内容哈希），不经 IPC 传音频字节。
// 任何失败都返回 { ok:false, code, message }——渲染层据此回落系统 TTS，绝不抛到界面。
const fs = require("fs");
const path = require("path");
const core = require("./ttsCore");
const taskProtocol = require("./ttsTaskProtocol");
const taskAdapters = require("./ttsAdapters");
const { readJsonObject, writeJsonAtomic } = require("./jsonFile");

const DAY = 86400000;
const REQUEST_TIMEOUT_MS = 30000;
const STREAM_TIMEOUT_MS = 90000;
const MAX_CONCURRENT = 3;
const MAX_ASYNC_JSON_BYTES = 1024 * 1024;
const MAX_ASYNC_POLLS = 100;
const DEFAULT_CACHE_MB = 300;
const LEGACY_HTTP_TASK_PROFILE = Object.freeze({
  version: 1,
  name: "legacy-http-task",
  auth: { header: "Authorization", scheme: "Bearer" },
  submit: {
    method: "POST",
    path: "/api/jobs",
    body: {
      text: "{{text}}",
      voice: "{{voice}}",
      tone: "natural",
      rate: 0,
      volume: 0,
      pitch: 0
    },
    idPointer: "/0/id"
  },
  poll: {
    method: "GET",
    path: "/api/jobs/{{jobId}}",
    statusPointer: "/status",
    audioUrlPointer: "/audio_url",
    errorPointer: "/error"
  },
  states: {
    pending: ["pending"],
    running: ["processing"],
    completed: ["completed"],
    failed: ["failed"]
  },
  voices: {
    method: "GET",
    path: "/api/voices",
    listPointer: "",
    idPointer: "/name",
    namePointer: "/friendly_name",
    localePointer: "/locale",
    genderPointer: "/gender"
  }
});

function asyncError(code, message, extra) {
  return Object.assign(new Error(message), { code, ...(extra || {}) });
}

function redactSecret(text, secret) {
  const value = typeof text === "string" ? text : "";
  const token = typeof secret === "string" ? secret.trim() : "";
  return token ? value.split(token).join("[redacted]") : value;
}

function taskKeyBinding(baseUrl) {
  return core.sha256(JSON.stringify(["httptask", "http-task-v1", baseUrl]));
}

function legacyTaskKeyBinding(kind, baseUrl) {
  return core.sha256(JSON.stringify(["httptask", kind, baseUrl]));
}

function pendingTaskKeyBinding(baseUrl) {
  return core.sha256(JSON.stringify(["httptask", "pending-v1", baseUrl]));
}

function adapterTaskKeyBinding(adapter, baseUrl) {
  return core.sha256(JSON.stringify(["httptask", adapter.id, adapter.version, baseUrl]));
}

function adapterDiscoveryFingerprint(adapter, baseUrl, token) {
  return core.sha256(JSON.stringify([
    "httptask-discovery",
    adapter.id,
    adapter.version,
    adapter.capabilityVersion,
    baseUrl,
    core.sha256(String(token || ""))
  ]));
}

function resolveTaskProfile(value) {
  if (!value || typeof value !== "object") return null;
  const checked = taskProtocol.validateTaskProfile(value);
  if (!checked.ok) return null;
  try {
    return taskProtocol.compileTaskProfile(checked.value);
  } catch {
    return null;
  }
}

function taskSetting(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  const out = value.trim().slice(0, 300);
  return out || fallback;
}

function defaultWait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(asyncError("httptask_timeout", "异步 TTS 服务超时"));
      return;
    }
    const done = (fn, value) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      fn(value);
    };
    const timer = setTimeout(() => done(resolve), ms);
    const onAbort = () => {
      clearTimeout(timer);
      done(reject, asyncError("httptask_timeout", "异步 TTS 服务超时"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    timer.unref?.();
  });
}

/** 语言标签 → 按语言配置的键（与渲染层 accents.ts 的 baseLangOf 同口径） */
function ruleLangOf(tag) {
  const b = String(tag || "").toLowerCase().split(/[-_]/)[0];
  return { no: "nb", nn: "nb", iw: "he", yue: "zh", cmn: "zh" }[b] || b;
}

/** 单条「按语言」规则：服务必填；模型 / 音色留空＝沿用该服务自己的设置 */
function normalizeLangRule(v) {
  if (!v || typeof v !== "object" || !core.PROVIDERS.includes(v.provider)) return null;
  return { provider: v.provider, model: taskSetting(v.model), voice: taskSetting(v.voice) };
}

function readLangRules(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [lang, v] of Object.entries(raw)) {
    const rule = /^[a-z]{2,3}$/.test(lang) ? normalizeLangRule(v) : null;
    if (rule) out[lang] = rule;
  }
  return out;
}

/** 从音色名（en-GB-SoniaNeural、cmn-CN-Chirp3-…）取地区；取不到返回空 */
function localeOfVoice(name) {
  return (/^([a-z]{2,3}-(?:[A-Z][a-z]{3}-)?[A-Z]{2})-/.exec(name) || [])[1] || "";
}

/**
 * @param {{
 *   userData: string,
 *   fetch: (url: string, init?: any) => Promise<any>,
 *   vault: { strength: () => Promise<string>, encrypt: (s: string) => Promise<string>, decrypt: (s: string) => Promise<string> },
 *   aiPresetKey?: (preset: string) => Promise<string>,
 *   now?: () => number,
 *   wait?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *   asyncDeadlineMs?: number,
 *   adapters?: any[]
 * }} deps
 */
function createTtsService({ userData, fetch, vault, aiPresetKey = async () => "", now = Date.now, wait = defaultWait, asyncDeadlineMs, adapters }) {
  const protocolAdapters = Array.isArray(adapters) && adapters.length
    ? adapters.filter(Boolean)
    : taskAdapters.listAdapters();
  const root = path.resolve(userData, "cache", "tts");
  const indexFile = path.join(root, "index.json");
  const configFile = path.join(userData, "tts-config.json");
  const sessionKeys = new Map();
  const inflight = new Map();
  /** 缓存键 → 「重新生成」代次（只增不减；进程内有效） */
  const generation = new Map();
  const voiceCache = new Map();
  /** @type {Map<string, any> | null} */
  let index = null;
  let indexTimer = null;
  let active = 0;
  /** @type {Array<() => void>} */
  const queue = [];

  // ---------------- 配置 ----------------

  function readConfig() {
    let raw = readJsonObject(configFile, () => ({}));
    const pick = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : {});
    const str = (v, d) => (typeof v === "string" ? v.trim() : d);
    const g = pick(raw.gemini);
    const a = pick(raw.azure);
    const o = pick(raw.openai);
    const gg = pick(raw.google);
    const el = pick(raw.elevenlabs);
    const vc = pick(raw.volc);
    const qw = pick(raw.qwen);
    const sf = pick(raw.stepfun);
    const lo = pick(raw.local);
    const legacyAt = pick(raw.autotts);
    const hasLegacyTask = Object.prototype.hasOwnProperty.call(raw, "autotts");
    const legacyProvider = raw.provider === "autotts";
    const hasTask = Object.prototype.hasOwnProperty.call(raw, "httptask");
    let ht = pick(raw.httptask);
    let migrated = false;
    if (!hasTask && (hasLegacyTask || legacyProvider)) {
      const legacyBase = taskProtocol.normalizeTaskBaseUrl(str(legacyAt.baseUrl, ""));
      const legacyBinding = taskKeyBinding(legacyBase);
      const legacyProfile = taskProtocol.validateTaskProfile(LEGACY_HTTP_TASK_PROFILE).value;
      ht = {
        baseUrl: legacyBase,
        model: "",
        voice: str(legacyAt.voice, "").slice(0, 300),
        profile: legacyProfile,
        keyEnc: str(legacyAt.keyEnc, ""),
        keyBinding: str(legacyAt.keyEnc, "") ? legacyBinding : ""
      };
      const legacySession = sessionKeys.get("autotts");
      if (legacySession && !sessionKeys.has("httptask")) {
        sessionKeys.set("httptask", { key: String(legacySession), binding: legacyBinding });
        sessionKeys.delete("autotts");
      }
      migrated = true;
    }
    if (hasLegacyTask || legacyProvider) migrated = true;
    if (Object.prototype.hasOwnProperty.call(ht, "preset")) {
      if (ht.preset === "autotts" && !ht.profile) {
        ht = { ...ht, profile: LEGACY_HTTP_TASK_PROFILE };
      }
      migrated = true;
    }
    const protocolId = str(ht.protocolId, "").slice(0, 100);
    const protocolVersion = Number(ht.protocolVersion);
    const activeAdapter = taskAdapters.getAdapter(protocolId, protocolVersion, protocolAdapters);
    const rawTaskBase = str(ht.baseUrl, core.DEFAULTS.httptask.baseUrl);
    const taskBase = protocolId
      ? (activeAdapter ? activeAdapter.normalizeBaseUrl(rawTaskBase) : "")
      : taskProtocol.normalizeTaskBaseUrl(rawTaskBase);
    const currentBinding = protocolId
      ? (activeAdapter ? adapterTaskKeyBinding(activeAdapter, taskBase) : "")
      : taskKeyBinding(taskBase);
    const oldBindings = new Set([
      legacyTaskKeyBinding("autotts", taskBase),
      legacyTaskKeyBinding("custom", taskBase)
    ]);
    const checkedProfile = taskProtocol.validateTaskProfile(ht.profile);
    const taskProfile = checkedProfile.ok ? checkedProfile.value : null;
    const taskKeyEnc = str(ht.keyEnc, "");
    let taskKeyBindingValue = str(ht.keyBinding, "");
    if (taskKeyEnc) {
      if (!protocolId && taskKeyBindingValue !== currentBinding && oldBindings.has(taskKeyBindingValue)) {
        taskKeyBindingValue = currentBinding;
        migrated = true;
      }
    } else taskKeyBindingValue = "";
    const taskSession = sessionKeys.get("httptask");
    if (!protocolId && taskSession && typeof taskSession === "object" && oldBindings.has(taskSession.binding)) {
      sessionKeys.set("httptask", { key: taskSession.key, binding: currentBinding });
    }
    const rawPending = pick(ht.pending);
    const hasPending = Object.keys(rawPending).length > 0;
    const pendingProtocolId = str(rawPending.protocolId, "").slice(0, 100);
    const pendingProtocolVersion = Number(rawPending.protocolVersion);
    const pendingAdapter = taskAdapters.getAdapter(pendingProtocolId, pendingProtocolVersion, protocolAdapters);
    const rawPendingBase = str(rawPending.baseUrl, "");
    const pendingBase = pendingProtocolId
      ? (pendingAdapter ? pendingAdapter.normalizeBaseUrl(rawPendingBase) : "")
      : taskProtocol.normalizeTaskBaseUrl(rawPendingBase);
    const pendingKeyEnc = str(rawPending.keyEnc, "");
    let pendingKeyBindingValue = str(rawPending.keyBinding, "");
    if (pendingKeyEnc && pendingKeyBindingValue !== pendingTaskKeyBinding(pendingBase)) {
      pendingKeyBindingValue = "";
    }
    const pendingDiscoveryRaw = pick(rawPending.discovery);
    const pendingDiscovery = pendingDiscoveryRaw.protocolId
      ? {
        protocolId: str(pendingDiscoveryRaw.protocolId, "").slice(0, 100),
        protocolVersion: Number(pendingDiscoveryRaw.protocolVersion) || 0,
        capabilityVersion: Number(pendingDiscoveryRaw.capabilityVersion) || 0,
        baseUrl: str(pendingDiscoveryRaw.baseUrl, "").slice(0, 512),
        authFingerprint: str(pendingDiscoveryRaw.authFingerprint, "").slice(0, 128),
        discoveredAt: Number(pendingDiscoveryRaw.discoveredAt) || 0
      }
      : null;
    const pending = hasPending ? {
      baseUrl: pendingBase,
      model: taskSetting(rawPending.model, core.DEFAULTS.httptask.model),
      voice: taskSetting(rawPending.voice, core.DEFAULTS.httptask.voice),
      protocolId: pendingProtocolId,
      protocolVersion: Number.isFinite(pendingProtocolVersion) ? pendingProtocolVersion : 0,
      keyEnc: pendingKeyEnc,
      keyBinding: pendingKeyBindingValue,
      keyCleared: rawPending.keyCleared === true,
      discovery: pendingDiscovery
    } : null;
    const rawDiscovery = pick(ht.lastDiscovery);
    const lastDiscovery = rawDiscovery.protocolId
      ? {
        protocolId: str(rawDiscovery.protocolId, "").slice(0, 100),
        protocolVersion: Number(rawDiscovery.protocolVersion) || 0,
        capabilityVersion: Number(rawDiscovery.capabilityVersion) || 0,
        baseUrl: str(rawDiscovery.baseUrl, "").slice(0, 512),
        authFingerprint: str(rawDiscovery.authFingerprint, "").slice(0, 128),
        discoveredAt: Number(rawDiscovery.discoveredAt) || 0
      }
      : null;
    const task = {
      baseUrl: taskBase,
      model: taskSetting(ht.model, core.DEFAULTS.httptask.model),
      voice: taskSetting(ht.voice, core.DEFAULTS.httptask.voice),
      profile: taskProfile,
      keyEnc: taskKeyEnc,
      keyBinding: taskKeyBindingValue,
      protocolId,
      protocolVersion: Number.isFinite(protocolVersion) ? protocolVersion : 0,
      lastDiscovery,
      pending
    };
    const taskProvider = legacyProvider ? "httptask" : raw.provider;
    if (migrated) {
      raw = { ...raw, provider: taskProvider };
      delete raw.autotts;
      raw.httptask = {
        baseUrl: task.baseUrl,
        model: task.model,
        voice: task.voice,
        profile: task.profile,
        keyEnc: task.keyEnc,
        keyBinding: task.keyBinding,
        protocolId: task.protocolId,
        protocolVersion: task.protocolVersion,
        lastDiscovery: task.lastDiscovery,
        pending: task.pending
      };
      try {
        writeJsonAtomic(configFile, raw);
      } catch { /* 写入失败：本次运行继续使用迁移视图，下次读取再试 */ }
    }
    const limit = Math.round(Number(raw.cacheLimitMB));
    return {
      provider: core.PROVIDERS.includes(taskProvider) ? taskProvider : "system",
      gender: raw.gender === "male" ? "male" : "female",
      byLang: readLangRules(raw.byLang),
      cacheLimitMB: Number.isFinite(limit) && limit >= 50 && limit <= 4000 ? limit : DEFAULT_CACHE_MB,
      local: {
        baseUrl: core.normalizeLocalBaseUrl(str(lo.baseUrl, core.DEFAULTS.local.baseUrl)),
        model: str(lo.model, core.DEFAULTS.local.model),
        voice: str(lo.voice, core.DEFAULTS.local.voice),
        keyEnc: str(lo.keyEnc, "")
      },
      httptask: task,
      gemini: { model: str(g.model, core.DEFAULTS.gemini.model) || core.DEFAULTS.gemini.model, keyEnc: str(g.keyEnc, ""), reuseAi: g.reuseAi !== false },
      azure: { region: str(a.region, core.DEFAULTS.azure.region) || core.DEFAULTS.azure.region, keyEnc: str(a.keyEnc, "") },
      openai: {
        baseUrl: core.normalizeBaseUrl(str(o.baseUrl, core.DEFAULTS.openai.baseUrl)) || core.DEFAULTS.openai.baseUrl,
        model: str(o.model, core.DEFAULTS.openai.model) || core.DEFAULTS.openai.model,
        voice: str(o.voice, core.DEFAULTS.openai.voice) || core.DEFAULTS.openai.voice,
        keyEnc: str(o.keyEnc, ""),
        reuseAi: o.reuseAi !== false
      },
      google: { keyEnc: str(gg.keyEnc, "") },
      elevenlabs: { model: str(el.model, core.DEFAULTS.elevenlabs.model) || core.DEFAULTS.elevenlabs.model, voice: str(el.voice, ""), keyEnc: str(el.keyEnc, "") },
      volc: { model: str(vc.model, core.DEFAULTS.volc.model) || core.DEFAULTS.volc.model, voice: str(vc.voice, ""), keyEnc: str(vc.keyEnc, "") },
      qwen: {
        model: str(qw.model, core.DEFAULTS.qwen.model) || core.DEFAULTS.qwen.model,
        region: core.qwenRegion(str(qw.region, core.DEFAULTS.qwen.region)),
        workspaceId: /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(str(qw.workspaceId, "")) ? str(qw.workspaceId, "") : "",
        voice: str(qw.voice, ""),
        keyEnc: str(qw.keyEnc, "")
      },
      stepfun: { model: str(sf.model, core.DEFAULTS.stepfun.model) || core.DEFAULTS.stepfun.model, voice: str(sf.voice, ""), keyEnc: str(sf.keyEnc, "") }
    };
  }

  function writeConfig(cfg) {
    writeJsonAtomic(configFile, cfg);
  }

  async function ownKey(provider, cfg) {
    const enc = cfg[provider]?.keyEnc;
    const bound = provider === "httptask" ? cfg.httptask.keyBinding : "";
    const task = cfg.httptask;
    const taskAdapter = task && task.protocolId
      ? taskAdapters.getAdapter(task.protocolId, task.protocolVersion, protocolAdapters)
      : null;
    const current = provider === "httptask"
      ? (taskAdapter ? adapterTaskKeyBinding(taskAdapter, task.baseUrl) : (task && !task.protocolId ? taskKeyBinding(task.baseUrl) : ""))
      : "";
    if (enc && (provider !== "httptask" || bound === current)) {
      try {
        const k = await vault.decrypt(enc);
        if (k) return k;
      } catch { /* 解不出回落内存 */ }
    }
    const memory = sessionKeys.get(provider);
    if (provider === "httptask") {
      return memory && typeof memory === "object" && memory.binding === current ? memory.key || "" : "";
    }
    return typeof memory === "string" ? memory : "";
  }

  async function pendingKey(cfg) {
    const active = cfg.httptask;
    const pending = active && active.pending;
    if (!pending) return "";
    const binding = pendingTaskKeyBinding(pending.baseUrl);
    if (pending.keyEnc && pending.keyBinding === binding) {
      try {
        const value = await vault.decrypt(pending.keyEnc);
        if (value) return value;
      } catch { /* 解不出回落内存 */ }
    }
    const memory = sessionKeys.get("httptask-pending");
    if (memory && typeof memory === "object" && memory.binding === binding && typeof memory.key === "string") {
      return memory.key;
    }
    if (pending.keyCleared) return "";
    if (pending.baseUrl && pending.baseUrl === active.baseUrl) return ownKey("httptask", cfg);
    return "";
  }

  /** 自己的 Key 优先；Gemini / OpenAI 可复用「AI 服务」里同一服务商已保存的 Key（免重复粘贴） */
  async function keyFor(provider, cfg) {
    const own = await ownKey(provider, cfg);
    if (own) return own;
    if (provider === "gemini" && cfg.gemini.reuseAi) return (await aiPresetKey("gemini").catch(() => "")) || "";
    if (provider === "openai" && cfg.openai.reuseAi && /^https:\/\/api\.openai\.com\//.test(cfg.openai.baseUrl)) return (await aiPresetKey("openai").catch(() => "")) || "";
    return "";
  }

  function discoveryView(record, source, token) {
    const protocolId = source && source.protocolId ? source.protocolId : "";
    const selected = taskAdapters.getAdapter(protocolId, source && source.protocolVersion, protocolAdapters);
    if (!selected) return { protocolId, protocolVersion: Number(source && source.protocolVersion) || 0, fresh: false, reason: protocolId ? "unknown_protocol" : "not_selected", discoveredAt: 0 };
    if (!record) return { protocolId: selected.id, displayName: selected.displayName, protocolVersion: selected.version, capabilityVersion: selected.capabilityVersion, fresh: false, reason: "not_discovered", discoveredAt: 0 };
    const baseUrl = selected.normalizeBaseUrl(source.baseUrl);
    const expected = baseUrl && token ? adapterDiscoveryFingerprint(selected, baseUrl, token) : "";
    const fresh = Boolean(
      expected
      && record.protocolId === selected.id
      && record.protocolVersion === selected.version
      && record.capabilityVersion === selected.capabilityVersion
      && record.baseUrl === baseUrl
      && record.authFingerprint === expected
    );
    return {
      protocolId: selected.id,
      displayName: selected.displayName,
      protocolVersion: selected.version,
      capabilityVersion: selected.capabilityVersion,
      fresh,
      reason: fresh ? "ready" : "stale",
      discoveredAt: record.discoveredAt || 0
    };
  }

  function pendingView(task, token) {
    const pending = task && task.pending;
    if (!pending) return null;
    const adapter = taskAdapters.getAdapter(pending.protocolId, pending.protocolVersion, protocolAdapters);
    const baseUrl = pending.baseUrl;
    let verification = null;
    if (pending.discovery && adapter && baseUrl && token) {
      const expected = adapterDiscoveryFingerprint(adapter, baseUrl, token);
      verification = pending.discovery.protocolId === adapter.id
        && pending.discovery.protocolVersion === adapter.version
        && pending.discovery.capabilityVersion === adapter.capabilityVersion
        && pending.discovery.baseUrl === baseUrl
        && pending.discovery.authFingerprint === expected
        ? { protocolId: adapter.id, protocolVersion: adapter.version, fresh: true, reason: "ready", discoveredAt: pending.discovery.discoveredAt || 0 }
        : null;
    }
    return {
      baseUrl,
      model: pending.model,
      voice: pending.voice,
      protocolId: pending.protocolId,
      protocolVersion: pending.protocolVersion,
      hasKey: Boolean(token),
      keyCleared: pending.keyCleared === true,
      verification: verification || { fresh: false, reason: "not_discovered" }
    };
  }

  async function getConfig() {
    const cfg = readConfig();
    const strength = await vault.strength().catch(() => "none");
    const has = async (p) => Boolean(await ownKey(p, cfg));
    const ai = async (p) => Boolean(await aiPresetKey(p).catch(() => ""));
    const activeToken = await ownKey("httptask", cfg);
    const draftToken = await pendingKey(cfg);
    return {
      provider: cfg.provider,
      gender: cfg.gender,
      byLang: cfg.byLang,
      cacheLimitMB: cfg.cacheLimitMB,
      encryptionStrength: strength,
      geminiModels: core.GEMINI_MODELS,
      models: {
        gemini: core.GEMINI_MODELS,
        elevenlabs: core.ELEVENLABS_MODELS,
        volc: core.VOLC_MODELS,
        qwen: core.QWEN_MODELS,
        stepfun: core.STEPFUN_MODELS
      },
      asyncProtocols: protocolAdapters.map((adapter) => ({
        id: adapter.id,
        displayName: adapter.displayName,
        version: adapter.version,
        capabilityVersion: adapter.capabilityVersion,
        supportsModels: typeof adapter.buildModelsRequest === "function" && adapter.capabilities?.models !== false,
        supportsVoices: typeof adapter.buildVoicePage === "function" && adapter.capabilities?.voices !== false
      })),
      gemini: { model: cfg.gemini.model, hasKey: await has("gemini"), reuseAi: cfg.gemini.reuseAi, aiKeyAvailable: await ai("gemini") },
      azure: { region: cfg.azure.region, hasKey: await has("azure") },
      openai: { baseUrl: cfg.openai.baseUrl, model: cfg.openai.model, voice: cfg.openai.voice, hasKey: await has("openai"), reuseAi: cfg.openai.reuseAi, aiKeyAvailable: await ai("openai") },
      google: { hasKey: await has("google") },
      elevenlabs: { model: cfg.elevenlabs.model, voice: cfg.elevenlabs.voice, hasKey: await has("elevenlabs") },
      volc: { model: cfg.volc.model, voice: cfg.volc.voice, hasKey: await has("volc") },
      qwen: { model: cfg.qwen.model, region: cfg.qwen.region, workspaceId: cfg.qwen.workspaceId, voice: cfg.qwen.voice, hasKey: await has("qwen") },
      stepfun: { model: cfg.stepfun.model, voice: cfg.stepfun.voice, hasKey: await has("stepfun") },
      local: { baseUrl: cfg.local.baseUrl, model: cfg.local.model, voice: cfg.local.voice, hasKey: await has("local") },
      httptask: {
        baseUrl: cfg.httptask.baseUrl,
        model: cfg.httptask.model,
        voice: cfg.httptask.voice,
        profile: cfg.httptask.profile,
        protocolId: cfg.httptask.protocolId,
        protocolVersion: cfg.httptask.protocolVersion,
        discovery: discoveryView(cfg.httptask.lastDiscovery, cfg.httptask, activeToken),
        pending: pendingView(cfg.httptask, draftToken),
        hasKey: Boolean(activeToken)
      }
    };
  }

  function protocolFor(id, version) {
    if (typeof id !== "string" || !id.trim()) return null;
    const adapter = protocolAdapters.find((item) => item && item.id === id.trim()) || null;
    if (!adapter) {
      throw Object.assign(new Error("未知的异步任务接口类型"), { code: "httptask_protocol" });
    }
    const requested = version === undefined || version === null || version === ""
      ? adapter.version
      : Number(version);
    if (!Number.isFinite(requested) || requested !== adapter.version) {
      throw Object.assign(new Error("异步任务接口版本不受支持"), { code: "httptask_protocol_version" });
    }
    return adapter;
  }

  async function clearPendingKeyStrength() {
    sessionKeys.delete("httptask-pending");
  }

  async function setPendingKey(draft, rawKey, strength) {
    const token = typeof rawKey === "string" ? rawKey.trim() : "";
    if (!draft.baseUrl && token) {
      throw Object.assign(new Error("请先填写有效的服务地址"), { code: "httptask_config" });
    }
    if (token.length > 4096 || /[\u0000-\u001f\u007f]/.test(token)) {
      throw Object.assign(new Error("异步 TTS 访问令牌格式无效"), { code: "httptask_config" });
    }
    await clearPendingKeyStrength();
    draft.keyEnc = "";
    draft.keyBinding = "";
    draft.keyCleared = !token;
    draft.discovery = null;
    if (token) {
      const binding = pendingTaskKeyBinding(draft.baseUrl);
      draft.keyBinding = binding;
      if (strength === "secure") draft.keyEnc = await vault.encrypt(token);
      else sessionKeys.set("httptask-pending", { key: token, binding });
    }
  }

  async function mergePendingDraft(active, input, strength) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const draft = {
      baseUrl: "",
      model: "",
      voice: "",
      protocolId: "",
      protocolVersion: 0,
      keyEnc: "",
      keyBinding: "",
      keyCleared: false,
      discovery: null,
      ...(active && active.pending ? active.pending : {})
    };
    let changedBinding = false;
    let changedProtocol = false;
    if (Object.prototype.hasOwnProperty.call(source, "protocolId")) {
      const id = typeof source.protocolId === "string" ? source.protocolId.trim() : "";
      if (!id) {
        if (draft.protocolId || draft.protocolVersion) changedProtocol = true;
        draft.protocolId = "";
        draft.protocolVersion = 0;
      } else {
        const adapter = protocolFor(id, Object.prototype.hasOwnProperty.call(source, "protocolVersion")
          ? source.protocolVersion
          : draft.protocolId === id && draft.protocolVersion
            ? draft.protocolVersion
            : undefined);
        if (draft.protocolId !== adapter.id || draft.protocolVersion !== adapter.version) changedProtocol = true;
        draft.protocolId = adapter.id;
        draft.protocolVersion = adapter.version;
      }
    }
    if (typeof source.baseUrl === "string") {
      const adapter = draft.protocolId ? protocolFor(draft.protocolId, draft.protocolVersion) : null;
      const normalized = adapter
        ? adapter.normalizeBaseUrl(source.baseUrl.slice(0, 512))
        : taskProtocol.normalizeTaskBaseUrl(source.baseUrl.slice(0, 512));
      if (!normalized) {
        throw Object.assign(new Error(adapter ? "该接口类型不支持此服务地址" : "异步 TTS 服务地址无效"), { code: "httptask_config" });
      }
      if (draft.baseUrl && draft.baseUrl !== normalized) changedBinding = true;
      draft.baseUrl = normalized;
    }
    if (draft.protocolId) {
      const adapter = protocolFor(draft.protocolId, draft.protocolVersion);
      if (draft.baseUrl && adapter.normalizeBaseUrl(draft.baseUrl) !== draft.baseUrl) {
        throw Object.assign(new Error("服务地址不符合该接口类型的安全规则"), { code: "httptask_config" });
      }
    }
    if (typeof source.model === "string") draft.model = taskSetting(source.model);
    if (typeof source.voice === "string") draft.voice = taskSetting(source.voice);
    if (changedBinding) {
      draft.keyEnc = "";
      draft.keyBinding = "";
      draft.keyCleared = false;
      await clearPendingKeyStrength();
    }
    if (changedBinding) draft.discovery = null;
    else if (changedProtocol && !(draft.discovery && draft.discovery.protocolId === draft.protocolId)) {
      draft.discovery = null;
    }
    if (Object.prototype.hasOwnProperty.call(source, "key")) {
      await setPendingKey(draft, source.key, strength);
    }
    return draft;
  }

  async function activatePendingDraft(cfg, draft, strength) {
    if (!draft || !draft.protocolId) {
      throw Object.assign(new Error("请先选择内置异步任务接口"), { code: "httptask_protocol" });
    }
    const adapter = protocolFor(draft.protocolId, draft.protocolVersion);
    const baseUrl = adapter.normalizeBaseUrl(draft.baseUrl);
    if (!baseUrl) {
      throw Object.assign(new Error("服务地址不符合该接口类型的安全规则"), { code: "httptask_config" });
    }
    if (!adapter.validateSelection(draft.model, draft.voice)) {
      throw Object.assign(new Error("请选择或填写有效的模型与音色"), { code: "httptask_config" });
    }
    const rawToken = await pendingKey({ ...cfg, httptask: { ...cfg.httptask, pending: draft } });
    const token = taskAdapters.normalizeBearer(rawToken);
    if (adapter.auth && adapter.auth.required && !token) {
      throw Object.assign(new Error("请先填写并保存访问令牌"), { code: "httptask_auth" });
    }
    const binding = adapterTaskKeyBinding(adapter, baseUrl);
    let keyEnc = "";
    if (token && strength === "secure") keyEnc = await vault.encrypt(token);
    const verifiedRecord = draft.discovery;
    const fingerprint = token ? adapterDiscoveryFingerprint(adapter, baseUrl, token) : "";
    const verified = Boolean(
      verifiedRecord
      && fingerprint
      && verifiedRecord.protocolId === adapter.id
      && verifiedRecord.protocolVersion === adapter.version
      && verifiedRecord.capabilityVersion === adapter.capabilityVersion
      && verifiedRecord.baseUrl === baseUrl
      && verifiedRecord.authFingerprint === fingerprint
    );
    const next = {
      ...cfg.httptask,
      baseUrl,
      model: adapter.capabilities?.models === false ? "" : taskSetting(draft.model),
      voice: taskSetting(draft.voice),
      protocolId: adapter.id,
      protocolVersion: adapter.version,
      profile: null,
      keyEnc,
      keyBinding: token ? binding : "",
      lastDiscovery: verified ? {
        protocolId: adapter.id,
        protocolVersion: adapter.version,
        capabilityVersion: adapter.capabilityVersion,
        baseUrl,
        authFingerprint: fingerprint,
        discoveredAt: Number(verifiedRecord.discoveredAt) || now()
      } : null,
      pending: null
    };
    return { next, token, binding };
  }

  function installActivatedSession(token, binding) {
    sessionKeys.delete("httptask-pending");
    sessionKeys.delete("httptask");
    if (token) sessionKeys.set("httptask", { key: token, binding });
  }

  async function setConfig(partial) {
    const p = partial && typeof partial === "object" ? partial : {};
    const cfg = readConfig();
    if (core.PROVIDERS.includes(p.provider)) cfg.provider = p.provider;
    if (p.gender === "male" || p.gender === "female") cfg.gender = p.gender;
    if (p.byLang && typeof p.byLang === "object" && !Array.isArray(p.byLang)) {
      // 逐语言合并；值为 null＝删除该语言的单独配置
      const removed = Object.keys(p.byLang).filter((lang) => p.byLang[lang] === null);
      cfg.byLang = { ...cfg.byLang, ...readLangRules(p.byLang) };
      for (const lang of removed) delete cfg.byLang[lang];
    }
    if (p.cacheLimitMB !== undefined) {
      const n = Math.round(Number(p.cacheLimitMB));
      if (Number.isFinite(n) && n >= 50 && n <= 4000) cfg.cacheLimitMB = n;
    }
    const strength = await vault.strength().catch(() => "none");
    for (const prov of [...core.CLOUD_PROVIDERS, "local"]) {
      const part = p[prov];
      if (!part || typeof part !== "object") continue;
      const dst = cfg[prov];
      for (const f of ["model", "region", "baseUrl", "voice", "workspaceId"]) {
        if (typeof part[f] === "string" && f in dst) {
          if (f === "workspaceId") {
            const ws = part[f].trim().slice(0, 64);
            dst[f] = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(ws) ? ws : "";
          } else if (f === "region" && prov === "qwen") {
            dst[f] = core.qwenRegion(part[f].slice(0, 40));
          } else {
            dst[f] = f === "baseUrl"
              ? (prov === "local" ? core.normalizeLocalBaseUrl(part[f].slice(0, 300)) : core.normalizeBaseUrl(part[f].slice(0, 300))) || core.DEFAULTS[prov]?.baseUrl || ""
              : part[f].trim().slice(0, 300) || core.DEFAULTS[prov]?.[f] || "";
          }
        }
      }
      if (typeof part.reuseAi === "boolean" && "reuseAi" in dst) dst.reuseAi = part.reuseAi;
      if (typeof part.key === "string") {
        const k = part.key.trim();
        sessionKeys.delete(prov);
        dst.keyEnc = "";
        if (k && strength === "secure") dst.keyEnc = await vault.encrypt(k);
        else if (k) sessionKeys.set(prov, k); // 系统密钥库不可用：只放内存，绝不落明文
      }
    }
    const taskPart = p.httptask;
    if (taskPart && typeof taskPart === "object" && !Array.isArray(taskPart)) {
      let next = { ...cfg.httptask };
      if (Object.prototype.hasOwnProperty.call(taskPart, "pending")) {
        if (taskPart.pending === null) {
          next.pending = null;
          sessionKeys.delete("httptask-pending");
        } else if (taskPart.pending && typeof taskPart.pending === "object" && !Array.isArray(taskPart.pending)) {
          next.pending = await mergePendingDraft(next, taskPart.pending, strength);
        }
      }
      const directProtocol = typeof taskPart.protocolId === "string" ? taskPart.protocolId.trim() : "";
      if (taskPart.activate === true || directProtocol) {
        const direct = {};
        for (const key of ["baseUrl", "model", "voice", "protocolId", "protocolVersion", "key"]) {
          if (Object.prototype.hasOwnProperty.call(taskPart, key)) direct[key] = taskPart[key];
        }
        const seed = next.pending || {
          baseUrl: next.baseUrl,
          model: next.model,
          voice: next.voice,
          protocolId: next.protocolId,
          protocolVersion: next.protocolVersion,
          keyEnc: "",
          keyBinding: "",
          keyCleared: false,
          discovery: null
        };
        const draft = await mergePendingDraft({ ...next, pending: seed }, direct, strength);
        const activated = await activatePendingDraft({ ...cfg, httptask: next }, draft, strength);
        next = activated.next;
        installActivatedSession(activated.token, activated.binding);
      } else {
        if (typeof taskPart.baseUrl === "string") {
          const adapter = next.protocolId ? protocolFor(next.protocolId, next.protocolVersion) : null;
          const normalized = adapter
            ? adapter.normalizeBaseUrl(taskPart.baseUrl.slice(0, 512))
            : taskProtocol.normalizeTaskBaseUrl(taskPart.baseUrl.slice(0, 512));
          if (next.protocolId && !normalized) {
            throw Object.assign(new Error("服务地址不符合该接口类型的安全规则"), { code: "httptask_config" });
          }
          next.baseUrl = normalized;
          next.lastDiscovery = null;
        }
        if (typeof taskPart.model === "string") next.model = taskSetting(taskPart.model);
        if (typeof taskPart.voice === "string") next.voice = taskSetting(taskPart.voice);
        if (Object.prototype.hasOwnProperty.call(taskPart, "profile")) {
          const checked = taskProtocol.validateTaskProfile(taskPart.profile);
          if (!checked.ok) {
            throw Object.assign(new Error(checked.message), { code: checked.code || "httptask_config" });
          }
          if (checked.value && next.protocolId) {
            throw Object.assign(new Error("内置协议连接不能同时配置旧版 Profile"), { code: "httptask_config" });
          }
          next.profile = checked.value;
        }
        if (Object.prototype.hasOwnProperty.call(taskPart, "protocolId") && !directProtocol) {
          next.protocolId = "";
          next.protocolVersion = 0;
          next.lastDiscovery = null;
        }
        if (typeof taskPart.key === "string") {
          const k = taskPart.key.trim();
          sessionKeys.delete("httptask");
          next.keyEnc = "";
          next.keyBinding = "";
          if (k) {
            const adapter = next.protocolId ? protocolFor(next.protocolId, next.protocolVersion) : null;
            const binding = adapter
              ? adapterTaskKeyBinding(adapter, next.baseUrl)
              : taskKeyBinding(next.baseUrl);
            next.keyBinding = binding;
            if (strength === "secure") next.keyEnc = await vault.encrypt(k);
            else sessionKeys.set("httptask", { key: k, binding });
          }
        }
      }
      cfg.httptask = next;
    }
    writeConfig(cfg);
    voiceCache.clear();
    return getConfig();
  }

  // ---------------- 缓存 ----------------

  function loadIndex() {
    if (!index) {
      index = new Map();
      try {
        index = new Map(Object.entries(JSON.parse(fs.readFileSync(indexFile, "utf8"))));
      } catch { /* 空缓存 */ }
    }
    return index;
  }

  function flushIndex() {
    if (indexTimer) clearTimeout(indexTimer);
    indexTimer = null;
    try {
      fs.mkdirSync(root, { recursive: true });
      writeJsonAtomic(indexFile, Object.fromEntries(loadIndex()));
    } catch { /* 尽力而为 */ }
  }

  function touchIndex() {
    if (indexTimer) return;
    indexTimer = setTimeout(flushIndex, 1500);
    indexTimer.unref?.();
  }

  function lookup(key) {
    const e = loadIndex().get(key);
    if (!e || !core.CLIP_FILE.test(e.file || "")) return null;
    if (!fs.existsSync(path.join(root, e.file))) {
      loadIndex().delete(key);
      return null;
    }
    e.used = now();
    touchIndex();
    return { ok: true, src: `nuitts://c/${e.file}`, provider: e.provider, voice: e.voice, accentMode: e.accentMode, cached: true };
  }

  function save(key, provider, out) {
    if (!out || !Buffer.isBuffer(out.bytes) || out.bytes.length > core.MAX_CLIP_BYTES) {
      throw Object.assign(new Error("音频过大"), { code: "format" });
    }
    const ext = core.detectAudio(out.bytes);
    if (!ext) throw Object.assign(new Error("服务返回的不是可播放的音频"), { code: "format" });
    const file = `${core.sha256(out.bytes)}.${ext}`;
    fs.mkdirSync(root, { recursive: true });
    const full = path.join(root, file);
    if (!fs.existsSync(full)) {
      const tmp = `${full}.${process.pid}.part`;
      fs.writeFileSync(tmp, out.bytes);
      fs.renameSync(tmp, full);
    }
    loadIndex().set(key, { file, bytes: out.bytes.length, at: now(), used: now(), provider, voice: out.voice || "", accentMode: out.accentMode });
    touchIndex();
    if (loadIndex().size % 40 === 0) maintainCache();
    return { ok: true, src: `nuitts://c/${file}`, provider, voice: out.voice || "", accentMode: out.accentMode, cached: false };
  }

  function prune() {
    const entries = loadIndex();
    const limit = readConfig().cacheLimitMB * 1024 * 1024;
    const files = new Map();
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (d.isFile() && core.CLIP_FILE.test(d.name)) files.set(d.name, fs.statSync(path.join(root, d.name)).size);
      else if (d.isFile() && d.name.endsWith(".part")) fs.rmSync(path.join(root, d.name), { force: true });
    }
    let sum = 0;
    for (const size of files.values()) sum += size;
    // 超过上限才修剪，一次修到上限的 85%（留余量，避免每次写入都触发修剪）
    const cap = sum > limit ? limit * 0.85 : Infinity;
    const keep = new Set();
    let total = 0;
    for (const [key, e] of [...entries].sort((a, b) => (b[1]?.used || 0) - (a[1]?.used || 0))) {
      const size = e && files.get(e.file);
      const already = e && keep.has(e.file);
      if (!e || size === undefined || now() - (e.used || e.at || 0) > 180 * DAY || (!already && total + size > cap)) {
        entries.delete(key);
        continue;
      }
      if (!already) {
        keep.add(e.file);
        total += size;
      }
    }
    for (const f of files.keys()) if (!keep.has(f)) fs.rmSync(path.join(root, f), { force: true });
    flushIndex();
  }

  function maintainCache() {
    try {
      if (fs.existsSync(root)) prune();
    } catch { /* 尽力而为 */ }
  }

  function readClip(url) {
    const name = core.resolveClipFile(url);
    if (!name) return null;
    try {
      const file = path.join(root, name);
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size > core.MAX_CLIP_BYTES) return null;
      const bytes = fs.readFileSync(file);
      const ext = core.detectAudio(bytes);
      return ext && name.endsWith(`.${ext}`) ? { bytes, mime: core.MIME[ext], ext } : null;
    } catch {
      return null;
    }
  }

  function clearCache() {
    let freed = 0;
    inflight.clear();
    try {
      for (const d of fs.readdirSync(root, { withFileTypes: true })) {
        if (!d.isFile()) continue;
        if (core.CLIP_FILE.test(d.name)) {
          freed += fs.statSync(path.join(root, d.name)).size;
          fs.rmSync(path.join(root, d.name), { force: true });
        } else if (d.name === "index.json" || d.name.endsWith(".part")) fs.rmSync(path.join(root, d.name), { force: true });
      }
    } catch { /* 目录不存在 */ }
    index = new Map();
    return { freedBytes: freed };
  }

  function stats() {
    let files = 0;
    let bytes = 0;
    try {
      for (const d of fs.readdirSync(root, { withFileTypes: true })) {
        if (d.isFile() && core.CLIP_FILE.test(d.name)) {
          files++;
          bytes += fs.statSync(path.join(root, d.name)).size;
        }
      }
    } catch { /* 空 */ }
    return { files, bytes, limitMB: readConfig().cacheLimitMB };
  }

  // ---------------- 网络 ----------------

  function limited(fn) {
    return new Promise((resolve, reject) => {
      const run = () => {
        active++;
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            active--;
            const next = queue.shift();
            if (next) next();
          });
      };
      if (active < MAX_CONCURRENT) run();
      else queue.push(run);
    });
  }

  async function http(url, init, as) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, { ...init, signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      const aborted = e && (e.name === "AbortError" || ctrl.signal.aborted);
      throw Object.assign(new Error(aborted ? "连接超时（30 秒无响应）" : "网络不可达（如需代理，请检查系统代理设置）"), { code: aborted ? "timeout" : "network" });
    }
    try {
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const f = core.describeFailure(res.status, body);
        throw Object.assign(new Error(f.message), { code: f.code, status: res.status });
      }
      if (as === "json") return await res.json();
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > core.MAX_CLIP_BYTES) throw Object.assign(new Error("音频过大"), { code: "format" });
      return buf;
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeAsyncFailure(error) {
    if (error && typeof error.code === "string" && error.code.startsWith("httptask_")) return error;
    return asyncError("httptask_service", "异步 TTS 服务处理失败");
  }

  async function readResponseBytes(res, maxBytes, tooLargeError) {
    if (!res) throw tooLargeError();
    const declared = Number(res.headers && typeof res.headers.get === "function" ? res.headers.get("content-length") : 0);
    if (Number.isFinite(declared) && declared > maxBytes) throw tooLargeError();
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch { /* 尽力停止读取 */ }
          throw tooLargeError();
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, total);
    }
    if (typeof res.arrayBuffer !== "function") throw tooLargeError();
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > maxBytes) throw tooLargeError();
    return bytes;
  }

  async function readAsyncJson(res, maxBytes = MAX_ASYNC_JSON_BYTES) {
    const bytes = await readResponseBytes(res, maxBytes, () => {
      if (!res || (typeof res.arrayBuffer !== "function" && !(res.body && typeof res.body.getReader === "function"))) {
        return asyncError("httptask_format", "异步 TTS 服务返回的数据格式不正确");
      }
      return asyncError("httptask_format", "异步 TTS 服务返回的数据过大");
    });
    try {
      return JSON.parse(bytes.toString("utf8"));
    } catch {
      throw asyncError("httptask_format", "异步 TTS 服务返回的数据格式不正确");
    }
  }

  async function asyncHttp(built, as, parentSignal) {
    if (!built || !built.url || !built.init) {
      throw asyncError("httptask_format", "异步 TTS 请求配置无效");
    }
    const options = arguments[3] || {};
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : REQUEST_TIMEOUT_MS;
    const maxJsonBytes = Number(options.maxJsonBytes) > 0 ? Number(options.maxJsonBytes) : MAX_ASYNC_JSON_BYTES;
    const maxAudioBytes = Number(options.maxAudioBytes) > 0 ? Number(options.maxAudioBytes) : core.MAX_CLIP_BYTES;
    if (parentSignal && parentSignal.aborted) {
      throw asyncError("httptask_timeout", "异步 TTS 服务超时");
    }
    const ctrl = new AbortController();
    let localTimedOut = false;
    const onParentAbort = () => ctrl.abort();
    if (parentSignal) parentSignal.addEventListener("abort", onParentAbort, { once: true });
    const timer = setTimeout(() => {
      localTimedOut = true;
      ctrl.abort();
    }, timeoutMs);
    try {
      let res;
      try {
        res = await fetch(built.url, { ...built.init, signal: ctrl.signal });
      } catch (e) {
        if (localTimedOut || (parentSignal && parentSignal.aborted) || (e && e.name === "AbortError")) {
          throw asyncError("httptask_timeout", "异步 TTS 服务超时");
        }
        throw asyncError("httptask_network", "无法连接异步 TTS 服务，请检查服务地址与运行状态");
      }
      try {
        if (!res || !res.ok) {
          const status = res && Number(res.status) ? Number(res.status) : 0;
          if (status === 401 || status === 403) {
            throw asyncError("httptask_auth", `异步 TTS 访问令牌无效或权限不足（HTTP ${status}）`, { status });
          }
          throw asyncError("httptask_service", `异步 TTS 服务返回错误（HTTP ${status}）`, { status });
        }
        if (as === "json") return await readAsyncJson(res, maxJsonBytes);
        return await readResponseBytes(res, maxAudioBytes, () => {
          if (typeof res.arrayBuffer !== "function" && !(res.body && typeof res.body.getReader === "function")) {
            return asyncError("httptask_audio", "异步 TTS 服务返回的不是可播放的音频");
          }
          return asyncError("httptask_audio", "异步 TTS 服务返回的音频过大");
        });
      } catch (e) {
        if (e && typeof e.code === "string" && e.code.startsWith("httptask_")) throw e;
        if (localTimedOut || (parentSignal && parentSignal.aborted) || (e && e.name === "AbortError")) {
          throw asyncError("httptask_timeout", "异步 TTS 服务超时");
        }
        if (as === "json") throw asyncError("httptask_format", "异步 TTS 服务返回的数据格式不正确");
        throw asyncError("httptask_audio", "异步 TTS 服务返回的不是可播放的音频");
      }
    } finally {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
    }
  }

  function pauseAsync(ms, signal) {
    if (signal && signal.aborted) return Promise.reject(asyncError("httptask_timeout", "异步 TTS 服务超时"));
    return new Promise((resolve, reject) => {
      let settled = false;
      let pending;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener("abort", onAbort);
        fn(value);
      };
      const onAbort = () => finish(reject, asyncError("httptask_timeout", "异步 TTS 服务超时"));
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      try {
        pending = Promise.resolve(wait(ms, signal));
      } catch (e) {
        finish(reject, e);
        return;
      }
      pending.then((value) => finish(resolve, value), (error) => finish(reject, error));
    });
  }

  async function runAsyncJob(profile, config, token, req) {
    const deadline = new AbortController();
    const deadlineMs = Number.isFinite(asyncDeadlineMs) && asyncDeadlineMs > 0
      ? Math.min(taskProtocol.TASK_DEADLINE_MS, asyncDeadlineMs)
      : taskProtocol.TASK_DEADLINE_MS;
    const timer = setTimeout(() => deadline.abort(), deadlineMs);
    try {
      const submit = taskProtocol.buildTaskSubmit(profile, config, token, req);
      if (!submit) throw asyncError("httptask_config", "异步 TTS 配置无效，或模板引用了空的必需变量");
      const submitted = taskProtocol.parseTaskSubmitted(profile, await asyncHttp(submit, "json", deadline.signal));
      if (!submitted) throw asyncError("httptask_format", "异步 TTS 服务没有返回有效的任务标识");

      let delay = Number(taskProtocol.TASK_POLL.firstMs);
      let polls = 0;
      let job = null;
      for (;;) {
        if (polls >= MAX_ASYNC_POLLS) {
          throw asyncError("httptask_timeout", "异步 TTS 任务轮询次数超过上限");
        }
        polls++;
        await pauseAsync(delay, deadline.signal);
        const built = taskProtocol.buildTaskPoll(profile, config, token, submitted.id, req);
        if (!built) throw asyncError("httptask_format", "异步 TTS 任务标识或轮询配置无效");
        job = taskProtocol.parseTaskJob(
          profile,
          await asyncHttp(built, "json", deadline.signal),
          (value) => redactSecret(value, token)
        );
        if (!job) throw asyncError("httptask_format", "异步 TTS 服务返回的任务状态不符合 Profile");
        if (job.state === "pending" || job.state === "running") {
          delay = Math.min(taskProtocol.TASK_POLL.maxMs, delay + taskProtocol.TASK_POLL.stepMs);
          continue;
        }
        break;
      }

      if (job.state === "failed") {
        throw asyncError("httptask_job", job.error || "异步 TTS 任务失败");
      }
      if (job.state !== "completed") {
        throw asyncError("httptask_format", "异步 TTS 服务返回了未知任务状态");
      }
      const audioUrl = taskProtocol.resolveTaskAudioUrl(profile, config.baseUrl, job.audioUrl);
      if (!audioUrl) throw asyncError("httptask_format", "异步 TTS 服务返回的音频地址无效或跨源");
      const download = taskProtocol.buildTaskDownload(profile, config, token, audioUrl);
      if (!download) throw asyncError("httptask_format", "异步 TTS 服务返回的音频地址无效");
      const bytes = await asyncHttp(download, "bytes", deadline.signal);
      if (!core.detectAudio(bytes)) {
        throw asyncError("httptask_audio", "异步 TTS 服务返回的不是可播放的音频");
      }
      return { bytes };
    } catch (e) {
      throw normalizeAsyncFailure(e);
    } finally {
      clearTimeout(timer);
    }
  }

  async function adapterSource(cfg, requireSelection = false) {
    const pending = cfg.httptask && cfg.httptask.pending;
    const source = pending || cfg.httptask;
    if (!source || !source.protocolId) {
      throw asyncError("httptask_protocol", "请先检测接口或选择内置异步任务接口");
    }
    let adapter;
    try {
      adapter = protocolFor(source.protocolId, source.protocolVersion);
    } catch (error) {
      throw asyncError(error.code || "httptask_protocol", error.message || "异步任务接口类型无效");
    }
    const baseUrl = adapter.normalizeBaseUrl(source.baseUrl);
    if (!baseUrl) throw asyncError("httptask_config", "服务地址不符合该接口类型的安全规则");
    const token = taskAdapters.normalizeBearer(pending ? await pendingKey(cfg) : await ownKey("httptask", cfg));
    if (adapter.auth && adapter.auth.required && !token) {
      throw asyncError("httptask_auth", "请先填写并保存访问令牌");
    }
    if (requireSelection && !adapter.validateSelection(source.model, source.voice)) {
      throw asyncError("httptask_config", "请选择或填写有效的模型与音色");
    }
    return { adapter, source, baseUrl, token, pending: Boolean(pending) };
  }

  function adapterDeadline(adapter) {
    const controller = new AbortController();
    const timeoutMs = Number(adapter && adapter.limits && adapter.limits.discoveryDeadlineMs)
      || taskAdapters.DISCOVERY_DEADLINE_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    return {
      signal: controller.signal,
      clear: () => clearTimeout(timer)
    };
  }

  function adapterRequestOptions(adapter) {
    return {
      timeoutMs: Number(adapter && adapter.limits && adapter.limits.requestTimeoutMs) || taskAdapters.REQUEST_TIMEOUT_MS,
      maxJsonBytes: Number(adapter && adapter.limits && adapter.limits.maxJsonBytes) || taskAdapters.MAX_JSON_BYTES
    };
  }

  async function discover(provider) {
    if (provider !== "httptask") {
      return { ok: false, code: "unsupported", message: "该服务不支持检测接口" };
    }
    const cfg = readConfig();
    const pending = cfg.httptask && cfg.httptask.pending;
    const source = pending || cfg.httptask;
    const rawBase = source && source.baseUrl;
    const matching = protocolAdapters.filter((adapter) =>
      adapter && typeof adapter.matchesBaseUrl === "function" && adapter.matchesBaseUrl(rawBase)
    );
    const exact = matching.filter((adapter) => adapter.fallback !== true);
    const candidates = exact.length ? exact : matching.filter((adapter) => adapter.fallback === true);
    if (!candidates.length) {
      return {
        ok: true,
        status: "none",
        matches: [],
        message: "未发现受支持的异步任务协议；可选择内置接口类型后重试。"
      };
    }
    const token = taskAdapters.normalizeBearer(pending ? await pendingKey(cfg) : await ownKey("httptask", cfg));
    if (candidates.some((adapter) => adapter.auth && adapter.auth.required) && !token) {
      return { ok: false, code: "httptask_auth", message: "请先填写并保存访问令牌" };
    }
    const deadline = adapterDeadline({
      limits: {
        discoveryDeadlineMs: Math.min(...candidates.map((adapter) => Number(adapter.limits && adapter.limits.discoveryDeadlineMs) || taskAdapters.DISCOVERY_DEADLINE_MS))
      }
    });
    const matches = [];
    let firstFailure = null;
    try {
      for (const adapter of candidates) {
        const built = adapter.buildProbe(adapter.normalizeBaseUrl(rawBase), token);
        if (!built) {
          firstFailure ||= asyncError("httptask_config", "服务地址或认证配置无效");
          continue;
        }
        try {
          const payload = await asyncHttp(built, "json", deadline.signal, adapterRequestOptions(adapter));
          if (adapter.parseProbe(payload)) {
            matches.push({
              id: adapter.id,
              displayName: adapter.displayName,
              version: adapter.version,
              capabilityVersion: adapter.capabilityVersion
            });
          }
        } catch (error) {
          const failure = normalizeAsyncFailure(error);
          if (adapter.probeNotFoundIsNoMatch && failure.code === "httptask_service" && failure.status === 404) continue;
          if (!firstFailure || failure.code === "httptask_auth") firstFailure = failure;
        }
      }
    } finally {
      deadline.clear();
    }
    if (!matches.length && firstFailure) {
      return { ok: false, code: firstFailure.code, message: firstFailure.message };
    }
    if (!matches.length) {
      return { ok: true, status: "none", matches: [], message: "未发现受支持的异步任务协议" };
    }
    const status = matches.length === 1 ? "matched" : "multiple";
    if (matches.length === 1) {
      const adapter = protocolAdapters.find((item) => item.id === matches[0].id);
      const baseUrl = adapter.normalizeBaseUrl(rawBase);
      const fingerprint = adapterDiscoveryFingerprint(adapter, baseUrl, token);
      const record = {
        protocolId: adapter.id,
        protocolVersion: adapter.version,
        capabilityVersion: adapter.capabilityVersion,
        baseUrl,
        authFingerprint: fingerprint,
        discoveredAt: now()
      };
      try {
        if (pending && cfg.httptask.pending) cfg.httptask.pending.discovery = record;
        else if (cfg.httptask.protocolId === adapter.id && cfg.httptask.baseUrl === baseUrl) cfg.httptask.lastDiscovery = record;
        writeConfig(cfg);
      } catch { /* 识别结果仍在本次 IPC 返回中，失败不阻断显式检测 */ }
    }
    return { ok: true, status, matches };
  }

  async function listModels(provider) {
    if (provider !== "httptask") {
      return { ok: false, code: "unsupported", message: "该服务不支持读取模型列表" };
    }
    const cfg = readConfig();
    let context;
    try {
      context = await adapterSource(cfg, false);
    } catch (error) {
      return { ok: false, code: error.code || "httptask_config", message: error.message || "异步 TTS 配置无效" };
    }
    const deadline = adapterDeadline(context.adapter);
    try {
      if (typeof context.adapter.buildModelsRequest !== "function") {
        return { ok: false, code: "httptask_unsupported", message: "该异步任务协议不使用模型" };
      }
      const built = context.adapter.buildModelsRequest(context.baseUrl, context.token);
      if (!built) return { ok: false, code: "httptask_config", message: "模型发现配置无效" };
      const payload = await asyncHttp(built, "json", deadline.signal, adapterRequestOptions(context.adapter));
      const parsed = context.adapter.parseModels(payload);
      if (!parsed) return { ok: false, code: "httptask_format", message: "异步 TTS 服务返回的模型列表格式不正确" };
      return { ok: true, models: parsed.models, truncated: parsed.truncated === true };
    } catch (error) {
      const failure = normalizeAsyncFailure(error);
      return { ok: false, code: failure.code, message: failure.message };
    } finally {
      deadline.clear();
    }
  }

  async function listAdapterVoices(cfg, context) {
    const adapter = context.adapter;
    const maxPages = Number(adapter.limits && adapter.limits.maxVoicePagesPerType) || 1;
    const maxVoices = Number(adapter.limits && adapter.limits.maxVoices) || taskAdapters.MAX_VOICES;
    const deadline = adapterDeadline(adapter);
    const seen = new Set();
    const voices = [];
    let incomplete = false;
    let truncated = false;
    let firstFailure = null;
    try {
      for (const voiceType of (adapter.voiceTypes || [])) {
        for (let page = 0; page < maxPages && voices.length < maxVoices; page++) {
          const built = adapter.buildVoicePage(context.baseUrl, context.token, voiceType);
          if (!built) {
            incomplete = true;
            break;
          }
          try {
            const payload = await asyncHttp(built, "json", deadline.signal, adapterRequestOptions(adapter));
            const parsed = adapter.parseVoicePage(voiceType, payload);
            if (!parsed || !parsed.ok) {
              incomplete = true;
              firstFailure ||= asyncError("httptask_format", parsed && parsed.error ? redactSecret(parsed.error, context.token) : "音色列表格式不正确");
              break;
            }
            for (const voice of parsed.voices) {
              if (!voice || !voice.id || seen.has(voice.id)) continue;
              if (voices.length >= maxVoices) {
                truncated = true;
                break;
              }
              seen.add(voice.id);
              voices.push(voice);
            }
            if (parsed.hasMore || voices.length >= maxVoices) {
              truncated = true;
              break;
            }
          } catch (error) {
            const failure = normalizeAsyncFailure(error);
            incomplete = true;
            if (!firstFailure || failure.code === "httptask_auth") firstFailure = failure;
          }
        }
      }
    } finally {
      deadline.clear();
    }
    if (!voices.length && incomplete && firstFailure) {
      return { ok: false, code: firstFailure.code, message: firstFailure.message };
    }
    return { ok: true, voices, incomplete, truncated };
  }

  async function runBuiltInAsyncJob(adapter, task, token, req) {
    const deadline = new AbortController();
    const deadlineMs = Number.isFinite(asyncDeadlineMs) && asyncDeadlineMs > 0
      ? Math.min(taskProtocol.TASK_DEADLINE_MS, asyncDeadlineMs)
      : taskProtocol.TASK_DEADLINE_MS;
    const timer = setTimeout(() => deadline.abort(), deadlineMs);
    try {
      const baseUrl = adapter.normalizeBaseUrl(task.baseUrl);
      if (!baseUrl) throw asyncError("httptask_config", "服务地址不符合该接口类型的安全规则");
      if (!adapter.validateSelection(task.model, task.voice)) {
        throw asyncError("httptask_config", "请选择或填写有效的模型与音色");
      }
      const submit = adapter.buildSubmit(baseUrl, token, task, req);
      if (!submit) throw asyncError("httptask_config", "异步 TTS 请求配置无效");
      const submitted = adapter.parseSubmitted(await asyncHttp(submit, "json", deadline.signal));
      if (!submitted) throw asyncError("httptask_format", "异步 TTS 服务没有返回有效的任务标识");

      let delay = Number(taskProtocol.TASK_POLL.firstMs);
      let polls = 0;
      let job = null;
      for (;;) {
        if (polls >= MAX_ASYNC_POLLS) {
          throw asyncError("httptask_timeout", "异步 TTS 任务轮询次数超过上限");
        }
        polls++;
        await pauseAsync(delay, deadline.signal);
        const poll = adapter.buildPoll(baseUrl, token, submitted.id);
        if (!poll) throw asyncError("httptask_format", "异步 TTS 任务标识无效");
        job = adapter.parseJob(await asyncHttp(poll, "json", deadline.signal));
        if (!job) throw asyncError("httptask_format", "异步 TTS 服务返回的任务状态无效");
        if (job.state === "pending" || job.state === "running") {
          delay = Math.min(taskProtocol.TASK_POLL.maxMs, delay + taskProtocol.TASK_POLL.stepMs);
          continue;
        }
        break;
      }
      if (job.state === "failed") {
        throw asyncError("httptask_job", redactSecret(job.error || "异步 TTS 任务失败", token));
      }
      if (job.state !== "completed") {
        throw asyncError("httptask_format", "异步 TTS 服务返回了未知任务状态");
      }
      const download = adapter.buildDownload(baseUrl, token, job.fileId);
      if (!download) throw asyncError("httptask_format", "异步 TTS 服务没有返回有效的音频标识");
      let origin = "";
      try {
        origin = new URL(baseUrl).origin;
        if (new URL(download.url).origin !== origin) {
          throw asyncError("httptask_format", "异步 TTS 音频地址跨源，已拒绝下载");
        }
      } catch (error) {
        if (error && error.code === "httptask_format") throw error;
        throw asyncError("httptask_format", "异步 TTS 音频地址无效");
      }
      const bytes = await asyncHttp(download, "bytes", deadline.signal);
      if (!core.detectAudio(bytes)) {
        throw asyncError("httptask_audio", "异步 TTS 服务返回的不是可播放的音频");
      }
      return { bytes };
    } catch (error) {
      throw normalizeAsyncFailure(error);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Seed TTS 3.0 的 JSONL 流式响应：按行解析事件，音频片段由 onEvent 收集。 */
  async function httpJsonl(url, init, onEvent) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), STREAM_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, { ...init, signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      const aborted = e && (e.name === "AbortError" || ctrl.signal.aborted);
      throw Object.assign(new Error(aborted ? "连接超时（90 秒无响应）" : "网络不可达（如需代理，请检查系统代理设置）"), { code: aborted ? "timeout" : "network" });
    }
    try {
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const f = core.describeFailure(res.status, body);
        throw Object.assign(new Error(f.message), { code: f.code, status: res.status });
      }
      if (!res.body) throw Object.assign(new Error("服务没有返回音频流"), { code: "format" });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      const emit = (line) => {
        const ev = core.parseVolcEvent(line);
        if (ev) onEvent(ev);
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = pending.indexOf("\n")) >= 0) {
          emit(pending.slice(0, idx));
          pending = pending.slice(idx + 1);
        }
      }
      pending += decoder.decode();
      if (pending.trim()) emit(pending);
    } finally {
      clearTimeout(timer);
    }
  }

  async function cachedVoice(key, load) {
    if (voiceCache.has(key)) return voiceCache.get(key);
    const p = load().catch(() => null);
    voiceCache.set(key, p);
    const v = await p;
    if (v === null) setTimeout(() => voiceCache.delete(key), 10 * 60000).unref?.(); // 列表拉取失败：10 分钟后再试
    return v;
  }

  async function runGemini(cfg, key, req) {
    const model = cfg.gemini.model;
    const fallback = cfg.gemini.voice || core.GEMINI_FALLBACK_VOICE[req.gender];
    let voice = null;
    if (!cfg.gemini.voice && !core.geminiIsLegacy(model)) {
      voice = await cachedVoice(`g|${req.locale}|${req.voiceSearch}|${req.gender}`, async () => core.pickGeminiVoice(await http(core.geminiVoicesUrl(req), { headers: { "x-goog-api-key": key } }, "json"), req));
    }
    const attempt = async (v, matched) => {
      const { url, init } = core.buildGeminiRequest({ key, model, voice: v, req, voiceMatched: matched });
      const bytes = core.parseGeminiAudio(await http(url, init, "json"));
      if (!bytes) throw Object.assign(new Error("Gemini 没有返回音频"), { code: "format" });
      return { bytes, voice: v, accentMode: matched ? "voice" : req.hint ? "style" : "voice" };
    };
    if (voice) {
      try {
        return await attempt(voice, true);
      } catch (e) {
        if (e.code !== "request" && e.code !== "model") throw e; // 地区音色不被接受时退回内置音色 + 口音描述
      }
    }
    return attempt(fallback, false);
  }

  async function runAzure(cfg, key, req) {
    const region = cfg.azure.region;
    if (cfg.azure.voice) {
      const voice = cfg.azure.voice;
      const { url, init } = core.buildAzureRequest({ key, region, voice, voiceLocale: localeOfVoice(voice), req });
      return { bytes: await http(url, init, "bytes"), voice, accentMode: req.steer ? "none" : "voice" };
    }
    const list = await cachedVoice(`a|${region}`, () => http(core.azureVoicesUrl(region), { headers: { "Ocp-Apim-Subscription-Key": key } }, "json"));
    const ranked = core.rankAzureVoices(list || [], req);
    if (!ranked.length) throw Object.assign(new Error("该服务没有这种语言 / 口音的音色"), { code: "unsupported" });
    let lastErr = null;
    for (const v of ranked.slice(0, 2)) {
      try {
        const { url, init } = core.buildAzureRequest({ key, region, voice: v.name, voiceLocale: v.locale, req });
        return { bytes: await http(url, init, "bytes"), voice: v.name, accentMode: req.steer ? "none" : "voice" };
      } catch (e) {
        lastErr = e;
        if (e.code !== "request" && e.code !== "model") throw e; // HD 音色在部分区域不可用：换下一个
      }
    }
    throw lastErr;
  }

  async function runOpenAI(cfg, key, req) {
    const o = cfg.openai;
    const { url, init } = core.buildOpenAIRequest({ key, baseUrl: o.baseUrl, model: o.model, voice: o.voice, req });
    const steerable = core.openaiSupportsInstructions(o.model);
    return { bytes: await http(url, init, "bytes"), voice: o.voice, accentMode: !req.hint ? "voice" : steerable ? "style" : "none" };
  }

  async function runLocal(cfg, token, req) {
    const l = cfg.local;
    if (!l.baseUrl) throw Object.assign(new Error("请先填写本机 TTS 服务地址"), { code: "local_config" });
    if (!l.model) throw Object.assign(new Error("请先填写本机 TTS 模型标识"), { code: "local_config" });
    const built = core.buildLocalRequest({ token, baseUrl: l.baseUrl, model: l.model, voice: l.voice, req });
    if (!built) throw Object.assign(new Error("本机 TTS 服务配置无效"), { code: "local_config" });
    try {
      const bytes = await http(built.url, built.init, "bytes");
      if (!core.detectAudio(bytes)) throw Object.assign(new Error("本机 TTS 服务返回的不是可播放的音频"), { code: "local_audio" });
      return { bytes, voice: l.voice, accentMode: "none" };
    } catch (e) {
      if (e && e.code === "network") throw Object.assign(new Error("无法连接本机 TTS 服务，请确认服务已启动且地址正确"), { code: "local_network" });
      if (e && e.code === "timeout") throw Object.assign(new Error("本机 TTS 服务超时，请检查外部模型是否已加载"), { code: "local_timeout" });
      if (e && e.code === "auth") throw Object.assign(new Error(`本机 TTS 访问令牌无效或权限不足（HTTP ${e.status || 401}）`), { code: "local_auth" });
      if (e && e.code === "local_audio") throw e;
      throw Object.assign(new Error(e && e.message ? e.message : "本机 TTS 服务返回错误"), { code: "local_service" });
    }
  }

  async function runHttpTask(cfg, token, req) {
    const task = cfg.httptask;
    if (!task.baseUrl) throw asyncError("httptask_config", "请先填写异步 TTS 服务地址");
    if (task.protocolId) {
      const adapter = protocolFor(task.protocolId, task.protocolVersion);
      const bearer = taskAdapters.normalizeBearer(token);
      if (adapter.auth && adapter.auth.required && !bearer) {
        throw asyncError("httptask_auth", "请先填写并保存访问令牌");
      }
      if (!adapter.validateSelection(task.model, task.voice)) {
        throw asyncError("httptask_config", "请选择或填写有效的模型与音色");
      }
      const out = await runBuiltInAsyncJob(adapter, task, bearer, req);
      return { bytes: out.bytes, voice: task.voice, accentMode: "none" };
    }
    const profile = resolveTaskProfile(task.profile);
    if (!profile) throw asyncError("httptask_config", "任务协议配置无效，请检查 Profile");
    const out = await runAsyncJob(profile, task, token, req);
    return { bytes: out.bytes, voice: task.voice, accentMode: "none" };
  }

  async function runGoogle(cfg, key, req) {
    const own = cfg.google.voice || "";
    if (own) req = { ...req, providerLocale: { ...req.providerLocale, google: localeOfVoice(own) || req.providerLocale.google } };
    const voices = own ? [{ name: own }] : await cachedVoice(`go|${req.providerLocale.google || req.locale}|${req.gender}`, async () => core.rankGoogleVoices(await http(core.googleVoicesUrl(key, req), {}, "json"), req));
    const name = voices && voices[0] ? voices[0].name : "";
    const { url, init } = core.buildGoogleRequest({ key, voice: name, req });
    const json = await http(url, init, "json");
    const bytes = json && typeof json.audioContent === "string" ? Buffer.from(json.audioContent, "base64") : null;
    if (!bytes || !core.detectAudio(bytes)) throw Object.assign(new Error("Google 没有返回音频"), { code: "format" });
    return { bytes, voice: name, accentMode: req.steer ? "none" : "voice" };
  }

  async function runElevenLabs(cfg, key, req) {
    const el = cfg.elevenlabs;
    const voices = await cachedVoice(`el|${req.locale}|${req.gender}|${req.voiceSearch}`, async () =>
      core.rankElevenLabsVoices(await http(core.elevenLabsVoicesUrl(), { headers: { "xi-api-key": key } }, "json"), req)
    );
    const picked = el.voice ? { id: el.voice, accentMatched: false } : voices && voices[0] ? voices[0] : null;
    const voice = (picked && picked.id) || core.ELEVENLABS_FALLBACK_VOICE;
    const { url, init } = core.buildElevenLabsRequest({ key, voice, model: el.model, req });
    return { bytes: await http(url, init, "bytes"), voice, accentMode: core.elevenLabsAccentMode(req, !!(picked && picked.accentMatched)) };
  }

  async function runVolc(cfg, key, req) {
    const v = cfg.volc;
    const voice = v.voice || core.pickVolcVoice(req);
    const { url, init } = core.buildVolcRequest({ key, model: v.model, voice, req });
    const chunks = [];
    await httpJsonl(url, init, (ev) => {
      if (ev.event === "error") {
        const err = ev.error && typeof ev.error === "object" ? ev.error : {};
        const message = String(err.message || "Seed TTS 返回错误");
        const code = /auth|permission|key|token/i.test(`${err.type || ""} ${err.code || ""} ${message}`) ? "auth" : "request";
        throw Object.assign(new Error(message), { code });
      }
      if (ev.event === "audio" && typeof ev.audio === "string" && ev.audio) {
        chunks.push(Buffer.from(ev.audio, "base64"));
      }
    });
    const bytes = Buffer.concat(chunks);
    if (!bytes.length) throw Object.assign(new Error("Seed TTS 没有返回音频"), { code: "format" });
    return { bytes, voice, accentMode: core.volcAccentMode(req) };
  }

  async function runQwen(cfg, key, req) {
    const q = cfg.qwen;
    if (!q.workspaceId) throw Object.assign(new Error("请先在设置中填写阿里云百炼工作空间 ID"), { code: "config" });
    const voice = q.voice || core.pickQwenVoice(req);
    const built = core.buildQwenRequest({ key, model: q.model, region: q.region, workspaceId: q.workspaceId, voice, req });
    if (!built) throw Object.assign(new Error("阿里云百炼工作空间 ID 无效"), { code: "config" });
    const json = await http(built.url, built.init, "json");
    if (json && typeof json === "object" && typeof json.code === "string" && json.code) {
      const f = core.describeFailure(Number(json.status_code) || 400, json.message || json.code);
      throw Object.assign(new Error(f.message), { code: f.code });
    }
    const parsed = core.parseQwenAudio(json);
    if (!parsed) throw Object.assign(new Error("阿里云百炼没有返回音频"), { code: "format" });
    let bytes = parsed.bytes;
    if (!bytes && parsed.url) {
      if (!core.qwenAudioUrlAllowed(parsed.url)) throw Object.assign(new Error("音频地址不在阿里云域名下，已拒绝下载"), { code: "format" });
      bytes = await http(parsed.url, { method: "GET" }, "bytes");
    }
    if (!bytes || !bytes.length) throw Object.assign(new Error("阿里云百炼没有返回音频"), { code: "format" });
    return { bytes, voice, accentMode: core.qwenAccentMode(req) };
  }

  async function runStepFun(cfg, key, req) {
    if (req.text.length > core.textLimitOf("stepfun")) {
      throw Object.assign(new Error("阶跃星辰单次最多 1000 字符，请缩短后再试"), { code: "toolong" });
    }
    const s = cfg.stepfun;
    const voice = s.voice || core.pickStepFunVoice(req);
    const { url, init } = core.buildStepFunRequest({ key, model: s.model, voice, req });
    return { bytes: await http(url, init, "bytes"), voice, accentMode: core.stepfunAccentMode(req) };
  }

  const RUNNERS = {
    local: runLocal,
    httptask: runHttpTask,
    gemini: runGemini,
    azure: runAzure,
    openai: runOpenAI,
    google: runGoogle,
    elevenlabs: runElevenLabs,
    volc: runVolc,
    qwen: runQwen,
    stepfun: runStepFun
  };

  function profileOf(cfg, provider, token) {
    if (provider === "local") return { model: cfg.local.model, voice: cfg.local.voice, baseUrl: cfg.local.baseUrl };
    if (provider === "httptask") {
      const adapter = cfg.httptask.protocolId
        ? taskAdapters.getAdapter(cfg.httptask.protocolId, cfg.httptask.protocolVersion, protocolAdapters)
        : null;
      const resolved = resolveTaskProfile(cfg.httptask.profile);
      return {
        model: cfg.httptask.model,
        voice: cfg.httptask.voice,
        baseUrl: cfg.httptask.baseUrl,
        protocol: adapter
          ? JSON.stringify([adapter.id, adapter.version, adapter.capabilityVersion])
          : JSON.stringify(resolved ? resolved.value : cfg.httptask.profile || null),
        tokenDigest: token ? core.sha256(JSON.stringify(["tts-token", token])) : ""
      };
    }
    if (provider === "gemini") return { model: cfg.gemini.model, voice: cfg.gemini.voice };
    if (provider === "openai") return { model: cfg.openai.model, voice: cfg.openai.voice, baseUrl: cfg.openai.baseUrl };
    if (provider === "azure") return { baseUrl: cfg.azure.region, voice: cfg.azure.voice };
    if (provider === "google") return { voice: cfg.google.voice };
    if (provider === "elevenlabs") return { model: cfg.elevenlabs.model, voice: cfg.elevenlabs.voice };
    if (provider === "volc") return { model: cfg.volc.model, voice: cfg.volc.voice };
    if (provider === "qwen") return { model: cfg.qwen.model, voice: cfg.qwen.voice, baseUrl: `${cfg.qwen.workspaceId}|${cfg.qwen.region}` };
    if (provider === "stepfun") return { model: cfg.stepfun.model, voice: cfg.stepfun.voice };
    return {};
  }

  /**
   * 合成一段读音。opts.cacheOnly：只查缓存不联网（复习卡面秒开）；opts.provider：测试指定服务；opts.bypassCache：测试用；
   * opts.regenerate：重新生成（跳过缓存与在途合并，成功后覆盖同键缓存；返回附 same＝与旧缓存字节相同）。
   * 返回 { ok:true, src, provider, voice, accentMode, cached } | { ok:false, code, message }
   */
  async function synthesize(input, opts = {}) {
    let cfg = readConfig();
    const req = core.normalizeRequest({ ...(input || {}), gender: cfg.gender });
    if (!req) return { ok: false, code: "request", message: "朗读内容为空或语言无效" };
    // 按语言配置：该语言有单独规则时用它的服务 / 模型 / 音色；测试指定服务（opts.provider）不受影响
    const rule = opts.provider ? null : cfg.byLang[ruleLangOf(req.locale)] || null;
    const provider = opts.provider && core.PROVIDERS.includes(opts.provider) ? opts.provider : rule ? rule.provider : cfg.provider;
    if (provider === "system") return { ok: false, code: "system", message: "", ...(rule && rule.voice ? { voice: rule.voice } : {}) };
    if (rule) {
      cfg = { ...cfg, [provider]: { ...cfg[provider], ...(rule.model ? { model: rule.model } : {}), ...(rule.voice ? { voice: rule.voice } : {}) } };
    }
    if (provider === "local" && !cfg.local.baseUrl) return { ok: false, code: "local_config", message: "请先填写本机 TTS 服务地址" };
    if (provider === "local" && !cfg.local.model) return { ok: false, code: "local_config", message: "请先填写本机 TTS 模型标识" };
    if (provider === "httptask" && !cfg.httptask.baseUrl) return { ok: false, code: "httptask_config", message: "请先填写异步 TTS 服务地址" };
    let taskToken = "";
    if (provider === "httptask") {
      taskToken = taskAdapters.normalizeBearer(await ownKey(provider, cfg));
      if (cfg.httptask.protocolId) {
        let adapter;
        try {
          adapter = protocolFor(cfg.httptask.protocolId, cfg.httptask.protocolVersion);
        } catch (error) {
          return { ok: false, code: error.code || "httptask_protocol", message: error.message || "异步任务接口类型无效" };
        }
        if (!adapter.normalizeBaseUrl(cfg.httptask.baseUrl)) {
          return { ok: false, code: "httptask_config", message: "服务地址不符合该接口类型的安全规则" };
        }
        if (!adapter.validateSelection(cfg.httptask.model, cfg.httptask.voice)) {
          return { ok: false, code: "httptask_config", message: "请选择或填写有效的模型与音色" };
        }
        if (adapter.auth && adapter.auth.required && !taskToken) {
          return { ok: false, code: "httptask_auth", message: "请先填写并保存访问令牌" };
        }
      } else if (!resolveTaskProfile(cfg.httptask.profile)) {
        return { ok: false, code: "httptask_config", message: "任务协议配置无效，请检查 Profile" };
      }
    }
    if (req.text.length > core.textLimitOf(provider)) {
      return { ok: false, code: "toolong", message: `该服务单次最多 ${core.textLimitOf(provider)} 字符` };
    }
    const key = core.cacheKey(provider, profileOf(cfg, provider, taskToken), req);
    // 「重新生成发音」：opts.regenerate 跳过缓存与在途合并，强制向服务商重新请求，成功后覆盖同一缓存键；
    // 失败不动旧条目（旧音频仍可播放）。按键维护代次：重新生成开始后，更早发起的请求即使晚到也不得写回旧音频。
    const regenerate = !!opts.regenerate;
    const previous = regenerate ? loadIndex().get(key) : null;
    if (!opts.bypassCache && !regenerate) {
      const hit = lookup(key);
      if (hit) return hit;
    }
    if (opts.cacheOnly) return { ok: false, code: "miss", message: "" };
    if (!regenerate && inflight.has(key)) return inflight.get(key);
    const gen = (generation.get(key) || 0) + (regenerate ? 1 : 0);
    if (regenerate) generation.set(key, gen);
    const job = (async () => {
      const apiKey = provider === "httptask" ? taskToken : provider === "local" ? await ownKey(provider, cfg) : await keyFor(provider, cfg);
      if (core.providerRequiresKey(provider) && !apiKey) return { ok: false, code: "nokey", message: "尚未配置该发音服务的 API Key" };
      try {
        const out = await limited(() => RUNNERS[provider](cfg, apiKey, req));
        if ((generation.get(key) || 0) !== gen) {
          // 被更新的「重新生成」取代：不写缓存，直接返回较新的条目（若有）
          const newer = lookup(key);
          if (newer) return newer;
        }
        const saved = save(key, provider, out);
        return regenerate ? { ...saved, same: !!previous && previous.file === `${saved.src.slice("nuitts://c/".length)}` } : saved;
      } catch (e) {
        return { ok: false, code: e && e.code ? e.code : "error", message: e && e.message ? e.message : String(e) };
      }
    })();
    inflight.set(key, job);
    try {
      return await job;
    } finally {
      if (inflight.get(key) === job) inflight.delete(key);
    }
  }

  /** 把缓存里的音频固化为书籍资产（制卡用：随备份 / 同步走，缓存修剪不影响卡片） */
  function pin(input, createAsset) {
    const clip = readClip(input && input.src);
    if (!clip) return { error: "音频缓存已失效，请重新播放一次再制卡" };
    try {
      const asset = createAsset(String(input.ownerKey || ""), "tts-audio", clip.ext, clip.bytes);
      return { assetPath: asset.assetPath };
    } catch (e) {
      return { error: e && e.message ? e.message : String(e) };
    }
  }

  async function test(provider) {
    return synthesize({ text: "Hello! This is a pronunciation test.", locale: "en-US", accent: "en-us", kind: "sentence" }, { provider, bypassCache: true });
  }

  async function listVoices(provider) {
    if (provider !== "httptask") {
      return { ok: false, code: "unsupported", message: "该服务不支持读取音色列表" };
    }
    const cfg = readConfig();
    const task = cfg.httptask;
    if (task.pending || task.protocolId) {
      try {
        const context = await adapterSource(cfg, false);
        return await listAdapterVoices(cfg, context);
      } catch (error) {
        return { ok: false, code: error.code || "httptask_config", message: error.message || "异步 TTS 配置无效" };
      }
    }
    if (!task.baseUrl) return { ok: false, code: "httptask_config", message: "请先填写异步 TTS 服务地址" };
    const profile = resolveTaskProfile(task.profile);
    if (!profile) return { ok: false, code: "httptask_config", message: "任务协议配置无效，请检查 Profile" };
    if (!profile.voices) return { ok: false, code: "unsupported", message: "当前任务协议未声明音色发现接口" };
    try {
      const token = await ownKey("httptask", cfg);
      const built = taskProtocol.buildTaskVoicesRequest(profile, task, token, { text: "", locale: "", gender: cfg.gender });
      if (!built) return { ok: false, code: "httptask_config", message: "音色发现请求缺少必需的 Profile 变量" };
      const payload = await asyncHttp(built, "json");
      const voices = taskProtocol.parseTaskVoices(profile, payload);
      if (!voices) return { ok: false, code: "httptask_format", message: "异步 TTS 服务返回的音色列表不符合 Profile" };
      return { ok: true, voices };
    } catch (e) {
      const failure = normalizeAsyncFailure(e);
      return { ok: false, code: failure.code, message: failure.message };
    }
  }

  return { getConfig, setConfig, synthesize, pin, test, discover, listModels, listVoices, readClip, clearCache, stats, maintainCache, flushIndex };
}

module.exports = { createTtsService };
