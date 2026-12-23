#!/usr/bin/env node
// D424：确认随包核心库含有本轮发布要求的表及数据，防止 ATLAS_CORE_URL 仍指向旧库。
//
// 用法：
//   node scripts/check-atlas-core.mjs [atlas/atlas-core.sqlite]
//
// CI 在下载并解压 ATLAS_CORE_URL 后调用；本地打包前也可用同一命令检查。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const REQUIRED_ATLAS_TABLES = ["person_name", "person_lang"];

export function checkAtlasCore(file) {
  const target = path.resolve(file);
  if (!fs.existsSync(target)) {
    return { ok: false, target, counts: {}, problems: [`文件不存在：${target}`] };
  }

  let db;
  try {
    db = new DatabaseSync(target, { readOnly: true });
    const counts = {};
    const problems = [];
    for (const table of REQUIRED_ATLAS_TABLES) {
      const exists = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) {
        problems.push(`缺少表 ${table}`);
        continue;
      }
      const row = db.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      const count = Number(row?.n ?? 0);
      counts[table] = count;
      if (!count) problems.push(`表 ${table} 为空`);
    }
    return { ok: problems.length === 0, target, counts, problems };
  } catch (error) {
    return { ok: false, target, counts: {}, problems: [`无法读取 SQLite：${error?.message ?? error}`] };
  } finally {
    try { db?.close(); } catch { /* 已失败时不再覆盖原始错误 */ }
  }
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  const file = process.argv[2] || "atlas/atlas-core.sqlite";
  const result = checkAtlasCore(file);
  if (result.ok) {
    const detail = REQUIRED_ATLAS_TABLES.map((table) => `${table}=${result.counts[table]}`).join(", ");
    console.log(`[check-atlas-core] OK：${result.target}（${detail}）`);
  } else {
    console.error(`[check-atlas-core] FAIL：${result.target}`);
    for (const problem of result.problems) console.error(`  - ${problem}`);
    console.error("请发布重新处理过的核心库，并更新仓库变量 ATLAS_CORE_URL；不要用旧库发布。");
    process.exitCode = 1;
  }
}
