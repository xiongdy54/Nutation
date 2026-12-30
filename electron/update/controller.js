"use strict";

const semver = require("semver");
const { CancellationToken } = require("builder-util-runtime");
const {
  CHECK_DEADLINE_MS,
  SOURCE_KEYS,
  manifestUrl,
  normalizeTarget,
  releasePageUrl
} = require("./config");
const { mergeManifests, parseManifest } = require("./manifest");
const { UpdateManifestError } = require("./manifest");
const { UpdateNetworkError } = require("./network");

function emptySources() {
  return { github: "pending", cnb: "pending" };
}

function pickInfo(info) {
  if (!info) return null;
  return {
    version: info.version,
    releaseName: info.releaseName || null,
    releaseDate: info.releaseDate || ""
  };
}

function pickProgress(progress) {
  if (!progress) return null;
  return {
    percent: Math.min(100, Math.max(0, Math.round((Number(progress.percent) || 0) * 10) / 10)),
    transferred: Number(progress.transferred) || 0,
    total: Number(progress.total) || 0,
    bytesPerSecond: Number(progress.bytesPerSecond) || 0
  };
}

function safeLog(log, level, fields) {
  if (!log) return;
  const allowed = {};
  for (const key of ["stage", "source", "route", "version", "durationMs", "code"]) {
    if (fields && fields[key] !== undefined) allowed[key] = fields[key];
  }
  try {
    log(level, allowed);
  } catch {
    /* 日志失败不影响更新 */
  }
}

function classifyDownloadError(error) {
  if (error instanceof UpdateNetworkError) return error.code;
  const code = String((error && (error.code || error.name)) || "");
  const message = String((error && error.message) || error || "");
  const status = Number(error && (error.statusCode || error.status));
  if (/ENOSPC/i.test(code + message)) return "disk-full";
  if (/EACCES|EPERM/i.test(code + message)) return "permission";
  if (/INVALID_SIGNATURE/i.test(code + message)) return "invalid-signature";
  if (/checksum|sha512|sha-512/i.test(code + message)) return "checksum";
  if (/Cancellation|cancel/i.test(code)) return "cancelled";
  if (status === 404 || /status 404|HTTP_ERROR_404/.test(code + message)) return "http-404";
  if (status === 429 || /status 429|HTTP_ERROR_429/.test(code + message)) return "http-429";
  if ((status >= 500 && status <= 599) || /ERR_FAILED|ENOTFOUND|ECONN|ETIMEDOUT|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|net::ERR/i.test(code + message)) {
    return "network";
  }
  if (/ERR_UPDATER_WEB_INSTALLER_DISABLED/i.test(code + message)) return "web-installer";
  return code && code !== "Error" ? code : "download-failed";
}

class UpdateController {
  constructor(options) {
    this.autoUpdater = options.autoUpdater;
    this.network = options.network;
    this.guard = options.guard;
    this.releaseSource = options.releaseSource;
    this.currentVersion = options.currentVersion;
    this.target = normalizeTarget(options.target);
    this.installCapable = Boolean(options.installCapable);
    this.emit = options.emit || (() => {});
    this.log = options.log || (() => {});
    this.logTransfer = (level, fields) => safeLog(this.log, level, fields);
    this.now = options.now || Date.now;
    this.setTimeout = options.setTimeout || setTimeout;
    this.clearTimeout = options.clearTimeout || clearTimeout;
    this.checkDeadlineMs = options.checkDeadlineMs || CHECK_DEADLINE_MS;
    this.downloader = options.downloader || null;
    this.cache = options.cache || null;
    this.providerState = { candidate: null, route: null };
    this.enabled = options.enabled !== false;
    this.epoch = 0;
    this.revision = 0;
    this.checkPromise = null;
    this.downloadPromise = null;
    this.manualCheckRequested = false;
    this.installPending = false;
    this.installInvoking = false;
    this.installError = null;
    this.currentAttempt = null;
    this.attemptSeq = 0;
    this.controllers = new Set();
    this.lastCheckDurations = {};
    this.candidate = null;
    this.pendingHigherVersion = null;
    this.libraryIdleMs = options.libraryIdleMs || CHECK_DEADLINE_MS;
    this.state = {
      enabled: this.releaseSource === "github",
      source: this.releaseSource,
      currentVersion: this.currentVersion(),
      state: "idle",
      info: null,
      progress: null,
      error: null,
      revision: 0,
      sources: emptySources(),
      route: null,
      phase: "idle",
      reason: options.enabled === false ? "network-disabled" : null,
      canInstall: this.canInstall()
    };
    this.bindUpdaterEvents();
  }

