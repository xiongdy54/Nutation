const { app, BrowserWindow, ipcMain, Menu, dialog, protocol, net, shell, nativeTheme, session, powerMonitor } = require("electron");
const path = require("path");
const fs = require("fs");
// D239：开发服务器地址唯一来源（--dev-server=<url> / NUTATION_DEV_SERVER_URL / 默认 5173）+ 开发模式 watchdog
const devServer = require("./devServer");

// C-24：Wayland 下无法程序化定位/改尺寸窗口（BrowserWindow 文档），结构图谱与捕获窗口依赖这些能力 → 默认走 XWayland。
// 设置环境变量 NUTATION_WAYLAND=1 可强制原生 Wayland（仅用于测试）。
// （Electron 38 起 --ozone-platform 默认 auto——Wayland 会话下默认即原生 Wayland，故须显式压回 x11。）
if (process.platform === "linux" && process.env.NUTATION_WAYLAND !== "1" &&
    !process.argv.some((a) => a.startsWith("--ozone-platform"))) {
  app.commandLine.appendSwitch("ozone-platform", "x11");
}

// 测试隔离开关（仅 e2e/GUI 脚本设置 env 时生效）：词典导入/删除会写主库 dict_sources，
// e2e 若共用真实 userData 会误删用户已装词典（2026-09-14 实测教训）——spawn 时传临时目录。
// v34（M12 实测补记）：本块必须在 require("./db") **之前**——C-40a 前 settingsStore 在模块加载时
// 固化 SETTINGS_FILE=app.getPath("userData")，晚于 setPath 会让 db 侧读默认目录的
// settings.json、main 侧写隔离目录（M12 GUI「设置已写入但队列无响应」的根因：两侧 settings 分叉）。
// C-40a 起路径惰性化，两侧都读当前 userData，分叉根因消除；本块先后约束保留（appLog 目录等
// 仍要求 setPath 先行）。
if (process.env.M7_TEST_USERDATA) {
  app.setPath("userData", path.resolve(process.env.M7_TEST_USERDATA));
}

// C-11（D-02 已答复）：冻结发布身份——数据目录由这里固定，与 productName 解耦。
// 打包版 = <appData>/Nutation，开发版 = <appData>/Nutation-dev；测试一律经
// NUTATION_USER_DATA / M7_TEST_USERDATA 指向临时目录（命中即跳过迁移，绝不碰真实数据）。
// 旧目录 incremental-reading-dev 首次启动改名迁移；改名失败（文件被占用/跨盘/权限）
// 继续用旧目录——绝不新建空目录造成「数据消失」。
const NUTATION_APP_ID = "io.github.xiongdy54.nutation";
(function pinUserData() {
  if (process.env.M7_TEST_USERDATA) return; // 上方 M7 块已 setPath；测试隔离不做旧目录迁移
  if (process.env.NUTATION_USER_DATA) {
    app.setPath("userData", path.resolve(process.env.NUTATION_USER_DATA));
    return;
  }
  const { resolveUserData } = require("./userData");
  const r = resolveUserData({ appData: app.getPath("appData"), isPackaged: app.isPackaged });
  if (r.error) {
    console.error("[pinUserData] 旧数据目录迁移失败，继续使用旧目录：", r.error && r.error.message);
  }
  app.setPath("userData", r.dir);
})();

// v49.171（D341）：无障碍支持默认关闭——必须在 app ready 之前、userData 定格之后（要读 settings.json）。
// 外部无障碍客户端持续查询无障碍树会在主进程 UI 线程上阻塞 100–330 ms/次，阅读滚动卡顿；见 electron/accessibilitySupport.js。
require("./accessibilitySupport").applyAccessibilitySwitch(app.commandLine, () => require("./settingsStore").readSettings());

// v49.14（D187）：系统通知身份——Windows 通知署名按 AUMID（AppUserModelId）解析，无快捷方式可解析时
// 回落显示 AUMID 原文。C-11 起与 appId 统一（通知归属、任务栏固定图标依赖二者一致）。
app.setAppUserModelId(NUTATION_APP_ID);

// v48.23（D61 §6.8-11）：多段选择的纯函数内核（唯一实现面，见 electron/annotationRange.js 头注）。
// 主进程用它装配 spans 载荷（extracts:spanSet 与 db.createExtract 同一模块）。
const annotationRange = require("./annotationRange");
// C-08：bookasset:// 路径解析（纯函数，越界/非法 id 返回 null）
const { resolveBookassetPath } = require("./bookassetPath");
const bookFiles = require("./bookFiles"); // D457
const { readMobiCover } = require("./ebookCover");
const { localizeMedia } = require("./importMedia"); // D458
const assetRemote = require("./assetRemote");
// C-09：权限请求默认拒绝（仅剪贴板写入放行），创建任何窗口前安装
const { installPermissionHandlers } = require("./permissions");
// C-28（D-09）：关闭窗口收托盘的取值归一（显式 true/false 尊重；未设置按平台默认，linux 关）
const { closeToTrayEnabled } = require("./closeToTray");
// D248（v49.77）：用户行为数据基础设施（BDI）门面——纯本地 behavior.db，独立连接；失败只停用自身。
const behavior = require("./behavior");
const behaviorRoles = require("./behavior/roles");
const behaviorPolicy = require("./behavior/policy");
// D248（T4）：IPC tap 必须在任何业务 ipcMain.handle/on 注册之前安装（§7.1；排除 behavior:*，未登记通道透传）。
require("./behavior/ipcTap").install(ipcMain, behavior.emit);

