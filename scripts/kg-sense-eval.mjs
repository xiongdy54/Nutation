#!/usr/bin/env node
// v49.149 / D318 知识点＝义项——在线判定评测（设计 docs/design/KG-CONCEPT-SENSES.md §5.4）。
// 不在默认测试入口：需要网络与 AI 服务。换模型或改 R22 前必跑，并把输出贴进 PR。
//
// 用法：
//   node scripts/kg-sense-eval.mjs [--dry-run] [--limit N] [--votes 1] [--json out.json]
// 环境变量：
//   KG_EVAL_API       anthropic（默认，Messages 格式）| openai（/chat/completions）
//   KG_EVAL_BASE_URL  默认 http://127.0.0.1:3425（本机网关）；openai 形如 https://host/v1
//   KG_EVAL_MODEL     模型名（默认 trae-cn/deepseek-v4.1-flash-max）
//   KG_EVAL_KEY       API Key（网关可留空）
// 闸门：① 静默接受区（本地裁决 auto 且采用 same）精确率 ≥ 0.95；② split + narrower 召回率 ≥ 0.8。未达标退出码 1。
import fs from "node:fs";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const flag = (k) => args.includes(k);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const DRY = flag("--dry-run");
const LIMIT = Number(opt("--limit", 0)) || Infinity;
const OUT = opt("--json", "");
const GATE_PRECISION = Number(opt("--min-precision", 0.95));
const GATE_RECALL = Number(opt("--min-recall", 0.8));

// kgSense.ts 是渲染层纯函数：现场用 esbuild 打包成 CJS 再引用（与 tests/lib/ensureBundle.cjs 同法）
const bundle = path.join(ROOT, "tests", "kg-sense-eval.bundle.cjs");
require("esbuild").buildSync({ entryPoints: [path.join(ROOT, "src/lib/kgSense.ts")], bundle: true, platform: "node", format: "cjs", outfile: bundle, logLevel: "silent" });
const sense = require(bundle);

const prompts = require(path.join(ROOT, "electron", "prompts.js"));
const P = prompts.CARD_GEN_PROMPT;
const r22Start = P.indexOf("【知识点归属与侧面（R22");
const r22End = P.indexOf("- 每张卡填 facet");
if (r22Start < 0 || r22End < 0) {
  console.error("找不到 R22 段落（prompts.js 结构变了？）");
  process.exit(2);
}
const R22 = P.slice(r22Start, r22End);
const SYSTEM = `你是知识点判定器。以下是制卡提示词中知识点归属的规则（R22），严格按它判断：\n\n${R22}\n只输出 JSON：{"knowledgePoints":[{"id":"kp1","atlasId":"编号或 null","atlasRel":"same|narrower|split|related 或 null","unsure":false,"term":"材料原术语","label":"…","definition":"…","quote":"…","contrast":"… 或 null"}]}。只给出材料术语这一个知识点。`;

const data = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "kg-sense-eval.json"), "utf8"));
const cases = data.cases.slice(0, LIMIT);

function candOf(c) {
  return { id: c.candidate.id, zh: c.candidate.name, en: null, ja: null, gloss: c.candidate.gloss ?? null, def: c.candidate.def ?? null, kindLabel: "概念", matched: c.candidate.matched ?? null, matchedType: c.candidate.matchedType ?? null, matchedGloss: c.candidate.matchedGloss ?? null };
}
function userOf(c) {
  return `【材料】\n${c.material}\n\n【本次要判断的材料术语】${c.term}\n\n【全谱候选知识点（编号｜名称｜类别，说明｜定义｜材料里的术语是它的哪种名称；按定义判断 atlasRel，名字相同不等于含义相同）】\n${sense.formatCandidateLine(candOf(c))}`;
}

async function callModel(system, user) {
  const api = process.env.KG_EVAL_API || "anthropic";
  const base = (process.env.KG_EVAL_BASE_URL || "http://127.0.0.1:3425").replace(/\/$/, "");
  const model = process.env.KG_EVAL_MODEL || "trae-cn/deepseek-v4.1-flash-max";
  const key = process.env.KG_EVAL_KEY || "dummy";
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      if (api === "openai") {
        const r = await fetch(`${base}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ model, temperature: 0, messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        return String(j.choices?.[0]?.message?.content ?? "");
      }
      const r = await fetch(`${base}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model, max_tokens: 2000, system, messages: [{ role: "user", content: user }] }) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      return (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
    }
  }
  return "";
}
function lastJson(text) {
  const s = String(text || "");
  for (let i = s.lastIndexOf("{"); i >= 0; i = s.lastIndexOf("{", i - 1)) {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") depth++;
      else if (s[j] === "}" && --depth === 0) {
        try {
          const o = JSON.parse(s.slice(i, j + 1));
          if (o && Array.isArray(o.knowledgePoints)) return o;
        } catch {
          /* 继续往前找 */
        }
        break;
      }
    }
    if (i === 0) break;
  }
  return null;
}
/** 干跑桩：按期望答案作答（只验证管线与统计，不代表模型质量） */
function stub(c) {
  const rel = c.expected === "none" ? null : c.expected;
  return { knowledgePoints: [{ id: "kp1", atlasId: rel ? c.candidate.id : null, atlasRel: rel, unsure: false, term: c.term, label: rel === "same" ? c.candidate.name : c.term, definition: c.material.slice(0, 40), quote: c.material.slice(0, 20), contrast: rel && rel !== "same" ? "共同点……；区别……" : null }] };
}

