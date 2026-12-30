// v49.293 / D466：组件围栏 → 纯文字。主进程用于 Anki 导出、查重与提示词，避免把组件数据当正文。
// 遮挡语义与 src/lib/genui/mask.ts 一致：正面留空，背面显示。
"use strict";

const FENCE = /^```nui[^\n]*\n([\s\S]*?)\n```[ \t]*$/gm;
/** 与 src/lib/genui/fields.ts 的 HIDDEN 同源 */
const HIDDEN = new Set(["type", "kind", "lang", "accent", "src", "href", "url", "subject", "alias", "qid", "view", "answer", "html", "symbol", "height", "at", "check", "image", "bare", "here", "id", "from_id", "to_id", "frozen", "said", "mask",
  "in", "lane", "shape", "state", "of", "totals", "per", "x", "y", "w", "d", "size", "start", "end", "mark", "over"]);
const BLANK = "［…］";
const spillable = (s) => [...s].length >= (/[^\x00-\x7f]/.test(s) ? 2 : 4);

function applyMask(block) {
  const paths = block.mask && Array.isArray(block.mask.paths) ? block.mask.paths : [];
  if (!paths.length || block.mask.show) return block;
  const copy = JSON.parse(JSON.stringify(block));
  const answers = [];
  for (const p of paths) {
    if (!Array.isArray(p) || !p.length) continue;
    const parent = p.slice(0, -1).reduce((v, k) => (v && typeof v === "object" ? v[k] : undefined), copy);
    const key = p[p.length - 1];
    if (!parent || typeof parent !== "object" || parent[key] == null) continue;
    answers.push(String(parent[key]).trim());
    parent[key] = BLANK;
  }
  answers.sort((a, b) => b.length - a.length);
  const walk = (v, key) => {
    if (typeof v === "string") {
      if (HIDDEN.has(key)) return v;
      return answers.includes(v.trim()) ? BLANK : answers.filter(spillable).reduce((s, a) => s.split(a).join(BLANK), v);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "mask" || k === "frozen" ? x : walk(x, k)]));
    return v;
  };
  return walk(copy, "");
}

const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n+/g, " ");
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n");