// v36（M8-A，§6.5/D34）：**进程级单实例**——全局快捷键必须只有唯一宿主（第二个进程抢不到注册，
// 且会各开一份 better-sqlite3 连接、双写同一库文件互相覆盖落盘）。第二次启动聚焦已有窗口后退出。
let mainWindow = null;
// D123：真正退出标记（before-quit 置位）——关闭主窗口默认收进托盘，只有它为 true 才放行销毁
let appQuitting = false;
let trayHinted = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
  // D-TEST-24/25：这里必须**立即返回**。原来只调 app.quit() 就往下走，
  // 于是第二个实例仍然会走完整启动流程（initDb 会打开同一份库文件做迁移/落盘），
  // 实测 12 次里有 3 次改动了在线实例的库文件——覆盖式写，等于静默吞掉对方的数据。
  return;
} else {
  app.on("second-instance", () => {
    // D123：只认主窗口（隐藏的快速记录/制卡台窗口也在 getAllWindows 里，不能拿来聚焦）；已销毁则重建
    if (!mainWindow || mainWindow.isDestroyed()) {
      if (app.isReady()) createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

// v48.75（D119，设计 docs/design/APP-LOGGING-D119.md）：应用日志——单实例锁之后、其余 require
// 之前尽早初始化（后续模块加载期的异常也落日志；目录在 userData 下，必须在 M7_TEST_USERDATA
// setPath 之后取路径）。第二实例不初始化（立即退出，避免重复启动在日志留噪音行）。
const appLog = require("./appLog");
appLog.init({
  dir: path.join(app.getPath("userData"), "logs"),
  version: app.getVersion(),
  platform: `${process.platform}/${process.arch}`,
  electronVersion: process.versions.electron,
  nodeVersion: process.versions.node,
  packaged: app.isPackaged
});
// 进程级异常捕获（v48.75 审查修订，D119 §6 两阶段崩溃语义）：
// - 启动期（!app.isReady()）：同步异常会中止本模块顶层（后续业务 require / whenReady 注册
//   全部跳过）→ 半初始化进程无 IPC、无用户现场可保——落日志后 app.exit(1)，不留僵尸。
// - 就绪后：**继续运行保现场**（有意抑制 Node 默认退出——桌面应用工作现场优先，
//   electron-log 同惯例；业务级错误由各 IPC handler 既有 try/catch 防线兜底）。
// - unhandledRejection 一律只记录不退出（异步拒绝不中止初始化流程，误杀风险大于收益）。
process.on("uncaughtException", (err) => {
  appLog.logError("main", err, { event: "uncaughtException" });
  if (!app.isReady()) app.exit(1);
});
process.on("unhandledRejection", (reason) => {
  appLog.logError("main", reason instanceof Error ? reason : String(reason), { event: "unhandledRejection" });
});
// 测试钩子（仅测试设置 env 时生效，M7_TEST_USERDATA 同例）：模拟模块加载期同步崩溃，
// 供 tests/applog.test.cjs 验证「启动期异常 → 落日志 + app.exit(1) 不僵尸」。必须位于
// 上方 uncaughtException 注册之后（否则无人捕获）。
if (process.env.M7_APPLOG_STARTUP_CRASH) {
  throw new Error(`M7_APPLOG_STARTUP_CRASH: ${process.env.M7_APPLOG_STARTUP_CRASH}`);
}
// 渲染层错误转发（fire-and-forget on 通道：报告失败不触发新错误）；openFolder 目录不存在先建。
ipcMain.on("logs:rendererError", (_e, payload) => {
  try {
    appLog.logRendererError(payload);
  } catch {
    /* 静默：日志通道永不外溢 */
  }
});
// C-09：CSP 拒绝兜底日志——EPUB 在 blob: iframe 内被拦的脚本，securitypolicyviolation 不冒泡到父文档
// （实测），只在 Chromium console 里可见，故从 webContents 的 console-message 统一落盘。
// C-24：Electron 35 起 console-message 的位置参数（level/message/line/sourceId）已弃用，改从
// 事件对象取（`{ level, message, lineNumber, sourceId, frame }`，level 为字符串）；45 上旧形态仍
// 可用但按文档迁移，防后续版本移除时 CSP 兜底日志静默失效。
app.on("web-contents-created", (_event, contents) => {
  contents.on("console-message", (event) => {
    const message = event.message;
    if (!/Content Security Policy/i.test(message)) return;
    if (/Electron Security Warning/.test(message)) return; // 无 CSP 时的开发期警告，不是违规记录
    try {
      appLog.log("WARN", "csp", `[CSP] ${message}`);
    } catch {
      /* 日志失败不影响业务 */
    }
  });
});
ipcMain.handle("logs:openFolder", () => {
  appLog.ensureDir();
  return shell.openPath(appLog.getLogDir()).then((msg) => msg === "");
});

const {
  initDb,
  listItems,
  createFromPaste,
  createFromEpub,
  deleteItem,
  getDocument,
  getItemIdByDocumentId,
  updateProgress,
  createExtract,
  listDueExtracts,
  listAllExtracts,
  getExtract,
  getExtractChain,
  postponeExtract,
  // v48.22（D58）：摘录调度内核（写 API + 引擎切换 + 派生用量 + 跨类撤销）
  postponeExtractDays,
  advanceExtract,
  updateExtract,
  setExtractPriority,
  setExtractStatus,
  deleteExtract,
  batchExtractOps,
  batchCardOps,
  // v48.60（D101）：标签写入与词表（§4.1）
  setCardTags,
  listCardTags,
  switchExtractEngine,
  setLibraryItemPriority,
  getDailyUsage,
  getLimitsState,
  validateLimits,
  // v48.23（D61 §6.8-11）：多段选择修饰键的写侧归一（取值域封闭，非法值不落盘）
  normalizeMultiSelectKey,
  normalizeAnnotateForm,
  normalizeAnnotationFilter,
  normalizeAnnotateCustomEnabled,
  normalizeAnnotatePalette,
  computeSessionQueue,
  computeCardCounts,
  readAiRerank,
  saveAiRerank,
  getActiveExtractEngine,
  undoLast,
  getUndoInfo,
  getLastUndoableReview,
  undoLastReview,
  createCard,
  updateCard,
  getCard,
  listDueCards,
  computeTodayQueue,
  listAllCards,
  deleteCard,
  saveReview,
  saveSkip,
  addReadingEvent,
  getStatsOverview,
  getStatsTimeline,
  setCardSuspended,
  updateCardLeech,
  resolveLeech,
  listLeechCards,
  addCardIssue,
  addCardIssues,
  listCardIssues,
  resolveCardIssue,
  createAIGenBatch,
  setAIGenBatchStatus,
  getPromptTemplate,
  listPromptTemplates,
  findSimilarCards
} = require("./db");
const { getAIConfig, setAIConfig, chatStream, testConnection, listModels, detectLocalRuntime, warmUp } = require("./ai");
// v48.22（D58 / E1）：AI 重排的本地裁决与指纹（与 db 侧同一份实现）
const { rankWithAI, rerankFingerprint } = require("./aiNextExtract");
const dbModule = require("./db");
const optimizer = require("./optimizer");
const backup = require("./backup");
// C-39（审计，GUIDE v49.42 / D213）：导出到 Anki Phase 1——纯函数模块，不 require electron
const ankiExport = require("./ankiExport");
// C-38c（审计）：本机设备 ID（device.json，不进备份、不随恢复覆盖）——备份 meta 与恢复确认提示用
const { getDeviceId } = require("./deviceId");
// v45（M14-UM1，D39）：用户记忆——文件树真源（memoryStore）+ 整理编排（memoryTidy，AI 调用经
// memoryChat 包装 chatStream；提示词文本只来自播种模板 user-memory，主进程不写提示词正文）
const memoryStore = require("./memoryStore");
const memoryTidy = require("./memoryTidy");
const memoryRetrieve = require("./memoryRetrieve");
const mindmapEngine = require("./mindmapEngine");
const dictStore = require("./dictStore");
const quickCapture = require("./quickCapture");
// D123：独立制卡台窗口与系统托盘（见 docs/design/CARD-WORKBENCH-D123.md）
const workbenchWindow = require("./workbenchWindow");
const dictWindow = require("./dictWindow"); // D456：查词小窗
// v48.89（D132，设计 docs/design/PLUGIN-SYSTEM-D132.md）：插件/主题宿主——惰性扫描（启动主流程
// 不触碰插件目录，§4.7），对 <userData>/plugins/ 零写入（§4.6）；IPC 四通道 + plugins:changed 广播在其内注册
const pluginHost = require("./pluginHost");
const screenCapture = require("./screenCapture");
// v49.6（D180）：软件更新——electron-updater GitHub Releases provider；IPC 四通道与事件推送在其内注册
const updater = require("./updater");
const tray = require("./tray");
// v49.8（D182）：主进程界面语言（托盘/系统对话框文案）；语言真源 = settings.json app.language
const mainI18n = require("./i18n");
const { journalDateOf } = require("./journalTime");
const {
  wordToMarkdown,
  docxAuthor,
  decodeTextBytes,
  txtToMarkdown,
  markdownFromText,
  titleFromFilename,
  pdfToMarkdown
} = require("./importers");

protocol.registerSchemesAsPrivileged([
  // corsEnabled：图片制卡要在页面里 fetch 正文图片的字节（D458）；配合 serveFile 的允许跨源响应头
  { scheme: "bookasset", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: "nuiimg", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // D392：云端 TTS 音频缓存（只读 userData/cache/tts，文件名＝内容哈希）
  { scheme: "nuitts", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  // D438：MDict 随包的图片与发音
  { scheme: "nuidict", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  // M6-2 修订（v28）：pdf.js 的 cMap/标准字体资源——file:// 页面里 fetch file:// 会被 Chromium 拦截
  // （导致字形数据加载失败→白轮廓无文字+重试风暴），走特权协议供渲染进程与 worker fetch
  // 扫描页的 JPX/JBIG2 WASM 与 fallback decoder 由 PDF.js 通过 pdfres 从阅读页加载；
  // Electron 45 要求显式 corsEnabled 才允许 file:// / dev server 页面跨协议读取这些资源。
  { scheme: "pdfres", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

// C-15：settings.json 读写唯一实现（主进程 IPC 与 db / 优化器 / 插件共用；默认形状 { app, theme }）。
// 必须位于 pinUserData() 之后——C-40a 起 SETTINGS_FILE 惰性解析，但此处的解构即首次读取（ getter
// 求值定格），仍晚于 setPath；initDb 显式注入 dataDir 时 configure 同值覆盖。
const { SETTINGS_FILE, readSettings, writeSettings } = require("./settingsStore");

// D464：找图与查资料的 Agent；先清掉已退役的设置键
const { createAgentService, registerAgentIpc, retireSettings } = require("./agent");
try { const s = readSettings(); if (retireSettings(s)) writeSettings(s); } catch { /* 清理失败不阻塞启动 */ }
const netFetch = require("./agent/netFetch").createNetFetch(net);
const agentService = createAgentService({
  userData: app.getPath("userData"),
  fetch: netFetch,
  chatStream: (req, send) => require("./ai").chatStream(req, send),
  vault: require("./keyVault"),
  getSettings: readSettings
});
registerAgentIpc(ipcMain, agentService);

const { createGenuiImage, readCachedImage } = require("./genuiImage");
const genuiImage = createGenuiImage({
  userData: app.getPath("userData"),
  version: app.getVersion(),
  fetch: netFetch,
  getSettings: readSettings,
  atlasResolve: input => input.qid ? require("./personName").personImageNode(input.qid) : require("./genuiImageCandidates").resolveImageNode(input),
  find: agentService.findImage,
});

ipcMain.handle("genui:imageResolve", (_e, input) => genuiImage.resolve(input || {}));
ipcMain.handle("genui:imageToAsset", (_e, input) => genuiImage.toAsset(input || {}, dbModule.createAssetForItem));
ipcMain.handle("genui:imageDataUrl", (_e, src) => genuiImage.dataUrl(src));
ipcMain.handle("genui:imageClearCache", () => genuiImage.clearCache());

// D392：发音（云端 TTS + 系统 TTS 兜底）。Key 只在主进程；渲染层拿到的是 nuitts:// 缓存地址。
const { createTtsService } = require("./ttsService");
const tts = createTtsService({
  userData: app.getPath("userData"),
  fetch: (url, init) => net.fetch(url, init),
  vault: require("./keyVault"),
  aiPresetKey: (preset) => require("./ai").getPresetKey(preset)
});
ipcMain.handle("tts:getConfig", () => tts.getConfig());
ipcMain.handle("tts:setConfig", (_e, partial) => tts.setConfig(partial || {}));
ipcMain.handle("tts:synthesize", (_e, input, opts) =>
  tts.synthesize(input || {}, { cacheOnly: !!(opts && opts.cacheOnly), regenerate: !!(opts && opts.regenerate) && !(opts && opts.cacheOnly) })
);
// 重新生成发音：把全库对旧固化音频的引用改指新资产（卡片 / 摘录 / 批注 / 日记；旧资产文件保留）
ipcMain.handle("tts:replaceAsset", (_e, input) => {
  try {
    return { ok: true, ...dbModule.replaceAssetReference(input && input.from, input && input.to) };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
});
ipcMain.handle("tts:pin", (_e, input) => tts.pin(input || {}, dbModule.createAssetForItem));
ipcMain.handle("tts:test", (_e, provider) => tts.test(typeof provider === "string" ? provider : undefined));
ipcMain.handle("tts:discover", (_e, provider) => tts.discover(typeof provider === "string" ? provider : ""));
ipcMain.handle("tts:listModels", (_e, provider) => tts.listModels(typeof provider === "string" ? provider : ""));
ipcMain.handle("tts:listVoices", (_e, provider) => tts.listVoices(typeof provider === "string" ? provider : ""));
ipcMain.handle("tts:clearCache", () => tts.clearCache());
ipcMain.handle("tts:stats", () => tts.stats());
app.on("before-quit", () => tts.flushIndex());

ipcMain.handle("settings:get", (_e, scope, key) => {
  const all = readSettings();
  if (key === undefined) return all[scope] ?? {};
  return all[scope]?.[key];
});

ipcMain.handle("settings:set", (_e, scope, key, value) => {
  // v48.22（D58 §6.8-5）：每日上限的**硬边界**在主进程侧兜底——渲染层校验只负责即时提示，
  // 这里拒绝违规写入（否则绕过 UI 就能把「复习上限 < 新上限×5」落盘，积压立刻发生）
  if (scope === "app" && key === "limits") {
    const verdict = validateLimits(value || {});
    if (!verdict.ok) {
      const err = new Error(verdict.errors.join("；"));
      err.errors = verdict.errors;
      throw err;
    }
  }
  // v48.23（D61 §6.8-11）：多段选择修饰键取值域封闭（Ctrl/Alt/Shift/Meta），非法写入就地归一
  if (scope === "app" && key === "multiSelectKey") value = normalizeMultiSelectKey(value);
  // 批 4（规格 §9.2）：批注设置键同样在写侧归一（枚举回落默认 / 色板净化去重限 8）
  // D266：annotateMode 退役（点色恒为高亮，摘录改为浮条内独立动作）；标记形式保留 annotateForm
  if (scope === "app" && key === "annotateForm") value = normalizeAnnotateForm(value);
  if (scope === "app" && key === "annotationFilter") value = normalizeAnnotationFilter(value);
  if (scope === "app" && key === "annotateCustomEnabled") value = normalizeAnnotateCustomEnabled(value);
  if (scope === "app" && key === "annotatePalette") value = normalizeAnnotatePalette(value);
  // D95（设计稿 §E/§F.2 + §K 第二轮）：摘录卡编辑器/字号键 + 阅读器动作组键写侧归一——
  // 语义与渲染层读侧（src/lib/extractCardSettings.ts、src/lib/selectionBarSettings.ts）一致
  if (scope === "app" && key === "extractEditorToolbar") value = value === true;
  if (scope === "app" && key === "extractEditorToolbarFloat") value = value === true;
  if (scope === "app" && key === "extractEditorToolbarTop") value = value === true;
  // D122/D266：选区浮条动作呈现（text 默认 / icon）；与 src/lib/selectionBarSettings.ts 同规
  if (scope === "app" && key === "selectionBarStyle") value = value === "icon" ? "icon" : "text";
  // D270：制卡台放置位置写侧归一退役（底部放置取消、键无读取方；旧库值原样留存但不再生效）。
  //「关闭窗口收进托盘」取值归一走 closeToTrayEnabled（C-28 / D-09：显式 true/false 尊重，
  // 未设置按平台默认——win/mac 开、linux 关）
  if (scope === "app" && key === "closeToTray") value = closeToTrayEnabled(value);
  // D180：自动检查更新开关（默认开，仅显式 false 为关；closeToTray 自 v49.37 / D208 起改 closeToTrayEnabled 平台默认，两键不再同口径）
  if (scope === "app" && key === "updateAutoCheck") value = value !== false;
  // v49.171（D341）：无障碍支持开关（默认关，仅严格 true 为开；重启后生效）
  if (scope === "app" && key === "accessibilitySupport") value = require("./accessibilitySupport").accessibilitySupportEnabled(value);
  // v49.8（D182）：界面语言写侧归一（enum 四值，非法回落 zh-CN；与渲染层 normalizeLocale 同规）
  if (scope === "app" && key === "language") value = mainI18n.normalizeLanguage(value);
  // D248（T12）：app.behavior 三键写侧归一（保留期枚举 / 两开关严格布尔），并即时应用到运行时
  if (scope === "app" && key === "behavior") value = behaviorPolicy.normalizeBehavior(value);
  if (scope === "app" && key === "extractFaceFontFollow") value = value === true;
  if (scope === "app" && key === "extractFaceFontSize") {
    const n = Math.round(Number(value));
    value = Number.isFinite(n) && n >= 10 && n <= 40 ? n : 17;
  }
  if (scope === "app" && key === "extractFaceFontFamily") value = typeof value === "string" ? value.trim() : "";
  // v48.61（D104，§7.4）：卡面信息密度三开关写侧归一——仅严格 true 为真、其余回落 true（默认全开），
  // 与渲染层读侧（src/lib/cardFaceExtras.ts normalizeCardFaceExtras）同规
  // v48.63（D107，§7.4）：标签功能总开关写侧归一——仅严格 false 为关，其余（含缺失/非法）回落开
  if (scope === "app" && key === "tagsEnabled") value = value !== false;
  // v49.132 / D299：追问中自动识别制卡意图（默认开，仅严格 false 为关；与 src/lib/genuiSettings.ts 读侧同规）
  if (scope === "app" && key === "genuiAutoCards") value = value !== false;
  if (scope === "app" && (key === "genuiImages" || key === "webAccess")) value = value !== false;
  if (scope === "app" && key === "genuiImageRelay") value = require("./genuiImageSources").normalizeImageRelay(value);
  if (scope === "app" && key === "cardFaceExtras") {
    const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    value = {
      mnemonic: src.mnemonic === false ? false : true,
      example: src.example === false ? false : true,
      sourceRef: src.sourceRef === false ? false : true
    };
  }
  // v48.85（D129，§7.4）：成长反馈总开关写侧归一——对象 {enabled}，仅严格 false 为关
  //（含手改文件把整个值写成布尔 false 的形态），其余（含缺失/非法/非对象）回落开；
  // 与渲染层读侧（src/lib/growthSettings.ts normalizeGrowthFeedback）同规。
  // 对象键逐字面量（D82 教训 / 设计稿 R7：勿用变量间接，防 F18 扫描器误报；子键不单列 DOC_KEYS）
  if (scope === "app" && key === "growthFeedback") {
    const off = value === false ||
      (value !== null && typeof value === "object" && !Array.isArray(value) && value.enabled === false);
    value = { enabled: !off };
  }
  // D192（材料导图 v2，§5.5）：三个新键逐字面量归一（对象键勿用变量间接，防 F18 扫描器误报）
  if (scope === "app" && key === "mindmapModel") value = typeof value === "string" ? value.trim() : "";
  if (scope === "app" && key === "mindmapExplainAuto") value = value === true;
  if (scope === "app" && key === "mindmapPrefetch") {
    const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const lim = Math.floor(Number(src.dailyLimit));
    value = {
      enabled: src.enabled === false ? false : true,
      dailyLimit: Number.isFinite(lim) && lim >= 0 ? lim : 30
    };
  }
  // D234（v49.63）：写 app.learner 前记下母语生效值指纹，写后比对——变了就后台补一轮学习索引刷新，
  // stepLex 据 lm_meta 指纹清空旧母语下建的词项并按新母语重建（改母语即生效，不等 STALE_MS 过期）
  const nativeFpBefore = scope === "app" && key === "learner" ? learnerRefresh.currentNativeFingerprint() : null;
  const all = readSettings();
  if (!all[scope]) all[scope] = {};
  all[scope][key] = value;
  writeSettings(all);
  if (scope === "app" && key === "updateAutoCheck") {
    try {
      updater.onSettingChanged(key, value);
    } catch {
      /* 更新器尚未初始化或已停止时不影响设置本身 */
    }
  }
  if (scope === "app" && key === "behavior") {
    try { behavior.setBehaviorConfig(value); } catch { /* BDI 失败不影响设置本身 */ }
  }
  if (nativeFpBefore !== null && learnerRefresh.currentNativeFingerprint() !== nativeFpBefore) learnerRefresh.requestNativeRebuild();
  // C-31：设置变更广播——独立窗口（lens / 制卡台 / 捕获）开着时即时跟随换肤 / 动效 / 强调色，
  // 不再只靠「每次呼出重读」。单向推送（非 invoke 通道，不计入 IPC 注册清单，先例＝D123 / D180 / D197；
  // 事件名与载荷形状见此：`settings:changed`，载荷 `{ scope, key }`，发送给除发起写入之外的所有窗口；
  // 渲染层订阅 = window.settingsAPI.onChanged，外观过滤规则见 src/skins/runtime/readAppearance.ts）。
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w.webContents !== _e.sender) w.webContents.send("settings:changed", { scope, key });
  }
  // v49.8（D182）：界面语言落盘后同步主进程 i18n 状态并就地重建托盘菜单（零新增 IPC）
  if (scope === "app" && key === "language") {
    mainI18n.onLanguageWritten(value);
    tray.rebuild();
    quickCapture.retitle(); // 审计 F-13：已创建的单例窗口标题随语言更新
    workbenchWindow.retitle();
    dictWindow.retitle();
  }
  // v36（M8-A）：全局快捷键组改动即时生效（重注册；被占用等失败经 shortcuts:status 在设置页可见）
  if (scope === "app" && key === "globalShortcuts") {
    try {
      quickCapture.applyGlobalShortcuts();
      dictWindow.warm();
    } catch (err) {
      console.error("[quickCapture] 重新注册全局快捷键失败：", err);
    }
  }
  return true;
});

ipcMain.on("win:minimize", (e) => {
  BrowserWindow.fromWebContents(e.sender)?.minimize();
});

ipcMain.on("win:maximize", (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});

ipcMain.on("win:close", (e) => {
  BrowserWindow.fromWebContents(e.sender)?.close();
});

// ---------- D123：独立制卡台窗口 ----------
ipcMain.handle("win:workbench", (_e, action) => workbenchWindow.control(String(action || "toggle")));
// v49.95（D261）：图片挖空编辑器宽幅——独立制卡台展开 / 收回（仅本窗口渲染进程可请求）
// 动画结束（窗口到位）才 resolve：渲染层据此决定何时淡入 / 解除内容钉位（D261）
ipcMain.handle("win:workbenchResize", async (e, mode, animate) => {
  const ok = workbenchWindow.resize(String(mode || "restore"), animate !== false, e.sender);
  await workbenchWindow.whenResizeIdle();
  return ok;
});
ipcMain.handle("win:workbenchTakeExplain", (e) => workbenchWindow.takeExplain(e.sender));
// 独立窗口建卡后：转告主窗口各页刷新（两个渲染进程的 eventBus 互不相通）
ipcMain.on("win:cardsChanged", (e) => {
  if (mainWindow && !mainWindow.isDestroyed() && e.sender !== mainWindow.webContents) {
    mainWindow.webContents.send("win:cardsRefresh");
  }
});

// C-24（Electron 45）：渲染层挂载显著变快——书架首帧的 library:list 会抢在 initDb 的
// addColumnIfMissing("library_items","author")（db.js D121 段）之前到达（v10.2「先建窗、库并行」
// 的时序窗口；Electron 31 上渲染层从未赢过这场赛跑，45 上新库首启稳定复现
// `no such column: li.author` → 空书架）。library:list 与 mindmap:pendingRuns（首帧图谱面板
// 就会问「有无未完成运行」，新库的 material_map_runs 表也由 initDb 建）都在挂载期到达，
// 在此统一加 ready 闸：initDb 成功后放行；
// DB_TOO_NEW / initDb 抛错路径应用随即退出（whenReady 上抛），闸不解析无副作用。
let resolveDbReadyGate;
const dbReadyGate = new Promise((r) => { resolveDbReadyGate = r; });

// ---------- D248（T5）：BDI 采集桥（behavior:* 由 ipcTap 排除，不经 tap） ----------
// 角色按 sender 的真实顶层页面 URL 判定；渲染层自报的 src/角色一律不采信（V1-8）。
function behaviorRoleOf(e) {
  try {
    const frame = e.senderFrame;
    if (!frame || frame !== e.sender.mainFrame) return null; // 只认顶层帧
    return behaviorRoles.roleFromUrl(frame.url);
  } catch {
    return null;
  }
}
ipcMain.on("behavior:batch", (e, payload) => {
  const role = behaviorRoleOf(e);
  if (!role || !behaviorRoles.canCall(role, "batch")) return;
  behavior.acceptBatch(payload, role); // 失败只在 BDI 内部计数，不回抛到业务
});
ipcMain.handle("behavior:status", (e) => {
  const role = behaviorRoleOf(e);
  if (!role || !behaviorRoles.canCall(role, "status")) throw new Error("BDI：该窗口无权读取行为数据状态");
  return behavior.publicStatus();
});
// §10：只允许具名查询（禁止任意 SQL / 表名 / 列名 / 路径）；本窗口角色没有 query 权限即拒绝。
ipcMain.handle("behavior:query", (e, name, params) => {
  const role = behaviorRoleOf(e);
  if (!role || !behaviorRoles.canCall(role, "query")) throw new Error("BDI：该窗口无权查询行为数据");
  return behavior.runQuery(String(name || ""), params && typeof params === "object" ? params : {});
});
// §11：管理面只给主窗口（导出 / 清除 / 清除查询原文 / 保留期执行）
// v49.79（D250 收口）：通道名用字面量直接登记（原模板字符串 `behavior:${method}` 让 F21 静态对账看不到注册）。
const behaviorGuard = (method, fn) => (e, ...args) => {
  const role = behaviorRoleOf(e);
  if (!role || !behaviorRoles.canCall(role, method)) throw new Error("BDI：该窗口无权执行此操作");
  return fn(...args);
};
ipcMain.handle("behavior:purge", behaviorGuard("purge", () => behavior.purgeAll()));
ipcMain.handle("behavior:clearQueryText", behaviorGuard("clearQueryText", () => behavior.clearQueryText()));
ipcMain.handle("behavior:retention", behaviorGuard("retention", () => behavior.enforceRetention()));
ipcMain.handle("behavior:export", behaviorGuard("export", async (opts) => {
  let dest = String(opts?.path || "");
  if (!dest) {
    const r = await dialog.showSaveDialog({
      defaultPath: `nutation-behavior-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, code: "canceled" };
    dest = r.filePath;
  }
  return behavior.exportData(dest, { includeText: opts?.includeText === true });
}));

ipcMain.handle("library:list", async () => {
  await dbReadyGate;
  return listItems();
});

ipcMain.handle("library:createFromPaste", (_e, title, markdown) => {
  const md = String(markdown || "");
  if (!md.trim()) return null;
  return createFromPaste(String(title || ""), md);
});

// v49.125（D291 §4.2）：粘贴窗「存为摘录」——正文经既有 createExtract 落库，父＝隐藏父锚「粘贴摘录」。
// 写路径纪律沿用既有口径：事务提交 + persist 后返回；失败 reject 上抛，渲染层走「留窗报错」。
ipcMain.handle("library:createExtractFromPaste", (_e, title, markdown) =>
  dbModule.createExtractFromPaste(String(title ?? ""), String(markdown ?? ""))
);
// v49.125（D291 §4.4）：只读父锚（卡片浏览器来源名映射 / 测试取锚 id）；锚不存在返回 null
ipcMain.handle("library:pasteAnchor", () => dbModule.getPasteAnchor());

ipcMain.handle("library:delete", (_e, id) => deleteItem(String(id)));

// v38（D35）：书籍语言属性——查词语言路由的书籍级信号
ipcMain.handle("library:setItemLang", (_e, id, lang) => dbModule.setLibraryItemLang(String(id), String(lang || "")));
ipcMain.handle("library:setItemTitle", (_e, id, title) => dbModule.setLibraryItemTitle(String(id), String(title ?? "")));
// D121 §1.1：书籍作者（空=未知）
ipcMain.handle("library:setItemAuthor", (_e, id, author) => dbModule.setLibraryItemAuthor(String(id), String(author ?? "")));

ipcMain.handle("library:pickEpub", async () => {
  const result = await dialog.showOpenDialog({
    filters: [{ name: mainI18n.tMain("EPUB 电子书"), extensions: ["epub"] }],
    properties: ["openFile"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const data = fs.readFileSync(filePath);
  return { name: path.basename(filePath), path: filePath, data };
});

ipcMain.handle("library:createFromEpub", async (_e, payload) => {
  const { title, markdown, toc, coverDataUrl, epubData, sourcePath, sourceName, author } = payload || {};
  if (!markdown || !String(markdown).trim()) return null;
  const create = (staged) =>
    createFromEpub(title, String(markdown), toc || [], coverDataUrl, epubData, sourceName, typeof author === "string" ? author : null, staged);
  if (!sourcePath) return create(null);
  // D457：原书按路径流式复制，字节不经渲染层；只认本会话选过 / 拖入的文件
  const loc = resolveBookRef({ path: sourcePath });
  if (!loc) throw new Error("读取文件失败");
  return withStagedOriginal(loc.file, "original.epub", create);
});

// ---------- M6-1（v26）导入格式扩展：Word（含内嵌图）/ TXT / Markdown（转换在主进程，见 importers.js） ----------
// v49.8（D182）：过滤器名走主进程 i18n——惰性求值（函数形式），避免模块加载期语言尚未装载
const IMPORT_PICK_FILTERS = () => ({
  word: { name: mainI18n.tMain("Word 文档"), extensions: ["docx"] },
  txt: { name: mainI18n.tMain("文本文档"), extensions: ["txt"] },
  markdown: { name: mainI18n.tMain("Markdown 文档"), extensions: ["md", "markdown"] }
});

async function pickImportFile(kind) {
  const result = await dialog.showOpenDialog({
    filters: [IMPORT_PICK_FILTERS()[kind]],
    properties: ["openFile"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  return { name: path.basename(filePath), path: filePath };
}

ipcMain.handle("library:pickWord", () => pickImportFile("word"));
ipcMain.handle("library:pickTxt", () => pickImportFile("txt"));
ipcMain.handle("library:pickMarkdown", () => pickImportFile("markdown"));

ipcMain.handle("library:createFromWord", async (_e, payload) => {
  const { path: filePath, name } = payload || {};
  if (!filePath) return null;
  const buf = fs.readFileSync(String(filePath));
  const { markdown, images, skippedImages } = await wordToMarkdown(buf);
  if (!markdown.trim()) throw new Error("未能从该 Word 文档中提取到文本内容");
  const created = dbModule.createImportedDoc({
    title: titleFromFilename(name),
    markdown,
    sourceType: "word",
    sourceName: name || null,
    originalName: "original.docx",
    originalBuf: buf,
    images,
    author: await docxAuthor(buf)
  });
  return { ...created, missingMedia: skippedImages || 0 };
});

ipcMain.handle("library:createFromTxt", (_e, payload) => {
  const { path: filePath, name } = payload || {};
  if (!filePath) return null;
  const buf = fs.readFileSync(String(filePath));
  const { text } = decodeTextBytes(buf);
  const markdown = txtToMarkdown(text);
  if (!markdown.trim()) throw new Error("该文本文件没有可导入的内容");
  return dbModule.createImportedDoc({
    title: titleFromFilename(name),
    markdown,
    sourceType: "txt",
    sourceName: name || null,
    originalName: "original.txt",
    originalBuf: buf,
    images: []
  });
});

ipcMain.handle("library:createFromMarkdown", async (_e, payload) => {
  const { path: filePath, name } = payload || {};
  if (!filePath) return null;
  const buf = fs.readFileSync(String(filePath));
  const text = decodeTextBytes(buf).text.replace(/\r\n?/g, "\n");
  return withLocalizedMedia({ markdown: text, filePath }, (raw, images) => {
    const markdown = markdownFromText(raw);
    if (!markdown.trim()) throw new Error("该 Markdown 文件没有可导入的内容");
    return dbModule.createImportedDoc({
      title: titleFromFilename(name),
      markdown,
      sourceType: "markdown",
      sourceName: name || null,
      originalName: "original.md",
      originalBuf: buf,
      images
    });
  });
});


// ---------- M6-3（v30，D27）统一导入入口：单对话框多选 + 按扩展名路由 ----------
// 全部支持格式的扩展名（渲染层按扩展名决定路由到哪条管线）
const IMPORT_ALL_EXTENSIONS = ["epub", "pdf", "docx", "txt", "md", "markdown", "html", "htm", "mobi", "azw3", "azw", "fb2", "fbz", "cbz"];

ipcMain.handle("library:pickImportFiles", async () => {
  const result = await dialog.showOpenDialog({
    filters: [
      { name: mainI18n.tMain("全部支持的阅读材料"), extensions: IMPORT_ALL_EXTENSIONS },
      { name: mainI18n.tMain("电子书"), extensions: ["epub", "pdf", "mobi", "azw3", "azw", "fb2", "fbz", "cbz"] },
      { name: mainI18n.tMain("文档"), extensions: ["docx", "txt", "md", "markdown", "html", "htm"] }
    ],
    properties: ["openFile", "multiSelections"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths.map((p) => ({ name: path.basename(p), path: p }));
});

// D-TEST-26：把「任意本地文件读」收窄为「只读用户在本会话里通过系统对话框选中、或真实拖入的文件」。
// 集中劫持 showOpenDialog 记录返回值，避免逐个选择点散改（main.js 6 处 + dictStore 1 处）；
// 拖入路径由 preload 隔离世界的 library:allowDroppedPaths 登记（v49.182 / D354），
// 通道不在 contextBridge 上，渲染层无法自行登记任意路径。
const pickedReadAllowlist = new Set();
const _rawShowOpenDialog = dialog.showOpenDialog.bind(dialog);
dialog.showOpenDialog = async (...args) => {
  const r = await _rawShowOpenDialog(...args);
  if (r && !r.canceled && Array.isArray(r.filePaths)) for (const f of r.filePaths) pickedReadAllowlist.add(path.resolve(f));
  return r;
};

// v49.182 / D354：书架外部文件拖入——preload 在真实 drop 事件里取到路径后调用此通道登记。
// 只接受导入白名单内的扩展名 + 真实存在的普通文件；单批上限 200 条。
ipcMain.handle("library:allowDroppedPaths", (_e, paths) => {
  if (!Array.isArray(paths)) return 0;
  let added = 0;
  for (const raw of paths.slice(0, 200)) {
    const abs = path.resolve(String(raw || ""));
    const ext = path.extname(abs).replace(/^\./, "").toLowerCase();
    if (!IMPORT_ALL_EXTENSIONS.includes(ext)) continue;
    try {
      if (!fs.statSync(abs).isFile()) continue;
    } catch {
      continue;
    }
    pickedReadAllowlist.add(abs);
    added += 1;
  }
  return added;
});

// 渲染层解析用（epub/html）：只许读上面登记过的路径
ipcMain.handle("library:readFileBytes", (_e, filePath) => {
  const abs = path.resolve(String(filePath));
  if (!pickedReadAllowlist.has(abs)) return null;
  try {
    return new Uint8Array(fs.readFileSync(abs));
  } catch {
    return null;
  }
});

// D457：按区间读取——ref 为 { path }（导入：本会话选过的文件）或 { itemId }（已入库的原书）
function resolveBookRef(ref) {
  if (ref && ref.itemId) return dbModule.bookFileLocation(String(ref.itemId));
  const abs = path.resolve(String((ref && ref.path) || ""));
  return pickedReadAllowlist.has(abs) ? { file: abs, name: path.basename(abs) } : null;
}
ipcMain.handle("library:statBookFile", async (_e, ref) => {
  const loc = resolveBookRef(ref);
  const size = loc ? await bookFiles.fileSize(loc.file) : null;
  return size == null ? null : { name: loc.name, size };
});
ipcMain.handle("library:readBookRange", (_e, ref, start, end) => {
  const loc = resolveBookRef(ref);
  return loc ? bookFiles.readRange(loc.file, start, end) : null;
});
let bookStaging = null;
const getStaging = () => (bookStaging ||= bookFiles.createStaging(path.join(app.getPath("userData"), "import-staging")));
/** D458：正文引用的图片 / 音频 / 视频先取到暂存目录，建册时一并入库；返回值带未取到的处数。 */
async function withLocalizedMedia({ markdown, filePath, sources, pageUrl }, create) {
  const online = readSettings().app?.importRemoteMedia !== false;
  let staged = [];
  try {
    const r = await localizeMedia({
      markdown,
      sources: Array.isArray(sources) ? sources : [],
      baseDir: filePath ? path.dirname(path.resolve(String(filePath))) : "",
      pageUrl: String(pageUrl || ""),
      stage: (src, name) => getStaging().stage(src, name),
      download: online ? (url, maxBytes) => assetRemote.downloadMedia(url, maxBytes) : null
    });
    staged = [...r.media.map((m) => m.staged).filter(Boolean), ...r.duplicates];
    return { ...create(r.markdown, r.media), missingMedia: r.missing };
  } catch (e) {
    if (e && e.staged) staged = e.staged;
    throw e;
  } finally {
    await Promise.all(staged.map((s) => getStaging().release(s)));
  }
}
/** 原件流式入库：复制到暂存目录 → 建册（改名移入）→ 清掉暂存。 */
async function withStagedOriginal(source, name, create) {
  const staged = await getStaging().stage(source, name);
  try {
    return create(staged);
  } finally {
    await getStaging().release(staged);
  }
}

// HTML 建册（渲染层已解析出 markdown；主进程按路径读原文件入库）
ipcMain.handle("library:createFromHtml", async (_e, payload) => {
  const { path: filePath, name, title, markdown, sources, pageUrl } = payload || {};
  if (!markdown || !String(markdown).trim()) throw new Error("未能从该 HTML 文件中提取到正文内容");
  let buf = null;
  try {
    buf = filePath ? fs.readFileSync(String(filePath)) : null;
  } catch {
    /* 原文件读取失败不阻塞（仅影响备份留存） */
  }
  return withLocalizedMedia({ markdown: String(markdown), filePath, sources, pageUrl }, (localized, images) => dbModule.createImportedDoc({
    title: title || titleFromFilename(name),
    markdown: localized,
    sourceType: "html",
    sourceName: name || null,
    originalName: "original.html",
    originalBuf: buf,
    images
  }));
});

// 被动兼容电子书（MOBI/AZW3/FB2/CBZ）建册：原文件按原扩展名入库，内核直读
ipcMain.handle("library:createFromBookFile", async (_e, payload) => {
  const { path: filePath, name, ext } = payload || {};
  if (!filePath) return null;
  const cleanExt = String(ext || path.extname(String(name || filePath)).replace(/^\./, "") || "bin").toLowerCase();
  if (!/^[a-z0-9]{1,8}$/.test(cleanExt)) throw new Error("无法识别的文件扩展名");
  // D470：没有封面不影响导入
  const cover = await readMobiCover(String(filePath)).catch(() => null);
  return withStagedOriginal(String(filePath), `original.${cleanExt}`, (staged) => dbModule.createImportedDoc({
    title: titleFromFilename(name),
    markdown: "",
    sourceType: "ebook",
    sourceName: name || null,
    staged,
    cover,
    images: []
  }));
});

ipcMain.handle("library:readEbookFile", (_e, itemId) => dbModule.readEbookFile(String(itemId)));

ipcMain.handle("library:pickPdf", () => pickImportFile("pdf"));

// M6-2 修订（v28 PDF 原生阅读）：导入只存原文（original.pdf 落 assets + 建册），不再跑提纯。
// 扫描版判别改轻量规则：pdfjs 取文本层，全页无文本即拒绝（提纯函数 pdfToMarkdown 保留为全文检索备用）。
ipcMain.handle("library:createFromPdf", async (_e, payload) => {
  const { path: filePath, name } = payload || {};
  if (!filePath) return null;
  const buf = fs.readFileSync(String(filePath));
  let pages = 0;
  let emptyPages = 0;
  let pdfAuthor = null; // D121 §1.1：info.Author（trim，空→NULL）
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // pdf.js v6 无 PDFDocumentProxy.destroy（已移除），资源释放调 loadingTask.destroy()
    // 主进程（Node 环境）选 NodeBinaryDataFactory（fs.readFile）——必须传正斜杠普通路径 +
    // 结尾斜杠（getFactoryUrlProp 校验）；file:// 字符串会被 fs 当路径解析必然失败
    const pdfjsDir = path.join(__dirname, "..", "node_modules", "pdfjs-dist").replace(/\\/g, "/");
    const task = pdfjs.getDocument({
      data: new Uint8Array(buf),
      useWorkerFetch: false,
      isEvalSupported: false,
      cMapUrl: `${pdfjsDir}/cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${pdfjsDir}/standard_fonts/`
    });
    const doc = await task.promise;
    pages = doc.numPages;
    try {
      const meta = await doc.getMetadata();
      const a = meta && meta.info && meta.info.Author;
      if (typeof a === "string" && a.trim()) pdfAuthor = a.trim();
    } catch {
      /* 元数据取不到即 NULL */
    }
    for (let i = 1; i <= pages; i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      if (!tc.items.some((it) => it.str && it.str.trim())) emptyPages++;
    }
    await task.destroy();
  } catch (e) {
    throw new Error(`无法解析该 PDF 文件：${e instanceof Error ? e.message : String(e)}`);
  }
  if (emptyPages === pages) {
    throw new Error("未在该 PDF 中提取到文本层——可能是扫描版/图片型 PDF。扫描版 OCR 暂不支持，请使用带文字层的 PDF。");
  }
  // documents.markdown 存空壳占位（阅读走原文件；占位供书架 excerpt/统计等读 markdown 的旧路径不崩）
  const created = dbModule.createImportedDoc({
    title: titleFromFilename(name),
    markdown: "",
    sourceType: "pdf",
    sourceName: name || null,
    originalName: "original.pdf",
    originalBuf: buf,
    images: [],
    author: pdfAuthor
  });
  return { ...created, pages, emptyPages };
});

ipcMain.handle("library:doc", (_e, itemId) => getDocument(String(itemId)));
ipcMain.handle("library:itemByDoc", (_e, docId) => getItemIdByDocumentId(String(docId)));

// 阅读内核（v20）：读取书架条目的原书文件（assets/<itemId>/original.epub），供 foliate 内核打开
ipcMain.handle("library:readBookFile", (_e, itemId) => dbModule.readBookFile(String(itemId)));

// M6-2 修订（v28 PDF 原生阅读）：读取 PDF 原文件（assets/<itemId>/original.pdf），供 pdf.js 内核打开
ipcMain.handle("library:readPdfFile", (_e, itemId) => dbModule.readPdfFile(String(itemId)));
ipcMain.handle("library:pdfCoverCandidates", async (_e, input) => {
  await dbReadyGate;
  return dbModule.pdfCoverCandidates(input);
});
ipcMain.handle("library:pdfCoverSource", async (_e, itemId) => {
  await dbReadyGate;
  return dbModule.pdfCoverSource(itemId);
});
ipcMain.handle("library:setItemCover", async (_e, itemId, bytes, source) => {
  await dbReadyGate;
  return dbModule.writeItemCover(itemId, bytes, source);
});
ipcMain.handle("library:pdfCoverBackfillMark", async (_e, input) => {
  await dbReadyGate;
  return dbModule.pdfCoverBackfillMark(input);
});

// 外链：仅允许 http/https，交系统浏览器（渲染层永不自行导航）
ipcMain.handle("shell:openExternal", (_e, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    return shell.openExternal(url).then(() => true).catch(() => false);
  }
  return false;
});

ipcMain.handle("library:updateProgress", (_e, itemId, progress) => updateProgress(String(itemId), progress));

ipcMain.handle("extracts:create", (_e, payload) => createExtract(payload || {}));

// v48.23（D61 §6.8-11）：多段选择的集合运算 + 拼接文本——渲染层不 require electron/、
// 也不复制 annotationRange 的纯逻辑，只把 spans 原样过桥，由主进程用同一实现面算
// （与 createExtract 落库时的装配完全同源）。纯计算、零写库。
ipcMain.handle("extracts:spanSet", (_e, current, incoming, opts) => {
  const step = annotationRange.updateSpanSet(current, incoming, opts || {});
  return { spans: step.spans, action: step.action, text: annotationRange.buildSpanPayload(step.spans).text };
});

ipcMain.handle("extracts:listDue", () => listDueExtracts());
ipcMain.handle("extracts:listAll", () => listAllExtracts());

ipcMain.handle("extracts:get", (_e, id) => getExtract(String(id)));
// v48.23（D61 §6.8-11）：层级链（面包屑点击跳转要 id；getExtract 自带的 chain 只有文本前缀）
ipcMain.handle("extracts:chain", (_e, id) => getExtractChain(String(id)));

ipcMain.handle("extracts:postpone", (_e, id) => postponeExtract(String(id)));

// v48.22（D58 §6.8）：摘录写 API + 引擎切换 + 只读用量 + 跨类撤销。
// 写路径纪律沿用 §4.4.9：BEGIN/COMMIT → COMMIT 后 persist → IPC 成功，三者齐才算成功；
// 失败一律以 reject 上抛，渲染层按既有「保存失败横幅 + 重试」处理，禁止静默降级。
ipcMain.handle("extracts:postponeDays", (_e, id, days) => postponeExtractDays(String(id), days));
// v48.22（D58 §6.8-4）：写路径后置一次「过期即刷新」（只在实验引擎生效时真正发起）
const extractWrite = (fn) => (...args) => {
  const out = fn(...args);
  maybeRefreshAiRerank();
  return out;
};
ipcMain.handle("extracts:advance", extractWrite((_e, id, now) => advanceExtract(String(id), now)));
ipcMain.handle("extracts:update", (_e, id, patch) => updateExtract(String(id), patch || {}));
ipcMain.handle("extracts:setPriority", (_e, id, priority) => setExtractPriority(String(id), priority));
ipcMain.handle("extracts:setStatus", extractWrite((_e, id, status, detail, opType) =>
  setExtractStatus(String(id), String(status), detail || null, opType ? String(opType) : undefined)
));
ipcMain.handle("extracts:delete", (_e, id) => deleteExtract(String(id)));
ipcMain.handle("extracts:batch", extractWrite((_e, op, ids, payload) => batchExtractOps(String(op), ids, payload)));
ipcMain.handle("extracts:switchEngine", extractWrite((_e, to, from) => switchExtractEngine(to, from)));

// v48.22（D58 §6.4.1 E1）：AI 重排（到期批 → 模型 → 本地裁决 → 写缓存；缓存由会话队列同步读取）。
// 任何失败都不影响主流程：会话队列在无缓存/指纹不符时用本地因子序。
async function runExtractRerank() {
  const due = listDueExtracts();
  if (due.length === 0) return { ok: false, usedAI: false, reason: "当前没有到期的摘录" };
  const tpl = getPromptTemplate("extract-rerank");
  const sys = typeof tpl === "string" ? tpl : tpl && tpl.content;
  if (!sys) return { ok: false, usedAI: false, reason: "未播种 extract-rerank 提示词" };
  const cfg = await getAIConfig();
  if (cfg.preset !== "local" && !cfg.apiKey) return { ok: false, usedAI: false, reason: "未配置 AI Key（保持本地因子序）" };
  const callAI = async ({ candidates }) => {
    // v49.8（D182）：重排理由随界面语言——zh-CN 保持原样零变化，其余语言在 system 侧追加指令行
    const lang = mainI18n.getMainLang();
    const langNames = { "zh-CN": "简体中文", "zh-TW": "繁體中文", en: "English", ja: "日本語" };
    const sysWithLang = lang === "zh-CN" ? sys : `${sys}\n\n【输出语言】理由（reason 字段）一律用${langNames[lang] || "简体中文"}书写。`;
    const reply = await mindmapChat({ system: sysWithLang, user: JSON.stringify({ candidates }), temperature: 0.1 });
    return reply.text;
  };
  const { items, usedAI, issues } = await rankWithAI(due, Date.now(), callAI);
  if (usedAI) {
    saveAiRerank(
      rerankFingerprint(due),
      items.filter((e) => e.aiReason).map((e) => ({ id: e.id, reason: e.aiReason }))
    );
  }
  return { ok: true, usedAI, count: items.length, issues };
}

ipcMain.handle("extracts:rerankNow", () => runExtractRerank());

/** 写路径后的后台刷新：仅在实验引擎生效且缓存过期时触发一次（绝不阻塞主流程） */
function maybeRefreshAiRerank() {
  try {
    if (getActiveExtractEngine() !== "ai-next-extract") return;
    const due = listDueExtracts();
    if (due.length === 0) return;
    const cache = readAiRerank();
    if (cache && cache.fingerprint === rerankFingerprint(due)) return;
    void runExtractRerank().catch(() => {});
  } catch {
    /* 后台刷新失败不影响主流程 */
  }
}
ipcMain.handle("limits:usage", (_e, now) => getDailyUsage(now));
ipcMain.handle("limits:state", (_e, now) => getLimitsState(now));
ipcMain.handle("limits:validate", (_e, patch) => validateLimits(patch));
ipcMain.handle("session:queue", (_e, now, opts) => computeSessionQueue(now, opts || {}));
ipcMain.handle("session:counts", (_e, now, opts) => computeCardCounts(now, opts || {}));
ipcMain.handle("undo:last", () => undoLast());
ipcMain.handle("undo:info", () => getUndoInfo());
ipcMain.handle("library:setPriority", (_e, itemId, priority) => setLibraryItemPriority(String(itemId), priority));

// ---------- 卡片 / FSRS / Leech / AI 制卡 ----------
ipcMain.handle("cards:create", (_e, card) => createCard(card || {}));
ipcMain.handle("cards:update", (_e, card) => updateCard(card || {}));
ipcMain.handle("cards:batch", (_e, op, ids, payload) => batchCardOps(String(op), ids, payload));
// v48.60（D101，§4.1）：标签写入（渲染层算好每卡终值，主进程只存储）与词表（只读派生）
ipcMain.handle("cards:setTags", (_e, items) => setCardTags(items));
ipcMain.handle("cards:listTags", () => listCardTags());
ipcMain.handle("cards:get", (_e, id) => getCard(String(id)));
// v48.61（D103，D94 设计稿 §3.2）：生成信息区只读 join（card + 批次 + 提示词 + card_issues；零写路径）
ipcMain.handle("cards:genInfo", (_e, id) => dbModule.getCardGenInfo(String(id)));
ipcMain.handle("cards:listDue", () => listDueCards());
// v34（M12，§4.2-20）：今日队列视图（放行卡 + 同源暂缓清单）；now 可注入供测试。
// C-18b：IPC 走到期超集快速路径（idx_cards_due）；渲染层无 damaged 消费点（类型保持 Array）。
ipcMain.handle("cards:todayQueue", (_e, now) => computeTodayQueue(Number.isFinite(now) ? Number(now) : undefined, { withDamaged: false }));
ipcMain.handle("cards:listAll", () => listAllCards());
// C-18c：计数/分组专用接口——替代「全量 listAll 取回再在渲染层数数」（10 万卡 ≈ 96 MB IPC 负载）
ipcMain.handle("cards:countByExtract", () => dbModule.countCardsByExtract());
ipcMain.handle("cards:listWithKnowledgePoint", () => dbModule.listCardsWithKnowledgePoint());
// v48.67（D111 §6.8-6 数据通道）：主进程过滤 + 分页取数——meta/ids 轻量行集 + 行窗口按需取 +
// 同源组行 + 今日暂缓 id（浏览器侧退役全量 listAll 消费；契约见 GUIDE §6.8-6）
ipcMain.handle("cards:listMeta", () => dbModule.getCardBrowserMeta());
ipcMain.handle("cards:queryIds", (_e, query) => dbModule.queryCardBrowserIds(query));
ipcMain.handle("cards:getWindow", (_e, ids) => dbModule.getCardsWindow(ids));
ipcMain.handle("cards:siblingGroup", (_e, key) => dbModule.listCardsBySibling(key));
ipcMain.handle("cards:deferredToday", (_e, now) => dbModule.listDeferredToday(now));
ipcMain.handle("cards:delete", (_e, id) => deleteCard(String(id)));
ipcMain.handle("cards:review", (_e, cardId, fsrsState, rating, durationMs, fsrsBefore) =>
  saveReview(String(cardId), fsrsState, String(rating), durationMs, fsrsBefore)
);
// v23（§4.4.9）：纯持久化重试——persist 失败后 UI「重试保存」调用；只重试持久化，不重执行任何业务 mutation
ipcMain.handle("cards:persistNow", () => dbModule.persistNow());
// v23（D20）：当前活跃 FSRS 配置完整快照（fsrs_configs 指针行）
ipcMain.handle("fsrs:activeConfig", () => dbModule.getActiveFsrsConfig());
// v22 撤销评分：查询最近可撤销评分 / 执行撤销（恢复快照+移除日志+回退 leech）
ipcMain.handle("cards:lastUndoableReview", () => getLastUndoableReview());
ipcMain.handle("cards:undoReview", () => undoLastReview());
// 统计管线 v1：跳过事件 / 阅读进度事件 / 统计聚合
ipcMain.handle("cards:skip", (_e, cardId) => saveSkip(String(cardId)));
ipcMain.handle("reading:event", (_e, itemId, charPos) => addReadingEvent(String(itemId), Number(charPos)));
ipcMain.handle("stats:overview", () => getStatsOverview());
ipcMain.handle("stats:timeline", (_e, opts) => getStatsTimeline(opts && typeof opts === "object" ? opts : {}));
// ---------- v48.85（D129，§4.2-22）：成长反馈只读派生（M13 GF-1 数据面；§4.17-3 只读不变量——零写路径、
// 零事件推送；渲染层在评分成功边界之后异步调用，失败 catch 静默，绝不影响评分/跳过/删除/Undo） ----------
// 三条通道兜底 catch（复审 P2a 采纳）：db 出口抛错时降级返回设计稿 §3.3 的 {enabled:false}
// （渲染层按「成长反馈不可用」静默隐藏——与设置关闭短路同形，渲染层已按该形状处理，不新增契约），
// 防未处理 rejection；设置关闭的正常短路返回体经 try 正常透传，兜底不改变其语义。
ipcMain.handle("growth:afterReview", (_e, cardId, now) => {
  try {
    return dbModule.getGrowthAfterReview(String(cardId ?? ""), Number.isFinite(now) ? Number(now) : undefined);
  } catch (err) {
    console.error("[growth:afterReview] 派生失败，降级返回 {enabled:false}（评分流程不受影响）:", err);
    return { enabled: false };
  }
});
ipcMain.handle("growth:sessionSummary", (_e, fromTs, now) => {
  try {
    return dbModule.getGrowthSessionSummary(Number(fromTs) || 0, Number.isFinite(now) ? Number(now) : undefined);
  } catch (err) {
    console.error("[growth:sessionSummary] 派生失败，降级返回 {enabled:false}:", err);
    return { enabled: false };
  }
});
ipcMain.handle("growth:overview", (_e, opts, now) => {
  try {
    return dbModule.getGrowthOverview(opts && typeof opts === "object" ? opts : {}, Number.isFinite(now) ? Number(now) : undefined);
  } catch (err) {
    console.error("[growth:overview] 派生失败，降级返回 {enabled:false}:", err);
    return { enabled: false };
  }
});
ipcMain.handle("cards:setSuspended", (_e, id, suspended, reason) =>
  setCardSuspended(String(id), Boolean(suspended), reason)
);
// §11.4（v11）：leech 字段级更新，不触碰 fsrs_json
ipcMain.handle("cards:updateLeech", (_e, id, patch) => updateCardLeech(String(id), patch || {}));

// ---------- FSRS 参数优化器（v12；v23 配置走 fsrs_configs 快照 + 指针，D20） ----------
ipcMain.handle("optimizer:stats", () => optimizer.getOptimizerStats(dbModule));
ipcMain.handle("optimizer:current", () => optimizer.getActiveConfig(dbModule));
ipcMain.handle("optimizer:train", async (e) => {
  const send = (p) => {
    if (!e.sender.isDestroyed()) e.sender.send("optimizer:progress", p);
  };
  try {
    const result = await optimizer.train(dbModule, (value) => send({ current: value.current, total: value.total, percent: value.percent }));
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
// v23：apply/reset 只移动活跃指针（不修改任何 config 内容）；提交成功后由事实层（此处）广播
// fsrs:configChanged——渲染层 fsrs.ts 据此热重建引擎（F9），不依赖 UI 发事件
const broadcastFsrsConfigChanged = (configId) => {
  for (const wc of BrowserWindow.getAllWindows().map((w) => w.webContents)) {
    if (!wc.isDestroyed()) wc.send("fsrs:configChanged", configId);
  }
};
ipcMain.handle("optimizer:apply", (_e, weights) => {
  const result = optimizer.applyWeights(dbModule, weights);
  broadcastFsrsConfigChanged(result.configId);
  return result;
});
ipcMain.handle("optimizer:reset", () => {
  const result = optimizer.resetWeights(dbModule);
  broadcastFsrsConfigChanged(result.configId);
  return result;
});
ipcMain.handle("cards:resolveLeech", (_e, id, resolution, updates) =>
  resolveLeech(String(id), String(resolution), updates || {})
);
ipcMain.handle("cards:listLeech", () => listLeechCards());
ipcMain.handle("issues:add", (_e, issue) => addCardIssue(issue || {}));
// D276（审计 #56）：批量写卡片问题——一个事务一次 checkpoint；逐条语义与 issues:add 一致（幽灵父卡返回 false）
ipcMain.handle("issues:addMany", (_e, issues) => addCardIssues(Array.isArray(issues) ? issues : []));
ipcMain.handle("issues:list", (_e, cardId) => listCardIssues(String(cardId)));
ipcMain.handle("issues:resolve", (_e, id) => resolveCardIssue(String(id)));
// D121 §1.2：卡片辨析链接
ipcMain.handle("card-links:add", (_e, input) => dbModule.addCardLink(input || {}));
ipcMain.handle("card-links:update", (_e, id, patch) => dbModule.updateCardLink(String(id), patch || {}));
ipcMain.handle("card-links:listForCard", (_e, cardId) => dbModule.listCardLinksForCard(String(cardId)));
ipcMain.handle("batches:create", (_e, batch) => createAIGenBatch(batch || {}));
ipcMain.handle("batches:setStatus", (_e, id, status) => setAIGenBatchStatus(String(id), String(status)));
// A-10（审计）：补两个只读出口，让关窗后已付费的草稿能被取回
ipcMain.handle("batches:get", (_e, id) => getAIGenBatch(String(id)));
ipcMain.handle("batches:list", (_e, opts) => listAIGenBatches(opts || {}));
ipcMain.handle("prompts:list", () => listPromptTemplates());
ipcMain.handle("prompts:get", (_e, scope) => getPromptTemplate(String(scope)));
ipcMain.handle("similarity:find", (_e, text, k) => findSimilarCards(String(text || ""), Number(k) || 3));

// ---------- M1.1 图片挖空卡（D16）：选本地图 → 落盘 assets/ → 入 assets 表 → 返回 bookasset URL + dataURL ----------
ipcMain.handle("assets:pickOcclusionImage", async (_e, ownerKey) => {
  const result = await dialog.showOpenDialog({
    filters: [{ name: mainI18n.tMain("图片"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    properties: ["openFile"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const p = result.filePaths[0];
  const buf = fs.readFileSync(p);
  const ext = path.extname(p).slice(1);
  const asset = dbModule.createAssetForItem(String(ownerKey), "image-occlusion", ext, buf);
  const mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" }[
    ext.toLowerCase()
  ] || "image/png";
  return { ...asset, dataUrl: `data:${mime};base64,${buf.toString("base64")}` };
});

// v25 图片点选聚焦：渲染层已拿到的图片字节（正文图片/选区裁剪）→ 落盘 assets/ + 入 assets 表。
// 与 pickOcclusionImage 的区别：不经文件对话框，字节来自渲染层（bookasset/blob 同源可读）。
ipcMain.handle("assets:saveImage", (_e, ownerKey, ext, base64, kind) => {
  try {
    const buf = Buffer.from(String(base64 || ""), "base64");
    return dbModule.createAssetForItem(String(ownerKey), String(kind || "image-occlusion"), String(ext || "png"), buf);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

// v49.237 / D409：本地音频文件落盘（MarkdownEditor / ClozeField / 批注的「插入音频」与粘贴 / 拖放）。
// 扩展名限 mp3|wav|ogg|m4a，≤10MB（createAssetForItem 内守卫）；kind 决定文件名前缀 aud-。
ipcMain.handle("assets:saveAudio", (_e, ownerKey, ext, base64, kind) => {
  try {
    const cleanExt = String(ext || "").toLowerCase().replace(/^\./, "");
    if (!["mp3", "wav", "ogg", "m4a"].includes(cleanExt)) return { error: "不支持的音频格式" };
    const buf = Buffer.from(String(base64 || ""), "base64");
    return dbModule.createAssetForItem(String(ownerKey), String(kind || "audio"), cleanExt, buf);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

// v49.237 / D409：用户内容里遗留的 http(s) 媒体（粘贴 / 导入的远程图片 / 音频）→ 主进程下载并固化本地资产
ipcMain.handle("assets:fetchRemote", (_e, ownerKey, url, kind) => assetRemote.fetchRemote({ ownerKey, url, kind }, dbModule.createAssetForItem));

// D122 窗口内截图：截取**发起请求的窗口**内的视口矩形（CSS px，webContents.capturePage 按 DIP 取）。
// 能截到 foliate iframe / PDF canvas 这类渲染层 DOM 读不到像素的内核；矩形夹进窗口内容区，越界/空 ⇒ null。
// D265（v49.99）：原阅读器工具栏截图入口退役，改由侧栏制卡台「图片挖空」消费（截阅读区/摘录卡面，不隐藏窗口）。
ipcMain.handle("reader-capture:region", async (e, rect) => {
  try {
    const wc = e.sender;
    const win = BrowserWindow.fromWebContents(wc);
    if (!win) return null;
    const [cw, ch] = win.getContentSize();
    const x = Math.max(0, Math.floor(Number(rect && rect.x) || 0));
    const y = Math.max(0, Math.floor(Number(rect && rect.y) || 0));
    const w = Math.min(cw - x, Math.floor(Number(rect && rect.width) || 0));
    const h = Math.min(ch - y, Math.floor(Number(rect && rect.height) || 0));
    if (w < 8 || h < 8) return null;
    const img = await wc.capturePage({ x, y, width: w, height: h });
    if (!img || img.isEmpty()) return null;
    return img.toDataURL();
  } catch {
    return null;
  }
});

// D123 修订 3：**独立**制卡台窗口的「图片挖空 → 截图」——整块屏幕任意内容框选（遮罩窗口），返回 PNG dataURL / null
//（D265：主窗口侧栏制卡台不再走这里，改用 reader-capture:region）
ipcMain.handle("screen-capture:start", (e) => screenCapture.start(e.sender));

// ---------- M2 数据备份与恢复（§9.1 M2） ----------
const backupOpts = () => ({
  // C-17：备份前 flush 走严格 checkpoint（忙碌即抛）——备份开始时主文件必须自足；
  // 业务写路径的 persist() 已不抛错（只记日志延后合并），此处不能用它。
  flush: () => dbModule.checkpointStrict(),
  counts: dbModule.getBackupCounts(),
  // 批次 C（D-TEST-18）：已软删书的 id 交给备份侧，打包时跳过它们的 assets 目录。
  // backup.js 不 require db 层（它的依赖注入一直是 opts.*），所以在这里塞进来。
  deletedItemIds: new Set(dbModule.listDeletedItemIds()),
  // v49.237 / D410：已软删书目目录里仍被未删除卡片 / 摘录 / 批注 / 日记引用的文件照常打包
  referencedAssetPaths: dbModule.referencedAssetPaths(),
  appVersion: app.getVersion(),
  // C-38c（审计）：设备 ID 与库 schema 版本进备份 meta（信息性；device.json 本身不进备份清单）
  deviceId: getDeviceId(app.getPath("userData")),
  schemaVersion: require("./schemaVersion").SCHEMA_VERSION,
  // D137（§3.6，WAL sidecar 陷阱 M2 对策①）：三库备份改走 db.backup() 在线快照——
  // WAL 下裸 readFileSync 可能缺最近提交且无事务一致性保证。dictionary.db 950MB 级为页拷贝，
  // 速度与内存特性优于旧裸读（learner.db 派生数据不进备份清单）。
  snapshotLibrary: (dest) => dbModule.snapshotTo(dest),
  snapshotDict: (dest) => dictDb.snapshotTo(dest),
  // D248（T13，§12.1）：behavior.db 顺序快照——先 flush 再 db.backup；meta 记 schemaVersion/
  // dataEpoch/counts 与快照时点（主库与行为库不承诺同一时点，偏差由 backup 侧记 crossDbSkewMs）
  snapshotBehavior: (dest) => behavior.snapshotTo(dest),
  behaviorDbFile: path.join(app.getPath("userData"), "behavior.db"),
  behaviorSchemaVersion: (behavior.getStatus().db || {}).schemaVersion ?? null,
  behaviorDataEpoch: (behavior.getPolicy() || {}).dataEpoch || null,
  behaviorCounts: behavior.backupCounts()
});
// D206：最近一次启动期自动备份的结局（内存态，设置页通知框经 backup:info 消费；
// 不落盘——重启后由下一轮自动备份重新产生，未产生期间以磁盘备份年龄兜底）
let lastAutoBackup = null;
ipcMain.handle("backup:info", () => ({
  ...backup.getDataInfo(),
  counts: dbModule.getBackupCounts(),
  backupDir: backup.getBackupDir(),
  lastAuto: lastAutoBackup,
  // D235：时钟回拨现场探测（每次现取：不依赖自动备份是否跑过 / 是否开启，回拨现场消除后提示随之消失）
  clockSkew: backup.clockSkewInfo()
}));
ipcMain.handle("backup:create", async (_e, opts) => {
  try {
    return await backup.createBackup({
      ...backupOpts(),
      label: "manual",
      includeAIConfig: !!(opts && opts.includeAIConfig)
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
ipcMain.handle("backup:list", () => backup.listBackups());
ipcMain.handle("backup:pickDir", async () => {
  const result = await dialog.showOpenDialog({
    title: mainI18n.tMain("选择备份保存位置"),
    properties: ["openDirectory", "createDirectory"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});
ipcMain.handle("backup:openDir", async () => {
  await shell.openPath(backup.getBackupDir());
  return true;
});
// C-39（审计）：导出到 Anki——dialog 选目录 → writeExport(listAllCards())。
// 「打开文件夹」不走任意路径通道：主进程只记住最近一次导出目录（anki:export 自己创建的），anki:openDir 只开它。
let lastAnkiExportDir = null;
ipcMain.handle("anki:export", async () => {
  const r = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
  try {
    const out = ankiExport.writeExport({ cards: dbModule.listAllCards(), userData: app.getPath("userData"), outRoot: r.filePaths[0] });
    if (out && out.ok) lastAnkiExportDir = out.dir;
    return out;
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});
ipcMain.handle("anki:openDir", async () => {
  if (!lastAnkiExportDir) return false;
  await shell.openPath(lastAnkiExportDir);
  return true;
});
ipcMain.handle("backup:pickFile", async () => {
  const result = await dialog.showOpenDialog({
    title: mainI18n.tMain("选择备份文件"),
    filters: [{ name: mainI18n.tMain("备份文件"), extensions: ["zip"] }],
    properties: ["openFile"]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});
ipcMain.handle("backup:restore", async (_e, file) => {
  try {
    return await backup.restoreBackup(String(file), backupOpts());
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});
// C-38c（审计）：读备份 meta（恢复确认对话框用）——fromOtherDevice = 备份记录的设备 ID 存在且
// 不等于本机 ID。只提示不阻止；旧备份无 deviceId 字段恒为 false。解析失败按「无法判定」处理。
ipcMain.handle("backup:meta", async (_e, file) => {
  try {
    const m = await backup.readBackupMeta(String(file));
    if (!m) return { ok: false, fromOtherDevice: false, deviceId: null, schemaVersion: null, behavior: null };
    const local = getDeviceId(app.getPath("userData"));
    // D248（T13，§12.2）：BDI 是否包含 / 是否早于清除边界 → 确认框提示（只提示，不阻止）
    const b = m.behavior && typeof m.behavior === "object" ? m.behavior : null;
    const snapAt = Number(b && b.snapshotAt) || 0;
    let floor = 0;
    try {
      const polFile = path.join(app.getPath("userData"), "behavior-policy.json");
      floor = Number((JSON.parse(fs.readFileSync(polFile, "utf8")) || {}).analysisFloorTs) || 0;
    } catch { floor = 0; }
    return {
      ok: true,
      fromOtherDevice: typeof m.deviceId === "string" && m.deviceId.length > 0 && m.deviceId !== local,
      deviceId: m.deviceId ?? null,
      schemaVersion: m.schemaVersion ?? null,
      behavior: {
        included: !!(b && b.included),
        reason: b && b.reason ? String(b.reason) : null,
        snapshotAt: snapAt || null,
        crossDbSkewMs: Number(m.crossDbSkewMs) || 0,
        skipsRestore: floor > 0 && snapAt > 0 && snapAt < floor
      }
    };
  } catch {
    return { ok: false, fromOtherDevice: false, deviceId: null, schemaVersion: null, behavior: null };
  }
});
ipcMain.on("app:relaunch", () => {
  app.relaunch();
  // C-13：app.exit() 不触发 before-quit/will-quit，会跳过草稿刷盘与三库显式关闭（WAL checkpoint）；
  // 改走 quit——before-quit 置 appQuitting（D123）后关闭不会被拦成收进托盘。
  app.quit();
});

// ---------- AI 网关 ----------
// §7.5「渲染层不持有明文 Key」：解密只发生在主进程，返回体剥掉 apiKey
// （ai:setConfig 早就是 `const { apiKey, ...safe }` 的剥法，这里对齐；hasKey/preset/baseUrl/model 照旧）。
ipcMain.handle("ai:getConfig", async () => {
  const { apiKey, ...safe } = await getAIConfig();
  return safe;
});
ipcMain.handle("ai:setConfig", async (_e, partial) => {
  const r = await setAIConfig(partial || {});
  try { void getMapLinkAuto().onAiSettingsChanged(); } catch { /* 挂靠重扫失败不影响设置 */ }
  try { void getSourceTermsAuto().onAiSettingsChanged(); } catch { /* 原文术语重扫失败不影响设置 */ }
  try { void getKgEdgeJudge().onAiSettingsChanged(); } catch { /* 关系判断失败不影响设置 */ }
  return r;
});
ipcMain.handle("ai:test", () => testConnection());
ipcMain.handle("ai:listModels", () => listModels());
// 本地运行时探测（v48.68 / D112）：Ollama/LM Studio 端口探针，永不抛错（未命中返回 detected:false）
ipcMain.handle("ai:detectLocal", () => detectLocalRuntime());

// 联网补充事件背景（多引擎回退：Bing → DuckDuckGo → 百度；走 Chromium 网络栈自动继承系统代理）
const SEARCH_ENGINES = [
  {
    name: "Bing",
    url: (q) => "https://www.bing.com/search?q=" + encodeURIComponent(q) + "&setlang=zh-hans&count=10",
    parse: (html) => {
      const results = [];
      const re = /<li class="b_algo"[\s\S]*?<h2[^>]*><a[^>]*href="[^"]*"[^>]*>([\s\S]*?)<\/a><\/h2>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/g;
      let m;
      while ((m = re.exec(html)) && results.length < 6) {
        results.push({ title: stripHtml(m[1]), snippet: stripHtml(m[2]) });
      }
      return results;
    }
  },
  {
    name: "DuckDuckGo",
    url: (q) => "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q),
    parse: (html) => {
      const results = [];
      const re = /<a[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
      let m;
      while ((m = re.exec(html)) && results.length < 6) {
        results.push({ title: stripHtml(m[1]), snippet: stripHtml(m[2]) });
      }
      return results;
    }
  },
  {
    name: "Baidu",
    url: (q) => "https://www.baidu.com/s?wd=" + encodeURIComponent(q),
    parse: (html) => {
      const results = [];
      const re = /<h3[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h3>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/g;
      let m;
      while ((m = re.exec(html)) && results.length < 6) {
        results.push({ title: stripHtml(m[1]), snippet: stripHtml(m[2]) });
      }
      return results;
    }
  }
];

function stripHtml(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

ipcMain.handle("ai:websearch", async (_e, query) => {
  const q = String(query || "").trim();
  if (!q) return [];
  const errors = [];
  for (const engine of SEARCH_ENGINES) {
    try {
      const res = await net.fetch(engine.url(q), {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
          "Accept-Language": "zh-CN,zh;q=0.9",
          Accept: "text/html,application/xhtml+xml"
        },
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) {
        errors.push(`${engine.name}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      const results = engine.parse(html).filter((r) => r.title && r.snippet);
      if (results.length > 0) return results;
      errors.push(`${engine.name}: 无结果`);
    } catch (err) {
      errors.push(`${engine.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(
    `联网搜索失败（${errors.join("；")}）。建议：确认 Clash 系统代理开启；或直接粘贴相关背景文字后再制卡。`
  );
});
// v48.74（D118 §3④）：AIGateway cancel 契约（§3 容器清单 stream/cancel）在 IPC 层落地——
// 每请求 AbortController 入注册表传入 chatStream（abortSignal 形参既有，传输层零改动）；
// ai:abort 按 requestId 取消（停止按钮/新一轮运行取消旧流）；结算（resolve/reject）即移除。
const aiChatAborts = new Map();
// D450：opts＝{ feature, escalate }，只影响思考强度的选择（ai.js resolveThinking）
ipcMain.on("ai:chat", (e, requestId, messages, temperature, opts) => {
  const send = (m) => {
    if (!e.sender.isDestroyed()) e.sender.send("ai:stream", requestId, m);
  };
  const controller = new AbortController();
  aiChatAborts.set(requestId, controller);
  try {
    const feature = opts && typeof opts.feature === "string" ? opts.feature : undefined;
    chatStream({ messages, temperature, abortSignal: controller.signal, feature, escalate: Boolean(opts && opts.escalate) }, send)
      .catch((err) => {
        send({ error: err instanceof Error ? err.message : String(err), code: typeof err?.code === "string" ? err.code : undefined });
      })
      .finally(() => aiChatAborts.delete(requestId));
  } catch (err) {
    aiChatAborts.delete(requestId);
    // 同步抛出（如未配 Key）也走流式错误，绝不炸主进程
    send({ error: err instanceof Error ? err.message : String(err), code: err?.code });
  }
});
// D451：鼠标移到「AI 解释 / 制卡」上时先建立连接（只握手，不发任何请求内容）
ipcMain.on("ai:warm", () => void warmUp());
ipcMain.on("ai:abort", (_e, requestId) => {
  const controller = aiChatAborts.get(requestId);
  if (!controller) return;
  aiChatAborts.delete(requestId);
  // abortErrorOf 契约：reason 带机读 code 才被透传（cancelled=用户取消，无 retriable ⇒ 不触发 §3.7 重试）
  const reason = new Error("已手动停止本轮 AI 生成");
  reason.code = "cancelled";
  controller.abort(reason);
});

// ---------- M7 词典（v32，D31）：在线代理 + 本地查词 + 下载/导入 + 缓存 ----------
// 在线走主进程 net.fetch（继承系统代理；dictionaryapi.dev 实测直连超时，需代理兜底；
// Jisho 非官方 API 已下线移除，日语由 JMDict 本地包承担）。词条存独立 dictionary.db（dictDb）。
const dictDb = require("./dictDb");
// v49.265 / D438：MDict 完整词典（D459 起词典文件随导入存进数据目录，索引独立可重建）
const mdictStore = require("./mdictStore");
mdictStore.configure({ dataDir: app.getPath("userData") });
const mdictSources = (all = false) => dbModule.listDictSources().filter((s) => s.format === mdictStore.FORMAT && (all || s.enabled));

ipcMain.handle("dict:lookupOnline", async (_e, providerId, word) => {
  return dictStore.lookupOnline(String(providerId), String(word));
});

ipcMain.handle("dict:lookupLocal", async (_e, word) => {
  const sources = dbModule.listDictSources();
  const enabled = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
  const nameById = new Map(sources.map((s) => [s.id, s.name]));
  // v38（D35）：来源词典语言随命中返回，渲染层 pickLocalHit 按语言优先取命中
  const langById = new Map(sources.map((s) => [s.id, s.lang || ""]));
  const rows = (await dictDb.lookup(String(word))).filter((r) => enabled.has(r.source_id));
  const full = await mdictStore.lookupHits(mdictSources(), String(word));
  return full.concat(rows.map((r) => {
    // ECDICT 的 pos 列实为词频码（如「j:93/n:7」）——仅保留干净词性（n./v./adj. 等），垃圾码不入弹窗与卡面
    const posRaw = String(r.pos || "").trim();
    const cleanPos = /^[a-z]+(\.[a-z]+)*$/i.test(posRaw) ? posRaw : "";
    return {
      word: r.headword,
      reading: null,
      pronunciation: r.phonetic || null,
      readings: String(r.readings || "").split("\n").filter(Boolean),
      audio: null,
      definitions: String(r.html || "").split(/\n|\\n/).filter(Boolean).slice(0, 6),
      partOfSpeech: cleanPos ? [cleanPos] : [],
      examples: [],
      source: nameById.get(r.source_id) || "本地词典",
      sourceLanguage: langById.get(r.source_id) || "",
      language: "",
      normalizedWord: String(word),
      capabilities: ["definition", ...(r.phonetic ? ["pronunciation"] : [])],
    };
  }));
});

ipcMain.handle("mdict:search", (_e, words) => mdictStore.search(mdictSources(), words));
ipcMain.handle("mdict:entry", (_e, sourceId, id) => mdictStore.entry(mdictSources(), String(sourceId || ""), id));
ipcMain.handle("mdict:reverse", (_e, text) => mdictStore.reverse(mdictSources(), String(text || "")));

ipcMain.handle("dict:sources", () => dbModule.listDictSources().map((s) => (
  // path＝实际读取的位置（重建索引用）；external＝旧版导入、还没有存进软件
  s.format === mdictStore.FORMAT
    ? { ...s, state: mdictStore.sourceState(s), path: mdictStore.mdxOf(s), external: !mdictStore.copyOf(s.id), partial: mdictStore.isPartial(s), saving: mdictStore.isSaving(s.id) }
    : s
)));
ipcMain.handle("dict:toggleSource", (_e, id, enabled) => dbModule.setDictSourceEnabled(String(id), !!enabled));
ipcMain.handle("dict:removeSource", async (_e, id) => {
  if (mdictSources(true).some((s) => s.id === String(id))) mdictStore.remove(String(id));
  else await dictDb.removeSource(String(id));
  return dbModule.removeDictSource(String(id));
});
ipcMain.handle("dict:cacheGet", (_e, providerId, language, word) => dbModule.getDictCache(String(providerId), String(language), String(word)));
ipcMain.handle("dict:cacheSet", (_e, providerId, language, word, entry) => dbModule.setDictCache(String(providerId), String(language), String(word), entry));
// v49.237 / D410：在线词典音频固化——主进程下载（仅 HTTPS 词典源、audio/*、≤10MB）→ assets(kind="dict-audio")
ipcMain.handle("dict:fetchAudio", async (_e, url, ownerKey) => {
  if (String(url || "").startsWith("nuidict://")) {
    // D438：本机词典自带的发音与图片，直接读出固化，不联网
    const clip = mdictStore.readMedia(mdictSources(true), String(url));
    const asset = clip && ownerKey ? dbModule.createAssetForItem(String(ownerKey), clip.type.startsWith("audio/") ? "dict-audio" : "dict-image", clip.ext, clip.data) : null;
    return asset?.assetPath ? { assetPath: asset.assetPath } : { error: "词典文件不可用" };
  }
  return dictStore.fetchAudio({ url, ownerKey }, dbModule.createAssetForItem);
});

// 词典文件/目录 → 词条行（下载与手动导入共用路由）：.csv(ECDICT)/.u8(CC-CEDICT)/.gz(嗅探：kaikki JSONL/JMdict XML/ECDICT CSV)
// /.zip(内含 db/u8/csv)/.db/.sqlite(jamdict schema 探测 → ECDICT)/.jsonl(kaikki)/StarDict 三件套目录/.dsl
// 审计 E-6（D283）：词典导入的整文件读取一律异步（fs.promises / zlib 异步），不再同步阻塞主进程事件循环。
async function gunzipBestEffortAsync(buf) {
  try {
    return await require("util").promisify(require("zlib").gunzip)(buf);
  } catch {
    return buf; // 与 dictStore.gunzipBestEffort 同口径：非 gzip / 损坏 → 原样返回
  }
}

async function importDictRowsFromPath(p, onScanProgress = null) {
  const stat = fs.statSync(p);
  const lower = p.toLowerCase();
  if (stat.isDirectory()) {
    return { rows: dictStore.starDictRowsFromDir(p), format: "stardict" };
  }
  const ext = path.extname(lower);
  // StarDict 三件套：文件选择框只能选文件（不能选目录），选中 .ifo 即导入其所在目录
  if (ext === ".ifo") {
    return { rows: dictStore.starDictRowsFromDir(path.dirname(p)), format: "stardict" };
  }
  if (ext === ".csv") {
    return { rows: dictStore.parseEcdictCsv(await fs.promises.readFile(p, "utf-8")), format: "ecdict-csv" };
  }
  if (ext === ".u8") {
    return { rows: dictStore.parseCedictText(await fs.promises.readFile(p, "utf-8")), format: "cedict" };
  }
  if (ext === ".jsonl") {
    // v38（D35）：kaikki zhwiktionary 原始提取（裸 jsonl；.jsonl.gz 落 .gz 分支嗅探）
    return { rows: dictStore.parseKaikkiJsonlFile(p, onScanProgress), format: "kaikki-jsonl" };
  }
  if (ext === ".gz") {
    // v38（D35）：kaikki 原始包 216MB gz 解压后 GB 级——先小样嗅探，kaikki 走流式，其余才整体解压
    const head = dictStore.sniffGzHead(p);
    if (head.startsWith("{") && head.includes('"lang_code"')) {
      return { rows: dictStore.parseKaikkiJsonlFile(p, onScanProgress), format: "kaikki-jsonl" };
    }
    const text = (await gunzipBestEffortAsync(await fs.promises.readFile(p))).toString("utf-8");
    if (text.includes("<JMdict>") || (text.startsWith("<?xml") && text.includes("<entry>"))) {
      return { rows: dictStore.parseJmdictXml(text), format: "jmdict-xml" };
    }
    return { rows: dictStore.parseEcdictCsv(text), format: "ecdict-csv" };
  }
  if (ext === ".zip") {
    // 优先级：sqlite(ECDICT 完整版/jamdict-cn) > u8(CC-CEDICT) > csv > stardict 三件套散件不支持（zip 内不成目录）
    const entry = await require("./zipRead").readDictZipEntry(p);
    if (entry.kind === "sqlite") return await sqliteDictRows(entry.buf);
    if (entry.kind === "cedict") return { rows: dictStore.parseCedictText(entry.buf.toString("utf8")), format: "cedict" };
    return { rows: dictStore.parseEcdictCsv(entry.buf.toString("utf8")), format: "ecdict-csv" };
  }
  if (ext === ".db" || ext === ".sqlite") {
    return await sqliteDictRows(await fs.promises.readFile(p));
  }
  if (ext === ".dsl") {
    let text = "";
    try {
      text = fs.readFileSync(p, "utf-8");
    } catch {
      text = fs.readFileSync(p, "utf16le");
    }
    return { rows: dictStore.parseDsl(text), format: "dsl" };
  }
  throw new Error("不支持的词典格式（支持 .mdx/.csv/.u8/.gz/.jsonl/.zip/.db/.dsl/StarDict 目录）");
}

// v38（D35）：sqlite 词典库路由——jamdict schema（Entry/SenseGloss，jamdict-cn 日→中）优先，其余按 ECDICT（word/translation）
async function sqliteDictRows(bytes) {
  const kind = await dictStore.detectSqliteKind(bytes);
  if (kind === "jamdict") return { rows: dictStore.iterJamdictSqlite(bytes), format: "jamdict-sqlite" };
  return { rows: dictStore.iterEcdictSqlite(bytes), format: "ecdict-sqlite" };
}

// 词条入库 + 来源登记（按名 upsert：重复下载/更新复用同一行，旧空行自愈）。
// 先建索引、count>0 才登记来源——解析器为 async generator 免整体物化，0 词条不产生假来源（v32 修复）。
async function indexDictSource({ name, format, path: filePath, url, rows, onProgress }) {
  const existing = dbModule.listDictSources().find((s) => s.name === name);
  const id = existing ? existing.id : crypto.randomUUID();
  const { count, capped } = await dictDb.insertRows(id, rows, 3500000, onProgress);
  if (count > 0) {
    dbModule.upsertDictSource({ id, name, format, path: filePath, url: url || null, enabled: true, entryCount: count });
  }
  return { id, name, format, count, capped };
}

const DICT_LOCAL_IMPORT_ID = "__local_import__"; // 本地导入进度通道 id（与渲染层 SettingsPanel 常量一致）
ipcMain.handle("dict:pickFolder", async () => {
  const r = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  return r.canceled || !r.filePaths.length ? null : { name: path.basename(r.filePaths[0]), path: r.filePaths[0] };
});

// D438：一次导入一部或多部 MDict；最多 3 部并行建索引。单部失败不影响其余，失败原因一并返回。
let mdictImporting = false;
async function importMdict(files, onProgress) {
  if (mdictImporting) throw new Error("正在导入词典，请稍候");
  mdictImporting = true;
  const counts = files.map(() => 0);
  const results = files.map(() => null);
  const failed = [];
  const taken = new Set();
  let next = 0;
  const run = async () => {
    while (next < files.length) {
      const i = next++;
      const file = files[i];
      // 同一位置的词典视为更新；文件已不在的（换电脑、恢复备份后）按文件名接回原来那一条
      const known = mdictSources(true);
      const at = path.resolve(file);
      const own = known.find((s) => mdictStore.mdxOf(s) === at && mdictStore.sameTitle(s, file));
      const old = own || known.find((s) => path.resolve(String(s.path)) === at && mdictStore.sameTitle(s, file))
        || known.find((s) => !taken.has(s.id) && mdictStore.needsSource(s) && String(s.path).split(/[\\/]/).pop() === path.basename(file));
      if (old) taken.add(old.id);
      const id = old ? old.id : crypto.randomUUID();
      try {
        const r = await mdictStore.build(id, file, (n) => { counts[i] = n; onProgress(counts.reduce((a, b) => a + b, 0)); });
        results[i] = { id, known: !!old, name: old?.name || mdictStore.displayName(file, r.title), lang: r.lang, path: own ? own.path : file, count: r.count };
      } catch (err) {
        failed.push(`${path.basename(file)}：${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
  try {
    await Promise.all([run(), run(), run()]);
  } finally {
    mdictImporting = false;
  }
  // 导入期间被用户删掉的那一部不再登记回来
  const still = new Set(mdictSources(true).map((s) => s.id));
  const done = results.filter((r) => r && (!r.known || still.has(r.id)));
  // 统一按文件顺序登记，来源次序不受各部建索引快慢影响
  for (const r of done) dbModule.upsertDictSource({ id: r.id, name: r.name, format: mdictStore.FORMAT, lang: r.lang, path: r.path, enabled: true, entryCount: r.count });
  if (!done.length) throw new Error(failed.join("；") || "词典已在导入过程中删除");
  return { id: done[0].id, name: done.map((r) => r.name).join("、"), format: mdictStore.FORMAT, count: done.reduce((a, r) => a + r.count, 0), failed, parsed: true };
}
ipcMain.handle("dict:pickFile", () => dictStore.pickDictFile());
ipcMain.handle("dict:importFile", async (e, filePath) => {
  const p = String(filePath || "");
  if (!p) return null;
  // 本地导入没有下载阶段：先报「读取/解析」，再报「建索引」词条数——大词典解析+入库要 1–3 分钟，
  // 没有这两类事件时界面会长时间无任何反馈（用户实测）。两种状态共用 dict:downloadProgress 通道。
  const send = (state, count = 0) => {
    try {
      if (!e.sender.isDestroyed()) e.sender.send("dict:downloadProgress", { id: DICT_LOCAL_IMPORT_ID, progress: 0, state, count });
    } catch { /* 忽略 */ }
  };
  send("parsing");
  const mdx = mdictStore.findMdx(p);
  if (mdx.length) return importMdict(mdx, (count) => send("indexing", count));
  const { rows, format } = await importDictRowsFromPath(p, (lines) => send("parsing", lines));
  send("indexing");
  const r = await indexDictSource({ name: path.basename(p), format, path: p, rows, onProgress: (count) => send("indexing", count) });
  if (r.count === 0) throw new Error("未能从该文件中解析出词条");
  return { ...r, parsed: true };
});

// 一键下载：直链（目录档已实测核验）→ 流式落盘 userData/dicts（真实字节进度）→ 流式解析+建索引 → count>0 登记来源；
// 状态语义：done=已建索引可查；saved=文件已下载但 0 词条（不登记来源，按钮保持可重试）。
// 进度口径（v49.x）：按 Content-Length 折算真实百分比（缺失时退化为目录估计体积）；超时改为「空闲超时」——
// 原先 AbortSignal.timeout(120s) 是整包总时限，207MB 慢网必然超时，且进度条只在内置的 2%/55%/100% 三档跳。
ipcMain.handle("dict:download", async (e, item) => {
  const { id, url, mirrorUrl, name, estBytes } = item || {};
  if (!url) throw new Error("该词典暂无一键下载地址");
  const send = (pct, state, count) => {
    try {
      if (!e.sender.isDestroyed()) e.sender.send("dict:downloadProgress", { id, progress: pct, state, count });
    } catch { /* 忽略 */ }
  };
  const urls = [url, mirrorUrl].filter(Boolean);
  let lastErr = null;
  for (const u of urls) {
    const dir = path.join(app.getPath("userData"), "dicts", String(id));
    const filename = `source${path.extname(new URL(u).pathname) || ".bin"}`;
    const file = path.join(dir, filename);
    const part = `${file}.part`;
    const controller = new AbortController();
    let stall = null;
    let out = null;
    // 有数据就续期：慢网下 207MB 不会被总时限砍掉；连续 60 秒无字节才判超时
    const armStall = () => {
      clearTimeout(stall);
      stall = setTimeout(() => controller.abort(), 60000);
    };
    try {
      send(0, "downloading");
      armStall();
      const res = await net.fetch(u, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36" },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!res.body) throw new Error("响应无正文");
      fs.mkdirSync(dir, { recursive: true });
      const total = Number(res.headers.get("content-length")) || Number(estBytes) || 0;
      let received = 0;
      let lastPct = -1;
      out = fs.createWriteStream(part);
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        received += value.byteLength;
        armStall();
        if (!out.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength))) {
          await new Promise((r) => out.once("drain", r));
        }
        const pct = total > 0 ? Math.min(99, Math.floor((received / total) * 100)) : 0;
        if (pct > lastPct) { lastPct = pct; send(pct, "downloading"); }
      }
      await new Promise((res2, rej) => {
        out.once("error", rej);
        out.end(res2);
      });
      out = null;
      fs.renameSync(part, file);
      send(100, "downloading");
      send(0, "indexing", 0);
      // v38：kaikki 原始包扫描阶段（GB 级解压逐行）以行数回报进度，避免长时间 0 进度像卡死
      const { rows, format } = await importDictRowsFromPath(file, (lines) => send(0, "indexing", lines));
      const r = await indexDictSource({
        name: name || id, format, path: file, url: u, rows,
        onProgress: (count) => send(100, "indexing", count),
      });
      if (r.count === 0) {
        send(100, "saved", 0);
        return { ...r, file, parsed: false };
      }
      send(100, r.capped ? "done-capped" : "done", r.count);
      return { ...r, file, parsed: true };
    } catch (err) {
      lastErr = err;
      try { out?.destroy(); } catch { /* 忽略 */ }
      try { fs.unlinkSync(part); } catch { /* 无残留可删 */ }
    } finally {
      clearTimeout(stall);
    }
  }
  send(0, "error");
  throw new Error(`下载失败：${lastErr instanceof Error ? lastErr.message : String(lastErr)}（可复制链接到浏览器手动下载后再「本地导入」）`);
});

// ---------- v36（M8-A，§6.5 / D34）：日记与快速记录 ----------
// 写入一律经主进程（单一 better-sqlite3 连接）；写入后广播 journal:changed 给其它窗口（日记页实时刷新）。
// 快捷记录草稿的「库内即时写 + persist() 节流」由 quickCapture 统一编排（本项目首个已登记持久化例外，见 D34）。

// 主窗口前置（最小化则还原）：全局快捷键与「添加材料」入口共用
function focusMainWindow() {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (!win) return null;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

function sendToMainWindow(channel, payload) {
  const win = focusMainWindow();
  if (!win) return false;
  if (win.webContents.isLoading()) win.webContents.once("did-finish-load", () => win.webContents.send(channel, payload));
  else win.webContents.send(channel, payload);
  return true;
}

ipcMain.handle("journal:list", (_e, filter) => dbModule.listJournalEntries(filter || {}));
ipcMain.handle("journal:dates", (_e, opts) => dbModule.listJournalDates(opts || {}));

// 某日视图（捕获窗口用）：今日已记条数 + 全局未发送草稿（entryDate 可能不是今天=跨日草稿）
ipcMain.handle("journal:day", (_e, date) => {
  const day = String(date || journalDateOf(Date.now()));
  const { entries } = dbModule.listJournalEntries({ from: day, to: day, limit: 1000 });
  const sent = entries.filter((x) => !x.isDraft);
  return { date: day, count: sent.length, entries: sent, draft: dbModule.getJournalDraft() };
});

ipcMain.handle("journal:draft", () => dbModule.getJournalDraft());

// 草稿续写（输入中，防抖调用）：库内即时写（事务提交）+ persist() 节流
ipcMain.handle("journal:draftSave", (e, contentMarkdown) => {
  const entry = quickCapture.saveDraft(String(contentMarkdown ?? ""), e.sender);
  return { ok: true, entry };
});

// 发送：定格为日记里的一条（即时落盘 + 广播）
ipcMain.handle("journal:draftSend", (e, contentMarkdown) => {
  const entry = quickCapture.sendDraft(String(contentMarkdown ?? ""), e.sender);
  memoryTidy.notifyJournalChanged(memoryCtx()); // v45（M14-UM1）：草稿翻正为正式条目 → 防抖整理
  return { ok: true, entry };
});

// 日记页：新建 / 编辑 / 删除（都是显式动作 → 即时落盘）
ipcMain.handle("journal:create", (e, payload) => {
  const p = payload || {};
  const entry = dbModule.createJournalEntry({
    contentMarkdown: p.contentMarkdown,
    source: p.source || "app",
    entryDate: p.entryDate
  });
  quickCapture.notifyJournalChanged({ kind: "created", entryId: entry.id, entryDate: entry.entryDate }, e.sender);
  memoryTidy.notifyJournalChanged(memoryCtx()); // v45（M14-UM1）：日记变更 → 防抖整理
  return entry;
});

ipcMain.handle("journal:update", (e, id, contentMarkdown) => {
  const entry = dbModule.updateJournalEntry(String(id), contentMarkdown);
  quickCapture.notifyJournalChanged({ kind: "updated", entryId: String(id) }, e.sender);
  memoryTidy.notifyJournalChanged(memoryCtx());
  return entry;
});

ipcMain.handle("journal:delete", (e, id) => {
  dbModule.deleteJournalEntry(String(id));
  quickCapture.notifyJournalChanged({ kind: "deleted", entryId: String(id) }, e.sender);
  memoryTidy.notifyJournalChanged(memoryCtx());
  return true;
});

ipcMain.handle("journal:flush", () => quickCapture.flushJournal());

// ---------- v40（K1，D37 / §4.2-23）：知识地基 knowledge:*（KnowledgeBase 唯一读写面） ----------
ipcMain.handle("knowledge:listPoints", (_e, filter) => dbModule.listKnowledgePoints(filter || {}));
// D158：只读——把若干知识点 id 展开为归并族并集（合同 §6.8-5：匹配集 = 所选知识点的归并族）
ipcMain.handle("knowledge:resolveFamilies", (_e, ids) => {
  const list = Array.isArray(ids) ? ids.filter((x) => typeof x === "string" && x !== "") : [];
  const out = new Set(list);
  for (const id of list) {
    const fam = dbModule.resolveKpFamily(id);
    for (const x of fam ?? []) out.add(String(x));
  }
  return [...out];
});
// v49.137 / D304 知识图谱（electron/kgService.js；快照 / 事件流只读，写入只经 db.js 的事实函数）
ipcMain.handle("kg:graph", (_e, opts) => require("./kgService").getGraph(opts || {}));
ipcMain.handle("kg:snapshotAt", (_e, t) => require("./kgService").snapshotAt(Number(t)));
ipcMain.handle("kg:today", () => require("./kgService").today());
ipcMain.handle("kg:pathToLearned", (_e, atlasId, opts) => require("./kgService").pathToLearned(atlasId, opts || {}));
// KG-SG-IMPL-PLAN I11：关联路径 AI 补链（用户主动触发；pending 提案只展示，接受后作为用户边参与搜索）
let kgPathJudgeSingleton = null;
function getKgPathJudge() {
  if (kgPathJudgeSingleton) return kgPathJudgeSingleton;
  const { createKgPathJudge } = require("./kgPathJudge");
  kgPathJudgeSingleton = createKgPathJudge({
    chatStream: (opts, send) => chatStream(opts, send),
    getAIConfig: () => getAIConfig(),
    getPromptTemplate: (scope) => getPromptTemplate(scope)
  });
  return kgPathJudgeSingleton;
}
ipcMain.handle("kg:pathJudge", (_e, atlasId) => getKgPathJudge().judge(atlasId));
ipcMain.handle("kg:pathProposals", (_e, atlasId) => getKgPathJudge().proposals(atlasId));
ipcMain.handle("kg:pathProposalDecide", (_e, id, decision) => getKgPathJudge().decide(id, decision));
ipcMain.handle("kg:cardPanel", (_e, cardId) => require("./kgService").cardPanel(String(cardId)));
ipcMain.handle("kg:appearances", (_e, kpId) => dbModule.kgAppearances(String(kpId)));
ipcMain.handle("kg:atlasAppearances", (_e, atlasId) => dbModule.atlasAppearances(atlasId));
// v49.146 / D315（T8）全谱纠错上报：只发白名单字段（electron/atlasReport.js）
ipcMain.handle("atlas:report", (_e, payload) => require("./atlasReport").report(payload || {}));
// v49.146 / D314 导图节点 ↔ 全谱挂靠（electron/mapLink.js）
// D314 修订：挂靠由主进程自动完成（electron/mapLinkAuto.js：引擎完成广播 / 启动扫描 / AI 设置变更触发）；渲染层只读与手动改。
// 单向推送 `mapLink:changed` 载荷 `{ mapId }`（先例＝settings:changed，不计入 invoke 清单；渲染层订阅 = kgAPI.onMapLinkChanged）。
let mapLinkAutoSingleton = null;
const mapLinkDeltaTimers = new Map();
// v49.148 / D317 连线三层的 AI 判断：后台串行（启动后约 40 秒、AI 设置变更、导图挂靠变化后 30 秒防抖）
let kgEdgeJudgeSingleton = null;
let kgEdgeJudgeTimer = null;
function getKgEdgeJudge() {
  if (kgEdgeJudgeSingleton) return kgEdgeJudgeSingleton;
  const { createKgEdgeJudge } = require("./kgEdgeJudge");
  kgEdgeJudgeSingleton = createKgEdgeJudge({
    chatStream: (opts, send) => chatStream(opts, send),
    getAIConfig: () => getAIConfig(),
    getPromptTemplate: (scope) => getPromptTemplate(scope)
  });
  return kgEdgeJudgeSingleton;
}
function scheduleKgEdgeJudge(ms) {
  if (kgEdgeJudgeTimer) clearTimeout(kgEdgeJudgeTimer);
  kgEdgeJudgeTimer = setTimeout(() => {
    kgEdgeJudgeTimer = null;
    try { void getKgEdgeJudge().sweep(); } catch { /* 判断失败不影响图谱 */ }
  }, ms);
}
function getMapLinkAuto() {
  if (mapLinkAutoSingleton) return mapLinkAutoSingleton;
  const { createMapLinkAuto } = require("./mapLinkAuto");
  mapLinkAutoSingleton = createMapLinkAuto({
    chatStream: (opts, send) => chatStream(opts, send),
    getAIConfig: () => getAIConfig(),
    getPromptTemplate: (scope) => getPromptTemplate(scope),
    broadcast: (payload) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send("mapLink:changed", payload);
      }
      scheduleKgEdgeJudge(30000); // v49.148 / D317：挂靠变了，材料层证据可能变了
    }
  });
  return mapLinkAutoSingleton;
}
// v49.170 / D340 以原文为锚的知识层：原文术语惰性抽取队列（electron/sourceTermsAuto.js）。
// 设置键 app.sourceTermsMode：off | reading（默认）| full。单向推送 `sourceTerms:changed` 载荷 { documentId }（渲染层订阅 = kgAPI.onSourceTermsChanged）。
let sourceTermsAutoSingleton = null;
function broadcastSourceTerms(payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send("sourceTerms:changed", payload);
  }
  try { require("./kgService").invalidate?.(); } catch { /* 缓存失效失败不影响落账 */ }
}
try { require("./kgService").setEngineGetter(() => getMindmapEngineV2()); } catch { /* S4：过期行过滤不可用时按有效处理 */ }
function getSourceTermsAuto() {
  if (sourceTermsAutoSingleton) return sourceTermsAutoSingleton;
  const { createSourceTermsAuto, normMode } = require("./sourceTermsAuto");
  sourceTermsAutoSingleton = createSourceTermsAuto({
    chatStream: (opts, send) => chatStream(opts, send),
    getAIConfig: () => getAIConfig(),
    getPromptTemplate: (scope) => getPromptTemplate(scope),
    atlas: { search: (q, o) => require("./atlas").search(q, o), candidates: (t, o) => require("./atlas").candidates(t, o) },
    getDb: () => dbModule._sourceTermsDb(),
    getEngine: () => getMindmapEngineV2(),
    readMode: () => normMode(readSettings().app?.sourceTermsMode),
    broadcast: (payload) => broadcastSourceTerms(payload)
  });
  return sourceTermsAutoSingleton;
}
// v49.170 / D340 / I6：原文术语的读取与手动修正（electron/kgTerms.js）；写入后推 sourceTerms:changed 并让图谱缓存失效
function kgTermsCtx() {
  let engine = null;
  try { engine = getMindmapEngineV2(); } catch { engine = null; }
  return { db: dbModule._sourceTermsDb(), atlas: require("./atlas"), engine, broadcast: broadcastSourceTerms };
}
ipcMain.handle("kg:sourceTermsForMap", (_e, mapId) => require("./kgTerms").sourceTermsForMap(kgTermsCtx(), String(mapId || "")));
ipcMain.handle("kg:termAppearances", (_e, atlasId) => require("./kgTerms").termAppearances(kgTermsCtx(), atlasId));
ipcMain.handle("kg:sourceTermReject", (_e, termId) => require("./kgTerms").sourceTermReject(kgTermsCtx(), String(termId || "")));
ipcMain.handle("kg:sourceTermLink", (_e, termId, atlasId) => require("./kgTerms").sourceTermLink(kgTermsCtx(), String(termId || ""), atlasId == null ? null : atlasId));
ipcMain.handle("kg:workAnchor", (_e, documentId) => require("./kgTerms").workAnchor(kgTermsCtx(), String(documentId || "")));
ipcMain.handle("kg:workAnchorConfirm", (_e, documentId, atlasId, surface) => require("./kgTerms").workAnchorConfirm(kgTermsCtx(), String(documentId || ""), atlasId == null ? null : atlasId, String(surface || "")));
ipcMain.handle("kg:unitRead", (_e, p) => getSourceTermsAuto().unitRead(p || {}));
ipcMain.handle("kg:sourceTermsForce", (_e, documentId, unitAnchor) => getSourceTermsAuto().force(documentId, unitAnchor));
ipcMain.handle("mapLink:refsForMap", (_e, mapId) => require("./mapLink").refsForMap(String(mapId)));
ipcMain.handle("mapLink:refsForAtlas", (_e, ids) => require("./mapLink").refsForAtlas(ids));
ipcMain.handle("mapLink:setUserRef", (_e, mapId, nodeId, atlasId, on) => require("./mapLink").setUserRef(String(mapId), String(nodeId), atlasId, !!on));
ipcMain.handle("kg:defVersions", (_e, kpId) => dbModule.listKpDefinitionVersions(String(kpId)));
ipcMain.handle("kg:reviseDefinition", (_e, kpId, payload) => dbModule.reviseKpDefinition(String(kpId), payload || {}));
ipcMain.handle("kg:revertDefinition", (_e, kpId, seq) => dbModule.revertKpDefinition(String(kpId), Number(seq)));
ipcMain.handle("kg:archive", (_e, kpId) => dbModule.archiveKnowledgePoint(String(kpId)));
ipcMain.handle("kg:restore", (_e, kpId) => dbModule.restoreKnowledgePoint(String(kpId)));
ipcMain.handle("kg:setFacet", (_e, cardId, facet) => dbModule.setCardFacet(String(cardId), facet == null ? null : String(facet)));
ipcMain.handle("kg:resolveAttribution", (_e, items) => require("./kgVector").resolveAttribution(items || []));
ipcMain.handle("kg:ensurePoint", (_e, payload) => dbModule.ensureKpForCard(payload || {}));
ipcMain.handle("kg:recentLabels", (_e, limit, text) => require("./kgVector").relevantKpLabels(limit, text ? String(text).slice(0, 20000) : ""));
ipcMain.handle("kg:contrastCandidate", () => require("./kgService").contrastCandidate());
// v49.149 / D318 知识点＝义项：辨析卡裁决回流、【你过去的辨析】素材、【用户已有知识点】定义摘要
ipcMain.handle("kg:senseJudged", (_e, payload) => dbModule.recordSenseJudged(payload || {}));
ipcMain.handle("kg:senseExamples", (_e, limit) => dbModule.senseExamples(limit));
ipcMain.handle("kg:labelDefs", (_e, labels) => dbModule.kpLabelDefs(Array.isArray(labels) ? labels : []));
// v49.148 / D317 连线三层：关系面板证据、确认 / 拖线连线、解除（证据快照）、改类型、补说明、复习页关系提问留痕
function kgWrite(fn) {
  const r = fn();
  require("./kgService").invalidate?.();
  return r;
}
ipcMain.handle("kg:edgeEvidence", (_e, a, b) => require("./kgService").edgeEvidence(String(a || ""), String(b || "")));
ipcMain.handle("kg:connectPair", (_e, payload) => {
  const p = payload || {};
  const r = kgWrite(() => dbModule.kgConnectPair(p));
  // v49.156 / D325：只在新建了确认关系时异步上报（已存在的关系不是新确认；补报由启动重试覆盖）
  if (r && r.created) {
    setImmediate(() => {
      try {
        void require("./atlasShare").queue({ fromId: p.fromId, toId: p.toId, type: r.type }).catch(() => {});
      } catch { /* ignore */ }
    });
  }
  return r;
});
ipcMain.handle("kg:undoConnect", (_e, undo) => kgWrite(() => dbModule.kgUndoConnect(undo || {})));
ipcMain.handle("kg:dismissPair", (_e, a, b) => require("./kgService").dismissPair(String(a || ""), String(b || "")));
ipcMain.handle("kg:undoDismiss", (_e, undo) => kgWrite(() => dbModule.kgUndoDismiss(undo || {})));
ipcMain.handle("kg:updateRelation", (_e, id, patch) => kgWrite(() => dbModule.kgUpdateRelation(String(id || ""), patch || {})));
ipcMain.handle("kg:explainPair", (_e, payload) => kgWrite(() => dbModule.kgExplainPair(payload || {})));
ipcMain.handle("kg:relationAsked", (_e, a, b, outcome) => kgWrite(() => dbModule.kgRelationAsked(String(a || ""), String(b || ""), String(outcome || ""))));
ipcMain.handle("kg:markContrastHandled", (_e, pair, action) => dbModule.markContrastHandled(String(pair || ""), String(action || "")));
// v49.143 / D311 知识全谱（electron/atlas.js：随包只读参考数据；写入只有知识点 ↔ 全谱节点的对应关系）
ipcMain.handle("atlas:status", () => ({ ...require("./atlas").status(), download: require("./atlasDownload").state() }));
// v49.146 / D315 完整全谱下载（用户主动触发；atlasFullUrl 为空则拒绝）
ipcMain.handle("atlas:download:start", async (e) => {
  const r = await require("./atlasDownload").start((p) => {
    if (!e.sender.isDestroyed()) e.sender.send("atlas:download:progress", p);
  });
  return { ...require("./atlas").status(), download: r };
});
ipcMain.handle("atlas:download:cancel", () => require("./atlasDownload").cancel());
ipcMain.handle("atlas:search", (_e, q, opts) => require("./atlas").searchAsync(String(q || ""), opts || {}));
ipcMain.handle("atlas:node", async (_e, id) => {
  const n = await require("./atlas").nodeAsync(String(id || ""));
  return n ? { ...n, kp: dbModule.kpsByAtlasIds([n.id])[n.id] || null } : null;
});
ipcMain.handle("atlas:neighbors", (_e, id, opts) => require("./kgService").atlasNeighbors(String(id || ""), opts || {}));
// D424：人物名牌的本名（本机全谱优先，本机没有此人时才查既有在线分片）
ipcMain.handle("person:resolve", (_e, items) => require("./personName").createPersonNames().resolve(items));
ipcMain.handle("atlas:candidates", (_e, text, opts) => require("./atlas").candidates(String(text || ""), opts || {}));
ipcMain.handle("atlas:roadmap", async (_e, targets) => {
  const g = await require("./kgService").getGraph({});
  const mastered = g.snapshot.nodes.filter((n) => n.atlasId && (n.state === "lit" || n.state === "solid" || n.state === "firm")).map((n) => n.atlasId);
  const r = require("./atlas").roadmap(Array.isArray(targets) ? targets : [targets], mastered);
  const kps = dbModule.kpsByAtlasIds(r.gap.map((n) => n.id));
  return { ...r, gap: r.gap.map((n) => ({ ...n, kp: kps[n.id] || null })) };
});
ipcMain.handle("kg:linkAtlas", (_e, kpId, atlasId, atlasParent) => {
  const r = dbModule.linkKpAtlas(String(kpId || ""), atlasId == null ? null : String(atlasId), atlasParent == null ? null : String(atlasParent));
  void require("./atlasSnapshot").ensureAsync([r.atlasId, r.atlasParent].filter(Boolean)).catch(() => {}); // D315 快照
  require("./kgService").invalidate?.();
  return r;
});
ipcMain.handle("kg:unmappedKps", () => dbModule.kgUnmappedKps());
// v49.147 / D316 解散知识点并给卡片重挂：计划（含 AI 封闭选择，进度推送）→ 确认（单事务）→ 撤销；候选表 / 撤销数据留在主进程
let kpReattachSingleton = null;
function getKpReattach() {
  if (kpReattachSingleton) return kpReattachSingleton;
  kpReattachSingleton = require("./kpReattach").createKpReattach({
    chatStream: (opts, send) => chatStream(opts, send),
    getAIConfig: () => getAIConfig(),
    getPromptTemplate: (scope) => getPromptTemplate(scope)
  });
  return kpReattachSingleton;
}
ipcMain.handle("kg:reattachPlan", (e, kpIds) =>
  getKpReattach().plan(Array.isArray(kpIds) ? kpIds.map(String).slice(0, 200) : [], {
    onProgress: (p) => {
      if (!e.sender.isDestroyed()) e.sender.send("kg:reattachProgress", p);
    }
  })
);
ipcMain.handle("kg:reattachApply", async (_e, token, decisions) => {
  const r = await getKpReattach().apply(String(token || ""), Array.isArray(decisions) ? decisions : []);
  if (r.atlasIds.length) void require("./atlasSnapshot").ensureAsync(r.atlasIds).catch(() => {}); // D315 快照
  require("./kgService").invalidate?.();
  return { moved: r.moved, created: r.created, archived: r.archived, archivedIds: r.archivedIds, undoToken: r.undoToken };
});
ipcMain.handle("kg:reattachUndo", (_e, undoToken) => {
  const r = getKpReattach().undo(String(undoToken || ""));
  require("./kgService").invalidate?.();
  return r;
});
// v49.145 / D313 知识点「也涉及」的全谱节点
ipcMain.handle("kg:setAtlasAlso", (_e, kpId, atlasId, on) => {
  const r = dbModule.kgSetAtlasAlso(String(kpId || ""), String(atlasId || ""), Boolean(on));
  if (on) void require("./atlasSnapshot").ensureAsync([atlasId]).catch(() => {}); // D315 快照
  require("./kgService").invalidate?.();
  return r;
});
// v49.140 / D307 语义匹配（可选向量档；下载与 api 档是用户主动触发的联网面）
ipcMain.handle("kg:vectorStatus", () => require("./kgVector").status());
ipcMain.handle("kg:vectorSetMode", (_e, mode, opts) => require("./kgVector").setMode(String(mode || ""), opts || {}));
ipcMain.handle("kg:vectorDownload", (e, tier) =>
  require("./kgVector").download(String(tier || ""), (p) => {
    if (!e.sender.isDestroyed()) e.sender.send("kg:vectorProgress", p);
  })
);
ipcMain.handle("kg:vectorCancel", () => require("./kgVector").cancelDownload());
ipcMain.handle("kg:vectorRemove", (_e, tier) => require("./kgVector").remove(String(tier || "")));
// v49.141 / D308 整理已有卡片 / 已有知识
ipcMain.handle("kg:unattachedCards", (_e, limit) => dbModule.kgUnattachedCards(limit));
ipcMain.handle("kg:attachCards", (_e, payload) => dbModule.attachCardsToKp(payload || {}));
ipcMain.handle("kg:addKnown", (_e, payload) => dbModule.addKnownKnowledge(payload || {}));
ipcMain.handle("kg:moveCard", (_e, cardId, kpId) => dbModule.moveCardToKnowledgePoint(String(cardId), kpId ? String(kpId) : null));
ipcMain.handle("knowledge:getPoint", (_e, id) => dbModule.getKnowledgePoint(String(id)));
ipcMain.handle("knowledge:createPoint", (_e, payload) => dbModule.createKnowledgePoint(payload || {}));
ipcMain.handle("knowledge:updatePoint", (_e, id, patch) => dbModule.updateKnowledgePoint(String(id), patch || {}));
ipcMain.handle("knowledge:mergePoints", (_e, sourceId, targetId) => dbModule.mergeKnowledgePoints(String(sourceId), String(targetId), { manual: true }));
ipcMain.handle("knowledge:unmergePoint", (_e, id) => dbModule.unmergeKnowledgePoint(String(id)));
ipcMain.handle("knowledge:listRelations", (_e, filter) => dbModule.listKnowledgeRelations(filter || {}));
ipcMain.handle("knowledge:createRelation", (_e, payload) => {
  const p = payload || {};
  const r = dbModule.createKnowledgeRelation(p);
  // v49.156 / D325：确认落库成功后异步上报（默认关；失败静默，不阻塞也不影响 IPC 返回）
  setImmediate(() => {
    try {
      void require("./atlasShare").queue({ fromId: p.fromKnowledgePointId, toId: p.toKnowledgePointId, type: r && r.relationType }).catch(() => {});
    } catch { /* ignore */ }
  });
  return r;
});
ipcMain.handle("knowledge:deleteRelation", (_e, id) => dbModule.deleteKnowledgeRelation(String(id)));



// ---------- v48.80（D124 / 设计稿 §11.1）：学习者模型 learner:*（16 个通道；除 status 外每个
// handler 第一行检查总开关，关闭时立即返回 {ok:false, disabled:true}，不读写任何库） ----------
const learnerRefresh = require("./learnerRefresh");
const learnerDb = require("./learnerDb");

const learnerDisabled = () => ({ ok: false, disabled: true });

// PDF 页文本抽取（设计稿 §6.1）：复制 library:createFromPdf 的 pdfjs 加载方式，按页取文本层
async function extractPdfPagesForLearner(itemId) {
  const buf = dbModule.readPdfFile(String(itemId));
  if (!buf) return null;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdfjsDir = path.join(__dirname, "..", "node_modules", "pdfjs-dist").replace(/\\/g, "/");
  const task = pdfjs.getDocument({
    data: new Uint8Array(buf),
    useWorkerFetch: false,
    isEvalSupported: false,
    cMapUrl: `${pdfjsDir}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${pdfjsDir}/standard_fonts/`
  });
  try {
    const doc = await task.promise;
    const out = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      out.push(tc.items.map((it) => it.str).join(" "));
    }
    return out;
  } finally {
    await task.destroy();
  }
}
learnerRefresh.init({ extractPdfPages: extractPdfPagesForLearner });

// v49.132 / D299：判断层留痕（decision_log，LOCAL，不记正文；db.js 逐字段归一）
ipcMain.handle("decisions:append", (_e, entry) => dbModule.appendDecisionLog(entry));
ipcMain.handle("decisions:patchLast", (_e, specId, inputHash, override) => dbModule.patchLastDecisionLog(specId, inputHash, override));
ipcMain.handle("decisions:list", (_e, limit) => dbModule.listDecisionLog(limit));

ipcMain.handle("learner:status", () => {
  if (!learnerRefresh.learnerEnabled()) return { enabled: false };
  return learnerRefresh.statusForIpc();
});
ipcMain.handle("learner:refresh", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.refresh(opts && typeof opts === "object" ? opts : {});
});
ipcMain.handle("learner:recommend", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.recommendFlow(opts && typeof opts === "object" ? opts : {});
});
ipcMain.handle("learner:feedback", (_e, payload) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  const p = payload && typeof payload === "object" ? payload : {};
  return dbModule.addRecFeedback({
    recRunId: p.runId,
    itemKey: p.itemKey,
    kind: p.kind,
    libraryItemId: p.libraryItemId,
    action: p.action,
    auto: false
  });
});
ipcMain.handle("learner:listTracks", async () => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  const snapshot = await learnerRefresh.buildSnapshot();
  const tracks = learnerRefresh.buildTrackSummaries(snapshot, {}, false, snapshot.proposals || []);
  const effective = tracks.filter((t) => !t.isProposal);
  const overrides = new Map((snapshot.overrides || []).map((o) => [`${o.trackId}:${o.libraryItemId}`, o.member]));
  const assigned = new Set();
  const trackMaterials = []; // 轨道 → 归属材料明细（TracksDialog 展开区 + 「移出」用）
  for (const m of snapshot.materials || []) {
    for (const t of effective.slice().sort((a, b) => a.id.localeCompare(b.id))) {
      // 同一份材料可同属多个轨道（设计稿 §3），每条命中轨道都要记录——展开区与「已归属」标注才完整
      if (require("./lmRecommend").resolveMembership(t, m, overrides)) {
        assigned.add(String(m.id));
        trackMaterials.push({ trackId: t.id, libraryItemId: String(m.id), title: String(m.title || ""), lang: String(m.lang || "") });
      }
    }
  }
  const unassigned = [];
  for (const m of snapshot.materials || []) {
    if (!assigned.has(String(m.id))) unassigned.push({ libraryItemId: String(m.id), title: String(m.title || ""), lang: String(m.lang || "") });
  }
  return { tracks, proposals: snapshot.proposals || [], unassigned, trackMaterials };
});
ipcMain.handle("learner:saveTrack", (_e, track) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return dbModule.saveLearnerTrack(track || {});
});
ipcMain.handle("learner:deleteTrack", (_e, id) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return dbModule.deleteLearnerTrack(String(id));
});
ipcMain.handle("learner:setTrackMaterial", (_e, payload) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  const p = payload && typeof payload === "object" ? payload : {};
  return dbModule.setTrackMaterial(String(p.trackId || ""), String(p.libraryItemId || ""), p.member === null || p.member === undefined ? null : Number(p.member));
});
ipcMain.handle("learner:kpLevels", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.kpLevelsFor(opts || {});
});
ipcMain.handle("learner:logEvent", (_e, evt) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  const e = evt && typeof evt === "object" ? evt : {};
  return dbModule.addLearningEvent({
    kind: e.kind,
    ts: e.ts,
    lang: e.lang,
    library_item_id: e.libraryItemId,
    unit_id: e.unitId,
    kp_id: e.kpId,
    payload: e.payload
  });
});
ipcMain.handle("learner:unitText", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.unitTextFor(opts || {});
});
ipcMain.handle("learner:contextReel", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.contextReelFor(opts || {});
});
ipcMain.handle("learner:sentenceMine", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.sentenceMineFor(opts || {});
});
ipcMain.handle("learner:placementSample", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.placementSampleFor(opts || {});
});
ipcMain.handle("learner:lexStats", (_e, opts) => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  return learnerRefresh.lexStatsFor(opts || {});
});
ipcMain.handle("learner:rebuild", async () => {
  if (!learnerRefresh.learnerEnabled()) return learnerDisabled();
  await learnerDb.reset();
  return learnerRefresh.refresh({ force: true });
});

