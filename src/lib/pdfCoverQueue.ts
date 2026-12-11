import { eventBus } from "./eventbus";
import {
  COVER_ENGINE_KEY, type CoverCandidateQuery, type CoverCandidates, type CoverFailure,
  type CoverFailureReason, type CoverMark, type CoverMarkResult, type LibraryCoverChanged,
  type PdfCoverSourceResult, type PdfSourceFingerprint, type RenderCoverOptions, type WriteCoverResult,
} from "./reader/pdf/coverContract";

const START_DELAY = 60_000;
const SLICE_DELAY = 300_000;
const INPUT_PAUSE = 1500;
const MAX_ATTEMPTS = 200;
const MAX_SLICE_MS = 180_000;
const MAX_SLICE_BYTES = 1.5 * 1024 ** 3;
const STOP = new DOMException("PDF cover queue stopped", "AbortError");
const HIDDEN = new DOMException("PDF cover queue hidden", "AbortError");

export interface CoverQueueDeps {
  candidates(input: CoverCandidateQuery): Promise<CoverCandidates>;
  source(id: string): Promise<PdfCoverSourceResult>;
  render(bytes: Uint8Array, options: RenderCoverOptions): Promise<Uint8Array>;
  setCover(id: string, bytes: Uint8Array, source: PdfSourceFingerprint): Promise<WriteCoverResult>;
  mark(input: CoverMark): Promise<CoverMarkResult>;
  publish(change: LibraryCoverChanged): void;
  release(): Promise<void> | void;
  monotonicNow(): number;
  wallNow(): number;
  setTimer(fn: () => void, delay: number): unknown;
  clearTimer(handle: unknown): void;
  onVisibility(fn: (hidden: boolean) => void): () => void;
  onInput(fn: () => void): () => void;
  yieldIdle(): Promise<void>;
  schedule(fn: () => void): void;
  shouldPause(): boolean;
  hidden(): boolean;
}

function scheduleBackground(fn: () => void) {
  const scheduler = (globalThis as typeof globalThis & {
    scheduler?: { postTask(callback: () => void, options: { priority: "background" }): Promise<void> };
  }).scheduler;
  if (scheduler) void scheduler.postTask(fn, { priority: "background" });
  else setTimeout(fn, 0);
}

let renderer: Promise<typeof import("./reader/pdf/cover")> | undefined;
const defaults: CoverQueueDeps = {
  candidates: input => window.libraryAPI!.pdfCoverCandidates!(input),
  source: id => window.libraryAPI!.pdfCoverSource!(id),
  async render(bytes, options) {
    renderer ??= import("./reader/pdf/cover").catch(error => { renderer = undefined; throw error; });
    return (await renderer).renderPdfFirstPageCover(bytes, options);
  },
  setCover: (id, bytes, source) => window.libraryAPI!.setItemCover!(id, bytes, source),
  mark: input => window.libraryAPI!.pdfCoverBackfillMark!(input),
  publish: change => eventBus.emit("library/cover-changed", change),
  async release() { if (renderer) (await renderer).releasePdfCoverRenderer(); },
  monotonicNow: () => performance.now(),
  wallNow: () => Date.now(),
  setTimer: (fn, delay) => setTimeout(fn, delay),
  clearTimer: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  onVisibility(fn) {
    const changed = () => fn(document.hidden);
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  },
  onInput(fn) {
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"];
    const options = { capture: true, passive: true };
    for (const event of events) window.addEventListener(event, fn, options);
    return () => { for (const event of events) window.removeEventListener(event, fn, options); };
  },
  yieldIdle: () => new Promise(resolve => scheduleBackground(resolve)),
  schedule: scheduleBackground,
  shouldPause: () => false,
  hidden: () => document.hidden,
};

interface Work { itemId: string; hint?: PdfSourceFingerprint; unavailable?: boolean }
const poked = new Set<string>();
const delayedPokes = new Map<string, number>();
let active: { wake(): void; stop(): void } | undefined;
// Keep a stopped run's cleanup ahead of the next run's use of the worker/canvas.
let running: Promise<void> | undefined;

