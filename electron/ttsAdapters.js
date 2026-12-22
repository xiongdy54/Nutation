"use strict";

const taskProtocol = require("./ttsTaskProtocol");

const MAX_MODELS = 100;
const MAX_VOICES = 500;
const MAX_JSON_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const DISCOVERY_DEADLINE_MS = 30000;
const MAX_VOICE_PAGES_PER_TYPE = 1;

const MINIMAX_ID = "minimax-t2a-async-v2";
const MINIMAX_VERSION = 1;
const MINIMAX_ORIGINS = Object.freeze(["https://api.minimax.io", "https://api.minimaxi.com"]);
const MINIMAX_MODELS = Object.freeze([
  "speech-2.8-hd",
  "speech-2.8-turbo",
  "speech-2.6-hd",
  "speech-2.6-turbo",
  "speech-02-hd",
  "speech-02-turbo",
  "speech-01-hd",
  "speech-01-turbo"
]);
const MINIMAX_MODEL_SET = new Set(MINIMAX_MODELS);
const MINIMAX_VOICE_TYPES = Object.freeze(["system", "voice_cloning", "voice_generation"]);
const OPENAPI_JOB_ID = "openapi-job-queue-v1";
const OPENAPI_JOB_VERSION = 1;

function safeText(value, max = 300) {
  if (typeof value !== "string") return "";
  const out = value.trim().slice(0, max);
  return /[\u0000-\u001f\u007f]/.test(out) ? "" : out;
}

function safeId(value, max = 200) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const out = String(value).trim();
  if (!out || out.length > max || /[\u0000-\u001f\u007f]/.test(out)) return "";
  return out;
}

function positiveId(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value !== "string" || !/^[1-9]\d{0,30}$/.test(value)) return "";
  return value;
}

function normalizeBearer(value) {
  if (typeof value !== "string") return "";
  const token = value.trim();
  if (!token || token.length > 4096 || /[\u0000-\u001f\u007f]/.test(token)) return "";
  return token;
}

function authHeaders(token, json = false) {
  const bearer = normalizeBearer(token);
  if (!bearer) return null;
  return {
    Authorization: `Bearer ${bearer}`,
    ...(json ? { "Content-Type": "application/json" } : {})
  };
}

function normalizeMinimaxBaseUrl(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 512) return "";
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return "";
  }
  if (
    url.protocol !== "https:"
    || url.username
    || url.password
    || url.search
    || url.hash
    || (url.pathname !== "/" && url.pathname !== "")
    || !MINIMAX_ORIGINS.includes(url.origin)
  ) return "";
  return url.origin;
}

function matchesMinimaxBaseUrl(value) {
  return Boolean(normalizeMinimaxBaseUrl(value));
}

function minimaxRequest(baseUrl, pathname, token, options = {}) {
  const base = normalizeMinimaxBaseUrl(baseUrl);
  if (!base) return null;
  const headers = authHeaders(token, options.json);
  if (!headers) return null;
  return {
    url: `${base}${pathname}`,
    init: {
      method: options.method || "GET",
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      redirect: "error"
    }
  };
}

function buildMinimaxProbe(baseUrl, token) {
  return minimaxRequest(baseUrl, "/v1/get_voice", token, {
    method: "POST",
    json: true,
    body: { voice_type: "system", page_size: 1, cursor: "" }
  });
}

function parseMinimaxProbe(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  if (!payload.base_resp || Number(payload.base_resp.status_code) !== 0) return false;
  return Array.isArray(payload.system_voice);
}

function buildMinimaxModelsRequest(baseUrl, token) {
  return minimaxRequest(baseUrl, "/v1/models", token);
}

function parseMinimaxModels(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (payload.object !== "list" || !Array.isArray(payload.data)) return null;
  const seen = new Set();
  const models = [];
  let truncated = false;
  for (const item of payload.data) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = safeId(item.id, 100);
    if (!id || !MINIMAX_MODEL_SET.has(id)) continue;
    if (item.owned_by !== "minimax") continue;
    if (seen.has(id)) continue;
    if (models.length >= MAX_MODELS) {
      truncated = true;
      break;
    }
    seen.add(id);
    models.push({ id, name: id });
  }
  return { models, truncated };
}

