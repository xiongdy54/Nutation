"use strict";

const fs = require("fs");
const path = require("path");
const { createHash, randomUUID } = require("crypto");
const { ITEM_ID_RE, resolveAssetFile } = require("./bookassetPath");

const MAX_JPEG = 2 * 1024 * 1024;
const STATE_KEY = "pdfCoverBackfill:v4";
const MAX_STATE = 5000;
const RETRY_MINUTES = [1, 5, 30, 120, 1440];
const MAX_RETRY = 1440 * 60_000;
const HASH_RE = /^[a-f0-9]{64}$/;
const COVER_GENERATION = "v2";
const UUID_V4 = "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";
const LEGACY_GENERATED_COVER_RE = new RegExp(`^cover-[a-f0-9]{64}(?:-${UUID_V4})?\\.jpg$`);
// Keep the existing hash check for historical names with non-UUID suffixes.
const COVER_HASH_RE = new RegExp(`^cover-(?:${COVER_GENERATION}-)?([a-f0-9]{64})(?:-[a-f0-9-]+)?\\.jpg$`);
const ENGINE_RE = /^pdfjs@\d{1,6}\.\d{1,6}\.\d{1,6}:pdf-first-page-v[1-9]\d{0,5}$/;
const DETERMINISTIC = new Set(["password", "invalid", "encode"]);
const REASONS = new Set([...DETERMINISTIC, "read", "source-changed", "render", "write", "other"]);
const ACTIVE_PDF = "li.source_type = 'pdf' AND li.is_deleted = 0";
const ORIGINAL = `SELECT a.id FROM assets a WHERE a.library_item_id = li.id
  AND a.kind = 'pdf-original' AND a.is_deleted = 0 ORDER BY a.created_at, a.id LIMIT 1`;

const validId = (id) => typeof id === "string" && ITEM_ID_RE.test(id);
const validEngine = (key) => typeof key === "string" && ENGINE_RE.test(key);
const validFingerprint = (s) => s && Number.isSafeInteger(s.size) && s.size >= 0 &&
  Number.isFinite(s.mtimeMs) && s.mtimeMs >= 0;
const fingerprint = ({ size, mtimeMs }) => ({ size, mtimeMs });
const sameSource = (a, b) => a?.size === b?.size && a?.mtimeMs === b?.mtimeMs;
const missing = (error) => ["ENOENT", "ENOTDIR"].includes(error?.code);
const embeddedCoverHash = (cover) => COVER_HASH_RE.exec(cover)?.[1];

function validFailure(record) {
  return record && validId(record.id) && validEngine(record.engineKey) && REASONS.has(record.reason) &&
    (record.source === null ? ["read", "source-changed"].includes(record.reason) : validFingerprint(record.source));
}

