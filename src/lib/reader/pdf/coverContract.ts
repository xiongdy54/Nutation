import { PDF_ENGINE_VERSION } from "../foliate/version";

export const PDFJS_REVIEWED_VERSION = PDF_ENGINE_VERSION.replace(/^pdfjs-/, "");
export const COVER_ALGORITHM_VERSION = "pdf-first-page-v2";
export const COVER_ENGINE_KEY = `pdfjs@${PDFJS_REVIEWED_VERSION}:${COVER_ALGORITHM_VERSION}`;
export const MAX_COVER_BYTES = 2 * 1024 * 1024;

export interface PdfSourceFingerprint { size: number; mtimeMs: number }
export type PdfCoverSourceResult =
  | { status: "ok"; bytes: Uint8Array; source: PdfSourceFingerprint }
  | { status: "busy" }
  | { status: "missing" | "unreadable" | "changed"; source?: PdfSourceFingerprint };

export interface CoverCandidateQuery { engineKey: string; limit?: number; scanLimit?: number; cursor?: string }
export interface CoverCandidates {
  items: Array<PdfSourceFingerprint & { itemId: string }>;
  unavailableItems: Array<{ itemId: string }>;
  removeStateIds: string[];
  missingSource: number;
  unreadableSource: number;
  deferred: number;
  nextCursor: string | null;
  nextRetryAt: number | null;
}

export type WriteCoverResult =
  | { status: "written" | "exists"; cover: string; hash: string }
  | { status: "stale"; reason: "source-changed" }
  | { status: "rejected"; reason: "not-active-pdf" | "invalid-jpeg" | "too-large" };

export type CoverFailureReason = "password" | "invalid" | "read" | "source-changed" | "render" | "encode" | "write" | "other";
export interface CoverFailure { id: string; reason: CoverFailureReason; source: PdfSourceFingerprint | null; engineKey: string }
export interface CoverMark { upsert?: CoverFailure[]; remove?: string[] }
export interface CoverMarkResult { ok: boolean; nextRetryAt: number | null }
export interface LibraryCoverChanged { itemId: string; cover: string; hash: string }
export interface RenderCoverOptions { signal: AbortSignal; schedule: (cont: () => void) => void }