  canInstall() {
    return Boolean(this.installCapable && this.releaseSource === "github");
  }

  snapshot() {
    return {
      enabled: this.releaseSource === "github",
      source: this.releaseSource,
      currentVersion: this.state.currentVersion,
      state: this.state.state,
      info: this.state.info ? { ...this.state.info } : null,
      progress: this.state.progress ? { ...this.state.progress } : null,
      error: this.state.error,
      revision: this.state.revision,
      sources: { ...this.state.sources },
      route: this.state.route,
      phase: this.state.phase,
      reason: this.state.reason,
      canInstall: this.state.canInstall
    };
  }

  releasePageUrl() {
    if (this.state.state !== "available" && this.state.state !== "downloaded") return null;
    const candidate = this.candidate;
    const version = candidate && candidate.info && candidate.info.version;
    const eligible = candidate && Array.isArray(candidate.eligibleSources) ? candidate.eligibleSources : [];
    const source = eligible.find((key) => this.state.sources[key] === "ok");
    if (!source) return null;
    return releasePageUrl(source, version);
  }

  update(patch, eventType) {
    Object.assign(this.state, patch);
    this.revision += 1;
    this.state.revision = this.revision;
    const snap = this.snapshot();
    try {
      this.emit({ type: eventType || snap.state, ...snap });
    } catch {
      /* 推送失败不影响状态机 */
    }
  }

  bindUpdaterEvents() {
    if (!this.autoUpdater || typeof this.autoUpdater.on !== "function") return;
    this.autoUpdater.on("error", (error) => {
      if (!this.installPending) return;
      const code = classifyDownloadError(error);
      if (this.installInvoking) {
        this.installError = code;
        return;
      }
      this.installPending = false;
      this.failInstall(code);
    });
  }

  failInstall(code) {
    this.installError = null;
    this.update({
      state: "error",
      progress: null,
      error: code,
      route: null,
      phase: "ready",
      reason: code,
      canInstall: this.canInstall()
    }, "error");
  }

  setEnabled(enabled) {
    const next = enabled !== false;
    if (next === this.enabled) return this.snapshot();
    this.enabled = next;
    if (!next) {
      this.epoch += 1;
      for (const controller of this.controllers) {
        try {
          controller.abort();
        } catch {
          /* 已结束 */
        }
      }
      this.controllers.clear();
      const attempt = this.currentAttempt;
      if (attempt) {
        try {
          attempt.token.cancel();
        } catch {
          /* 已取消 */
        }
      }
      if (this.guard && this.guard.closeConnections) void this.guard.closeConnections();
      this.checkPromise = null;
      this.downloadPromise = null;
      if (this.state.state !== "downloaded") {
        this.candidate = null;
        this.providerState.candidate = null;
        this.providerState.route = null;
        this.update({
          state: "idle",
          info: null,
          progress: null,
          error: null,
          sources: emptySources(),
          route: null,
          phase: "idle",
          reason: "network-disabled",
          canInstall: this.canInstall()
        }, "idle");
      }
      safeLog(this.log, "INFO", { stage: "disabled", source: this.releaseSource });
      return this.snapshot();
    }
    this.update({ reason: null, phase: this.state.state === "downloaded" ? "ready" : "idle" }, this.state.state);
    safeLog(this.log, "INFO", { stage: "enabled", source: this.releaseSource });
    return this.snapshot();
  }

  check(options = {}) {
    if (!this.enabled || this.releaseSource !== "github" || !this.target) return Promise.resolve(this.snapshot());
    if (options.automatic && this.manualCheckRequested) return Promise.resolve(this.snapshot());
    if (this.state.state === "downloading" || this.state.state === "downloaded") return Promise.resolve(this.snapshot());
    if (this.checkPromise) return this.checkPromise;
    if (!options.automatic) this.manualCheckRequested = true;
    const epoch = this.epoch;
    let promise;
    promise = this.performCheck(epoch).finally(() => {
      if (this.checkPromise === promise) this.checkPromise = null;
    });
    this.checkPromise = promise;
    return promise;
  }