function buildMinimaxVoicePage(baseUrl, token, voiceType) {
  if (!MINIMAX_VOICE_TYPES.includes(voiceType)) return null;
  return minimaxRequest(baseUrl, "/v1/get_voice", token, {
    method: "POST",
    json: true,
    body: { voice_type: voiceType, page_size: 500, cursor: "" }
  });
}

function remoteError(payload) {
  const code = Number(payload && payload.base_resp && payload.base_resp.status_code);
  if (Number.isFinite(code) && code !== 0) {
    return safeText(payload.base_resp.status_msg, 160) || `remote status ${code}`;
  }
  return "";
}

function parseMinimaxVoicePage(voiceType, payload) {
  if (!MINIMAX_VOICE_TYPES.includes(voiceType)) return null;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const field = voiceType === "system" ? "system_voice" : voiceType;
  const normalized = normalizeMinimaxVoices(payload[field], MAX_VOICES);
  return {
    ok: Number(payload.base_resp && payload.base_resp.status_code) === 0 && Array.isArray(payload[field]),
    voices: normalized,
    error: remoteError(payload),
    hasMore: payload.has_more === true,
    nextCursor: MINIMAX_VOICE_TYPES.includes(voiceType) ? safeId(payload.next_cursor, 500) : ""
  };
}

const VOICE_LOCALE_PREFIXES = Object.freeze([
  ["Chinese (Mandarin)", "zh-CN"],
  ["Chinese (Cantonese)", "zh-HK"],
  ["Chinese", "zh-CN"],
  ["English", "en"],
  ["Japanese", "ja"],
  ["Korean", "ko"],
  ["Spanish", "es"],
  ["French", "fr"],
  ["German", "de"],
  ["Russian", "ru"],
  ["Portuguese", "pt"],
  ["Italian", "it"],
  ["Arabic", "ar"],
  ["Vietnamese", "vi"],
  ["Indonesian", "id"],
  ["Turkish", "tr"],
  ["Thai", "th"],
  ["Hindi", "hi"],
  ["Dutch", "nl"],
  ["Ukrainian", "uk"],
  ["Polish", "pl"],
  ["Romanian", "ro"],
  ["Greek", "el"],
  ["Czech", "cs"],
  ["Finnish", "fi"],
  ["Danish", "da"],
  ["Hebrew", "he"],
  ["Malay", "ms"],
  ["Swedish", "sv"],
  ["Norwegian", "no"]
]);

function localeFromMinimaxVoiceId(id) {
  const text = String(id || "");
  const found = VOICE_LOCALE_PREFIXES.find(([prefix]) => text.startsWith(prefix));
  return found ? found[1] : "";
}

function genderFromVoiceText(value) {
  const text = String(value || "").toLowerCase();
  const female = /\b(female|woman|girl|lady)\b/.test(text);
  const male = /\b(male|man|boy|gentleman)\b/.test(text);
  if (female === male) return "";
  return female ? "female" : "male";
}

function normalizeMinimaxVoices(items, limit = MAX_VOICES) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const voices = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = safeId(item.voice_id, 200);
    if (!id || seen.has(id)) continue;
    const descriptions = Array.isArray(item.description)
      ? item.description.map((part) => safeText(part, 240)).filter(Boolean)
      : [];
    const description = descriptions.join(" ");
    const name = safeText(item.voice_name, 120) || safeText(descriptions[0], 120) || id;
    if (voices.length >= limit) break;
    seen.add(id);
    voices.push({
      id,
      name,
      locale: localeFromMinimaxVoiceId(id),
      gender: genderFromVoiceText(`${name} ${description}`)
    });
  }
  return voices;
}

