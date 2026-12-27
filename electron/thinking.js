// v49.279 / D452：各家「关闭思考 / 调思考强度」的写法（依据与出处见 docs/design/EXPLAIN-TYPES-D452.md §2.2）。
// 纯函数：只由服务地址与模型名决定请求参数，不读配置、不发请求。逐级尝试与记忆在 ai.js。
// 强度取值沿用界面「低 / 中 / 强」＝ low / high / max。

const EFFORTS = ["low", "high", "max"];
const EFFORT_OPENAI = { low: "low", high: "medium", max: "high" }; // 只有 low / medium / high 三档的服务
const EFFORT_BUDGET = { low: 2048, high: 8192, max: 24576 }; // 按 token 预算控制的服务；也是额外预留的输出额度
const DISABLED = { thinking: { type: "disabled" } };
const effort = (e) => ({ reasoning_effort: e });

const HOSTS = [
  ["openrouter", /(^|\.)openrouter\.ai$/],
  ["anthropic", /(^|\.)anthropic\.com$/],
  ["openai", /(^|\.)openai\.com$/],
  ["gemini", /(^|\.)googleapis\.com$/],
  ["grok", /(^|\.)(x\.ai|grok\.com)$/],
  ["glm", /(^|\.)(bigmodel\.cn|z\.ai)$/],
  ["deepseek", /(^|\.)deepseek\.com$/],
  ["kimi", /(^|\.)(moonshot\.(cn|ai)|kimi\.com)$/],
  ["dashscope", /(^|\.)aliyuncs\.com$/],
  ["siliconflow", /(^|\.)siliconflow\.(cn|com)$/],
  ["ark", /(^|\.)(volces\.com|volcengine\.com)$/],
  ["mimo", /(^|\.)(xiaomimimo\.com|mi\.com)$/]
];
/** 官方服务的代号；其余（网关、自建、本地）返回空串，Ollama 默认端口返回 ollama */
function hostOf(baseUrl) {
  let u;
  try { u = new URL(String(baseUrl || "")); } catch { return ""; }
  if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname) && u.port === "11434") return "ollama";
  const hit = HOSTS.find(([, re]) => re.test(u.hostname.toLowerCase()));
  return hit ? hit[0] : "";
}

/** 模型名 → 家族与版本。平台上常把 5.4 写成 5-4（后接日期时不误并） */
function modelOf(model) {
  const m = String(model || "").toLowerCase().split("/").pop().replace(/(\d)-(\d)(?!\d)/g, "$1.$2");
  const ver = (re) => { const x = re.exec(m); return x ? Number(x[1] || 0) : null; };
  let v;
  if (/claude/.test(m)) {
    const x = /(opus|sonnet|haiku|fable|mythos)-(\d+(?:\.\d+)?)/.exec(m);
    return { fam: "claude", tier: x ? x[1] : "", ver: x ? Number(x[2]) : ver(/claude-(\d+(?:\.\d+)?)/) || 0 };
  }
  if (/glm/.test(m)) return { fam: "glm", ver: ver(/glm-(\d+(?:\.\d+)?)/) || 0 };
  if (/deepseek/.test(m)) return { fam: "deepseek", ver: ver(/v(\d+(?:\.\d+)?)/) || 0, always: /-r1|reasoner/.test(m) };
  if (/qwen|qwq/.test(m)) return { fam: "qwen", ver: 0, always: /qwq/.test(m) };
  if (/kimi/.test(m)) return { fam: "kimi", ver: ver(/k(\d+(?:\.\d+)?)/) || 0, always: /-code/.test(m) };
  if (/gpt-oss/.test(m)) return { fam: "oss", ver: 0 };
  if ((v = ver(/gpt-(\d+(?:\.\d+)?)/)) !== null) return { fam: "gpt", ver: v };
  if (/^o[1-9]/.test(m)) return { fam: "o", ver: 0 };
  if (/gemini/.test(m)) return { fam: "gemini", ver: ver(/gemini-(\d+(?:\.\d+)?)/) || 0 };
  if (/grok/.test(m)) return { fam: "grok", ver: ver(/grok-(\d+(?:\.\d+)?)/) || 0 };
  if (/mimo/.test(m)) return { fam: "mimo", ver: 0 };
  if (/doubao|^ep-/.test(m)) return { fam: "doubao", ver: 0 };
  return { fam: "", ver: 0 };
}