// ---------- v40（M8-B，§4.2-24）：洞察 insights:* + Personal Meaning meaning:* ----------
// InsightEngine 编排在渲染层（同制卡管线：主进程不拼提示词），主进程只做：Evidence Package 装配、
// runs 事实记录、反馈落表；LLM 流式走既有 ai:chat/ai:stream 通道（Key 不进渲染层）。
function broadcastInsightChanged(excludeSender) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (excludeSender && w.webContents.id === excludeSender.id) continue;
    w.webContents.send("insight:changed");
  }
}

ipcMain.handle("insights:buildPackage", (_e, opts) => dbModule.buildEvidencePackage(opts || {}));
ipcMain.handle("insights:create", (_e, payload) => dbModule.createInsightRun(payload || {}));
ipcMain.handle("insights:complete", (e, id, extra) => {
  const run = dbModule.setInsightRunStatus(String(id), "done", extra || {});
  broadcastInsightChanged(e.sender);
  return run;
});
ipcMain.handle("insights:fail", (e, id, errorText) => {
  const run = dbModule.setInsightRunStatus(String(id), "failed", { errorText: String(errorText || "洞察失败") });
  broadcastInsightChanged(e.sender);
  return run;
});
ipcMain.handle("insights:get", (_e, id) => dbModule.getInsightRun(String(id)));
ipcMain.handle("insights:list", (_e, opts) => dbModule.listInsightRuns(opts || {}));
ipcMain.handle("insights:feedback", (e, id, feedback) => {
  const run = dbModule.setInsightRunFeedback(String(id), feedback);
  broadcastInsightChanged(e.sender);
  return run;
});
ipcMain.handle("insights:delete", (e, id) => {
  const ok = dbModule.deleteInsightRun(String(id));
  broadcastInsightChanged(e.sender);
  return ok;
});
ipcMain.handle("meaning:list", (_e, filter) => dbModule.listPersonalMeaningCandidates(filter || {}));
ipcMain.handle("meaning:create", (_e, payload) => dbModule.createPersonalMeaningCandidate(payload || {}));
ipcMain.handle("meaning:resolve", (e, id, status) => {
  const cand = dbModule.resolvePersonalMeaningCandidate(String(id), status);
  broadcastInsightChanged(e.sender);
  return cand;
});
ipcMain.handle("meaning:delete", (e, id) => {
  const ok = dbModule.deletePersonalMeaningCandidate(String(id));
  broadcastInsightChanged(e.sender);
  return ok;
});

