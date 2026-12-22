"use strict";

const { MAX_REDIRECTS, validateUpdateUrl } = require("./config");

const FILTERED_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-user-staging-id",
  "x-device-id"
]);

class OutboundGuard {
  constructor(session) {
    this.session = session;
    this.sources = [];
    this.installed = false;
    this.active = new Map();
    this.redirects = new Map();
  }

  setSources(sources) {
    this.sources = Array.from(new Set(Array.isArray(sources) ? sources : [])).filter((source) => source === "github" || source === "cnb");
  }

  allows(url) {
    return Boolean(validateUpdateUrl(url, this.sources));
  }

  hasActiveRequests() {
    return this.active.size > 0;
  }

  prune(now) {
    const cutoff = now - 120000;
    for (const [id, at] of this.active) {
      if (at < cutoff) this.active.delete(id);
    }
    for (const [id, entry] of this.redirects) {
      if (entry.at < cutoff) this.redirects.delete(id);
    }
  }

  install() {
    if (this.installed || !this.session || !this.session.webRequest) return this;
    const request = this.session.webRequest;
    request.onBeforeRequest((details, callback) => {
      const now = Date.now();
      this.prune(now);
      const id = details && details.id;
      const hops = id !== undefined ? this.redirects.get(id) : null;
      if (!this.allows(details.url) || (hops && hops.count > MAX_REDIRECTS)) {
        callback({ cancel: true });
        return;
      }
      if (id !== undefined) this.active.set(id, now);
      callback({ cancel: false });
    });
    request.onBeforeSendHeaders((details, callback) => {
      if (!this.allows(details.url)) {
        callback({ cancel: true });
        return;
      }
      const requestHeaders = {};
      for (const [name, value] of Object.entries(details.requestHeaders || {})) {
        if (!FILTERED_HEADERS.has(name.toLowerCase())) requestHeaders[name] = value;
      }
      callback({ requestHeaders });
    });
    if (typeof request.onBeforeRedirect === "function") {
      request.onBeforeRedirect((details) => {
        const id = details && details.id;
        if (id === undefined) return;
        const now = Date.now();
        const entry = this.redirects.get(id) || { count: 0, at: now };
        entry.count += 1;
        entry.at = now;
        this.redirects.set(id, entry);
        this.active.set(id, now);
      });
    }
    const finish = (details) => {
      const id = details && details.id;
      if (id === undefined) return;
      this.active.delete(id);
      this.redirects.delete(id);
    };
    if (typeof request.onCompleted === "function") request.onCompleted(finish);
    if (typeof request.onErrorOccurred === "function") request.onErrorOccurred(finish);
    this.installed = true;
    return this;
  }

  async closeConnections() {
    this.active.clear();
    if (!this.session || typeof this.session.closeAllConnections !== "function") return;
    try {
      await this.session.closeAllConnections();
    } catch {
      /* 已无连接 */
    }
  }
}

module.exports = { FILTERED_HEADERS, OutboundGuard };