const rows = [];
for (const c of cases) {
  let out = null;
  let error = null;
  try {
    out = DRY ? stub(c) : lastJson(await callModel(SYSTEM, userOf(c)));
  } catch (e) {
    error = String(e?.message || e);
  }
  const kp = out?.knowledgePoints?.[0] || null;
  const cand = candOf(c);
  const gaveId = kp && typeof kp.atlasId === "string" && kp.atlasId.trim().toUpperCase() === c.candidate.id.toUpperCase();
  const aiRel = kp && gaveId ? sense.normRel(kp.atlasRel) : null;
  const term = String(kp?.term || c.term);
  const tm = sense.termMatchOf(term, cand);
  const v = sense.senseVerdict({ rel: aiRel, unsure: kp?.unsure === true, quoteOk: sense.quoteInSource(kp?.quote, c.material), hasCandidate: !!(gaveId && (aiRel || kp?.unsure === true)), ...tm });
  const finalRel = v.rel ?? "none";
  rows.push({ id: c.id, expected: c.expected, aiRel: aiRel ?? "none", unsure: kp?.unsure === true, mode: v.mode, finalRel, reasons: v.reasons, error });
  process.stdout.write(`${c.expected === (aiRel ?? "none") ? "✓" : "✗"} ${c.id.padEnd(24)} 期望 ${c.expected.padEnd(8)} AI ${(aiRel ?? "none").padEnd(8)} ${v.mode}${v.reasons.length ? "(" + v.reasons.join(",") + ")" : ""}${error ? " 错误：" + error : ""}\n`);
}

const RELS = ["same", "narrower", "split", "related", "none"];
const matrix = Object.fromEntries(RELS.map((e) => [e, Object.fromEntries(RELS.map((a) => [a, 0]))]));
for (const r of rows) if (matrix[r.expected] && r.aiRel in matrix[r.expected]) matrix[r.expected][r.aiRel] += 1;
const silent = rows.filter((r) => r.mode === "auto" && r.finalRel === "same");
const precision = silent.length ? silent.filter((r) => r.expected === "same").length / silent.length : 1;
const fine = rows.filter((r) => r.expected === "split" || r.expected === "narrower");
const recall = fine.length ? fine.filter((r) => r.aiRel === r.expected).length / fine.length : 1;
const wrongMerge = rows.filter((r) => r.mode === "auto" && r.finalRel === "same" && r.expected !== "same").map((r) => r.id);
const acc = rows.length ? rows.filter((r) => r.aiRel === r.expected).length / rows.length : 0;

console.log("\n混淆矩阵（行＝期望，列＝AI）");
console.log("           " + RELS.map((x) => x.padStart(9)).join(""));
for (const e of RELS) console.log(e.padEnd(11) + RELS.map((a) => String(matrix[e][a]).padStart(9)).join(""));
console.log(`\nAI 关系准确率 ${(acc * 100).toFixed(1)}%（${rows.length} 条）`);
console.log(`① 静默接受区精确率 ${(precision * 100).toFixed(1)}%（${silent.length} 条静默为等同；闸门 ≥ ${GATE_PRECISION * 100}%）${wrongMerge.length ? "  错误合并：" + wrongMerge.join("、") : ""}`);
console.log(`② split + narrower 召回率 ${(recall * 100).toFixed(1)}%（${fine.length} 条；闸门 ≥ ${GATE_RECALL * 100}%）`);
console.log(`出辨析卡 ${rows.filter((r) => r.mode === "discern").length} 条 / ${rows.length}`);
if (DRY) console.log("（干跑：桩按期望答案作答，只验证管线，不代表模型质量）");
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ model: process.env.KG_EVAL_MODEL || null, dry: DRY, precision, recall, accuracy: acc, matrix, wrongMerge, rows }, null, 2));
try {
  fs.unlinkSync(bundle);
} catch {
  /* ignore */
}
const pass = precision >= GATE_PRECISION && recall >= GATE_RECALL && rows.every((r) => !r.error);
console.log(pass ? "闸门：通过" : "闸门：未通过");
process.exit(pass ? 0 : 1);
