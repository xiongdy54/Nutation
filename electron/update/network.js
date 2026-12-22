"use strict";

const {
  ASSET_RANGE_HEADER,
  MAX_MANIFEST_BYTES,
  MAX_REDIRECTS,
  PROBE_BYTES,
  validateUpdateUrl
} = require("./config");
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
    let current = String(url);
    let redirects = 0;
    try {
      while (true) {
        if (!validateUpdateUrl(current, [source])) throw new UpdateNetworkError("redirect-blocked");
        let response;
        try {
          response = await this.fetchImpl(current, {
            method: "GET",
            redirect: "manual",
            credentials: "omit",
            cache: "no-store",
            headers: options.headers,
            signal: deadline.signal
          });
        } catch (error) {
          throw asNetworkError(error, deadline);
        }
        const status = Number(response.status);
        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = header(response, "location");
          await cancelBody(response);
          if (!location) throw new UpdateNetworkError("redirect-invalid");
          if (redirects >= MAX_REDIRECTS) throw new UpdateNetworkError("redirect-limit");
          let next;
          try {
            next = new URL(location, current).href;
          } catch {
            throw new UpdateNetworkError("redirect-invalid");
          }
          if (!validateUpdateUrl(next, [source])) throw new UpdateNetworkError("redirect-blocked");
          redirects += 1;
          current = next;
          continue;
        }
        return await handleResponse(response, deadline);
      }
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

  async probeAsset(source, url, expectedSize, options) {
    return this.follow(
      source,
      url,
      {
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        headers: { accept: "*/*", range: ASSET_RANGE_HEADER }
      },
      async (response, deadline) => {
        if (response.status === 200) {
          const total = Number(header(response, "content-length"));
          if (!Number.isFinite(total) || total !== expectedSize) {
            await cancelBody(response);
            throw new UpdateNetworkError("bad-length");
          }
          if (!plausibleAssetType(response)) {
            await cancelBody(response);
            throw new UpdateNetworkError("bad-content-type");
          }
          await cancelBody(response);
          return { kind: "full", elapsed: deadline.elapsed(), supportsRange: false };
        }
        if (response.status !== 206) {
          await cancelBody(response);
          throw new UpdateNetworkError(statusCodeFor("http-status", response.status), response.status);
        }
        const range = String(header(response, "content-range") || "");
        const expectedRange = `bytes 0-${PROBE_BYTES - 1}/${expectedSize}`;
        if (range !== expectedRange) {
          await cancelBody(response);
          throw new UpdateNetworkError("bad-range");
        }
        if (!plausibleAssetType(response)) {
          await cancelBody(response);
          throw new UpdateNetworkError("bad-content-type");
        }
        const declared = header(response, "content-length");
        if (declared !== null && Number(declared) !== PROBE_BYTES) {
          await cancelBody(response);
          throw new UpdateNetworkError("bad-length");
        }
        const bytes = await readLimited(response, PROBE_BYTES, deadline);
        if (bytes.length !== PROBE_BYTES) throw new UpdateNetworkError("bad-range");
        if (looksLikeHtml(bytes)) throw new UpdateNetworkError("bad-content-type");
        return { kind: "range", elapsed: deadline.elapsed(), supportsRange: true };
      }
    );
  }
}

module.exports = {
  UpdateNetwork,
  UpdateNetworkError,
  isRetryableCode
};