// ---------- v45（M14-UM1，D39 / §4.18）：用户记忆 memory:* ----------
// 分工（§9.1 M14 落点预案）：memoryTidy 在主进程编排（防抖/补跑/分批——后台基础设施，与窗口
// 生命周期解耦）；AI 调用经 memoryChat 包装既有 chatStream（Key 不进渲染层）；提示词文本只来自
// 播种模板 user-memory。进度经 memory:changed 广播到全部窗口。
function memoryChat(messages, { temperature } = {}) {
  return new Promise((resolve, reject) => {
    let acc = "";
    let settled = false;
    chatStream({ messages, temperature: Number(temperature) || 0.3 }, (m) => {
      if (settled) return;
      if (m && m.error) {
        settled = true;
        reject(new Error(m.error));
      } else if (m && m.done) {
        settled = true;
        resolve(acc);
      } else if (m && m.delta) {
        acc += m.delta;
      }
    }).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

const memoryCtx = () => ({
  db: dbModule,
  readSettings,
  writeSettings,
  userData: app.getPath("userData"),
  hasKey: async () => {
    try {
      const cfg = await getAIConfig();
      return Boolean(cfg.hasKey) || cfg.preset === "local";
    } catch {
      return false;
    }
  },
  chat: memoryChat,
  broadcast: (payload) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send("memory:changed", payload);
    }
  }
});

ipcMain.handle("memory:status", () => memoryTidy.getStatus(memoryCtx()));
ipcMain.handle("memory:setEnabled", (_e, payload) => {
  const p = payload || {};
  const patch = { enabled: !!p.enabled };
  if (p.introAcked) patch.introAcked = true; // 一次性说明只置真不回退（关闭再开启不重弹，§6.7.2）
  const cfg = memoryTidy.writeMemoryConfig(memoryCtx(), patch);
  if (!p.enabled) memoryTidy.cancelBackfill(); // 关闭即停用：进行中的补处理中止（§4.18-16①）
  return cfg;
});
ipcMain.handle("memory:backfillPreview", () => memoryTidy.backfillStats(memoryCtx()));
ipcMain.handle("memory:backfillStart", () => memoryTidy.runBackfill(memoryCtx()));
ipcMain.handle("memory:backfillCancel", () => memoryTidy.cancelBackfill());
ipcMain.handle("memory:tidyNow", () => memoryTidy.runIngestRound(memoryCtx(), "manual"));
ipcMain.handle("memory:openFolder", async () => {
  const dir = memoryStore.resolveMemoryDir(app.getPath("userData"));
  fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
  return true;
});
ipcMain.handle("memory:openFile", async (_e, name) => {
  const allowed = new Set(["core.md", "index.md"]);
  if (!allowed.has(String(name))) throw new Error("非法文件名");
  const dir = memoryStore.resolveMemoryDir(app.getPath("userData"));
  memoryStore.ensureTree(dir);
  await shell.openPath(path.join(dir, String(name)));
  return true;
});
ipcMain.handle("memory:reset", () => {
  const dir = memoryStore.resolveMemoryDir(app.getPath("userData"));
  return { created: memoryStore.resetMemory(dir) };
});

// 主进程 AI 编排共用的 chat 包装（后台多级管线与窗口生命周期解耦；chat 经 chatStream 直连）。
// 现存消费者＝摘录 AI 重排（extracts:rerankNow）；v1 导图生成调用方已随 D286 退役。
function mindmapChat({ system, user, abortSignal, temperature, retry }) {
  return new Promise((resolve, reject) => {
    let acc = "";
    let settled = false;
    chatStream(
      {
        messages: [
          { role: "system", content: String(system || "") },
          { role: "user", content: String(user || "") }
        ],
        temperature: Number(temperature) || 0.3,
        abortSignal,
        retry
      },
      (m) => {
        if (settled) return;
        if (m && m.error) {
          settled = true;
          reject(new Error(m.error));
        } else if (m && m.done) {
          settled = true;
          // v48.11：finishReason（=length ⇒ 输出被截断）随结果上行，供 §3.4 溢出降级判定
          resolve({ text: acc, usage: m.usage || null, finishReason: m.finishReason || null, ttftMs: m.ttftMs ?? null, firstByteMs: m.firstByteMs ?? null });
        } else if (m && m.delta) {
          acc += m.delta;
        }
      }
    ).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

// ============ 材料知识导图：v1 读路径 + v2 生成（§4.19；v1 生成链已于 D286 退役）============
// v1 的生成通道（preview / generate / deepen / repairConfirm）连同 `mindmapEngine.js` 的生成链一并删除；
// 新生成一律走下方 v2 单例（graphGenerate 等）。这里保留 v1 的**读路径**与 run 取消入口：
// v1 存量地图仍可 list/get/getActive/mapTree/setActive/delete/runs/learningStatus/pendingRuns。
// v48.13 P3（D47）：可续跑运行——应用重启后发现未跑完的 run，供指示器提示「可继续生成」
ipcMain.handle("mindmap:pendingRuns", async () => {
  // C-24：首帧即到达的 db 依赖 IPC 之一（见 dbReadyGate 注释）——新库的表由 initDb 建
  await dbReadyGate;
  return dbModule.listResumableMaterialMapRuns();
});
// 审计 #10：全局指示器「取消任务」对 v2 run 曾是空动作——v1 cancelRun 只碰 v1 的
// cancelledRuns / activeControllers，v2 的取消在另一个单例（graphCancel）里，却共用同一指示器通道。
// 归属路由：两引擎的 run 都出自同一张 material_map_runs（db.createMaterialMapRun → crypto.randomUUID），
// id 不可能撞号；v2 建行恒带 granularity="v2" + input.engine="v2"（与 graphResume 的判据同源）。
// 读不到 run 行（已删 / 恢复前的旧 id）＝归属不明，两边都发：graphCancel 对未知 id 是安全空操作
// （gens/alls 未命中 + scheduler.cancelWhere 零匹配 → 恒返回 true），v1 cancelRun 也只记内存标记。
ipcMain.handle("mindmap:cancel", (_e, runId) => {
  const id = String(runId ?? "");
  let owner = "unknown";
  try {
    const run = dbModule.getMaterialMapRun(id);
    if (run) owner = run.granularity === "v2" || (run.input && run.input.engine === "v2") ? "v2" : "v1";
  } catch { /* 库未就绪 / 行不存在：按归属不明处理 */ }
  if (owner !== "v2") mindmapEngine.cancelRun(id);
  if (owner !== "v1") getMindmapEngineV2().graphCancel({ runId: id });
  return true;
});
ipcMain.handle("mindmap:list", (_e, documentId) => dbModule.listMaterialMaps(documentId));
ipcMain.handle("mindmap:get", (_e, id) => dbModule.getMaterialMap(id));
ipcMain.handle("mindmap:getActive", (_e, documentId, scopeAnchor) => dbModule.getActiveMaterialMap(documentId, scopeAnchor || "book"));

/**
 * 批 4 Task 15（规格 §5.3「图谱页签」）：把已发布导图读成侧栏用的**目录树**（节点标题 + 自有区间 + 层级）。
 * **只消费不切分**：区间一律经 `mindmapCore.buildExtractionModel` 算（与生成/深挖同一实现面），
 * 渲染层不复制任何区间算法。结点自身展示用 `nodeRange`（父扣子后的**净区间**）——
 * 这与「父卡覆盖区间」不同：目录树要的是"这个节点自己讲哪一段"。
 * 参数：documentId + 内核给的两样东西（TOC 项与提取单元锚）——渲染层持有内核，故由它传入。
 * 无已发布导图 ⇒ 返回 null（侧栏据此不渲染该页签）。
 */
ipcMain.handle("mindmap:mapTree", (_e, documentId, tocItems, unitAnchors) => {
  try {
    const map = dbModule.getActiveMaterialMap(String(documentId), "book");
    if (!map || !map.structure) return null;
    const toc = Array.isArray(tocItems) ? tocItems : [];
    const units = Array.isArray(unitAnchors) ? unitAnchors.map(String) : [];
    // 无内核锚（如 PDF 无目录/未就绪）⇒ 没有坐标系，宁可不显示也不给假数据
    if (!units.length) return null;
    const core = require("./mindmapCore");
    const nodes = Array.isArray(map.structure.nodes) ? map.structure.nodes : [];
    // 把已发布导图的节点树映射回 TOC 结构：节点带 anchor 时按锚挂回，缺则按标题兜底
    const byAnchor = new Map();
    for (const n of nodes) {
      const a = String(n.anchor || "").split("#")[0];
      if (a) byAnchor.set(a, n);
    }
    // 两项实测要点：
    // ① 内核 TOC 用 `href`（子项字段名 `subitems`），而 buildTocTree 读 `anchor`——字段名不先适配就全算成 [0,0]；
    // ② **层级来自导图自身**（节点的 parentId 链），不是 TOC 的嵌套——目录通常是平铺的
    //    （合成书 4 章全在一层），照 TOC 的 depth 走会让所有节点都是第 0 层、缩进恒等（实测踩过）。
    const depthOf = (n) => {
      let d = 0;
      let cur = n;
      const seen = new Set();
      while (cur && cur.parentId && cur.parentId !== "root" && !seen.has(cur.id)) {
        seen.add(cur.id);
        cur = nodes.find((x) => String(x.id) === String(cur.parentId));
        if (!cur) break;
        d += 1;
        if (d > 32) break;
      }
      return d;
    };
    const items = [];
    const walk = (list) => {
      for (const t of list) {
        const rawHref = String(t.href || t.anchor || "");
        const key = rawHref.split("#")[0];
        const hit = byAnchor.get(key) || nodes.find((n) => String(n.title || "") === String(t.label || ""));
        if (hit) {
          items.push({
            id: String(hit.id ?? key ?? t.label ?? ""),
            label: String(hit.title || t.label || "(无标题)"),
            anchor: rawHref,
            depth: depthOf(hit)
          });
        }
        const kids = Array.isArray(t.subitems) ? t.subitems : Array.isArray(t.children) ? t.children : [];
        if (kids.length) walk(kids);
      }
    };
    walk(toc);
    if (!items.length) return null;
    // 区间：仅对能解析出锚的条目算（无锚条目 range 为空 ⇒ 不显示占比条）。
    // 注意：内核 TOC 用 `href`，而 buildTocTree 读的是 `anchor`——必须**先适配字段名**再喂给共享实现，
    // 否则所有区间都会算成 [0,0]（实测：页签出得来但占比条全为 0）。
    const adapter = (list) =>
      (Array.isArray(list) ? list : []).map((t) => ({
        anchor: String(t.href || t.anchor || ""),
        label: String(t.label || ""),
        children: adapter(t.subitems || t.children)
      }));
    const tocForCore = adapter(toc);
    const tree = core.normalizeTocTree(core.buildTocTree(tocForCore, String(map.title || "地图")), String(map.title || "地图"));
    const model = core.buildExtractionModel(tree, units);
    const withRange = items.map((it) => {
      const f = model.flat.find((x) => {
        const b = String(x.node.anchor || "").split("#")[0];
        return b && b === String(it.anchor || "").split("#")[0];
      });
      const r = f ? model.nodeRange.get(model.nodeKeyOf(f)) : null;
      return { ...it, start: r ? r[0] : 0, end: r ? r[1] : 0 };
    });
    return { title: String(map.title || ""), items: withRange, unitCount: units.length };
  } catch {
    // 图谱目录是增强信息：算不出来就不显示该页签，不影响阅读
    return null;
  }
});
ipcMain.handle("mindmap:setActive", (_e, id) => dbModule.setActiveMaterialMap(id));
ipcMain.handle("mindmap:delete", (_e, id) => dbModule.deleteMaterialMap(id));
ipcMain.handle("mindmap:runs", (_e, documentId) => dbModule.listMaterialMapRuns(documentId));
ipcMain.handle("mindmap:learningStatus", (_e, documentId, nodeIds) => dbModule.listMindmapLearningStatus(documentId, nodeIds || []));

// ============ 材料导图 v2（D192 / MINDMAP-V2-IMPL-PLAN §4.2，T4 接线）============
// 引擎为单例（electron/mindmapEngineV2.js，依赖全部注入）；懒创建——首次 IPC 调用时才建，
// 与 v1 handler 同样在调用时才取 dbModule / ai / readSettings，不依赖模块加载顺序。
// store 门面＝db.js 导出的同名函数子集（签名同 tests/lib/mindmapMemoryStore.cjs）。
const MINDMAP_V2_STORE_FNS = [
  "createMaterialMapV2", "commitMaterialMapJob", "listMaterialMapNodes", "listMaterialMapEdges",
  "setMaterialMapNodeExplain", "setMaterialMapView", "setMaterialMapArgument", "countMaterialMapCallsSince",
  "getMaterialMap", "getActiveMaterialMap", "deleteMaterialMap",
  "saveMaterialMapCall", "listMaterialMapCalls", "getMaterialMapShard", "saveMaterialMapShard",
  "createMaterialMapRun", "updateMaterialMapRun", "getMaterialMapRun", "listMaterialMapRuns"
];
let mindmapEngineV2Singleton = null;
function getMindmapEngineV2() {
  if (mindmapEngineV2Singleton) return mindmapEngineV2Singleton;
  const store = {};
  for (const name of MINDMAP_V2_STORE_FNS) {
    store[name] = (...args) => dbModule[name](...args);
  }
  const { createMindmapEngineV2 } = require("./mindmapEngineV2");
  mindmapEngineV2Singleton = createMindmapEngineV2({
    store,
    chatStream: (opts, send) => chatStream(opts, send),
    readSettings: () => readSettings(),
    getAIConfig: () => getAIConfig(),
    getPromptTemplate: (scope) => getPromptTemplate(scope),
    // 仅「生成整图」「深挖全部」两类 run 走既有指示器通道
    broadcastChanged: (payload) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send("mindmap:changed", payload);
      }
      // D314 修订 → v49.170 / D340：生成 / 深挖 run 完成（含部分完成）→ 该文档已读单元入原文术语队列（mapLinkAuto 已停止派发）
      if (payload && (payload.stage === "completed" || payload.stage === "partial") && payload.documentId) {
        try { void getSourceTermsAuto().notifyDocument(payload.documentId); } catch { /* 术语抽取失败不影响导图 */ }
      }
    },
    broadcastDelta: (payload) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send("mindmap:delta", payload);
      }
      // 单节点展开等不走 changed 广播的增量：该文档 15 秒内没有新增量后再排队（重复排队无害：coverage 的 text_hash 去重）
      const docId = payload && payload.documentId;
      if (docId) {
        clearTimeout(mapLinkDeltaTimers.get(docId));
        mapLinkDeltaTimers.set(docId, setTimeout(() => {
          mapLinkDeltaTimers.delete(docId);
          try { void getSourceTermsAuto().notifyDocument(docId); } catch { /* 术语抽取失败不影响导图 */ }
        }, 15000));
      }
    }
  });
  return mindmapEngineV2Singleton;
}
ipcMain.handle("mindmap:graphLoad", (_e, p) => getMindmapEngineV2().graphLoad(p));
// full 模式：原文送完（会话就绪）→ 全部单元入原文术语队列；会话刚就绪也顺带重试此前因会话未就绪而留在队列的条目
function afterGraphFeed(r, p) {
  try {
    const doc = p && p.documentId;
    if (doc != null) {
      void getSourceTermsAuto().onDocumentReady(String(doc));
      void getSourceTermsAuto().poke();
    }
  } catch { /* 不影响原文送入 */ }
  return r;
}
ipcMain.handle("mindmap:graphFeed", (_e, p) => afterGraphFeed(getMindmapEngineV2().graphFeed(p), p));
ipcMain.handle("mindmap:graphEstimate", (_e, p) => getMindmapEngineV2().graphEstimate(p));
ipcMain.handle("mindmap:graphRebuildArgument", (_e, p) => getMindmapEngineV2().graphRebuildArgument(p));
ipcMain.handle("mindmap:graphGenerate", (_e, p) => getMindmapEngineV2().graphGenerate(p));
ipcMain.handle("mindmap:graphExpand", (_e, p) => getMindmapEngineV2().graphExpand(p));
ipcMain.handle("mindmap:graphExpandAll", (_e, p) => getMindmapEngineV2().graphExpandAll(p));
ipcMain.handle("mindmap:graphExplain", (_e, p) => getMindmapEngineV2().graphExplain(p));
ipcMain.handle("mindmap:graphCancel", (_e, p) => getMindmapEngineV2().graphCancel(p));
ipcMain.handle("mindmap:graphResume", (_e, p) => getMindmapEngineV2().graphResume(p));
ipcMain.handle("mindmap:graphSetView", (_e, p) => getMindmapEngineV2().graphSetView(p));
ipcMain.handle("mindmap:graphMetrics", (_e, p) => getMindmapEngineV2().graphMetrics(p));
ipcMain.handle("mindmap:graphNodeText", (_e, p) => getMindmapEngineV2().graphNodeText(p));
// 阅读透镜（2026-10-18）：阅读位置 → 图谱节点；为所在章节生成前确保有 v2 版本
ipcMain.handle("mindmap:graphLocate", (_e, p) => getMindmapEngineV2().graphLocate(p));
ipcMain.handle("mindmap:graphEnsureMap", (_e, p) => getMindmapEngineV2().graphEnsureMap(p));
ipcMain.handle("mindmap:graphNodeAnchors", (_e, p) => getMindmapEngineV2().graphNodeAnchors(p));