  async fetchSource(source, version, epoch) {
    const startedAt = this.now();
    const url = manifestUrl(source, this.target);
    if (this.guard) this.guard.setSources(SOURCE_KEYS);
    const controller = new AbortController();
    this.controllers.add(controller);
    try {
      const response = await this.network.fetchManifest(source, url, {
        timeoutMs: this.checkDeadlineMs,
        signal: controller.signal
      });
      if (epoch !== this.epoch || !this.enabled) throw new UpdateNetworkError("cancelled");
      const manifest = parseManifest(response.text, { source, ...this.target });
      const durationMs = this.now() - startedAt;
      safeLog(this.log, "INFO", {
        stage: "check",
        source,
        version: manifest.info.version,
        durationMs,
        code: "ok"
      });
      return { ok: true, manifest, elapsed: response.elapsed, durationMs };
    } catch (error) {
      const durationMs = this.now() - startedAt;
      const code = error && error.code ? error.code : "invalid-manifest";
      const announcedVersion = error && (error.announcedVersion || (error instanceof UpdateManifestError ? error.announcedVersion : null));
      safeLog(this.log, "WARN", { stage: "check", source, durationMs, code });
      return { ok: false, code, announcedVersion, elapsed: durationMs, durationMs };
    } finally {
      this.controllers.delete(controller);
    }
  }

  async performCheck(epoch) {
    this.candidate = null;
    this.pendingHigherVersion = null;
    this.providerState.route = null;
    this.update({
      state: "checking",
      info: null,
      progress: null,
      error: null,
      sources: emptySources(),
      route: null,
      phase: "checking",
      reason: null,
      canInstall: this.canInstall()
    }, "checking");
    const results = {};
    await Promise.all(SOURCE_KEYS.map(async (source) => {
      const result = await this.fetchSource(source, this.state.currentVersion, epoch);
      results[source] = result;
      if (epoch !== this.epoch || !this.enabled) return;
      this.update({
        state: "checking",
        sources: {
          github: results.github ? (results.github.ok ? "ok" : "failed") : "pending",
          cnb: results.cnb ? (results.cnb.ok ? "ok" : "failed") : "pending"
        }
      }, "checking");
    }));
    if (epoch !== this.epoch || !this.enabled) return this.snapshot();
    this.lastCheckDurations = {
      github: results.github.durationMs,
      cnb: results.cnb.durationMs
    };
    const merged = mergeManifests(results);
    if (!merged.ok) {
      this.update({
        state: "error",
        info: null,
        progress: null,
        error: merged.reason,
        sources: merged.sources,
        route: null,
        phase: "ready",
        reason: merged.reason,
        canInstall: this.canInstall()
      }, "error");
      safeLog(this.log, "WARN", { stage: "merge", source: this.releaseSource, code: merged.reason });
      return this.snapshot();
    }
    const candidate = {
      ...merged.candidate,
      timing: {
        github: results.github.durationMs,
        cnb: results.cnb.durationMs
      }
    };
    this.candidate = candidate;
    this.pendingHigherVersion = merged.pendingHigherVersion;
    this.providerState.candidate = candidate;
    this.providerState.route = null;
    try {
      if (this.guard) this.guard.setSources([this.releaseSource]);
      const result = await this.autoUpdater.checkForUpdates();
      if (epoch !== this.epoch || !this.enabled) return this.snapshot();
      if (!result || !result.isUpdateAvailable) {
        const candidateIsNewer = semver.gt(candidate.info.version, this.state.currentVersion);
        const reason = candidateIsNewer ? "not-applicable" : (merged.pendingHigherVersion ? "higher-version-pending" : "up-to-date");
        this.update({
          state: "not-available",
          info: pickInfo(candidate.info),
          progress: null,
          error: null,
          sources: merged.sources,
          route: null,
          phase: "ready",
          reason,
          canInstall: this.canInstall()
        }, "not-available");
        return this.snapshot();
      }
      this.update({
        state: "available",
        info: pickInfo(candidate.info),
        progress: null,
        error: null,
        sources: merged.sources,
        route: null,
        phase: "ready",
        reason: merged.reason,
        canInstall: this.canInstall()
      }, "available");
      safeLog(this.log, "INFO", {
        stage: "available",
        source: this.releaseSource,
        version: candidate.info.version,
        durationMs: candidate.timing[this.releaseSource],
        code: merged.reason || "ok"
      });
      return this.snapshot();
    } catch (error) {
      if (epoch !== this.epoch || !this.enabled) return this.snapshot();
      const code = error && error.code ? error.code : "check-failed";
      this.update({
        state: "error",
        info: null,
        progress: null,
        error: code,
        sources: merged.sources,
        route: null,
        phase: "ready",
        reason: code,
        canInstall: this.canInstall()
      }, "error");
      safeLog(this.log, "WARN", { stage: "check", source: this.releaseSource, code });
      return this.snapshot();
    }
  }

