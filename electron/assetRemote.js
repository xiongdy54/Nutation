"use strict";
// v49.237 / D409：用户内容里遗留的 http(s) 图片 / 音频媒体 → 主进程下载并落本地资产（materializeMedia 的
// 「其他协议」分支）。出站纪律：仅 HTTPS、拒绝凭据 / 回环 / 私网 / 链路本地 / 保留地址、禁重定向、
// Content-Type 必须 image/*（png/jpg/webp/gif）或 audio/*（mp3/wav/ogg/m4a）、单响应 ≤10MB。
// 失败由渲染层降级为纯文本（保留 alt / 标签）并明示，不阻塞落库。
const { net } = require("electron");
const dns = require("dns").promises;
const netMod = require("net");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const MAX_BYTES = 10 * 1024 * 1024;
const CACHE = new Map();

function isPrivateIp(ip) {
  const s = String(ip || "").trim();
  if (netMod.isIPv4(s)) {
    const p = s.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    return (
      p[0] === 0 || p[0] === 10 || p[0] === 127 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      p[0] >= 224
    );
  }
  if (netMod.isIPv6(s)) {
    const low = s.toLowerCase();
    if (low === "::1" || low === "::" || low.startsWith("fe80") || low.startsWith("fc") || low.startsWith("fd")) return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(low);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return true;
}

async function isPublicHost(hostname, lookupImpl) {
  const host = String(hostname || "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost")) return false;
  if (netMod.isIP(host)) return !isPrivateIp(host);
  const lookup = typeof lookupImpl === "function" ? lookupImpl : (h) => dns.lookup(h, { all: true });
  try {
    const rows = await lookup(host);
    const list = Array.isArray(rows) ? rows : [rows];
    if (!list.length) return false;
    return list.every((r) => {
      const ip = typeof r === "string" ? r : r && r.address;
      return !!ip && !isPrivateIp(ip);
    });
  } catch {
    return false;
  }
}

function mediaKindOf(contentType) {
  const m = /^(image|audio)\/([a-z0-9.+-]+)/.exec(String(contentType || "").toLowerCase());
  if (!m) return null;
  const major = m[1];
  const sub = m[2];
  let ext = null;
  if (major === "image") {
    if (sub === "jpeg" || sub === "jpg") ext = "jpg";
    else if (sub === "png") ext = "png";
    else if (sub === "webp") ext = "webp";
    else if (sub === "gif") ext = "gif";
  } else if (sub.includes("mpeg") || sub === "mp3") ext = "mp3";
  else if (sub === "wav" || sub === "x-wav" || sub === "wave") ext = "wav";
  else if (sub === "ogg") ext = "ogg";
  else if (sub === "mp4" || sub === "m4a" || sub === "x-m4a") ext = "m4a";
  return ext ? { major, ext } : null;
}

async function readBoundedBody(res, max) {
  const body = res && res.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      total += buf.length;
      if (total > max) {
        try { await reader.cancel(); } catch { /* 忽略 */ }
        return null;
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }
  if (res && typeof res.arrayBuffer === "function") {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > max) return null;
    return Buffer.from(ab);
  }
  return null;
}

/**
 * 下载远程图片 / 音频并落资产（kind: 图片 `card-image` → img- 前缀；音频 `audio` → aud- 前缀）。
 * 成功返回 `{ assetPath }`；失败返回 `{ error }`。
 */
