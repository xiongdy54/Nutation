#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateRawSync } from "node:zlib";

const require = createRequire(import.meta.url);
const semver = require("semver");
const {
  CNB_MIN_VERSION,
  MAX_MANIFEST_BYTES,
  MAX_REDIRECTS,
  PROBE_BYTES,
  RELEASE_ROOTS,
  SOURCE_KEYS,
  assetUrl,
  targetFileName
} = require("../electron/update/config.js");
const { parseManifest, samePolicy } = require("../electron/update/manifest.js");

const MANIFESTS = [
  {
    name: "latest.yml",
    targets: [
      { platform: "win32", arch: "x64" },
      { platform: "win32", arch: "arm64" }
    ]
  },
  { name: "latest-linux.yml", targets: [{ platform: "linux", arch: "x64" }] },
  { name: "latest-linux-arm64.yml", targets: [{ platform: "linux", arch: "arm64" }] },
  {
    name: "latest-mac.yml",
    targets: [
      { platform: "darwin", arch: "x64" },
      { platform: "darwin", arch: "arm64" }
    ]
  }
];

const TARGETS = [
  { platform: "win32", arch: "x64", manifest: "latest.yml", blockmap: "external" },
  { platform: "win32", arch: "arm64", manifest: "latest.yml", blockmap: "external" },
  { platform: "linux", arch: "x64", manifest: "latest-linux.yml", blockmap: "embedded" },
  { platform: "linux", arch: "arm64", manifest: "latest-linux-arm64.yml", blockmap: "embedded" },
  { platform: "darwin", arch: "x64", manifest: "latest-mac.yml", blockmap: "external" },
  { platform: "darwin", arch: "arm64", manifest: "latest-mac.yml", blockmap: "external" }
];

const MAX_BLOCKMAP_BYTES = 16 * 1024 * 1024;
const MAX_BLOCKMAP_EXPANDED_BYTES = 64 * 1024 * 1024;
const SHORT_TIMEOUT_MS = 30_000;
const FULL_TIMEOUT_MS = 30 * 60_000;
const FULL_ATTEMPTS = 3;
const STABLE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function targetKey(target) {
  return `${target.platform}:${target.arch}`;
}

function usage() {
  return [
    "用法：node scripts/verify-update-release.mjs vX.Y.Z [--full]",
    "默认核对固定 tag 的四清单、六目标 206 Range、首段一致性与 blockmap。",
    "--full 额外从两站流式下载六个完整安装包并重算 SHA-512。"
  ].join("\n");
}