  download() {
    if (!this.enabled || this.releaseSource !== "github" || !this.target || !this.candidate) return Promise.resolve(this.snapshot());
    // 下载或安装失败后候选仍在（info 保留），可直接重试并从已下载处继续；检查失败时 info 为空
    const retry = this.state.state === "error" && Boolean(this.state.info);
    if (this.state.state !== "available" && !retry) return Promise.resolve(this.snapshot());
    if (this.downloadPromise) return this.downloadPromise;
    const epoch = this.epoch;
    let promise;
    promise = this.performDownload(epoch).finally(() => {
      if (this.downloadPromise === promise) this.downloadPromise = null;
    });
    this.downloadPromise = promise;
    return promise;
  }

  async performDownload(epoch) {
    const candidate = this.candidate;
    const file = candidate.info.files[0];
    const stale = () => epoch !== this.epoch || !this.enabled;
    const controller = new AbortController();
    this.controllers.add(controller);
    this.providerState.route = null;
    this.update({
      state: "downloading",
      progress: null,
      error: null,
      route: null,
      phase: "probing",
      reason: null,
      canInstall: this.canInstall()
    }, "downloading");
    try {
      if (!(await this.waitForLibraryIdle(epoch))) throw new UpdateNetworkError("download-busy");
      if (stale()) return this.snapshot();
      // D469：版本与 SHA-512 已由清单锁定，两站都可提供同名文件
      if (this.guard) this.guard.setSources(SOURCE_KEYS);
      let route = candidate.eligibleSources[0];
      if (!(await this.cache.hasReady(file, controller.signal))) {
        const { cacheDir, oldFile } = await this.cache.locate();
        const result = await this.downloader.run({
          candidate,
          currentVersion: this.state.currentVersion,
          cacheDir,
          oldFile,
          signal: controller.signal,
          onState: (next) => {
            if (!stale()) this.applyTransferState(next);
          }
        });
        if (stale()) return this.snapshot();
        route = result.route || route;
        await this.cache.adopt(result.file, file);
      }
      if (stale()) return this.snapshot();
      await this.handOff(route);
      if (stale()) return this.snapshot();
      this.update({
        state: "downloaded",
        progress: null,
        error: null,
        route,
        phase: "ready",
        reason: "ready",
        canInstall: this.canInstall()
      }, "downloaded");
      safeLog(this.log, "INFO", {
        stage: "download",
        source: this.releaseSource,
        route,
        version: candidate.info.version,
        code: "ok"
      });
    } catch (error) {
      if (stale()) return this.snapshot();
      const code = classifyDownloadError(error);
      safeLog(this.log, "WARN", {
        stage: "download",
        source: this.releaseSource,
        route: this.state.route,
        version: candidate.info.version,
        code
      });
      this.providerState.route = null;
      this.update({
        state: "error",
        progress: null,
        error: code,
        route: null,
        phase: "ready",
        reason: code,
        canInstall: this.canInstall()
      }, "error");
    } finally {
      this.controllers.delete(controller);
    }
    return this.snapshot();
  }

  applyTransferState(next) {
    const progress = next.total > 0
      ? pickProgress({
        percent: (next.transferred / next.total) * 100,
        transferred: next.transferred,
        total: next.total,
        bytesPerSecond: next.bytesPerSecond
      })
      : null;
    this.update({ state: "downloading", phase: next.phase, route: next.route || null, progress }, "downloading");
  }