async function fetchRemote(input, createAsset, opts = {}) {
  const url = String((input && input.url) || "");
  const ownerKey = String((input && input.ownerKey) || "");
  if (!ownerKey) return { error: "缺少资产归属" };
  let u;
  try {
    u = new URL(url);
  } catch {
    return { error: "非法媒体地址" };
  }
  if (u.protocol !== "https:") return { error: "仅允许 HTTPS 媒体地址" };
  if (u.username || u.password) return { error: "地址不得包含凭据" };
  if (!(await isPublicHost(u.hostname, opts.lookupImpl))) return { error: "不允许的媒体主机" };
  const cacheKey = `${ownerKey}|${url}`;
  const hit = CACHE.get(cacheKey);
  if (hit) return { assetPath: hit };
  const doFetch = typeof opts.fetchImpl === "function" ? opts.fetchImpl : (x, init) => net.fetch(x, init);
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000;
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_BYTES;
  try {
    const res = await doFetch(url, {
      redirect: "manual",
      credentials: "omit",
      headers: { "User-Agent": UA, Accept: "image/*,audio/*" },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res) return { error: "下载失败（无响应）" };
    if (res.status >= 300 && res.status < 400) return { error: "媒体重定向被拒绝" };
    if (!res.ok) return { error: `下载失败（HTTP ${res.status}）` };
    const type = res.headers && res.headers.get ? res.headers.get("content-type") : "";
    const info = mediaKindOf(type);
    if (!info) return { error: "响应不是受支持的图片或音频" };
    const declared = Number((res.headers && res.headers.get && res.headers.get("content-length")) || 0);
    if (declared > maxBytes) return { error: "媒体超过 10MB" };
    const buf = await readBoundedBody(res, maxBytes);
    if (!buf || !buf.length) return { error: "媒体为空或超过 10MB" };
    const kind = info.major === "audio" ? "audio" : "card-image";
    const asset = createAsset(ownerKey, kind, info.ext, buf);
    if (asset && asset.assetPath) {
      if (CACHE.size >= 200) CACHE.delete(CACHE.keys().next().value);
      CACHE.set(cacheKey, asset.assetPath);
      return { assetPath: asset.assetPath };
    }
    return { error: "资产写入失败" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** 单个文件的总时限：防止对方极慢地滴流拖住导入 */
const MAX_DOWNLOAD_MS = 5 * 60 * 1000;

/** 一次请求；遇到跳转只报告目标地址，不自动跟随（每一跳都要重新核对主机）。 */
function requestOnce(url, maxBytes, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = net.request({ url, redirect: "manual", credentials: "omit", useSessionCookies: false });
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(value);
    };
    /** responded＝对方有回应，只是这个文件取不了 */
    const fail = (message, responded = false) => {
      finish(reject, Object.assign(new Error(message), { responded }));
      req.abort();
    };
    const startedAt = Date.now();
    // 计的是「多久没有新数据」，大音频慢慢下也不会被掐断
    let timer = setTimeout(() => fail("下载超时"), timeoutMs);
    req.setHeader("User-Agent", UA);
    req.setHeader("Accept", "image/*,audio/*;q=0.9");
    req.on("redirect", (_status, _method, location) => {
      finish(resolve, { location });
      req.abort();
    });
    req.on("response", (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) return fail(`下载失败（HTTP ${res.statusCode}）`, true);
      const chunks = [];
      let total = 0;
      res.on("data", (chunk) => {
        total += chunk.length;
        if (total > maxBytes) return fail("媒体过大", true);
        if (Date.now() - startedAt > MAX_DOWNLOAD_MS) return fail("下载超时");
        chunks.push(chunk);
        clearTimeout(timer);
        if (!done) timer = setTimeout(() => fail("下载超时"), timeoutMs);
      });
      res.on("end", () => finish(resolve, { body: Buffer.concat(chunks) }));
      res.on("error", (e) => finish(reject, e));
    });
    req.on("error", (e) => finish(reject, e));
    req.end();
  });
}

/**
 * D458：导入文件时取回网页 / 文档引用的图片与音频。只访问 HTTPS 公网主机，至多跟随 3 次跳转且逐跳核对。
 * 返回字节；类型由调用方按文件头识别。失败抛错。
 */
async function downloadMedia(url, maxBytes, opts = {}) {
  const once = opts.requestImpl || requestOnce;
  let next = String(url);
  // 已经给出跳转就说明站点有回应：之后的失败只算这一个文件取不到
  const refuse = (message, hop) => Object.assign(new Error(message), { responded: hop > 0 });
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(next);
    if (u.protocol !== "https:") throw refuse("仅允许 HTTPS 媒体地址", hop);
    if (u.username || u.password) throw refuse("地址不得包含凭据", hop);
    if (!(await isPublicHost(u.hostname, opts.lookupImpl))) throw refuse("不允许的媒体主机", hop);
    const r = await once(u.href, maxBytes, opts.timeoutMs || 12000).catch((e) => {
      throw hop > 0 ? Object.assign(e, { responded: true }) : e;
    });
    if (r.body) return r.body;
    next = new URL(r.location, u).href;
  }
  throw refuse("跳转次数过多", 1);
}

function clearRemoteCache() {
  CACHE.clear();
}

module.exports = { requestOnce, fetchRemote, downloadMedia, isPublicHost, isPrivateIp, mediaKindOf, clearRemoteCache };