function languageBoost(locale) {
  const value = String(locale || "").trim().toLowerCase();
  if (!value) return "auto";
  if (value.startsWith("zh-hk") || value.startsWith("zh-tw") || value.startsWith("yue")) return "Chinese,Yue";
  if (value.startsWith("zh")) return "Chinese";
  if (value.startsWith("en")) return "English";
  if (value.startsWith("ja")) return "Japanese";
  if (value.startsWith("ko")) return "Korean";
  if (value.startsWith("es")) return "Spanish";
  if (value.startsWith("fr")) return "French";
  if (value.startsWith("de")) return "German";
  if (value.startsWith("ru")) return "Russian";
  if (value.startsWith("pt")) return "Portuguese";
  if (value.startsWith("it")) return "Italian";
  if (value.startsWith("ar")) return "Arabic";
  if (value.startsWith("vi")) return "Vietnamese";
  if (value.startsWith("id")) return "Indonesian";
  if (value.startsWith("tr")) return "Turkish";
  if (value.startsWith("th")) return "Thai";
  if (value.startsWith("hi")) return "Hindi";
  return "auto";
}

function validMinimaxSelection(model, voice) {
  const modelId = safeId(model, 100);
  const voiceId = safeId(voice, 200);
  return Boolean(modelId && MINIMAX_MODEL_SET.has(modelId) && voiceId);
}

function buildMinimaxSubmit(baseUrl, token, config, request) {
  const model = safeId(config && config.model, 100);
  const voice = safeId(config && config.voice, 200);
  const text = request && typeof request.text === "string" ? request.text : "";
  if (!model || !MINIMAX_MODEL_SET.has(model) || !voice || !text) return null;
  return minimaxRequest(baseUrl, "/v1/t2a_async_v2", token, {
    method: "POST",
    json: true,
    body: {
      model,
      text,
      voice_setting: { voice_id: voice },
      language_boost: languageBoost(request.locale),
      audio_setting: {
        audio_sample_rate: 32000,
        bitrate: 128000,
        format: "mp3",
        channel: 1
      }
    }
  });
}

function parseMinimaxSubmitted(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (!payload.base_resp || Number(payload.base_resp.status_code) !== 0) return null;
  const id = positiveId(payload.task_id);
  return id ? { id, fileId: positiveId(payload.file_id) } : null;
}

function buildMinimaxPoll(baseUrl, token, taskId) {
  const id = positiveId(taskId);
  if (!id) return null;
  return minimaxRequest(baseUrl, `/v1/query/t2a_async_query_v2?task_id=${encodeURIComponent(id)}`, token);
}

function parseMinimaxJob(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (!payload.base_resp || Number(payload.base_resp.status_code) !== 0) {
    const error = remoteError(payload);
    return error ? { state: "failed", error } : null;
  }
  const status = safeText(payload.status, 40);
  if (status === "Processing") return { state: "running" };
  if (status === "Success") {
    const fileId = positiveId(payload.file_id);
    return fileId ? { state: "completed", fileId } : null;
  }
  if (status === "Failed" || status === "Expired") {
    return {
      state: "failed",
      error: status === "Expired" ? "speech task expired" : remoteError(payload) || "speech task failed"
    };
  }
  return null;
}

function buildMinimaxDownload(baseUrl, token, fileId) {
  const id = positiveId(fileId);
  if (!id) return null;
  return minimaxRequest(baseUrl, `/v1/files/retrieve_content?file_id=${encodeURIComponent(id)}`, token);
}

function normalizeOpenApiBaseUrl(value) {
  const base = taskProtocol.normalizeTaskBaseUrl(value);
  if (!base) return "";
  try {
    const url = new URL(base);
    return url.pathname === "/" || url.pathname === "" ? url.origin : "";
  } catch {
    return "";
  }
}

function matchesOpenApiBaseUrl(value) {
  return Boolean(normalizeOpenApiBaseUrl(value));
}

function openApiRequest(baseUrl, pathname, token, options = {}) {
  const base = normalizeOpenApiBaseUrl(baseUrl);
  if (!base || typeof pathname !== "string" || !pathname.startsWith("/")) return null;
  const headers = {};
  const bearer = normalizeBearer(token);
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return {
    url: `${base}${pathname}`,
    init: {
      method: options.method || "GET",
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      redirect: "error"
    }
  };
}

function openApiProbe(baseUrl, token) {
  return openApiRequest(baseUrl, "/openapi.json", token);
}

