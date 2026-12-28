// D456：查词小窗。快捷键 → 先取词（此时焦点还在原软件）→ 再显示并取得焦点。
// 窗口启动后预先建好并隐藏；关闭＝隐藏。定位在选区下方，放不下时翻到上方，高度随内容。
"use strict";
const { BrowserWindow, app, ipcMain, screen } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const appLog = require("./appLog");
const { loadAppPage } = require("./devServer");
const { tMain } = require("./i18n");
const { createTextGrab, exePath } = require("./textGrab");
const { themeBackground } = require("./workbenchWindow");

const WIDTH = 420;
const MIN_HEIGHT = 40; // 只有查词框时的高度
const GAP = 8;

let win = null, ctx = null, ready = false, quitting = false, pinned = false, grabber = null;
let dragging = null;
let seq = 0, asks = 0, anchor = null, height = MIN_HEIGHT, afterReady = null, onPainted = null;
const asking = new Map();

/** 纯函数：选区矩形 + 工作区 + 内容高度 → 窗口位置。side 一经选定就不再换边，避免内容增长时跳动。 */
function place(rect, area, want, side) {
  const below = area.y + area.height - (rect.y + rect.height + GAP);
  const above = rect.y - GAP - area.y;
  const use = side || (below >= Math.min(480, area.height * 0.5) || below >= above ? "below" : "above");
  const limit = Math.max(MIN_HEIGHT, Math.min(Math.round(area.height * 0.7), use === "below" ? below : above));
  const h = Math.round(Math.max(MIN_HEIGHT, Math.min(want, limit)));
  const x = Math.round(Math.max(area.x + GAP, Math.min(rect.x, area.x + area.width - WIDTH - GAP)));
  const y = Math.round(use === "below" ? Math.min(rect.y + rect.height + GAP, area.y + area.height - h) : Math.max(area.y, rect.y - GAP - h));
  return { side: use, limit, bounds: { x, y, width: WIDTH, height: h } };
}

function layout() {
  if (!win || win.isDestroyed() || !anchor) return;
  const p = place(anchor.rect, anchor.area, height, anchor.side);
  anchor.side = p.side;
  if (anchor.moved) { // 用户拖动过：留在原处，只改高度；下方放不下才上移
    const b = win.getBounds(), area = screen.getDisplayMatching(b).workArea;
    const h = Math.round(Math.max(MIN_HEIGHT, Math.min(height, area.height * 0.7)));
    p.bounds = { x: b.x, y: dragging ? b.y : Math.min(b.y, area.y + area.height - h), width: WIDTH, height: h };
  }
  win.setBounds(p.bounds);
}

function create() {
  if (win && !win.isDestroyed()) return win;
  ready = false;
  const w = win = new BrowserWindow({
    width: WIDTH, height: MIN_HEIGHT, frame: false, show: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, title: tMain("查词"), backgroundColor: themeBackground(),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, additionalArguments: ["--bdi-role=workbench"] }
  });
  w.on("page-title-updated", (e) => e.preventDefault());
  w.on("close", (e) => { if (!quitting) { e.preventDefault(); hide(); } });
  w.on("closed", () => { if (win === w) { win = null; ready = false; } });
  w.webContents.on("will-navigate", (e, url) => { if (url.split("#")[0] !== w.webContents.getURL().split("#")[0]) e.preventDefault(); });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("did-start-loading", () => { ready = false; });
  w.webContents.on("render-process-gone", (_e, d) => { appLog.log("ERROR", "quickDict", `渲染进程退出：${d?.reason || "unknown"}`); if (!w.isDestroyed()) w.destroy(); });
  // 页面没起来时 Esc 也要能收起
  w.webContents.on("before-input-event", (e, input) => { if (!ready && input.type === "keyDown" && input.key === "Escape") { e.preventDefault(); hide(); } });
  loadAppPage(w, { app, fs, distFile: path.join(__dirname, "../dist/dict.html"), page: "dict.html" });
  return w;
}

/** 按住顶栏按钮拖动：系统拖动区收不到点击，所以由这里跟随鼠标。只在拖动期间计时 */
function drag(on) {
  if (dragging) { clearInterval(dragging); dragging = null; if (!on) layout(); }
  if (!on || !win || win.isDestroyed() || !win.isVisible() || !anchor) return;
  const c = screen.getCursorScreenPoint(), b = win.getBounds(), dx = b.x - c.x, dy = b.y - c.y;
  anchor.moved = true;
  dragging = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible()) return drag(false);
    const p = screen.getCursorScreenPoint(), now = win.getBounds();
    if (now.x !== p.x + dx || now.y !== p.y + dy) win.setBounds({ x: p.x + dx, y: p.y + dy, width: WIDTH, height: now.height });
  }, 8);
}

function hide() {
  if (dragging) { clearInterval(dragging); dragging = null; }
  seq++;
  afterReady = null;
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  win.hide();
  // 系统的淡出动画还在播：等它结束再清空内容，否则会看到窗口缩小、跳位
  const mine = seq, w = win;
  setTimeout(() => { if (mine === seq && !w.isDestroyed() && !w.isVisible()) w.webContents.send("dictWin:hidden"); }, 300);
}