// v46（M14-UM2，§4.18-7/8）：制卡记忆接地检索——Stage A 本地宽召回（memoryRetrieve 纯函数）。
// 调用方（渲染层 cards.ts）只在模板 situationRequired=1 且开关开启时到达这里；
// 无 Key 也跳过（§6.7.3「无 Key 零检索」——检索结果只服务即将发出的 AI 调用）。
ipcMain.handle("memory:retrieve", async (_e, payload) => {
  // v48.114（D159）：用户记忆暂时移除——接地检索恒回 disabled（调用方按「未开启」短路，零 AI 调用）。
  // 检索实现体原样保留在下方；重实装时删去本早退即可（契约 §4.18 / §6.7 冻结）。
  void payload;
  return { ok: false, reason: "disabled", block: null, hitTopics: [] };
  /* eslint-disable no-unreachable */
  const p = payload || {};
  const mctx = memoryCtx();
  const cfg = memoryTidy.readMemoryConfig(mctx);
  if (!cfg.enabled) return { ok: false, reason: "disabled", block: null, hitTopics: [] };
  if (!(await mctx.hasKey())) return { ok: false, reason: "no-key", block: null, hitTopics: [] };
  const dir = memoryStore.resolveMemoryDir(mctx.userData);
  memoryStore.ensureTree(dir);
  const usage = memoryStore.usageStats(dir);
  const topicFiles = usage.topics.map((t) => ({ ...t, content: memoryStore.readText(dir, t.rel) || "" }));
  const domains = dbModule.listCardDomainsForDocument(String(p.documentId || ""));
  const lifeDomains = memoryRetrieve.lifeDomainsForUdc(domains);
  const terms = memoryRetrieve.extractSignalTerms({ title: p.title, section: p.section, text: p.text });
  const picks = memoryRetrieve.pickTopics(topicFiles, { lifeDomains, terms });
  const built = memoryRetrieve.buildMemoryBlock({
    coreText: memoryStore.readText(dir, memoryStore.CORE_FILE),
    indexText: memoryStore.readText(dir, memoryStore.INDEX_FILE),
    topicPicks: picks,
    budgets: memoryTidy.injectBudgetsFor(cfg)
  });
  return {
    ok: true,
    block: built ? built.block : null,
    hitTopics: built ? built.hitTopics : [],
    usedChars: built ? built.usedChars : 0,
    lifeDomains,
    signals: terms.length
  };
});

