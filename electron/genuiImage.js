"use strict";

const fs = require("fs");
const path = require("path");
const { createHash, randomUUID } = require("crypto");
const { setTimeout: delay } = require("timers/promises");
const { norm } = require("./atlas");
const { writeJsonAtomic } = require("./jsonFile");
const { resolveImagePath, imageCacheDir, IMAGE_FILE, MAX_IMAGE_BYTES, MIME } = require("./nuiimgPath");
const sources = require("./genuiImageSources");

const DAY = 86400000;
const NONE = Object.freeze({ state: "none", confidence: "none", tier: "none" });
const hashOf = bytes => createHash("sha256").update(bytes).digest("hex");
const objectName = (value, max) => typeof value === "string" && value.trim() && [...value.trim()].length <= max &&
  !/[:：][\/\\]{2}|www\.|^[\/\\]|^[a-z][a-z\d+.-]*:\S|[〈〉\p{Cc}]/iu.test(value.trim().normalize("NFKC"));

function normalizeInput(input) {
  if (!input || typeof input !== "object" || !objectName(input.subject, 60) || typeof input.kind !== "string" || !Object.hasOwn(sources.PROPERTIES, input.kind) ||
      "url" in input || "src" in input || (input.alias != null && !objectName(input.alias, 80))) return null;
  return {
    subject: input.subject.trim(), kind: input.kind, alias: input.alias?.trim(),
    view: typeof input.view === "string" && Object.hasOwn(sources.VIEW_PROPERTIES, input.view) ? input.view : undefined,
    about: typeof input.about === "string" ? input.about.replace(/\s+/g, " ").trim().slice(0, 80) || undefined : undefined,
    lang: ["zh", "zht", "zh-TW", "en", "ja"].includes(input.lang) ? input.lang : "zh",
    // D424：名牌肖像——节点已由 person:resolve 定位（不是模型给的编号），直接按节点取图；只读缓存时不走这条（它可能联网查节点）
    ...(input.kind === "person" && !input.cacheOnly && /^Q[1-9]\d*$/.test(input.qid || "") ? { qid: input.qid } : {}),
  };
}

