// D464：Agent 任务与主进程的接线——模型调用、搜索服务配置（密钥只在主进程）、IPC。
"use strict";
const fs = require("fs");
const path = require("path");
const { createSearch } = require("./web");
const { createImageFinder } = require("./imageFinder");
const { research } = require("./research");

const PROVIDERS = ["brave", "tavily"];
/** 找图与查资料可否访问公开网页（默认可以，仅严格 false 为关） */
const webAccessOf = (settings) => settings?.app?.webAccess !== false;

/** 启动时清掉已退役的设置；原先关掉搜索兜底的，迁为不访问公开网页。返回是否有改动 */
function retireSettings(settings) {
  const app = settings?.app;
  if (!app || !("explainOutline" in app || "genuiImageSearch" in app)) return false;
  if (app.genuiImageSearch === false && app.webAccess === undefined) app.webAccess = false;
  delete app.explainOutline;
  delete app.genuiImageSearch;
  return true;
}

function createAgentService({ userData, fetch, chatStream, vault, getSettings, log }) {
  const file = path.join(userData, "lookup-config.json");
  const session = new Map(); // 系统加密不可用时，密钥只留在本次运行
  const read = () => { try { const c = JSON.parse(fs.readFileSync(file, "utf8")); return c && typeof c === "object" ? c : {}; } catch { return {}; } };
  const write = (c) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(c, null, 2)); fs.renameSync(`${file}.tmp`, file); };
  const providerOf = (c) => (PROVIDERS.includes(c.provider) ? c.provider : "");
  async function keyOf(provider) {
    if (session.has(provider)) return session.get(provider);
    const enc = read().keys?.[provider];
    try { return enc ? await vault.decrypt(enc) : ""; } catch { return ""; }
  }
  const webAccess = () => { try { return webAccessOf(getSettings()); } catch { return false; } };
  async function getSearch() {
    const provider = providerOf(read());
    return provider && webAccess() ? createSearch({ fetch, provider, key: await keyOf(provider) }) : null;
  }
  async function getConfig() {
    const c = read(), provider = providerOf(c);
    return { provider, hasKey: Object.fromEntries(PROVIDERS.map((p) => [p, session.has(p) || !!c.keys?.[p]])), ready: !!(await getSearch()), keyStorage: provider && session.has(provider) ? "session" : "secure" };
  }
  async function setConfig({ provider, key } = {}) {
    const c = read();
    if (provider !== undefined) c.provider = PROVIDERS.includes(provider) ? provider : "";
    if (typeof key === "string" && providerOf(c)) {
      const value = key.trim();
      c.keys = { ...c.keys };
      delete c.keys[c.provider];
      session.delete(c.provider);
      if (value) {
        if ((await vault.strength()) === "secure") c.keys[c.provider] = await vault.encrypt(value);
        else session.set(c.provider, value);
      }
    }
    write(c);
    return getConfig();
  }
  /** 一次模型调用；恒不思考 */
  async function complete({ messages, tools, signal }) {
    let text = "";
    const meta = await chatStream({ messages, tools, temperature: 0.1, abortSignal: signal, feature: "route" }, (m) => { if (m.delta) text += m.delta; });
    return { text, toolCalls: meta?.toolCalls || [] };
  }
  return {
    getConfig, setConfig,
    findImage: createImageFinder({ fetch, complete, getSearch, webAccess, log }),
    async test() {
      const search = await getSearch();
      if (!search) return { ok: false, error: webAccess() ? "还没有填写密钥" : "没有开启访问公开网页" };
      try { return (await search.web("Wikipedia")).length ? { ok: true } : { ok: false, error: "没有返回结果" }; } catch (err) { return { ok: false, error: err.message }; }
    },
    async research(input, signal) {
      const query = typeof input?.query === "string" ? input.query.trim() : "";
      const search = query && (await getSearch());
      if (!search) return null;
      return research({ query, goal: String(input.goal || "").slice(0, 200), outLang: String(input.outLang || "").slice(0, 20) }, { fetch, complete, search, signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]) });
    }
  };
}

function registerAgentIpc(ipcMain, service) {
  const running = new Map();
  ipcMain.handle("lookup:getConfig", () => service.getConfig());
  ipcMain.handle("lookup:setConfig", (_e, patch) => service.setConfig(patch || {}));
  ipcMain.handle("lookup:test", () => service.test());
  ipcMain.handle("lookup:research", async (_e, id, input) => {
    const controller = new AbortController();
    running.set(String(id), controller);
    try { return await service.research(input, controller.signal); } catch { return null; } finally { running.delete(String(id)); }
  });
  ipcMain.on("lookup:abort", (_e, id) => running.get(String(id))?.abort());
}
module.exports = { createAgentService, registerAgentIpc, retireSettings, webAccessOf };
