"use strict";
// v49.285 / D458：导入时的媒体入库（唯一实现）。
// 正文里的每一处图片 / 音频 / 视频——内嵌 data:、本机相对或绝对路径、网址——都解析成本地文件，
// 正文只留 `![说明](img-0.png | aud-0.mp3 | vid-0.mp4)`；取不到时留下说明文字（网址留成可点开的链接），并计入 missing。
// 类型一律按文件头识别，不信扩展名与 Content-Type。
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { fileURLToPath } = require("url");

/** 渲染层（HTML 导入）与本模块约定的占位地址：`https://media.invalid/<序号>` → sources[序号]（按优先级排好的候选地址） */
const TOKEN_PREFIX = "https://media.invalid/";
const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_REMOTE_AUDIO_BYTES = 200 * 1024 * 1024;
/** 同时处理的媒体数：上千张图也不会耗尽文件句柄 */
const CONCURRENCY = 8;
/** 同一主机连续失败这么多次后不再尝试：离线或死链时不拖住导入 */
const HOST_FAIL_LIMIT = 3;
/** 不超过这个边长的是统计像素点；更大的都保留——行内公式、生僻字图往往只有十几像素 */
const PIXEL_PX = 2;
/** 网址没取到时，不超过这个边长的内嵌图只是懒加载占位，不能冒充原图 */
const PLACEHOLDER_PX = 48;
/** 整份文件的下载总时限：到时未下载的保留原链接 */
const REMOTE_TOTAL_MS = 10 * 60 * 1000;
const MEDIA_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|tiff?|heic|mp3|m4a|aac|wav|ogg|oga|opus|flac|mp4|m4v|mov|webm|ogv)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|m4a|aac|wav|ogg|oga|opus|flac)(?:[?#].*)?$/i;
const ATTACHMENT_DIRS = ["", "attachments", "assets", "images", "img", "media", "resources", "附件", "图片"];

// ---------- 类型识别 ----------

/** 文件头 → { kind, ext }；浏览器不能显示 / 播放的格式（TIFF、HEIC、EMF 等）返回 null。 */
function sniffMedia(head, hintExt = "") {
  const b = head;
  const at = (s, i) => b.length >= i + s.length && b.toString("latin1", i, i + s.length) === s;
  if (at("\x89PNG\r\n\x1a\n", 0)) return { kind: "image", ext: "png" };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", ext: "jpg" };
  if (at("GIF8", 0)) return { kind: "image", ext: "gif" };
  if (at("RIFF", 0) && at("WEBP", 8)) return { kind: "image", ext: "webp" };
  if (at("RIFF", 0) && at("WAVE", 8)) return { kind: "audio", ext: "wav" };
  if (at("BM", 0) && b.length >= 26 && b.readUInt32LE(6) === 0) return { kind: "image", ext: "bmp" };
  if (at("OggS", 0)) return { kind: "audio", ext: "ogg" };
  if (at("fLaC", 0)) return { kind: "audio", ext: "flac" };
  if (at("ID3", 0)) return { kind: "audio", ext: "mp3" };
  if (at("ftyp", 4)) {
    const brand = b.toString("latin1", 8, 12);
    if (/^avi[fs]$/.test(brand)) return { kind: "image", ext: "avif" };
    if (/^(?:hei|hev|mif1|msf1)/.test(brand)) return null;
    return /^M4[AB]/.test(brand) || /^(?:m4a|aac)$/i.test(hintExt) ? { kind: "audio", ext: "m4a" } : { kind: "video", ext: "mp4" };
  }
  if (b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3) return { kind: "video", ext: "webm" };
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return { kind: "audio", ext: "aac" };
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return { kind: "audio", ext: "mp3" };
  const text = b.toString("utf8", 0, Math.min(b.length, 4096)).replace(/^\uFEFF/, "").trimStart();
  if (/^(?:<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(text) && /<svg[\s>]/i.test(text)) return { kind: "image", ext: "svg" };
  return null;
}

/** 位图边长（只认常见格式；认不出返回 null，按正常图片处理）。 */
function imageSize(b, ext) {
  try {
    if (ext === "png") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (ext === "gif") return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (ext === "bmp") return { w: Math.abs(b.readInt32LE(18)), h: Math.abs(b.readInt32LE(22)) };
    if (ext === "webp") {
      const type = b.toString("latin1", 12, 16);
      if (type === "VP8X") return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
      if (type === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      const bits = b.readUInt32LE(21);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (ext === "jpg") {
      for (let i = 2; i + 9 < b.length; ) {
        if (b[i] !== 0xff) return null;
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch { /* 头部不完整 */ }
  return null;
}

/** 没有任何图形的 SVG 是懒加载占位 */
const SVG_SHAPE_RE = /<(?:path|rect|circle|ellipse|line|poly(?:gon|line)|text|image|use|foreignObject)\b/i;

// ---------- 正文扫描 ----------

const CODE = "(?<code>(?<!\\\\)(?<tick>`+)[^`](?:(?!\\n[ \\t]*\\n)[\\s\\S])*?\\k<tick>(?!`))";
const WIKI = "!\\[\\[(?<wiki>[^\\]|\\n]{1,500})(?:\\|(?<wikiAlt>[^\\]\\n]{0,500}))?\\]\\]";
const LABEL = "(?:\\\\.|[^\\]\\\\]){0,2000}?";
const DEST = "(?:<(?<{a}>[^>\\n]{1,4000})>|(?<{b}>(?:[^\\s()\\\\]|\\\\.|\\([^\\s()]{0,500}\\)){1,4000}|[^\\s()\"](?:[^()\\n\"]{0,998}?[^\\s()\"])?))";
const TITLE = "(?:\\s{1,20}(?:\"[^\"\\n]{0,1000}\"|'[^'\\n]{0,1000}'))?";
const dest = (a, b) => DEST.replace("{a}", a).replace("{b}", b);
const REF_RE = new RegExp(
  [
    CODE,
    WIKI,
    `!\\[(?<alt>${LABEL})\\]\\(\\s{0,20}${dest("srcA", "srcB")}${TITLE}\\s{0,20}\\)`,
    `!\\[(?<refAlt>${LABEL})\\]\\[(?<refId>[^\\]\\n]{0,200})\\]`,
    `(?<![!\\\\])\\[(?<linkText>[^\\[\\]\\n]{0,500})\\]\\(\\s{0,20}${dest("hrefA", "hrefB")}${TITLE}\\s{0,20}\\)`,
    "<(?<tag>audio|video)\\b(?<tagAttrs>[^>]{0,4000})>(?<tagBody>[\\s\\S]{0,4000}?)</\\k<tag>\\s*>",
    "<img\\b(?<imgAttrs>[^>]{0,4000})>"
  ].join("|"),
  "gi"
);

function attrOf(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(String(attrs || ""));
  return m ? (m[1] ?? m[2] ?? m[3] ?? "").replace(/&amp;/g, "&") : "";
}

/** 正则命中 → { alt, src, wiki, link }；不是媒体引用返回 null。 */
function refOf(g, defs) {
  if (g.code !== undefined) return null;
  if (g.wiki !== undefined) return { alt: /^\d+(?:x\d+)?$/.test(g.wikiAlt || "") ? "" : g.wikiAlt || "", src: g.wiki.split("#")[0].trim(), wiki: true };
  if (g.srcA !== undefined || g.srcB !== undefined) return { alt: g.alt || "", src: (g.srcA ?? g.srcB).trim() };
  if (g.refId !== undefined) {
    const src = defs.get((g.refId || g.refAlt).trim().toLowerCase());
    return src ? { alt: g.refAlt, src } : null;
  }
  if (g.hrefA !== undefined || g.hrefB !== undefined) {
    const src = (g.hrefA ?? g.hrefB).trim();
    return AUDIO_EXT_RE.test(src) ? { alt: g.linkText || "", src, link: true } : null;
  }
  const attrs = g.tagAttrs ?? g.imgAttrs;
  const src = attrOf(attrs, "src") || attrOf(/<source\b([^>]*)>/i.exec(g.tagBody || "")?.[1], "src");
  return src ? { alt: attrOf(attrs, "alt") || attrOf(attrs, "title"), src } : null;
}

/** 按代码围栏切段：围栏内原样保留。 */
function splitFences(text) {
  const parts = [];
  let buf = [];
  let fence = null;
  const flush = (code) => {
    if (buf.length) parts.push({ code, text: buf.join("\n") });
    buf = [];
  };
  for (const line of text.split("\n")) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!fence && m) {
      flush(false);
      fence = m[1];
      buf.push(line);
    } else {
      buf.push(line);
      if (fence && m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim()) {
        flush(true);
        fence = null;
      }
    }
  }
  flush(Boolean(fence));
  return parts;
}

// ---------- 取文件 ----------

const isUnc = (p) => /^[\\/]{2}/.test(p);

/** 本机候选路径。网络共享路径一律不碰（会向对方主机发起登录），除非文档本身就在同一共享里。 */
function localPaths(src, baseDir, wiki) {
  const out = [];
  const add = (p) => {
    const abs = path.resolve(p);
    if (isUnc(abs) && !(isUnc(baseDir) && path.parse(abs).root === path.parse(baseDir).root)) return;
    if (!out.includes(abs)) out.push(abs);
  };
  if (/^file:/i.test(src)) {
    try { add(fileURLToPath(src)); } catch { /* 非法或带主机名 */ }
    return out;
  }
  if (/^[a-z][a-z0-9+.-]+:/i.test(src) || isUnc(src) || !baseDir) return out;
  const variants = new Set([src, src.replace(/[?#].*$/, "")]);
  for (const v of [...variants]) {
    try { variants.add(decodeURIComponent(v)); } catch { /* 含裸 % */ }
  }
  for (const v of variants) if (v && !v.includes("\0")) add(path.resolve(baseDir, v));
  if (wiki) {
    // Obsidian 的 ![[图]] 只写文件名，图片可能在库里的附件目录
    let dir = baseDir;
    for (let up = 0; up < 4; up++) {
      for (const sub of ATTACHMENT_DIRS) add(path.join(dir, sub, src));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return out;
}

async function readHead(file) {
  const st = await fs.promises.stat(file);
  if (!st.isFile() || !st.size) return null;
  const handle = await fs.promises.open(file, "r");
  try {
    const buf = Buffer.alloc(Math.min(st.size, 256 * 1024));
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function decodeDataUri(src) {
  const comma = src.indexOf(",");
  if (comma < 0) return null;
  const body = src.slice(comma + 1);
  try {
    return /;base64/i.test(src.slice(0, comma)) ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body), "utf8");
  } catch {
    return Buffer.from(body, "utf8");
  }
}

function remoteUrl(src, pageUrl) {
  try {
    const u = new URL(src, pageUrl || undefined);
    if (u.protocol === "http:") u.protocol = "https:";
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

const extOf = (src) => path.extname(String(src).replace(/[?#].*$/, "")).slice(1);
const plainAlt = (alt) => String(alt || "").replace(/\s+/g, " ").trim();

/**
 * @param markdown 正文
 * @param sources  占位地址的候选表（HTML 导入）；data: 图也会就地登记进来
 * @param baseDir  原文件所在目录（解析相对路径）
 * @param pageUrl  网页原地址（解析本机没有的相对路径）
 * @param stage    (src, name) => { file, name, hash }：本机文件流式暂存
 * @param download (url, maxBytes) => Buffer：联网取图；为空＝不联网
 * @returns { markdown, media: [{ filename, kind, hash, bytes | file, staged }], missing }
 */
async function localizeMedia({ markdown, sources = [], baseDir = "", pageUrl = "", stage, download = null }) {
  const table = sources.map((list) => (Array.isArray(list) ? list.map(String) : []));
  // base64 数据可达数十 MB，先换成短占位再做正则
  const inline = new Map();
  const src = String(markdown || "").replace(/data:(?:image|audio|video)\/[\w.+-]+(?:;[\w=.-]+)*;base64,[A-Za-z0-9+/=]+/gi, (m) => {
    const token = TOKEN_PREFIX + (table.push([m]) - 1);
    inline.set(token, m);
    return token;
  });
  const parts = splitFences(src);
  const defs = new Map();
  for (const p of parts) {
    if (p.code) continue;
    for (const m of p.text.matchAll(/^ {0,3}\[([^\]\n]{1,200})\]:\s*(?:<([^>\n]+)>|(\S+))/gm)) defs.set(m[1].trim().toLowerCase(), m[2] ?? m[3]);
  }

  const media = [];
  const byHash = new Map();
  const counters = { image: 0, audio: 0, video: 0 };
  const PREFIX = { image: "img", audio: "aud", video: "vid" };
  const accept = (type, hash, payload) => {
    const hit = byHash.get(hash);
    if (hit) return { hit, fresh: false };
    const item = { filename: `${PREFIX[type.kind]}-${counters[type.kind]++}.${type.ext}`, kind: type.kind, hash, ...payload };
    byHash.set(hash, item);
    media.push(item);
    return { hit: item, fresh: true };
  };
  const tooSmall = (buf, type, limit) => {
    const size = type.kind === "image" ? imageSize(buf, type.ext) : null;
    return Boolean(size && size.w <= limit && size.h <= limit);
  };
  const acceptBytes = (buf, limit, hint) => {
    const type = buf && buf.length ? sniffMedia(buf, hint) : null;
    if (!type) return null;
    if (tooSmall(buf, type, limit) || (type.ext === "svg" && !SVG_SHAPE_RE.test(buf.toString("utf8")))) return { skip: true };
    return accept(type, crypto.createHash("sha256").update(buf).digest("hex"), { bytes: buf }).hit;
  };

  const hostFails = new Map();
  const deadline = Date.now() + REMOTE_TOTAL_MS;
  const fetchRemote = async (url) => {
    const host = new URL(url).host;
    if ((hostFails.get(host) || 0) >= HOST_FAIL_LIMIT || Date.now() > deadline) return null;
    try {
      const buf = await download(url, AUDIO_EXT_RE.test(url) ? MAX_REMOTE_AUDIO_BYTES : MAX_REMOTE_IMAGE_BYTES);
      hostFails.set(host, 0);
      return buf;
    } catch (e) {
      // 站点有回应（404、文件过大）不代表连不上，不影响同站其余图片
      hostFails.set(host, e && e.responded ? 0 : (hostFails.get(host) || 0) + 1);
      return null;
    }
  };

  /** 依次尝试候选地址；返回媒体项 / { skip }（图标、像素点）/ { link }（没取到的网址）/ null */
  const resolve = async (candidates, wiki) => {
    // 还有别的候选时，图标大小的图多半是懒加载占位：先记下，别的都试过再说
    const minSide = candidates.length > 1 ? PLACEHOLDER_PX : PIXEL_PX;
    let skipped = false;
    let link = null;
    let small = null;
    let lost = false; // 有候选没取到：剩下的小图只是占位，不能当成原图，也不能不计数
    const local = new Set();
    const takeBytes = (buf, hint) => {
      const r = acceptBytes(buf, minSide, hint);
      if (!r || !r.skip) return r;
      skipped = true;
      small ||= () => acceptBytes(buf, PIXEL_PX, hint);
      return r;
    };
    const takeFile = async (file, type) => {
      let staged;
      try {
        staged = await stage(file, `media.${type.ext}`);
      } catch (e) {
        if (/^(?:EBUSY|EACCES|EPERM|ENOENT)$/.test(e && e.code)) return null; // 单个文件被占用或无权读取：按没取到处理
        throw e;
      }
      const r = accept(type, staged.hash, { file: staged.file, staged });
      if (!r.fresh) duplicates.push(staged);
      return r.hit;
    };
    const isData = (c) => /^data:/i.test(c);
    const isWeb = (c) => /^(?:https?:)?\/\//i.test(c);
    // 先找本机副本（浏览器「另存为」的图就在旁边），都没有再按顺序看内嵌数据与网址
    for (const c of candidates) {
      if (isData(c) || isWeb(c)) continue;
      for (const file of localPaths(c, baseDir, wiki)) {
        let head = null;
        try { head = await readHead(file); } catch { continue; }
        const type = head && sniffMedia(head, extOf(file));
        if (!type) continue;
        if (tooSmall(head, type, minSide)) {
          skipped = true;
          local.add(c);
          if (!tooSmall(head, type, PIXEL_PX)) small ||= () => takeFile(file, type);
          break;
        }
        const hit = await takeFile(file, type);
        if (hit) return hit;
      }
    }
    for (const c of candidates) {
      if (isData(c)) {
        const r = takeBytes(decodeDataUri(c), "");
        if (r && !r.skip) return r;
        continue;
      }
      if (local.has(c)) continue;
      const url = isWeb(c) || pageUrl ? remoteUrl(c.startsWith("//") ? `https:${c}` : c, pageUrl) : null;
      if (!url) {
        lost = true;
        continue;
      }
      const r = download ? takeBytes(await fetchRemote(url), extOf(url)) : null;
      if (r && !r.skip) return r;
      if (!r) link = link || url;
    }
    if (link) return { link };
    if (lost) return null;
    const r = small && (await small());
    if (r && !r.skip) return r;
    return skipped ? { skip: true } : null;
  };

  const duplicates = [];
  const jobs = new Map();
  const refs = [];
  parts.forEach((p, i) => {
    if (p.code) return;
    for (const m of p.text.matchAll(REF_RE)) {
      const ref = refOf(m.groups, defs);
      if (!ref) continue;
      const n = ref.src.startsWith(TOKEN_PREFIX) ? Number(ref.src.slice(TOKEN_PREFIX.length)) : NaN;
      const candidates = Number.isInteger(n) && table[n] ? table[n] : [ref.src];
      // 已是本应用的资产地址：不动
      if (candidates.every((c) => /^(?:bookasset|nuitts|nuiimg|nuidict|nuispeak):/i.test(c))) continue;
      refs.push({ part: i, start: m.index, end: m.index + m[0].length, raw: m[0], ref, key: candidates.join("\n") + (ref.wiki ? "\nwiki" : ""), candidates });
    }
  });
  const queue = [];
  for (const r of refs) {
    if (jobs.has(r.key)) continue;
    jobs.set(r.key, null);
    queue.push(r);
  }
  const worker = async () => {
    for (let r = queue.shift(); r; r = queue.shift()) jobs.set(r.key, await resolve(r.candidates, r.ref.wiki));
  };
  const failed = (await Promise.allSettled(Array.from({ length: CONCURRENCY }, worker))).find((r) => r.status === "rejected");
  if (failed) {
    failed.reason.staged = [...media.map((m) => m.staged).filter(Boolean), ...duplicates];
    throw failed.reason;
  }

  const missing = new Set();
  const edits = parts.map(() => []);
  for (const r of refs) {
    const got = jobs.get(r.key);
    const alt = plainAlt(r.ref.alt);
    let text;
    if (got && got.filename) text = `![${alt || (got.kind === "image" ? "" : plainAlt(decodeName(r.candidates[0])))}](${got.filename})`;
    else if (got && got.skip) text = alt;
    else if (r.ref.link) text = r.raw; // 普通链接取不到音频：保持原链接
    else if (r.ref.wiki && !MEDIA_EXT_RE.test(r.ref.src)) text = alt || r.ref.src; // ![[另一篇笔记]] 不是媒体
    else {
      missing.add(r.key);
      const inLink = parts[r.part].text[r.start - 1] === "[";
      text = got && got.link && !inLink ? `[${alt || plainAlt(decodeName(got.link)) || got.link}](<${got.link}>)` : alt || plainAlt(decodeName(r.candidates[0]));
    }
    edits[r.part].push({ start: r.start, end: r.end, text });
  }
  let out = parts
    .map((p, i) => {
      let s = "";
      let pos = 0;
      for (const e of edits[i]) {
        s += p.text.slice(pos, e.start) + e.text;
        pos = e.end;
      }
      return s + p.text.slice(pos);
    })
    .join("\n");
  // 代码示例、链接等处没被当作媒体的占位：还原原文
  if (table.length) out = out.replace(/https:\/\/media\.invalid\/(\d+)/g, (t, n) => inline.get(t) ?? table[n]?.[0] ?? t);
  return { markdown: out, media, missing: missing.size, duplicates };
}

function decodeName(src) {
  if (/^data:/i.test(src)) return "";
  const base = String(src).replace(/[?#].*$/, "").split(/[\\/]/).pop() || "";
  try { return decodeURIComponent(base).replace(/[[\]]/g, ""); } catch { return base.replace(/[[\]]/g, ""); }
}

module.exports = { TOKEN_PREFIX, sniffMedia, imageSize, localizeMedia };
