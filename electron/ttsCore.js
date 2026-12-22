"use strict";
// D392（发音 · 云端 TTS 纯函数层）：请求归一、缓存键、各家 TTS 的请求装配与响应解析、音频格式识别。
// 不 require electron / fs（node 单测直跑）；网络、磁盘与密钥都在 ttsService.js。
// 设计取舍：
//   - 口音是「语言变体」（accents.ts 的 variant），不是音色：渲染层把 variant 的 locale / 英文描述（hint）/
//     能否靠 locale 表达（steer）一并传来，主进程不维护语言表，避免两处漂移。
//   - 能用「地区原生音色」表达的口音（en-GB、pt-PT…）优先选该 locale 的音色；只能靠描述表达的
//     （越南南音、阿富汗达利语…）只在可被自然语言驾驭的模型（Gemini / OpenAI 指令）上算「准确」，
//     其余服务如实回报 accentMode="none"，界面据此提示，不假装做到了。
const crypto = require("crypto");

const PROVIDERS = Object.freeze(["system", "local", "httptask", "gemini", "azure", "openai", "google", "elevenlabs", "volc", "qwen", "stepfun"]);
const CLOUD_PROVIDERS = Object.freeze(["gemini", "azure", "openai", "google", "elevenlabs", "volc", "qwen", "stepfun"]);
const ASYNC_PROVIDERS = Object.freeze(["httptask"]);
const CACHE_VERSION = 1;
const MAX_TEXT = 1200;
const MAX_CLIP_BYTES = 8 * 1024 * 1024;
const CLIP_FILE = /^[a-f0-9]{64}\.(mp3|wav|ogg)$/;
const MIME = Object.freeze({ mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg" });

const DEFAULTS = Object.freeze({
  local: { baseUrl: "", model: "", voice: "" },
  httptask: { baseUrl: "", model: "", voice: "", profile: null },
  gemini: { model: "gemini-2.5-flash-preview-tts", voice: "" },
  azure: { region: "eastus", voice: "" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini-tts", voice: "coral" },
  google: { voice: "" },
  elevenlabs: { model: "eleven_v4", voice: "" },
  volc: { model: "doubao-seed-tts-3.0", voice: "" },
  qwen: { model: "qwen-audio-3.1-tts-plus", region: "cn-beijing", workspaceId: "", voice: "" },
  stepfun: { baseUrl: "https://api.stepfun.com/v1", model: "stepaudio-3-tts", voice: "" }
});

const GEMINI_MODELS = Object.freeze(["gemini-2.5-flash-preview-tts", "gemini-2.5-pro-preview-tts"]);
const ELEVENLABS_MODELS = Object.freeze(["eleven_v4", "eleven_v3", "eleven_multilingual_v2", "eleven_flash_v2_5"]);
const VOLC_MODELS = Object.freeze(["doubao-seed-tts-3.0"]);
const QWEN_MODELS = Object.freeze(["qwen-audio-3.1-tts-plus", "qwen-audio-3.1-tts-flash"]);
const STEPFUN_MODELS = Object.freeze(["stepaudio-3-tts", "stepaudio-2.5-tts", "step-tts-mini"]);
const GEMINI_FALLBACK_VOICE = Object.freeze({ female: "Kore", male: "Charon" });
const ELEVENLABS_FALLBACK_VOICE = "21m00Tcm4TlvDq8ikWAM";

/** 服务商单次文本上限（未列出的服务沿用 MAX_TEXT） */
const TEXT_LIMIT = Object.freeze({ stepfun: 1000 });

/** 预置音色：只用于「音色留空」时的默认值；用户填写的音色永远优先。 */
const VOLC_DEFAULT_VOICE = Object.freeze({
  "en-US": { female: "multi_female_sarah_v3_uranus_bigtts", male: "multi_male_jamie_v3_uranus_bigtts" },
  "en-AU": { female: "multi_female_sarah_v3_uranus_bigtts", male: "multi_male_jamie_v3_uranus_bigtts" },
  "en-GB": { female: "multi_female_stokie_v3_uranus_bigtts", male: "multi_male_benukaudiobook_v3_uranus_bigtts" },
  default: { female: "multi_female_tuanzi_v3_uranus_bigtts", male: "multi_male_taocheng_v3_uranus_bigtts" }
});
const QWEN_DEFAULT_VOICE = Object.freeze({ female: "longanlingxin_v3.1", male: "xunanchuan_v3.1" });
const STEPFUN_DEFAULT_VOICE = Object.freeze({
  en: { female: "Lisa", male: "Nick" },
  default: { female: "qingjuannvsheng", male: "cixingnansheng" }
});

const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
const ACCENT_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/i;

const sha256 = (v) => crypto.createHash("sha256").update(v).digest("hex");

function cleanText(v, max) {
  if (typeof v !== "string") return "";
  return v.normalize("NFC").replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * 渲染层请求 → 归一后的合成请求；非法返回 null。
 * input: { text, locale, accent?, hint?, steer?, voiceSearch?, providerLocale?: {google?, azure?}, kind?, gender? }
 */
function normalizeRequest(input) {
  if (!input || typeof input !== "object") return null;
  if (typeof input.text !== "string" || input.text.trim().length > MAX_TEXT) return null;
  const text = cleanText(input.text, MAX_TEXT);
  if (!text) return null;
  const locale = typeof input.locale === "string" && LOCALE_RE.test(input.locale) ? input.locale : "";
  if (!locale) return null;
  const accent = typeof input.accent === "string" && ACCENT_RE.test(input.accent) ? input.accent.toLowerCase() : locale.toLowerCase();
  const pl = input.providerLocale && typeof input.providerLocale === "object" ? input.providerLocale : {};
  const plOf = (k) => (typeof pl[k] === "string" && LOCALE_RE.test(pl[k]) ? pl[k] : "");
  return {
    text,
    locale,
    accent,
    hint: cleanText(input.hint, 160),
    steer: input.steer === true,
    voiceSearch: cleanText(input.voiceSearch, 40),
    providerLocale: { google: plOf("google"), azure: plOf("azure") },
    kind: input.kind === "word" || input.kind === "passage" ? input.kind : "sentence",
    gender: input.gender === "male" ? "male" : "female"
  };
}

/** 缓存键：同一服务 + 同一模型 / 音色偏好 + 同一口音 + 同一文本 → 同一段音频 */
function cacheKey(provider, profile, req) {
  const task = profile.protocol ? [profile.protocol, profile.tokenDigest || ""] : [];
  return sha256(JSON.stringify([CACHE_VERSION, provider, profile.model || "", profile.voice || "", profile.baseUrl || "", req.gender, req.accent, req.locale, req.kind, req.text, ...task]));
}

/** 音频魔数识别（只认我们会存的三种） */
function detectAudio(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE") return "wav";
  if (bytes.toString("ascii", 0, 4) === "OggS") return "ogg";
  if (bytes.toString("ascii", 0, 3) === "ID3") return "mp3";
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "mp3";
  return null;
}

/** 16-bit 小端单声道 PCM → WAV（Gemini 旧模型 / 指定 l16 时返回无头 PCM） */
function pcmToWav(pcm, rate = 24000, channels = 1) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** base64 音频 + mime → 可存的音频字节（无头 PCM 自动包 WAV）；无法识别返回 null */
function audioFromBase64(b64, mime) {
  if (typeof b64 !== "string" || !b64) return null;
  const bytes = Buffer.from(b64, "base64");
  if (!bytes.length || bytes.length > MAX_CLIP_BYTES) return null;
  if (detectAudio(bytes)) return bytes;
  const m = String(mime || "").toLowerCase();
  if (!m || /l16|pcm/.test(m)) {
    const rate = Number((m.match(/rate=(\d{4,6})/) || [])[1]) || 24000;
    return pcmToWav(bytes, rate);
  }
  return null;
}

function xmlEscape(s) {
  return String(s).replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}

const trimSlash = (u) => String(u || "").replace(/\/+$/, "");

/** OpenAI 兼容服务地址：只接受 HTTPS；本机回环地址允许 HTTP（本地 TTS 服务）。 */
const LOCAL_HTTP_RE = /^http:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?(?:\/|$)/i;
function normalizeBaseUrl(u) {
  const s = String(u || "").trim();
  if (!s || /[?#]/.test(s) || (!/^https:\/\/[^\s]+$/i.test(s) && !LOCAL_HTTP_RE.test(s))) return "";
  try {
    return new URL(s).toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

/** 外部本机 TTS：只接受无凭据、无查询/片段的回环 HTTP 根地址。 */
function normalizeLocalBaseUrl(u) {
  const s = String(u || "").trim();
  if (!s || /[?#]/.test(s)) return "";
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== "http:" || parsed.username || parsed.password) return "";
    const host = parsed.hostname.toLowerCase();
    const loopback = host === "localhost" || host === "[::1]" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
    if (!loopback) return "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

// ---------------- Gemini ----------------

/** 旧预览模型（2.5 / 3.1 preview）走 generateContent，导演说明写在正文里；3.8 起走 Interactions API */
function geminiIsLegacy(model) {
  return /^gemini-(?:2\.|3\.[0-7])/.test(String(model || ""));
}

function geminiStyle(req, voiceMatched) {
  // 3.8 文档：text 严格逐字朗读；口音优先靠地区音色，只有找不到地区音色时才在 style 里描述（兜底）
  return voiceMatched || !req.hint ? "" : `${req.hint} accent`;
}

function buildGeminiRequest({ key, model, voice, req, voiceMatched }) {
  const m = model || DEFAULTS.gemini.model;
  const headers = { "x-goog-api-key": key, "content-type": "application/json" };
  if (geminiIsLegacy(m)) {
    const note = req.hint ? `Read the following text aloud exactly as written, with a natural ${req.hint} accent:\n` : "";
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({
          contents: [{ parts: [{ text: note + req.text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
        })
      }
    };
  }
  const style = geminiStyle(req, voiceMatched);
  const item = { type: "text", text: req.text };
  if (style) item.annotations = [{ type: "speech_metadata", style }];
  return {
    url: "https://generativelanguage.googleapis.com/v1beta/interactions",
    init: {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: m,
        input: [{ type: "user_input", content: [item] }],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice }] }
      })
    }
  };
}

/** 两种响应形状都认：Interactions（steps[].content[] type=audio）与 generateContent（inlineData） */
function parseGeminiAudio(json) {
  if (!json || typeof json !== "object") return null;
  let last = null;
  const visit = (c) => {
    if (c && typeof c === "object" && c.type === "audio" && typeof c.data === "string") last = { data: c.data, mime: c.mime_type || c.mimeType };
  };
  if (Array.isArray(json.steps)) for (const s of json.steps) if (s && Array.isArray(s.content)) s.content.forEach(visit);
  if (Array.isArray(json.outputs)) json.outputs.forEach(visit);
  if (!last && json.output_audio && typeof json.output_audio.data === "string") last = { data: json.output_audio.data, mime: json.output_audio.mime_type };
  if (!last && Array.isArray(json.candidates)) {
    for (const p of json.candidates[0]?.content?.parts ?? []) {
      const d = p && (p.inlineData || p.inline_data);
      if (d && typeof d.data === "string") last = { data: d.data, mime: d.mimeType || d.mime_type };
    }
  }
  return last ? audioFromBase64(last.data, last.mime) : null;
}

function geminiVoicesUrl(req) {
  const q = new URLSearchParams();
  q.append("language_code", req.locale);
  q.append("type", "prebuilt");
  q.append("page_size", "200");
  return `https://generativelanguage.googleapis.com/v1beta/voices?${q.toString()}`;
}

/** 从声音库里挑地区音色：locale 精确 → 口音描述命中（南音等）→ 性别 → 适合教学朗读的描述 */
function pickGeminiVoice(json, req) {
  const list = Array.isArray(json?.voices) ? json.voices : Array.isArray(json?.items) ? json.items : [];
  const want = req.locale.toLowerCase();
  const search = req.voiceSearch.toLowerCase();
  let best = null;
  let bestScore = -1;
  for (const v of list) {
    if (!v || typeof v !== "object") continue;
    const id = String(v.voice_id || v.id || v.name || "").replace(/^voices\//, "");
    if (!id) continue;
    const langs = (Array.isArray(v.language_code) ? v.language_code : Array.isArray(v.language_codes) ? v.language_codes : [v.language_code]).map((x) => String(x || "").toLowerCase());
    if (!langs.includes(want)) continue;
    const text = [v.accent, v.display_name, v.description, v.persona].flat().filter(Boolean).join(" ").toLowerCase();
    if (search && !text.includes(search)) continue;
    let score = 1;
    if (String(v.gender || "").toLowerCase() === req.gender) score += 3;
    if (/clear|narrat|educat|warm|natural/.test(text)) score += 1;
    if (score > bestScore) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

// ---------------- Azure ----------------

function azureHost(region) {
  const r = String(region || "").trim().toLowerCase();
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(r)) return r; // 允许填完整主机名（如 Azure 中国区）
  return `${/^[a-z0-9-]{2,40}$/.test(r) ? r : DEFAULTS.azure.region}.tts.speech.microsoft.com`;
}

function buildAzureRequest({ key, region, voice, voiceLocale, req }) {
  const locale = voiceLocale || req.providerLocale.azure || req.locale;
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${xmlEscape(locale)}"><voice name="${xmlEscape(voice)}">${xmlEscape(req.text)}</voice></speak>`;
  return {
    url: `https://${azureHost(region)}/cognitiveservices/v1`,
    init: {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "content-type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3",
        "user-agent": "Nutation"
      },
      body: ssml
    }
  };
}

function azureVoicesUrl(region) {
  return `https://${azureHost(region)}/cognitiveservices/voices/list`;
}

/** Azure 音色：locale 精确；性别；神经音色；HD（Dragon）音色加分但不强求（部分区域没有） */
function rankAzureVoices(list, req) {
  const want = (req.providerLocale.azure || req.locale).toLowerCase();
  return (Array.isArray(list) ? list : [])
    .filter((v) => v && String(v.Locale || "").toLowerCase() === want && v.ShortName)
    .map((v) => {
      let s = 0;
      if (String(v.Gender || "").toLowerCase() === req.gender) s += 4;
      if (/neural/i.test(String(v.VoiceType || v.ShortName))) s += 2;
      if (/dragonhd/i.test(String(v.ShortName))) s += 1;
      if (String(v.Status || "GA").toUpperCase() !== "GA") s -= 3;
      return { name: String(v.ShortName), locale: String(v.Locale), s };
    })
    .sort((a, b) => b.s - a.s);
}

// ---------------- OpenAI / 兼容 ----------------

function openaiSupportsInstructions(model) {
  return /gpt-4o.*tts|gpt-.*-tts|^tts-2/i.test(String(model || ""));
}

function buildOpenAIRequest({ key, baseUrl, model, voice, req }) {
  const m = model || DEFAULTS.openai.model;
  const body = { model: m, input: req.text, voice: voice || DEFAULTS.openai.voice, response_format: "mp3" };
  if (openaiSupportsInstructions(m)) {
    const what = req.kind === "word" ? "Say only this word or phrase, once, clearly." : "Read the text exactly as written, at a natural pace.";
    body.instructions = `${req.hint ? `Accent: ${req.hint}. ` : ""}Pronounce every word accurately, as a native speaker would. ${what}`;
  }
  return {
    url: `${trimSlash(normalizeBaseUrl(baseUrl) || DEFAULTS.openai.baseUrl)}/audio/speech`,
    init: { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }
  };
}

/** 外部本机 OpenAI 兼容 TTS：不发送云端指令、不携带可选字段以外的私有参数。 */
function buildLocalRequest({ token, baseUrl, model, voice, req }) {
  const base = normalizeLocalBaseUrl(baseUrl);
  const m = String(model || "").trim();
  if (!base || !m || !req || typeof req.text !== "string" || !req.text) return null;
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const body = { model: m, input: req.text, response_format: "wav" };
  if (voice) body.voice = String(voice).trim();
  return {
    url: `${base}/audio/speech`,
    init: { method: "POST", headers, body: JSON.stringify(body), redirect: "error" }
  };
}

// ---------------- Google Cloud Text-to-Speech ----------------

function googleLocale(req) {
  return req.providerLocale.google || req.locale;
}

function googleVoicesUrl(key, req) {
  return `https://texttospeech.googleapis.com/v1/voices?languageCode=${encodeURIComponent(googleLocale(req))}&key=${encodeURIComponent(key)}`;
}

/** 音质档：Chirp 3 HD > Chirp HD / Studio > Neural2 > WaveNet > Standard；同档按性别 */
function rankGoogleVoices(json, req) {
  const want = googleLocale(req).toLowerCase();
  const tier = (n) => (/chirp3-hd/i.test(n) ? 5 : /chirp-hd|studio/i.test(n) ? 4 : /neural2/i.test(n) ? 3 : /wavenet/i.test(n) ? 2 : 1);
  return (Array.isArray(json?.voices) ? json.voices : [])
    .filter((v) => v && v.name && (v.languageCodes || []).map((x) => String(x).toLowerCase()).includes(want))
    .map((v) => ({ name: String(v.name), s: tier(String(v.name)) * 2 + (String(v.ssmlGender || "").toLowerCase() === req.gender ? 1 : 0) }))
    .sort((a, b) => b.s - a.s);
}

function buildGoogleRequest({ key, voice, req }) {
  const v = { languageCode: googleLocale(req) };
  if (voice) v.name = voice;
  else v.ssmlGender = req.gender === "male" ? "MALE" : "FEMALE";
  return {
    url: `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`,
    init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input: { text: req.text }, voice: v, audioConfig: { audioEncoding: "MP3" } }) }
  };
}

// ---------------- ElevenLabs ----------------

function elevenLabsVoicesUrl() {
  return "https://api.elevenlabs.io/v2/voices?page_size=100";
}

/**
 * 从账号可见音色里挑最贴近 locale / 口音 / 性别的音色。
 * ElevenLabs 的音色自带语言与口音标签；口音标签命中（British / Australian…）优先于性别。
 */
function rankElevenLabsVoices(json, req) {
  const list = Array.isArray(json?.voices) ? json.voices : [];
  const want = req.locale.toLowerCase();
  const base = want.split("-")[0];
  const singleStandard = new Set(["zh", "ja", "ko", "it", "ru", "uk", "pl", "tr", "sv", "el", "he", "th", "id", "hi", "cs", "da", "fi", "nb", "hu", "ro", "ms"]);
  const hintWords = (req.hint.toLowerCase().match(/[a-z]{4,}/g) || []).filter(
    (w) => !/^(english|spanish|french|german|portuguese|chinese|japanese|korean|arabic|persian|dutch)$/.test(w)
  );
  return list
    .filter((v) => v && typeof v.voice_id === "string" && v.voice_id)
    .map((v) => {
      const labels = v.labels && typeof v.labels === "object" ? v.labels : {};
      const lang = String(labels.language || "").toLowerCase();
      const accent = String(labels.accent || "").toLowerCase();
      const gender = String(labels.gender || "").toLowerCase();
      const useCase = String(labels.use_case || "").toLowerCase();
      const languageMatched = lang === want || lang === base || lang.startsWith(`${base}-`);
      const accentMatched = hintWords.some((w) => accent.includes(w)) || (singleStandard.has(base) && languageMatched);
      let s = 0;
      if (languageMatched) s += 5;
      else if (lang && !lang.includes(base)) s -= 2;
      if (gender === req.gender) s += 3;
      if (accentMatched) s += 6;
      if (/narrat|educat|audiobook/.test(useCase)) s += 1;
      if (String(v.category || "").toLowerCase() === "premade") s += 1;
      return { id: v.voice_id, name: String(v.name || v.voice_id), s, accentMatched };
    })
    .sort((a, b) => b.s - a.s);
}

function elevenLabsAccentMode(req, accentMatched) {
  if (req.steer) return "none";
  if (!req.hint) return "voice";
  return accentMatched ? "voice" : "none";
}

function buildElevenLabsRequest({ key, voice, model, req }) {
  const m = model || DEFAULTS.elevenlabs.model;
  const body = {
    text: req.text,
    model_id: m,
    voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.0, use_speaker_boost: true }
  };
  // multilingual_v2 不接受 language_code；v3 / v4 / flash 可用它约束文本归一化语言。
  if (!/multilingual_v2/i.test(m)) body.language_code = req.locale.split("-")[0].toLowerCase();
  return {
    url: `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice || ELEVENLABS_FALLBACK_VOICE)}?output_format=mp3_44100_128`,
    init: {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify(body)
    }
  };
}

// ---------------- 字节跳动 Seed TTS 3.0（火山引擎） ----------------

function pickVolcVoice(req) {
  const tag = req.locale.toLowerCase();
  const byLocale = tag === "en-gb" ? VOLC_DEFAULT_VOICE["en-GB"] : tag === "en-us" ? VOLC_DEFAULT_VOICE["en-US"] : tag === "en-au" ? VOLC_DEFAULT_VOICE["en-AU"] : null;
  return (byLocale || VOLC_DEFAULT_VOICE.default)[req.gender];
}

function volcLanguageCode(req) {
  const tag = String(req.accent || req.locale || "").toLowerCase();
  if (tag === "zh-tw") return "zh-CN-x-taiwan";
  if (tag === "zh-hk" || tag === "zh-yue") return "yue";
  if (tag === "en-gb") return "en-GB";
  if (tag === "en-us" || tag === "en-au") return "en";
  if (tag === "pt-br") return "pt-BR";
  if (tag === "es-mx") return "es-MX";
  if (tag.startsWith("nb") || tag.startsWith("no")) return "no";
  return tag.split("-")[0] || "en";
}

function volcAccentMode(req) {
  if (req.steer) return "none";
  if (/^en-(us|gb)$/i.test(req.locale)) return "voice";
  if (/^zh-(tw|hk)$/i.test(req.locale)) return "voice";
  return req.hint ? "style" : "voice";
}

function buildVolcRequest({ key, model, voice, req }) {
  const id = voice || pickVolcVoice(req);
  const instructions = req.hint && volcAccentMode(req) !== "voice" ? [`${req.hint} accent`] : [];
  const body = {
    text: req.text,
    model_id: model || DEFAULTS.volc.model,
    language_code: volcLanguageCode(req),
    output_format: { format: "mp3", sample_rate: 24000, bit_rate: 160000 },
    voice_settings: { speed: 1.0, pitch: 0, instructions },
    enable_inline_tag: false,
    enable_markdown_filter: false
  };
  return {
    url: `https://voice.cn-beijing.volces.com/api/v3/text-to-speech/${encodeURIComponent(id)}/streaming`,
    init: {
      method: "POST",
      headers: { "X-Api-Key": key, "content-type": "application/json", "X-Request-Id": crypto.randomUUID() },
      body: JSON.stringify(body)
    }
  };
}

/** JSONL 响应的一行 → 事件对象；坏行返回 null（流中可能有半行/空行）。 */
function parseVolcEvent(line) {
  const s = String(line || "").trim();
  if (!s) return null;
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

// ---------------- 阿里云百炼 Qwen-Audio-TTS ----------------

const QWEN_WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const QWEN_REGION_RE = /^[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function qwenRegion(region) {
  const r = String(region || "").trim().toLowerCase();
  return QWEN_REGION_RE.test(r) ? r : DEFAULTS.qwen.region;
}

function pickQwenVoice(req) {
  return QWEN_DEFAULT_VOICE[req.gender];
}

function qwenLanguageHints(req) {
  const tag = String(req.accent || req.locale || "").toLowerCase();
  if (tag === "zh-yue") return ["zh-yue"];
  if (tag.startsWith("zh") || tag.startsWith("en")) return [];
  const base = tag.split("-")[0];
  const supported = new Set(["ja", "ko", "fr", "de", "pt", "it", "vi", "id", "ar", "es", "ms", "ru", "th", "tl"]);
  return [supported.has(base) ? base : "other"];
}

function qwenAccentMode(req) {
  if (req.steer) return "none";
  if (req.accent === "zh-cn") return "voice";
  if (req.accent.startsWith("zh")) return "none";
  return req.hint ? "style" : "voice";
}

function buildQwenRequest({ key, model, region, workspaceId, voice, req }) {
  const ws = String(workspaceId || "").trim();
  if (!QWEN_WORKSPACE_RE.test(ws)) return null;
  const input = {
    text: req.text,
    voice: voice || pickQwenVoice(req),
    format: "mp3",
    sample_rate: 24000,
    volume: 50,
    rate: 1.0,
    pitch: 1.0
  };
  const hints = qwenLanguageHints(req);
  if (hints.length) input.language_hints = hints;
  if (req.hint && qwenAccentMode(req) !== "voice") input.instruction = `${req.hint} accent`;
  return {
    url: `https://${ws}.${qwenRegion(region)}.maas.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer`,
    init: {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: model || DEFAULTS.qwen.model, input })
    }
  };
}

/** 只允许跟随阿里云官方结果域名（音频 URL 由接口返回，仍需防 SSRF）。 */
function qwenAudioUrlAllowed(url) {
  try {
    const u = new URL(String(url || ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return /(^|\.)aliyuncs\.com(\.cn)?$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** 非流式响应：优先内联 base64；否则返回待下载的 URL。 */
function parseQwenAudio(json) {
  const audio = json && typeof json === "object" ? json.output?.audio : null;
  if (!audio || typeof audio !== "object") return null;
  if (typeof audio.data === "string" && audio.data) {
    const bytes = audioFromBase64(audio.data, "audio/mpeg");
    return bytes ? { bytes } : null;
  }
  if (typeof audio.url === "string" && audio.url) return { url: audio.url };
  return null;
}

// ---------------- 阶跃星辰 StepAudio 3 TTS ----------------

function pickStepFunVoice(req) {
  return STEPFUN_DEFAULT_VOICE[String(req.locale).toLowerCase().startsWith("en") ? "en" : "default"][req.gender];
}

function stepfunAccentMode(req) {
  if (req.steer) return "none";
  if (/^en-us$/i.test(req.locale) || /^zh-cn$/i.test(req.locale)) return "voice";
  return "none";
}

function buildStepFunRequest({ key, model, voice, req }) {
  // StepAudio 3 把半角括号里的内容当“指令”默认不朗读；朗读材料里的括号改成全角，
  // 保留停顿但不触发指令解析。
  const spoken = { ...req, text: req.text.replace(/\(/g, "（").replace(/\)/g, "）") };
  return buildOpenAIRequest({
    key,
    baseUrl: DEFAULTS.stepfun.baseUrl,
    model: model || DEFAULTS.stepfun.model,
    voice: voice || pickStepFunVoice(req),
    req: spoken
  });
}

function textLimitOf(provider) {
  return TEXT_LIMIT[provider] || MAX_TEXT;
}

function providerRequiresKey(provider) {
  return CLOUD_PROVIDERS.includes(provider);
}

// ---------------- 错误归一 ----------------

/** HTTP 状态 / 网络异常 → { code, message }（中文，渲染层再经 T 翻译键之外的原因） */
function describeFailure(status, bodyText) {
  const detail = String(bodyText || "").replace(/\s+/g, " ").slice(0, 200);
  if (status === 401 || status === 403) return { code: "auth", message: `密钥无效或没有权限（HTTP ${status}）` };
  if (status === 404) return { code: "model", message: `模型、音色或地址不存在（HTTP 404）${detail ? `：${detail}` : ""}` };
  if (status === 429) return { code: "quota", message: "调用太频繁或额度已用完（HTTP 429）" };
  if (status === 400) return { code: "request", message: `请求被拒绝（HTTP 400）${detail ? `：${detail}` : ""}` };
  if (status >= 500) return { code: "server", message: `服务暂时不可用（HTTP ${status}）` };
  return { code: "http", message: `HTTP ${status}${detail ? `：${detail}` : ""}` };
}

function resolveClipFile(src) {
  const prefix = "nuitts://c/";
  if (typeof src !== "string" || !src.startsWith(prefix)) return null;
  const name = src.slice(prefix.length).split(/[?#]/)[0];
  return CLIP_FILE.test(name) ? name : null;
}

module.exports = {
  PROVIDERS,
  CLOUD_PROVIDERS,
  ASYNC_PROVIDERS,
  DEFAULTS,
  GEMINI_MODELS,
  ELEVENLABS_MODELS,
  VOLC_MODELS,
  QWEN_MODELS,
  STEPFUN_MODELS,
  GEMINI_FALLBACK_VOICE,
  ELEVENLABS_FALLBACK_VOICE,
  VOLC_DEFAULT_VOICE,
  QWEN_DEFAULT_VOICE,
  STEPFUN_DEFAULT_VOICE,
  TEXT_LIMIT,
  MAX_TEXT,
  MAX_CLIP_BYTES,
  CLIP_FILE,
  MIME,
  sha256,
  normalizeRequest,
  cacheKey,
  detectAudio,
  pcmToWav,
  audioFromBase64,
  xmlEscape,
  normalizeBaseUrl,
  normalizeLocalBaseUrl,
  geminiIsLegacy,
  buildGeminiRequest,
  parseGeminiAudio,
  geminiVoicesUrl,
  pickGeminiVoice,
  azureHost,
  buildAzureRequest,
  azureVoicesUrl,
  rankAzureVoices,
  openaiSupportsInstructions,
  buildOpenAIRequest,
  buildLocalRequest,
  googleVoicesUrl,
  rankGoogleVoices,
  buildGoogleRequest,
  elevenLabsVoicesUrl,
  rankElevenLabsVoices,
  elevenLabsAccentMode,
  buildElevenLabsRequest,
  pickVolcVoice,
  volcLanguageCode,
  volcAccentMode,
  buildVolcRequest,
  parseVolcEvent,
  qwenRegion,
  pickQwenVoice,
  qwenLanguageHints,
  qwenAccentMode,
  buildQwenRequest,
  qwenAudioUrlAllowed,
  parseQwenAudio,
  pickStepFunVoice,
  stepfunAccentMode,
  buildStepFunRequest,
  textLimitOf,
  providerRequiresKey,
  describeFailure,
  resolveClipFile
};