function ownValue(value, key) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.prototype.hasOwnProperty.call(value, key)
    ? value[key]
    : undefined;
}

function localSchemaRef(document, reference) {
  if (typeof reference !== "string" || !reference.startsWith("#/") || reference.length > 512) return null;
  const parts = reference.slice(2).split("/");
  if (!parts.length || parts.length > 16) return null;
  let current = document;
  for (const rawPart of parts) {
    let part;
    try {
      part = decodeURIComponent(rawPart).replace(/~1/g, "/").replace(/~0/g, "~");
    } catch {
      return null;
    }
    if (!part || part === "__proto__" || part === "constructor" || part === "prototype") return null;
    if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, part)) return null;
    current = current[part];
  }
  return current;
}

function resolveOpenApiSchema(document, schema, depth = 0, seen = new Set()) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > 8) return null;
  if (typeof schema.$ref !== "string") return schema;
  if (seen.has(schema.$ref)) return null;
  const target = localSchemaRef(document, schema.$ref);
  if (!target) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(schema.$ref);
  return resolveOpenApiSchema(document, target, depth + 1, nextSeen);
}

function openApiSchemaAllowsType(document, schema, expected, depth = 0) {
  if (depth > 8) return false;
  const resolved = resolveOpenApiSchema(document, schema);
  if (!resolved) return false;
  if (resolved.type === expected) return true;
  for (const branch of ["anyOf", "oneOf"]) {
    const variants = ownValue(resolved, branch);
    if (Array.isArray(variants) && variants.some((item) => openApiSchemaAllowsType(document, item, expected, depth + 1))) return true;
  }
  return false;
}

function openApiObjectSchema(document, schema) {
  const resolved = resolveOpenApiSchema(document, schema);
  if (!resolved || resolved.type !== "object") return null;
  const properties = ownValue(resolved, "properties");
  return properties && typeof properties === "object" && !Array.isArray(properties) ? { resolved, properties } : null;
}

function openApiJsonSchema(operation) {
  const content = ownValue(ownValue(ownValue(operation, "responses"), "200"), "content");
  return content ? ownValue(content, "application/json") : undefined;
}

function openApiRequestSchema(operation) {
  const json = ownValue(ownValue(ownValue(operation, "requestBody"), "content"), "application/json");
  return ownValue(json, "schema");
}

function openApiResponseSchema(operation) {
  const json = openApiJsonSchema(operation);
  return ownValue(json, "schema");
}

function openApiJobSchemaMatches(document, schema, requireAudio = false) {
  const object = openApiObjectSchema(document, schema);
  if (!object) return false;
  if (!openApiSchemaAllowsType(document, object.properties.id, "string")) return false;
  if (!openApiSchemaAllowsType(document, object.properties.status, "string")) return false;
  if (!requireAudio) return true;
  if (!openApiSchemaAllowsType(document, object.properties.audio_url, "string")) return false;
  if (ownValue(object.properties, "error") !== undefined
    && !openApiSchemaAllowsType(document, object.properties.error, "string")) return false;
  return true;
}

function parseOpenApiProbe(document) {
  if (!document || typeof document !== "object" || Array.isArray(document)) return false;
  if (!/^3\.[01]\.\d+(?:[-+].*)?$/.test(String(document.openapi || ""))) return false;
  const paths = ownValue(document, "paths");
  const jobsPath = ownValue(paths, "/api/jobs");
  const jobPath = ownValue(paths, "/api/jobs/{job_id}");
  const voicesPath = ownValue(paths, "/api/voices");
  const create = ownValue(jobsPath, "post");
  const poll = ownValue(jobPath, "get");
  const voices = ownValue(voicesPath, "get");
  if (!create || !poll || !voices) return false;

  const request = openApiObjectSchema(document, openApiRequestSchema(create));
  if (!request) return false;
  if (!openApiSchemaAllowsType(document, request.properties.text, "string")) return false;
  if (!openApiSchemaAllowsType(document, request.properties.voice, "string")) return false;
  const required = ownValue(request.resolved, "required");
  if (!Array.isArray(required) || !required.includes("voice")) return false;

  const createdSchema = resolveOpenApiSchema(document, openApiResponseSchema(create));
  if (!createdSchema || createdSchema.type !== "array") return false;
  if (!openApiJobSchemaMatches(document, ownValue(createdSchema, "items"))) return false;

  const parameters = ownValue(poll, "parameters");
  const hasJobId = Array.isArray(parameters) && parameters.some((parameter) =>
    ownValue(parameter, "name") === "job_id"
    && ownValue(parameter, "in") === "path"
    && openApiSchemaAllowsType(document, ownValue(parameter, "schema"), "string")
  );
  if (!hasJobId) return false;
  if (!openApiJobSchemaMatches(document, openApiResponseSchema(poll), true)) return false;

  const voicesSchema = resolveOpenApiSchema(document, openApiResponseSchema(voices));
  return Boolean(voicesSchema && voicesSchema.type === "array");
}