/** 官方文档写明不能关闭思考、只能降到最低强度的模型 */
const mustThink = ({ fam, ver }) => (fam === "glm" && ver >= 5.3) || (fam === "kimi" && ver >= 3);
const claudeCanStop = ({ tier, ver }) => ver < 5 || (ver === 5 && (tier === "opus" || tier === "sonnet")) || (tier === "haiku" && ver <= 5.5);

/** 关闭思考的首选写法。min＝该写法本来就会少量思考，看到思考内容不算失败 */
function primaryOff(m, host) {
  const min = (params, wire = "chat") => ({ wire, params, min: true });
  const chat = (params) => ({ wire: "chat", params });
  if (host === "openrouter") return [chat({ reasoning: { effort: "none" } }), min({ reasoning: { effort: "minimal" } }), min({ reasoning: { effort: "low" } })];
  if (host === "ollama") return [chat(effort("none")), min(effort("low"))];
  if (m.fam === "claude") {
    const low = min({ output_config: { effort: "low" } }, "messages");
    if (m.tier === "sonnet" && m.ver === 5.5) return [{ wire: "messages", params: { thinking: { type: "between_tools" }, output_config: { effort: "low" } } }, low];
    return claudeCanStop(m) ? [{ wire: "messages", params: DISABLED }] : [low];
  }
  if (mustThink(m)) return [min(effort("low"))];
  if (host === "dashscope" || host === "siliconflow") return [chat({ enable_thinking: false }), chat(effort("none"))];
  if (host === "ark") return [chat(DISABLED), chat(effort("minimal"))];
  switch (m.fam) {
    case "gpt":
      if (m.ver >= 6) return [min(effort("low"))];
      if (m.ver > 5) return [chat(effort("none")), min(effort("low"))];
      return m.ver === 5 ? [min(effort("minimal")), min(effort("low"))] : []; // GPT-4 系不思考
    case "o":
    case "oss": return [min(effort("low"))];
    case "gemini": return m.ver >= 3 ? [min(effort("minimal")), min(effort("low"))] : [chat(effort("none")), min(effort("low"))];
    case "grok": return m.ver >= 4.5 ? [min(effort("low"))] : [chat(effort("none")), min(effort("low"))];
    case "glm":
    case "deepseek":
    case "kimi":
    case "doubao": return m.always ? [] : [chat(DISABLED)];
    case "qwen": return [chat({ enable_thinking: false })];
    case "mimo": return [chat(DISABLED), chat({ enable_thinking: false })];
    default: return [chat({ enable_thinking: false, ...DISABLED })];
  }
}

/**
 * 「关闭思考」依次要试的写法。官方服务只试文档写明的；网关 / 自建服务常收下参数却不理会，
 * 再试同地址的 /messages 与其他常见写法。最后一项 final＝不带任何思考参数。
 */
function offPlans(model, baseUrl) {
  const host = hostOf(baseUrl);
  const list = primaryOff(modelOf(model), host);
  if (!host) {
    const canStop = list.length === 0 || list.some((p) => !p.min);
    if (canStop) {
      list.push({ wire: "messages", params: DISABLED }, { wire: "chat", params: effort("none") }, { wire: "chat", params: DISABLED });
    }
    list.push({ wire: "chat", params: effort("low"), min: true });
  }
  const seen = new Set();
  const plans = [];
  for (const p of list) {
    const key = p.wire + JSON.stringify(p.params);
    if (seen.has(key)) continue;
    seen.add(key);
    const name = p.wire === "messages" && p.params === DISABLED ? "messages" : p.min ? "min-" + JSON.stringify(p.params) : "off-" + JSON.stringify(p.params);
    plans.push({ id: plans.length === 0 && p.wire === "chat" ? "primary" : name, ...p });
  }
  plans.push({ id: "final", wire: "chat", params: {}, min: true });
  return plans;
}

