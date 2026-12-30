// AI 网关 — 主进程统一 LLM 通道（文档§3.11 AIGateway）
// Key 用 safeStorage 加密存储；流式输出经 WebContents 发送到渲染层
// C-20：safeStorage 只经 ./keyVault 访问（strength/encrypt/decrypt）；系统加密不可用时
// Key 只留本次运行内存（sessionKeys），绝不落明文盘——修复「明文保存却读不出来」。
const { app, BrowserWindow } = require("electron");
const path = require("path");
const keyVault = require("./keyVault");
// C-19b：网络传输统一走 aiTransport（Electron net.fetch 优先——Chromium 网络栈继承系统代理；
// 测试 / 纯 Node 回落 globalThis.fetch）。Node http/https 栈不读系统代理，海外预设需代理才可达。
const fs = require("fs");
const { postSSE, getJSON } = require("./aiTransport");
// C-15：ai-config.json 与 settings.json 共用同一套 JSON 文件读写（BOM / 留档 / 原子写 + fsync）
const { readJsonObject, writeJsonAtomic } = require("./jsonFile");

// 供应商注册表（v48.68 / D112，设计 docs/design/AI-PROVIDER-REGISTRY-D112.md）：
// 单一来源驱动设置页 UI（经 ai:getConfig 下发元数据，无 Key）。
// 全部走 OpenAI 兼容 /chat/completions——Claude / Gemini 用其官方兼容层；端点于 2026-10-07 联网核实。
const PRESETS = {
  // CoreCode（v49.270 / D443；v49.271 / D444 聚合平台首位；v49.272 / D445 不预填默认模型）：promoUrl = 用户个人邀请注册链接，promoBadge = 注册即得 $5 徽标，modelPlaceholder = 模型名框精简推荐
  corecode: {
    id: "corecode",
    name: "CoreCode",
    group: "agg",
    baseUrl: "https://corecode.live/v1",
    model: "",
    modelPlaceholder: "推荐 DeepSeek-V4.1-Flash 或更强",
    keyUrl: "https://corecode.live/keys",
    promoUrl: "https://corecode.live/sign-in?ref=vEFO",
    promoBadge: true,
    hint: "OpenAI 兼容 · 控制台新建密钥时分组选 auto 或对应模型分组 · 可拉取模型列表后自选"
  },
  // 硅基流动（v48.69 / D113 邀请链；v49.271 / D444 归入聚合平台第二位；v49.272 / D445 不预填默认模型）
  siliconflow: {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    group: "agg",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "",
    modelPlaceholder: "推荐 DeepSeek-V4.1-Flash 或更强",
    keyUrl: "https://cloud.siliconflow.cn/i/AL4iBJ0e",
    promoUrl: "https://cloud.siliconflow.cn/i/AL4iBJ0e",
    hint: "OpenAI 兼容聚合 · DeepSeek / Qwen / GLM 全系 · 经邀请链接注册后在控制台创建 API Key 并拉取模型列表自选"
  },
  // Command Code GOAT（v49.271 / D444 用户指令：归入聚合平台）
  goat: {
    id: "goat",
    name: "Command Code GOAT Plan",
    group: "agg",
    baseUrl: "https://api.commandcode.ai/provider/v1",
    model: "",
    keyUrl: "https://commandcode.ai/xiongdy54/settings/keys",
    hint: "OpenAI 兼容 · 可拉取模型列表后自选"
  },
  zai: {
    id: "zai",
    name: "智谱官方 API",
    group: "official",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "",
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
    hint: "OpenAI 兼容 · 可拉取列表自选 glm 系列"
  },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek 官方",
    group: "official",
    baseUrl: "https://api.deepseek.com/v1",
    model: "",
    keyUrl: "https://platform.deepseek.com/api_keys",
    hint: "OpenAI 兼容 · 可拉取模型列表自选 deepseek 系列"
  },
  mimo: {
    id: "mimo",
    name: "小米 MiMo 开放平台",
    group: "official",
    baseUrl: "https://api.xiaomimimo.com/v1",
    model: "",
    keyUrl: "https://mimo.mi.com",
    hint: "OpenAI 兼容 · MiMo-V2 系列，建议拉取模型列表后自选"
  },
  openai: {
    id: "openai",
    name: "OpenAI 官方",
    group: "official",
    baseUrl: "https://api.openai.com/v1",
    model: "",
    keyUrl: "https://platform.openai.com/api-keys",
    hint: "原生 OpenAI 协议 · 可拉取列表自选"
  },
  ark: {
    id: "ark",
    name: "火山方舟",
    group: "official",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "",
    keyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    hint: "OpenAI 兼容 · 模型名填推理接入点 ID（ep-…）或开通的模型名"
  },
  grok: {
    id: "grok",
    name: "xAI Grok",
    group: "official",
    baseUrl: "https://api.x.ai/v1",
    model: "",
    keyUrl: "https://console.x.ai",
    hint: "OpenAI 兼容 · 可拉取模型列表自选 grok 系列"
  },
  claude: {
    id: "claude",
    name: "Anthropic Claude",
    group: "official",
    baseUrl: "https://api.anthropic.com/v1",
    model: "",
    keyUrl: "https://console.anthropic.com/settings/keys",
    hint: "走官方 OpenAI 兼容层 · 温度上限 1 · 不提供模型列表，请手输模型名（如 claude-sonnet-4-6）"
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    group: "official",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "",
    keyUrl: "https://aistudio.google.com/apikey",
    hint: "走官方 OpenAI 兼容层 · 可拉取列表或手输 gemini 系列"
  },
  kimi: {
    id: "kimi",
    name: "Kimi",
    group: "official",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "",
    keyUrl: "https://platform.kimi.com",
    hint: "OpenAI 兼容 · kimi-k2 系列，可拉取列表自选"
  },
  qwen: {
    id: "qwen",
    name: "阿里云百炼",
    group: "official",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "",
    keyUrl: "https://bailian.console.aliyun.com/?apiKey=1",
    hint: "OpenAI 兼容（compatible-mode）· qwen 系列，可拉取列表自选"
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    group: "agg",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "",
    keyUrl: "https://openrouter.ai/keys",
    hint: "一个 Key 用全部主流模型 · 请拉取模型列表后自选"
  },
  custom: {
    id: "custom",
    name: "通用 API Key",
    group: "custom",
    baseUrl: "",
    model: "",
    keyUrl: "",
    hint: "自填 Base URL / 模型 / Key"
  },
  local: {
    id: "local",
    name: "本地模型",
    group: "local",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen3:8b",
    keyUrl: "",
    hint: "零排队 · 零成本 · 8GB 显存推荐 qwen3:8b；LM Studio 端口 1234；无需 Key"
  }
};

// 渲染层下拉的分组顺序（group 值 → 展示名；映射放渲染层，这里只带 group 标签）

