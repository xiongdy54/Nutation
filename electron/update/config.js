"use strict";

const RELEASE_ROOTS = Object.freeze({
  github: Object.freeze({
    key: "github",
    host: "github.com",
    path: "/xiongdy54/Nutation/releases/",
    root: "https://github.com/xiongdy54/Nutation/releases/",
    cdn: Object.freeze(["release-assets.githubusercontent.com"]),
    order: 0
  }),
  cnb: Object.freeze({
    key: "cnb",
    host: "cnb.cool",
    path: "/nutation-releases/Nutation/-/releases/",
    root: "https://cnb.cool/nutation-releases/Nutation/-/releases/",
    cdn: Object.freeze(["asset.cnb.cool"]),
    order: 1
  })
});

const SOURCE_KEYS = Object.freeze(["github", "cnb"]);
const CNB_MIN_VERSION = "0.0.17";
const CHECK_DELAY_MS = 30000;
const CHECK_DEADLINE_MS = 6000;
const MAX_REDIRECTS = 5;
const MAX_MANIFEST_BYTES = 256 * 1024;
// 发布核对脚本（scripts/verify-update-release.mjs）的首段取样大小；应用内测速见 downloader.js
const PROBE_BYTES = 32 * 1024;

const MANIFESTS = Object.freeze({
  win32: Object.freeze({ x64: "latest.yml", arm64: "latest.yml" }),
  linux: Object.freeze({ x64: "latest-linux.yml", arm64: "latest-linux-arm64.yml" }),
  darwin: Object.freeze({ x64: "latest-mac.yml", arm64: "latest-mac.yml" })
});

function normalizeTarget(input) {
  const platform = input && input.platform;
  const arch = input && input.arch;
  if (!MANIFESTS[platform] || !MANIFESTS[platform][arch]) return null;
  return {
    platform,
    arch,
    manifest: MANIFESTS[platform][arch]
  };
}

function targetFileName(version, target) {
  if (target.platform === "win32") return `Nutation-${version}-win-${target.arch}-setup.exe`;
  if (target.platform === "linux") {
    return target.arch === "x64" ? `Nutation-${version}.AppImage` : `Nutation-${version}-arm64.AppImage`;
  }
  return target.arch === "x64" ? `Nutation-${version}-mac.zip` : `Nutation-${version}-arm64-mac.zip`;
}

function manifestUrl(sourceKey, target) {
  const source = RELEASE_ROOTS[sourceKey];
  if (!source || !target) throw new Error("invalid update source or target");
  return `${source.root}latest/download/${target.manifest}`;
}

function assetUrl(sourceKey, version, fileName) {
  const source = RELEASE_ROOTS[sourceKey];
  if (!source) throw new Error("invalid update source");
  return `${source.root}download/v${version}/${fileName}`;
}

/** 某一已发布版本的清单（差分前用来核对本机旧安装包） */
function versionedManifestUrl(sourceKey, version, target) {
  return assetUrl(sourceKey, version, target.manifest);
}

function releasePageUrl(sourceKey, version) {
  const source = RELEASE_ROOTS[sourceKey];
  if (!source) return null;
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return null;
  return `${source.root}tag/v${version}`;
}

function isSafeReleasePath(pathname) {
  if (!pathname.startsWith("/") || pathname.includes("\\") || pathname.includes("//")) return false;
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes("\\") || decoded.split("/").some((part) => part === "." || part === "..")) return false;
  return /^[A-Za-z0-9._~/@+-]+$/.test(decoded);
}

function isRootReleasePath(rest, query, hash) {
  if (query || hash || !isSafeReleasePath(`/${rest}`)) return false;
  const manifest = /^latest\/download\/(latest(?:-linux(?:-arm64)?|-mac)?\.yml)$/.exec(rest);
  if (manifest) return true;
  const versionedManifest = /^download\/v\d+\.\d+\.\d+\/(latest(?:-linux(?:-arm64)?|-mac)?\.yml)$/.exec(rest);
  if (versionedManifest) return true;
  const download = /^download\/v(\d+\.\d+\.\d+)\/([A-Za-z0-9._+-]+?)(?:\.blockmap)?$/.exec(rest);
  return Boolean(download && /^Nutation-\d+\.\d+\.\d+/.test(download[2]));
}

function validateUpdateUrl(raw, allowedSources) {
  let parsed;
  try {
    parsed = new URL(String(raw));
  } catch {
    return null;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.hash ||
    !allowedSources ||
    allowedSources.length === 0
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  for (const key of allowedSources) {
    const source = RELEASE_ROOTS[key];
    if (!source) continue;
    if (host === source.host) {
      if (!parsed.pathname.startsWith(source.path)) return null;
      const rest = parsed.pathname.slice(source.path.length);
      if (!isRootReleasePath(rest, parsed.search, parsed.hash)) return null;
      return { source: key, kind: "root", url: parsed };
    }
    if (source.cdn.includes(host)) return { source: key, kind: "cdn", url: parsed };
  }
  return null;
}

module.exports = {
  CHECK_DELAY_MS,
  CHECK_DEADLINE_MS,
  CNB_MIN_VERSION,
  MAX_MANIFEST_BYTES,
  MAX_REDIRECTS,
  PROBE_BYTES,
  RELEASE_ROOTS,
  SOURCE_KEYS,
  assetUrl,
  manifestUrl,
  normalizeTarget,
  releasePageUrl,
  targetFileName,
  validateUpdateUrl,
  versionedManifestUrl
};