/** 开启思考并按强度调节。viaMessages＝该服务已证实只在 /messages 上认思考参数 */
function onPlan(model, baseUrl, level, viaMessages) {
  const host = hostOf(baseUrl);
  const m = modelOf(model);
  const e = EFFORTS.includes(level) ? level : "low";
  const three = effort(EFFORT_OPENAI[e]);
  const chat = (params) => ({ wire: "chat", params });
  if (m.fam === "claude" && host !== "openrouter") {
    return m.ver >= 4.6
      ? { wire: "messages", params: { thinking: { type: "adaptive" }, output_config: { effort: EFFORT_OPENAI[e] } } }
      : { wire: "messages", params: { thinking: { type: "enabled", budget_tokens: EFFORT_BUDGET[e] } } };
  }
  if (viaMessages) return { wire: "messages", params: { thinking: { type: "adaptive" }, output_config: { effort: e } } };
  if (host === "openrouter") return chat({ reasoning: { effort: EFFORT_OPENAI[e] } });
  if (host === "ollama") return chat(three);
  if (host === "siliconflow") return chat({ enable_thinking: true, thinking_budget: EFFORT_BUDGET[e] });
  if (host === "dashscope") return chat({ enable_thinking: true, ...(m.fam === "qwen" ? { thinking_budget: EFFORT_BUDGET[e] } : effort(e)) });
  if (m.fam === "kimi") return chat(m.ver >= 3 ? effort(e) : { thinking: { type: "enabled" } });
  if (m.fam === "glm") return chat({ thinking: { type: "enabled" }, ...(m.ver >= 5.2 ? effort(e) : {}) });
  if (host === "ark" || m.fam === "deepseek" || m.fam === "doubao") return chat({ thinking: { type: "enabled" }, ...effort(e) });
  if (m.fam === "gpt" && m.ver < 5) return chat({});
  if (["gpt", "o", "oss", "gemini"].includes(m.fam)) return chat(three);
  if (m.fam === "grok") return chat(effort(m.ver === 4.3 && e === "max" ? "medium" : EFFORT_OPENAI[e])); // 4.3 最高只到 medium
  if (m.fam === "qwen") return chat({ enable_thinking: true, thinking_budget: EFFORT_BUDGET[e] });
  if (m.fam === "mimo") return chat({ thinking: { type: "enabled" } });
  return chat({ enable_thinking: true, thinking: { type: "enabled" }, ...three });
}

/** 首选写法的参数（设置说明与单测用）；auto 不带参数 */
function thinkingParams(mode, level, model, baseUrl) {
  if (mode === "off") return offPlans(model, baseUrl)[0].params;
  return mode === "on" ? onPlan(model, baseUrl, level, false).params : {};
}

/** 官方服务上不接受自定温度的模型（其他地址先照发，被拒再去掉） */
function rejectsTemperature(model, baseUrl) {
  const host = hostOf(baseUrl);
  const m = modelOf(model);
  if (host === "anthropic") return m.ver >= 4.7;
  if (host === "openai") return m.fam === "o" || (m.fam === "gpt" && m.ver >= 5);
  return ["kimi", "dashscope", "ark"].includes(host) && m.fam === "kimi" && m.ver >= 3;
}
/** 官方服务上 max_tokens 已换名的 */
const wantsMaxCompletionTokens = (baseUrl) => hostOf(baseUrl) === "openai";

module.exports = { EFFORTS, EFFORT_OPENAI, EFFORT_BUDGET, hostOf, modelOf, offPlans, onPlan, thinkingParams, rejectsTemperature, wantsMaxCompletionTokens };