// 本地运行时探测顺序（v48.68 / D112）：Ollama 优先（其 /v1/models 失败再试原生 /api/tags，旧版兼容），
// LM Studio 其次。每探针独立短超时，任何失败都落到下一候选；全不命中返回 detected:false（不抛错）。
const LOCAL_PROBES = [
  { runtime: "ollama", runtimeName: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { runtime: "lmstudio", runtimeName: "LM Studio", baseUrl: "http://localhost:1234/v1" }
];
const DETECT_TIMEOUT_MS = 4000;

const LEGACY_MODELS = new Set(["glm-5.3-flash", "glm-4.6"]);

// reasoning_effort 仅 GLM-5.2+ 支持（GLM-5.3 系仅接受 max/high/low，其余值报错；
// 非 GLM 模型不认识该参数，发送会 400）——按模型名判断是否随请求发送（v10.5）
function supportsReasoningEffort(model) {
  const m = String(model || "").toLowerCase();
  return /(^|\/)z-ai\/glm-5\.[2-9]/.test(m) || /(^|\/)glm-5\.[2-9]/.test(m) || /(^|\/)zai-org\/glm-5\.[2-9]/.test(m);
}

// ---------- 思考模型（D331）----------
// thinking：auto＝保持模型默认（不额外发参数，GLM 沿用 reasoning_effort）；off＝尽量关闭思考；on＝开启并按强度给预算。
// 各家参数名不同，按服务地址 / 模型名选写法；严格服务端 400 拒收未知参数时剥掉重试一次，并在本进程内记住。
const THINKING_MODES = ["auto", "off", "on"];
// 各家写法见 thinking.js（D452）
const { EFFORTS, EFFORT_BUDGET, hostOf, offPlans, onPlan, thinkingParams, rejectsTemperature, wantsMaxCompletionTokens } = require("./thinking");
const THINK_BUDGET_CAP = 32000;
// 本地运行时上下文普遍小（4k–16k），加额到 32000 会被服务端 400 拒收。
const LOCAL_BUDGET_CAP = 16384;
// D382：默认识别「会思考的模型」——auto 模式也给它预留思考额度，否则思考会把正文额度吃光。
const REASONING_MODEL_RE = /(^|[\/_-])(o[1-9](-|$)|r1|qwq|reasoner|thinking|gpt-5|glm-5\.[2-9]|deepseek-(v[3-9]|r)|qwen3)/i;
function likelyReasoning(model) {
  return REASONING_MODEL_RE.test(String(model || ""));
}
function budgetCapFor(model, baseUrl) {
  return hostOf(baseUrl) === "ollama" ? LOCAL_BUDGET_CAP : THINK_BUDGET_CAP;
}
const stripThinking = new Set(); // `${host}|${model}`：已证实不认思考参数
const noTemperature = new Set(); // 同上：已证实不接受自定温度
const maxCompletion = new Set(); // 同上：max_tokens 须写成 max_completion_tokens

// ---------- 按功能的思考强度 + 关闭思考的逐级尝试（D450）----------
// 全局「自动」时，下列功能各用自己的强度（默认关闭）；全局「关闭 / 开启」是用户明确的选择，优先。
// 未列出的功能（导图、洞察、知识抽取等）在「自动」下行为不变。
const THINKING_LEVELS = ["off", "low", "high", "max"];
const FEATURE_GROUP = { explain: "explain", ste: "explain", parse: "explain", component: "explain", card_gen: "card_gen" };
// D452：强度只给正文。组件（component）不思考，语句拆解（parse）最高到「低」——否则整段解释要等最慢的一路。
/** feature＝功能名；escalate＝本地校验不过后的重做：原本关闭的升到「低」 */
function resolveThinking(cfg, feature, escalate) {
  const mode = THINKING_MODES.includes(cfg.thinking) ? cfg.thinking : "auto";
  const effort = EFFORTS.includes(cfg.reasoningEffort) ? cfg.reasoningEffort : "low";
  if (mode === "off" || feature === "route") return { mode: "off", effort }; // 材料判型等小分类：恒不思考
  if (feature === "component") return escalate ? { mode: "on", effort: "low" } : { mode: "off", effort };
  if (mode === "on") return { mode, effort: feature === "parse" ? "low" : effort };
  const group = Object.prototype.hasOwnProperty.call(FEATURE_GROUP, String(feature)) ? FEATURE_GROUP[feature] : null;
  if (!group) return { mode: "auto", effort };
  const saved = cfg.featureThinking && cfg.featureThinking[group];
  const level = THINKING_LEVELS.includes(saved) ? saved : "off";
  if (level === "off") return escalate ? { mode: "on", effort: "low" } : { mode: "off", effort };
  return { mode: "on", effort: feature === "parse" ? "low" : level };
}

// 「关闭思考」没有统一写法，还有网关收下参数却照样思考（实测 magpie 的 /chat/completions）。
// 因此逐级尝试：被 4xx 拒收、或正文之前仍先吐思考内容 → 立即换下一种；成功的写法记入 ai-config.json。
// messages＝同一服务地址下的 Anthropic 兼容接口 /messages（不新增域名）；final＝都不行，接受模型思考。
const OFF_FINAL_TTL_MS = 24 * 3600 * 1000;
const offFailed = new Map(); // key → Set(planId)，仅本进程
const offStrikes = new Map(); // key → 已记住的写法连续失效次数
const messagesOnBad = new Set(); // key：/messages 不接受「开启思考」参数
const HIDDEN_THINKING_TOKENS = 64; // 思考内容不返回、只计入用量的服务：超过此数视为没关掉
function learnedOffPlan(cfg, key) {
  const v = cfg.thinkingWire && cfg.thinkingWire[key];
  if (!v || typeof v.plan !== "string") return null;
  if (v.plan === "final" && !(Date.now() - Number(v.at) < OFF_FINAL_TTL_MS)) return null;
  return v.plan;
}
function pickOffPlan(cfg, key, model) {
  const plans = offPlans(model, cfg.baseUrl);
  const learned = learnedOffPlan(cfg, key);
  const hit = learned && plans.find((p) => p.id === learned);
  if (hit) return { ...hit, learned: true };
  const failed = offFailed.get(key) || new Set();
  return plans.find((p) => p.id === "final" || !failed.has(p.id));
}
function saveOffPlan(key, plan) {
  try {
    const cfg = readConfig();
    const all = cfg.thinkingWire && typeof cfg.thinkingWire === "object" && !Array.isArray(cfg.thinkingWire) ? cfg.thinkingWire : {};
    if (plan) all[key] = { plan, at: Date.now() };
    else delete all[key];
    cfg.thinkingWire = all;
    writeConfig(cfg);
  } catch { /* 只是缓存：写不进去下次重试 */ }
}
function failOffPlan(key, id) {
  if (!offFailed.has(key)) offFailed.set(key, new Set());
  offFailed.get(key).add(id);
}
/** 一次「关闭思考」的调用成功后：记住写法；已记住的写法连续 3 次仍在思考 → 作废重试 */
function settleOffPlan(meta) {
  const p = meta && meta.offPlan;
  if (!p || !(meta.contentChars > 0)) return;
  if (p.min) {
    if (!p.learned) saveOffPlan(p.key, p.id);
    return;
  }
  const hidden = p.reasoningTokens > HIDDEN_THINKING_TOKENS;
  if (hidden && !p.learned) return failOffPlan(p.key, p.id); // 下次换一种写法
  if (!(meta.thinkingChars > 0) && !hidden) {
    offStrikes.delete(p.key);
    if (!p.learned) saveOffPlan(p.key, p.id);
    return;
  }
  const n = (offStrikes.get(p.key) || 0) + 1;
  offStrikes.set(p.key, n);
  if (n >= 3) {
    offStrikes.delete(p.key);
    failOffPlan(p.key, p.id);
    saveOffPlan(p.key, null);
  }
}

/** OpenAI 形态请求体 → Anthropic Messages 形态（文本与图片） */
function toMessagesBody(body, thinkingOn) {
  const system = [];
  const messages = [];
  for (const m of body.messages || []) {
    if (m.role === "system") {
      system.push(typeof m.content === "string" ? m.content : (m.content || []).map((x) => x.text || "").join("\n"));
      continue;
    }
    // D464：工具结果与工具调用
    if (m.role === "tool") {
      const part = { type: "tool_result", tool_use_id: m.tool_call_id, content: String(m.content || "") };
      const last = messages[messages.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content) && last.content[0]?.type === "tool_result") last.content.push(part);
      else messages.push({ role: "user", content: [part] });
      continue;
    }
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      messages.push({ role: "assistant", content: [
        ...(m.content ? [{ type: "text", text: String(m.content) }] : []),
        ...m.tool_calls.map((c) => { let input = {}; try { input = JSON.parse(c.function.arguments || "{}"); } catch { /* 参数坏了按空处理 */ } return { type: "tool_use", id: c.id, name: c.function.name, input }; })
      ] });
      continue;
    }
    const content = typeof m.content === "string" ? m.content : (m.content || []).map((x) => {
      if (x.type !== "image_url") return { type: "text", text: String(x.text || "") };
      const url = String((x.image_url && x.image_url.url) || "");
      const d = /^data:([^;,]+);base64,(.*)$/s.exec(url);
      return { type: "image", source: d ? { type: "base64", media_type: d[1], data: d[2] } : { type: "url", url } };
    });
    messages.push({ role: m.role === "assistant" ? "assistant" : "user", content });
  }
  return {
    model: body.model,
    ...(system.length ? { system: system.join("\n\n") } : {}),
    messages,
    ...(body.tools ? { tools: body.tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })) } : {}),
    max_tokens: body.max_tokens || (thinkingOn ? THINK_BUDGET_CAP : 16384), // 该接口必填
    ...(thinkingOn || body.temperature === undefined ? {} : { temperature: body.temperature }), // 开启思考时该接口不接受自定温度
    stream: true
  };
}

