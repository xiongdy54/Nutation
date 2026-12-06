// 手动性能脚本：在真实完整全谱上给 5 个目标跑关联路径走廊搜索并计时（只读，不改库）。
// 运行（必须 Electron-node ABI）：
//   ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe scripts/atlas/path-bench.cjs
// 库路径：env NUT_ATLAS_PATH，否则 <repo>/atlas/atlas.sqlite。
"use strict";
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const { findCorridor, sqliteAccessor } = require("../../electron/atlasPath.js");

const p = process.env.NUT_ATLAS_PATH || path.join(__dirname, "..", "..", "atlas", "atlas.sqlite");
if (!fs.existsSync(p)) { console.error("找不到全谱库：" + p); process.exit(2); }
const db = new Database(p, { readonly: true, fileMustExist: true });
db.pragma("query_only = ON");

const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\s　·・\-_'"()（）[\]【】《》〈〉,，.。:：;；!！?？/]+/g, "");
const byName = db.prepare("SELECT node FROM name WHERE norm = ? ORDER BY w DESC LIMIT 1");
const resolve = (name) => { const r = byName.get(norm(name)); return r ? r.node : null; };

(async () => {
  const learnedNames = ["康德", "经验主义", "概率", "正态分布"];
  const learned = learnedNames.map(resolve).filter((x) => x != null);
  console.log("learned:", learnedNames.map((n, i) => `${n}=${resolve(n)}`).join(" "));
  const acc = sqliteAccessor(db);
  const rows = [];
  for (const name of ["黑格尔", "贝叶斯定理", "功利主义", "存在主义", "线粒体"]) {
    const id = resolve(name);
    if (id == null) { rows.push({ name, id: null }); continue; }
    for (const pass of ["cold", "warm"]) {
      const t0 = Date.now();
      const r = await findCorridor({ accessor: acc, target: id, learned });
      rows.push({
        name: name + (pass === "warm" ? "(热)" : ""), id, ms: Date.now() - t0, status: r.status, trunc: r.truncated,
        hops: r.best ? r.best.hops : "-", rel: r.best ? r.best.reliability : "-", paths: r.totalPaths, nodes: r.nodes.length, hidden: r.hiddenWeaker
      });
    }
  }
  console.log("| 目标 | id | 耗时 ms | 状态 | 未搜完 | 最优跳数 | 可靠度 | 路径数 | 显示节点 | 折叠 |");
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of rows) console.log(r.id == null ? `| ${r.name} | 未解析 |` : `| ${r.name} | ${r.id} | ${r.ms} | ${r.status} | ${r.trunc} | ${r.hops} | ${r.rel} | ${r.paths} | ${r.nodes} | ${r.hidden} |`);
  db.close();
})().catch((e) => { console.error(e); process.exit(1); });
