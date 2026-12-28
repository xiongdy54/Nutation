// v49.265 / D438：MDict 词典查询——词头 / 假名 / 汉字查词、联想、反查、词条页与资源读取。
// v49.286 / D459：词典文件在导入时完整复制到 userData/mdict/<sourceId>@<批次>/，此后只读这份副本，与原文件无关；
// 索引库 userData/mdict/<sourceId>.db 可随时由副本重建。两者都不进备份（体积可达数 GB）。
"use strict";
const fs = require("fs");
const path = require("path");
const { Worker } = require("worker_threads");
const Database = require("better-sqlite3");
const { MdictFile, normKey, splitHeadword, isInternalKey, normRes } = require("./mdict");
const { INDEX_VERSION, HTML_CAP } = require("./mdictIndex");
const { extractEntry, glossText, plainText, queryTokens } = require("./mdictExtract");
const { entryBlocks } = require("./mdictBlocks");

const FORMAT = "mdict";
const SCHEME = "nuidict";
const ID_RE = /^[a-z0-9-]{1,64}$/;
const MAX_RECORDS = 30;

const TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp",
  mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac",
};
const extOf = (p) => path.extname(p).slice(1).toLowerCase();

let dir = null;
const open = new Map(); // sourceId → { db, mdx, mdds, dir }

function configure({ dataDir }) { dir = path.join(dataDir, "mdict"); }
function indexFile(id) {
  if (!dir) throw new Error("mdictStore 尚未 configure");
  if (!ID_RE.test(id)) throw new Error("词典编号无效");
  return path.join(dir, `${id}.db`);
}

function closeSource(id) {
  const s = open.get(id);
  if (!s) return;
  open.delete(id);
  try { s.db.close(); } catch { /* 已关闭 */ }
  s.mdx.close();
  for (const f of s.mdds.values()) f.close();
}
function closeAll() { for (const id of [...open.keys()]) closeSource(id); }

// ---------- 软件内的副本（D459） ----------
/** 词典文件、散放资源与索引全部完成后才写入；没有它的目录一律是半成品，不算「已存好」，只在原文件已不在时才凑合读 */
const DONE = ".complete";
const mdxIn = (d, complete = true) => {
  if (complete && !fs.existsSync(path.join(d, DONE))) return null;
  try { const f = fs.readdirSync(d).find((x) => /\.mdx$/i.test(x)); return f ? path.join(d, f) : null; } catch { return null; }
};
/** 某部词典的副本目录，新的在前；重新导入中断时可能暂有两份 */
function copyDirs(id) {
  if (!dir || !ID_RE.test(id)) return [];
  try {
    return fs.readdirSync(dir).filter((f) => f.startsWith(`${id}@`)).sort().reverse().map((f) => path.join(dir, f));
  } catch { return []; }
}
/** 软件内副本的 .mdx；还没有副本返回 null */
function copyOf(id) {
  for (const d of copyDirs(id)) { const f = mdxIn(d); if (f) return f; }
  return null;
}
/** 实际读取的 .mdx：只认副本；D459 之前导入、尚未补存的才暂读原文件 */
const mdxOf = (src) => copyOf(src.id) || (originalExists(src) ? src.path : null) || partialOf(src.id);
const originalExists = (src) => !!src.path && fs.existsSync(src.path);
/** 半成品里最全的一份（.mdx 最大，同样大取新的） */
function partialOf(id) {
  const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  return copyDirs(id).map((d) => mdxIn(d, false)).filter(Boolean).reduce((a, b) => (a && size(a) >= size(b) ? a : b), null);
}
/** 只剩没存完整的副本：能查词，但图片和发音可能不全 */
const isPartial = (src) => !copyOf(src.id) && !originalExists(src) && !!partialOf(src.id);
/** 既没有完整副本、原文件也不在：再次导入时可按文件名接回 */
const needsSource = (src) => !copyOf(src.id) && !originalExists(src);
const isSaving = (id) => building.has(id);