/** rect 为 DIP 屏幕坐标 */
async function show(grab, rect) {
  const mine = ++seq;
  const w = create();
  if (!ready) {
    // 刚启动或页面刚重载：最多等 3 秒
    await new Promise((r) => { const t = setTimeout(r, 3000); afterReady = () => { clearTimeout(t); r(); }; });
    if (mine !== seq || w.isDestroyed()) return;
  }
  const area = screen.getDisplayMatching({ x: Math.round(rect.x), y: Math.round(rect.y), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) }).workArea;
  if (!(pinned && w.isVisible())) anchor = { rect, area, side: null, moved: false };
  // 等新内容画好再露出，避免闪一下上次的词
  const painted = new Promise((r) => { const t = setTimeout(r, 80); onPainted = (n) => { if (n === mine) { clearTimeout(t); r(); } }; });
  w.webContents.send("dictWin:grabbed", { seq: mine, grab });
  await painted;
  if (mine !== seq || w.isDestroyed()) return;
  w.setBackgroundColor(themeBackground());
  layout();
  await front(w, () => mine === seq && !w.isDestroyed());
}

/** 显示并取得真正的键盘焦点。w.show() 可能被系统拒绝切换前台，而 Electron 仍报告有焦点，之后也收不到失焦事件 */
async function front(w, current) {
  if (!grabber?.available()) { w.show(); w.focus(); return; }
  const hwnd = Number(w.getNativeWindowHandle().readBigUInt64LE(0));
  w.showInactive();
  let ok = await grabber.activate(hwnd);
  if (!current()) return;
  if (!ok) {
    w.show(); w.focus();
    ok = await grabber.activate(hwnd);
    if (!current()) return;
    if (!ok) appLog.log("WARN", "quickDict", "小窗未能取得前台");
  }
  w.webContents.focus();
}

/** Nutation 自己的窗口不走取词程序（无障碍默认关闭，D341），由页面给出选区 */
function askPage(w) {
  return new Promise((resolve) => {
    const id = ++asks, c = screen.getCursorScreenPoint(), b = w.getContentBounds();
    const done = (r) => { clearTimeout(t); asking.delete(id); resolve(r); };
    const t = setTimeout(() => done(null), 250);
    asking.set(id, { sender: w.webContents, done });
    const inside = c.x >= b.x && c.x < b.x + b.width && c.y >= b.y && c.y < b.y + b.height;
    w.webContents.send("dictWin:ask", { id, point: inside ? { x: c.x - b.x, y: c.y - b.y } : null });
  });
}

const cursorRect = () => ({ ...screen.getCursorScreenPoint(), width: 0, height: 20 });

async function trigger() {
  // 最小化后 Electron 仍可能报告该窗口有焦点：只认看得见的窗口，否则会漏读前台软件
  const own = BrowserWindow.getFocusedWindow();
  let focused = own && own.isVisible() && !own.isMinimized() ? own : null;
  // 看得见也可能是误报：以系统的前台窗口为准
  if (focused && grabber?.available() && (await grabber.isFront(Number(focused.getNativeWindowHandle().readBigUInt64LE(0)))) === false) focused = null;
  if (win && focused === win) return hide();
  const mine = ++seq;
  try {
    if (focused) {
      const r = await askPage(focused);
      if (mine !== seq || r?.handled) return;
      const b = focused.isDestroyed() ? null : focused.getContentBounds();
      return await show(r?.grab ?? null, r?.rect && b ? { x: b.x + r.rect.x, y: b.y + r.rect.y, width: r.rect.width, height: r.rect.height } : cursorRect());
    }
    const g = grabber ? await grabber.grab({ allowCopy: ctx.readSettings()?.app?.dictGrabCopy !== false }) : null;
    if (mine !== seq || g?.reason === "superseded") return;
    const r = g?.ok ? g.rect : null;
    await show(g, r ? screen.screenToDipRect(null, { x: r.x, y: r.y, width: Math.max(1, r.w), height: Math.max(1, r.h) }) : cursorRect());
  } catch (err) {
    appLog.log("ERROR", "quickDict", `打开失败：${err?.message || err}`);
  }
}

/** 启动后与改设置后调用：功能开着才占内存 */
function warm() {
  if (!ctx || quitting || !ctx.enabled()) return;
  grabber?.start();
  create();
}

function init(options) {
  ctx = options;
  if (process.platform === "win32") grabber = createTextGrab({ file: exePath({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath }), log: (level, m) => appLog.log(level, "quickDict", m) });
  const own = (fn) => (e, ...a) => { if (win && !win.isDestroyed() && e.sender === win.webContents) fn(...a); };
  ipcMain.on("dictWin:answer", (e, id, r) => { const q = asking.get(id); if (q && q.sender === e.sender) q.done(r); });
  ipcMain.on("dictWin:open", () => void show(null, cursorRect()));
  ipcMain.on("dictWin:ready", own(() => { ready = true; const f = afterReady; afterReady = null; f?.(); }));
  ipcMain.on("dictWin:painted", own((n) => onPainted?.(n)));
  ipcMain.on("dictWin:resize", own((h) => { if (Number.isFinite(h) && Math.abs(h - height) >= 1) { height = h; if (win.isVisible()) layout(); } }));
  ipcMain.on("dictWin:hide", own(hide));
  ipcMain.on("dictWin:pin", own((on) => { pinned = on === true; }));
  ipcMain.on("dictWin:drag", own((on) => drag(on === true)));
  ipcMain.on("dictWin:explain", own((text) => { hide(); ctx.explain(text); }));
  setTimeout(warm, 4000).unref?.(); // 不与启动抢时间
}

function prepareQuit() {
  quitting = true;
  grabber?.stop();
}

function retitle() {
  if (win && !win.isDestroyed()) win.setTitle(tMain("查词"));
}

module.exports = { init, trigger, warm, retitle, prepareQuit, place };
