import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

declare const WORKER_URL: string | undefined;

// D198: these APIs are required by pdf.js on the supported Electron runtime.
const promise = Promise as unknown as Record<string, unknown>;
if (typeof promise.try !== "function") {
  promise.try = function <T, A extends unknown[]>(fn: (...args: A) => T | PromiseLike<T>, ...args: A) {
    return new Promise<T>(resolve => resolve(fn(...args)));
  };
}
const map = Map.prototype as unknown as Record<string, unknown>;
if (typeof map.getOrInsertComputed !== "function") {
  map.getOrInsertComputed = function <K, V>(this: Map<K, V>, key: K, fn: (k: K) => V) {
    if (this.has(key)) return this.get(key) as V;
    const value = fn(key);
    this.set(key, value);
    return value;
  };
}

export const PDF_RESOURCE_OPTIONS = {
  cMapUrl: "pdfres://cmaps/",
  cMapPacked: true,
  iccUrl: "pdfres://iccs/",
  standardFontDataUrl: "pdfres://standard_fonts/",
  wasmUrl: "pdfres://wasm/",
};

let inlineUrl: string | undefined;
export function pdfWorkerSource(): string {
  const raw = typeof WORKER_URL !== "undefined" && WORKER_URL ? WORKER_URL : pdfWorkerUrl;
  if (raw !== "__INLINE__") return raw;
  // The Electron kernel test bundles this import with esbuild's text loader.
  return inlineUrl ??= URL.createObjectURL(new Blob([pdfWorkerUrl], { type: "text/javascript" }));
}
