// 软件更新（v49.6 / D180；v49.225 / D397 GitHub + CNB 双源）
//
// 版本/平台/分批资格、最终哈希与安装由 electron-updater 裁决；双源清单、出站边界、两次确认，
// 以及安装包的选路、续传与差分（D469，update/downloader.js）由本仓负责。渠道分流与惰性加载保持不变：
// dev / Store / unconfigured / unsupported / M7_TEST_USERDATA 的自动与 IPC 联网路径一律零请求。
const { app, ipcMain, session, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { CHECK_DELAY_MS, MAX_REDIRECTS, normalizeTarget } = require("./update/config");
const { OutboundGuard } = require("./update/outboundGuard");
const { UpdateNetwork } = require("./update/network");
const { UpdateController } = require("./update/controller");
const { DualSourceProvider } = require("./update/provider");
const { UpdateDownloader } = require("./update/downloader");
const { UpdateCache } = require("./update/cache");

const PLACEHOLDER_OWNER = "YOUR_GITHUB_USERNAME";
let sendToMain = null;
let appLogRef = null;
let resolvedSource = null;
let updaterController = null;
let hardBlocked = false;

function log(level, fields) {
  try {
    if (!appLogRef) return;
    const safe = fields && typeof fields === "object" ? fields : { code: String(fields || "") };
    appLogRef.log(level, "updater", JSON.stringify(safe));
  } catch {
    /* 日志永不外溢（D119） */
  }
}

function computeSource() {
  if (!app.isPackaged) return "dev";
  if (process.windowsStore) return "store";
  if (process.platform === "linux" && !process.env.APPIMAGE) return "unsupported";
  try {
    const yml = fs.readFileSync(path.join(process.resourcesPath, "app-update.yml"), "utf-8");
    return yml.includes(PLACEHOLDER_OWNER) ? "unconfigured" : "github";
  } catch {
    return "unconfigured";
  }
}

function source() {
  return resolvedSource === null ? computeSource() : resolvedSource;
}

function fallbackSnapshot() {
  const src = source();
  return {
    source: src,
    enabled: src === "github",
    currentVersion: app.getVersion(),
    state: "idle",
    info: null,
    progress: null,
    error: null,
    revision: 0,
    sources: { github: "pending", cnb: "pending" },
    route: null,
    phase: "idle",
    reason: src === "github" ? null : "channel-unavailable",
    canInstall: false
  };
}

function snapshot() {
  return updaterController ? updaterController.snapshot() : fallbackSnapshot();
}

function readEnabled(readSettings) {
  try {
    return (readSettings().app || {}).updateAutoCheck !== false;
  } catch {
    return false;
  }
}

function isRosetta() {
  if (process.platform !== "darwin" || process.arch !== "x64") return false;
  try {
    return execFileSync("sysctl", ["-in", "sysctl.proc_translated"], {
      encoding: "utf8",
      timeout: 1000,
      stdio: ["ignore", "pipe", "ignore"]
    }).trim() === "1";
  } catch {
    return false;
  }
}

function currentTarget() {
  if (process.platform === "darwin" && (process.arch === "arm64" || isRosetta())) {
    return normalizeTarget({ platform: "darwin", arch: "arm64" });
  }
  return normalizeTarget({ platform: process.platform, arch: process.arch });
}

function configureAutoUpdater(autoUpdater, providerState) {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.disableWebInstaller = true;
  if (autoUpdater.httpExecutor) autoUpdater.httpExecutor.maxRedirects = MAX_REDIRECTS;
  autoUpdater.logger = {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {}
  };
  if (typeof autoUpdater.setFeedURL === "function") {
    autoUpdater.setFeedURL({
      provider: "custom",
      updateProvider: DualSourceProvider,
      state: providerState
    });
  }
}

function loadAutoUpdater() {
  return require("electron-updater").autoUpdater;
}

function createController(src, enabled) {
  const target = currentTarget();
  if (src !== "github" || hardBlocked || !target) {
    return new UpdateController({
      autoUpdater: null,
      network: null,
      guard: null,
      releaseSource: src,
      currentVersion: () => app.getVersion(),
      target,
      installCapable: false,
      enabled: false,
      emit: (event) => sendToMain && sendToMain("update:event", event),
      log
    });
  }
  const autoUpdater = loadAutoUpdater();
  const controller = new UpdateController({
    autoUpdater,
    network: null,
    guard: null,
    releaseSource: src,
    currentVersion: () => app.getVersion(),
    target,
    installCapable: process.platform !== "darwin",
    enabled,
    emit: (event) => sendToMain && sendToMain("update:event", event),
    log
  });
  configureAutoUpdater(autoUpdater, controller.providerState);
  const updaterSession = session.fromPartition("electron-updater", { cache: false });
  const guard = new OutboundGuard(updaterSession).install();
  controller.guard = guard;
  controller.network = new UpdateNetwork({
    fetchImpl: (url, init) => updaterSession.fetch(url, init)
  });
  controller.cache = new UpdateCache({ autoUpdater });
  controller.downloader = new UpdateDownloader({ network: controller.network, log: controller.logTransfer });
  return controller;
}

function init(opts) {
  sendToMain = opts.sendToMain || null;
  appLogRef = opts.log || null;
  resolvedSource = computeSource();
  hardBlocked = Boolean(process.env.M7_TEST_USERDATA);
  const enabled = !hardBlocked && readEnabled(opts.readSettings);
  updaterController = createController(resolvedSource, enabled);
  ipcMain.handle("update:status", () => snapshot());
  ipcMain.handle("update:check", () => (updaterController ? updaterController.check({ automatic: false }) : snapshot()));
  ipcMain.handle("update:download", () => (updaterController ? updaterController.download() : snapshot()));
  ipcMain.handle("update:install", () => Boolean(updaterController && updaterController.install()));
  ipcMain.handle("update:open-release", async () => {
    const url = updaterController ? updaterController.releasePageUrl() : null;
    if (!url) return false;
    try {
      await shell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });
  if (hardBlocked) return;
  setTimeout(() => {
    if (resolvedSource !== "github") return;
    if (!readEnabled(opts.readSettings)) {
      if (updaterController) updaterController.setEnabled(false);
      log("INFO", { stage: "auto-check", code: "disabled" });
      return;
    }
    if (updaterController) {
      updaterController.setEnabled(true);
      log("INFO", { stage: "auto-check", code: "start" });
      void updaterController.check({ automatic: true });
    }
  }, CHECK_DELAY_MS);
}

function onSettingChanged(key, value) {
  if (key !== "updateAutoCheck" || hardBlocked || !updaterController) return snapshot();
  updaterController.setEnabled(value !== false);
  return snapshot();
}

function shutdown() {
  try {
    if (updaterController) updaterController.setEnabled(false);
  } catch {
    /* 退出期尽力而为 */
  }
}

module.exports = { init, source, snapshot, onSettingChanged, shutdown };
