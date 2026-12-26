// v49.265 / D438：MDict 建索引线程——读全部词头、资源目录与释义文本，写出可重建的索引库。
"use strict";
const { parentPort, workerData } = require("worker_threads");
const { buildIndex } = require("./mdictIndex");

try {
  const r = buildIndex(workerData.mdxPath, workerData.outFile, (count) => parentPort.postMessage({ type: "progress", count }));
  parentPort.postMessage({ type: "done", ...r });
} catch (err) {
  parentPort.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
}