function aiConfigPath() {
  return path.join(app.getPath("userData"), "ai-config.json");
}

// C-20：preset → key，只在本进程内存里，不落盘。系统密钥库不可用（none / weak）时保存的
// Key、以及从旧版明文配置迁移出来的 Key 都放这里——重启后需重新输入，但绝不留明文在磁盘。
const sessionKeys = new Map();

// D451：配置常驻内存。以文件签名判新旧——应用内修改、备份恢复、外部改写都会立即生效。
let configMemo = null; // { path, sig, cfg }
function fileSig(p) {
  try {
    const s = fs.statSync(p, { bigint: true });
    return `${s.mtimeNs}:${s.size}:${s.ino}`;
  } catch { return ""; }
}
function readConfig() {
  const p = aiConfigPath();
  const sig = fileSig(p);
  if (sig && configMemo && configMemo.path === p && configMemo.sig === sig) return structuredClone(configMemo.cfg);
  const cfg = loadConfig();
  const now = fileSig(p); // 读取时可能迁移旧格式并写回
  configMemo = now ? { path: p, sig: now, cfg: structuredClone(cfg) } : null;
  return cfg;
}
function loadConfig() {
  // C-15：统一走 jsonFile（BOM 容忍 / 非对象留档）
  const cfg = readJsonObject(aiConfigPath(), () => ({
    preset: "goat",
    baseUrl: PRESETS.goat.baseUrl,
    model: PRESETS.goat.model,
    apiKeyEnc: null,
    keys: {}
  }));
  // v10.3 迁移：旧版全局 Key 归档到其所属预设，实现按服务商留存（仅密文形态）
  if (!cfg.keys || typeof cfg.keys !== "object") cfg.keys = {};
  // v49.273 / D446：按服务商记忆服务地址与模型（profiles[preset] = { baseUrl, model }）
  if (!cfg.profiles || typeof cfg.profiles !== "object" || Array.isArray(cfg.profiles)) cfg.profiles = {};
  if (cfg.apiKeyEnc && cfg.preset && cfg.keys[cfg.preset] === undefined) {
    cfg.keys[cfg.preset] = cfg.apiKeyEnc;
  }
  // C-20：明文 Key 一律不落盘——存量 apiKeyPlain 与 keys 里的 "plain:" 值移进内存 sessionKeys，
  // 然后把清理后的配置写回磁盘。这些明文 Key 在旧版就读不出来（getAIConfig 只解密 apiKeyEnc），
  // 删除不会让任何现有功能变差。
  let plainMigrated = false;
  if (cfg.apiKeyPlain) {
    const p = cfg.preset || "custom";
    if (!sessionKeys.has(p)) sessionKeys.set(p, String(cfg.apiKeyPlain));
    delete cfg.apiKeyPlain;
    plainMigrated = true;
  }
  for (const k of Object.keys(cfg.keys)) {
    const v = cfg.keys[k];
    if (typeof v === "string" && v.startsWith("plain:")) {
      if (!sessionKeys.has(k)) sessionKeys.set(k, v.slice(6));
      delete cfg.keys[k];
      plainMigrated = true;
    }
  }
  if (plainMigrated) writeConfig(cfg);
  return cfg;
}

function writeConfig(cfg) {
  configMemo = null;
  writeJsonAtomic(aiConfigPath(), cfg);
}

// D446：把当前预设生效的 baseUrl / model 记入该服务自己的 profile，
// 切换服务后再切回时恢复，不再回退到 PRESETS 默认值。
function rememberProfile(cfg) {
  const id = cfg.preset;
  if (!id || !Object.prototype.hasOwnProperty.call(PRESETS, id)) return;
  if (!cfg.profiles || typeof cfg.profiles !== "object" || Array.isArray(cfg.profiles)) cfg.profiles = {};
  cfg.profiles[id] = {
    baseUrl: typeof cfg.baseUrl === "string" ? cfg.baseUrl : PRESETS[id].baseUrl,
    model: typeof cfg.model === "string" ? cfg.model : PRESETS[id].model
  };
}

// 注册表元数据（v48.68 / D112）：随 ai:getConfig 下发渲染层驱动 UI——只含公开字段，永不含 Key
// v49.270 / D443 + v49.271 / D444 + v49.272 / D445：可选 promoUrl / promoBadge / modelPlaceholder 仅在该预设携带时下发
const PRESET_META = Object.values(PRESETS).map(({ id, name, baseUrl, model, keyUrl, hint, group, promoUrl, promoBadge, modelPlaceholder }) => ({
  id,
  name,
  baseUrl,
  model,
  keyUrl,
  hint,
  group,
  ...(promoUrl ? { promoUrl } : {}),
  ...(promoBadge ? { promoBadge: true } : {}),
  ...(modelPlaceholder ? { modelPlaceholder } : {})
}));

/** OpenAI `{data:[{id}]}` / Ollama `{models:[{name}]}` / 裸字符串数组 → 模型 id 列表 */
function modelIdsFromJson(json) {
  if (!json) return [];
  const raw = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
  return raw.map((m) => (typeof m === "string" ? m : m.id || m.name || m.model)).filter(Boolean);
}

// C-24（Electron 45）：safeStorage 异步化（keyVault）后 getAIConfig / setAIConfig / chatStreamOnce
// 变 async——调用方（main.js / mindmapEngine*.js / memoryTidy.js / tests）已同步加 await。
let keyMemo = null; // D451：{ enc, key }，只在本进程内存；密文一变即失效
async function getAIConfig() {
  const cfg = readConfig();
  const st = await keyVault.strength();
  let apiKey = "";
  // keyStorage：Key 当前从哪来——"encrypted"（密文落盘可解）/ "session"（仅本进程内存）/ "none"
  let keyStorage = "none";
  if (cfg.apiKeyEnc && st !== "none") {
    try {
      if (!keyMemo || keyMemo.enc !== cfg.apiKeyEnc) keyMemo = { enc: cfg.apiKeyEnc, key: await keyVault.decrypt(cfg.apiKeyEnc) };
      apiKey = keyMemo.key;
    } catch {
      apiKey = "";
    }
    if (apiKey) keyStorage = "encrypted";
  }
  // C-20：密文解不出（或没有密文）时回落 sessionKeys——修复「保存了 Key 却读不出来」
  if (!apiKey) {
    const sessionKey = sessionKeys.get(cfg.preset || "custom");
    if (sessionKey) {
      apiKey = sessionKey;
      keyStorage = "session";
    }
  }
  const preset = PRESETS[cfg.preset] || PRESETS.custom;
  return {
    preset: cfg.preset,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    apiKey,
    hasKey: Boolean(apiKey),
    keyStorage,
    encryptionStrength: st,
    keyUrl: preset.keyUrl || "",
    hint: preset.hint || "",
    presetName: preset.name,
    reasoningEffort: cfg.reasoningEffort || "low",
    thinking: THINKING_MODES.includes(cfg.thinking) ? cfg.thinking : "auto",
    featureThinking: Object.fromEntries(["explain", "card_gen"].map((k) => [k, THINKING_LEVELS.includes(cfg.featureThinking?.[k]) ? cfg.featureThinking[k] : "off"])),
    thinkingWire: cfg.thinkingWire && typeof cfg.thinkingWire === "object" ? cfg.thinkingWire : {},
    presets: PRESET_META
  };
}