// 捕获窗口（与全局快捷键同一入口，供设置页「试一下」与端到端测试复用）
ipcMain.handle("capture:toggle", () => {
  quickCapture.toggleCapture();
  return true;
});
ipcMain.handle("capture:hide", () => {
  quickCapture.hideCapture();
  return true;
});
ipcMain.on("capture:ready", () => quickCapture.onRendererReady());

// 全局快捷键组状态 / 重注册
ipcMain.handle("shortcuts:status", () => quickCapture.getStatus());
ipcMain.handle("shortcuts:apply", () => quickCapture.applyGlobalShortcuts());

// 「添加学习材料」：主窗口前置 + 就地弹出添加模态（不切换视图，阅读位置与复习会话原地保留）
ipcMain.handle("library:requestAdd", () => sendToMainWindow("library:openAddMaterial"));

// v49.14（D187）：系统亮/暗主题跟随——窗口/任务栏图标与托盘 mono 就地换色。
// 浅色系统=纸底绿线主图标、深色系统=深林底白线图标；托盘＝单色 mark 反色（深色任务栏用白）。
// 纯主进程表现层：BrowserWindow.setIcon / Tray.setImage 均支持运行时热替换，零 IPC、零设置键。
function applyThemeIcons() {
  const dark = nativeTheme.shouldUseDarkColors;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setIcon(path.join(__dirname, "icons", dark ? "icon-dark.png" : "icon-light.png"));
    }
  } catch {
    /* 换图失败不阻断 */
  }
  try {
    tray.refreshIcon();
  } catch {
    /* 托盘未就绪时静默 */
  }
}
nativeTheme.on("updated", applyThemeIcons);

