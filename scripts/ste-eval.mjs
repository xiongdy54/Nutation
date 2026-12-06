// D334：「简明解读」离线评测——对固定语料（tests/fixtures/ste-corpus/corpus.json）分别用 v6 / v7 模板调用模型，
// 按 app 同款修复回合（至多再请求 3 次，取违规最少）统计 steLint 违规，结果写入 docs/design/STE-REWRITE-D334-EVAL.md。
// 需要网络与本机 AI 网关；不进默认测试。
// 用法：node scripts/ste-eval.mjs [--model auto/deepseek-v4.1-flash] [--n 2] [--out zh-Hans] [--base http://127.0.0.1:3425] [--only kant-sensation,microglia]
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);
const MODEL = args.model || process.env.STE_EVAL_MODEL || "auto/deepseek-v4.1-flash";
const N = Number(args.n || 2);
const OUT_LANG = args.out || "zh-Hans";
const BASE = (args.base || process.env.STE_EVAL_BASE || "http://127.0.0.1:3425").replace(/\/$/, "");
const KEY = process.env.STE_EVAL_KEY || "dummy";
const MAX_REPAIRS = 3;
const CONCURRENCY = Number(args.c || 4);

// 打包评测入口（与 app 共用 steJson / steExamples / steProfiles / explainContext）
const bundle = path.join(os.tmpdir(), "ste-eval.bundle.cjs");
execFileSync(process.execPath, [path.join(ROOT, "node_modules", "esbuild", "bin", "esbuild"), path.join(ROOT, "scripts", "ste-eval.entry.ts"), "--bundle", "--platform=node", "--format=cjs", `--outfile=${bundle}`, "--log-level=error"], { cwd: ROOT, stdio: "inherit" });
const E = require(bundle);
const P = require(path.join(ROOT, "electron", "prompts.js"));
const TEMPLATES = { v6: P.READER_EXPLAIN_STE_PROMPT_V6, v7: P.READER_EXPLAIN_STE_PROMPT };

let corpus = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "ste-corpus", "corpus.json"), "utf8"));
if (args.only) corpus = corpus.filter((c) => args.only.split(",").includes(c.id));

async function chat(system, messages) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${BASE}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
        body: Buffer.from(JSON.stringify({ model: MODEL, max_tokens: 8000, temperature: 0.1, system, messages }), "utf8")
      });
      const j = await res.json();
      if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(j).slice(0, 200)}`);
      return (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

async function runOne(item, ver) {
  const { sys, user, lintCtx } = E.buildMessages(TEMPLATES[ver], item, OUT_LANG);
  const base = [{ role: "user", content: user }];
  let messages = base;
  let first = null;
  let best = null;
  let rounds = 0;
  for (let round = 0; round <= MAX_REPAIRS; round++) {
    const raw = await chat(sys, messages);
    rounds = round + 1;
    const r = E.evaluate(raw, lintCtx, OUT_LANG);
    if (!first) first = r;
    if (!best || r.score < best.score) best = r;
    if (!r.needsRepair) break;
    messages = [...base, { role: "assistant", content: raw }, { role: "user", content: r.repairPrompt }];
  }
  return { id: item.id, ver, first, best, rounds };
}

async function pool(tasks, n) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < tasks.length) {
        const t = tasks[i++];
        try {
          out.push(await t());
        } catch (e) {
          out.push({ error: String(e && e.message) });
        }
        process.stdout.write(".");
      }
    })
  );
  return out;
}

const tasks = [];
for (const item of corpus) for (const ver of ["v6", "v7"]) for (let k = 0; k < N; k++) tasks.push(() => runOne(item, ver));
console.log(`model=${MODEL} n=${N} out=${OUT_LANG} items=${corpus.length} calls≥${tasks.length}`);
const results = await pool(tasks, CONCURRENCY);
console.log("");

const errs = results.filter((r) => r.error);
const ok = results.filter((r) => !r.error);
const count = (v, sev) => v.filter((x) => x.severity === sev).length;
const pass = (r) => r && !r.needsRepair;
const lines = [];
lines.push(`# 「简明解读」v6 vs v7 离线评测（D334）`, "");
lines.push(`> 生成：\`node scripts/ste-eval.mjs --model ${MODEL} --n ${N} --out ${OUT_LANG}\`，${new Date().toISOString()}。语料 \`tests/fixtures/ste-corpus/corpus.json\`（${corpus.length} 条）。`);
lines.push(`> v7 的校验比 v6 多（英文层、术语锁定、施动者出处、一句一义、照抄等），同一把尺子下 v7 更难「通过」。`, "");
if (errs.length) lines.push(`调用失败 ${errs.length} 次：${[...new Set(errs.map((e) => e.error))].slice(0, 3).join(" / ")}`, "");
lines.push("| 材料 | 版本 | 样本 | 首轮通过 | 首轮 error / warn（均值） | 修复后通过 | 修复后 error / warn（均值） | 平均请求次数 |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
const avg = (a) => (a.length ? (a.reduce((s, x) => s + x, 0) / a.length).toFixed(1) : "—");
for (const item of corpus) {
  for (const ver of ["v6", "v7"]) {
    const rs = ok.filter((r) => r.id === item.id && r.ver === ver);
    lines.push(`| ${item.id} | ${ver} | ${rs.length} | ${rs.filter((r) => pass(r.first)).length} | ${avg(rs.map((r) => count(r.first.violations, "error")))} / ${avg(rs.map((r) => count(r.first.violations, "warn")))} | ${rs.filter((r) => pass(r.best)).length} | ${avg(rs.map((r) => count(r.best.violations, "error")))} / ${avg(rs.map((r) => count(r.best.violations, "warn")))} | ${avg(rs.map((r) => r.rounds))} |`);
  }
}
lines.push("", "## 修复后仍存在的违规（按规则计数）", "");
for (const ver of ["v6", "v7"]) {
  const tally = {};
  for (const r of ok.filter((x) => x.ver === ver)) for (const v of r.best.violations) tally[v.rule] = (tally[v.rule] || 0) + 1;
  lines.push(`- ${ver}：${Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ×${n}`).join("，") || "无"}`);
}
lines.push("", "## 每条材料的一份 v7 输出（修复后最优）", "");
for (const item of corpus) {
  const r = ok.find((x) => x.id === item.id && x.ver === "v7");
  if (!r) continue;
  lines.push(`### ${item.id}（${item.kind}）`, "", "原文：", "", `> ${item.text}`, "", "输出：", "", "````markdown", r.best.markdown, "````", "");
  if (r.best.violations.length) lines.push("剩余违规：", "", ...r.best.violations.map((v) => `- \`${v.rule}\` ${v.path}：${v.msg}`), "");
}
const outFile = path.join(ROOT, "docs", "design", "STE-REWRITE-D334-EVAL.md");
fs.writeFileSync(outFile, lines.join("\n") + "\n", "utf8");
console.log(`wrote ${path.relative(ROOT, outFile)} (ok=${ok.length}, failed=${errs.length})`);