async function setAIConfig(partial) {
  const cfg = readConfig();
  if (!cfg.keys || typeof cfg.keys !== "object") cfg.keys = {};
  // D446：切换前先记住当前服务的地址与模型（旧配置没有 profiles 也在此补记，无损兼容）
  rememberProfile(cfg);
  if (typeof partial.preset === "string" && Object.prototype.hasOwnProperty.call(PRESETS, partial.preset) && partial.preset !== cfg.preset) {
    // 切换预设 = 切换服务商：优先恢复该服务上次保存的地址与模型；从未配置过则用新预设默认值（v10.1 / D446）
    // Key 按服务商独立保存（v10.3），切换后自动带上该服务自己的 Key
    const savedProfile = cfg.profiles[partial.preset];
    const hasSavedProfile = savedProfile && typeof savedProfile === "object" && !Array.isArray(savedProfile);
    cfg.preset = partial.preset;
    cfg.baseUrl = hasSavedProfile && typeof savedProfile.baseUrl === "string" ? savedProfile.baseUrl : PRESETS[partial.preset].baseUrl;
    cfg.model = hasSavedProfile && typeof savedProfile.model === "string" ? savedProfile.model : PRESETS[partial.preset].model;
    cfg.baseUrlTouched = false;
    cfg.modelTouched = false;
    // 只恢复该服务自己存过的 Key；从没配过则置空（绝不串用别家的 Key）
    const presetKey = cfg.keys[partial.preset];
    if (presetKey !== undefined && presetKey !== null) {
      if (typeof presetKey === "string" && presetKey.startsWith("plain:")) {
        // C-20：旧明文形态只进内存 sessionKeys，从 cfg.keys 删除，不再写回 apiKeyPlain
        sessionKeys.set(partial.preset, presetKey.slice(6));
        delete cfg.keys[partial.preset];
        cfg.apiKeyEnc = null;
      } else {
        cfg.apiKeyEnc = presetKey;
      }
    } else {
      cfg.apiKeyEnc = null;
    }
    delete cfg.apiKeyPlain; // 纵深防御：任何分支都不再落明文形态
  }
  if (typeof partial.baseUrl === "string") {
    cfg.baseUrl = partial.baseUrl;
    cfg.baseUrlTouched = true;
  }
  if (typeof partial.model === "string") {
    cfg.model = partial.model;
    cfg.modelTouched = true;
  }
  if (typeof partial.reasoningEffort === "string") {
    // 只接受 GLM-5.3 系合法值；非法值一律回落 low
    cfg.reasoningEffort = ["max", "high", "low"].includes(partial.reasoningEffort) ? partial.reasoningEffort : "low";
  }
  if (typeof partial.thinking === "string") {
    cfg.thinking = THINKING_MODES.includes(partial.thinking) ? partial.thinking : "auto";
  }
  if (partial.featureThinking && typeof partial.featureThinking === "object") {
    const next = { ...(cfg.featureThinking || {}) };
    for (const k of ["explain", "card_gen"]) if (THINKING_LEVELS.includes(partial.featureThinking[k])) next[k] = partial.featureThinking[k];
    cfg.featureThinking = next;
  }
  if (partial.apiKey !== undefined) {
    if (!partial.apiKey) {
      cfg.apiKeyEnc = null;
      sessionKeys.delete(cfg.preset || "custom");
      if (cfg.preset) delete cfg.keys[cfg.preset];
    } else if ((await keyVault.strength()) === "secure") {
      cfg.apiKeyEnc = await keyVault.encrypt(partial.apiKey);
      // 按服务商留存一份，切换回来时自动恢复
      if (cfg.preset) cfg.keys[cfg.preset] = cfg.apiKeyEnc;
    } else {
      // C-20：系统密钥库不可用（或仅 basic_text 弱后端）——Key 只留本次运行内存，绝不落盘。
      // 修复「明文保存却读不出来」：旧实现写 apiKeyPlain / "plain:"，但 getAIConfig 从不读它们。
      sessionKeys.set(cfg.preset || "custom", partial.apiKey);
      cfg.apiKeyEnc = null;
      delete cfg.apiKeyPlain;
      if (cfg.preset) delete cfg.keys[cfg.preset];
    }
  }
  // D446：把本次生效的地址与模型写回当前服务自己的 profile
  rememberProfile(cfg);
  writeConfig(cfg);
  const { apiKey, ...safe } = await getAIConfig();
  return safe;
}

// C-19a 第 6 步：错误正文脱敏——部分服务商会在错误响应里回显 Key 片段，这些文本会进 UI 与日志
function redact(s) {
  return String(s || "")
    .replace(/(Bearer\s+)[^\s"']+/gi, "$1***")
    .replace(/\b(sk|ak|pk|key)[-_][A-Za-z0-9_\-]{6,}/gi, "$1-***");
}

// C-07：错误文案只保留 HTTP 状态 + 简短可读原因——服务端正文（常为网关 HTML/请求头回显）不得进 UI。
// 机读信息仍在 err.status / err.code 上，调用方不需要从文案里解析。
const HTTP_REASON_ZH = {
  400: "请求格式有误",
  401: "认证失败（API Key 无效或已过期）",
  402: "账户余额不足",
  403: "无权访问该模型或接口",
  404: "接口路径不存在",
  408: "请求超时",
  413: "请求体过大",
  415: "请求内容类型不受支持",
  422: "请求参数无法处理",
  429: "请求过于频繁（已限流）",
  500: "服务端内部错误",
  502: "网关错误",
  503: "服务暂不可用",
  504: "网关超时"
};
const ERROR_DETAIL_MAX = 200;

/** 任意错误正文 → 一行可读文本：解实体、剥标签、去请求头片段、压缩空白、截断 */
function scrubErrorText(s) {
  return redact(String(s || ""))
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\b(?:request|req)[\s-]*headers?\b[\s\S]*/i, " ")
    .replace(/\bauthorization\b\s*[:=][^\s,;]*/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ERROR_DETAIL_MAX);
}

/** 只从 JSON 错误体里取结构化 message（HTML/纯文本正文一律不回显，避免网关页与请求头进 UI） */
function errorDetailFromBody(errText) {
  try {
    const j = JSON.parse(String(errText || "").slice(0, 8192).trim());
    const msg = j?.error?.message ?? j?.error?.detail ?? j?.message ?? null;
    if (typeof msg === "string" && msg.trim()) return scrubErrorText(msg);
    const code = j?.error?.code ?? j?.code ?? null;
    if (typeof code === "string" && code.trim()) return scrubErrorText(code);
  } catch {
    /* 非 JSON 响应体：不回显 */
  }
  return "";
}

// v48 批2（M15 §4.19-8）：机读错误码——超时/限流/网络/HTTP/无 Key/取消，多级管线重试与失败状态机需要；
// 中文 message 不变（渲染层展示不受影响），仅附 .code。
// v48.11（§3.7）：附 status / retryAfterMs（供 429 退避优先遵循 Retry-After）。
function classifyHttpError(status, errText, headers) {
  const detail = errorDetailFromBody(errText);
  const reason = detail || HTTP_REASON_ZH[status] || "服务端拒绝了请求";
  const err = new Error(`AI 服务错误 ${status}：${reason}`);
  err.code = status === 429 ? "rate_limit" : "http";
  err.status = status;
  err.retriable = status === 429 || status === 408 || (status >= 500 && status <= 599);
  err.retryAfterMs = parseRetryAfter(headers);
  return err;
}

/** Retry-After（秒数或 HTTP 日期）→ 毫秒；缺省 null */
function parseRetryAfter(headers) {
  try {
    const h = headers && (headers["retry-after"] || headers["Retry-After"]);
    if (!h) return null;
    const sec = Number(h);
    if (Number.isFinite(sec) && sec >= 0) return Math.min(120000, Math.round(sec * 1000));
    const when = Date.parse(h);
    if (Number.isFinite(when)) return Math.max(0, Math.min(120000, when - Date.now()));
  } catch {
    /* 解析失败按无 Retry-After 处理 */
  }
  return null;
}

/** abort 归因：优先还原 abortSignal.reason 携带的机读 code（看门狗=timeout vs 用户取消=cancelled） */
function abortErrorOf(abortSignal) {
  const reason = abortSignal && abortSignal.reason;
  // C-10：只透传带**字符串**机读码的显式 reason（如 main.js 的 cancelled、看门狗的 timeout）。
  // DOMException 的 code 是数字 20（AbortError），原样透传会让调用方把「用户取消」当成未知错误。
  if (reason && typeof reason === "object" && typeof reason.code === "string" && reason.code) return reason;
  const err = new Error("已取消");
  err.code = "cancelled";
  return err;
}

// C-12：usage 只保留有限、非负、量级合理的数值字段。服务端给负数 / 1e18 / 非数值时丢弃，
// 不得原样交给调用方（费用、预算与「预计 ¥X / 实际 ¥Y」都会失真）。
const USAGE_MAX = 1e9;
function sanitizeUsage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { usage: null, invalid: raw != null };
  const out = {};
  let invalid = false;
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v === "object") continue; // 嵌套明细（如 completion_tokens_details）不参与平铺校验
    if (typeof v !== "number" && typeof v !== "string") continue;
    const n = typeof v === "number" ? v : v.trim() === "" ? NaN : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > USAGE_MAX) {
      invalid = true;
      continue;
    }
    out[k] = n;
  }
  return { usage: Object.keys(out).length > 0 ? out : null, invalid };
}

