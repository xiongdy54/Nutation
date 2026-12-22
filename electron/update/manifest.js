"use strict";

const yaml = require("js-yaml");
const semver = require("semver");
const {
  CNB_MIN_VERSION,
  MAX_MANIFEST_BYTES,
  RELEASE_ROOTS,
  SOURCE_KEYS,
  normalizeTarget,
  targetFileName
} = require("./config");

class UpdateManifestError extends Error {
  constructor(code, announcedVersion) {
    super(code);
    this.name = "UpdateManifestError";
    this.code = code;
    this.announcedVersion = announcedVersion || null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isStableVersion(value) {
  return typeof value === "string" && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value) && semver.valid(value) === value;
}

function decodeUtf8(input) {
  try {
    if (typeof input === "string") return input;
    if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) throw new Error("unsupported input");
    return new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    throw new UpdateManifestError("invalid-utf8");
  }
}

function safeBaseName(value) {
  if (typeof value !== "string" || !value || value.length > 180) return false;
  if (/[\\/?#]/.test(value) || value === "." || value === "..") return false;
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return false;
  }
  return decoded === value && !/[\\/?#]/.test(decoded);
}

function decodeSha512(value) {
  if (typeof value !== "string" || value.length !== 88 || !/^[A-Za-z0-9+/]{86}==$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64");
    if (bytes.length !== 64 || bytes.toString("base64") !== value) return null;
    return value;
  } catch {
    return null;
  }
}

function parseYaml(text) {
  let aliasSeen = false;
  try {
    const value = yaml.load(text, {
      schema: yaml.JSON_SCHEMA,
      json: false,
      listener: (_event, state) => {
        if (state && state.anchor) {
          aliasSeen = true;
          throw new UpdateManifestError("yaml-alias");
        }
      }
    });
    if (aliasSeen) throw new UpdateManifestError("yaml-alias");
    if (!isPlainObject(value)) throw new UpdateManifestError("invalid-shape");
    return value;
  } catch (error) {
    if (error instanceof UpdateManifestError) throw error;
    const message = String(error && error.message);
    if (/duplicated mapping key/i.test(message)) throw new UpdateManifestError("duplicate-key");
    throw new UpdateManifestError("invalid-yaml");
  }
}

function readOptionalPolicy(raw, fileName) {
  if (raw.stagingPercentage !== undefined) {
    if (typeof raw.stagingPercentage !== "number" || !Number.isFinite(raw.stagingPercentage) || raw.stagingPercentage < 0 || raw.stagingPercentage > 100) {
      throw new UpdateManifestError("invalid-staging");
    }
  }
  if (raw.minimumSystemVersion !== undefined) {
    if (typeof raw.minimumSystemVersion !== "string" || !raw.minimumSystemVersion.trim() || raw.minimumSystemVersion.length > 80) {
      throw new UpdateManifestError("invalid-minimum-system");
    }
  }
  const file = raw.file;
  if (file.blockMapSize !== undefined && (!Number.isSafeInteger(file.blockMapSize) || file.blockMapSize <= 0)) {
    throw new UpdateManifestError("invalid-blockmap-size");
  }
  const adminValues = [file.isAdminRightsRequired, raw.isAdminRightsRequired].filter((value) => value !== undefined);
  if (adminValues.some((value) => typeof value !== "boolean")) throw new UpdateManifestError("invalid-admin-rights");
  if (adminValues.length === 2 && adminValues[0] !== adminValues[1]) throw new UpdateManifestError("conflicting-admin-rights");
  return {
    stagingPercentage: raw.stagingPercentage === undefined ? null : raw.stagingPercentage,
    minimumSystemVersion: raw.minimumSystemVersion === undefined ? null : raw.minimumSystemVersion,
    blockMapSize: file.blockMapSize === undefined ? null : file.blockMapSize,
    isAdminRightsRequired: adminValues.length ? adminValues[0] : null
  };
}

function parseManifest(input, options) {
  const text = decodeUtf8(input);
  if (Buffer.byteLength(text, "utf8") > MAX_MANIFEST_BYTES) throw new UpdateManifestError("manifest-too-large");
  if (/^\s*</.test(text)) throw new UpdateManifestError("html-response");
  const raw = parseYaml(text);
  if (!isStableVersion(raw.version)) throw new UpdateManifestError("invalid-version");
  const source = options && options.source;
  const target = normalizeTarget(options);
  if (!RELEASE_ROOTS[source] || !target) throw new UpdateManifestError("invalid-target");
  if (semver.lt(raw.version, CNB_MIN_VERSION) && source === "cnb") {
    throw new UpdateManifestError("source-too-old", raw.version);
  }
  if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > 64) {
    throw new UpdateManifestError("missing-files", raw.version);
  }
  if (raw.packages !== undefined && raw.packages !== null) {
    throw new UpdateManifestError("web-installer", raw.version);
  }
  const expected = targetFileName(raw.version, target);
  const seenNames = new Set();
  let matched = null;
  const cleanFiles = [];
  for (const entry of raw.files) {
    if (!isPlainObject(entry) || !safeBaseName(entry.url)) throw new UpdateManifestError("invalid-file-url", raw.version);
    if (seenNames.has(entry.url)) throw new UpdateManifestError("duplicate-file", raw.version);
    seenNames.add(entry.url);
    if (!Number.isSafeInteger(entry.size) || entry.size <= 0) throw new UpdateManifestError("invalid-file-size", raw.version);
    const sha512 = decodeSha512(entry.sha512);
    if (!sha512) throw new UpdateManifestError("invalid-sha512", raw.version);
    const item = { url: entry.url, size: entry.size, sha512 };
    if (entry.blockMapSize !== undefined) {
      if (!Number.isSafeInteger(entry.blockMapSize) || entry.blockMapSize <= 0) {
        throw new UpdateManifestError("invalid-blockmap-size", raw.version);
      }
      item.blockMapSize = entry.blockMapSize;
    }
    if (entry.isAdminRightsRequired !== undefined) {
      if (typeof entry.isAdminRightsRequired !== "boolean") {
        throw new UpdateManifestError("invalid-admin-rights", raw.version);
      }
      item.isAdminRightsRequired = entry.isAdminRightsRequired;
    }
    cleanFiles.push(item);
    if (entry.url === expected) {
      if (matched) throw new UpdateManifestError("duplicate-target", raw.version);
      matched = { raw: entry, clean: item };
    }
  }
  if (!matched) throw new UpdateManifestError("target-missing", raw.version);
  const policy = readOptionalPolicy({ ...raw, file: matched.raw }, expected);
  const info = {
    version: raw.version,
    files: [matched.clean],
    path: matched.clean.url,
    sha512: matched.clean.sha512,
    releaseDate: typeof raw.releaseDate === "string" && raw.releaseDate.length <= 100 ? raw.releaseDate : "",
    releaseName: typeof raw.releaseName === "string" && raw.releaseName.length <= 200 ? raw.releaseName : null
  };
  if (policy.stagingPercentage !== null) info.stagingPercentage = policy.stagingPercentage;
  if (policy.minimumSystemVersion !== null) info.minimumSystemVersion = policy.minimumSystemVersion;
  if (policy.blockMapSize !== null) info.files[0].blockMapSize = policy.blockMapSize;
  if (policy.isAdminRightsRequired !== null) info.files[0].isAdminRightsRequired = policy.isAdminRightsRequired;
  return Object.freeze({
    source,
    target: Object.freeze(target),
    info: Object.freeze(info),
    policy: Object.freeze({ ...policy }),
    announcedVersion: raw.version
  });
}

function samePolicy(left, right) {
  if (!left || !right) return false;
  const a = left.policy || left;
  const b = right.policy || right;
  return (
    left.info.version === right.info.version &&
    a.blockMapSize === b.blockMapSize &&
    a.isAdminRightsRequired === b.isAdminRightsRequired &&
    a.minimumSystemVersion === b.minimumSystemVersion &&
    a.stagingPercentage === b.stagingPercentage &&
    left.info.files[0].url === right.info.files[0].url &&
    left.info.files[0].size === right.info.files[0].size &&
    left.info.files[0].sha512 === right.info.files[0].sha512
  );
}

function validResults(results) {
  return SOURCE_KEYS.map((source) => results && results[source]).filter((entry) => entry && entry.ok && entry.manifest);
}

function mergeManifests(results) {
  const statuses = { github: "failed", cnb: "failed" };
  for (const source of SOURCE_KEYS) {
    const entry = results && results[source];
    if (entry && entry.ok && entry.manifest) statuses[source] = "pending";
  }
  const valid = validResults(results);
  if (valid.length === 0) {
    return {
      ok: false,
      reason: "all-sources-failed",
      candidate: null,
      sources: statuses,
      pendingHigherVersion: null
    };
  }
  const newestVersion = valid.reduce((best, entry) => (semver.gt(entry.manifest.info.version, best) ? entry.manifest.info.version : best), valid[0].manifest.info.version);
  const newest = valid.filter((entry) => entry.manifest.info.version === newestVersion);
  if (newest.length > 1 && !samePolicy(newest[0].manifest, newest[1].manifest)) {
    for (const entry of valid) statuses[entry.manifest.source] = entry.manifest.info.version === newestVersion ? "ok" : "older";
    return {
      ok: false,
      reason: "source-conflict",
      candidate: null,
      sources: statuses,
      pendingHigherVersion: newestVersion
    };
  }
  const winner = newest[0].manifest;
  const eligible = newest.map((entry) => entry.manifest.source);
  for (const source of SOURCE_KEYS) {
    const entry = results && results[source];
    if (eligible.includes(source)) statuses[source] = "ok";
    else if (entry && entry.ok && entry.manifest) statuses[source] = "older";
  }
  let pendingHigherVersion = null;
  for (const source of SOURCE_KEYS) {
    if (eligible.includes(source)) continue;
    const entry = results && results[source];
    const announced = entry && !entry.ok ? entry.announcedVersion : null;
    if (announced && isStableVersion(announced) && semver.gt(announced, winner.info.version)) pendingHigherVersion = announced;
  }
  return {
    ok: true,
    reason: pendingHigherVersion ? "higher-version-pending" : null,
    candidate: {
      ...winner,
      eligibleSources: eligible
    },
    sources: statuses,
    pendingHigherVersion
  };
}

module.exports = {
  UpdateManifestError,
  decodeUtf8,
  mergeManifests,
  parseManifest,
  samePolicy
};
