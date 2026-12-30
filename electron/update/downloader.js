"use strict";
// D469：更新包传输（设计 docs/design/UPDATE-RESUMABLE-D469.md）。
// 两站内容相同（清单 SHA-512 把关），所以「已写入的前缀」与来源、与差分或整包都无关：
// 换站、断网、重启都从 .part 的末尾继续，进度只在整文件校验失败时归零一次。
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { computeOperations, OperationKind } = require("electron-updater/out/differentialDownloader/downloadPlanBuilder");
const { SOURCE_KEYS, assetUrl, targetFileName, versionedManifestUrl } = require("./config");
const { parseManifest } = require("./manifest");
const { UpdateNetworkError, looksLikeHtml } = require("./network");

const fsp = fs.promises;
const MIB = 1024 * 1024;

const DEFAULT_LIMITS = Object.freeze({
  sampleBytes: MIB,
  sampleBudgetMs: 4000,
  sampleGraceMs: 800,
  cnbBias: 0.7,
  stallMs: 15000,
  slowBytesPerSecond: MIB,
  slowMinRemainingMs: 20000,
  slowCheckMs: 20000,
  switchFactor: 1.5,
  rateWindowMs: 6000,
  maxFailures: 8,
  retryBaseMs: 500,
  retryMaxMs: 8000,
  progressMs: 250,
  metadataTimeoutMs: 10000
});

const MAX_BLOCKMAP_BYTES = 16 * MIB;
const MAX_BLOCKMAP_EXPANDED_BYTES = 64 * MIB;
const PROGRESS_RESETS_FAILURES = 256 * 1024;

/** 这一站给不出正确文件，本轮不再使用 */
const FATAL_SOURCE_CODES = new Set([
  "http-404",
  "bad-range",
  "bad-length",
  "bad-content-type",
  "invalid-response",
  "redirect-blocked"
]);

function localIoError(error) {
  const code = String((error && error.code) || "");
  if (code === "ENOSPC" || code === "EDQUOT") return new UpdateNetworkError("disk-full");
  if (["EACCES", "EPERM", "EROFS", "EBUSY"].includes(code)) return new UpdateNetworkError("permission");
  return new UpdateNetworkError("local-io");
}

async function hashFile(file, signal) {
  const hash = crypto.createHash("sha512");
  for await (const chunk of fs.createReadStream(file, { highWaterMark: MIB })) {
    if (signal && signal.aborted) throw new UpdateNetworkError("cancelled");
    hash.update(chunk);
  }
  return hash.digest("base64");
}