function parseArgs(argv) {
  let tag = null;
  let full = false;
  for (const arg of argv) {
    if (arg === "--full") {
      full = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") return { help: true, full: false, tag: null };
    if (arg.startsWith("-")) throw new Error(`未知参数：${arg}\n${usage()}`);
    if (tag) throw new Error(`只能指定一个 tag\n${usage()}`);
    tag = arg;
  }
  if (!tag || !STABLE_TAG.test(tag)) throw new Error(`需要稳定版 tag，例如 v0.0.17\n${usage()}`);
  return { help: false, full, tag };
}

function errorCode(error) {
  return String(
    (error && error.cause && error.cause.code) ||
      (error && error.code) ||
      (error && error.name) ||
      "network-error"
  );
}

function assertAllowedUrl(raw, context) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${context.source} ${context.fileName}: 非法跳转地址`);
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    throw new Error(`${context.source} ${context.fileName}: 跳转地址不符合 HTTPS 约束`);
  }

  const source = RELEASE_ROOTS[context.source];
  const host = parsed.hostname.toLowerCase();
  if (host === source.host) {
    const expectedPath = `${source.path}download/v${context.version}/${context.fileName}`;
    if (parsed.pathname !== expectedPath || parsed.search) {
      throw new Error(`${context.source} ${context.fileName}: 根域路径越界`);
    }
    return;
  }
  if (source.cdn.includes(host) && parsed.pathname && parsed.pathname !== "/") return;
  throw new Error(`${context.source} ${context.fileName}: 最终域名不在来源白名单`);
}

async function openFromSource({ source, version, fileName, headers, timeoutMs }) {
  const context = { source, version, fileName };
  let current = new URL(assetUrl(source, version, fileName));

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    assertAllowedUrl(current.href, context);
    let response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        cache: "no-store",
        headers: {
          "accept-encoding": "identity",
          "user-agent": "Nutation-release-verifier",
          ...(headers || {})
        },
        signal: AbortSignal.timeout(timeoutMs || SHORT_TIMEOUT_MS)
      });
    } catch (error) {
      throw new Error(`${source} ${fileName}: 请求失败（${errorCode(error)}）`);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (response.body) await response.body.cancel().catch(() => {});
      if (!location || redirects === MAX_REDIRECTS) {
        throw new Error(`${source} ${fileName}: 跳转缺失或超过 ${MAX_REDIRECTS} 次`);
      }
      current = new URL(location, current);
      continue;
    }
    return response;
  }
  throw new Error(`${source} ${fileName}: 跳转超过 ${MAX_REDIRECTS} 次`);
}

async function readLimited(response, limit, label) {
  if (!response.body) return Buffer.alloc(0);
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    await response.body.cancel().catch(() => {});
    throw new Error(`${label}: 响应超过 ${limit} 字节`);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > limit) {
        await reader.cancel();
        throw new Error(`${label}: 响应超过 ${limit} 字节`);
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function requireStatus(response, expected, label) {
  if (response.status !== expected) {
    if (response.body) response.body.cancel().catch(() => {});
    throw new Error(`${label}: HTTP ${response.status}，期望 ${expected}`);
  }
}

function requireIdentityEncoding(response, label) {
  const encoding = String(response.headers.get("content-encoding") || "identity").trim().toLowerCase();
  if (encoding !== "identity") {
    if (response.body) response.body.cancel().catch(() => {});
    throw new Error(`${label}: 返回了压缩传输编码 ${encoding}`);
  }
}

function assertContentRange(response, start, end, total, label) {
  const value = response.headers.get("content-range") || "";
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(value);
  if (
    !match ||
    Number(match[1]) !== start ||
    Number(match[2]) !== end ||
    Number(match[3]) !== total
  ) {
    if (response.body) response.body.cancel().catch(() => {});
    throw new Error(`${label}: Content-Range 不匹配`);
  }
}

async function fetchManifest({ source, version, manifest }) {
  const label = `${source} ${manifest.name}`;
  const response = await openFromSource({
    source,
    version,
    fileName: manifest.name,
    timeoutMs: SHORT_TIMEOUT_MS
  });
  requireStatus(response, 200, label);
  const bytes = await readLimited(response, MAX_MANIFEST_BYTES, label);
  const parsed = {};
  for (const target of manifest.targets) {
    try {
      parsed[targetKey(target)] = parseManifest(bytes, { source, ...target });
    } catch (error) {
      throw new Error(`${label} ${targetKey(target)}: ${error.code || error.message}`);
    }
    if (parsed[targetKey(target)].info.version !== version) {
      throw new Error(`${label}: 清单版本不是 ${version}`);
    }
  }
  return { bytes, parsed };
}

async function fetchRange({ source, version, fileName, start, end, total, label }) {
  const response = await openFromSource({
    source,
    version,
    fileName,
    headers: { range: `bytes=${start}-${end}` },
    timeoutMs: SHORT_TIMEOUT_MS
  });
  requireStatus(response, 206, label);
  requireIdentityEncoding(response, label);
  assertContentRange(response, start, end, total, label);
  const expectedLength = end - start + 1;
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) !== expectedLength) {
    if (response.body) await response.body.cancel().catch(() => {});
    throw new Error(`${label}: Content-Length 与 Range 不匹配`);
  }
  return readLimited(response, expectedLength, label);
}

async function fetchExternalBlockmap({ source, version, fileName }) {
  const label = `${source} ${fileName}.blockmap`;
  const response = await openFromSource({
    source,
    version,
    fileName: `${fileName}.blockmap`,
    timeoutMs: SHORT_TIMEOUT_MS
  });
  requireStatus(response, 200, label);
  requireIdentityEncoding(response, label);
  return readLimited(response, MAX_BLOCKMAP_BYTES, label);
}

function validateBlockmap(buffer, label, compression) {
  if (!buffer.length) throw new Error(`${label}: blockmap 为空`);
  let expanded;
  try {
    expanded =
      compression === "deflate"
        ? inflateRawSync(buffer, { maxOutputLength: MAX_BLOCKMAP_EXPANDED_BYTES })
        : gunzipSync(buffer, { maxOutputLength: MAX_BLOCKMAP_EXPANDED_BYTES });
  } catch {
    throw new Error(`${label}: blockmap 无法解压`);
  }
  let parsed;
  try {
    parsed = JSON.parse(expanded.toString("utf8"));
  } catch {
    throw new Error(`${label}: blockmap 不是有效 JSON`);
  }
  if (!parsed || String(parsed.version) !== "2" || !Array.isArray(parsed.files) || !parsed.files.length) {
    throw new Error(`${label}: blockmap 结构无效`);
  }
  for (const entry of parsed.files) {
    if (
      !entry ||
      typeof entry.name !== "string" ||
      !entry.name ||
      !Number.isSafeInteger(entry.offset) ||
      entry.offset < 0 ||
      !Array.isArray(entry.checksums) ||
      !Array.isArray(entry.sizes) ||
      !entry.checksums.length ||
      entry.checksums.length !== entry.sizes.length ||
      entry.checksums.some((checksum) => typeof checksum !== "string" || !checksum) ||
      entry.sizes.some((size) => !Number.isSafeInteger(size) || size <= 0)
    ) {
      throw new Error(`${label}: blockmap 文件条目无效`);
    }
  }
  return parsed.files.length;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

async function hashFullAssetOnce({ source, version, fileName, target }) {
  const label = `${source} ${fileName}`;
  const response = await openFromSource({
    source,
    version,
    fileName,
    timeoutMs: FULL_TIMEOUT_MS
  });
  requireStatus(response, 200, label);
  requireIdentityEncoding(response, label);
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) !== target.size) {
    if (response.body) await response.body.cancel().catch(() => {});
    throw new Error(`${label}: Content-Length 与清单 size 不一致`);
  }
  if (!response.body) throw new Error(`${label}: 响应没有正文`);

  const reader = response.body.getReader();
  const hash = crypto.createHash("sha512");
  let total = 0;
  try {
    while (true) {
      let result;
      try {
        result = await reader.read();
      } catch (error) {
        throw new Error(`${label}: 下载中断（${errorCode(error)}）`);
      }
      const { done, value } = result;
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > target.size) {
        await reader.cancel();
        throw new Error(`${label}: 正文超过清单 size`);
      }
      hash.update(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  if (total !== target.size) throw new Error(`${label}: 正文长度与清单 size 不一致`);
  const digest = hash.digest("base64");
  if (digest !== target.sha512) throw new Error(`${label}: 全包 SHA-512 与清单不一致`);
  return digest;
}

async function hashFullAsset(options) {
  let lastError;
  for (let attempt = 1; attempt <= FULL_ATTEMPTS; attempt++) {
    try {
      return await hashFullAssetOnce(options);
    } catch (error) {
      lastError = error;
      if (attempt < FULL_ATTEMPTS) {
        console.log(
          `[RETRY] target ${options.key} source=${options.source} next-attempt=${attempt + 1}`
        );
      }
    }
  }
  throw lastError;
}

async function verifyManifests(version) {
  const results = new Map();
  for (const manifest of MANIFESTS) {
    const sites = {};
    for (const source of SOURCE_KEYS) {
      sites[source] = await fetchManifest({ source, version, manifest });
    }
    if (!sites.github.bytes.equals(sites.cnb.bytes)) {
      throw new Error(`${manifest.name}: GitHub 与 CNB 清单字节不一致`);
    }
    results.set(manifest.name, sites);
    console.log(
      `[PASS] manifest ${manifest.name} sources=github,cnb bytes=${sites.github.bytes.length} sha256=${sha256(sites.github.bytes).slice(0, 12)}`
    );
  }
  return results;
}

async function verifyTargets(version, manifests, full) {
  let fullHashes = 0;
  for (const target of TARGETS) {
    const key = targetKey(target);
    const github = manifests.get(target.manifest).github.parsed[key];
    const cnb = manifests.get(target.manifest).cnb.parsed[key];
    if (!samePolicy(github, cnb)) {
      throw new Error(`${key}: 两站解析后的版本、大小、哈希或安装策略冲突`);
    }
    const expectedName = targetFileName(version, target);
    const file = github.info.files[0];
    if (file.url !== expectedName) throw new Error(`${key}: 清单目标文件名错误`);

    const probes = {};
    for (const source of SOURCE_KEYS) {
      probes[source] = await fetchRange({
        source,
        version,
        fileName: file.url,
        start: 0,
        end: PROBE_BYTES - 1,
        total: file.size,
        label: `${source} ${file.url} 首段`
      });
    }
    if (!probes.github.equals(probes.cnb)) {
      throw new Error(`${key}: 两站首段 ${PROBE_BYTES} 字节不一致`);
    }

    let blockmapBytes;
    if (target.blockmap === "embedded") {
      if (!Number.isSafeInteger(file.blockMapSize) || file.blockMapSize <= 0 || file.blockMapSize >= file.size) {
        throw new Error(`${key}: AppImage 清单缺少有效 blockMapSize`);
      }
      const start = file.size - file.blockMapSize - 4;
      const maps = {};
      for (const source of SOURCE_KEYS) {
        maps[source] = await fetchRange({
          source,
          version,
          fileName: file.url,
          start,
          end: file.size - 1,
          total: file.size,
          label: `${source} ${file.url} 内嵌 blockmap`
        });
        if (maps[source].length !== file.blockMapSize + 4) {
          throw new Error(`${key}: 内嵌 blockmap 长度不符`);
        }
        if (maps[source].readUInt32BE(file.blockMapSize) !== file.blockMapSize) {
          throw new Error(`${key}: 内嵌 blockmap 尾部长度头不符`);
        }
        validateBlockmap(
          maps[source].subarray(0, file.blockMapSize),
          `${source} ${file.url} 内嵌 blockmap`,
          "deflate"
        );
      }
      if (!maps.github.equals(maps.cnb)) {
        throw new Error(`${key}: 两站内嵌 blockmap 字节不一致`);
      }
      blockmapBytes = file.blockMapSize;
    } else {
      if (file.blockMapSize !== undefined) {
        throw new Error(`${key}: 外部 blockmap 平台不应声明 blockMapSize`);
      }
      const maps = {};
      for (const source of SOURCE_KEYS) {
        maps[source] = await fetchExternalBlockmap({ source, version, fileName: file.url });
        validateBlockmap(maps[source], `${source} ${file.url}.blockmap`, "gzip");
      }
      if (!maps.github.equals(maps.cnb)) {
        throw new Error(`${key}: 两站外部 blockmap 字节不一致`);
      }
      blockmapBytes = maps.github.length;
    }

    console.log(
      `[PASS] target ${key} size=${file.size} range=${PROBE_BYTES} blockmap=${target.blockmap} blockmap-bytes=${blockmapBytes}`
    );

    if (full) {
      for (const source of SOURCE_KEYS) {
        console.log(`[HASH] target ${key} source=${source} size=${file.size}`);
        await hashFullAsset({ source, version, fileName: file.url, target: file, key });
        fullHashes++;
      }
    }
  }
  return fullHashes;
}

async function verifyRelease(tag, full) {
  const version = tag.slice(1);
  if (semver.lt(version, CNB_MIN_VERSION)) {
    throw new Error(`${tag}: 低于 CNB 最低有效版本 ${CNB_MIN_VERSION}`);
  }
  console.log(`[START] release=${tag} mode=${full ? "full" : "quick"}`);
  const manifests = await verifyManifests(version);
  const fullHashes = await verifyTargets(version, manifests, full);
  console.log(
    `[PASS] release=${tag} manifests=4 targets=6 blockmaps=6 full-sha512=${full ? fullHashes : "skipped"}`
  );
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(usage());
    return;
  }
  await verifyRelease(options.tag, options.full);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const modulePath = path.resolve(fileURLToPath(import.meta.url));
if (invokedPath === modulePath) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`[FAIL] ${error.message}`);
    process.exitCode = 1;
  });
}

export {
  assertAllowedUrl,
  parseArgs,
  validateBlockmap,
  verifyRelease
};
