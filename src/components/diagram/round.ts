// v49.293 / D466：圆形的图（循环、韦恩、雷达、极坐标）
import { seriesTones } from "./axes";
import { S, clamp, focusOf, heightOf, show, widthOf, wrap, type Canvas, type Pt, type TextStyle, type Tone } from "./scene";

export function drawRound(c: Canvas) {
  if (c.b.kind === "loop") return loop(c);
  if (c.b.kind === "venn") return venn(c);
  return spokes(c, c.b.kind === "polar");
}

function loop(c: Canvas) {
  const items = c.b.items!, n = items.length, hot = focusOf(items);
  const W = Math.min(c.w, c.wide ? 640 : 460);
  const bw = clamp(Math.max(...items.map((i) => Math.max(widthOf(i.label, S.name), Math.min(widthOf(i.note ?? "", S.note), 120)))) + 22, 84, Math.min(150, W * 0.33));
  const hs = items.map((i) => heightOf(i.label, bw - 16, S.name) + (i.note ? 1 + heightOf(i.note, bw - 16, S.note) : 0) + 16);
  const bh = Math.max(...hs), rx = (W - bw) / 2 - 2, ry = Math.max(rx * 0.86, (n * (bh + 18)) / 4.2, n === 3 ? 0 : bh + 46);
  const cx = c.w / 2, cy = ry + bh / 2 + 2;
  const at = items.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return { a, x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }; });
  const inside = (p: Pt, i: number, g: number) => Math.abs(p[0] - at[i].x) < bw / 2 + g && Math.abs(p[1] - at[i].y) < hs[i] / 2 + g;
  items.forEach((_, i) => {
    const j = (i + 1) % n, a0 = at[i].a, a1 = at[i].a + (2 * Math.PI) / n, pt = (a: number): Pt => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
    let s = a0, e = a1;
    while (s < a1 && inside(pt(s), i, 5)) s += 0.01;
    while (e > s && inside(pt(e), j, 4)) e -= 0.01;
    if (e - s < 0.05) return;
    const p = pt(s), q = pt(e), back = pt(e - 0.045), tone: Tone = hot(i) && hot(j) ? "accent" : "line";
    c.z(0).path(`M${p[0]} ${p[1]}A${rx} ${ry} 0 0 1 ${back[0]} ${back[1]}`, { stroke: tone, sw: 1.3 });
    c.head(q, back, "arrow", tone);
  });
  items.forEach((it, i) => {
    const { x, y } = at[i], on = hot(i), h = hs[i];
    c.z(1).box(x - bw / 2, y - h / 2, bw, h, { fill: on ? "tint" : "paper", stroke: on ? "accent" : "line", sw: on ? 1.3 : 1 });
    const lh = c.text(it.label, x - bw / 2 + 8, y - h / 2 + 8, bw - 16, S.name, { align: "center", path: ["items", i, "label"], tone: on ? "accent" : "ink" });
    c.text(it.note, x - bw / 2 + 8, y - h / 2 + 9 + lh, bw - 16, S.note, { align: "center", path: ["items", i, "note"] });
  });
  if (c.b.center) {
    const w = Math.min(rx * 2 - bw - 24, widthOf(c.b.center, S.name) + 28);
    if (w > 50) { const h = heightOf(c.b.center, w - 20, S.name); c.z(1).box(cx - w / 2, cy - h / 2 - 10, w, h + 20, { fill: "ink", stroke: "none" }); c.text(c.b.center, cx - w / 2 + 10, cy - h / 2, w - 20, S.name, { align: "center", path: ["center"], tone: "paper" }); }
  }
  c.grow(cy + ry + bh / 2 + 2);
}

