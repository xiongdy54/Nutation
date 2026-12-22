"use strict";

const semver = require("semver");
const { CancellationToken } = require("builder-util-runtime");
const {
  CHECK_DEADLINE_MS,
  CNB_MIN_VERSION,
  PROBE_DEADLINE_MS,
  SOURCE_KEYS,
  STALL_DEADLINE_MS,
  assetUrl,
  manifestUrl,
  normalizeTarget,
  releasePageUrl
} = require("./config");
const { mergeManifests, parseManifest } = require("./manifest");
const { UpdateManifestError } = require("./manifest");
const { UpdateNetworkError, isRetryableCode } = require("./network");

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
  const code = String((error && (error.code || error.name)) || "");
  const message = String((error && error.message) || error || "");
  const status = Number(error && (error.statusCode || error.status));
  if (/ENOSPC/i.test(code + message)) return "disk-full";
  if (/EACCES|EPERM/i.test(code + message)) return "permission";
  if (/INVALID_SIGNATURE/i.test(code + message)) return "invalid-signature";
  if (/checksum|sha512|sha-512/i.test(code + message)) return "checksum";
  if (/Cancellation|cancel/i.test(code)) return "cancelled";
  if (status === 404 || /404/.test(code + message)) return "http-404";
  if (status === 429 || /429/.test(code + message)) return "http-429";
  if ((status >= 500 && status <= 599) || /ERR_FAILED|ENOTFOUND|ECONN|ETIMEDOUT|ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|net::ERR/i.test(code + message)) {
    return "network";
  }
  if (/ERR_UPDATER_WEB_INSTALLER_DISABLED/i.test(code + message)) return "web-installer";
  return code && code !== "Error" ? code : "download-failed";
}

