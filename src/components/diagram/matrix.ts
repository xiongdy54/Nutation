// v49.293 / D466：行列类的图（服务蓝图、事件模型、权限表、热力图、需求追踪、故事地图、看板、分级加工）
import type { FieldPath } from "../../lib/genui/fields";
import type { DItem } from "../../lib/genui/diagram";
import { S, clamp, focusOf, heightOf, show, widthOf, type Canvas, type Tone } from "./scene";

export function drawMatrix(c: Canvas) {
  switch (c.b.kind) {
    case "heatmap": return heat(c);
    case "security": case "trace": return grid(c);
    case "kanban": case "medallion": return board(c);
    default: return cards(c);
  }
}
/** 行首一列的宽度 */
const headW = (c: Canvas, max: number) => clamp(Math.max(...c.b.rows!.map((r) => widthOf(r.label, S.name))) + 4, 34, max);

function heat(c: Canvas) {
  const rows = c.b.rows!, cols = c.b.cols!, hot = focusOf(rows), left = headW(c, c.w * 0.27) + 10, gap = 2, cw = (c.w - left + gap) / cols.length;
  const all = rows.flatMap((r) => r.cells.filter((v): v is number => typeof v === "number")), lo = Math.min(...all), hi = Math.max(...all);
  let y = c.text(c.b.unit, left, 0, c.w - left, S.axis, { path: ["unit"], align: "right" }) + (c.b.unit ? 5 : 0);
  const hh = Math.max(...cols.map((l) => heightOf(l, cw - gap, S.tag)));
  cols.forEach((l, i) => c.text(l, left + i * cw, y + hh - heightOf(l, cw - gap, S.tag), cw - gap, S.tag, { path: ["cols", i], align: "center" }));
  y += hh + 6;
  rows.forEach((r, k) => {
    const h = Math.max(clamp(cw * 0.62, 28, 46), heightOf(r.label, left - 10, S.name) + 6);
    c.text(r.label, 0, y + (h - heightOf(r.label, left - 10, S.name)) / 2, left - 10, S.name, { path: ["rows", k, "label"], align: "right", tone: hot(k) ? "accent" : "ink" });
    r.cells.forEach((v, i) => {
      const x = left + i * cw;
      if (typeof v !== "number") { c.box(x, y, cw - gap, h - gap, { fill: "none", stroke: "rule", dash: true, r: 2 }); if (v && widthOf(v, S.tag) < cw - 6) c.text(v, x, y + h / 2 - 8.5, cw - gap, S.tag, { align: "center", path: ["rows", k, "cells", i] }); return; }
      const p = hi > lo ? (v - lo) / (hi - lo) : 0.5, top = v === hi, tip = `${r.label} · ${cols[i]}：${v}${c.b.unit ?? ""}`;
      // 单一墨色由浅到深，最高值用强调色
      if (top) c.z(1).box(x, y, cw - gap, h - gap, { fill: "accent", stroke: "none", r: 2, tip });
      else c.z(1).box(x, y, cw - gap, h - gap, { fill: "ink", stroke: "none", r: 2, op: 0.05 + p * 0.33, tip });
      const s = show(v);
      if (widthOf(s, S.tag) <= cw - gap - 2) c.text(s, x, y + (h - gap) / 2 - 7.5, cw - gap, S.tag, { align: "center", path: ["rows", k, "cells", i], tone: top ? "on" : "ink" });
    });
    y += h;
  });
  c.grow(y);
}

const NONE = /^(-|—|–|－|×|✗|✕|x|无|無|否|不可|none|no|なし|0)$/i, YES = /^(✓|✔|√|●|○|是|有|yes|y|あり|1)$/i;
/** 权限与追踪：格子里要么是记号，要么是短词 */
function grid(c: Canvas) {
  const rows = c.b.rows!, cols = c.b.cols!, hot = focusOf(rows), trace = c.b.kind === "trace", left = headW(c, c.w * 0.3) + 10, gap = 4, cw = (c.w - left + gap) / cols.length;
  if (cw < 38) return stacked(c, true);
  const hh = Math.max(...cols.map((l) => heightOf(l, cw - gap - 8, S.tag))) + 14;
  cols.forEach((l, i) => {
    c.box(left + i * cw, 0, cw - gap, hh, { fill: trace ? "fill" : "ink", stroke: "none" });
    c.text(l, left + i * cw + 4, (hh - heightOf(l, cw - gap - 8, S.tag)) / 2, cw - gap - 8, S.tag, { path: ["cols", i], align: "center", tone: trace ? "ink" : "paper" });
  });
  let y = hh + 8;
  rows.forEach((r, k) => {
    const on = hot(k), word = (v: string | number | null) => (v === null || NONE.test(String(v)) || YES.test(String(v)) ? "" : String(v));
    const h = Math.max(34, heightOf(r.label, left - 10, S.name) + 12, ...r.cells.map((v) => (word(v) ? heightOf(word(v), cw - gap - 8, S.note) + 14 : 0)));
    c.text(r.label, 0, y + (h - gap - heightOf(r.label, left - 10, S.name)) / 2, left - 10, S.name, { path: ["rows", k, "label"], tone: on ? "accent" : "ink" });
    const blank = r.cells.every((v) => v === null || NONE.test(String(v)));
    r.cells.forEach((v, i) => {
      const x = left + i * cw, w = cw - gap, cy = y + (h - gap) / 2, s = word(v), yes = v !== null && YES.test(String(v)), path: FieldPath = ["rows", k, "cells", i];
      const miss = trace && blank; // 没有任何对应的需求要看得出来
      c.z(0).box(x, y, w, h - gap, { fill: miss ? "tint" : s || yes ? (on ? "tint" : trace ? "paper" : "fill") : "none", stroke: on || miss ? "accent" : "rule", dash: !s && !yes });
      if (s) c.text(s, x + 4, cy - heightOf(s, w - 8, S.note) / 2, w - 8, S.note, { align: "center", path, tone: on ? "accent" : "ink" });
      else if (yes) c.z(1).dot(x + w / 2, cy, 5, { fill: on ? "accent" : "ink" });
      else c.z(1).line(x + w / 2 - 4, cy, x + w / 2 + 4, cy, { tone: "soft", sw: 1.4 });
    });
    y += h;
  });
  c.grow(y);
}