function createPdfCoverStore({ dataDir, queryAll, run, withTransaction, readAppMeta, writeAppMeta, addAssetRow }) {
  let sourceBusy = false;
  let scanBusy = false;
  let warnedState = false;

  function originalRow(id) {
    if (!validId(id)) return null;
    return queryAll(`SELECT li.id, a.id AS assetId, a.path FROM library_items li
      JOIN assets a ON a.id = (${ORIGINAL}) WHERE li.id = ? AND ${ACTIVE_PDF}`, [id])[0];
  }

  function resolveSource(id) {
    const row = originalRow(id);
    const file = row && resolveAssetFile(dataDir(), row.id, row.path);
    return file ? { ...row, file } : null;
  }

  async function source(id) {
    if (sourceBusy) return { status: "busy" };
    const original = resolveSource(id);
    if (!original) return { status: "missing" };
    sourceBusy = true;
    let handle;
    let stamp;
    try {
      handle = await fs.promises.open(original.file, "r");
      const before = await handle.stat();
      if (!before.isFile()) return { status: "unreadable" };
      stamp = fingerprint(before);
      if (!validFingerprint(stamp)) return { status: "unreadable" };
      const bytes = new Uint8Array(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      const after = await handle.stat();
      const current = resolveSource(id);
      if (offset !== bytes.length || !sameSource(before, after) ||
          current?.assetId !== original.assetId || current.file !== original.file) return { status: "changed", source: stamp };
      return { status: "ok", bytes, source: stamp };
    } catch (error) {
      return { status: missing(error) ? "missing" : "unreadable", source: stamp };
    } finally {
      try { await handle?.close(); } finally { sourceBusy = false; }
    }
  }

  function readState(now) {
    const raw = readAppMeta(STATE_KEY);
    if (raw === undefined) return new Map();
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.version !== 2 || !Array.isArray(parsed.failures) || parsed.failures.length > MAX_STATE) throw Error();
      const state = new Map();
      for (const row of parsed.failures) {
        const sourceStamp = row?.size === null && row?.mtimeMs === null ? null : row;
        if (!validFailure({ ...row, source: sourceStamp }) || !Number.isSafeInteger(row.failCount) ||
            row.failCount < 1 || !Number.isFinite(row.lastFailedAt) || row.lastFailedAt < 0 ||
            (DETERMINISTIC.has(row.reason) ? row.nextRetryAt !== null :
              !Number.isFinite(row.nextRetryAt) || row.nextRetryAt < 0)) throw Error();
        // A failure recorded in the future belongs to a different wall-clock epoch.
        if (row.nextRetryAt !== null && (row.lastFailedAt > now || row.nextRetryAt > row.lastFailedAt + MAX_RETRY)) {
          row.nextRetryAt = now;
        }
        state.set(row.id, row);
      }
      return state;
    } catch {
      if (!warnedState) console.warn("[pdf-cover] Invalid backfill state");
      warnedState = true;
      return new Map();
    }
  }

  function mark(input) {
    const rejected = { ok: false, nextRetryAt: null };
    if (!input || typeof input !== "object" || Array.isArray(input)) return rejected;
    const { upsert = [], remove = [] } = input;
    if (!Array.isArray(upsert) || !Array.isArray(remove) || upsert.length + remove.length > 200 ||
        !upsert.every(validFailure) || !remove.every(validId)) return rejected;
    const now = Date.now();
    const state = readState(now);
    const originalState = JSON.stringify([...state.values()]);
    const removed = new Set(remove);
    for (const record of upsert) {
      if (removed.has(record.id) || !originalRow(record.id)) continue;
      const old = state.get(record.id);
      const same = old?.engineKey === record.engineKey && (record.source === null
        ? old.reason === record.reason : sameSource(old, record.source));
      const failCount = same ? Math.min(old.failCount + 1, Number.MAX_SAFE_INTEGER) : 1;
      state.set(record.id, {
        id: record.id, reason: record.reason, engineKey: record.engineKey, failCount,
        size: record.source?.size ?? null, mtimeMs: record.source?.mtimeMs ?? null,
        lastFailedAt: now, nextRetryAt: DETERMINISTIC.has(record.reason) ? null :
          now + RETRY_MINUTES[Math.min(failCount, RETRY_MINUTES.length) - 1] * 60_000,
      });
    }
    for (const id of removed) state.delete(id);
    // Bound parameter count even on the oldest supported SQLite builds.
    const ids = [...state.keys()];
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      const live = new Set(queryAll(`SELECT li.id FROM library_items li WHERE ${ACTIVE_PDF}
        AND li.id IN (${batch.map(() => "?").join(",")}) AND (${ORIGINAL}) IS NOT NULL`, batch).map(row => row.id));
      for (const id of batch) if (!live.has(id)) state.delete(id);
    }
    let failures = [...state.values()];
    if (failures.length > MAX_STATE) {
      console.warn("[pdf-cover] Evicted backfill state entries:", failures.length - MAX_STATE);
      failures = failures.sort((a, b) => b.lastFailedAt - a.lastFailedAt).slice(0, MAX_STATE);
    }
    const serialized = JSON.stringify(failures);
    if (serialized !== originalState) writeAppMeta(STATE_KEY, `{"version":2,"failures":${serialized}}`);
    const retry = Math.min(...failures.map(row => row.nextRetryAt > now ? row.nextRetryAt : Infinity));
    return { ok: true, nextRetryAt: Number.isFinite(retry) ? retry : null };
  }

  function settledCover(id, cover, hash, stat) {
    const file = resolveAssetFile(dataDir(), id, cover);
    if (!file || typeof hash !== "string" || !HASH_RE.test(hash)) return null;
    const embeddedHash = embeddedCoverHash(cover);
    if (embeddedHash && embeddedHash !== hash) return null;
    // D357: v1 generated covers go through the ordinary retry path even when intact.
    if (LEGACY_GENERATED_COVER_RE.test(cover)) return null;
    return stat(file);
  }

  async function candidates(input) {
    const { engineKey, limit = 200, scanLimit = 1000, cursor = "" } = input ?? {};
    if (!validEngine(engineKey) || !Number.isInteger(limit) || limit < 1 || limit > 200 ||
        !Number.isInteger(scanLimit) || scanLimit < 1 || scanLimit > 2000 ||
        (cursor !== "" && !validId(cursor))) throw new TypeError("Invalid PDF cover query");
    if (scanBusy) throw new Error("PDF cover scan already running");
    scanBusy = true;
    try {
      const rows = queryAll(`SELECT li.id, li.cover, a.path,
        (SELECT c.hash FROM assets c WHERE c.library_item_id = li.id AND c.kind = 'image-cover'
          AND c.path = li.cover AND c.is_deleted = 0 AND length(c.hash) = 64 AND c.hash NOT GLOB '*[^a-f0-9]*'
          LIMIT 1) AS hash
        FROM library_items li JOIN assets a ON a.id = (${ORIGINAL})
        WHERE li.id > ? AND ${ACTIVE_PDF} ORDER BY li.id LIMIT ?`, [cursor, scanLimit + 1]);
      const now = Date.now();
      const state = readState(now);
      const out = { items: [], unavailableItems: [], removeStateIds: [],
        missingSource: 0, unreadableSource: 0, deferred: 0, nextCursor: null, nextRetryAt: null };
      let scanned = 0;
      const total = Math.min(scanLimit, rows.length);
      while (scanned < total && out.items.length + out.unavailableItems.length < limit) {
        const count = Math.min(8, total - scanned, limit - out.items.length - out.unavailableItems.length);
        const batch = rows.slice(scanned, scanned + count);
        const inspections = await Promise.all(batch.map(async (row) => {
          const embeddedHash = embeddedCoverHash(row.cover);
          const hash = embeddedHash && row.hash && embeddedHash !== row.hash
            ? queryAll(`SELECT hash FROM assets WHERE library_item_id = ? AND path = ?
              AND kind = 'image-cover' AND is_deleted = 0 AND hash = ? LIMIT 1`, [row.id, row.cover, embeddedHash])[0]?.hash
            : row.hash;
          const complete = await settledCover(row.id, row.cover, hash, async (file) => {
            try { const stat = await fs.promises.stat(file); return stat.isFile() && stat.size > 0; }
            catch { return false; }
          });
          if (complete) return { status: "complete" };
          const file = resolveAssetFile(dataDir(), row.id, row.path);
          if (!file) return { status: "unreadableSource" };
          try {
            const stat = await fs.promises.stat(file);
            if (!stat.isFile()) return { status: "unreadableSource" };
            return validFingerprint(stat) ? { status: "available", stamp: fingerprint(stat) } : { status: "unreadableSource" };
          } catch (error) { return { status: missing(error) ? "missingSource" : "unreadableSource" }; }
        }));
        for (let i = 0; i < batch.length; i++) {
          scanned++;
          const { id } = batch[i];
          const { status, stamp } = inspections[i];
          const old = state.get(id);
          if (status === "complete") {
            if (old) out.removeStateIds.push(id);
            if (out.removeStateIds.length === 200) break;
            continue;
          }
          if (status !== "available") out[status]++;
          const same = old?.engineKey === engineKey && (old.reason === "source-changed" ||
            (stamp ? sameSource(old, stamp) : old.reason === "read"));
          if (same && (old.nextRetryAt === null || old.nextRetryAt > now)) {
            out.deferred++;
            if (old.nextRetryAt !== null) out.nextRetryAt = Math.min(out.nextRetryAt ?? Infinity, old.nextRetryAt);
          } else if (stamp) out.items.push({ itemId: id, ...stamp });
          else out.unavailableItems.push({ itemId: id });
        }
        if (out.removeStateIds.length === 200) break;
      }
      if (scanned < rows.length) out.nextCursor = rows[scanned - 1].id;
      return out;
    } finally { scanBusy = false; }
  }

  function existingCover(item) {
    const rows = queryAll(`SELECT hash FROM assets WHERE library_item_id = ? AND kind = 'image-cover'
      AND path = ? AND is_deleted = 0 ORDER BY created_at, id`, [item.id, item.cover]);
    for (const { hash } of rows) {
      if (settledCover(item.id, item.cover, hash, (file) => {
        try { const stat = fs.statSync(file); return stat.isFile() && stat.size > 0; }
        catch { return false; }
      })) return { status: "exists", cover: item.cover, hash };
    }
    return null;
  }

  function sameFile(file, bytes) {
    // Read no more than the bounded JPEG length, even if the file grows after stat.
    const fd = fs.openSync(file, "r");
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size !== bytes.length) return false;
      const current = Buffer.alloc(bytes.length);
      let offset = 0;
      while (offset < current.length) {
        const count = fs.readSync(fd, current, offset, current.length - offset, offset);
        if (!count) return false;
        offset += count;
      }
      return sameSource(stat, fs.fstatSync(fd)) && current.equals(bytes);
    } finally { fs.closeSync(fd); }
  }

  async function write(id, payload, expectedSource) {
    if (payload instanceof Uint8Array && payload.byteLength > MAX_JPEG) return { status: "rejected", reason: "too-large" };
    if (!(payload instanceof Uint8Array) || payload.length < 5 || payload[0] !== 255 || payload[1] !== 216 ||
        payload[2] !== 255 || payload.at(-2) !== 255 || payload.at(-1) !== 217) {
      return { status: "rejected", reason: "invalid-jpeg" };
    }
    if (!validFingerprint(expectedSource)) throw new TypeError("Invalid PDF source fingerprint");
    const getItem = () => validId(id) && queryAll(`SELECT li.id, li.cover FROM library_items li
      WHERE li.id = ? AND ${ACTIVE_PDF}`, [id])[0];
    const rejected = { status: "rejected", reason: "not-active-pdf" };
    const stale = { status: "stale", reason: "source-changed" };
    const initial = getItem();
    if (!initial) return rejected;
    const existing = existingCover(initial);
    if (existing) return existing;
    const original = resolveSource(id);
    if (!original) return stale;
    const stat = await fs.promises.stat(original.file).catch(error => { if (!missing(error)) throw error; });
    const item = getItem();
    if (!item) return rejected;
    const concurrent = existingCover(item);
    if (concurrent) return concurrent;
    const current = resolveSource(id);
    if (!stat?.isFile() || !sameSource(stat, expectedSource) || current?.assetId !== original.assetId ||
        current.file !== original.file) return stale;
    const latest = fs.statSync(current.file, { throwIfNoEntry: false });
    if (!latest?.isFile() || !sameSource(latest, expectedSource)) return stale;

    const bytes = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
    const hash = createHash("sha256").update(bytes).digest("hex");
    let cover = `cover-${COVER_GENERATION}-${hash}.jpg`;
    let final = resolveAssetFile(dataDir(), id, cover);
    let needsFile = true;
    const collision = fs.lstatSync(final, { throwIfNoEntry: false });
    if (collision) {
      if (collision.isFile() && sameFile(final, bytes)) needsFile = false;
      else {
        cover = `cover-${COVER_GENERATION}-${hash}-${randomUUID()}.jpg`;
        final = resolveAssetFile(dataDir(), id, cover);
      }
    }
    const tmp = needsFile ? `${final}.${randomUUID()}.part` : null;
    const previous = queryAll(`SELECT id, kind, path, hash, is_deleted, updated_at FROM assets
      WHERE library_item_id = ? AND (path = ? OR (kind = 'image-cover' AND is_deleted = 0))
      ORDER BY created_at, id`, [id, cover]);
    const primary = previous.find(row => row.path === cover);
    const now = Date.now();
    let inserted;
    let committed = false;
    let ownsTemp = false;
    try {
      if (tmp) {
        fs.mkdirSync(path.dirname(final), { recursive: true });
        const tempFd = fs.openSync(tmp, "wx");
        ownsTemp = true;
        try { fs.writeFileSync(tempFd, bytes); } finally { fs.closeSync(tempFd); }
      }
      withTransaction(() => {
        if (!primary) inserted = addAssetRow(id, "image-cover", cover, hash, now);
        else if (primary.kind !== "image-cover" || primary.hash !== hash || primary.is_deleted) {
          run("UPDATE assets SET kind = 'image-cover', hash = ?, is_deleted = 0, updated_at = ? WHERE id = ?", [hash, now, primary.id]);
        }
        for (const row of previous) {
          if (row.id !== primary?.id && !row.is_deleted) run("UPDATE assets SET is_deleted = 1, updated_at = ? WHERE id = ?", [now, row.id]);
        }
        run("UPDATE library_items SET cover = ? WHERE id = ? AND cover IS NOT ?", [cover, id, cover]);
      });
      committed = true;
      if (tmp) fs.renameSync(tmp, final);
    } catch (error) {
      if (committed) {
        try {
          withTransaction(() => {
            for (const row of previous) run(`UPDATE assets SET kind = ?, hash = ?, is_deleted = ?, updated_at = ?
              WHERE id = ? AND (kind IS NOT ? OR hash IS NOT ? OR is_deleted IS NOT ? OR updated_at IS NOT ?)`,
            [row.kind, row.hash, row.is_deleted, row.updated_at, row.id, row.kind, row.hash, row.is_deleted, row.updated_at]);
            if (inserted) run("UPDATE assets SET is_deleted = 1, updated_at = ? WHERE id = ?", [now, inserted]);
            run("UPDATE library_items SET cover = ? WHERE id = ? AND cover IS NOT ?", [item.cover, id, item.cover]);
          });
        } catch (compensationError) {
          console.error("[pdf-cover] Cover compensation failed:", compensationError?.code ?? "unknown");
        }
      }
      if (ownsTemp) { try { fs.unlinkSync(tmp); } catch { /* startup sweep can retry */ } }
      throw error;
    }
    return { status: "written", cover, hash };
  }

  return { resolveSource, source, candidates, mark, write };
}

module.exports = { createPdfCoverStore };