/** ready＝可查；missing＝没有副本且原文件不在；stale＝索引缺失或与文件不符，需要重建 */
function sourceState(src) {
  if (!mdxOf(src)) return "missing";
  return handle(src) ? "ready" : "stale";
}

function handle(src) {
  const hit = open.get(src.id);
  if (hit) return hit;
  let db = null;
  let mdx = null;
  try {
    const file = indexFile(src.id);
    const mdxPath = mdxOf(src);
    if (!fs.existsSync(file) || !mdxPath) return null;
    db = new Database(file, { readonly: true, fileMustExist: true });
    const meta = Object.fromEntries(db.prepare("SELECT k, v FROM meta").all().map((r) => [r.k, r.v]));
    if (Number(meta.version) !== INDEX_VERSION || Number(meta.size) !== fs.statSync(mdxPath).size
      || (meta.dir && meta.dir !== path.basename(path.dirname(mdxPath)))) throw new Error("索引过期");
    mdx = new MdictFile(mdxPath);
    const s = {
      db, mdx, mdds: new Map(), dir: path.dirname(mdxPath), size: Number(meta.size),
      files: new Map(db.prepare("SELECT no, name FROM files").all().map((r) => [r.no, r.name])),
      byNorm: db.prepare("SELECT id, key, start, end FROM keys WHERE norm = ? UNION SELECT k.id, k.key, k.start, k.end FROM alias a JOIN keys k ON k.id = a.id WHERE a.norm = ? ORDER BY 1 LIMIT 200"),
      byId: db.prepare("SELECT id, key, start, end FROM keys WHERE id = ?"),
      res: db.prepare("SELECT file, start, end FROM res WHERE path = ? ORDER BY file LIMIT 1"),
      fts: db.prepare("SELECT rowid AS id FROM fts WHERE fts MATCH ? ORDER BY rank LIMIT 150"),
    };
    open.set(src.id, s);
    return s;
  } catch {
    try { db?.close(); } catch { /* 忽略 */ }
    mdx?.close();
    return null;
  }
}

// ---------- 导入与建索引 ----------
const building = new Map(); // sourceId → 进行中的 build
const rm = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 }); } catch { /* 被占用：下次启动再清 */ } };

let swept = false;
/**
 * 上次异常退出的残留，启动后清一次：半成品索引、多余的旧副本、没复制完的副本。
 * 半成品在原文件还在时全部删掉（随后会重新存）；原文件已不在时留下最全的一份，它可能是唯一的一份。
 */
function sweepLeftovers(sources) {
  if (swept || !dir) return;
  swept = true;
  if (!fs.existsSync(dir)) return;
  const byId = new Map(sources.map((s) => [s.id, s]));
  for (const f of fs.readdirSync(dir)) {
    const id = f.split(/@|\.next\.db/)[0];
    if (building.has(id)) continue;
    const p = path.join(dir, f);
    if (/\.next\.db(?:\.tmp)?$/.test(f)) rm(p);
    else if (f.includes("@")) {
      const src = byId.get(id);
      const keep = copyOf(id) || (src && !originalExists(src) ? partialOf(id) : null);
      if (keep && path.dirname(keep) === p) continue;
      closeSource(id);
      rm(p);
    }
  }
}

/**
 * 导入（mdxPath 在软件外：先复制再建索引）或重建索引（mdxPath 就是软件内的副本）。
 * 新索引改名生效之前旧副本与旧索引照常可查；失败则一切照旧，不留半成品。
 */