/** 每格一张卡片：列是阶段，行是层次 */
function cards(c: Canvas) {
  const rows = c.b.rows!, cols = c.b.cols!, n = cols.length, hot = focusOf(rows), kind = c.b.kind, gap = 10, cw = (c.w + gap) / n;
  if (cw < 92) return stacked(c, false);
  const w = cw - gap, hh = Math.max(...cols.map((l) => heightOf(l, w, S.name)));
  cols.forEach((l, i) => { c.text(l, i * cw, 0, w, S.name, { path: ["cols", i] }); c.line(i * cw, hh + 6, i * cw + w, hh + 6, { tone: "line" }); });
  let y = hh + 20;
  const last: (number | undefined)[] = cols.map(() => undefined);
  rows.forEach((r, k) => {
    const on = hot(k), first = k === 0;
    y += c.text(r.label, 0, y, Math.min(c.w, widthOf(r.label, S.tag) + 6), S.tag, { path: ["rows", k, "label"], tone: on ? "accent" : "soft", bg: "paper" });
    c.z(0).line(0, y + 3, c.w, y + 3, { tone: on ? "accent" : "rule", dash: kind === "blueprint" && k > 0 });
    y += 13;
    const hs = r.cells.map((v) => (v === null ? 0 : heightOf(String(v), w - 18, S.body) + 18)), h = Math.max(...hs, 24);
    r.cells.forEach((v, i) => {
      if (v === null || v === "") return;
      const x = i * cw;
      c.z(1).box(x, y, w, h, { fill: on ? "tint" : kind === "storymap" && first ? "fill" : kind === "events" && k % 3 === 2 ? "fill2" : "paper", stroke: on ? "accent" : kind === "events" && k % 3 === 0 ? "c1" : "line" });
      c.text(String(v), x + 9, y + 9, w - 18, S.body, { path: ["rows", k, "cells", i], tone: on ? "accent" : "ink" });
      // 上一层到这一层的衔接；故事地图是罗列，不连线
      if (kind !== "storymap" && last[i] !== undefined) c.z(0).wire([[x + w - 12, last[i]!], [x + w - 12, y]], { tone: "line" });
      last[i] = y + h;
    });
    y += h + 14;
  });
  c.grow(y - 12);
}

/** 窄栏里列太多时：逐列往下写，每列一段 */
function stacked(c: Canvas, marks: boolean) {
  const rows = c.b.rows!, hot = focusOf(rows), left = headW(c, c.w * 0.32) + 12, w = c.w - left;
  let y = 0;
  c.b.cols!.forEach((l, i) => {
    const h = heightOf(l, c.w - 20, S.name) + 10;
    c.box(0, y, c.w, h, { fill: "fill", stroke: "none" });
    c.text(l, 10, y + 5, c.w - 20, S.name, { path: ["cols", i] });
    y += h + 7;
    rows.forEach((r, k) => {
      const v = r.cells[i], s = v === null ? "" : String(v);
      if (!s) return;
      const on = hot(k), lh = heightOf(r.label, left - 22, S.tag), th = heightOf(s, w - 6, S.body), full = Math.max(lh + 3, th);
      c.text(r.label, 10, y + 1.5, left - 22, S.tag, { path: i ? undefined : ["rows", k, "label"], tone: on ? "accent" : "soft" });
      if (marks && YES.test(s)) c.dot(left + 5, y + 9, 4.5, { fill: on ? "accent" : "ink" });
      else if (marks && NONE.test(s)) c.line(left, y + 9, left + 9, y + 9, { tone: "soft", sw: 1.4 });
      else c.text(s, left, y, w - 6, S.body, { path: ["rows", k, "cells", i], tone: on ? "accent" : "ink" });
      y += full + 6;
    });
    y += 6;
  });
  c.grow(y - 8);
}

