"use strict";
// D404（发音 · 通用 HTTP 异步任务 TTS 纯函数层）：声明式 Profile 的校验、编译与请求/响应映射。
// 不 require electron / fs / net，也不调用 fetch；网络、轮询、期限与密钥都在 ttsService.js。
const core = require("./ttsCore");

const TASK_PROFILE_VERSION = 1;
const TASK_MAX_PROFILE_BYTES = 16384;
const TASK_MAX_DEPTH = 8;
const TASK_MAX_KEYS = 128;
const TASK_MAX_ARRAY_ITEMS = 64;
const TASK_MAX_POINTER_CHARS = 128;
const TASK_MAX_POINTER_SEGMENTS = 32;
const TASK_MAX_VOICES = 2000;
const TASK_MAX_JOB_ID = 256;
const TASK_MAX_VOICE_ID = 160;
const TASK_MAX_VOICE_NAME = 240;
const TASK_MAX_VOICE_LOCALE = 32;
const TASK_MAX_VOICE_GENDER = 24;
const TASK_POLL = Object.freeze({ firstMs: 500, stepMs: 500, maxMs: 1500 });
const TASK_DEADLINE_MS = 120000;

const SUBMIT_METHODS = new Set(["POST", "PUT", "PATCH"]);
const POLL_METHODS = new Set(["GET", "POST", "PUT", "PATCH"]);
const VOICE_METHODS = new Set(["GET", "POST"]);
const STATE_NAMES = Object.freeze(["pending", "running", "completed", "failed"]);
const TEMPLATE_VARS = new Set(["text", "voice", "model", "locale", "language", "gender"]);
const PATH_SEGMENT_RE = /^[A-Za-z0-9._~-]+$/;
const HEADER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const AUTH_SCHEME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const FORBIDDEN_AUTH_HEADERS = new Set([
  "authorization-copy",
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "forwarded",
  "host",
  "origin",
  "proxy-authenticate",
  "proxy-authorization",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "via",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto"
]);
const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/;
const CONTROL_GLOBAL_RE = /[\u0000-\u001F\u007F-\u009F]/g;
const TEXT_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const UNSAFE_URL_CHARS_RE = /[\u0000-\u001F\u007F?#\\]/;
const MISSING = Symbol("missing template value");
const TEMPLATE_VARIABLE = Symbol("task template variable");
const TEMPLATE_PARTS = Symbol("task template parts");
const TEMPLATE_LITERAL_PART = Symbol("task template literal part");
const TEMPLATE_VARIABLE_PART = Symbol("task template variable part");

function fail(message) {
  /** @type {any} */
  const error = new Error(`任务协议配置无效：${message}`);
  error.code = "httptask_config";
  throw error;
}

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function plainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function exactKeys(value, required, optional, where) {
  if (!plainObject(value)) fail(`${where} 必须是 JSON 对象`);
  const allowed = new Set([...required, ...(optional || [])]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${where} 包含未知字段 ${key}`);
  }
  for (const key of required) {
    if (!own(value, key)) fail(`${where} 缺少字段 ${key}`);
  }
}

function jsonShape(value, stats, depth, where) {
  if (depth > TASK_MAX_DEPTH) fail(`${where} 超过最大 JSON 深度`);
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail(`${where} 必须是有限数字`);
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > TASK_MAX_ARRAY_ITEMS) fail(`${where} 数组过长`);
    for (let i = 0; i < value.length; i++) jsonShape(value[i], stats, depth + 1, `${where}[${i}]`);
    return;
  }
  if (!plainObject(value)) fail(`${where} 只允许 JSON 值`);
  for (const key of Object.keys(value)) {
    if (!key || key === "__proto__" || key.length > 80 || CONTROL_RE.test(key)) fail(`${where} 含非法字段名`);
    stats.keys += 1;
    if (stats.keys > TASK_MAX_KEYS) fail("对象键数超过上限");
    jsonShape(value[key], stats, depth + 1, `${where}.${key}`);
  }
}

function cloneJson(value) {
  if (Array.isArray(value)) return value.map(cloneJson);
  if (plainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cloneJson(value[key]);
    return out;
  }
  return value;
}

function text(value, max, where) {
  if (typeof value !== "string") fail(`${where} 必须是字符串`);
  if (CONTROL_RE.test(value)) fail(`${where} 不能包含控制字符`);
  const out = value.trim();
  if (!out || out.length > max) fail(`${where} 长度必须在 1-${max} 之间`);
  return out;
}

function normalizeMethod(value, allowed, where) {
  if (typeof value !== "string") fail(`${where} 必须是字符串`);
  const method = value.trim().toUpperCase();
  if (!allowed.has(method)) fail(`${where} 不受支持`);
  return method;
}

function parsePointer(value, where) {
  if (typeof value !== "string") fail(`${where} 必须是 JSON Pointer 字符串`);
  if (value.length > TASK_MAX_POINTER_CHARS) fail(`${where} 过长`);
  if (!value) return Object.freeze([]);
  if (value[0] !== "/") fail(`${where} 必须为空或从 / 开始`);
  const raw = value.slice(1).split("/");
  if (raw.length > TASK_MAX_POINTER_SEGMENTS) fail(`${where} 路径段过多`);
  const segments = raw.map((part) => {
    let decoded = "";
    for (let i = 0; i < part.length; i++) {
      if (part[i] !== "~") {
        decoded += part[i];
        continue;
      }
      const next = part[i + 1];
      if (next !== "0" && next !== "1") fail(`${where} 含非法 ~ 转义`);
      decoded += next === "0" ? "~" : "/";
      i += 1;
    }
    return decoded;
  });
  return Object.freeze(segments);
}

function parseTemplateString(value, allowJobId, where) {
  const parts = [];
  let cursor = 0;
  const re = /\{\{([^{}]*)\}\}/g;
  for (let match = re.exec(value); match; match = re.exec(value)) {
    if (match.index > cursor) {
      const literal = value.slice(cursor, match.index);
      if (literal.includes("{{") || literal.includes("}}")) fail(`${where} 含未闭合的模板标记`);
      parts.push(Object.freeze({ [TEMPLATE_LITERAL_PART]: literal }));
    }
    const name = match[1];
    if (!/^[a-z][A-Za-z0-9]*$/.test(name) || (!TEMPLATE_VARS.has(name) && !(allowJobId && name === "jobId"))) {
      fail(`${where} 使用了不支持的模板变量 ${name || "（空）"}`);
    }
    parts.push(Object.freeze({ [TEMPLATE_VARIABLE_PART]: name }));
    cursor = match.index + match[0].length;
  }
  if (cursor < value.length) {
    const literal = value.slice(cursor);
    if (literal.includes("{{") || literal.includes("}}")) fail(`${where} 含未闭合的模板标记`);
    parts.push(Object.freeze({ [TEMPLATE_LITERAL_PART]: literal }));
  }
  return Object.freeze(parts);
}

function compileTemplate(value, allowJobId, depth, where) {
  if (depth > TASK_MAX_DEPTH) fail(`${where} 超过最大模板深度`);
  if (typeof value === "string") {
    const parts = parseTemplateString(value, allowJobId, where);
    if (parts.length === 1 && parts[0][TEMPLATE_VARIABLE_PART]) {
      return Object.freeze({ [TEMPLATE_VARIABLE]: parts[0][TEMPLATE_VARIABLE_PART] });
    }
    return Object.freeze({ [TEMPLATE_PARTS]: parts });
  }
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (Array.isArray(value)) return Object.freeze(value.map((item, i) => compileTemplate(item, allowJobId, depth + 1, `${where}[${i}]`)));
  if (!plainObject(value)) fail(`${where} 不是合法 JSON 模板`);
  const out = {};
  for (const key of Object.keys(value)) out[key] = compileTemplate(value[key], allowJobId, depth + 1, `${where}.${key}`);
  return Object.freeze(out);
}

function compilePath(value, allowJobId, where) {
  if (typeof value !== "string" || !value || value.length > 512) fail(`${where} 必须是非空路径`);
  if (CONTROL_RE.test(value) || /[\u0000-\u0020?#%\\]/.test(value) || value[0] !== "/") fail(`${where} 不是安全的根相对路径`);
  if (value === "/") return Object.freeze([]);
  const pieces = value.slice(1).split("/");
  const out = [];
  for (const piece of pieces) {
    if (allowJobId && piece === "{{jobId}}") {
      out.push(Object.freeze({ jobId: true }));
      continue;
    }
    if (!piece || !PATH_SEGMENT_RE.test(piece) || piece === "." || piece === "..") fail(`${where} 含不安全路径段`);
    out.push(Object.freeze({ value: piece }));
  }
  return Object.freeze(out);
}

function normalizeAuth(value) {
  exactKeys(value, ["scheme"], ["header"], "auth");
  const header = text(own(value, "header") ? value.header : "Authorization", 64, "auth.header");
  if (!HEADER_NAME_RE.test(header)) fail("auth.header 不是合法请求头名");
  const lower = header.toLowerCase();
  if (FORBIDDEN_AUTH_HEADERS.has(lower) || lower.startsWith("proxy-") || lower.startsWith("sec-")) {
    fail("auth.header 使用了不允许由 Profile 控制的请求头");
  }
  if (typeof value.scheme !== "string") fail("auth.scheme 必须是字符串");
  const scheme = value.scheme.trim();
  if (scheme && !AUTH_SCHEME_RE.test(scheme)) fail("auth.scheme 不是合法的固定前缀");
  return Object.freeze({ header, scheme });
}

function normalizeRequest(value, kind) {
  const where = kind;
  const list = kind === "voices";
  const methods = list ? VOICE_METHODS : kind === "submit" ? SUBMIT_METHODS : POLL_METHODS;
  const required = list ? ["method", "path", "idPointer"] : ["method", "path"];
  const optional = list ? ["body", "listPointer", "namePointer", "localePointer", "genderPointer"] : ["body"];
  if (!list && kind === "poll") required.push("statusPointer", "audioUrlPointer");
  if (!list && kind === "poll") optional.push("errorPointer");
  if (!list && kind === "submit") required.push("body", "idPointer");
  exactKeys(value, required, optional, where);
  const method = normalizeMethod(value.method, methods, `${where}.method`);
  if (method === "GET" && own(value, "body")) fail(`${where}.body 不能与 GET 一起使用`);
  if (!list && kind === "submit" && method === "GET") fail("submit.method 不允许 GET");
  /** @type {any} */
  const out = { method, path: value.path };
  if (own(value, "body")) out.body = value.body;
  if (!list && kind === "submit") out.idPointer = parsePointer(value.idPointer, `${where}.idPointer`);
  if (!list && kind === "poll") {
    out.statusPointer = parsePointer(value.statusPointer, `${where}.statusPointer`);
    out.audioUrlPointer = parsePointer(value.audioUrlPointer, `${where}.audioUrlPointer`);
    if (own(value, "errorPointer")) out.errorPointer = parsePointer(value.errorPointer, `${where}.errorPointer`);
  }
  if (list) {
    out.idPointer = parsePointer(value.idPointer, `${where}.idPointer`);
    out.listPointer = own(value, "listPointer") ? parsePointer(value.listPointer, `${where}.listPointer`) : Object.freeze([]);
    for (const key of ["namePointer", "localePointer", "genderPointer"]) {
      out[key] = own(value, key) ? parsePointer(value[key], `${where}.${key}`) : Object.freeze([]);
    }
  }
  return Object.freeze(out);
}

function normalizeStates(value) {
  exactKeys(value, STATE_NAMES, [], "states");
  const seen = new Set();
  /** @type {Record<string, readonly any[]>} */
  const states = {};
  for (const name of STATE_NAMES) {
    const list = value[name];
    if (!Array.isArray(list) || list.length > TASK_MAX_ARRAY_ITEMS) fail(`states.${name} 必须是有限数组`);
    if ((name === "completed" || name === "failed") && !list.length) fail(`states.${name} 不能为空`);
    const out = [];
    for (const item of list) {
      if (!["string", "number", "boolean"].includes(typeof item) || (typeof item === "number" && !Number.isFinite(item))) {
        fail(`states.${name} 只允许字符串、数字或布尔值`);
      }
      const key = `${typeof item}:${String(item)}`;
      if (seen.has(key)) fail("同一状态值不能映射到多个任务状态");
      seen.add(key);
      out.push(item);
    }
    states[name] = Object.freeze(out);
  }
  return Object.freeze(states);
}

function normalizeTaskProfile(input) {
  let source = input;
  if (typeof source === "string") {
    if (Buffer.byteLength(source, "utf8") > TASK_MAX_PROFILE_BYTES) fail("Profile 超过 16 KB");
    try {
      source = JSON.parse(source);
    } catch {
      fail("Profile 不是合法 JSON");
    }
  }
  const stats = { keys: 0 };
  jsonShape(source, stats, 0, "profile");
  let serialized;
  try {
    serialized = JSON.stringify(source);
  } catch {
    fail("Profile 不能序列化");
  }
  if (!serialized || Buffer.byteLength(serialized, "utf8") > TASK_MAX_PROFILE_BYTES) fail("Profile 超过 16 KB");
  exactKeys(source, ["version", "name", "submit", "poll", "states"], ["auth", "voices"], "profile");
  if (source.version !== TASK_PROFILE_VERSION) fail(`不支持的 Profile 版本 ${String(source.version)}`);
  const name = text(source.name, 80, "name");
  const auth = own(source, "auth") ? normalizeAuth(source.auth) : null;
  const submit = normalizeRequest(source.submit, "submit");
  const poll = normalizeRequest(source.poll, "poll");
  const voices = own(source, "voices") ? normalizeRequest(source.voices, "voices") : null;
  const states = normalizeStates(source.states);
  /** @type {any} */
  const normalized = {
    version: TASK_PROFILE_VERSION,
    name,
    ...(auth ? { auth } : {}),
    submit: {
      method: submit.method,
      path: submit.path,
      body: cloneJson(submit.body),
      idPointer: pointerText(submit.idPointer)
    },
    poll: {
      method: poll.method,
      path: poll.path,
      ...(own(poll, "body") ? { body: cloneJson(poll.body) } : {}),
      statusPointer: pointerText(poll.statusPointer),
      audioUrlPointer: pointerText(poll.audioUrlPointer),
      ...(own(poll, "errorPointer") ? { errorPointer: pointerText(poll.errorPointer) } : {})
    },
    states: {
      pending: [...states.pending],
      running: [...states.running],
      completed: [...states.completed],
      failed: [...states.failed]
    },
    ...(voices ? {
      voices: {
        method: voices.method,
        path: voices.path,
        ...(own(voices, "body") ? { body: cloneJson(voices.body) } : {}),
        listPointer: pointerText(voices.listPointer),
        idPointer: pointerText(voices.idPointer),
        ...(own(voices, "namePointer") ? { namePointer: pointerText(voices.namePointer) } : {}),
        ...(own(voices, "localePointer") ? { localePointer: pointerText(voices.localePointer) } : {}),
        ...(own(voices, "genderPointer") ? { genderPointer: pointerText(voices.genderPointer) } : {})
      }
    } : {})
  };
  compilePath(normalized.submit.path, false, "submit.path");
  compileTemplate(normalized.submit.body, false, 0, "submit.body");
  compilePath(normalized.poll.path, true, "poll.path");
  if (own(normalized.poll, "body")) compileTemplate(normalized.poll.body, true, 0, "poll.body");
  if (normalized.voices) {
    compilePath(normalized.voices.path, false, "voices.path");
    if (own(normalized.voices, "body")) compileTemplate(normalized.voices.body, false, 0, "voices.body");
  }
  return normalized;
}

function pointerText(segments) {
  return segments.map((part) => `/${String(part).replace(/~/g, "~0").replace(/\//g, "~1")}`).join("");
}

function compileTaskProfile(input) {
  const normalized = normalizeTaskProfile(input);
  const auth = normalized.auth ? Object.freeze({ ...normalized.auth }) : null;
  const request = (value, kind, where) => {
    const allowJobId = kind === "poll";
    const out = {
      method: value.method,
      path: value.path,
      pathSegments: compilePath(value.path, kind === "poll", `${kind}.path`)
    };
    if (own(value, "body")) out.body = compileTemplate(value.body, allowJobId, 0, `${kind}.body`);
    if (kind === "submit") out.idPointer = parsePointer(value.idPointer, "submit.idPointer");
    if (kind === "poll") {
      out.statusPointer = parsePointer(value.statusPointer, "poll.statusPointer");
      out.audioUrlPointer = parsePointer(value.audioUrlPointer, "poll.audioUrlPointer");
      if (own(value, "errorPointer")) out.errorPointer = parsePointer(value.errorPointer, "poll.errorPointer");
    }
    if (kind === "voices") {
      out.listPointer = parsePointer(value.listPointer || "", "voices.listPointer");
      out.idPointer = parsePointer(value.idPointer, "voices.idPointer");
      for (const key of ["namePointer", "localePointer", "genderPointer"]) {
        if (own(value, key)) out[key] = parsePointer(value[key], `voices.${key}`);
      }
    }
    return Object.freeze(out);
  };
  const states = {};
  for (const name of STATE_NAMES) states[name] = Object.freeze([...normalized.states[name]]);
  return Object.freeze({
    __taskProfile: true,
    value: Object.freeze(cloneJson(normalized)),
    auth,
    submit: request(normalized.submit, "submit", "submit"),
    poll: request(normalized.poll, "poll", "poll"),
    states: Object.freeze(states),
    voices: normalized.voices ? request(normalized.voices, "voices", "voices") : null
  });
}

function validateTaskProfile(input) {
  try {
    return { ok: true, value: normalizeTaskProfile(input) };
  } catch (error) {
    return { ok: false, code: "httptask_config", message: String(error && error.message ? error.message : error) };
  }
}

function compiled(value) {
  return value && value.__taskProfile === true ? value : compileTaskProfile(value);
}

function loopbackHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return host === "localhost" || host === "[::1]" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
}

function normalizeTaskBaseUrl(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!raw || raw.length > 512 || UNSAFE_URL_CHARS_RE.test(raw) || raw.includes("%")) return "";
  const pathStart = raw.indexOf("/", raw.indexOf("://") + 3);
  const rawPath = pathStart >= 0 ? raw.slice(pathStart) : "/";
  if (rawPath !== "/") {
    const trimmedPath = rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
    const pieces = trimmedPath.startsWith("/") ? trimmedPath.slice(1).split("/") : [];
    if (!pieces.length || pieces.some((piece) => !PATH_SEGMENT_RE.test(piece) || piece === "." || piece === "..")) return "";
  }
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return "";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopbackHost(parsed.hostname))) return "";
    const path = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin}${path}`;
  } catch {
    return "";
  }
}

function cleanSetting(value) {
  if (value == null) return "";
  if (typeof value !== "string" || CONTROL_RE.test(value)) return null;
  const out = value.trim();
  return out.length <= 300 ? out : null;
}

function taskVariables(compiledProfile, settings, request, jobId, requireText) {
  const textValue = request && typeof request.text === "string" ? request.text : "";
  const localeValue = request && typeof request.locale === "string" ? cleanSetting(request.locale) : "";
  const genderValue = request && typeof request.gender === "string" ? cleanSetting(request.gender) : "";
  const voiceValue = cleanSetting(settings && settings.voice);
  const modelValue = cleanSetting(settings && settings.model);
  if ([localeValue, genderValue, voiceValue, modelValue].includes(null)) return null;
  if (requireText !== false && (!textValue || textValue.length > core.MAX_TEXT || TEXT_CONTROL_RE.test(textValue))) return null;
  if (textValue.length > core.MAX_TEXT || TEXT_CONTROL_RE.test(textValue)) return null;
  return {
    text: textValue,
    voice: voiceValue,
    model: modelValue,
    locale: localeValue || "",
    language: (localeValue || "").split(/[-_]/)[0].toLowerCase(),
    gender: genderValue || "",
    ...(jobId !== undefined ? { jobId: String(jobId) } : {})
  };
}

function renderTemplate(node, variables) {
  if (node && typeof node === "object" && own(node, TEMPLATE_VARIABLE)) {
    const value = variables[node[TEMPLATE_VARIABLE]];
    return typeof value === "string" && value ? value : MISSING;
  }
  if (node && typeof node === "object" && Array.isArray(node[TEMPLATE_PARTS])) {
    let out = "";
    for (const part of node[TEMPLATE_PARTS]) {
      if (own(part, TEMPLATE_LITERAL_PART)) {
        out += part[TEMPLATE_LITERAL_PART];
        continue;
      }
      const value = variables[part[TEMPLATE_VARIABLE_PART]];
      if (typeof value !== "string" || !value) return MISSING;
      out += value;
    }
    return out;
  }
  if (Array.isArray(node)) {
    const out = [];
    for (const item of node) {
      const value = renderTemplate(item, variables);
      if (value === MISSING) return MISSING;
      out.push(value);
    }
    return out;
  }
  if (node && typeof node === "object") {
    const out = {};
    for (const key of Object.keys(node)) {
      const value = renderTemplate(node[key], variables);
      if (value === MISSING) return MISSING;
      out[key] = value;
    }
    return out;
  }
  return node;
}

function pathText(pathSegments, jobId) {
  const pieces = [];
  for (const part of pathSegments) {
    if (part.jobId) {
      if (typeof jobId !== "string" || !jobId || jobId.length > TASK_MAX_JOB_ID || CONTROL_RE.test(jobId)) return "";
      let encoded = "";
      try {
        encoded = encodeURIComponent(jobId);
      } catch {
        return "";
      }
      if (!encoded || encoded === "." || encoded === "..") return "";
      pieces.push(encoded);
    } else {
      pieces.push(part.value);
    }
  }
  return `/${pieces.join("/")}`;
}

function headersFor(compiledProfile, token, hasBody) {
  const headers = {};
  if (hasBody) headers["content-type"] = "application/json";
  if (!token) return headers;
  if (typeof token !== "string" || CONTROL_RE.test(token)) return null;
  if (!compiledProfile.auth) return headers;
  const value = token.trim();
  if (!value) return headers;
  headers[compiledProfile.auth.header] = compiledProfile.auth.scheme ? `${compiledProfile.auth.scheme} ${value}` : value;
  return headers;
}

function requestFor(compiledProfile, section, baseValue, token, variables, jobId) {
  const base = normalizeTaskBaseUrl(baseValue);
  if (!base) return null;
  const path = pathText(section.pathSegments, jobId);
  if (!path) return null;
  const body = own(section, "body") ? renderTemplate(section.body, variables) : undefined;
  if (own(section, "body") && body === MISSING) return null;
  const headers = headersFor(compiledProfile, token, body !== undefined);
  if (!headers) return null;
  const init = { method: section.method, headers, redirect: "error" };
  if (body !== undefined) init.body = JSON.stringify(body);
  return { url: `${base}${path}`, init };
}

function buildTaskSubmit(profile, settings, token, request) {
  const compiledProfile = compiled(profile);
  const variables = taskVariables(compiledProfile, settings, request, undefined, true);
  return variables && requestFor(compiledProfile, compiledProfile.submit, settings && settings.baseUrl, token, variables);
}

function pointerValue(payload, segments) {
  let current = payload;
  for (const segment of segments) {
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/.test(segment)) return { found: false };
      const index = Number(segment);
      if (!Number.isSafeInteger(index) || index >= current.length) return { found: false };
      current = current[index];
      continue;
    }
    if (!current || typeof current !== "object" || !own(current, segment)) return { found: false };
    current = current[segment];
  }
  return { found: true, value: current };
}

function parseTaskId(value) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const out = String(value).trim();
  if (!out || out.length > TASK_MAX_JOB_ID || CONTROL_RE.test(out)) return "";
  return out;
}

function parseTaskSubmitted(profile, payload) {
  const compiledProfile = compiled(profile);
  const resolved = pointerValue(payload, compiledProfile.submit.idPointer);
  if (!resolved.found) return null;
  const id = parseTaskId(resolved.value);
  return id ? { id } : null;
}

function stateKey(value) {
  if (value === null || !["string", "number", "boolean"].includes(typeof value)) return "";
  return `${typeof value}:${String(value)}`;
}

function taskState(profile, value) {
  const compiledProfile = compiled(profile);
  const key = stateKey(value);
  if (!key) return "";
  for (const name of ["pending", "running", "completed", "failed"]) {
    if (compiledProfile.states[name].some((item) => stateKey(item) === key)) return name;
  }
  return "";
}

function clippedText(value, max) {
  return typeof value === "string" ? value.replace(CONTROL_GLOBAL_RE, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function parseTaskJob(profile, payload, sanitizeError) {
  const compiledProfile = compiled(profile);
  const status = pointerValue(payload, compiledProfile.poll.statusPointer);
  if (!status.found) return null;
  const state = taskState(compiledProfile, status.value);
  if (!state) return null;
  const out = { state };
  if (state === "completed") {
    const audio = pointerValue(payload, compiledProfile.poll.audioUrlPointer);
    if (!audio.found || typeof audio.value !== "string" || !audio.value.trim()) return null;
    out.audioUrl = audio.value;
  }
  if (state === "failed" && compiledProfile.poll.errorPointer) {
    const error = pointerValue(payload, compiledProfile.poll.errorPointer);
    if (error.found) {
      const prepared = typeof sanitizeError === "function" ? sanitizeError(error.value) : error.value;
      out.error = clippedText(prepared, 200);
    }
  }
  return out;
}

function buildTaskPoll(profile, settings, token, jobId, request) {
  const compiledProfile = compiled(profile);
  if (typeof jobId !== "string" || !jobId || jobId.length > TASK_MAX_JOB_ID || CONTROL_RE.test(jobId)) return null;
  const variables = taskVariables(compiledProfile, settings, request, jobId, true);
  return variables && requestFor(compiledProfile, compiledProfile.poll, settings && settings.baseUrl, token, variables, jobId);
}

function rawSegments(pathname) {
  if (pathname === "/") return [];
  return pathname.slice(1).split("/");
}

function resolveTaskAudioUrl(profile, baseValue, audioUrl) {
  const base = normalizeTaskBaseUrl(baseValue);
  if (!base || typeof audioUrl !== "string" || !audioUrl || audioUrl.length > 4096 || audioUrl !== audioUrl.trim()) return "";
  if (UNSAFE_URL_CHARS_RE.test(audioUrl) || audioUrl.includes("%")) return "";
  if (!audioUrl.startsWith("/") && !/^https?:\/\//i.test(audioUrl)) return "";
  let rawPath = audioUrl;
  if (!audioUrl.startsWith("/")) {
    const schemeEnd = audioUrl.indexOf("://");
    const pathStart = audioUrl.indexOf("/", schemeEnd + 3);
    rawPath = pathStart >= 0 ? audioUrl.slice(pathStart) : "/";
  }
  if (!rawPath || rawSegments(rawPath).some((piece) => !piece || piece === "." || piece === "..")) return "";
  try {
    const baseUrl = new URL(base);
    const parsed = new URL(audioUrl, `${baseUrl.origin}/`);
    if (parsed.protocol !== baseUrl.protocol || parsed.origin !== baseUrl.origin) return "";
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return "";
    if (!parsed.pathname || parsed.pathname === "/") return "";
    if (rawSegments(parsed.pathname).some((piece) => !piece || piece === "." || piece === "..")) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function buildTaskDownload(profile, settings, token, audioUrl) {
  const compiledProfile = compiled(profile);
  const url = resolveTaskAudioUrl(compiledProfile, settings && settings.baseUrl, audioUrl);
  if (!url) return null;
  const headers = headersFor(compiledProfile, token, false);
  if (!headers) return null;
  return { url, init: { method: "GET", headers, redirect: "error" } };
}

function buildTaskVoicesRequest(profile, settings, token, request) {
  const compiledProfile = compiled(profile);
  if (!compiledProfile.voices) return null;
  const variables = taskVariables(compiledProfile, settings, request || {}, undefined, false);
  return variables && requestFor(compiledProfile, compiledProfile.voices, settings && settings.baseUrl, token, variables);
}

function itemText(item, pointer) {
  if (!pointer) return "";
  const resolved = pointerValue(item, pointer);
  return resolved.found ? resolved.value : undefined;
}

function parseTaskVoices(profile, payload) {
  const compiledProfile = compiled(profile);
  const spec = compiledProfile.voices;
  if (!spec) return null;
  const list = pointerValue(payload, spec.listPointer);
  if (!list.found || !Array.isArray(list.value)) return null;
  const voices = [];
  for (let index = 0; index < list.value.length && index < TASK_MAX_VOICES; index++) {
    const item = list.value[index];
    const rawId = itemText(item, spec.idPointer);
    if (typeof rawId !== "string" && typeof rawId !== "number") continue;
    const id = clippedText(String(rawId), TASK_MAX_VOICE_ID);
    if (!id) continue;
    const rawName = itemText(item, spec.namePointer);
    const rawLocale = itemText(item, spec.localePointer);
    const rawGender = itemText(item, spec.genderPointer);
    voices.push({
      id,
      name: clippedText(typeof rawName === "string" ? rawName : "", TASK_MAX_VOICE_NAME) || id,
      locale: clippedText(typeof rawLocale === "string" ? rawLocale : "", TASK_MAX_VOICE_LOCALE),
      gender: clippedText(typeof rawGender === "string" ? rawGender : "", TASK_MAX_VOICE_GENDER).toLowerCase()
    });
  }
  return voices.length ? voices : null;
}

module.exports = {
  TASK_PROFILE_VERSION,
  TASK_MAX_PROFILE_BYTES,
  TASK_MAX_DEPTH,
  TASK_MAX_KEYS,
  TASK_MAX_POINTER_CHARS,
  TASK_MAX_POINTER_SEGMENTS,
  TASK_MAX_VOICES,
  TASK_MAX_JOB_ID,
  TASK_POLL,
  TASK_DEADLINE_MS,
  normalizeTaskProfile,
  compileTaskProfile,
  validateTaskProfile,
  normalizeTaskBaseUrl,
  buildTaskSubmit,
  parseTaskSubmitted,
  parseTaskJob,
  buildTaskPoll,
  resolveTaskAudioUrl,
  buildTaskDownload,
  buildTaskVoicesRequest,
  parseTaskVoices,
  resolveTaskPointer: (payload, pointer) => {
    const segments = typeof pointer === "string" ? parsePointer(pointer, "JSON Pointer") : pointer;
    return pointerValue(payload, segments);
  }
};