  /** 安装包已在库的缓存目录：让库核对并登记，全程不放行任何联网请求。 */
  async handOff(route) {
    if (this.guard) this.guard.setSources([]);
    this.providerState.route = route;
    this.cache.forgetPrevious();
    this.autoUpdater.disableDifferentialDownload = true;
    const attempt = this.beginAttempt();
    try {
      await this.autoUpdater.downloadUpdate(attempt.token);
    } finally {
      this.endAttempt(attempt);
    }
    if (attempt.eventMismatch) throw new UpdateNetworkError("download-event-mismatch");
    if (!attempt.downloadedEvent) throw new UpdateNetworkError("download-event-missing");
  }

  async waitForLibraryIdle(epoch) {
    const updater = this.autoUpdater;
    for (let round = 0; round < 4; round += 1) {
      const pending = updater && updater.downloadPromise;
      if (!pending || typeof pending.then !== "function") {
        await this.drainLibraryEvents();
        return true;
      }
      let timer = null;
      let timedOut = false;
      await Promise.race([
        Promise.resolve(pending).then(() => {}, () => {}),
        new Promise((resolve) => {
          timer = this.setTimeout(() => {
            timedOut = true;
            resolve();
          }, this.libraryIdleMs);
        })
      ]);
      if (timer !== null) this.clearTimeout(timer);
      if (timedOut) return false;
      if (epoch !== this.epoch || !this.enabled) return true;
    }
    return !(updater && updater.downloadPromise);
  }

  drainLibraryEvents() {
    return new Promise((resolve) => {
      this.setTimeout(() => {
        if (typeof setImmediate === "function") setImmediate(resolve);
        else resolve();
      }, 0);
    });
  }

  beginAttempt() {
    const attempt = {
      seq: this.attemptSeq + 1,
      epoch: this.epoch,
      token: new CancellationToken(),
      downloadedEvent: false,
      eventMismatch: false,
      done: false
    };
    this.attemptSeq = attempt.seq;
    this.tagAttemptInfo(attempt);
    attempt.onDownloaded = (info) => {
      if (!this.isActiveAttempt(attempt)) return;
      if (!info || info.__attempt !== attempt.seq) return;
      if (info.version && this.candidate && info.version !== this.candidate.info.version) {
        attempt.eventMismatch = true;
        return;
      }
      attempt.downloadedEvent = true;
    };
    this.autoUpdater.on("update-downloaded", attempt.onDownloaded);
    this.currentAttempt = attempt;
    return attempt;
  }

  tagAttemptInfo(attempt) {
    const updater = this.autoUpdater;
    if (!updater) return;
    const container = updater.updateInfoAndProvider;
    const baseInfo = (this.candidate && this.candidate.info) || (container && container.info);
    if (!baseInfo) return;
    const tagged = { ...baseInfo, __attempt: attempt.seq };
    attempt.info = tagged;
    updater.updateInfoAndProvider = container && typeof container === "object" ? { ...container, info: tagged } : { info: tagged };
  }

  isActiveAttempt(attempt) {
    return Boolean(
      attempt &&
      !attempt.done &&
      attempt === this.currentAttempt &&
      attempt.epoch === this.epoch &&
      this.enabled
    );
  }

  endAttempt(attempt) {
    attempt.done = true;
    if (this.autoUpdater && typeof this.autoUpdater.removeListener === "function") {
      this.autoUpdater.removeListener("update-downloaded", attempt.onDownloaded);
    }
    if (this.currentAttempt === attempt) this.currentAttempt = null;
  }

  install() {
    if (
      this.releaseSource !== "github" ||
      this.state.state !== "downloaded" ||
      !this.canInstall() ||
      this.installPending
    ) return false;
    this.installPending = true;
    this.installInvoking = true;
    this.installError = null;
    try {
      this.autoUpdater.quitAndInstall(true, true);
    } catch (error) {
      this.installInvoking = false;
      this.installPending = false;
      const code = classifyDownloadError(error);
      this.failInstall(code);
      return false;
    }
    this.installInvoking = false;
    if (this.installError) {
      const code = this.installError;
      this.installPending = false;
      this.failInstall(code);
      return false;
    }
    return true;
  }
}

module.exports = {
  UpdateController,
  classifyDownloadError,
  pickInfo,
  pickProgress,
  safeLog
};