async function fileSize(file) {
  try {
    const stat = await fsp.stat(file);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

function fullPlan(size) {
  return [{ kind: "net", start: 0, end: size }];
}

/** 把库的块操作转成按输出位置排列的步骤；总长不符即视为不可用。 */
function planFromBlockMaps(oldMap, newMap, bodySize, totalSize) {
  const quiet = { info() {}, warn() {}, error() {} };
  const steps = [];
  let position = 0;
  for (const operation of computeOperations(oldMap, newMap, quiet)) {
    const length = operation.end - operation.start;
    if (operation.kind === OperationKind.COPY) {
      steps.push({ kind: "copy", start: position, end: position + length, from: operation.start });
    } else {
      if (operation.start !== position) throw new Error("blockmap-offset");
      steps.push({ kind: "net", start: position, end: position + length });
    }
    position += length;
  }
  if (position !== bodySize) throw new Error("blockmap-size");
  if (totalSize > bodySize) steps.push({ kind: "net", start: bodySize, end: totalSize });
  return steps;
}

function blockMapSize(map) {
  return map.files[0].sizes.reduce((sum, size) => sum + size, 0);
}

class UpdateDownloader {
  constructor(options) {
    this.network = options.network;
    this.log = options.log || (() => {});
    this.limits = { ...DEFAULT_LIMITS, ...(options.limits || {}) };
    this.now = options.now || Date.now;
  }

  /**
   * 下载并校验安装包，返回 { file, route }；失败抛 UpdateNetworkError（已写入部分保留供续传）。
   * @param {any} options { candidate, currentVersion, cacheDir, oldFile, signal, onState }
   */
  async run(options) {
    const job = new DownloadJob(this, options);
    try {
      return await job.run();
    } catch (error) {
      if (options.signal.aborted) throw new UpdateNetworkError("cancelled");
      throw error instanceof UpdateNetworkError ? error : localIoError(error);
    } finally {
      job.dispose();
    }
  }
}

class DownloadJob {
  constructor(owner, options) {
    this.network = owner.network;
    this.limits = owner.limits;
    this.now = owner.now;
    this.log = owner.log;
    this.signal = options.signal;
    this.onState = options.onState || (() => {});
    this.version = options.candidate.info.version;
    this.target = options.candidate.target;
    this.file = options.candidate.info.files[0];
    this.currentVersion = options.currentVersion;
    this.oldFile = options.oldFile || null;
    this.dir = path.join(options.cacheDir, "partial");
    this.part = path.join(this.dir, `${this.file.url}.part`);
    this.meta = `${this.part}.json`;
    this.excluded = new Map();
    this.route = null;
    this.offset = 0;
    this.plan = fullPlan(this.file.size);
    this.failures = 0;
    this.failureOffset = 0;
    this.rateSamples = [];
    this.lastReportAt = -Infinity;
    this.nextCompareAt = 0;
    this.compareDelay = this.limits.slowCheckMs;
    this.comparing = false;
    this.activeStream = null;
    this.background = new AbortController();
    this.onAbort = () => this.background.abort();
    if (this.signal.aborted) this.onAbort();
    else this.signal.addEventListener("abort", this.onAbort, { once: true });
  }

  dispose() {
    this.signal.removeEventListener("abort", this.onAbort);
    this.background.abort();
  }

  throwIfAborted() {
    if (this.signal.aborted) throw new UpdateNetworkError("cancelled");
  }

  async run() {
    await this.openPartial();
    let previousRoute = null;
    for (let round = 0; round < 2; round += 1) {
      if (this.offset < this.file.size) {
        this.onState({ phase: round === 0 ? "probing" : "restarting", route: this.route });
        await this.chooseRoute(previousRoute);
        const differential = round === 0 ? await this.differentialPlan() : null;
        this.plan = differential || fullPlan(this.file.size);
        this.log("INFO", { stage: differential ? "download-diff" : "download-full", route: this.route, version: this.version });
        await this.transfer();
      }
      this.onState({ phase: "verifying", route: this.route });
      if ((await hashFile(this.part, this.signal)) === this.file.sha512) {
        return { file: this.part, route: this.route };
      }
      this.log("WARN", { stage: "download-verify", route: this.route, version: this.version, code: "checksum" });
      await fsp.rm(this.part, { force: true });
      this.offset = 0;
      previousRoute = this.route;
    }
    throw new UpdateNetworkError("checksum");
  }

  /** 只续传同一个文件（SHA-512 与大小都一致）；其他版本的残留直接清掉。 */
  async openPartial() {
    await fsp.mkdir(this.dir, { recursive: true });
    let same = false;
    try {
      const saved = JSON.parse(await fsp.readFile(this.meta, "utf8"));
      same = saved.sha512 === this.file.sha512 && saved.size === this.file.size;
    } catch {
      /* 没有可续传的记录 */
    }
    const keep = same ? [path.basename(this.part), path.basename(this.meta)] : [];
    for (const name of await fsp.readdir(this.dir)) {
      if (!keep.includes(name)) await fsp.rm(path.join(this.dir, name), { recursive: true, force: true });
    }
    const size = same ? await fileSize(this.part) : null;
    if (size !== null && size <= this.file.size) this.offset = size;
    else if (size !== null) await fsp.rm(this.part, { force: true });
    this.failureOffset = this.offset;
    if (!same) await fsp.writeFile(this.meta, JSON.stringify({ sha512: this.file.sha512, size: this.file.size }));
  }

  assetUrl(source) {
    return assetUrl(source, this.version, this.file.url);
  }

  usableSources() {
    return SOURCE_KEYS.filter((source) => !this.excluded.has(source));
  }

  otherSource() {
    return this.usableSources().find((source) => source !== this.route) || null;
  }

  exclude(source, code) {
    this.excluded.set(source, code);
    this.log("WARN", { stage: "route-excluded", route: source, version: this.version, code });
  }

  /** 取一小段测速；限时到点时按已收到的部分计算。 */
  async sample(source, controller) {
    const { sampleBytes, sampleBudgetMs } = this.limits;
    const end = Math.min(sampleBytes, this.file.size);
    const startedAt = this.now();
    const timer = setTimeout(() => controller.abort(), sampleBudgetMs);
    let received = 0;
    let firstBytes = 0;
    let firstAt = 0;
    let lastAt = 0;
    let code = null;
    try {
      const reader = await this.network.openRange(source, this.assetUrl(source), {
        start: 0,
        end,
        total: this.file.size,
        signal: controller.signal
      });
      while (received < end) {
        const { done, value } = await reader.read();
        if (done) break;
        lastAt = this.now();
        if (received === 0) {
          if (looksLikeHtml(value)) throw new UpdateNetworkError("bad-content-type");
          firstAt = lastAt;
          firstBytes = value.length;
        }
        received += value.length;
      }
      void reader.cancel().catch(() => {});
    } catch (error) {
      code = error instanceof UpdateNetworkError ? error.code : controller.signal.aborted ? "timeout" : "network";
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    this.throwIfAborted();
    if (code && FATAL_SOURCE_CODES.has(code)) {
      this.exclude(source, code);
      return null;
    }
    if (received === 0) return null;
    // 被限时打断时，用打断时刻收尾，避免「先来一块、之后没动静」被算成高速
    const endedAt = code ? this.now() : lastAt;
    const tail = received - firstBytes;
    const rate = tail >= 64 * 1024 && endedAt - firstAt >= 20
      ? tail / (endedAt - firstAt)
      : received / Math.max(1, endedAt - startedAt);
    return { source, firstByteMs: firstAt - startedAt, rate };
  }

  async chooseRoute(avoid) {
    const sources = this.usableSources();
    if (!sources.length) throw new UpdateNetworkError("no-route");
    const startedAt = this.now();
    const controllers = sources.map(() => this.childController());
    let graceTimer = null;
    const results = await Promise.all(sources.map(async (source, index) => {
      const result = await this.sample(source, controllers[index]);
      if (result && !graceTimer) {
        const grace = Math.max(this.limits.sampleGraceMs, this.now() - startedAt);
        graceTimer = setTimeout(() => controllers.forEach((controller) => controller.abort()), grace);
      }
      return result;
    })).finally(() => clearTimeout(graceTimer));
    this.throwIfAborted();
    const estimate = (result) =>
      (result.firstByteMs + this.file.size / result.rate) * (result.source === "cnb" ? this.limits.cnbBias : 1);
    const ranked = results.filter(Boolean).sort((a, b) => estimate(a) - estimate(b)).map((result) => result.source);
    // 测速没成功但未被排除的站仍可一试，CNB 在前
    const order = [...ranked, ...["cnb", "github"].filter((source) => !ranked.includes(source))]
      .filter((source) => !this.excluded.has(source));
    if (!order.length) throw new UpdateNetworkError("no-route");
    this.route = order.find((source) => source !== avoid) || order[0];
    this.nextCompareAt = this.now() + this.limits.rateWindowMs;
  }

  childController() {
    const controller = new AbortController();
    const parent = this.background.signal;
    if (parent.aborted) controller.abort();
    else {
      const relay = () => controller.abort();
      parent.addEventListener("abort", relay, { once: true });
      controller.signal.addEventListener("abort", () => parent.removeEventListener("abort", relay), { once: true });
    }
    return controller;
  }

  /** 依次向当前线路、另一站取小文件。 */
  async fetchMetadata(urlFor, maxBytes, accept) {
    let failure = null;
    const other = this.otherSource();
    for (const source of other ? [this.route, other] : [this.route]) {
      try {
        const bytes = await this.network.fetchBuffer(source, urlFor(source), {
          maxBytes,
          timeoutMs: this.limits.metadataTimeoutMs,
          signal: this.signal
        });
        return accept(bytes, source);
      } catch (error) {
        this.throwIfAborted();
        failure = error;
      }
    }
    throw failure || new UpdateNetworkError("network");
  }

  /** 差分计划；任何条件不满足都返回 null（直接下整包），不影响更新。 */
  async differentialPlan() {
    if (!this.oldFile || (await fileSize(this.oldFile)) === null) return null;
    try {
      const steps = this.target.platform === "linux" ? await this.embeddedPlan() : await this.externalPlan();
      const needed = steps.reduce((sum, step) => sum + (step.kind === "net" ? step.end - step.start : 0), 0);
      return needed < this.file.size * 0.8 ? steps : null;
    } catch (error) {
      this.throwIfAborted();
      const code = error instanceof UpdateNetworkError ? error.code : "diff-unavailable";
      this.log("INFO", { stage: "download-diff", route: this.route, version: this.version, code });
      return null;
    }
  }

  async externalPlan() {
    const oldName = targetFileName(this.currentVersion, this.target);
    const oldInfo = await this.fetchMetadata(
      (source) => versionedManifestUrl(source, this.currentVersion, this.target),
      MIB,
      (bytes, source) => parseManifest(bytes, { source, ...this.target }).info
    );
    // 本机旧包必须就是当前版本的正式安装包，否则拼出来的文件必然校验失败
    const oldSize = await fileSize(this.oldFile);
    if (oldInfo.version !== this.currentVersion || oldInfo.files[0].size !== oldSize) throw new Error("old-package-mismatch");
    if ((await hashFile(this.oldFile, this.signal)) !== oldInfo.files[0].sha512) throw new Error("old-package-mismatch");
    const parse = (bytes) =>
      JSON.parse(zlib.gunzipSync(bytes, { maxOutputLength: MAX_BLOCKMAP_EXPANDED_BYTES }).toString("utf8"));
    const [oldMap, newMap] = await Promise.all([
      this.fetchMetadata((source) => `${assetUrl(source, this.currentVersion, oldName)}.blockmap`, MAX_BLOCKMAP_BYTES, parse),
      this.fetchMetadata((source) => `${this.assetUrl(source)}.blockmap`, MAX_BLOCKMAP_BYTES, parse)
    ]);
    if (oldMap.version !== newMap.version || blockMapSize(oldMap) !== oldSize) throw new Error("blockmap-mismatch");
    return planFromBlockMaps(oldMap, newMap, this.file.size, this.file.size);
  }

  /** AppImage：blockmap 压在文件尾部，最后 4 字节是其长度。 */
  async embeddedPlan() {
    const mapSize = this.file.blockMapSize;
    if (!mapSize || mapSize > MAX_BLOCKMAP_BYTES) throw new Error("blockmap-missing");
    const parse = (bytes) =>
      JSON.parse(zlib.inflateRawSync(bytes, { maxOutputLength: MAX_BLOCKMAP_EXPANDED_BYTES }).toString("utf8"));
    const bodySize = this.file.size - mapSize - 4;
    const newMap = parse(await this.readRemote(bodySize, bodySize + mapSize));
    const oldSize = await fileSize(this.oldFile);
    const handle = await fsp.open(this.oldFile, "r");
    try {
      const length = Buffer.alloc(4);
      await handle.read(length, 0, 4, oldSize - 4);
      const oldMapSize = length.readUInt32BE(0);
      if (!oldMapSize || oldMapSize > Math.min(MAX_BLOCKMAP_BYTES, oldSize - 4)) throw new Error("blockmap-missing");
      const bytes = Buffer.alloc(oldMapSize);
      await handle.read(bytes, 0, oldMapSize, oldSize - 4 - oldMapSize);
      return planFromBlockMaps(parse(bytes), newMap, bodySize, this.file.size);
    } finally {
      await handle.close();
    }
  }

  async readRemote(start, end) {
    const controller = this.childController();
    const timer = setTimeout(() => controller.abort(), this.limits.metadataTimeoutMs);
    try {
      const reader = await this.network.openRange(this.route, this.assetUrl(this.route), {
        start,
        end,
        total: this.file.size,
        signal: controller.signal
      });
      const chunks = [];
      let received = 0;
      while (received < end - start) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        received += value.length;
      }
      if (received !== end - start) throw new UpdateNetworkError("network");
      return Buffer.concat(chunks);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async transfer() {
    const output = await fsp.open(this.part, (await fileSize(this.part)) === null ? "w" : "r+");
    let input = null;
    try {
      this.report(true);
      for (const step of this.plan) {
        if (step.end <= this.offset) continue;
        if (step.kind === "copy") {
          if (!input) input = await fsp.open(this.oldFile, "r");
          await this.copy(step, input, output);
        } else {
          await this.fetchStep(step, output);
        }
      }
      await output.sync();
    } finally {
      await output.close();
      if (input) await input.close();
    }
  }

  async write(output, bytes) {
    let written = 0;
    while (written < bytes.length) {
      const result = await output.write(bytes, written, bytes.length - written, this.offset);
      written += result.bytesWritten;
      this.offset += result.bytesWritten;
    }
  }

  async copy(step, input, output) {
    const buffer = Buffer.alloc(MIB);
    while (this.offset < step.end) {
      this.throwIfAborted();
      const wanted = Math.min(buffer.length, step.end - this.offset);
      const { bytesRead } = await input.read(buffer, 0, wanted, step.from + (this.offset - step.start));
      if (!bytesRead) throw new UpdateNetworkError("local-io");
      await this.write(output, buffer.subarray(0, bytesRead));
    }
  }

  async fetchStep(step, output) {
    while (this.offset < step.end) {
      this.throwIfAborted();
      const source = this.route;
      const code = await this.stream(source, step.end, output);
      this.throwIfAborted();
      if (code && code !== "switch") await this.recover(source, code);
    }
  }

  /** 从当前位置读到 end；返回 null（读完）、"switch"（已改线路）或失败码。磁盘错误直接抛出。 */
  async stream(source, end, output) {
    const controller = this.childController();
    const active = { controller, switching: false };
    this.activeStream = active;
    let stalled = false;
    let timer = null;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        controller.abort();
      }, this.limits.stallMs);
    };
    const failure = (error) => {
      if (active.switching) return "switch";
      if (stalled) return "stalled";
      return error instanceof UpdateNetworkError ? error.code : "network";
    };
    try {
      arm();
      let reader;
      try {
        reader = await this.network.openRange(source, this.assetUrl(source), {
          start: this.offset,
          end,
          total: this.file.size,
          signal: controller.signal
        });
      } catch (error) {
        return failure(error);
      }
      while (this.offset < end) {
        let chunk;
        try {
          chunk = await reader.read();
        } catch (error) {
          return failure(error);
        }
        if (chunk.done) return active.switching ? "switch" : "network";
        arm();
        const bytes = chunk.value.subarray(0, end - this.offset);
        await this.write(output, bytes);
        this.rateSamples.push({ at: this.now(), bytes: bytes.length });
        this.report(false);
        this.maybeCompare();
      }
      return null;
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (this.activeStream === active) this.activeStream = null;
    }
  }

  /** 失败后决定：换站、同站重试或放弃。有实际推进就重新计数。 */
  async recover(source, code) {
    if (this.offset - this.failureOffset >= PROGRESS_RESETS_FAILURES) this.failures = 0;
    this.failureOffset = this.offset;
    this.failures += 1;
    this.log("WARN", { stage: "download-retry", route: source, version: this.version, code });
    if (FATAL_SOURCE_CODES.has(code)) this.exclude(source, code);
    if (!this.usableSources().length) throw new UpdateNetworkError("no-route");
    if (this.failures >= this.limits.maxFailures) throw new UpdateNetworkError(code);
    const other = this.otherSource();
    if (other && (this.excluded.has(source) || code === "stalled" || this.failures % 2 === 0)) this.switchTo(other, code);
    if (this.failures > 1) {
      await this.sleep(Math.min(this.limits.retryMaxMs, this.limits.retryBaseMs * 2 ** (this.failures - 2)));
    }
  }

  sleep(ms) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.signal.removeEventListener("abort", done);
        resolve(undefined);
      };
      const timer = setTimeout(done, ms);
      this.signal.addEventListener("abort", done, { once: true });
    });
  }

  switchTo(source, code) {
    this.route = source;
    this.rateSamples = [];
    this.nextCompareAt = this.now() + this.compareDelay;
    this.log("INFO", { stage: "route-switch", route: source, version: this.version, code });
    this.onState({ phase: "switching", route: source, ...this.progress() });
  }

  currentRate() {
    const cutoff = this.now() - this.limits.rateWindowMs;
    while (this.rateSamples.length && this.rateSamples[0].at < cutoff) this.rateSamples.shift();
    // 整个窗口只来了一块：按窗口平均，否则「每隔几秒漏一点」会既不算慢也不算停滞
    if (this.rateSamples.length === 1) return this.rateSamples[0].bytes / this.limits.rateWindowMs;
    if (!this.rateSamples.length) return 0;
    const span = this.now() - this.rateSamples[0].at;
    const bytes = this.rateSamples.slice(1).reduce((sum, item) => sum + item.bytes, 0);
    return span > 0 ? bytes / span : 0;
  }

  /** 速度偏低时后台测另一站，明显更快才换；测速间隔逐次加倍，不反复打扰。 */
  maybeCompare() {
    const other = this.otherSource();
    if (this.comparing || !other || this.now() < this.nextCompareAt) return;
    const rate = this.currentRate();
    if (!rate || rate * 1000 >= this.limits.slowBytesPerSecond) return;
    const { transferred, total } = this.progress();
    if ((total - transferred) / rate < this.limits.slowMinRemainingMs) return;
    const from = this.route;
    this.comparing = true;
    void this.sample(other, this.childController())
      .then((result) => {
        if (!result || this.background.signal.aborted || this.route !== from) return;
        if (result.rate < this.currentRate() * this.limits.switchFactor) return;
        const active = this.activeStream;
        this.switchTo(other, "slow");
        if (active) {
          active.switching = true;
          active.controller.abort();
        }
      })
      .catch(() => {})
      .finally(() => {
        this.comparing = false;
        this.compareDelay *= 2;
        this.nextCompareAt = this.now() + this.compareDelay;
      });
  }

  /** 进度只计需要联网的字节，差分时不会因本地拷贝而虚高。 */
  progress() {
    let total = 0;
    let transferred = 0;
    for (const step of this.plan) {
      if (step.kind !== "net") continue;
      total += step.end - step.start;
      transferred += Math.max(0, Math.min(this.offset, step.end) - step.start);
    }
    return { transferred, total };
  }

  report(force) {
    const now = this.now();
    if (!force && now - this.lastReportAt < this.limits.progressMs) return;
    this.lastReportAt = now;
    const { transferred, total } = this.progress();
    this.onState({
      phase: "transferring",
      route: this.route,
      transferred,
      total,
      bytesPerSecond: Math.round(this.currentRate() * 1000)
    });
  }
}

module.exports = { DEFAULT_LIMITS, UpdateDownloader, hashFile };
