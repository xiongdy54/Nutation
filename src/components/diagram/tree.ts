// v49.293 / D466：层级类图（层级图、组织图、鱼骨图、包含关系）
import type { DTree } from "../../lib/genui/diagram";
import type { FieldPath } from "../../lib/genui/fields";
import { S, clamp, heightOf, widthOf, type Canvas, type Pt } from "./scene";

interface N { t: DTree; path: FieldPath; d: number; kids: N[]; w: number; h: number; x: number; y: number }
const build = (t: DTree, path: FieldPath, d: number): N => ({ t, path, d, w: 0, h: 0, x: 0, y: 0, kids: (t.children ?? []).map((k, i) => build(k, [...path, "children", i], d + 1)) });
const flat = (n: N): N[] => [n, ...n.kids.flatMap(flat)];

export function drawTree(c: Canvas) {
  if (c.b.kind === "fishbone") return fishbone(c);
  const root = build(c.b.root!, ["root"], 0);
  if (c.b.kind === "nested") { nested(c, root, 0, 0, c.w); return; }
  hierarchy(c, root, c.b.kind === "org");
}

function hierarchy(c: Canvas, root: N, org: boolean) {
  const all = flat(root);
  const keys = all.filter((n) => n.t.key).slice(0, 2);
  const hot = (n: N) => keys.includes(n);
  const size = (n: N, w: number) => { n.w = w; n.h = Math.max(32, heightOf(n.t.label, w - 20, S.name) + (n.t.note ? 1 + heightOf(n.t.note, w - 20, S.note) : 0) + (n.t.tag ? S.tag.lh : 0) + 14); };
  const paint = (n: N) => {
    const on = hot(n), { x, y, w, h } = n;
    c.z(2).box(x, y, w, h, { fill: on ? "tint" : n.d === 0 || n.d > 1 ? "fill" : "paper", stroke: on ? "accent" : n.d > 1 ? "soft" : "line", sw: on ? 1.3 : 1 });
    let ty = y + 7;
    ty += c.text(n.t.tag, x + 10, ty, w - 20, S.tag, { align: "center", path: [...n.path, "tag"], tone: "soft", max: 1 });
    ty += c.text(n.t.label, x + 10, ty, w - 20, S.name, { align: "center", path: [...n.path, "label"], tone: on ? "accent" : "ink" }) + 1;
    c.text(n.t.note, x + 10, ty, w - 20, S.note, { align: "center", path: [...n.path, "note"] });
  };
  // 上下树：每个叶子占一格；放不下（格子窄于 82）就改用缩进树
  const leaves = (n: N): number => (n.kids.length ? n.kids.reduce((s, k) => s + leaves(k), 0) : 1);
  const depth = Math.max(...all.map((n) => n.d)) + 1;
  const gap = 12, slot = (c.w + gap) / leaves(root);
  // 最后一层竖着摞在父节点下，能省一大半宽度
  const stackable = depth >= 3 && all.every((n) => n.kids.length === 0 || n.kids.every((k) => !k.kids.length) || n.kids.every((k) => k.kids.length) || n === root);
  const cols = stackable ? root.kids.length : 0;
  if (slot - gap >= 82 || (stackable && (c.w + gap) / cols - gap >= 96)) {
    const stack = !(slot - gap >= 82);
    const unit = stack ? (c.w + gap) / cols : slot;
    const natural = Math.max(...all.map((n) => Math.max(widthOf(n.t.label, S.name), Math.min(130, widthOf(n.t.note ?? "", S.note))) + 24));
    const w = Math.floor(clamp(natural, 82, Math.min(unit - gap, 176)));
    const rowH: number[] = [];
    let at = 0;
    const place = (n: N, x0: number, y0: number): number => {
      size(n, n === root ? Math.max(w, Math.min(natural, c.w)) : w);
      if (stack && n.d === 1) {
        n.x = x0 + (unit - gap - w) / 2; n.y = y0;
        let y = y0;
        const down = (k: N, indent: number) => { size(k, w - indent); k.x = n.x + indent; k.y = y; y += k.h + 8; k.kids.forEach((g) => down(g, Math.min(indent + 12, 28))); };
        y = y0 + rowH[1] + 14;
        n.kids.forEach((k) => down(k, 14));
        at = Math.max(at, y);
        return unit;
      }
      if (!n.kids.length) { n.x = x0 + (unit - gap - n.w) / 2; n.y = y0; at = Math.max(at, y0 + n.h); return unit; }
      let x = x0;
      const next = y0 + rowH[n.d] + 40;
      n.kids.forEach((k) => { x += place(k, x, next); });
      const a = n.kids[0], b = n.kids[n.kids.length - 1];
      n.x = (a.x + b.x + b.w) / 2 - n.w / 2;
      n.y = y0;
      return x - x0;
    };
    all.forEach((n) => { size(n, n === root ? Math.max(w, Math.min(natural, c.w)) : w); rowH[n.d] = Math.max(rowH[n.d] ?? 0, n.h); });
    const total = (stack ? cols : leaves(root)) * unit - gap;
    place(root, (c.w - total) / 2, 0);
    all.forEach((n) => {
      if (stack && n.d >= 1) {
        n.kids.forEach((k) => c.z(1).wire([[n.x + 6, n.y + n.h], [n.x + 6, k.y + k.h / 2], [k.x, k.y + k.h / 2]], { head: "none", tone: "line", r: 5 }));
        return;
      }
      if (!n.kids.length) return;
      const px = n.x + n.w / 2, y0 = n.y + n.h, mid = n.y + rowH[n.d] + 20;
      n.kids.forEach((k) => {
        const kx = k.x + k.w / 2;
        c.z(1).wire(Math.abs(kx - px) < 0.8 ? [[px, y0], [px, k.y]] : [[px, y0], [px, mid], [kx, mid], [kx, k.y]], { head: "none", r: org ? 3 : 8, tone: hot(k) ? "accent" : "line" });
      });
    });
    all.forEach(paint);
    c.grow(at + 2);
    return;
  }
  // 缩进树
  let y = 0;
  const step = 22;
  const walk = (n: N) => {
    const x = n.d * step;
    size(n, Math.min(c.w - x, Math.max(widthOf(n.t.label, S.name) + 24, Math.min(widthOf(n.t.note ?? "", S.note) + 24, 280), 96)));
    n.x = x; n.y = y;
    y += n.h + 9;
    n.kids.forEach(walk);
    n.kids.forEach((k) => c.z(1).wire([[x + 10, n.y + n.h], [x + 10, k.y + k.h / 2], [k.x, k.y + k.h / 2]], { head: "none", tone: hot(k) ? "accent" : "line", r: 6 }));
  };
  walk(root);
  all.forEach(paint);
  c.grow(y);
}