function probeRetryableCode(code) {
  return ["timeout", "network", "stalled", "cancelled", "http-429", "http-5xx"].includes(code);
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
    this.now = options.now || Date.now;
    this.setTimeout = options.setTimeout || setTimeout;
    this.clearTimeout = options.clearTimeout || clearTimeout;
    this.setInterval = options.setInterval || setInterval;
    this.clearInterval = options.clearInterval || clearInterval;
    this.stallDeadlineMs = options.stallDeadlineMs || STALL_DEADLINE_MS;
    this.checkDeadlineMs = options.checkDeadlineMs || CHECK_DEADLINE_MS;
    this.probeDeadlineMs = options.probeDeadlineMs || PROBE_DEADLINE_MS;
    this.measureDownloadActivity = options.measureDownloadActivity || (() => {
      try {
        const helper = this.autoUpdater.downloadedUpdateHelper;
        const dir = helper && helper.cacheDirForPendingUpdate;
        if (!dir) return 0;
        const fs = require("fs");
        const path = require("path");
        let total = 0;
        for (const name of fs.readdirSync(dir)) {
          try {
            total += fs.statSync(path.join(dir, name)).size;
          } catch {
            /* 文件正在轮换 */
          }
        }
        return total;
      } catch {
        return 0;
      }
    });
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
        attempt.failureCode = "network-disabled";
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
    if (this.state.state !== "available") return Promise.resolve(this.snapshot());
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
    const eligible = candidate.eligibleSources.slice();
    if (this.guard) this.guard.setSources(eligible);
    this.update({
      state: "downloading",
      progress: null,
      error: null,
      route: null,
      phase: eligible.length > 1 ? "probing" : "transferring",
      reason: null,
      canInstall: this.canInstall()
    }, "downloading");
    const outcomes = await this.resolveRoutes(candidate, eligible, epoch);
    if (epoch !== this.epoch || !this.enabled) return this.snapshot();
    const plan = this.buildRoutePlan(eligible, outcomes, candidate.timing);
    if (!plan.length) {
      this.update({
        state: "error",
        progress: null,
        error: "no-route",
        route: null,
        phase: "ready",
        reason: "no-route",
        canInstall: this.canInstall()
      }, "error");
      return this.snapshot();
    }
    for (let index = 0; index < plan.length; index += 1) {
      const choice = plan[index];
      if (epoch !== this.epoch || !this.enabled) return this.snapshot();
      const idle = await this.waitForLibraryIdle(epoch);
      if (epoch !== this.epoch || !this.enabled) return this.snapshot();
      if (!idle) {
        this.providerState.route = null;
        this.update({
          state: "error",
          progress: null,
          error: "download-busy",
          route: null,
          phase: "ready",
          reason: "download-busy",
          canInstall: this.canInstall()
        }, "error");
        return this.snapshot();
      }
      if (index > 0) {
        this.providerState.route = choice.route;
        if (this.guard) this.guard.setSources([choice.route]);
        this.update({
          state: "downloading",
          progress: null,
          route: choice.route,
          phase: "switching",
          reason: "switching-route",
          canInstall: this.canInstall()
        }, "downloading");
      }
      this.providerState.route = choice.route;
      if (this.guard) this.guard.setSources([choice.route]);
      this.autoUpdater.disableDifferentialDownload = this.shouldDisableDifferential(choice, index);
      const attempt = this.beginAttempt(choice.route);
      let success = false;
      let failureCode = null;
      try {
        await this.autoUpdater.downloadUpdate(attempt.token);
        if (!attempt.downloadedEvent || attempt.eventMismatch) {
          failureCode = attempt.eventMismatch ? "download-event-mismatch" : "download-event-missing";
        } else {
          success = true;
        }
      } catch (error) {
        failureCode = attempt.failureCode || classifyDownloadError(error);
      } finally {
        this.endAttempt(attempt);
      }
      if (epoch !== this.epoch || !this.enabled) return this.snapshot();
      if (success) {
        this.update({
          state: "downloaded",
          progress: null,
          error: null,
          route: choice.route,
          phase: "ready",
          reason: "ready",
          canInstall: this.canInstall()
        }, "downloaded");
        safeLog(this.log, "INFO", {
          stage: "download",
          source: this.releaseSource,
          route: choice.route,
          version: candidate.info.version,
          code: "ok"
        });
        return this.snapshot();
      }
      const retryable = failureCode === "stalled" || failureCode === "download-event-missing" || isRetryableCode(failureCode) ||
        ["network", "http-404", "http-429", "http-5xx", "bad-range", "bad-length", "bad-content-type"].includes(failureCode);
      safeLog(this.log, "WARN", {
        stage: index > 0 ? "download-fallback" : "download",
        source: this.releaseSource,
        route: choice.route,
        version: candidate.info.version,
        code: failureCode
      });
      if (retryable && index + 1 < plan.length) {
        this.providerState.route = null;
        if (this.guard && this.guard.closeConnections) await this.guard.closeConnections();
        continue;
      }
      this.providerState.route = null;
      this.update({
        state: "error",
        progress: null,
        error: failureCode,
        route: null,
        phase: "ready",
        reason: failureCode,
        canInstall: this.canInstall()
      }, "error");
      return this.snapshot();
    }
    return this.snapshot();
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

  shouldDisableDifferential(choice, attemptIndex) {
    if (attemptIndex > 0 || choice.supportsRange === false) return true;
    if (choice.route === "cnb" && semver.lt(this.state.currentVersion, CNB_MIN_VERSION)) return true;
    return false;
  }

  beginAttempt(route) {
    const attempt = {
      seq: this.attemptSeq + 1,
      epoch: this.epoch,
      route,
      token: new CancellationToken(),
      downloadedEvent: false,
      eventMismatch: false,
      failureCode: null,
      done: false,
      lastActivityAt: this.now(),
      measuredBytes: 0,
      lastPercent: 0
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
    attempt.onCancelled = (info) => {
      if (!this.isActiveAttempt(attempt)) return;
      if (!info || info.__attempt !== attempt.seq) return;
      attempt.cancelledEvent = true;
    };
    this.autoUpdater.on("update-downloaded", attempt.onDownloaded);
    this.autoUpdater.on("update-cancelled", attempt.onCancelled);
    this.currentAttempt = attempt;
    this.currentToken = attempt.token;
    this.update({
      state: "downloading",
      progress: { percent: 0, transferred: 0, total: this.candidate.info.files[0].size, bytesPerSecond: 0 },
      route,
      phase: "transferring",
      reason: null,
      error: null,
      canInstall: this.canInstall()
    }, "downloading");
    attempt.monitor = this.setInterval(() => {
      if (attempt.done || this.currentAttempt !== attempt || !this.enabled) return;
      const networkActive =
        !this.guard || typeof this.guard.hasActiveRequests !== "function" || this.guard.hasActiveRequests();
      if (!networkActive) {
        attempt.lastActivityAt = this.now();
        return;
      }
      let measured = 0;
      try {
        measured = Number(this.measureDownloadActivity()) || 0;
      } catch {
        measured = 0;
      }
      if (measured > attempt.measuredBytes) {
        attempt.measuredBytes = measured;
        attempt.lastActivityAt = this.now();
        const total = Number(this.candidate && this.candidate.info.files[0].size) || 0;
        if (total > 0) {
          const percent = Math.min(99, Math.round((measured / total) * 1000) / 10);
          if (percent !== attempt.lastPercent) {
            attempt.lastPercent = percent;
            this.update({ progress: pickProgress({ percent, transferred: measured, total, bytesPerSecond: 0 }) }, "downloading");
          }
        }
      }
      if (this.now() - attempt.lastActivityAt >= this.stallDeadlineMs) {
        attempt.failureCode = "stalled";
        try {
          attempt.token.cancel();
        } catch {
          /* 已取消 */
        }
        if (this.guard && this.guard.closeConnections) void this.guard.closeConnections();
      }
    }, Math.min(1000, Math.max(10, Math.floor(this.stallDeadlineMs / 3))));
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
      this.enabled &&
      attempt.token === this.currentToken
    );
  }

  endAttempt(attempt) {
    attempt.done = true;
    if (this.autoUpdater && typeof this.autoUpdater.removeListener === "function") {
      this.autoUpdater.removeListener("update-downloaded", attempt.onDownloaded);
      this.autoUpdater.removeListener("update-cancelled", attempt.onCancelled);
    }
    if (attempt.monitor) this.clearInterval(attempt.monitor);
    if (this.currentAttempt === attempt) this.currentAttempt = null;
  }

  async resolveRoutes(candidate, eligible, epoch) {
    if (eligible.length === 1) return {};
    const results = {};
    let firstRange = null;
    let remaining = eligible.length;
    const controllers = {};
    await new Promise((resolve) => {
      const finish = () => {
        remaining -= 1;
        if (remaining === 0) resolve();
      };
      for (const route of eligible) {
        const controller = new AbortController();
        controllers[route] = controller;
        this.controllers.add(controller);
        const url = assetUrl(route, candidate.info.version, candidate.info.files[0].url);
        this.network.probeAsset(route, url, candidate.info.files[0].size, {
          timeoutMs: this.probeDeadlineMs,
          signal: controller.signal
        }).then((result) => {
          results[route] = { ok: true, ...result };
          if (result.kind === "range" && !firstRange) {
            firstRange = route;
            for (const other of eligible) {
              if (other !== route) controllers[other].abort();
            }
          }
        }).catch((error) => {
          const code = error && error.code ? error.code : "probe-failed";
          results[route] = { ok: false, code, retryable: probeRetryableCode(code) };
        }).finally(() => {
          this.controllers.delete(controller);
          finish();
        });
      }
    });
    if (firstRange) results.__firstRange = firstRange;
    if (epoch !== this.epoch) return results;
    return results;
  }

  buildRoutePlan(eligible, outcomes, timing) {
    const usable = eligible.length === 1
      ? eligible.slice()
      : eligible.filter((route) => {
        const outcome = outcomes[route];
        return Boolean(outcome && (outcome.ok || outcome.retryable));
      });
    if (usable.length === 0) return [];
    let primary = null;
    if (outcomes.__firstRange && usable.includes(outcomes.__firstRange)) primary = outcomes.__firstRange;
    if (!primary) {
      const ranges = usable.filter((route) => outcomes[route] && outcomes[route].ok && outcomes[route].kind === "range")
        .sort((a, b) => outcomes[a].elapsed - outcomes[b].elapsed);
      if (ranges.length) primary = ranges[0];
    }
    if (!primary) {
      const fulls = usable.filter((route) => outcomes[route] && outcomes[route].ok && outcomes[route].kind === "full")
        .sort((a, b) => outcomes[a].elapsed - outcomes[b].elapsed);
      if (fulls.length) primary = fulls[0];
    }
    if (!primary) {
      const timed = usable.slice().sort((a, b) => (Number(timing[a]) || 0) - (Number(timing[b]) || 0));
      primary = timed[0];
    }
    if (!primary) return [];
    const primaryOutcome = outcomes[primary];
    const plan = [{
      route: primary,
      supportsRange: primaryOutcome ? (primaryOutcome.ok ? Boolean(primaryOutcome.supportsRange) : false) : undefined
    }];
    const backup = usable.find((route) => route !== primary);
    if (backup) {
      const backupOutcome = outcomes[backup];
      plan.push({
        route: backup,
        supportsRange: backupOutcome && backupOutcome.ok ? Boolean(backupOutcome.supportsRange) : false
      });
    }
    return plan;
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