function board(c: Canvas) {
  const gs = c.b.groups!, n = gs.length, flow = c.b.kind === "medallion", hot = focusOf(gs), gap = flow ? 26 : 12, cw = (c.w + gap) / n;
  const flat = gs.flatMap((g) => g.items ?? []), hotItem = focusOf(flat);
  const card = (it: DItem, path: FieldPath, x: number, y: number, w: number, on: boolean, h?: number) => {
    const inner = w - 20, full = h ?? cardH(it, w), tone: Tone = on ? "accent" : "ink", done = it.shape === "done", wait = it.shape === "blocked" || it.shape === "wait";
    c.z(1).box(x, y, w, full, { fill: on ? "tint" : done ? "fill" : "paper", stroke: on ? "accent" : "line", dash: wait });
    const a = c.text(it.label, x + 10, y + 8, inner, S.body, { path: [...path, "label"], tone });
    const b = c.text(it.note, x + 10, y + 9 + a, inner, S.note, { path: [...path, "note"] });
    c.text(it.tag, x + 10, y + 10 + a + b, inner, S.tag, { path: [...path, "tag"], tone: "soft" });
  };
  const cardH = (it: DItem, w: number) => 16 + heightOf(it.label, w - 20, S.body) + (it.note ? 1 + heightOf(it.note, w - 20, S.note) : 0) + (it.tag ? 2 + heightOf(it.tag, w - 20, S.tag) : 0);
  let seen = 0;
  const base = gs.map((g) => { const s = seen; seen += g.items?.length ?? 0; return s; });
  if (cw - gap >= 116) {
    const w = cw - gap, headH = Math.max(...gs.map((g) => heightOf(g.label, w - 48, S.name) + (g.note ? heightOf(g.note, w - 20, S.note) : 0))) + 18;
    const H = headH + Math.max(...gs.map((g) => (g.items ?? []).reduce((s, it) => s + cardH(it, w - 16) + 8, 0))) + 10;
    gs.forEach((g, i) => {
      const x = i * cw, on = hot(i);
      c.z(0).box(x, 0, w, H, { fill: on && flow ? "tint" : "fill2", stroke: on ? "accent" : "rule", r: 6 });
      const lh = c.text(g.label, x + 10, 9, w - 48, S.name, { path: ["groups", i, "label"], tone: on ? "accent" : "ink" });
      c.text(flow ? String(i + 1).padStart(2, "0") : String(g.items?.length ?? 0), x + w - 36, 10.5, 26, S.tag, { align: "right", tone: "soft" });
      c.text(g.note, x + 10, 9 + lh, w - 20, S.note, { path: ["groups", i, "note"] });
      c.z(0).line(x + 10, headH - 4, x + w - 10, headH - 4, { tone: on ? "accent" : "rule" });
      let y = headH + 4;
      g.items?.forEach((it, k) => { card(it, ["groups", i, "items", k], x + 8, y, w - 16, hotItem(base[i] + k)); y += cardH(it, w - 16) + 8; });
      if (flow && i < n - 1) c.z(1).wire([[x + w + 3, 24], [x + cw - 3, 24]], { tone: hot(i + 1) ? "accent" : "line" });
    });
    return;
  }
  let y = 0;
  gs.forEach((g, i) => {
    const on = hot(i), top = y, w = (c.w - 28) / 2;
    y += 10;
    const lh = c.text(g.label, 12, y, c.w - 60, S.name, { path: ["groups", i, "label"], tone: on ? "accent" : "ink" });
    c.text(flow ? String(i + 1).padStart(2, "0") : String(g.items?.length ?? 0), c.w - 42, y + 1.5, 30, S.tag, { align: "right", tone: "soft" });
    y += lh;
    y += c.text(g.note, 12, y, c.w - 24, S.note, { path: ["groups", i, "note"] }) + 8;
    const its = g.items ?? [];
    for (let k = 0; k < its.length; k += 2) {
      const solo = k + 1 >= its.length, cwid = solo ? c.w - 20 : w, h = Math.max(cardH(its[k], cwid), solo ? 0 : cardH(its[k + 1], w));
      card(its[k], ["groups", i, "items", k], 10, y, cwid, hotItem(base[i] + k), h);
      if (!solo) card(its[k + 1], ["groups", i, "items", k + 1], 18 + w, y, w, hotItem(base[i] + k + 1), h);
      y += h + 8;
    }
    y += 2;
    c.z(-1).box(0.5, top + 0.5, c.w - 1, y - top, { fill: on && flow ? "tint" : "fill2", stroke: on ? "accent" : "rule", r: 6 });
    if (flow && i < n - 1) { c.z(1).wire([[c.w / 2, y + 2], [c.w / 2, y + 21]], { tone: hot(i + 1) ? "accent" : "line" }); y += 23; } else y += 11;
  });
  c.grow(y - 8);
}