function buildOpenApiVoicesRequest(baseUrl, token) {
  return openApiRequest(baseUrl, "/api/voices", token);
}

function normalizeOpenApiVoices(items, limit = MAX_VOICES) {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  const voices = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = safeId(item.name, 200);
    if (!id || seen.has(id)) continue;
    if (voices.length >= limit) break;
    seen.add(id);
    const gender = safeText(item.gender, 24).toLowerCase();
    voices.push({
      id,
      name: safeText(item.friendly_name, 240) || id,
      locale: safeText(item.locale, 32),
      gender: gender === "female" || gender === "male" ? gender : ""
    });
  }
  return voices;
}

function parseOpenApiVoices(voiceType, payload) {
  if (!Array.isArray(payload)) return null;
  return { ok: true, voices: normalizeOpenApiVoices(payload), hasMore: false, nextCursor: "" };
}

function buildOpenApiSubmit(baseUrl, token, config, request) {
  const voice = safeId(config && config.voice, 200);
  const text = request && typeof request.text === "string" ? request.text : "";
  if (!voice || !text) return null;
  return openApiRequest(baseUrl, "/api/jobs", token, {
    method: "POST",
    body: { text, voice, tone: "natural", rate: 0, volume: 0, pitch: 0 }
  });
}

function openApiJobId(value) {
  const id = safeId(value, 200);
  return /^[A-Za-z0-9._~-]+$/.test(id) ? id : "";
}

function parseOpenApiSubmitted(payload) {
  if (!Array.isArray(payload)) return null;
  const first = payload.find((item) => item && typeof item === "object" && !Array.isArray(item));
  const id = openApiJobId(first && first.id);
  return id ? { id } : null;
}

function buildOpenApiPoll(baseUrl, token, taskId) {
  const id = openApiJobId(taskId);
  return id ? openApiRequest(baseUrl, `/api/jobs/${encodeURIComponent(id)}`, token) : null;
}

function parseOpenApiJob(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const status = safeText(payload.status, 40).toLowerCase();
  if (status === "pending") return { state: "pending" };
  if (status === "processing" || status === "running") return { state: "running" };
  if (status === "completed") {
    const audioUrl = typeof payload.audio_url === "string" ? payload.audio_url : "";
    return audioUrl && audioUrl.length <= 4096 ? { state: "completed", fileId: audioUrl } : null;
  }
  if (status === "failed") return { state: "failed", error: safeText(payload.error, 200) || "speech task failed" };
  return null;
}

function buildOpenApiDownload(baseUrl, token, audioUrl) {
  const resolved = taskProtocol.resolveTaskAudioUrl({}, baseUrl, audioUrl);
  if (!resolved) return null;
  const base = normalizeOpenApiBaseUrl(baseUrl);
  if (!base) return null;
  const target = new URL(resolved);
  if (target.origin !== new URL(base).origin) return null;
  return openApiRequest(base, `${target.pathname}${target.search}`, token);
}

function validOpenApiSelection(model, voice) {
  return Boolean(safeId(voice, 200));
}