function parseImage(bytes, contentType) {
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) return null;
  const mime = contentType?.split(";")[0].trim().toLowerCase();
  if (mime === MIME.png && bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) && bytes.toString("ascii", 12, 16) === "IHDR") {
    return { ext: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (mime === MIME.jpg && bytes[0] === 255 && bytes[1] === 216) {
    for (let i = 2; i + 8 < bytes.length && bytes[i] === 255;) {
      const marker = bytes[i + 1];
      if (marker === 255) { i++; continue; }
      if (marker === 218 || marker === 217) break;
      const size = bytes.readUInt16BE(i + 2);
      if (size < 2 || i + 2 + size > bytes.length) break;
      if (size >= 8 && [192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        return { ext: "jpg", width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
      }
      i += 2 + size;
    }
  }
  if (mime === MIME.webp && bytes.length >= 30 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    const type = bytes.toString("ascii", 12, 16);
    if (type === "VP8X" && !(bytes[20] & 2)) return { ext: "webp", width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
    if (type === "VP8L" && bytes[20] === 47) {
      const size = bytes.readUInt32LE(21);
      return { ext: "webp", width: 1 + (size & 0x3fff), height: 1 + ((size >>> 14) & 0x3fff) };
    }
    if (type === "VP8 " && bytes.subarray(23, 26).equals(Buffer.from("9d012a", "hex"))) {
      return { ext: "webp", width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
  }
  return null;
}

function readCachedImage(userData, src, limit = MAX_IMAGE_BYTES) {
  const file = resolveImagePath(userData, src);
  if (!file) return null;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > limit) return null;
    const bytes = fs.readFileSync(file);
    const mime = MIME[path.extname(file).slice(1)];
    const info = parseImage(bytes, mime);
    return info?.width && info.height && bytes.length <= limit && path.basename(file) === `${hashOf(bytes)}.${info.ext}` ? { ...info, mime, bytes } : null;
  } catch { return null; }
}

async function boundedBody(response, max) {
  if (!response.body || Number(response.headers.get("content-length")) > max) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > max) return null;
      chunks.push(value);
    }
  } finally { void reader.cancel().catch(() => {}); }
}

function createGenuiImage({ userData, version, fetch, getSettings, atlasResolve = () => null, find = async () => null, now = Date.now, hostInterval = 250 }) {
  const root = imageCacheDir(userData);
  const indexFile = path.join(root, "index.json");
  const hosts = new Map();
  const inflight = new Map();
  const running = new Set();
  const ua = `Nutation/${version} (Electron; +https://github.com/xiongdy54/Nutation) ImageFetch`;
  let index;
  let generation = 0;
  let writes = 0;
  let directTimeouts = 0;
  let directUntil = 0;

  const settings = () => { try { return getSettings() || {}; } catch { return {}; } };
  const enabled = () => settings().app?.genuiImages !== false;
  const webAccess = () => settings().app?.webAccess !== false;
  const relaySetting = () => sources.normalizeImageRelay(settings().app?.genuiImageRelay);
  function loadIndex() {
    if (!index) {
      index = new Map();
      try { index = new Map(Object.entries(JSON.parse(fs.readFileSync(indexFile, "utf8")))); } catch { /* Empty cache */ }
    }
    return index;
  }

  function prune() {
    const entries = loadIndex();
    const files = new Map();
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (entry.isFile() && IMAGE_FILE.test(entry.name)) files.set(entry.name, fs.statSync(path.join(root, entry.name)).size);
    }
    const keep = new Set();
    let total = 0;
    let keptEntries = 0;
    for (const [key, entry] of [...entries].sort((a, b) => (b[1]?.used || b[1]?.at || 0) - (a[1]?.used || a[1]?.at || 0))) {
      const file = entry?.file;
      const added = file && !keep.has(file) ? files.get(file) : 0;
      if (!entry || !Number.isFinite(entry.at) || now() - entry.at > (file ? 30 : 7) * DAY || (file && !files.has(file)) || total + added > 200 * 1024 * 1024 || keptEntries >= 3000) {
        entries.delete(key);
      } else {
        if (file) keep.add(file);
        total += added;
        keptEntries++;
      }
    }
    const retained = new Set([...entries.values()].map(entry => entry.file));
    for (const file of files.keys()) if (!retained.has(file)) fs.unlinkSync(path.join(root, file));
    writeJsonAtomic(indexFile, Object.fromEntries(entries));
  }

  function maintainCache() { try { if (fs.existsSync(root)) prune(); } catch { /* Cache maintenance is best effort */ } }

  function result(entry) {
    return { state: "ok", confidence: "high", tier: entry.tier,
      src: `nuiimg://g/${entry.file}`, credit: entry.credit, bytes: entry.bytes, w: entry.w, h: entry.h };
  }

  function save(key, found) {
    const entry = { at: now(), used: now(), webAccess: webAccess() };
    if (found) {
      entry.file = `${hashOf(found.bytes)}.${found.ext}`;
      Object.assign(entry, { credit: found.credit, tier: found.tier, bytes: found.bytes.length, w: found.width, h: found.height });
      fs.mkdirSync(root, { recursive: true });
      const file = path.join(root, entry.file);
      const temporary = `${file}.${randomUUID()}.tmp`;
      try { fs.writeFileSync(temporary, found.bytes, { flag: "wx" }); fs.renameSync(temporary, file); }
      finally { fs.rmSync(temporary, { force: true }); }
    }
    loadIndex().set(key, entry);
    writeJsonAtomic(indexFile, Object.fromEntries(index));
    if (++writes % 50 === 0) maintainCache();
    return found ? result(entry) : NONE;
  }

  function requestApi(budget) {
    async function request(value, kind, extra = {}) {
      let target = sources.httpsUrl(value);
      if (!target) return null;
      const origin = target.origin;
      const redirectBody = /^\/wikipedia\/commons\/(?:thumb\/)?[a-f0-9]\/[a-f0-9]{2}\//;
      for (let hop = 0; hop <= 2; hop++) {
        const host = target.hostname;
        const trustedHost = sources.isImageHost(host);
        const relay = relaySetting();
        const relayProbe = relay.startsWith("https://") ? sources.httpsUrl(relay.replace("{url}", "https://upload.wikimedia.org/x.jpg")) : null;
        const customRelay = extra.relay && hop === 0 && relayProbe && target.origin === relayProbe.origin;
        if (!trustedHost && !customRelay) return null;
        const slot = hosts.get(host) || { tail: Promise.resolve(), next: 0, until: 0 };
        hosts.set(host, slot);
        const requestUrl = target.href;
        const operation = slot.tail.then(async () => {
          if (slot.until > now() || (extra.wikimedia && directUntil > now())) return null;
          if (slot.next > now()) await delay(slot.next - now(), undefined, { signal: budget }).catch(() => {});
          if (budget.aborted || !enabled()) return null;
          slot.next = now() + hostInterval;
          const timeout = AbortSignal.timeout(extra.timeoutMs ?? 6000);
          const signal = AbortSignal.any([budget, timeout]);
          let response;
          try {
            response = await fetch(requestUrl, {
              redirect: "manual", credentials: "omit", signal,
              headers: { "User-Agent": ua, ...(extra.artic ? { "AIC-User-Agent": ua } : {}) },
            });
            if ([403, 429].includes(response.status)) slot.until = now() + 10 * 60000;
            if ([301, 302, 303, 307, 308].includes(response.status)) return { redirect: response.headers.get("location") };
            if (!response.ok) return null;
            const type = response.headers.get("content-type") || "";
            if (kind === "json" && !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(type)) return null;
            if (kind === "image" && !/^image\/(?:jpeg|png|webp)(?:\s*;|$)/i.test(type)) return null;
            const bytes = await boundedBody(response, kind === "image" ? MAX_IMAGE_BYTES : 1024 * 1024);
            if (!bytes) return null;
            if (kind === "json") return { data: JSON.parse(bytes.toString("utf8")) };
            const info = parseImage(bytes, type);
            return info?.width && info.height ? { data: { bytes, ...info } } : null;
          } catch {
            if (extra.wikimedia && timeout.aborted && ++directTimeouts >= 2) directUntil = now() + 30 * 60000;
            return null;
          } finally {
            if (extra.wikimedia && !timeout.aborted && !budget.aborted) directTimeouts = 0;
            if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
          }
        });
        slot.tail = operation.catch(() => {});
        const outcome = await operation;
        if (!outcome?.redirect) return outcome?.data ?? null;
        // Only Wikimedia's known thumbnail migration may change a request target.
        if (!extra.wikimedia || origin !== "https://upload.wikimedia.org" || hop > 0) return null;
        const redirect = sources.httpsUrl(outcome.redirect);
        if (!redirect || redirect.hostname !== "thumb.wikimedia.org" || !redirectBody.test(redirect.pathname) || redirect.search) return null;
        target = redirect;
      }
      return null;
    }
    return { json: url => request(url, "json"), image: (url, extra) => request(url, "image", extra) };
  }

  /** 维基共享资源的图片：先直连，不通再走中继 */
  const wikimedia = (requests) => async (url) => {
    const timeoutMs = 5000;
    return await requests.image(url, { wikimedia: true, timeoutMs }) || await requests.image(sources.relayImage(url, relaySetting()), { relay: true, timeoutMs });
  };

  // D464：人物肖像按已定位的全谱节点取图（D424）；其余对象交给 find（百科 / 专业图源 / Agent），不经知识全谱
  async function resolve(input) {
    if (!enabled() || running.size >= 6) return NONE;
    const normalized = normalizeInput(input);
    if (!normalized) return NONE;
    const portrait = normalized.kind === "person";
    const controller = new AbortController();
    const budget = AbortSignal.any([controller.signal, AbortSignal.timeout(portrait ? 12000 : 50000)]);
    const epoch = generation;
    running.add(controller);
    try {
      const node = portrait ? await atlasResolve(normalized, { signal: budget }) : null;
      if (portrait && (!node || node.unique === false || !/^Q[1-9]\d*$/.test(node.qid || ""))) return NONE;
      if (budget.aborted || !enabled()) return NONE;
      const key = portrait ? `v1|person|${norm(normalized.subject)}|${node.qid}|${normalized.view || ""}|${normalized.lang}`
        : `v3|${normalized.kind}|${norm(normalized.subject)}|${norm(normalized.alias || "")}|${norm(normalized.about || "")}`;
      const entry = loadIndex().get(key);
      if (entry && now() - entry.at < (entry.file ? 30 : 1) * DAY) {
        if (!entry.file && entry.webAccess === webAccess()) return NONE;
        if (IMAGE_FILE.test(entry.file || "") && fs.existsSync(path.join(root, entry.file))) { entry.used = now(); return result(entry); }
      }
      if (input.cacheOnly) return NONE;
      if (inflight.has(key)) return await inflight.get(key);
      const work = (async () => {
        const requests = requestApi(budget);
        const found = portrait ? await sources.findCommons(node, normalized, requests, relaySetting())
          : await find(normalized, { signal: budget, parseImage, wikimedia: wikimedia(requests) });
        if (budget.aborted || epoch !== generation || !enabled()) return NONE;
        return save(key, found);
      })();
      inflight.set(key, work);
      try { return await work; } finally { inflight.delete(key); }
    } catch { return NONE; }
    finally { running.delete(controller); controller.abort(); }
  }

  function toAsset(input, createAsset) {
    if (!input || typeof input.ownerKey !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(input.ownerKey)) return { error: "Invalid image asset owner" };
    const image = readCachedImage(userData, input.src);
    if (!image) return { error: "Image is missing or invalid" };
    try {
      const asset = createAsset(input.ownerKey, "genui-image", image.ext, image.bytes);
      return { assetPath: asset.assetPath, width: image.width, height: image.height };
    } catch (error) { return { error: error.message }; }
  }

  function dataUrl(src) {
    const image = readCachedImage(userData, src, 1100000);
    return image ? `data:${image.mime};base64,${image.bytes.toString("base64")}` : null;
  }

  function clearCache() {
    generation++;
    for (const controller of running) controller.abort();
    let freed = 0;
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isFile() || (!IMAGE_FILE.test(entry.name) && entry.name !== "index.json")) continue;
        fs.rmSync(path.join(root, entry.name));
        if (IMAGE_FILE.test(entry.name)) freed++;
      }
    } catch { /* Cache absent or temporarily locked */ }
    loadIndex().clear();
    return { freed };
  }

  return { resolve, toAsset, dataUrl, clearCache, maintainCache };
}

module.exports = { createGenuiImage, normalizeInput, readCachedImage, parseImage };
