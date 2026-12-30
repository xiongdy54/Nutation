// D467：AI 解释「组件调用率」离线评测——直接跑应用里的 runExplainAgent，统计主笔点名了哪些组件、最终显示了哪些。
// 需要本机 AI 网关；不进默认测试。界面语言按简体中文，不查本机词典、不配图。
// 用法：node scripts/explain-eval.mjs [--n 2] [--model auto/deepseek-v4.1-flash] [--base http://127.0.0.1:3425] [--only ja,en-long] [--c 12] [--limit 75] [--show 1]
// --src＝另一份源码的目录（须在仓库内，如 git archive 解出的旧版），用来对照改动前后。
// --limit＝总时限（秒）：到时立即收尾，没做完的列为未测，不计入比例。
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const MODEL = args.model || "auto/deepseek-v4.1-flash";
const BASE = (args.base || "http://127.0.0.1:3425").replace(/\/$/, "");
const SRC = args.src ? path.resolve(ROOT, args.src) : ROOT;
const N = Number(args.n || 1);
const STOP_AT = Date.now() + Number(args.limit || 75) * 1000;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "explain-eval-"));
const bundle = path.join(dir, "agent.cjs");
execFileSync(process.execPath, [path.join(ROOT, "node_modules", "esbuild", "bin", "esbuild"), path.join(SRC, "tests", "d464.entry.ts"), "--bundle", "--platform=node", "--format=cjs", `--outfile=${bundle}`, "--log-level=error"], { cwd: ROOT, stdio: "inherit" });
const P = require(path.join(SRC, "electron", "prompts.js"));

const handlers = new Set();
const log = new Map(); // 选文 → 各路请求的原始回答
const emit = (id, m) => [...handlers].forEach((h) => h(id, m));
globalThis.window = {
  localStorage: { getItem: () => null, setItem: () => {} },
  aiAPI: {
    getConfig: async () => ({ preset: "custom" }),
    onStream: (fn) => { handlers.add(fn); return () => handlers.delete(fn); },
    abortChat: () => {},
    chat: async (id, messages, temperature, opts) => {
      for (let attempt = 0; ; attempt++) try {
        const res = await fetch(`${BASE}/v1/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8", authorization: "Bearer dummy" },
          body: JSON.stringify({ model: MODEL, messages, temperature, max_tokens: 8000, ...(opts?.escalate ? { thinking: { type: "enabled" }, reasoning_effort: "low" } : { thinking: { type: "disabled" } }) }),
          signal: AbortSignal.timeout(60_000)
        });
        const j = await res.json();
        const text = j.choices?.[0]?.message?.content;
        if (!text) throw new Error(`${res.status} ${JSON.stringify(j).slice(0, 160)}`);
        const key = /【选中文本】\n([^\n]*)/.exec(messages[1].content)?.[1] ?? messages[1].content;
        log.set(key, [...(log.get(key) ?? []), { feature: opts?.feature, escalate: !!opts?.escalate, text }]);
        emit(id, { delta: text });
        emit(id, { done: true });
        return;
      } catch (e) {
        if (attempt >= 1 || Date.now() > STOP_AT) { emit(id, { error: String(e?.message ?? e) }); return; }
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
};
const E = require(bundle);
let corpus = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "explain-corpus", "corpus.json"), "utf8"));
if (args.only) corpus = corpus.filter((c) => args.only.split(",").includes(c.id));

const running = new Set();
const jobs = corpus.flatMap((c) => Array.from({ length: N }, (_, n) => ({ c, n })));
const rows = [];
const work = Promise.all(Array.from({ length: Number(args.c || 12) }, async () => {
  for (let j; Date.now() < STOP_AT && (j = jobs.shift()); ) {
    // 每轮的选文末尾加不同个数的空格，用来分开记录
    const text = j.c.text + " ".repeat(j.n);
    const t = Date.now();
    running.add(j);
    try {
      const out = await E.runExplainAgent({ text, question: null, blocks: [], system: P.READER_EXPLAIN_PROMPT, langLine: "", outLang: "简体中文", images: false, temperature: 0.3 });
      const raw = log.get(text) ?? [];
      const asked = E.parseDraft(raw.find((r) => r.feature === "explain")?.text ?? "").flatMap((s) => (s.signal ? [s.signal.kind] : []));
      const shown = [...out.matchAll(/```nui\n(\{.*\})\n```/g)].map((m) => { const o = JSON.parse(m[1]); return o.type === "diagram" ? `图:${o.kind}` : o.type; });
      rows.push({ ...j.c, n: j.n, asked, shown, first: /^<!--nui:fixed-->\s*```nui\n\{"type":"parse"/.test(out), ms: Date.now() - t, out, raw });
    } catch (e) { rows.push({ ...j.c, n: j.n, asked: [], shown: [], error: String(e?.message ?? e) }); }
    running.delete(j);
  }
}));
let timer;
await Promise.race([work, new Promise((r) => { timer = setTimeout(r, Math.max(0, STOP_AT - Date.now())); })]);
clearTimeout(timer);
jobs.unshift(...running);
fs.rmSync(dir, { recursive: true, force: true });

rows.sort((a, b) => corpus.findIndex((c) => c.id === a.id) - corpus.findIndex((c) => c.id === b.id) || a.n - b.n);
for (const r of rows) {
  console.log(`${r.id}#${r.n}`.padEnd(20), `点名 ${r.asked.join(",") || "—"}`.padEnd(28), `显示 ${r.shown.join(",") || "—"}`, r.error ? `失败：${r.error}` : `${(r.ms / 1000).toFixed(1)}s`);
  if (args.show) console.log(r.out, "\n");
}
if (jobs.length) console.log(`未测（超出时限）：${jobs.map((j) => `${j.c.id}#${j.n}`).join("、")}`);
const rate = (list, ok) => `${list.filter(ok).length}/${list.length}`;
const of = (k) => rows.filter((r) => r.kind === k && !r.error);
console.log(`\n数字：有图或表 ${rate(of("number"), (r) => r.shown.some((s) => /^图|chart|compare|scale|formula/.test(s)))}`);
console.log(`关系：有组件 ${rate(of("relation"), (r) => r.shown.length > 0)}`);
console.log(`外语：首位是语句拆解 ${rate(of("foreign"), (r) => r.first)}`);
console.log(`平常句子：没有组件 ${rate(of("plain"), (r) => !r.shown.length)}`);
if (args.dump) fs.writeFileSync(args.dump, JSON.stringify(rows, null, 1));
process.exit(0); // 到时仍在途的请求一并放弃
