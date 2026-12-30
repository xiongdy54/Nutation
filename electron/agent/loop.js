// D464：Agent 内核——模型决定 → 调用工具 → 看结果 → 继续或结束。不含任何业务：工具与提示词都由任务提供。
"use strict";

/**
 * @typedef {{ name: string, description: string, parameters: object, run: (args: object, ctx: { signal: AbortSignal }) => Promise<any> }} Tool
 * 工具返回 { final: 值 } 即结束；返回其他值会转成文字交回模型；抛错时模型看到错误说明，可以换一种做法。
 */

const RESULT_MAX = 6000;
const text = (v) => (typeof v === "string" ? v : JSON.stringify(v)).slice(0, RESULT_MAX);

/**
 * @param {{ complete: (req: { messages: object[], tools: object[], signal: AbortSignal }) => Promise<{ text: string, toolCalls: { id: string, name: string, arguments: string }[] }>,
 *   system: string, user: string, tools: Tool[], maxSteps?: number, timeoutMs?: number, signal?: AbortSignal,
 *   beforeTool?: (name: string, args: object) => string | void | Promise<string | void>, onEvent?: (e: object) => void }} o
 *   beforeTool 返回字符串＝拒绝这次调用并把原因告诉模型
 * @returns {Promise<{ status: "done" | "text" | "limit", value?: any, text?: string, steps: number }>}
 */
async function runAgent(o) {
  const signal = AbortSignal.any([AbortSignal.timeout(o.timeoutMs ?? 40000), ...(o.signal ? [o.signal] : [])]);
  const byName = new Map(o.tools.map((t) => [t.name, t]));
  const tools = o.tools.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));
  const messages = [{ role: "system", content: o.system }, { role: "user", content: o.user }];
  const maxSteps = o.maxSteps ?? 6;
  for (let step = 1; step <= maxSteps; step++) {
    signal.throwIfAborted();
    const reply = await o.complete({ messages, tools, signal });
    if (!reply.toolCalls.length) return { status: "text", text: reply.text, steps: step };
    messages.push({ role: "assistant", content: reply.text || null, tool_calls: reply.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments || "{}" } })) });
    const results = await Promise.all(reply.toolCalls.map(async (call) => {
      const tool = byName.get(call.name);
      try {
        if (!tool) throw new Error(`没有名为 ${call.name} 的工具`);
        let args;
        try { args = JSON.parse(call.arguments || "{}"); } catch { throw new Error("参数不是合法的 JSON"); }
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("参数必须是对象");
        const denied = await o.beforeTool?.(call.name, args);
        if (denied) throw new Error(denied);
        const value = await tool.run(args, { signal });
        o.onEvent?.({ type: "tool", name: call.name, ok: true });
        return { call, value };
      } catch (err) {
        if (signal.aborted) throw err;
        o.onEvent?.({ type: "tool", name: call.name, ok: false });
        return { call, value: `失败：${err?.message || err}` };
      }
    }));
    const done = results.find((r) => r.value && typeof r.value === "object" && "final" in r.value);
    if (done) return { status: "done", value: done.value.final, steps: step };
    for (const r of results) messages.push({ role: "tool", tool_call_id: r.call.id, content: text(r.value) });
  }
  return { status: "limit", steps: maxSteps };
}

module.exports = { runAgent };
