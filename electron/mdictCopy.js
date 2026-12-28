// v49.286 / D459：把一部 MDict 词典完整存进软件数据目录（在 worker 线程内同步执行）。
"use strict";
const fs = require("fs");
const path = require("path");
const { MdictFile } = require("./mdict");
const { mddFilesFor } = require("./mdictIndex");

const MEDIA_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|mp3|ogg|oga|wav|m4a|aac)$/i;
const REF_RE = /\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/gi;
const gb = (n) => `${Math.max(0.1, n / 1024 ** 3).toFixed(1)} GB`;

function assertSpace(files, dir) {
  const total = files.reduce((n, f) => n + fs.statSync(f).size, 0);
  let free;
  try { const st = fs.statfsSync(dir); free = st.bavail * st.bsize; } catch { return; } // 查不到余量：写盘失败时照常报错
  const need = total + fs.statSync(files[0]).size + 200 * 1024 * 1024; // 副本 + 索引 + 余量
  if (free < need) throw new Error(`磁盘空间不足：约需 ${gb(need)}，软件数据所在磁盘只剩 ${gb(free)}`);
}

function copyDurable(from, to) {
  fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); // 支持写时复制的磁盘上不额外占空间
  fs.chmodSync(to, 0o644); // 原文件只读时，副本仍要能替换和删除
  const fd = fs.openSync(to, "r+");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } // 用户随后就可能删掉原文件
}

/**
 * 复制 .mdx 与同名 .mdd。整份副本（含下面的散放资源）是否完整，由 mdictStore 最后写入的完成标记说明。
 * 返回的 onText 在建索引读正文时调用：把正文引用到的散放图片 / 发音一并复制，
 * 不引用的不动——词典常被直接放在「下载」文件夹里，不能把整个文件夹搬进来。
 */
function copyInto(mdxPath, copyDir) {
  new MdictFile(mdxPath).close(); // 先确认是能读的词典，再复制可能数 GB 的文件
  const from = path.dirname(path.resolve(mdxPath));
  const mdds = mddFilesFor(mdxPath);
  fs.mkdirSync(copyDir, { recursive: true });
  assertSpace([mdxPath, ...mdds], copyDir);
  for (const f of mdds) copyDurable(f, path.join(copyDir, path.basename(f)));
  const file = path.join(copyDir, path.basename(mdxPath));
  copyDurable(mdxPath, file);

  const listings = new Map(); // 目录 → 小写文件名 → 实际文件名；只列正文提到的目录
  const listing = (d) => {
    let m = listings.get(d);
    if (!m) {
      m = new Map();
      try { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isFile()) m.set(e.name.toLowerCase(), e.name); } catch { /* 没有这个目录 */ }
      listings.set(d, m);
    }
    return m;
  };
  const seen = new Set();
  const onText = (html) => {
    for (const m of html.matchAll(REF_RE)) {
      let rel = (m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, "&").replace(/^(?:sound:\/\/|file:\/\/\/?)/i, "");
      try { rel = decodeURIComponent(rel); } catch { /* 含裸 % */ }
      rel = rel.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!MEDIA_RE.test(rel) || /^(?:data|https?):|\0/i.test(rel) || seen.has(rel)) continue;
      seen.add(rel);
      const src = path.resolve(from, rel);
      const dest = path.resolve(copyDir, rel);
      if (!src.startsWith(from + path.sep) && !(from.endsWith(path.sep) && src.startsWith(from))) continue;
      if (!dest.startsWith(path.resolve(copyDir) + path.sep)) continue;
      const actual = listing(path.dirname(src)).get(path.basename(src).toLowerCase());
      if (!actual) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      copyDurable(path.join(path.dirname(src), actual), dest);
    }
  };
  return { file, onText };
}

module.exports = { copyInto };
