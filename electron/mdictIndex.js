// v49.265 / D438：MDict 索引库构建（在 worker 线程内同步执行；测试可直接调用）。
"use strict";
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { MdictFile, normKey, splitHeadword, isInternalKey, normRes } = require("./mdict");
const { glossText, tokens } = require("./mdictExtract");

const INDEX_VERSION = 1;
const HTML_CAP = 60000; // 超长词条只取前段提取文本

/** 同目录下属于这部词典的资源包：X.mdd、X.1.mdd、X.1-001.mdd… */
function mddFilesFor(mdxPath) {
  const dir = path.dirname(mdxPath);
  const base = path.basename(mdxPath).replace(/\.mdx$/i, "").toLowerCase();
  return fs.readdirSync(dir)
    .filter((f) => {
      const l = f.toLowerCase();
      if (!l.endsWith(".mdd") || !l.startsWith(base)) return false;
      const mid = l.slice(base.length, -4);
      return mid === "" || /^\.\d[\d-]*$/.test(mid);
    })
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .map((f) => path.join(dir, f));
}

/** 由词头文字构成判断语言：含假名→ja，汉字为主→zh，拉丁字母为主→en */
function guessLang(stat) {
  if (stat.kana > stat.total * 0.25 && stat.kana > stat.han * 0.6) return "ja";
  if (stat.han > stat.total * 0.4) return "zh";
  if (stat.latin > stat.total * 0.6) return "en";
  return stat.kana > stat.han ? "ja" : stat.han ? "zh" : "";
}

/** 计算每条记录的终点：按起点排序后取下一个不同的起点 */
function makeEnds(starts, rawSize) {
  const sorted = Float64Array.from(starts).sort();
  return (start) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] <= start) lo = mid + 1; else hi = mid;
    }
    return lo < sorted.length ? sorted[lo] : rawSize;
  };
}

function readKeys(file) {
  const keys = [];
  for (const block of file.keyBlocks()) for (const k of block) keys.push(k);
  return keys;
}

/** onText：每条正文记录回调一次（D459 据此找出散放的图片与发音） */
function buildIndex(mdxPath, outFile, onProgress = () => {}, onText = null) {
  const tmp = outFile + ".tmp";
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.rmSync(tmp, { force: true });
  const mdx = new MdictFile(mdxPath);
  const db = new Database(tmp);
  try {
    // 索引可重建：构建期关日志换速度，完成后整文件改名生效
    db.pragma("journal_mode = OFF");
    db.pragma("synchronous = OFF");
    db.exec(`CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE files (no INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE keys (id INTEGER PRIMARY KEY, key TEXT NOT NULL, norm TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL);
      CREATE TABLE alias (norm TEXT NOT NULL, id INTEGER NOT NULL, form TEXT NOT NULL, PRIMARY KEY (norm, id)) WITHOUT ROWID;
      CREATE TABLE res (path TEXT NOT NULL, file INTEGER NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, PRIMARY KEY (path, file)) WITHOUT ROWID;
      CREATE VIRTUAL TABLE fts USING fts5(body, content='', detail='none', tokenize="unicode61 remove_diacritics 0");`);
    db.exec("BEGIN");
    const keys = readKeys(mdx);
    const endOf = makeEnds(keys.map((k) => k.off), mdx.rawSize);
    const addKey = db.prepare("INSERT INTO keys (id, key, norm, start, end) VALUES (?,?,?,?,?)");
    const addAlias = db.prepare("INSERT OR IGNORE INTO alias (norm, id, form) VALUES (?,?,?)");
    const stat = { total: 0, kana: 0, han: 0, latin: 0 };
    const first = new Map(); // 记录起点 → 首个词头 id（反查按记录去重）
    keys.forEach(({ key, off }, i) => {
      const id = i + 1;
      const norm = normKey(key);
      addKey.run(id, key, norm, off, endOf(off));
      if (!isInternalKey(key)) {
        if (!first.has(off)) first.set(off, id);
        stat.total++;
        if (/[\u3040-\u30ff]/.test(key)) stat.kana++;
        else if (/[\u3400-\u9fff]/.test(key)) stat.han++;
        else if (/[a-z]/i.test(key)) stat.latin++;
      } else if (!first.has(off)) first.set(off, id);
      const sp = splitHeadword(key);
      if (sp) for (const form of [sp.reading, ...sp.forms]) {
        const n = normKey(form);
        if (n && n !== norm) addAlias.run(n, id, form);
      }
      if (id % 20000 === 0) onProgress(id);
    });
    onProgress(keys.length);

    // 释义全文：按记录在文件中的顺序读取，每个数据块只解压一次
    const addFts = db.prepare("INSERT INTO fts (rowid, body) VALUES (?,?)");
    for (const [off, id] of [...first].sort((a, b) => a[0] - b[0])) {
      const internal = keys[id - 1].key.startsWith("@");
      if (internal && !onText) continue;
      const html = mdx.text(off, endOf(off));
      onText?.(html);
      if (internal) continue;
      if (html.startsWith("@@@LINK=")) continue;
      const body = glossText(html.slice(0, HTML_CAP));
      if (body) addFts.run(id, [...tokens(body)].join(" "));
    }

    const addFile = db.prepare("INSERT INTO files (no, name) VALUES (?,?)");
    const addRes = db.prepare("INSERT OR IGNORE INTO res (path, file, start, end) VALUES (?,?,?,?)");
    mddFilesFor(mdxPath).forEach((p, no) => {
      const mdd = new MdictFile(p);
      try {
        addFile.run(no, path.basename(p));
        const rk = readKeys(mdd);
        const end = makeEnds(rk.map((k) => k.off), mdd.rawSize);
        for (const { key, off } of rk) addRes.run(normRes(key), no, off, end(off));
      } finally { mdd.close(); }
    });

    const lang = guessLang(stat);
    const title = String(mdx.attrs.Title || "").replace(/<[^>]+>/g, "").trim();
    const meta = db.prepare("INSERT INTO meta (k, v) VALUES (?,?)");
    meta.run("version", String(INDEX_VERSION));
    meta.run("size", String(fs.statSync(mdxPath).size));
    meta.run("dir", path.basename(path.dirname(mdxPath)));
    db.exec("COMMIT");
    db.exec("CREATE INDEX idx_keys_norm ON keys(norm)");
    db.exec("ANALYZE");
    db.close();
    mdx.close();
    fs.rmSync(outFile, { force: true });
    fs.renameSync(tmp, outFile);
    return { count: keys.length, lang, title };
  } catch (err) {
    try { db.close(); } catch { /* 已关闭 */ }
    mdx.close();
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

module.exports = { buildIndex, mddFilesFor, INDEX_VERSION, HTML_CAP };