function venn(c: Canvas) {
  const sets = c.b.items!, three = sets.length === 3, W = Math.min(c.w, c.wide ? 560 : 440);
  const r = three ? W * 0.29 : W * 0.31, d = three ? r * 1.08 : r * 1.2, cx = c.w / 2;
  const at: Pt[] = three ? [[cx, r + 1], [cx - d / 2, r + 1 + d * 0.866], [cx + d / 2, r + 1 + d * 0.866]] : [[cx - d / 2, r + 1], [cx + d / 2, r + 1]];
  sets.forEach((s, i) => { c.z(0).dot(at[i][0], at[i][1], r, { fill: s.key ? "accent" : (["ink", "c1", "c2"] as Tone[])[i], op: s.key ? 0.14 : 0.07 }); c.z(2).dot(at[i][0], at[i][1], r, { fill: "none", stroke: s.key ? "accent" : "line", sw: 1.2 }); });
  const mid: Pt = [at.reduce((s, p) => s + p[0], 0) / at.length, at.reduce((s, p) => s + p[1], 0) / at.length];
  const block = (label: string, note: string | undefined, x: number, y: number, w: number, path: (string | number)[], tone: Tone, st: TextStyle = S.name) => {
    const h = heightOf(label, w, st) + (note ? heightOf(note, w, S.note) : 0);
    const a = c.text(label, x - w / 2, y - h / 2, w, st, { align: "center", path: [...path, "label"], tone });
    c.text(note, x - w / 2, y - h / 2 + a, w, S.note, { align: "center", path: [...path, "note"], tone: tone === "paper" || tone === "on" ? tone : undefined });
  };
  sets.forEach((s, i) => {
    const [x, y] = at[i], k = three ? 0.34 : 0.28, dx = x - mid[0], dy = y - mid[1], L = Math.hypot(dx, dy) || 1;
    block(s.label, s.note, x + (dx / L) * r * k, y + (dy / L) * r * k, r * (three ? 1.05 : 0.98), ["items", i], s.key ? "accent" : "ink");
  });
  const rest: { n: number; i: number }[] = [];
  (c.b.overlaps ?? []).forEach((o, i) => {
    const all = o.of.length === 3 || !three;
    let p: Pt = mid, w = three ? r * 0.62 : (2 * r - d) * 0.82;
    if (!all) { const [a, b] = o.of.map((k) => at[k]); const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; const L = Math.hypot(m[0] - mid[0], m[1] - mid[1]) || 1; p = [m[0] + ((m[0] - mid[0]) / L) * r * 0.36, m[1] + ((m[1] - mid[1]) / L) * r * 0.36]; w = r * 0.46; }
    const h = heightOf(o.label, w, S.name) + (o.note ? heightOf(o.note, w, S.note) : 0);
    if (all || o.key) {
      // 中心重叠区：圆弧三角 / 透镜
      if (!three) { const y = Math.sqrt(r * r - (d / 2) ** 2); c.z(1).path(`M${cx} ${at[0][1] - y}A${r} ${r} 0 0 1 ${cx} ${at[0][1] + y}A${r} ${r} 0 0 1 ${cx} ${at[0][1] - y}Z`, { fill: "accent", op: 0.16 }); }
      else if (all) {
        const hit = (a: Pt, b: Pt, third: Pt): Pt => { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dd = Math.hypot(a[0] - b[0], a[1] - b[1]), hh = Math.sqrt(r * r - (dd / 2) ** 2), ux = -(b[1] - a[1]) / dd, uy = (b[0] - a[0]) / dd; const p1: Pt = [mx + ux * hh, my + uy * hh], p2: Pt = [mx - ux * hh, my - uy * hh]; return Math.hypot(p1[0] - third[0], p1[1] - third[1]) < Math.hypot(p2[0] - third[0], p2[1] - third[1]) ? p1 : p2; };
        const A = hit(at[0], at[1], at[2]), B = hit(at[1], at[2], at[0]), C = hit(at[2], at[0], at[1]);
        c.z(1).path(`M${A[0]} ${A[1]}A${r} ${r} 0 0 1 ${C[0]} ${C[1]}A${r} ${r} 0 0 1 ${B[0]} ${B[1]}A${r} ${r} 0 0 1 ${A[0]} ${A[1]}Z`, { fill: "accent", op: 0.9 });
      }
    }
    if (h > (all ? r * 0.72 : r * 0.42) || wrap(o.label, w, S.name).length > 2) { rest.push({ n: rest.length + 1, i }); c.z(3).dot(p[0], p[1], 10, { fill: "paper", stroke: "accent", sw: 1.2 }); c.text(String(rest.length), p[0] - 10, p[1] - 7.5, 20, S.tag, { align: "center", tone: "accent" }); }
    else block(o.label, o.note, p[0], p[1], w, ["overlaps", i], three && all ? "on" : "accent");
  });
  let y = Math.max(...at.map((p) => p[1])) + r + 4;
  // 区域太小写不下的，编号后写在下面
  rest.forEach(({ n, i }) => {
    const o = c.b.overlaps![i];
    y += 8;
    c.z(3).dot(cx - W / 2 + 10, y + 9, 9, { fill: "paper", stroke: "accent", sw: 1.2 }); c.text(String(n), cx - W / 2, y + 1.5, 20, S.tag, { align: "center", tone: "accent" });
    const h = c.text(o.label, cx - W / 2 + 28, y, W - 28, S.name, { path: ["overlaps", i, "label"] });
    y += h + c.text(o.note, cx - W / 2 + 28, y + h, W - 28, S.note, { path: ["overlaps", i, "note"] });
  });
  c.grow(y);
}