export function pokeCoverQueue(itemId: string): void {
  poked.add(itemId);
  active?.wake();
}

export function wakePdfCoverQueue(): void { active?.wake(); }

export function startPdfCoverQueue(overrides?: Partial<CoverQueueDeps>): () => void {
  if (active) return active.stop;
  if (!overrides?.candidates && !globalThis.window?.libraryAPI?.pdfCoverCandidates) return () => {};
  const d = { ...defaults, ...overrides };
  let stopped = false;
  let timer: unknown;
  let item: AbortController | undefined;
  let hidden = d.hidden();
  let lastInput = -Infinity;
  let scanAt = d.wallNow() + START_DELAY;
  let blockedUntil = 0;
  let busyCount = 0;
  let cursor: string | undefined;
  let reachedEnd = false;
  let retryAt = Infinity;
  let fallbackAt = Infinity;
  let work: Work[] = [];
  const upsert = new Map<string, CoverFailure>();
  const remove = new Set<string>();
  const scanStats = { missingSource: 0, unreadableSource: 0, deferred: 0 };
  let warned = false;

  function diagnostic(error: unknown) {
    if (warned) return;
    warned = true;
    console.warn("[pdf-cover] Background processing failed:", error instanceof Error ? error.name : "unknown");
  }

  function scanPaused() { return d.shouldPause() || d.monotonicNow() - lastInput < INPUT_PAUSE; }

  function nextWake() {
    if (hidden) return Infinity;
    const now = d.wallNow();
    let due = Infinity;
    for (const id of poked) due = Math.min(due, delayedPokes.get(id) ?? now);
    if (!d.shouldPause()) due = Math.min(due, Math.max(scanAt, now + Math.max(0, INPUT_PAUSE - (d.monotonicNow() - lastInput))));
    return Math.max(blockedUntil, due);
  }

  function wake() {
    if (stopped || running) return;
    if (timer !== undefined) d.clearTimer(timer);
    timer = undefined;
    const due = nextWake();
    if (!Number.isFinite(due)) return;
    // Even a poke starts in a later task; import completion doesn't await source IPC.
    timer = d.setTimer(() => {
      timer = undefined;
      if (stopped || running || nextWake() > d.wallNow()) { wake(); return; }
      running = runSlice().catch(error => {
        diagnostic(error);
        blockedUntil = d.wallNow() + SLICE_DELAY;
      }).finally(() => { running = undefined; active?.wake(); });
    }, Math.max(0, due - d.wallNow()));
  }

  function fail(id: string, reason: CoverFailureReason, source: PdfSourceFingerprint | null) {
    remove.delete(id);
    upsert.set(id, { id, reason, source, engineKey: COVER_ENGINE_KEY });
    return reason;
  }

  function clearFailure(id: string) { upsert.delete(id); remove.add(id); }

  async function flushMarks() {
    while (!stopped && upsert.size + remove.size) {
      const removed = [...remove].slice(0, MAX_ATTEMPTS);
      const failures = [...upsert.values()].slice(0, MAX_ATTEMPTS - removed.length);
      let marked: CoverMarkResult | undefined;
      try {
        marked = await d.mark({ upsert: failures, remove: removed });
        if (!marked.ok) throw new Error("PDF cover mark rejected");
      } catch (error) { diagnostic(error); }
      if (stopped) return;
      if (!marked?.ok) fallbackAt = Math.min(fallbackAt, d.wallNow() + SLICE_DELAY);
      else if (marked.nextRetryAt !== null) retryAt = Math.min(retryAt, marked.nextRetryAt);
      for (const id of removed) remove.delete(id);
      for (const { id } of failures) {
        upsert.delete(id);
        if (marked?.ok) {
          poked.delete(id);
          delayedPokes.delete(id);
        } else {
          delayedPokes.set(id, d.wallNow() + SLICE_DELAY);
        }
      }
      // A poke-only slice may run before the first storage scan, or after it slept.
      if (!cursor && !work.length) scanAt = Math.min(scanAt, retryAt, fallbackAt);
    }
  }

  async function attempt(entry: Work, priority: boolean, readBytes: (size: number) => void) {
    const { itemId: id, hint, unavailable } = entry;
    if (unavailable) return fail(id, "read", null);
    const controller = new AbortController();
    item = controller;
    const { signal } = controller;
    let timeout: unknown;
    let stamp = hint ?? null;
    let phase: "read" | "render" | "write" = "read";
    let abortRead: (() => void) | undefined;
    try {
      const interrupted = new Promise<never>((_, reject) => {
        abortRead = () => reject(signal.reason);
        signal.addEventListener("abort", abortRead, { once: true });
      });
      timeout = d.setTimer(() => controller.abort(new DOMException("PDF cover read timed out", "CoverReadTimeoutError")), 20_000);
      const source = await Promise.race([d.source(id), interrupted]);
      signal.removeEventListener("abort", abortRead!);
      d.clearTimer(timeout);
      timeout = undefined;
      signal.throwIfAborted();
      if (source.status === "busy") return "busy";
      if (source.status === "changed") {
        readBytes(source.source?.size ?? stamp?.size ?? MAX_SLICE_BYTES);
        return fail(id, "source-changed", null);
      }
      if (source.status === "unreadable") readBytes(source.source?.size ?? stamp?.size ?? MAX_SLICE_BYTES);
      if (source.status !== "ok") return fail(id, "read", source.status === "missing" ? null : "source" in source ? source.source ?? stamp : stamp);
      busyCount = 0;
      stamp = source.source;
      readBytes(stamp.size);
      if (!priority && scanPaused()) return "paused";
      phase = "render";
      const jpeg = await d.render(source.bytes, { signal, schedule: d.schedule });
      signal.throwIfAborted();
      phase = "write";
      const result = await d.setCover(id, jpeg, stamp);
      if (stopped) return "paused";
      // Once setCover has started, allow an already committed write to finish even if hidden.
      if (result.status === "stale") return fail(id, "source-changed", null);
      if (result.status === "rejected") {
        if (result.reason === "too-large") return fail(id, "encode", stamp);
        if (result.reason === "invalid-jpeg") return fail(id, "other", stamp);
        clearFailure(id);
        return "done";
      }
      clearFailure(id);
      if (result.status === "written") d.publish({ itemId: id, cover: result.cover, hash: result.hash });
      return "success";
    } catch (error) {
      if (stopped || signal.reason === HIDDEN) return "paused";
      if (phase === "read") {
        readBytes(stamp?.size ?? MAX_SLICE_BYTES);
        return fail(id, "read", stamp);
      }
      if (phase === "write") return fail(id, "write", stamp);
      const name = (error as { name?: string } | null)?.name;
      if (name === "PasswordException") return fail(id, "password", stamp);
      if (name === "InvalidPDFException") return fail(id, "invalid", stamp);
      if (name === "CoverEncodeError") return fail(id, "encode", stamp);
      return fail(id, "render", stamp);
    } finally {
      if (abortRead) signal.removeEventListener("abort", abortRead);
      if (timeout !== undefined) d.clearTimer(timeout);
      item = undefined;
    }
  }

  async function runSlice() {
    const started = d.monotonicNow();
    let processed = 0;
    let succeeded = 0;
    let bytes = 0;
    const attempted = new Set<string>();
    const reasons: Partial<Record<CoverFailureReason, number>> = {};
    try {
      while (!stopped && !hidden && processed < MAX_ATTEMPTS && bytes < MAX_SLICE_BYTES &&
          d.monotonicNow() - started < MAX_SLICE_MS) {
        const now = d.wallNow();
        const priorityId = [...poked].find(id => !attempted.has(id) && (delayedPokes.get(id) ?? 0) <= now);
        if (!priorityId && (scanAt > now || scanPaused())) break;
        if (!priorityId && !work.length) {
          if (reachedEnd) {
            cursor = undefined;
            reachedEnd = false;
            scanAt = Math.min(retryAt, fallbackAt);
            retryAt = fallbackAt = Infinity;
            break;
          }
          if (!cursor) {
            if (retryAt <= now) retryAt = Infinity;
            if (fallbackAt <= now) fallbackAt = Infinity;
          }
          const page = await d.candidates({ engineKey: COVER_ENGINE_KEY, cursor });
          if (stopped) break;
          cursor = page.nextCursor ?? undefined;
          reachedEnd = page.nextCursor === null;
          if (page.nextRetryAt !== null) retryAt = Math.min(retryAt, page.nextRetryAt);
          for (const key of Object.keys(scanStats) as Array<keyof typeof scanStats>) scanStats[key] += page[key];
          for (const id of page.removeStateIds) clearFailure(id);
          work = [...page.items.map(({ itemId, size, mtimeMs }) => ({ itemId, hint: { size, mtimeMs } })),
            ...page.unavailableItems.map(({ itemId }) => ({ itemId, unavailable: true }))];
          if (upsert.size + remove.size >= MAX_ATTEMPTS) await flushMarks();
          await d.yieldIdle();
          continue;
        }
        const entry = priorityId ? { itemId: priorityId } : work[0];
        if (attempted.has(entry.itemId)) { work.shift(); continue; }
        const delayedUntil = delayedPokes.get(entry.itemId);
        if (!priorityId && delayedUntil !== undefined && delayedUntil > now) {
          if (Number.isFinite(delayedUntil)) fallbackAt = Math.min(fallbackAt, delayedUntil);
          work.shift();
          continue;
        }
        const result = await attempt(entry, !!priorityId, size => { bytes += size; });
        if (stopped || result === "paused") break;
        if (result === "busy") {
          blockedUntil = d.wallNow() + [5000, 15000, 60000][Math.min(busyCount++, 2)];
          break;
        }
        processed++;
        attempted.add(entry.itemId);
        if (!priorityId) work.shift();
        else work = work.filter(candidate => candidate.itemId !== priorityId);
        if (result === "success") succeeded++;
        else if (result !== "done") reasons[result] = (reasons[result] ?? 0) + 1;
        if (priorityId) {
          if (upsert.has(priorityId)) delayedPokes.set(priorityId, Infinity);
          else { poked.delete(priorityId); delayedPokes.delete(priorityId); }
        } else if (!upsert.has(entry.itemId)) {
          poked.delete(entry.itemId);
          delayedPokes.delete(entry.itemId);
        }
        if (upsert.size + remove.size >= MAX_ATTEMPTS) await flushMarks();
        await d.yieldIdle();
      }
    } finally {
      try { await d.release(); } catch (error) { diagnostic(error); }
      if (!stopped) {
        await flushMarks();
        if (!stopped && (processed >= MAX_ATTEMPTS || bytes >= MAX_SLICE_BYTES || d.monotonicNow() - started >= MAX_SLICE_MS)) {
          blockedUntil = Math.max(blockedUntil, d.wallNow() + SLICE_DELAY);
        }
        if (Object.keys(reasons).length && !succeeded) {
          console.error("[pdf-cover] No covers written in slice", { attempted: processed, succeeded, reasons, ...scanStats });
        }
        for (const key of Object.keys(scanStats) as Array<keyof typeof scanStats>) scanStats[key] = 0;
      }
    }
  }

  const offVisibility = d.onVisibility(value => {
    hidden = value;
    if (hidden) item?.abort(HIDDEN);
    wake();
  });
  const offInput = d.onInput(() => {
    lastInput = d.monotonicNow();
    // The existing wake will reevaluate the input boundary before running.
  });
  const run = {
    wake,
    stop() {
      if (stopped) return;
      stopped = true;
      active = undefined;
      if (timer !== undefined) d.clearTimer(timer);
      offVisibility();
      offInput();
      for (const [id, due] of delayedPokes) if (due === Infinity) delayedPokes.delete(id);
      item?.abort(STOP);
    },
  };
  active = run;
  wake();
  return run.stop;
}
