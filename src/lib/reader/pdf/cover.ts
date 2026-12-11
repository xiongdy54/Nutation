import { pdfWorkerSource, PDF_RESOURCE_OPTIONS } from "./setup";
import { AnnotationMode, getDocument, GlobalWorkerOptions, PDFWorker, version } from "pdfjs-dist/build/pdf.mjs";
import type { RenderTask } from "pdfjs-dist/types/src/display/api";
import { MAX_COVER_BYTES, PDFJS_REVIEWED_VERSION, type RenderCoverOptions } from "./coverContract";

let worker: InstanceType<typeof PDFWorker> | undefined;
let canvas: HTMLCanvasElement | undefined;
let rendering = false;

export function releasePdfCoverRenderer(): void {
  if (rendering) return;
  try { worker?.destroy(); } finally {
    worker = undefined;
    if (canvas) canvas.width = canvas.height = 0;
    canvas = undefined;
  }
}

function encode(target: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => target.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error("PDF cover JPEG encoder returned no data"));
  }, "image/jpeg", quality));
}

export async function renderPdfFirstPageCover(bytes: Uint8Array, opts: RenderCoverOptions): Promise<Uint8Array> {
  const deadline = new AbortController();
  const signal = AbortSignal.any([opts.signal, deadline.signal]);
  signal.throwIfAborted();
  if (rendering || version !== PDFJS_REVIEWED_VERSION) throw new Error("PDF cover renderer unavailable");
  rendering = true;
  let task: RenderTask | undefined;
  let loading: ReturnType<typeof getDocument> | undefined;
  let rejectAbort!: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  const cancel = () => {
    rejectAbort(signal.reason);
    task?.cancel();
  };
  signal.addEventListener("abort", cancel, { once: true });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const renderTimeout = setTimeout(() => deadline.abort(new DOMException("PDF cover render timed out", "CoverTimeoutError")), 30_000);
  try {
    GlobalWorkerOptions.workerSrc = pdfWorkerSource();
    worker ??= new PDFWorker();
    canvas ??= document.createElement("canvas");
    loading = getDocument({ data: bytes, worker, ...PDF_RESOURCE_OPTIONS });
    const doc = await Promise.race([loading.promise, aborted]);
    signal.throwIfAborted();
    const page = await Promise.race([doc.getPage(1), aborted]);
    const base = page.getViewport({ scale: 1 });
    if (![base.width, base.height].every(n => Number.isFinite(n) && n > 0)) throw new Error("Invalid PDF page size");
    const scale = Math.min(800 / base.width, 1280 / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    signal.throwIfAborted();
    canvas.width = Math.max(1, Math.min(1280, Math.ceil(viewport.width)));
    canvas.height = Math.max(1, Math.min(1280, Math.ceil(viewport.height)));
    task = page.render({ canvas, viewport, background: "white", annotationMode: AnnotationMode.DISABLE });
    task.onContinue = (cont: () => void) => opts.schedule(() => { if (!signal.aborted) cont(); });
    await Promise.race([task.promise, aborted]);
    signal.throwIfAborted();
    let blob = await Promise.race([encode(canvas, 0.82), aborted]);
    if (blob.size > MAX_COVER_BYTES) blob = await Promise.race([encode(canvas, 0.68), aborted]);
    if (blob.size > MAX_COVER_BYTES) throw new DOMException("PDF cover exceeds JPEG limit", "CoverEncodeError");
    return new Uint8Array(await Promise.race([blob.arrayBuffer(), aborted]));
  } finally {
    clearTimeout(renderTimeout);
    signal.removeEventListener("abort", cancel);
    // A cancelled encoder can still own a snapshot of the surface; discard that canvas.
    if (signal.aborted && canvas) {
      canvas.width = canvas.height = 0;
      canvas = undefined;
    }
    let clean = true;
    try {
      if (loading) clean = await Promise.race([
        loading.destroy().then(() => true, () => false),
        new Promise<false>(resolve => { timeout = setTimeout(() => resolve(false), 5000); }),
      ]);
    } finally {
      clearTimeout(timeout);
      rendering = false;
      if (!clean || signal.reason?.name === "CoverTimeoutError") releasePdfCoverRenderer();
      signal.throwIfAborted();
      if (!clean) throw new Error("PDF cover document cleanup failed");
    }
  }
}