async function build(id, mdxPath, onProgress = () => {}) {
  while (building.has(id)) await building.get(id).catch(() => {});
  const job = runBuild(id, mdxPath, onProgress).finally(() => building.delete(id));
  building.set(id, job);
  return job;
}
async function runBuild(id, mdxPath, onProgress) {
  const outFile = indexFile(id);
  const next = outFile.replace(/\.db$/, ".next.db");
  const own = copyDirs(id).includes(path.dirname(path.resolve(mdxPath)));
  const copyDir = own ? null : path.join(dir, `${id}@${Date.now().toString(36)}`);
  try {
    const r = await runWorker({ mdxPath, outFile: next, copyDir }, onProgress);
    closeSource(id);
    // 只重建索引时不补写标记：半成品缺的图片和发音并没有补上
    if (copyDir) fs.writeFileSync(path.join(copyDir, DONE), "", { flush: true });
    fs.renameSync(next, outFile); // 直接覆盖：改名失败时旧索引仍在
    // 到这里新副本与新索引都已生效，才能删旧副本
    if (copyDir) for (const d of copyDirs(id)) if (d !== copyDir) rm(d);
    return r;
  } catch (e) {
    rm(next);
    if (copyDir) rm(copyDir);
    throw e;
  }
}
function runWorker(workerData, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, "mdictIndexWorker.js"), { workerData });
    // 等线程真正退出再了结：此前它可能还占着文件
    let result = null;
    let error = null;
    w.on("message", (m) => {
      if (m.type === "progress") onProgress(m.count);
      else if (m.type === "done") result = { count: m.count, lang: m.lang, title: m.title };
      else error = new Error(m.message);
    });
    w.on("error", (e) => { error = e; });
    w.on("exit", () => (result && !error ? resolve(result) : reject(error || new Error("词典索引线程意外退出"))));
  });
}

/** D459 之前导入的词典：逐部把原文件存进软件。空间不足等原因没存成的，仍读原文件并在设置里提示 */
async function adoptAll(listSources) {
  sweepLeftovers(listSources());
  for (const { id } of listSources()) {
    const src = listSources().find((s) => s.id === id); // 前几部可能存了几分钟，期间用户也许已删掉这一部
    if (!src) continue;
    const own = copyOf(src.id);
    // 副本已存好而索引没跟上（切换到一半退出、索引丢失）：直接由副本重建
    if (own ? handle(src) : !originalExists(src)) continue;
    try { await build(src.id, own || src.path); } catch { /* 设置里仍显示「还没有存进软件」，可手动重试 */ }
  }
}

function remove(id) {
  const wipe = () => {
    closeSource(id);
    rm(indexFile(id));
    rm(indexFile(id).replace(/\.db$/, ".gaps.json"));
    for (const d of copyDirs(id)) rm(d);
  };
  wipe();
  building.get(id)?.then(wipe, wipe); // 正在存入时删除：完成后再清一次
}

/** 文件 → 自身；文件夹 → 递归找出全部 .mdx */
function findMdx(p, depth = 0) {
  if (!fs.statSync(p).isDirectory()) return /\.mdx$/i.test(p) ? [p] : [];
  if (depth > 5) return [];
  return fs.readdirSync(p, { withFileTypes: true })
    .filter((e) => e.isDirectory() || /\.mdx$/i.test(e.name))
    .sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()) || a.name.localeCompare(b.name))
    .flatMap((e) => findMdx(path.join(p, e.name), depth + 1));
}