function spokes(c: Canvas, polar: boolean) {
  const { labels = [], series = [] } = c.b, n = labels.length, tones = seriesTones(c);
  const side = clamp(Math.max(...labels.map((l) => widthOf(l, S.name))) + 4, 40, c.w * 0.24), R = Math.min((c.w - side * 2 - 24) / 2, c.wide ? 170 : 125), max0 = Math.max(...series.flatMap((s) => s.values)) || 1;
  const p10 = 10 ** Math.floor(Math.log10(max0)), max = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((k) => k * p10).find((k) => k >= max0 - 1e-9) ?? max0;
  const cx = c.w / 2, cy = R + 50, pt = (i: number, v: number): Pt => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + Math.cos(a) * R * (v / max), cy + Math.sin(a) * R * (v / max)]; };
  const poly = (f: (i: number) => number) => labels.map((_, i) => { const p = pt(i, f(i)); return `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`; }).join("") + "Z";
  [0.25, 0.5, 0.75, 1].forEach((k) => (polar ? c.z(0).dot(cx, cy, R * k, { fill: "none", stroke: "rule", sw: 1 }) : c.z(0).path(poly(() => max * k), { stroke: "rule" })));
  labels.forEach((_, i) => c.z(0).line(cx, cy, ...pt(i, max), { tone: "rule" }));
  if (c.b.unit) c.text(c.b.unit, 0, 0, c.w, S.axis, { path: ["unit"] });
  const best = polar ? series[0].values.indexOf(Math.max(...series[0].values)) : -1;
  if (polar) series[0].values.forEach((v, i) => { const [x, y] = pt(i, v), tone: Tone = i === best ? "accent" : "line"; c.z(1).line(cx, cy, x, y, { tone, sw: i === best ? 3 : 2.2 }); c.z(2).dot(x, y, 4.5, { fill: "paper", stroke: tone, sw: 1.8 }); });
  else [...series.keys()].sort((a) => (tones[a] === "accent" ? 1 : -1)).forEach((k) => {
    const s = series[k], lead = tones[k] === "accent";
    c.z(1).path(poly((i) => Math.max(0, s.values[i])), { fill: tones[k], op: lead ? 0.16 : 0.07 });
    c.z(2).path(poly((i) => Math.max(0, s.values[i])), { stroke: tones[k], sw: lead ? 2 : 1.3 });
    s.values.forEach((v, i) => { const [x, y] = pt(i, Math.max(0, v)); c.z(3).dot(x, y, lead ? 3.2 : 2.2, { fill: tones[k], tip: `${s.name ? s.name + " · " : ""}${labels[i]}：${v}${c.b.unit ?? ""}` }); });
  });
  let bottom = cy + R;
  labels.forEach((l, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n, ux = Math.cos(a), uy = Math.sin(a), px = cx + ux * (R + 10), py = cy + uy * (R + 10);
    const val = series.length === 1 ? show(series[0].values[i]) : undefined;
    const w = Math.abs(ux) < 0.3 ? 120 : Math.min(side + 6, ux > 0 ? c.w - px : px), h = heightOf(l, w, S.name) + (val ? S.tag.lh : 0);
    const x = Math.abs(ux) < 0.3 ? px - w / 2 : ux > 0 ? px : px - w, y = py - h / 2 + uy * (h / 2);
    const align = Math.abs(ux) < 0.3 ? "center" as const : ux > 0 ? "left" as const : "right" as const;
    const lh = c.text(l, x, y, w, S.name, { align, path: ["labels", i], tone: i === best ? "accent" : "ink" });
    c.text(val, x, y + lh, w, S.tag, { align, path: ["series", 0, "values", i], tone: i === best ? "accent" : "muted" });
    bottom = Math.max(bottom, y + h);
  });
  if (series.length > 1) series.forEach((s, i) => c.scene.legend.push({ tone: tones[i], label: s.name }));
  c.grow(bottom + 4);
}