/** 与 src/lib/genui/diagram.ts 的 diagramToMarkdown 一致 */
function diagramText(b) {
  const u = b.unit || "";
  const cellOf = (s) => String(s == null ? "" : s).replace(/\|/g, "\\|");
  const grid = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cellOf).join(" | ")} |`).join("\n");
  const line = (i, v = "") => `${i.time ? `${i.time} ` : ""}**${i.label}**${i.tag ? `（${i.tag}）` : ""}${v}${i.note ? `：${i.note}` : ""}`;
  const out = [];
  if (b.series && b.labels) out.push(grid(["", ...b.series.map((s) => (s.name || "数值") + (u ? `（${u}）` : ""))], b.labels.map((l, i) => [l, ...b.series.map((s) => s.values[i])])));
  if (b.cols && b.rows) out.push(grid(["", ...b.cols], b.rows.map((r) => [r.label, ...r.cells])));
  if (b.root) {
    const walk = (n, d) => [`${"  ".repeat(d)}- ${line(n)}`, ...(n.children || []).flatMap((c) => walk(c, d + 1))];
    out.push(walk(b.root, 0).join("\n"));
  }
  const where = (id) => { const g = [...(b.groups || []), ...(b.lanes || [])].find((x) => x.id === id); return g ? `${g.label} · ` : ""; };
  if (b.nodes) out.push(b.nodes.map((n) => `- ${where(n.in || n.lane)}${line(n, n.value !== undefined ? ` ${n.value}${u}` : "")}${n.rows ? `（${n.rows.map((r) => [r.name, r.kind].filter(Boolean).join(" ")).join("，")}）` : ""}`).join("\n"));
  if (b.items && !b.series) out.push(b.items.map((i, n) => `${n + 1}. ${line(i, i.value !== undefined && b.kind !== "journey" ? ` ${i.value}${u}` : "")}`).join("\n"));
  if (b.groups && b.groups.some((g) => g.items)) out.push(b.groups.map((g) => `- **${g.label}**${g.note ? `：${g.note}` : ""}\n${(g.items || []).map((i) => `  - ${line(i)}`).join("\n")}`).join("\n"));
  if (b.overlaps) out.push(b.overlaps.map((o) => `- ${o.of.map((i) => b.items && b.items[i] && b.items[i].label).join(" ∩ ")}：${o.label}${o.note ? `，${o.note}` : ""}`).join("\n"));
  if (b.edges) {
    const of = (id) => { const n = [...(b.nodes || []), ...(b.lanes || []), ...(b.items || [])].find((x) => x.id === id); return n ? n.label : id; };
    out.push(b.edges.map((e) => `- ${of(e.from)} → ${of(e.to)}${e.label ? `：${e.label}` : ""}${e.value !== undefined ? ` ${e.value}${u}` : ""}`).join("\n"));
  }
  if (b.center) out.push(b.center);
  if (b.note) out.push(b.note);
  return out.join("\n\n");
}

function body(b) {
  if (b.type === "diagram") return diagramText(b);
  // 人物的本名来自查询结果
  if (b.type === "person" && Array.isArray(b.items)) return b.items.map((i) => {
    const r = (b.frozen || {})[`person:${JSON.stringify([i.said, i.name, i.alias, i.native, i.lang])}`];
    const names = [r && r.labels && r.labels.zh, ...((r && r.names) || []).map((n) => n.text), i.name, i.native];
    return `- ${[...new Set(names.filter(Boolean))].join("：")}`;
  }).join("\n");
  if (b.type === "formula") return `$$\n${b.latex}\n$$`;
  if (b.type === "compare" && Array.isArray(b.rows)) return table(["", ...b.entities], b.rows.map((r) => [r.dimension, ...r.values]));
  if (b.type === "chart" && Array.isArray(b.series)) return table(["", ...b.series.map((s) => s.name || b.unit || "")], b.labels.map((l, i) => [l, ...b.series.map((s) => s.values[i])]));
  const lines = [];
  const walk = (v, depth) => {
    if (Array.isArray(v)) return v.forEach((x) => (x && typeof x === "object" ? walk(x, depth) : lines.push(`${"  ".repeat(depth)}- ${x}`)));
    if (!v || typeof v !== "object") return undefined;
    const own = [];
    const nested = [];
    for (const [k, x] of Object.entries(v)) {
      if (HIDDEN.has(k) || k === "title" && v === b) continue;
      if (x && typeof x === "object") nested.push(x);
      else if (typeof x === "string" ? x.trim() : typeof x === "number") own.push(String(x));
    }
    if (own.length) lines.push(`${"  ".repeat(depth)}- ${own.join("：")}`);
    nested.forEach((x) => walk(x, own.length ? depth + 1 : depth));
    return undefined;
  };
  walk(b, 0);
  return lines.join("\n");
}

function images(b) {
  if (b.noPic) return []; // 图片已在正面
  const out = [];
  for (const [k, v] of Object.entries(b.frozen || {})) {
    const src = k.startsWith("image:") && v && typeof v === "object" ? v.src : null;
    if (typeof src === "string" && src.startsWith("bookasset://")) out.push(`![](${src})`);
  }
  return out;
}

/** 组件围栏换成 Markdown；withImages 时带上已保存到本机的图片 */
function componentsToMarkdown(markdown, { withImages = false } = {}) {
  const s = String(markdown == null ? "" : markdown);
  if (!s.includes("```nui")) return s;
  return s.replace(FENCE, (whole, json) => {
    try {
      const raw = JSON.parse(json);
      if (!raw || typeof raw !== "object" || raw.type === "speech") return whole; // 发音组件另有转换
      const b = applyMask(raw);
      return [b.title && `**${b.title}**`, ...(withImages ? images(b) : []), body(b)].filter(Boolean).join("\n\n");
    } catch {
      return whole;
    }
  });
}

module.exports = { componentsToMarkdown };
