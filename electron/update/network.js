"use strict";

const { MAX_MANIFEST_BYTES, validateUpdateUrl } = require("./config");
const { decodeUtf8 } = require("./manifest");

class UpdateNetworkError extends Error {
  constructor(code, statusCode) {
    super(code);
    this.name = "UpdateNetworkError";
    this.code = code;
    this.statusCode = statusCode || null;
    this.retryable = isRetryableCode(code);
    this.elapsed = null;
  }
}

function isRetryableCode(code) {
  return [
    "timeout",
    "network",
    "stalled",
    "http-404",
    "http-429",
    "http-5xx",
    "bad-range",
    "bad-length",
    "bad-content-type"
  ].includes(code);
}

function header(response, name) {
  try {
    return response.headers.get(name);
  } catch {
    return null;
  }
}

function cancelBody(response) {
  try {
    const body = response && response.body;
    if (body && typeof body.cancel === "function") return Promise.resolve(body.cancel()).catch(() => {});
  } catch {
    /* 响应体由请求层回收 */
  }
  return Promise.resolve();
}

function statusCodeFor(code, status) {
  if (status === 404) return "http-404";
  if (status === 429) return "http-429";
  if (status >= 500 && status <= 599) return "http-5xx";
  return code || `http-${status}`;
}

function createDeadline(timeoutMs, externalSignal, now) {
  const controller = new AbortController();
  const startedAt = now();
  let timedOut = false;
  let cancelled = false;
  const onAbort = () => {
    cancelled = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) onAbort();
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(0, timeoutMs));
  return {
    signal: controller.signal,
    elapsed: () => now() - startedAt,
    timedOut: () => timedOut,
    cancelled: () => cancelled,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  };
}

function asNetworkError(error, deadline) {
  if (error instanceof UpdateNetworkError) return error;
  if (deadline.cancelled()) return new UpdateNetworkError("cancelled");
  if (deadline.timedOut()) return new UpdateNetworkError("timeout");
  const causeCode = error && error.cause && error.cause.code;
  const directCode = error && error.code;
  if (["ENOSPC", "EACCES", "EPERM"].includes(causeCode || directCode)) {
    return new UpdateNetworkError("local-io");
  }
  return new UpdateNetworkError("network");
}

async function readLimited(response, maxBytes, deadline) {
  const declared = Number(header(response, "content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await cancelBody(response);
    throw new UpdateNetworkError("response-too-large");
  }
  const body = response.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        total += chunk.length;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            /* 超限后忽略清理错误 */
          }
          throw new UpdateNetworkError("response-too-large");
        }
        chunks.push(chunk);
      }
    } catch (error) {
      throw asNetworkError(error, deadline);
    }
    return Buffer.concat(chunks, total);
  }
  if (typeof response.arrayBuffer === "function") {
    let buffer;
    try {
      buffer = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw asNetworkError(error, deadline);
    }
    if (buffer.length > maxBytes) throw new UpdateNetworkError("response-too-large");
    return buffer;
  }
  throw new UpdateNetworkError("invalid-response");
}

function plausibleAssetType(response) {
  const type = String(header(response, "content-type") || "").split(";")[0].trim().toLowerCase();
  if (!type) return true;
  if (["text/html", "application/xhtml+xml", "application/json"].includes(type) || type.endsWith("+json")) return false;
  return true;
}

function looksLikeHtml(bytes) {
  if (!bytes || bytes.length === 0) return false;
  let index = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) index = 3;
  while (index < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[index])) index += 1;
  return index < bytes.length && bytes[index] === 0x3c;
}

class UpdateNetwork {
  constructor(options) {
    this.fetchImpl = options.fetchImpl;
    this.now = options.now || Date.now;
  }

  async follow(source, url, options, handleResponse) {
    const deadline = createDeadline(options.timeoutMs, options.signal, this.now);
    const current = String(url);
    try {
      if (!validateUpdateUrl(current, [source])) throw new UpdateNetworkError("redirect-blocked");
      let response;
      try {
        response = await this.fetchImpl(current, {
          method: "GET",
          redirect: "follow",
          credentials: "omit",
          cache: "no-store",
          headers: options.headers,
          signal: deadline.signal
        });
      } catch (error) {
        throw asNetworkError(error, deadline);
      }
      return await handleResponse(response, deadline);
    } catch (error) {
      const mapped = asNetworkError(error, deadline);
      if (mapped.code === "cancelled" && mapped.elapsed === null) mapped.elapsed = deadline.elapsed();
      throw mapped;
    } finally {
      deadline.cleanup();
    }
  }

  async fetchManifest(source, url, options) {
    return this.follow(
      source,
      url,
      {
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        headers: { accept: "application/yaml, text/yaml, application/x-yaml, text/plain;q=0.8" }
      },
      async (response, deadline) => {
        if (response.status !== 200) {
          await cancelBody(response);
          throw new UpdateNetworkError(statusCodeFor("http-status", response.status), response.status);
        }
        if (String(header(response, "content-type") || "").toLowerCase().includes("text/html")) {
          await cancelBody(response);
          throw new UpdateNetworkError("html-response");
        }
        const bytes = await readLimited(response, MAX_MANIFEST_BYTES, deadline);
        let text;
        try {
          text = decodeUtf8(bytes);
        } catch {
          throw new UpdateNetworkError("invalid-utf8");
        }
        if (/^\s*</.test(text)) throw new UpdateNetworkError("html-response");
        return { text, bytes: bytes.length, elapsed: deadline.elapsed() };
      }
    );
  }

  /** 小文件整体读入（旧版本清单、blockmap）；上限与超时由调用方给出。 */
  async fetchBuffer(source, url, options) {
    return this.follow(
      source,
      url,
      { timeoutMs: options.timeoutMs, signal: options.signal, headers: { accept: "*/*" } },
      async (response, deadline) => {
        if (response.status !== 200) {
          await cancelBody(response);
          throw new UpdateNetworkError(statusCodeFor(null, response.status), response.status);
        }
        return readLimited(response, options.maxBytes, deadline);
      }
    );
  }

  /**
   * D469：打开安装包的 [start, end) 区间并返回流读取器。超时与停滞由调用方经 signal 控制。
   * 服务器忽略 Range 而返回 200 时，只有从 0 开始才可用（调用方读够 end 即停）。
   */
  async openRange(source, url, options) {
    const { start, end, total, signal } = options;
    if (!validateUpdateUrl(String(url), [source])) throw new UpdateNetworkError("redirect-blocked");
    const response = await this.fetchImpl(String(url), {
      method: "GET",
      redirect: "follow",
      credentials: "omit",
      cache: "no-store",
      headers: { accept: "*/*", range: `bytes=${start}-${end - 1}` },
      signal
    });
    let code = null;
    if (response.status === 206) {
      if (String(header(response, "content-range") || "") !== `bytes ${start}-${end - 1}/${total}`) code = "bad-range";
    } else if (response.status === 200) {
      if (start !== 0) code = "bad-range";
      else if (Number(header(response, "content-length")) !== total) code = "bad-length";
    } else {
      code = statusCodeFor(null, response.status);
    }
    if (!code && !plausibleAssetType(response)) code = "bad-content-type";
    if (!code && !(response.body && typeof response.body.getReader === "function")) code = "invalid-response";
    if (code) {
      await cancelBody(response);
      throw new UpdateNetworkError(code, response.status);
    }
    return response.body.getReader();
  }
}

module.exports = {
  UpdateNetwork,
  UpdateNetworkError,
  isRetryableCode,
  looksLikeHtml
};