/** 包含关系：由外到内；同级并排，放不下就换行，同一行取齐 */
function nestRows(n: N, w: number): { cols: number; kw: number; head: number; hs: number[]; h: number } {
  const inner = w - 24;
  const head = 10 + heightOf(n.t.label, inner, S.name) + (n.t.note ? 1 + heightOf(n.t.note, inner, S.note) : 0);
  if (!n.kids.length) return { cols: 0, kw: 0, head, hs: [], h: head + 10 };
  const deep = n.kids.some((k) => k.kids.length);
  const want = Math.max(...n.kids.map((k) => Math.max(widthOf(k.t.label, S.name), Math.min(widthOf(k.t.note ?? "", S.note), 130)) + 26), deep ? 170 : 84);
  const cols = clamp(Math.floor((inner + 10) / (want + 10)), 1, n.kids.length);
  const kw = (inner - (cols - 1) * 10) / cols;
  const hs: number[] = [];
  for (let i = 0; i < n.kids.length; i += cols) hs.push(Math.max(...n.kids.slice(i, i + cols).map((k) => nestRows(k, kw).h)));
  return { cols, kw, head, hs, h: head + 9 + hs.reduce((s, h) => s + h + 10, 0) + 2 };
}
function nested(c: Canvas, n: N, x: number, y: number, w: number, h?: number) {
  const on = !!n.t.key, m = nestRows(n, w);
  c.z(n.d).box(x + 0.5, y, w - 1, h ?? m.h, { fill: on ? "tint" : n.d % 2 ? "paper" : "fill2", stroke: on ? "accent" : n.d ? "line" : "soft", r: 6, sw: on ? 1.3 : 1 });
  const lh = c.text(n.t.label, x + 12, y + 10, w - 24, S.name, { path: [...n.path, "label"], tone: on ? "accent" : "ink" });
  c.text(n.t.note, x + 12, y + 11 + lh, w - 24, S.note, { path: [...n.path, "note"] });
  let ky = y + m.head + 9;
  m.hs.forEach((rh, r) => {
    n.kids.slice(r * m.cols, (r + 1) * m.cols).forEach((k, j) => nested(c, k, x + 12 + j * (m.kw + 10), ky, m.kw, rh));
    ky += rh + 10;
  });
}

