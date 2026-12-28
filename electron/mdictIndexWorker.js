// v49.265 / D438：MDict 建索引线程——读全部词头、资源目录与释义文本，写出可重建的索引库。
// v49.286 / D459：给出 copyDir 时先把词典文件复制进去，再对副本建索引；导入后不再依赖原文件。
"use strict";
const { parentPort, workerData } = require("worker_threads");
const { copyInto } = require("./mdictCopy");
const { buildIndex } = require("./mdictIndex");

try {
  const { mdxPath, outFile, copyDir } = workerData;
  const copy = copyDir ? copyInto(mdxPath, copyDir) : { file: mdxPath, onText: undefined };
  const r = buildIndex(copy.file, outFile, (count) => parentPort.postMessage({ type: "progress", count }), copy.onText);
  parentPort.postMessage({ type: "done", ...r });
} catch (err) {
  parentPort.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
}