function createWindow() {  // 防重入：已存在**主窗口**时不再创建（macOS activate 与启动路径共用此函数）
  // D123：不能再按 getAllWindows().length 判断——隐藏常驻的快速记录/制卡台窗口也计入，会让主窗口关掉后再也建不出来
  if (mainWindow && !mainWindow.isDestroyed()) return;
  const win = new BrowserWindow({
    width: 1100,
    height: 750,
    // 批 4 Task 14（规格 §5.3）：摘录页出现批注栏时是「卡面 + 280px 栏」两列，
    // 窄于此版心会挤压正文——给窗口一个下限（1120/640 与两列布局同批裁定）。
    minWidth: 1120,
    minHeight: 640,
    frame: false,
    // v49.14（D187）：窗口/任务栏图标按系统主题取亮/暗变体（运行时切换由 applyThemeIcons 跟随）
    icon: path.join(__dirname, "icons", nativeTheme.shouldUseDarkColors ? "icon-dark.png" : "icon-light.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: ["--bdi-role=main"], // D248：BDI 桥按窗口角色裁剪（T5）
      // v28：PDF 原生阅读依赖 rAF 驱动渲染循环——窗口遮挡时 Chromium 暂停 rAF 会导致
      // pdf.js 渲染任务永远停在 RUNNING（实测白轮廓/黑屏/看似无响应），阅读器禁用节流
      backgroundThrottling: false
    }
  });
  // 阅读内核导航防护（v20）：渲染层发起的任何页面级导航一律拦截——
  // EPUB 正文内的相对链接会把窗口导到不存在的 file:// 地址导致整窗白屏。
  // 仅放行同页刷新（复习页「刷新」按钮用 location.reload()；hash 变化不触发本事件）。
  win.webContents.on("will-navigate", (event, url) => {
    if (url.split("#")[0] === win.webContents.getURL().split("#")[0]) return;
    event.preventDefault();
  });
  // window.open / target=_blank：http(s) 交系统浏览器，其余一律拒绝开新窗口
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
  mainWindow = win;
  // D123：关闭＝收进系统托盘继续运行（app.closeToTray，默认按平台 C-28/D-09：win/mac 开、linux 关）；
  // 托盘「退出」/ app.quit 才真销毁
  win.on("close", (e) => {
    if (appQuitting) return;
    // D224：开发模式（--dev-server）未显式设置时关闭窗口直接退出，避免开发实例藏在托盘里占库/占端口。
    const devMode = devServer.isDevServerMode(app);
    let toTray = !devMode;
    try {
      toTray = closeToTrayEnabled(readSettings().app?.closeToTray, { dev: devMode });
    } catch {
      /* 读不到设置按默认（开发模式直接退出；packaged 按平台默认收进托盘） */
    }
    if (!toTray) return;
    e.preventDefault();
    win.hide();
    // 每次启动只提示一次（内存标记，不新增设置键）
    if (!trayHinted) {
      trayHinted = true;
      tray.hintHidden();
    }
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
    // 关闭未被收进托盘（closeToTray 关闭）＝用户要退出：隐藏常驻的小窗口不会触发 window-all-closed，需显式退出
    if (!appQuitting && process.platform !== "darwin") app.quit();
  });
  // 加载顺序（v11.2）：dist 存在则直接用（生产产物优先，避免 devURL 连接超时挂起导致白屏）；
  // dist 不存在（纯开发场景）才走 vite dev server，失败再报错
  // D192 修订：`npm run dev` 显式传 --dev-server（脚本里 wait-on 已确认 dev server 就绪）→ 优先 dev server，
  // 否则旧 dist 会盖住最新源码（2026-10-18 用户实测：dev 下仍跑旧页面）。npm start / 打包版行为不变。
  // D239：规则与地址统一收在 electron/devServer.js（四个窗口同一实现，地址不再写死）。
  devServer.loadAppPage(win, { app, fs, distFile: path.join(__dirname, "../dist/index.html"), page: "" });
}