/** 显示名：词典自带标题 > 单独成夹时的文件夹名 > 文件名 */
function displayName(mdxPath, title) {
  if (title && !/^Title \(No HTML/i.test(title)) return title.slice(0, 80);
  const d = path.dirname(mdxPath);
  const alone = fs.readdirSync(d).filter((f) => /\.mdx$/i.test(f)).length === 1;
  return (alone && path.basename(d)) || path.basename(mdxPath).replace(/\.mdx$/i, "");
}

// ---------- 缺字还原 ----------
// 部分词典把字库外的字存成 <span class="font_编号">█；其中一些在字头处写有「█〔繁体〕」，据此还原，余者写作「□」
const GAP = /(?:\[alt\]([^[\]]{1,4})\[\/alt\])?(<span class="font_(\d+)">)█(?:[〔（(](\p{Script=Han})[〕）)])?/gu;
const hasGap = (t) => t.includes("█") && t.search(GAP) >= 0;

async function gapChars(src, s) {
  if (s.gaps) return s.gaps;
  const file = indexFile(src.id).replace(/\.db$/, ".gaps.json");
  const size = s.size;
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (saved.size === size) return (s.gaps = new Map(saved.map));
  } catch { /* 尚未生成 */ }
  const votes = new Map();
  for (let i = 0; i < s.mdx.blocks.length; i++) {
    if (i % 100 === 0) await new Promise((r) => setImmediate(r)); // 让出主进程
    for (const m of s.mdx.decoder.decode(s.mdx.block(i)).matchAll(/font_(\d+)">█[〔（(](\p{Script=Han})[〕）)]/gu)) {
      const v = votes.get(m[1]) ?? new Map();
      v.set(m[2], (v.get(m[2]) ?? 0) + 1);
      votes.set(m[1], v);
    }
  }
  const map = [];
  for (const [no, v] of votes) {
    const [a, b] = [...v].sort((x, y) => y[1] - x[1]);
    if (!b || a[1] > b[1]) map.push([no, a[0]]); // 写法不一又分不出主次的不猜
  }
  try { fs.writeFileSync(file, JSON.stringify({ size, map })); } catch { /* 下次再算 */ }
  return (s.gaps = new Map(map));
}
async function fillGaps(src, s, text) {
  if (!hasGap(text)) return text;
  const map = await gapChars(src, s);
  return text.replace(GAP, (_m, alt, open, no, trad) => open + (trad || alt || map.get(no) || "□"));
}

// ---------- 查词 ----------
/** 沿 @@@LINK= 走到正文记录 */
function resolveLinks(s, row, out, seen, depth = 0) {
  if (seen.has(row.start) || out.length >= MAX_RECORDS || depth > 8) return;
  seen.add(row.start);
  const m = row.end - row.start < 4096 ? /^\s*@@@LINK=([^\r\n\0]+)/.exec(s.mdx.text(row.start, row.end)) : null;
  if (!m) { out.push(row); return; }
  const target = m[1].trim();
  const rows = s.byNorm.all(normKey(target), normKey(target));
  const exact = rows.filter((r) => r.key === target);
  for (const r of exact.length ? exact : rows) resolveLinks(s, r, out, seen, depth + 1);
}

function findRecords(s, word) {
  const norm = normKey(word);
  if (!norm) return [];
  const rows = s.byNorm.all(norm, norm);
  const out = [];
  const seen = new Set();
  // 写法完全一致的词头先走，归一后才相同的（大小写、片假名 / 平假名）靠后
  const same = (k) => k === word || splitHeadword(k)?.reading === word || !!splitHeadword(k)?.forms.includes(word);
  for (const r of [...rows.filter((r) => same(r.key)), ...rows.filter((r) => !same(r.key))]) resolveLinks(s, r, out, seen);
  // 正式词条「假名【汉字】」排在同形的其他条目前
  const rank = (r) => (splitHeadword(r.key) && same(r.key) ? 0 : same(r.key) || isInternalKey(r.key) ? 1 : 2);
  return out.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
}

// 简体 / 日文汉字互换（未命中时再试）
let converters = null;
function loadConverters() {
  if (!converters) {
    converters = import("opencc-js").then((m) => {
      const C = m.Converter ?? m.default.Converter;
      return [C({ from: "cn", to: "jp" }), C({ from: "jp", to: "cn" }), C({ from: "tw", to: "cn" }), C({ from: "cn", to: "tw" })];
    }).catch(() => []);
  }
  return converters;
}
async function variants(word) {
  if (!/[\u3400-\u9fff]/.test(word)) return [];
  return [...new Set((await loadConverters()).map((f) => f(word)))].filter((w) => w !== word);
}

// D441：词头写法以所查为准
/** 两个写法只差简体 / 繁体 / 日文汉字 */
async function sameWriting(a, b) {
  if (a === b) return true;
  if (!/[\u3400-\u9fff]/.test(a) || a.length !== b.length) return false;
  const [, jp2cn, tw2cn] = await loadConverters();
  return !!jp2cn && tw2cn(jp2cn(a)) === tw2cn(jp2cn(b));
}
/** head＝词典词头，asked＝所查；日语词条查的是简体字时，仍用词典里的日文写法 */
async function headFor(head, asked, forms, ja) {
  if (head === asked || forms.includes(asked)) return asked;
  if (!(await sameWriting(head, asked))) return head;
  if (ja && (await loadConverters())[0](asked) === head) return head;
  return asked;
}
const KANA_ONLY = /^[\u3040-\u30ff\s]+$/;
/** 中文词头、正文以「假名【汉字】」开头：取出与所查同一个词的日文写法与读音 */
async function japaneseOf(text, asked) {
  const sp = splitHeadword(String(text || "").trim());
  if (!sp || !KANA_ONLY.test(sp.reading)) return null;
  if (sp.forms.includes(asked)) return { word: asked, reading: sp.reading };
  for (const f of sp.forms) if (await sameWriting(f, asked)) return { word: f, reading: sp.reading };
  return null;
}

const cleanWords = (words) => (Array.isArray(words) ? words : [words]).map((w) => String(w || "").trim().slice(0, 100)).filter(Boolean).slice(0, 24);

async function eachHit(sources, words, visit) {
  const list = cleanWords(words);
  let extra = null;
  for (const src of sources) {
    const s = handle(src);
    if (!s) continue;
    try {
      let word = "";
      let rows = [];
      let asked = "";
      for (const w of list) if ((rows = findRecords(s, w)).length) { word = asked = w; break; }
      if (!rows.length) {
        extra ??= (await Promise.all(list.map(async (from) => (await variants(from)).map((w) => ({ w, from }))))).flat();
        for (const { w, from } of extra) if ((rows = findRecords(s, w)).length) { word = w; asked = from; break; }
      }
      if (rows.length) await visit(src, s, word, rows, asked);
    } catch { /* 单部词典读取失败不影响其余 */ }
  }
}

/** 一条记录 → 统一内容（图片与发音换成可直接取用的 nuidict:// 地址） */
async function recordOf(src, s, row, word, asked = word) {
  const html = await fillGaps(src, s, s.mdx.text(row.start, row.end).slice(0, 1000000));
  const { items, sounds, phons } = entryBlocks(html);
  if (!phons.length) { const p = extractEntry(html.slice(0, 5000)).pronunciation; if (p) phons.push(p.replace(/^\/|\/$/g, "")); }
  const key = plainText(await fillGaps(src, s, row.key));
  const sp = splitHeadword(key);
  const kana = sp && KANA_ONLY.test(sp.reading) ? sp.reading : "";
  const own = isInternalKey(row.key) ? word : sp ? (kana ? sp.forms[0] || kana : sp.reading) : key.replace(/[\u00b7\u2010]/g, "");
  const head = await headFor(own, asked, kana ? sp.forms : [], !!kana || src.lang === "ja");
  const ja = kana ? null : await japaneseOf(items.find((i) => i.t === "def")?.text, asked);
  for (const it of items) {
    if (it.audio) it.audio = resourceUrl(src.id, it.audio);
    if (it.ref) { it.url = resourceUrl(src.id, it.ref); delete it.ref; }
  }
  // 词典里引用了却没有随包提供的图片不列出
  const shown = items.filter((i) => i.t !== "img" || readResource(src, decodeURIComponent(new URL(i.url).pathname).slice(1)));
  const section = plainText(/<HeaderTitle\b[^>]*>([^<]*)/i.exec(html)?.[1] ?? "").slice(0, 30);
  return { section, id: row.id, word: head, reading: kana && kana !== head ? kana : "", forms: sp ? sp.forms : [], ...(ja ? { ja } : {}), phons, sounds: sounds.map((x) => resourceUrl(src.id, x)), items: shown };
}

const MAX_ENTRIES = 8;
/** 各词典的完整内容；同形异义分条给出，写法与所查一致的排前 */
async function search(sources, words) {
  const out = [];
  await eachHit(sources, words, async (src, s, word, rows, asked) => {
    const all = [];
    for (const r of rows.slice(0, MAX_ENTRIES)) all.push(await recordOf(src, s, r, word, asked));
    const entries = all.filter((e) => e.items.length);
    // 分册名只在结果出自不同分册时才有区分作用
    if (new Set(entries.map((e) => e.section)).size < 2) for (const e of entries) delete e.section;
    if (entries.length) out.push({ sourceId: src.id, name: src.name, lang: src.lang || "", word: asked, entries });
  });
  return out;
}

/** 按记录编号取一条（反查结果点开） */
async function entry(sources, sourceId, id) {
  const src = sources.find((x) => x.id === sourceId);
  const s = src && handle(src);
  const row = s && s.byId.get(Number(id) || 0);
  if (!row) return null;
  const word = /【([^】]+)】/.exec(plainText(s.mdx.text(row.start, row.end).slice(0, 600)))?.[1] || row.key;
  return { sourceId, name: src.name, lang: src.lang || "", word, entries: [await recordOf(src, s, row, word)] };
}

/** 结构化命中（查词弹窗与制卡用）；每部词典取首条正文 */
async function lookupHits(sources, word) {
  const out = [];
  await eachHit(sources, [word], async (src, s, found, rows, asked) => {
    const sp = rows.map((r) => splitHeadword(r.key)).filter(Boolean);
    const e = extractEntry(await fillGaps(src, s, s.mdx.text(rows[0].start, rows[0].end).slice(0, 200000)));
    if (!e.definitions.length) return;
    const readings = [...new Set(sp.filter((x) => x.forms.includes(found)).map((x) => x.reading))].filter((r) => KANA_ONLY.test(r));
    const ja = readings.length ? null : await japaneseOf(e.definitions[0], asked);
    if (ja) readings.push(ja.reading);
    out.push({
      word: ja ? ja.word : await headFor(found, asked, [], readings.length > 0 || src.lang === "ja"),
      reading: readings[0] || null,
      readings,
      pronunciation: e.pronunciation,
      audio: e.sound ? resourceUrl(src.id, e.sound) : null,
      definitions: e.definitions,
      partOfSpeech: e.partOfSpeech,
      examples: e.examples,
      source: src.name,
      sourceLanguage: /[\u3040-\u30ff]/.test(found) || readings.length ? "ja" : src.lang === "ja" ? "" : src.lang || "",
      language: "",
      normalizedWord: String(word),
      capabilities: ["definition", ...(e.pronunciation ? ["pronunciation"] : []), ...(e.sound ? ["audio"] : []),
        ...(e.partOfSpeech.length ? ["partOfSpeech"] : []), ...(e.examples.length ? ["examples"] : [])],
    });
  });
  return out;
}

// ---------- 反查 ----------
async function reverse(sources, text) {
  const q = String(text || "").normalize("NFKC").toLowerCase().trim().slice(0, 60);
  const toks = queryTokens(q);
  if (!toks.length) return [];
  const match = toks.map((t) => `"${t.replace(/"/g, "")}"`).join(" AND ");
  const out = [];
  for (const src of sources) {
    const s = handle(src);
    if (!s) continue;
    await new Promise((r) => setImmediate(r)); // 逐部让出主进程
    try {
      const hits = [];
      const deadline = Date.now() + 250;
      for (const { id } of s.fts.all(match)) {
        if (Date.now() > deadline) break;
        const row = s.byId.get(id);
        const html = await fillGaps(src, s, s.mdx.text(row.start, row.end).slice(0, HTML_CAP));
        const body = glossText(html);
        const at = body.normalize("NFKC").toLowerCase().indexOf(q);
        if (at < 0 || normKey(row.key) === normKey(q)) continue;
        hits.push({
          word: isInternalKey(row.key) ? /【([^】]+)】/.exec(plainText(html.slice(0, 600)))?.[1] || body.slice(0, 20) : row.key.replace(/[\u00b7\u2010]/g, ""),
          snippet: (at > 24 ? "…" : "") + body.slice(Math.max(0, at - 24), at + 90),
          id: row.id, at, len: body.length,
        });
      }
      hits.sort((a, b) => a.at + a.len / 8 - (b.at + b.len / 8));
      if (hits.length) out.push({ sourceId: src.id, name: src.name, lang: src.lang || "", hits: hits.slice(0, 30).map(({ word, snippet, id }) => ({ word, snippet, id })) });
    } catch { /* 单部词典读取失败不影响其余 */ }
  }
  return out;
}

// ---------- 资源 ----------
function resourceUrl(id, ref) {
  let p = ref;
  try { p = decodeURIComponent(ref); } catch { /* 原样 */ }
  return `${SCHEME}://${id}/${p.replace(/\\/g, "/").replace(/^\/+/, "").split("/").map((x) => encodeURIComponent(x).replace(/[()']/g, (c) => `%${c.charCodeAt(0).toString(16)}`)).join("/")}`;
}

function readPacked(s, rel) {
  const r = s.res.get(normRes(rel));
  if (!r) return null;
  let f = s.mdds.get(r.file);
  if (!f) {
    f = new MdictFile(path.join(s.dir, s.files.get(r.file)));
    s.mdds.set(r.file, f);
  }
  return Buffer.from(f.slice(r.start, r.end));
}

function readResource(src, rel) {
  const s = handle(src);
  if (!s || rel.includes("\0")) return null;
  const ext = extOf(rel);
  if (!TYPES[ext]) return null;
  let data = null;
  // 散放在词典旁的同名文件优先（用户常借此替换样式）
  const loose = path.resolve(s.dir, rel);
  if (loose.startsWith(path.resolve(s.dir) + path.sep) && fs.existsSync(loose) && fs.statSync(loose).isFile()) data = fs.readFileSync(loose);
  data ??= readPacked(s, rel);
  // 「a+b.aac」：没有整段录音时把各段依次相接
  if (!data && rel.includes("+") && /^(?:aac|mp3)$/.test(ext)) {
    const parts = rel.slice(0, -ext.length - 1).split("+").map((p) => readPacked(s, `${p}.${ext}`));
    if (parts.every(Boolean)) data = Buffer.concat(parts);
  }
  return data ? { data, type: TYPES[ext], ext } : null;
}

/** nuidict:// 请求 → { status, headers, body } */
function serve(sources, requestUrl) {
  const no = (status) => ({ status, headers: {}, body: null });
  try {
    const url = new URL(requestUrl);
    const src = sources.find((x) => x.id === url.hostname && x.format === FORMAT);
    if (!src) return no(404);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const r = readResource(src, rel);
    if (!r) return no(404);
    return { status: 200, headers: { "content-type": r.type, "content-length": String(r.data.length), "access-control-allow-origin": "*", "x-content-type-options": "nosniff" }, body: r.data };
  } catch {
    return no(404);
  }
}

/** 图片 / 发音地址 → 字节（制卡固化用） */
function readMedia(sources, rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== `${SCHEME}:`) return null;
    const src = sources.find((x) => x.id === url.hostname && x.format === FORMAT);
    const r = src && readResource(src, decodeURIComponent(url.pathname).replace(/^\/+/, ""));
    return r && r.data.length <= 10 * 1024 * 1024 ? r : null;
  } catch {
    return null;
  }
}

/** 原位置上换成了另一部词典？都没有标题时，文件大小也相同才算同一部；读不出来的按同一部处理 */
function sameTitle(src, file) {
  const titleOf = (f) => {
    const m = new MdictFile(f);
    try { return String(m.attrs.Title || "").replace(/^Title \(No HTML.*$/is, "").trim(); } finally { m.close(); }
  };
  try {
    const own = copyOf(src.id);
    if (!own) return true;
    const title = titleOf(file);
    return title === titleOf(own) && (!!title || fs.statSync(own).size === fs.statSync(file).size);
  } catch { return true; }
}

module.exports = { FORMAT, sameTitle, isPartial, needsSource, SCHEME, configure, build, remove, adoptAll, copyOf, mdxOf, isSaving, findMdx, displayName, sourceState, search, lookupHits, entry, reverse, serve, readMedia, readResource, closeAll };