/** 退避时长：Retry-After 优先；否则指数退避 + 抖动（§3.6） */
function backoffDelayMs(err, attempt) {
  if (err && Number.isFinite(err.retryAfterMs) && err.retryAfterMs >= 0) return err.retryAfterMs;
  const base = Math.min(20000, 800 * Math.pow(2, Math.max(0, attempt - 1)));
  return base + Math.floor(Math.random() * 300);
}

// C-19a 第 5 步：可归为瞬时网络错误的系统码——统一归 code:"network"（原码保留在 .sysCode），
// 与 classifyHttpError 的「只有 408/429/5xx 可重试」共同构成重试判定的唯一来源
const NET_CODES = new Set(["ECONNRESET", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ECONNABORTED"]);

// C-19b：fetch 层的网络失败不带 Node 系统码——undici 是 TypeError("fetch failed") + cause 链
// （AggregateError.errors 里才有 code），Chromium net.fetch 是 TypeError("… net::ERR_XXX …"）。
// 先还原成系统码，再走 C-19a 第 5 步的同一段归类规则。
const CHROMIUM_NET_CODES = {
  ERR_CONNECTION_REFUSED: "ECONNREFUSED",
  ERR_CONNECTION_RESET: "ECONNRESET",
  ERR_CONNECTION_CLOSED: "ECONNRESET",
  ERR_NETWORK_CHANGED: "ECONNRESET",
  ERR_EMPTY_RESPONSE: "ECONNRESET",
  ERR_CONNECTION_TIMED_OUT: "ETIMEDOUT",
  ERR_TIMED_OUT: "ETIMEDOUT",
  ERR_NAME_NOT_RESOLVED: "ENOTFOUND",
  ERR_ADDRESS_UNREACHABLE: "ENETUNREACH",
  ERR_HOST_UNREACHABLE: "EHOSTUNREACH"
};

function unwrapSysCode(err) {
  let e = err;
  for (let i = 0; e && i < 4; i += 1) {
    if (typeof e.code === "string" && e.code) return e.code;
    if (Array.isArray(e.errors)) {
      for (const c of e.errors) {
        if (c && typeof c.code === "string" && c.code) return c.code;
      }
    }
    const m = typeof e.message === "string" ? e.message.match(/net::(ERR_[A-Z_]+)/) : null;
    if (m) return CHROMIUM_NET_CODES[m[1]] || m[1];
    e = e.cause;
  }
  return null;
}

/** 连接期 / 读流期失败的统一归类：ECONNREFUSED 给可读文案，其余按第 5 步规则归 network / timeout */
function classifyNetError(err, { cfg, host, streamStarted }) {
  if (err && err.code === "timeout") {
    // 传输层空闲超时（v45 语义）：code 已是 timeout，保持不重试
    err.streamStarted = streamStarted;
    return err;
  }
  if (err && err.code === "truncated") return err; // 已归类，不重复处理
  const sysCode = unwrapSysCode(err);
  if (sysCode === "ECONNREFUSED") {
    const e =
      cfg.preset === "local"
        ? new Error(
            "无法连接本地模型服务（localhost 被拒绝）。请确认：① 已安装并启动 Ollama（或 LM Studio 已加载模型并开启本地服务）；② 端口正确（Ollama 11434 / LM Studio 1234）"
          )
        : new Error(`无法连接 AI 服务（${host} 连接被拒绝）`);
    e.code = "network";
    e.retriable = true;
    e.streamStarted = streamStarted;
    return e;
  }
  if (!err.code && sysCode) err.code = sysCode; // fetch 的 TypeError 本身无 code，还原系统码
  // ↓ C-19a 第 5 步（与原 req.on("error") 同一段规则）
  if (err.code === "ETIMEDOUT") err.code = "timeout";
  else if (!err.code || NET_CODES.has(err.code)) {
    err.sysCode = err.code || null;
    err.code = "network";
  }
  err.retriable = err.code === "network" && !streamStarted; // timeout 保持原语义：不重试
  err.streamStarted = streamStarted;
  return err;
}

// T4（D192）：可选 model 覆盖（导图模型，共用全局服务商地址与 Key）与 maxTokens；缺省时请求体与此前逐字节一致
// D450：feature＝按功能取思考强度；escalate＝校验不过后的重做（见 resolveThinking）。缺省两者时行为与此前一致
// D464：tools＝OpenAI 形态的工具表；返回值多一项 toolCalls [{id,name,arguments}]
function chatStream({ messages, temperature, abortSignal, retry, model, maxTokens, feature, escalate, tools }, send) {
  const t0 = Date.now();
  const maxAttempts = Math.max(1, Math.min(5, Number(retry && retry.maxAttempts) || 1));
  const onRetry = retry && typeof retry.onRetry === "function" ? retry.onRetry : null;
  let attempt = 1;
  let budget = maxTokens;
  let budgetRetried = false;
  let stripRetried = false;
  const run = () =>
    chatStreamOnce({ messages, temperature, abortSignal, model, maxTokens: budget, feature, escalate, tools, t0 }, send).then((meta) => {
      settleOffPlan(meta);
      // D331：思考把输出额度用光、一个正文字都没写 → 放大额度重试一次（正文未产出，重试不会重复计入结果）
      const starved = meta && meta.contentChars === 0 && meta.thinkingChars > 0;
      if (!starved || budgetRetried || !(typeof budget === "number" && budget > 0) || (abortSignal && abortSignal.aborted)) return meta;
      budgetRetried = true;
      // D382：一次到位给到上限——上一次思考已经把额度吃光，按 4 倍渐进还要再失败一两轮。
      // chatStream 层拿不到完整配置：按模型名判本地运行时；本地/自建的思考模型仍按通用上限。
      budget = budgetCapFor(model, "");
      if (onRetry) {
        try { onRetry({ attempt, nextAttempt: attempt, delayMs: 0, code: "thinking_budget" }); } catch { /* 忽略 */ }
      }
      return run();
    }, async (err) => {
      // D452：被拒的是温度 / 额度字段而非思考参数 → 只改这一处重发（每个服务与模型各至多一次）
      if (err && err.status === 400 && err.paramKey && !(abortSignal && abortSignal.aborted)) {
        const text = String(err.message);
        if (/temperature/i.test(text) && err.sentTemperature && !noTemperature.has(err.paramKey)) {
          noTemperature.add(err.paramKey);
          return run();
        }
        if (/max_completion_tokens/i.test(text) && !maxCompletion.has(err.paramKey)) {
          maxCompletion.add(err.paramKey);
          return run();
        }
      }
      // D450：这种「关闭思考」的写法不管用 → 换下一种（写法有限且逐个作废，必然终止）
      const off = err && err.offPlan;
      if (off && !(abortSignal && abortSignal.aborted)) {
        const rejected = [400, 404, 405, 415, 422].includes(err.status) || (off.id === "messages" && ([401, 403, 501].includes(err.status) || err.code === "bad_content_type"));
        if (err.code === "thinking_ignored" || rejected) {
          if (off.id !== "final") {
            failOffPlan(off.key, off.id);
            if (off.learned) saveOffPlan(off.key, null);
            return run();
          }
          offFailed.delete(off.key); // 不带任何思考参数也被拒：问题不在思考参数，之前的判定不作数
        }
      }
      if (err && err.messagesOnKey && err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 408 && !messagesOnBad.has(err.messagesOnKey)) {
        messagesOnBad.add(err.messagesOnKey);
        return run();
      }
      // D331：带了思考参数被 400 拒收 → 记住该服务 / 模型不认，剥掉参数立即重试一次
      if (err && err.thinkingParamsSent && err.status === 400 && !stripRetried && !err.streamStarted) {
        stripRetried = true;
        stripThinking.add(err.thinkingKey);
        return run();
      }
      const code = err && err.code;
      // C-19a 第 4 步：只认 err.retriable === true。408/429/5xx 由 classifyHttpError 置位、
      // ECONNREFUSED 分支置位、其余网络错误按 NET_CODES 归类置位；4xx / cancelled / truncated
      // 一律 false——旧写法的 `code === "http"` 会让 400/401/403/404 也吃满指数退避
      const retriable = err && err.retriable === true;
      // 关键纪律（§3.7）：流已开始（服务端可能已生成并计费）→ 不重试，如实记为 unknown_outcome
      if (!retriable || err.streamStarted || attempt >= maxAttempts || (abortSignal && abortSignal.aborted)) throw err;
      const delay = backoffDelayMs(err, attempt);
      attempt += 1;
      if (onRetry) {
        try {
          onRetry({ attempt: attempt - 1, nextAttempt: attempt, delayMs: delay, code });
        } catch {
          /* 回调失败不影响重试 */
        }
      }
      await new Promise((r) => setTimeout(r, delay));
      return run();
    });
  return run();
}

async function chatStreamOnce({ messages, temperature, abortSignal, model, maxTokens, feature, escalate, tools, t0 }, send) {
  // v48.12 P0：TTFT / 首字节打点（只测量，不改变任何调用行为）
  const startedAt = Date.now();
  let firstByteMs = null;
  let ttftMs = null;
  let contentMs = null; // D450：第一个正文字的时间（从 chatStream 发起算，含换写法的重试）
  const cfg = await getAIConfig();
  // 本地模型服务无需 Key
  const needKey = cfg.preset !== "local";
  if (needKey && !cfg.apiKey) {
    const err = new Error("尚未配置 AI API Key。请打开 设置 → AI 服务，选择服务并粘贴 API Key。");
    err.code = "AI_NO_KEY";
    throw err;
  }
  if (abortSignal && abortSignal.aborted) {
    return Promise.reject(abortErrorOf(abortSignal));
  }
  let url = new URL(cfg.baseUrl.replace(/\/$/, "") + "/chat/completions");
  const useModel = (typeof model === "string" && model.trim()) || cfg.model;
  const bodyObj = {
    model: useModel,
    messages,
    temperature: typeof temperature === "number" ? temperature : 0.7,
    stream: true,
    // v48.11：显式索要末块 usage（此前只有 provider 主动给才拿得到 → 换 provider 即全程 0 token）
    stream_options: { include_usage: true }
  };
  if (Array.isArray(tools) && tools.length) bodyObj.tools = tools;
  // 思考强度：仅 GLM-5.2+ 接受 reasoning_effort；GLM-5.3 系思考无法关闭，low = 最轻推理档
  const { mode: thinkMode, effort: thinkEffort } = resolveThinking(cfg, feature, escalate);
  const thinkingKey = `${url.host}|${useModel}`;
  let thinkingParamsSent = false;
  let offPlan = null;
  let messagesParams = null; // 非空＝改走 /messages
  let messagesOnKey = null;
  if (thinkMode === "off") {
    offPlan = { ...pickOffPlan(cfg, thinkingKey, useModel), key: thinkingKey };
    if (offPlan.wire === "messages") messagesParams = offPlan.params;
    else Object.assign(bodyObj, offPlan.params);
  } else if (thinkMode === "auto") {
    if (supportsReasoningEffort(useModel)) bodyObj.reasoning_effort = cfg.reasoningEffort || "low";
  } else {
    // 该服务只在 /messages 上认思考参数时，强度也从那里给，否则「低」不起作用
    let on = onPlan(useModel, cfg.baseUrl, thinkEffort, learnedOffPlan(cfg, thinkingKey) === "messages" && !messagesOnBad.has(thinkingKey));
    if (on.wire === "messages" && messagesOnBad.has(thinkingKey)) on = { wire: "chat", params: {} };
    if (on.wire === "messages") {
      messagesOnKey = thinkingKey;
      messagesParams = on.params;
    } else if (!stripThinking.has(thinkingKey) && Object.keys(on.params).length) {
      Object.assign(bodyObj, on.params);
      thinkingParamsSent = true;
    }
  }
  if (noTemperature.has(thinkingKey) || rejectsTemperature(useModel, cfg.baseUrl)) delete bodyObj.temperature;
  if (typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0) {
    // D331/D382：思考预算——开启思考时总会给；auto 给会思考的模型（名字可辨时）。
    const effortBudget = EFFORT_BUDGET[thinkEffort];
    const mayThink = thinkMode === "auto" || (offPlan && offPlan.min);
    const extraBudget = thinkMode === "on" || (mayThink && likelyReasoning(useModel)) ? effortBudget : 0;
    bodyObj.max_tokens = Math.min(budgetCapFor(useModel, cfg.baseUrl), Math.floor(maxTokens) + extraBudget);
    if (!messagesParams && (maxCompletion.has(thinkingKey) || wantsMaxCompletionTokens(cfg.baseUrl))) {
      bodyObj.max_completion_tokens = bodyObj.max_tokens;
      delete bodyObj.max_tokens;
    }
  }
  const body = JSON.stringify(messagesParams ? { ...toMessagesBody(bodyObj, !!messagesOnKey), ...messagesParams } : bodyObj);
  const headers = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  if (messagesParams) {
    url = new URL(cfg.baseUrl.replace(/\/$/, "") + "/messages");
    headers["anthropic-version"] = "2023-06-01";
    if (cfg.apiKey) headers["x-api-key"] = cfg.apiKey;
    if (hostOf(cfg.baseUrl) === "anthropic") delete headers.Authorization; // 官方原生接口只认 x-api-key
  }
  // C-19b：Content-Length 由传输层按 body 自行计算（fetch 规范中手设属 forbidden header，会被忽略）
  return (async () => {
    let streamStarted = false; // 是否已收到响应（收到响应后的失败 = 结果未知，§3.7）
    let resp;
    try {
      // C-19b：传输层优先 Electron net.fetch（Chromium 网络栈，继承系统代理）；
      // 120s 空闲超时覆盖「连接 / 响应头 / 每个正文 chunk」全程（v45 补记语义，读流期间有数据即重置）
      resp = await postSSE(url.href, { headers, body, signal: abortSignal, idleMs: 120000 });
    } catch (err) {
      if (abortSignal && abortSignal.aborted) throw abortErrorOf(abortSignal);
      throw classifyNetError(err, { cfg, host: url.host, streamStarted });
    }
    streamStarted = true;

    if (resp.status !== 200) {
      let errText = "";
      try {
        for await (const t of resp.textChunks()) errText += t;
      } catch (err) {
        if (abortSignal && abortSignal.aborted) throw abortErrorOf(abortSignal);
        throw classifyNetError(err, { cfg, host: url.host, streamStarted: true });
      }
      const e = classifyHttpError(resp.status, errText, { "retry-after": resp.header("retry-after") });
      e.streamStarted = false; // 未开始产出正文，可安全重试
      e.paramKey = thinkingKey;
      e.sentTemperature = bodyObj.temperature !== undefined;
      if (thinkingParamsSent) { e.thinkingParamsSent = true; e.thinkingKey = thinkingKey; }
      if (offPlan) e.offPlan = offPlan;
      if (messagesOnKey) e.messagesOnKey = messagesOnKey;
      throw e;
    }

    let buf = "";
    let usage = null; // v48：末块 usage（prompt/completion tokens；GLM 计入 reasoning）
    let usageInvalid = false; // C-12：服务端给过非法 usage（已丢弃，仅留痕）
    let finishReason = null; // v48.11：截断判定（length）所需
    // 思考模型（GLM 等）先输出 reasoning_content 再输出正文；thinking 计数节流转发（v10.4）
    let thinkAcc = 0;
    let lastThinkSent = 0;
    let contentAcc = 0; // D331：正文字数（「只有思考没有正文」判定）
    const calls = new Map(); // D464：序号 → 工具调用（流式分段拼接）
    const addCall = (i, id, name, args) => {
      const c = calls.get(i) || { id: "", name: "", arguments: "" };
      if (id) c.id = id;
      if (name) c.name = name;
      if (args) c.arguments += args;
      calls.set(i, c);
      contentAcc += 1; // 工具调用也算产出：不触发「只有思考」的重试
    };
    const toolCalls = () => [...calls.values()].filter((c) => c.name).map((c, i) => ({ ...c, id: c.id || `call_${i}` }));
    let ignored = false; // D450：要求关闭思考，却在正文之前收到思考内容
    // C-19a 第 2/8 步：done 只发一次（[DONE] 与收尾双路径共用）；逐行解析抽成 handleLine，
    // 便于流结束时补处理没有换行符的末行
    let doneSent = false;
    let sawDone = false;
    const sendDoneOnce = (p) => {
      if (doneSent) return;
      // D450：/messages 返回 200 却解析不出任何内容（服务并不真正支持该接口）→ 换下一种写法，不把空回答交给用户
      if (offPlan && offPlan.wire === "messages" && contentAcc === 0 && thinkAcc === 0) {
        const e = new Error("该服务的 /messages 没有返回可用内容");
        e.code = "thinking_ignored";
        e.offPlan = offPlan;
        throw e;
      }
      doneSent = true;
      send({ done: true, ...p });
    };
    // C-11：同一帧被重复投递（重连重放 / 代理复制）时，同一批 data 只喂一次解析器。
    // 只抑制与**紧邻上一帧**完全相同的帧：重放必然相邻重复，而正常流里相邻 token 整帧相同的概率极低。
    let lastFrame = null;
    const handleLine = (line) => {
      // 返回 true 表示遇到 [DONE]
      if (!line.startsWith("data:")) return false;
      const data = line.slice(5).trim();
      if (data === "[DONE]") {
        sawDone = true;
        return true;
      }
      if (data === lastFrame) return false;
      lastFrame = data;
      try {
        const json = JSON.parse(data);
        if (json.usage && !messagesParams) {
          const s = sanitizeUsage(json.usage);
          if (s.usage) usage = s.usage;
          usageInvalid = usageInvalid || s.invalid;
          if (offPlan) offPlan.reasoningTokens = Number(json.usage.completion_tokens_details?.reasoning_tokens) || 0;
        }
        let choice = json.choices?.[0] || {};
        if (messagesParams) {
          // Anthropic 事件 → 同一套增量形态
          const mu = json.message?.usage || json.usage;
          if (mu) usage = { ...(usage || {}), ...sanitizeUsage({ ...(mu.input_tokens != null ? { prompt_tokens: mu.input_tokens } : {}), ...(mu.output_tokens != null ? { completion_tokens: mu.output_tokens } : {}) }).usage };
          if (json.type === "content_block_start" && json.content_block?.type === "tool_use") addCall(json.index, json.content_block.id, json.content_block.name, "");
          if (json.type === "content_block_delta" && json.delta?.type === "input_json_delta") addCall(json.index, "", "", json.delta.partial_json);
          if (json.type === "message_stop") { sawDone = true; return true; }
          const stop = json.delta?.stop_reason;
          choice = { finish_reason: stop ? (stop === "max_tokens" ? "length" : "stop") : null, delta: { content: json.delta?.text, reasoning_content: json.delta?.thinking } };
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const d = choice.delta || {};
        for (const c of Array.isArray(d.tool_calls) ? d.tool_calls : []) addCall(c.index ?? calls.size, c.id, c.function?.name, c.function?.arguments);
        if (ttftMs == null && (d.content || (typeof (d.reasoning_content ?? d.reasoning) === "string" && (d.reasoning_content ?? d.reasoning)))) {
          ttftMs = Date.now() - startedAt;
        }
        if (d.content) {
          if (contentMs == null) contentMs = Date.now() - (t0 || startedAt);
          contentAcc += d.content.length;
          send({ delta: d.content });
        }
        const think = d.reasoning_content ?? d.reasoning;
        if (typeof think === "string" && think) {
          thinkAcc += think.length;
          // 已记住的写法偶尔失效（网关换了上游）时不中断，由 settleOffPlan 计次
          if (offPlan && !offPlan.min && !offPlan.learned && contentAcc === 0 && think.trim()) ignored = true;
          const now = Date.now();
          if (now - lastThinkSent > 400) {
            send({ thinking: thinkAcc });
            lastThinkSent = now;
          }
        }
      } catch {
        /* 忽略不完整行 */
      }
      return false;
    };

    // C-19a 第 3 步：200 但内容类型不对——text/html 多为网关/代理页；application/json 是
    // 服务端忽略 stream:true 的整包回复。其余类型（含缺失）继续按 SSE 解析（有些本地服务
    // 不规范地设置 content-type，不要误杀，由第 2 步的截断规则兜底）。
    const contentType = String(resp.header("content-type") || "").toLowerCase();
    if (contentType.includes("text/html") || contentType.includes("application/json")) {
      let whole = "";
      try {
        for await (const t of resp.textChunks()) {
          if (firstByteMs == null) firstByteMs = Date.now() - startedAt;
          whole += t;
        }
      } catch (err) {
        if (abortSignal && abortSignal.aborted) throw abortErrorOf(abortSignal);
        throw classifyNetError(err, { cfg, host: url.host, streamStarted: true });
      }
      if (contentType.includes("application/json")) {
        let json = null;
        try {
          json = JSON.parse(whole);
        } catch {
          json = null;
        }
        const content = messagesParams
          ? (Array.isArray(json?.content) ? json.content : []).map((c) => (c && c.type === "text" ? c.text : "")).join("")
          : json?.choices?.[0]?.message?.content;
        const whole1 = messagesParams
          ? (Array.isArray(json?.content) ? json.content : []).filter((c) => c?.type === "tool_use").map((c) => [c.id, c.name, JSON.stringify(c.input || {})])
          : (json?.choices?.[0]?.message?.tool_calls || []).map((c) => [c.id, c.function?.name, c.function?.arguments]);
        whole1.forEach((c, i) => addCall(i, ...c));
        if ((typeof content === "string" && content) || calls.size) {
          // 整包 JSON：作为一次 delta 发出并正常结束
          if (ttftMs == null) ttftMs = Date.now() - startedAt;
          if (json.usage) {
            const s = sanitizeUsage(json.usage);
            if (s.usage) usage = s.usage;
            usageInvalid = usageInvalid || s.invalid;
          }
          if (contentMs == null) contentMs = Date.now() - (t0 || startedAt);
          if (json.choices?.[0]?.finish_reason) finishReason = json.choices[0].finish_reason;
          else if (json.stop_reason) finishReason = json.stop_reason === "max_tokens" ? "length" : "stop";
          contentAcc += (content || "").length;
          if (content) send({ delta: content });
          sendDoneOnce({ usage, finishReason, ttftMs, contentMs, firstByteMs, usageInvalid });
          return { usage, finishReason, ttftMs, contentMs, firstByteMs, usageInvalid, contentChars: contentAcc, thinkingChars: thinkAcc, offPlan, toolCalls: toolCalls() };
        }
      }
      const e = new Error(
        `AI 服务返回了非流式内容（content-type: ${contentType || "缺失"}）：${scrubErrorText(whole.slice(0, 4000)) || "未提供可读原因"}`
      );
      e.code = "bad_content_type";
      e.retriable = false;
      if (offPlan) e.offPlan = offPlan;
      e.streamStarted = true;
      throw e;
    }

    // SSE 流（C-19a 第 1/2 步：多字节解码由传输层 TextDecoder(stream:true) 保证；行级规则同前）
    try {
      for await (const chunk of resp.textChunks()) {
        if (firstByteMs == null) firstByteMs = Date.now() - startedAt;
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          const end = handleLine(line);
          if (ignored) {
            const e = new Error("模型未按要求关闭思考");
            e.code = "thinking_ignored";
            e.offPlan = offPlan;
            throw e; // 退出 for await 即断开本次连接
          }
          if (end) {
            sendDoneOnce({ usage, finishReason, ttftMs, contentMs, firstByteMs, usageInvalid });
            return { usage, finishReason, ttftMs, contentMs, firstByteMs, usageInvalid, contentChars: contentAcc, thinkingChars: thinkAcc, offPlan, toolCalls: toolCalls() }; // [DONE] 之后的残余数据不再消费
          }
        }
      }
    } catch (err) {
      if (abortSignal && abortSignal.aborted) throw abortErrorOf(abortSignal);
      if (err && err.code === "thinking_ignored") throw err;
      // C-23：正文读到一半的失败同样走统一归类——ECONNRESET / net::ERR_CONNECTION_RESET → code:"network"；
      // 看门狗空闲超时保持 code:"timeout"。流已开始 = 结果未知（§3.7），retriable=false。
      throw classifyNetError(err, { cfg, host: url.host, streamStarted: true });
    }
    if (buf.trim()) handleLine(buf.trim()); // 末行没有换行符
    if (sawDone || finishReason) {
      sendDoneOnce({ usage, finishReason, ttftMs, contentMs, firstByteMs, usageInvalid });
      return { usage, finishReason, ttftMs, contentMs, firstByteMs, usageInvalid, contentChars: contentAcc, thinkingChars: thinkAcc, offPlan, toolCalls: toolCalls() };
    }
    // C-19a 第 2 步：既没有 [DONE] 也没有 finish_reason 的提前收尾 = 截断，不是成功
    const e = new Error("AI 响应在完成前中断：没有收到结束标记，结果可能不完整");
    e.code = "truncated";
    e.streamStarted = true;
    e.retriable = false;
    throw e;
  })();
}

function requestJSON(url, headers, timeoutMs) {
  // C-19b：改走传输层 getJSON（Electron net.fetch 优先——继承系统代理；res.text() 内部按
  // UTF-8 解码，多字节安全）。返回形状与旧实现一致：{ status, json }；HTTP 错误状态不抛错、
  // 坏 JSON 时 json 为 null；超时（默认 30s，探测 4s）以 code:"timeout" reject。
  return getJSON(url, { headers, timeoutMs });
}

/** 本地预设的模型列表降级源：Ollama 原生 /api/tags（同源，/v1/models 不可用或为空时兜底） */
async function ollamaTagsFallback(baseUrl) {
  try {
    const origin = new URL(baseUrl).origin;
    const { status, json } = await requestJSON(origin + "/api/tags", {}, DETECT_TIMEOUT_MS);
    if (status !== 200 || !json) return null;
    const ids = modelIdsFromJson(json);
    return ids.length > 0 ? ids.sort((a, b) => a.localeCompare(b)) : null;
  } catch {
    return null;
  }
}

async function listModels() {
  const cfg = await getAIConfig();
  const needKey = cfg.preset !== "local";
  if (needKey && !cfg.apiKey) {
    const err = new Error("尚未配置 AI API Key。请先粘贴并保存 Key。");
    err.code = "AI_NO_KEY";
    throw err;
  }
  const url = cfg.baseUrl.replace(/\/$/, "") + "/models";
  const headers = {};
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  let status = 0;
  let json = null;
  let netFailed = false;
  try {
    ({ status, json } = await requestJSON(url, headers));
  } catch {
    netFailed = true;
  }
  // 本地预设：/v1/models 连不上、非 200 或返回空时，降级 Ollama 原生 /api/tags（v48.68 / D112）
  if (cfg.preset === "local" && (netFailed || status !== 200 || !json)) {
    const tags = await ollamaTagsFallback(cfg.baseUrl);
    if (tags) return tags;
    throw new Error("无法连接本地模型服务。请确认 Ollama / LM Studio 已启动。");
  }
  if (netFailed) throw new Error("网络错误：无法访问模型列表接口");
  if (status !== 200 || !json) {
    throw new Error(`拉取模型列表失败（HTTP ${status}）`);
  }
  const ids = modelIdsFromJson(json);
  if (cfg.preset === "local" && ids.length === 0) {
    const tags = await ollamaTagsFallback(cfg.baseUrl);
    if (tags) return tags;
  }
  return ids.sort((a, b) => a.localeCompare(b));
}

/** 本地运行时探测（v48.68 / D112）：Ollama 11434 → LM Studio 1234，探针 4s 超时；全不命中不抛错。
 *  probes 参数仅供测试注入自定义端点，生产调用不传（用 LOCAL_PROBES）。 */
async function detectLocalRuntime(probes) {
  const list = Array.isArray(probes) && probes.length > 0 ? probes : LOCAL_PROBES;
  for (const probe of list) {
    try {
      const { status, json } = await requestJSON(probe.baseUrl + "/models", {}, DETECT_TIMEOUT_MS);
      if (status === 200 && json) {
        const ids = modelIdsFromJson(json);
        return { detected: true, runtime: probe.runtime, runtimeName: probe.runtimeName, baseUrl: probe.baseUrl, models: ids.sort((a, b) => a.localeCompare(b)) };
      }
      if (probe.runtime === "ollama") {
        const tags = await ollamaTagsFallback(probe.baseUrl);
        if (tags) return { detected: true, runtime: probe.runtime, runtimeName: probe.runtimeName, baseUrl: probe.baseUrl, models: tags };
      }
    } catch {
      if (probe.runtime === "ollama") {
        const tags = await ollamaTagsFallback(probe.baseUrl);
        if (tags) return { detected: true, runtime: probe.runtime, runtimeName: probe.runtimeName, baseUrl: probe.baseUrl, models: tags };
      }
    }
  }
  return {
    detected: false,
    message: "未检测到本地模型服务。请确认：① Ollama 已安装并启动（默认端口 11434），或 LM Studio 已加载模型并开启本地服务（默认端口 1234）；② 服务地址可访问"
  };
}

/** D451：提前与用户配置的 AI 服务建立连接（Chromium 预连接：DNS + TCP + TLS，不发 HTTP 请求）。未配置 Key → 零连接 */
async function warmUp() {
  try {
    const cfg = await getAIConfig();
    if (!cfg.baseUrl || (cfg.preset !== "local" && !cfg.apiKey)) return false;
    require("electron").session.defaultSession.preconnect({ url: new URL(cfg.baseUrl).origin, numSockets: 4 });
    return true;
  } catch { return false; }
}

async function testConnection() {
  const cfg = await getAIConfig();
  const needKey = cfg.preset !== "local";
  if (needKey && !cfg.apiKey) return { ok: false, message: "尚未配置 API Key，请先在下方输入并点击保存" };
  let acc = "";
  await chatStream(
    { messages: [{ role: "user", content: "回复两个字：正常" }], temperature: 0.1 },
    (m) => {
      if (m.delta) acc += m.delta;
    }
  );
  return { ok: acc.length > 0, message: acc.trim().slice(0, 50) || "无响应" };
}

// D392：发音服务复用「AI 服务」里同一服务商已保存的 Key（Gemini / OpenAI）——只在主进程内读取，
// 永不经 IPC 下发渲染层；解不出 / 没存过返回空串（发音侧据此回落系统 TTS）。
async function getPresetKey(presetId) {
  const cfg = readConfig();
  const enc = cfg.keys && typeof cfg.keys[presetId] === "string" ? cfg.keys[presetId] : "";
  if (enc && (await keyVault.strength()) !== "none") {
    try {
      const k = await keyVault.decrypt(enc);
      if (k) return k;
    } catch { /* 回落内存 */ }
  }
  return sessionKeys.get(presetId) || "";
}

module.exports = { getAIConfig, setAIConfig, chatStream, testConnection, listModels, detectLocalRuntime, getPresetKey, PRESETS, thinkingParams, resolveThinking, warmUp };