app.whenReady().then(async () => {
  // v49.8（D182）：主进程界面语言——窗口创建前装载（托盘/对话框首帧即正确语言）
  mainI18n.initMainLocale(SETTINGS_FILE);
  // D143（v48.98）T2：原此处的 screenCapture.warmup()（+8s 抓 1×1 缩略图）已删除——
  // desktopCapturer 首次调用 2.3~2.8s 一次性初始化会同步阻塞主进程（诊断 R2/§4 T2）；
  // 改为首次真实截图时自然承担（screenCapture.start 内记录首次耗时）。
  // v48.75（D119）：生命周期锚点——区分「进程启动」（init 横幅）与「窗口就绪」（本行），
  // 两者之间崩溃/卡死时日志可判读。
  appLog.log("INFO", "app", "app ready");
  // D224：开发服务器 watchdog——Vite 被杀/终端关闭后，旧的 dev 实例不能继续占库；
  // 仅 --dev-server 且未打包时启用，30 秒（6×5s）连续不可用即退出。
  if (devServer.isDevServerMode(app)) startDevServerWatchdog();
  // v48.80（D124 / 设计稿 §9.1）：应用启动后 20 秒后台触发一次学习索引刷新（回调里再查总开关）
  setTimeout(() => {
    if (learnerRefresh.learnerEnabled()) void learnerRefresh.refresh();
  }, 20000);
  // v49.154 / D323 / A2：启动后约 60 秒后台预取知识点挂靠的全谱节点的边分片（完整库 / 联网关闭时不发请求；失败静默退避）
  setTimeout(() => {
    try { void require("./kgService").prefetchAtlasEdges().catch(() => {}); } catch { /* ignore */ }
  }, 60000);
  // v49.156 / D325：启动后约 65 秒补报上次未成功的确认关系（开关关闭时零动作；失败静默）
  setTimeout(() => {
    try { void require("./atlasShare").retryPending().catch(() => {}); } catch { /* ignore */ }
  }, 65000);
  // D314 修订：启动后约 20 秒后台扫描一次：补挂靠还有未处理节点的活动导图
  setTimeout(() => {
    try { void getMapLinkAuto().sweep(); } catch { /* ignore */ }
    // S8：已读但尚无 coverage 的单元补入原文术语队列（会话未就绪的条目留队，等 graphFeed 的 poke）
    try { void getSourceTermsAuto().sweep(); } catch { /* ignore */ }
  }, 20000);
  // v49.148 / D317：启动后约 40 秒判断一次材料层候选对子的关系（无 AI 配置时什么都不做）
  scheduleKgEdgeJudge(40000);
  // C-25：macOS 需要应用菜单（Cmd+C/V/X/A/Z 与 Cmd+Q 依赖菜单 role 生效）；非 mac 返回 null 保持无菜单栏现状
  require("./appMenu").applyAppMenu();
  // C-09：收紧默认 session 的权限请求与检查（必须早于任何窗口创建；四窗口均未使用自定义 partition）
  installPermissionHandlers(session.defaultSession);
  // 先建窗口立即给用户视觉反馈，数据库并行初始化（v10.2 启动优化）
  createWindow();
  // D143（v48.98，T4）：窗口原生创建（实测 219ms 级）与后续协议注册/待恢复检查/initDb 之间
  // 显式让出——避免「建窗 + 全部初始化」合成一段连续 >300ms 的启动空洞（空库场景实测主因）。
  await new Promise((r) => setImmediate(r));
  // v45.1（用户反馈「书架封面偶尔加载失败」）：协议注册必须先于 await initDb()——窗口先行 +
  // 渲染层先挂载时，封面 <img> 可能抢在协议 handler 注册前发出请求而永久失败（img 无自动重试）。
  // 两个 handler 都只读磁盘文件、不依赖数据库，提前注册无副作用。
  const BOOKASSET_TYPES = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
    gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    // v32（M7）：词典发音音频（dict-audio 经 bookasset 播放）
    mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac",
    // D458：导入材料里的其余图片与音视频格式
    bmp: "image/bmp", avif: "image/avif", flac: "audio/flac", mp4: "video/mp4", webm: "video/webm"
  };
  protocol.handle("bookasset", async (request) => {
    const file = resolveBookassetPath(app.getPath("userData"), request.url);
    if (!file) return new Response("bad request", { status: 400 });
    try {
      const ext = path.extname(file).slice(1).toLowerCase();
      return await bookFiles.serveFile(file, BOOKASSET_TYPES[ext] || "application/octet-stream", request.headers.get("range"));
    } catch {
      return new Response("not found", { status: 404 });
    }
  });
  // D369: hashed image cache only; malformed, missing and non-image files resolve to 404.
  protocol.handle("nuiimg", (request) => {
    const image = readCachedImage(app.getPath("userData"), request.url);
    return image ? new Response(image.bytes, { headers: { "content-type": image.mime, "x-content-type-options": "nosniff" } }) : new Response(null, { status: 404 });
  });
  setTimeout(() => genuiImage.maintainCache(), 5000).unref?.();
  // D392：TTS 缓存音频（损坏 / 非音频 / 越界路径一律 404）
  protocol.handle("nuitts", (request) => {
    const clip = tts.readClip(request.url);
    return clip
      ? new Response(clip.bytes, { headers: { "content-type": clip.mime, "content-length": String(clip.bytes.length), "accept-ranges": "none", "x-content-type-options": "nosniff" } })
      : new Response(null, { status: 404 });
  });
  // D438：MDict 随包的图片与发音（只读）
  protocol.handle("nuidict", (request) => {
    const r = mdictStore.serve(mdictSources(true), request.url);
    return new Response(r.body, { status: r.status, headers: r.headers });
  });
  setTimeout(() => tts.maintainCache(), 8000).unref?.();
  // D459：旧版只记了原文件位置的词典，启动后在后台补存进软件
  setTimeout(() => void mdictStore.adoptAll(() => mdictSources(true)).catch(() => {}), 15000).unref?.();

  // M6-2 修订（v28）：pdfres:// 协议——供 pdf.js 加载 cMap/标准字体/ICC/JSXX-wasm 四类资源
  // （host=cmaps|standard_fonts|iccs|wasm，path=文件名；缺 icc/wasm 时渲染任务会卡死在 loading 态）。
  // 资源基目录优先 dist/pdfjs（构建产物），纯 dev（无 dist）回退 public/pdfjs。
  const pdfjsResBase = fs.existsSync(path.join(__dirname, "../dist/pdfjs"))
    ? path.join(__dirname, "../dist/pdfjs")
    : path.join(__dirname, "../public/pdfjs");
  const PDFRES_DIRS = new Set(["cmaps", "standard_fonts", "iccs", "wasm"]);
  protocol.handle("pdfres", (request) => {
    try {
      const url = new URL(request.url);
      const dir = url.hostname;
      if (!PDFRES_DIRS.has(dir)) {
        return new Response("bad request", { status: 400 });
      }
      const filename = decodeURIComponent(url.pathname).replace(/^\//, "");
      if (!/^[A-Za-z0-9._-]+$/.test(filename)) {
        return new Response("bad request", { status: 400 });
      }
      const root = path.resolve(pdfjsResBase);
      const file = path.resolve(root, dir, filename);
      if (!file.startsWith(root + path.sep)) {
        return new Response("bad request", { status: 400 });
      }
      const data = fs.readFileSync(file);
      const ext = path.extname(file).slice(1).toLowerCase();
      const types = { ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", pfb: "application/octet-stream", bcmap: "application/octet-stream" };
      return new Response(data, { headers: { "content-type": types[ext] || "application/octet-stream" } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  });
  // M2：若有待恢复备份（restore-pending.json），先换入数据文件再初始化数据库
  try {
    // B-12（审计）：返回值原来被整个丢掉 —— 恢复静默空转时用户得不到任何提示。
    const applied = backup.applyPendingRestore();
    if (applied && applied.ok === false) {
      console.error("[backup] 恢复未完成：暂存区为空或不可用，已保留标记以便下次启动重试（restored=0）");
    }
    // D290（F43 F1-5，§7.6 失败必须可见）：换入成功但备份包里缺了部分资产文件（用户解包删图等）——
    // 库行仍登记这些图，打开书才会发现图没了。启动期弹四语告警把缺失清单告诉用户，不再静默「假成功」。
    if (applied && Array.isArray(applied.missing) && applied.missing.length > 0) {
      const n = applied.missing.length;
      const list = applied.missing.slice(0, 20).join("\n") + (n > 20 ? "\n…" : "");
      dialog.showMessageBoxSync({
        type: "warning",
        title: mainI18n.tMain("恢复完成，但部分图片缺失"),
        message: mainI18n.tMain("备份恢复成功，但有 {n} 个图片文件在备份包里缺失。").replace("{n}", String(n)),
        detail: `${mainI18n.tMain("这些图片对应的卡片仍会显示，但图片本身已丢失。建议从原始备份重新恢复。缺失清单：")}\n${list}`,
        buttons: [mainI18n.tMain("知道了")]
      });
    }
  } catch (err) {
    console.error("[backup] 应用待恢复数据失败：", err);
  }
  // D143（v48.98，T4）：显式让出——createWindow/协议注册/待恢复检查段与 initDb 段拆成两个宏任务，
  // 避免「窗口原生创建 + 建表迁移」合成一段连续 >300ms 的启动空洞（诊断 §3 R4 / §4 T4）。
  await new Promise((r) => setImmediate(r));
  // C-10：库比程序新（DB_TOO_NEW）→ 提示升级并退出，绝不写这份数据；其他错误保持原样上抛
  try {
    // C-40a：数据目录显式注入（与解耦前 app.getPath("userData") 取值完全相同）——db.initDb
    // 收到后同步 settingsStore.configure，settings.json 与库文件保证同目录。
    await initDb({ dataDir: app.getPath("userData") });
  } catch (e) {
    if (e && e.code === "DB_TOO_NEW") {
      dialog.showMessageBoxSync({
        type: "error",
        title: mainI18n.tMain("数据版本过新"),
        message: e.message,
        detail: `${mainI18n.tMain("数据文件夹：")}${app.getPath("userData")}\n${mainI18n.tMain("本程序不会修改这份数据。")}`,
        buttons: [mainI18n.tMain("退出")]
      });
      app.exit(1);
      return;
    }
    throw e;
  }
  // D315：启动后延迟为「已挂靠但缺快照」的全谱编号补快照（缓存；失败静默，不挡启动）
  setTimeout(() => { void require("./atlasSnapshot").ensureMissing().catch(() => {}); }, 8000).unref?.();
  // D248（v49.77）：BDI 在 initDb 之后异步初始化——打开失败/用户关闭只停用采集，不阻塞启动。
  // ready-to-show 前刻意不 await：DDL 与会话修复不进入首窗关键路径（设计稿 §13 启动预算）。
  void behavior.init({
    dataDir: app.getPath("userData"),
    settings: () => readSettings(),
    app,
    powerMonitor,
    windows: () => BrowserWindow.getAllWindows(),
    appVersion: app.getVersion(),
    os: `${process.platform}-${process.arch}`,
    locale: app.getLocale(),
    deviceId: getDeviceId(app.getPath("userData")),
    pull: (q) => dbModule.bdiPull(q),
  }).catch((err) => {
    console.error("[behavior] 初始化失败（BDI 停用，不影响业务）：", err);
  });
  // C-24：放行 library:list 的启动闸（见 handler 注册处注释）
  // D470：先补齐存量 MOBI / AZW3 的封面，书架首次列出即带封面；没有待补的书时只有一次查询
  await dbModule.backfillEbookCovers().catch((err) => console.warn("[ebook-cover] 补封面失败：", err && err.message));
  resolveDbReadyGate();
  // D143（v48.98，T4）：post-initDb 初始化（quickCapture/workbench/tray/pluginHost 注册 + 记忆补跑 +
  // 导图对账）移入下一个宏任务——原实现它们与 initDb 共用同一连续宏任务（实测合成 ~730ms 启动空洞）；
  // 顺序与错误语义不变（各自 try/catch），只是不再拖长启动关键段。
  await new Promise((r) => setImmediate(r));
  // v36（M8-A）：全局快捷键组初始化（快速记录 / 添加学习材料）+ 随系统启动同步（失败在设置页可见）
  try {
    quickCapture.init({
      db: dbModule,
      readSettings,
      writeSettings,
      sendToMain: (channel) => sendToMainWindow(channel),
      toggleWorkbench: () => workbenchWindow.control("toggle"),
      triggerQuickDict: () => void dictWindow.trigger()
    });
  } catch (err) {
    console.error("[quickCapture] 初始化失败：", err);
  }
  // D123：独立制卡台窗口 + 系统托盘（失败不阻塞启动）
  try {
    workbenchWindow.init({ readSettings });
    dictWindow.init({ readSettings, enabled: () => quickCapture.getStatus().quickDict.enabled, explain: (text) => workbenchWindow.explain(text) });
    tray.init({
      showMain: () => {
        if (!focusMainWindow()) createWindow();
      },
      toggleWorkbench: () => workbenchWindow.control("toggle"),
      // v48.114（D159）：快速记录暂时移除——托盘「快速记录」项随 tray.js 同步退役（代码保留）
      quit: () => app.quit()
    });
  } catch (err) {
    console.error("[workbench] 托盘/独立窗口初始化失败：", err);
  }
  // v48.89（D132）：插件/主题宿主——只注入 settings.json 读写入口并注册 plugins:* IPC；
  // 扫描惰性（渲染层首次 plugins:list / rescan 才读插件目录），坏插件在场不阻塞启动（§4.7）
  try {
    pluginHost.init({ readSettings, writeSettings });
  } catch (err) {
    console.error("[pluginHost] 初始化失败：", err);
  }
  // v49.6（D180）：软件更新——update:* 四通道 + 启动 15s 延迟自动检查（仅打包版 GitHub 渠道，
  // Store/dev/e2e 与开关关闭均跳过；联网面与例外登记见 §7.2）。事件推送不聚焦窗口（托盘隐藏态照投）。
  try {
    updater.init({
      readSettings,
      log: appLog,
      sendToMain: (channel, payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
      }
    });
  } catch (err) {
    console.error("[updater] 初始化失败：", err);
  }
  // M2：每日首次启动自动滚动备份（设置可关；失败不阻塞启动）
  // D143（v48.98，T1）：不再在 whenReady 链上 await——原实现在此同步等待 40~90s 备份全链
  // （835MB quick_check + 快照 + JSZip + 写盘，诊断 STARTUP-LAG-DIAGNOSIS §3 R1）把主进程
  // UI 线程按在启动段上（点击 15s 无反应实测）。现改为窗口可交互后延迟 30s 后台触发，
  // 构建已 worker 化（backup.js）；失败仍只记日志。autoBackup 语义不变：每天一份、
  // 当日已有即跳过、失败/中断不破坏既有备份（未完成则下次启动同日重试，`.part` 不冒充可用备份）。
  setTimeout(() => {
    backup
      .autoBackupIfNeeded(backupOpts())
      .then((r) => {
        lastAutoBackup = {
          at: Date.now(),
          ok: !!(r && r.ok),
          skipped: !!(r && r.skipped),
          error: r && !r.ok ? r.error || null : null,
          clockSkewSuspected: !!(r && r.clockSkewSuspected),
          integrityWarning: !!(r && r.integrityWarning)
        };
        if (r && !r.ok) console.error("[backup] 自动备份失败：", r.error);
        // C-23：主库快照 quick_check 不通过 → 已暂停删除旧备份（轮换被 autoBackupIfNeeded 拦下）。
        // 推送渲染层提示用户保留备份并导出诊断信息；设置页通知框（D206）经 lastAuto 同源提示。
        if (r && r.integrityWarning) {
          console.error("[backup] 数据库完整性检查发现问题，已暂停删除旧备份：", r.integrity);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("backup:integrityWarning", { message: r.integrityWarning, integrity: r.integrity });
          }
        }
      })
      .catch((err) => {
        lastAutoBackup = {
          at: Date.now(),
          ok: false,
          skipped: false,
          error: err instanceof Error ? err.message : String(err),
          clockSkewSuspected: false,
          integrityWarning: false
        };
        console.error("[backup] 自动备份失败：", err);
      });
  }, 30000);
  // D117（v48.73）：启动空闲补齐旧档 sidecar（备份列表零解压加速缓存，诊断报告 §4.1）。
  // 延迟 5s 让启动流程先落定；后台串行 worker 解析、不阻塞主进程（worker_threads，§4.2）。
  // 失败只影响下次列表速度（回退 zip 解析），不影响正确性——sidecar 是缓存，zip 本体是事实源。
  // D143 复审 M3：同批清扫 backups/ 中断残留（.snapshot-* 孤儿 / 跨日 .part；绝不误删在途备份）。
  setTimeout(() => {
    try {
      Promise.resolve(backup.backfillSidecars())
        .then((r) => {
          if (r && (r.written || r.swept || r.snapshotsSwept || r.partsSwept)) console.log(`[backup] sidecar 补齐：补写 ${r.written}、回收孤儿 ${r.swept}、清残留快照 ${r.snapshotsSwept || 0}、清过期 .part ${r.partsSwept || 0}（${r.dir}）`);
        })
        .catch((err) => console.error("[backup] sidecar 补齐失败：", err));
    } catch (err) {
      console.error("[backup] sidecar 补齐失败：", err);
    }
  }, 5000);
  // C-22：启动 5 分钟后资产孤儿清扫——只自愈删除 .part 中断残留；真正无主的孤儿文件
  //（可能是恢复备份/手工搬运留下的）只记日志不自动删（回收属 D-06 产品决策）。失败不阻塞启动。
  setTimeout(() => {
    try {
      const r = dbModule.sweepOrphanAssetFiles({ dryRun: false, partOnly: true });
      if (r && !r.skipped && r.orphans.length) {
        console.log(`[assets] 孤儿清扫：删 .part ${r.removed.length} 个、仅登记未删 ${r.keptForDecision.length} 个（回收属 D-06）：${r.orphans.slice(0, 20).join("、")}${r.orphans.length > 20 ? "…" : ""}`);
      }
    } catch (err) {
      console.error("[assets] 孤儿清扫失败：", err);
    }
  }, 300000);
  // v48.114（D159）：用户记忆暂时移除——启动补跑（memoryTidy.startupBackfillIfDue）停摆；
  // memoryTidy 模块与 memory:* IPC 原样保留，重实装时按 §6.7 冻结契约回接。
  // v48.11（§3.8）：导图僵尸对账——上次运行被关闭/中断时 run 行会永远停在 running（实测两条），
  // 启动时统一收敛为 failed_timeout；已完成分片保留在缓存，重新生成自动续跑。失败不阻塞启动。
  try {
    // A-8（审计）：{ all: true } = 无视年龄全部收敛（启动时所有 running/estimating/pending 都是上个进程的孤儿）
    const n = dbModule.reconcileStaleMaterialMapRuns(undefined, { all: true });
    // v48.13 P3：收敛为 interrupted（不是 failed）——关掉应用不等于任务失败，续跑零重复计费
    if (n) console.log(`[mindmap] 启动对账：${n} 条运行因应用关闭被标记 interrupted（可继续生成，缓存保留）`);
  } catch (err) {
    console.error("[mindmap] 启动对账失败：", err);
  }
  // v45.1：bookasset / pdfres 两协议已上移到 createWindow() 之后立即注册（封面加载竞态修复），此处不再注册。

  // 首个窗口已在上方先行创建（v10.2 启动优化），此处只做协议注册与生命周期挂接
  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    else focusMainWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

/** D224：开发模式 watchdog——Vite 已经不在了，旧 dev 实例不应继续占着 SQLite/端口。
 *  D239：探测窗口实际连接的 dev server 地址（electron/devServer.js），不再写死 localhost:5173。 */
function startDevServerWatchdog() {
  const url = devServer.devServerUrl();
  const stop = devServer.startWatchdog({
    url,
    onGone: () => {
      appLog.log("INFO", "app", `dev server unavailable (${url}); quitting stale dev instance`);
      app.quit();
    }
  });
  app.on("will-quit", stop);
}

// v36（M8-A）：退出前把日记节流的待落盘内容强制刷盘 + 注销全局快捷键 + 放行捕获窗口关闭
// （before-quit 早于窗口关闭；prepareQuit 置 quitting 标记，否则捕获窗口的 close 会被拦成隐藏）
app.on("before-quit", () => {
  appQuitting = true;
  updater.shutdown();
  quickCapture.prepareQuit();
  workbenchWindow.prepareQuit();
  dictWindow.prepareQuit();
  tray.destroy();
});

// M7：词典词条库（独立 dictionary.db）退出兜底落盘（正常路径导入后已即时 save）
// v48.80（D124）：learner.db 同样退出兜底落盘（正常路径刷新结束时已 save）
// D137（§3.2-4）：三库显式 close——clean shutdown = WAL 自动 checkpoint + 删 -wal/-shm sidecar
app.on("will-quit", () => {
  void dictDb.saveOnQuit();
  void learnerDb.saveOnQuit();
  // D248（§5.1）：BDI 先 flushSync → sessions.end("quit") → checkpoint → close，再关主库。
  try { behavior.close(); } catch { /* 退出期尽力而为 */ }
  try { dbModule.closeDb(); } catch { /* 退出期尽力而为 */ }
  mdictStore.closeAll();
  try { dictDb.close(); } catch { /* 退出期尽力而为 */ }
  try { learnerDb.close(); } catch { /* 退出期尽力而为 */ }
  // v48.75（D119）：退出横幅（生命周期事件；写失败由 appLog 内部静默）
  appLog.log("INFO", "app", "app quit");
});
