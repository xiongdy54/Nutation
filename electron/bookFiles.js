// v49.284 / D457：大文件按需读取与流式入库。
// 原则：内存占用只与「正在看的那一段」有关，与整本书的体积无关——不整读、不整包过 IPC。
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable, Transform } = require("stream");
const { pipeline } = require("stream/promises");

/** 单次区间读取上限：只约束一次 IPC 的载荷，不约束文件大小（渲染层按块取）。 */
const MAX_RANGE_BYTES = 16 * 1024 * 1024;

/** 文件大小；不存在或不是普通文件返回 null。 */
async function fileSize(file) {
  try {
    const st = await fs.promises.stat(file);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
}

/** 读 [start, end) 区间；越过文件尾按实际长度截断。 */
async function readRange(file, start, end) {
  const from = Number(start);
  const to = Number(end);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to - from > MAX_RANGE_BYTES) {
    throw new Error("读取区间不合法");
  }
  const handle = await fs.promises.open(file, "r");
  try {
    const out = new Uint8Array(to - from);
    let done = 0;
    while (done < out.length) {
      const { bytesRead } = await handle.read(out, done, out.length - done, from + done);
      if (!bytesRead) break;
      done += bytesRead;
    }
    return done === out.length ? out : out.slice(0, done);
  } finally {
    await handle.close();
  }
}

/**
 * 原件先流式复制到 <userData>/import-staging/<随机目录>/ 并同时算 sha256，建册事务里再改名移入 assets/。
 * 复制期间文件不在 assets/ 下：孤儿清扫与备份都看不到半成品。
 */
function createStaging(root) {
  let swept = null; // 上次异常退出的残留，本进程首次使用时清掉
  return {
    async stage(src, name) {
      swept ||= fs.promises.rm(root, { recursive: true, force: true }).catch(() => undefined);
      await swept;
      const dir = path.join(root, crypto.randomUUID());
      const file = path.join(dir, name);
      const hash = crypto.createHash("sha256");
      const tap = new Transform({
        transform(chunk, _enc, cb) {
          hash.update(chunk);
          cb(null, chunk);
        }
      });
      try {
        await fs.promises.mkdir(dir, { recursive: true });
        await pipeline(fs.createReadStream(src, { highWaterMark: 1024 * 1024 }), tap, fs.createWriteStream(file, { flush: true })); // 落盘后才算存好：用户随后就可能删掉原文件
      } catch (e) {
        await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        throw e;
      }
      return { file, name, hash: hash.digest("hex") };
    },
    /** 建册结束后调用（成功时目录已空，失败时连文件一起清掉）。 */
    async release(staged) {
      if (staged) await fs.promises.rm(path.dirname(staged.file), { recursive: true, force: true }).catch(() => undefined);
    }
  };
}

/** 本地协议的文件响应：流式输出并支持 Range（音视频拖动进度、边下边播都靠它）。 */
async function serveFile(file, contentType, rangeHeader) {
  const size = await fileSize(file);
  if (size == null) return new Response("not found", { status: 404 });
  const headers = { "content-type": contentType, "accept-ranges": "bytes", "access-control-allow-origin": "*" };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader || "").trim());
  let start = 0;
  let end = size - 1;
  if (m && (m[1] || m[2])) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    if (m[1] && m[2]) end = Math.min(end, Number(m[2]));
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    headers["content-range"] = `bytes ${start}-${end}/${size}`;
  }
  headers["content-length"] = String(size ? end - start + 1 : 0);
  const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end })) : null;
  return new Response(body, { status: headers["content-range"] ? 206 : 200, headers });
}

module.exports = { serveFile, MAX_RANGE_BYTES, fileSize, readRange, createStaging };