/** 鱼骨图。窄栏：主骨竖着走，分类左右交替；宽版：经典横向 */
function fishbone(c: Canvas) {
  const root = c.b.root!, cats = root.children!;
  const on = (k: { key?: boolean }) => !!k.key;
  if (c.wide && c.w >= 700) {
    const headW = Math.min(170, widthOf(root.label, S.name) + 28), W = c.w, slots = Math.ceil(cats.length / 2);
    const spine = W - headW, sw = (spine - 20) / slots;
    const catH = 30;
    const need = (k: DTree) => (k.children ?? []).reduce((s, r) => s + heightOf(r.label, sw * 0.62, S.note) + 10, 0) + 34;
    const up = Math.max(...cats.filter((_, i) => i % 2 === 0).map(need)), dn = Math.max(0, ...cats.filter((_, i) => i % 2).map(need));
    const Y = up + catH;
    c.z(1).wire([[0, Y], [spine, Y]], { tone: "ink", sw: 1.8 });
    const hh = Math.max(44, heightOf(root.label, headW - 24, S.name) + (root.note ? heightOf(root.note, headW - 24, S.note) : 0) + 18);
    c.z(2).box(spine, Y - hh / 2, headW, hh, { fill: "tint", stroke: "accent", sw: 1.3 });
    const th = heightOf(root.label, headW - 24, S.name) + (root.note ? heightOf(root.note, headW - 24, S.note) : 0);
    const a = c.text(root.label, spine + 12, Y - th / 2, headW - 24, S.name, { align: "center", path: ["root", "label"], tone: "accent" });
    c.text(root.note, spine + 12, Y - th / 2 + a, headW - 24, S.note, { align: "center", path: ["root", "note"] });
    cats.forEach((k, i) => {
      const top = i % 2 === 0, s = top ? -1 : 1, joint = 20 + (Math.floor(i / 2) + 1) * sw - 14 - (top ? 0 : sw * 0.18);
      const len = top ? up : dn, lean = Math.min(sw * 0.3, len * 0.55), tx = joint - lean, ty = Y + s * len;
      const tone = on(k) ? "accent" : "line";
      c.z(1).path(`M${tx} ${ty}L${joint} ${Y}`, { stroke: tone, sw: 1.4 });
      const w = Math.min(sw - 10, widthOf(k.label, S.name) + 22);
      c.z(2).box(tx - w / 2, top ? ty - catH + 2 : ty, w, catH - 2, { fill: on(k) ? "tint" : "paper", stroke: tone });
      c.text(k.label, tx - w / 2 + 6, (top ? ty - catH + 2 : ty) + 5, w - 12, S.name, { align: "center", path: ["root", "children", i, "label"], tone: on(k) ? "accent" : "ink", max: 1 });
      const list = k.children ?? [];
      let y = top ? ty + 12 : Y + 18;
      list.forEach((r, j) => {
        const rw = sw * 0.62, h = heightOf(r.label, rw, S.note);
        const ly = y + h + 1, px = tx + ((ly - ty) / (Y - ty)) * lean;
        c.text(r.label, px - 8 - rw, y, rw, S.note, { align: "right", path: ["root", "children", i, "children", j, "label"], tone: on(r) ? "accent" : "muted" });
        c.z(1).line(px - 8 - Math.min(rw, widthOf(r.label, S.note)), ly, px, ly, { tone: on(r) ? "accent" : "soft" });
        y += h + 10;
      });
    });
    c.grow(Y + dn + catH + 4);
    return;
  }
  const X = Math.round(c.w / 2), side = X - 26;
  const th = heightOf(root.label, c.w * 0.6, S.name) + (root.note ? heightOf(root.note, c.w * 0.6, S.note) : 0) + 18, tw = c.w * 0.6 + 24;
  c.z(2).box(X - tw / 2, 0, tw, th, { fill: "tint", stroke: "accent", sw: 1.3 });
  const a = c.text(root.label, X - tw / 2 + 12, 9, tw - 24, S.name, { align: "center", path: ["root", "label"], tone: "accent" });
  c.text(root.note, X - tw / 2 + 12, 9 + a, tw - 24, S.note, { align: "center", path: ["root", "note"] });
  const ends = [th + 34, th + 58];
  let bottom = th;
  cats.forEach((k, i) => {
    const s = ends[0] <= ends[1] ? 0 : 1, y = ends[s], tone = on(k) ? "accent" : "line";
    const x = s ? X + 26 : 0;
    const w = Math.min(side - 4, widthOf(k.label, S.name) + 24), bx = s ? x + 4 : x + side - 4 - w;
    const h = heightOf(k.label, w - 16, S.name) + 10;
    c.z(2).box(bx, y, w, h, { fill: on(k) ? "tint" : "paper", stroke: tone });
    c.text(k.label, bx + 8, y + 5, w - 16, S.name, { align: "center", path: ["root", "children", i, "label"], tone: on(k) ? "accent" : "ink" });
    // 斜骨指向结果
    c.z(1).path(`M${s ? bx : bx + w} ${y + h / 2}L${X} ${y + h / 2 - 22}`, { stroke: tone, sw: 1.4 });
    let ry = y + h + 6;
    (k.children ?? []).forEach((r, j) => {
      const rw = side - 14;
      ry += c.text(r.label, s ? bx + 10 : 0, ry, rw, S.note, { align: s ? "left" : "right", path: ["root", "children", i, "children", j, "label"], tone: on(r) ? "accent" : "muted" }) + 5;
    });
    if (k.children?.length) { const lx = s ? bx + 3 : bx + w - 3; c.z(1).line(lx, y + h, lx, ry - 5, { tone: "rule" }); }
    ends[s] = ry + 14;
    ends[1 - s] = Math.max(ends[1 - s], y + h + 6);
    bottom = Math.max(bottom, y + h / 2);
  });
  c.z(1).wire([[X, Math.max(...ends) - 8], [X, th]] as Pt[], { tone: "ink", sw: 1.8 });
  c.grow(Math.max(...ends));
}