const MINIMAX_ADAPTER = Object.freeze({
  id: MINIMAX_ID,
  displayName: "MiniMax Speech Async API",
  version: MINIMAX_VERSION,
  capabilityVersion: MINIMAX_VERSION,
  origins: MINIMAX_ORIGINS,
  auth: Object.freeze({ type: "bearer", required: true }),
  limits: Object.freeze({
    maxModels: MAX_MODELS,
    maxVoices: MAX_VOICES,
    maxJsonBytes: MAX_JSON_BYTES,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    discoveryDeadlineMs: DISCOVERY_DEADLINE_MS,
    maxVoicePagesPerType: MAX_VOICE_PAGES_PER_TYPE
  }),
  voiceTypes: MINIMAX_VOICE_TYPES,
  supportsModel: (id) => MINIMAX_MODEL_SET.has(safeId(id, 100)),
  normalizeBaseUrl: normalizeMinimaxBaseUrl,
  matchesBaseUrl: matchesMinimaxBaseUrl,
  validateSelection: validMinimaxSelection,
  buildProbe: buildMinimaxProbe,
  parseProbe: parseMinimaxProbe,
  buildModelsRequest: buildMinimaxModelsRequest,
  parseModels: parseMinimaxModels,
  buildVoicePage: buildMinimaxVoicePage,
  parseVoicePage: parseMinimaxVoicePage,
  buildSubmit: buildMinimaxSubmit,
  parseSubmitted: parseMinimaxSubmitted,
  buildPoll: buildMinimaxPoll,
  parseJob: parseMinimaxJob,
  buildDownload: buildMinimaxDownload
});

const OPENAPI_JOB_ADAPTER = Object.freeze({
  id: OPENAPI_JOB_ID,
  displayName: "OpenAPI Job Queue TTS",
  version: OPENAPI_JOB_VERSION,
  capabilityVersion: OPENAPI_JOB_VERSION,
  fallback: true,
  probeNotFoundIsNoMatch: true,
  auth: Object.freeze({ type: "bearer", required: false }),
  capabilities: Object.freeze({ models: false, voices: true, modelRequired: false }),
  limits: Object.freeze({
    maxModels: 0,
    maxVoices: MAX_VOICES,
    maxJsonBytes: MAX_JSON_BYTES,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    discoveryDeadlineMs: DISCOVERY_DEADLINE_MS,
    maxVoicePagesPerType: 1
  }),
  voiceTypes: Object.freeze(["all"]),
  supportsModel: () => false,
  normalizeBaseUrl: normalizeOpenApiBaseUrl,
  matchesBaseUrl: matchesOpenApiBaseUrl,
  validateSelection: validOpenApiSelection,
  buildProbe: openApiProbe,
  parseProbe: parseOpenApiProbe,
  buildVoicePage: buildOpenApiVoicesRequest,
  parseVoicePage: parseOpenApiVoices,
  buildSubmit: buildOpenApiSubmit,
  parseSubmitted: parseOpenApiSubmitted,
  buildPoll: buildOpenApiPoll,
  parseJob: parseOpenApiJob,
  buildDownload: buildOpenApiDownload
});

const DEFAULT_ADAPTERS = Object.freeze([MINIMAX_ADAPTER, OPENAPI_JOB_ADAPTER]);

function listAdapters() {
  return DEFAULT_ADAPTERS;
}

function getAdapter(id, version, adapters = DEFAULT_ADAPTERS) {
  if (typeof id !== "string" || !id) return null;
  const adapter = adapters.find((item) => item && item.id === id);
  if (!adapter) return null;
  if (version !== undefined && Number(version) !== adapter.version) return null;
  return adapter;
}

module.exports = {
  MAX_MODELS,
  MAX_VOICES,
  MAX_JSON_BYTES,
  REQUEST_TIMEOUT_MS,
  DISCOVERY_DEADLINE_MS,
  MINIMAX_ID,
  MINIMAX_VERSION,
  MINIMAX_MODELS,
  MINIMAX_ORIGINS,
  OPENAPI_JOB_ID,
  OPENAPI_JOB_VERSION,
  listAdapters,
  getAdapter,
  normalizeMinimaxBaseUrl,
  normalizeOpenApiBaseUrl,
  normalizeOpenApiVoices,
  parseOpenApiProbe,
  normalizeBearer,
  normalizeMinimaxVoices,
  positiveId,
  languageBoost
};
