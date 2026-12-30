// v49.293 / D466：分层布局。方框按先后分行，连线直角绕行。规则：
//   连线不从别的方框后面穿过（跨行的线在中间行占一个位置）；同一条横道里的线各走各的；标签在线旁，从不压线。
// 横向排布时由调用方交换宽高（cross＝同一行内的方向，main＝先后方向）。
import type { Pt } from "./scene";

export interface LNode { id: string; w: number; h: number; band?: number; fixed?: number; diamond?: boolean }
export interface LEdge { from: string; to: string; lw?: number; lh?: number }
export interface LOptions {
  width: number;
  gap?: number;
  channel?: number;
  /** 容器：第 i 个分区上下各留多少 */
  bands?: { top: number; bottom: number }[];
  /** 标签相对连线：右侧（竖排）或上方（横排） */
  labelSide?: "right" | "above";
  /** 指定行号（泳道、分支图） */
  ranks?: Map<string, number>;
  pad?: number;
  /** 一行最多几个；缺省按宽度算 */
  capacity?: number;
}
export interface LRoute { pts: Pt[]; label?: { x: number; y: number; w: number; h: number } }
export interface LResult { pos: Map<string, { x: number; y: number }>; routes: (LRoute | null)[]; width: number; height: number; bands: { y0: number; y1: number }[]; perRank: number }

interface V { id: number; node?: LNode; w: number; h: number; rank: number; x: number; port: number; edge?: number; label?: boolean }
interface Seg { a: V; b: V; edge: number }

/** 先后次序：去掉成环的连线后取最长路 */
export function rankNodes(ids: string[], edges: { from: string; to: string }[]): { rank: Map<string, number>; reversed: Set<number> } {
  const out = new Map<string, number[]>(ids.map((i) => [i, []]));
  edges.forEach((e, i) => { if (e.from !== e.to) out.get(e.from)?.push(i); });
  const mark = new Map<string, 1 | 2>(), reversed = new Set<number>(), order: string[] = [];
  const visit = (id: string) => {
    mark.set(id, 1);
    for (const i of out.get(id) ?? []) {
      const s = mark.get(edges[i].to);
      if (s === 1) reversed.add(i);
      else if (!s) visit(edges[i].to);
    }
    mark.set(id, 2);
    order.unshift(id);
  };
  const into = new Set(edges.filter((e) => e.from !== e.to).map((e) => e.to));
  [...ids.filter((i) => !into.has(i)), ...ids].forEach((i) => { if (!mark.has(i)) visit(i); });
  const rank = new Map<string, number>(ids.map((i) => [i, 0]));
  const dir = edges.map((e, i) => (reversed.has(i) ? { from: e.to, to: e.from } : e));
  for (const id of order) for (const e of dir) if (e.from === id && e.to !== id) rank.set(e.to, Math.max(rank.get(e.to)!, rank.get(id)! + 1));
  // 没有来源的节点靠近它的下一步
  for (const id of ids) if (!dir.some((e) => e.to === id && e.from !== id)) {
    const next = dir.filter((e) => e.from === id && e.to !== id).map((e) => rank.get(e.to)!);
    if (next.length) rank.set(id, Math.min(...next) - 1);
  }
  return { rank, reversed };
}

/** 在保持先后与最小间距的前提下，尽量贴近期望位置（保序回归） */
function settle(vs: V[], want: number[], weight: number[], sep: (a: V, b: V) => number, lo: number, hi: number) {
  const off: number[] = [0];
  for (let i = 1; i < vs.length; i++) off.push(off[i - 1] + sep(vs[i - 1], vs[i]));
  const blocks: { sum: number; w: number; n: number }[] = [];
  want.forEach((v, i) => {
    let b = { sum: (v - off[i]) * weight[i], w: weight[i], n: 1 };
    while (blocks.length && blocks[blocks.length - 1].sum / blocks[blocks.length - 1].w > b.sum / b.w) {
      const p = blocks.pop()!;
      b = { sum: p.sum + b.sum, w: p.w + b.w, n: p.n + b.n };
    }
    blocks.push(b);
  });
  let i = 0;
  const last = vs.length - 1;
  const min = lo + vs[0].w / 2, max = hi - vs[last].w / 2 - off[last];
  for (const b of blocks) for (let k = 0; k < b.n; k++, i++) vs[i].x = Math.min(Math.max(b.sum / b.w, min), Math.max(max, min)) + off[i];
}

export function layered(nodes: LNode[], edges: LEdge[], o: LOptions): LResult {
  const gap = o.gap ?? 20, channel = o.channel ?? 34, pad = o.pad ?? 0;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const labelled = edges.some((e) => e.lw);
  const step = labelled ? 2 : 1;
  const base = rankNodes(nodes.map((n) => n.id), edges);
  const { reversed } = base;
  let rank = new Map<string, number>();
  if (o.ranks) {
    o.ranks.forEach((r, id) => rank.set(id, r * step));
    reversed.clear();
    edges.forEach((e, i) => { if (rank.get(e.from)! > rank.get(e.to)!) reversed.add(i); });
  } else {
    // 一行放不下的往后挪；分区（容器）各占连续的几行
    const cap = (w: number) => o.capacity ?? Math.max(1, Math.floor((o.width - pad * 2 + gap) / (w + gap)));
    const used = new Map<number, number>();
    const start: number[] = [];
    const bandOf = (n: LNode) => n.band ?? 0;
    const count = Math.max(0, ...nodes.map(bandOf)) + 1;
    let floor = 0;
    for (let b = 0; b < count; b++) {
      start[b] = floor;
      const mine = nodes.filter((n) => bandOf(n) === b).sort((x, y) => base.rank.get(x.id)! - base.rank.get(y.id)!);
      const low = Math.min(...mine.map((n) => base.rank.get(n.id)!));
      let top = floor - 1;
      for (const n of mine) {
        const before = edges.flatMap((e, i) => { const [f, t] = reversed.has(i) ? [e.to, e.from] : [e.from, e.to]; return t === n.id && f !== n.id && bandOf(byId.get(f)!) === b && rank.has(f) ? [rank.get(f)! + 1] : []; });
        let r = Math.max(floor, before.length ? Math.max(...before) : floor + (count > 1 ? 0 : base.rank.get(n.id)! - low));
        while ((used.get(r) ?? 0) >= cap(n.w)) r++;
        used.set(r, (used.get(r) ?? 0) + 1);
        rank.set(n.id, r);
        top = Math.max(top, r);
      }
      floor = top + 1;
    }
    // 分区次序可能让个别连线掉头
    reversed.clear();
    edges.forEach((e, i) => { if (rank.get(e.from)! > rank.get(e.to)!) reversed.add(i); });
    // 去掉空行
    const live = [...new Set(rank.values())].sort((a, b) => a - b);
    rank = new Map([...rank].map(([id, r]) => [id, live.indexOf(r) * step]));
  }

  // ---------- 占位：每条跨行的线在经过的每一行各占一点宽度，标签占它自己的宽度 ----------
  const R = Math.max(0, ...rank.values()) + 1;
  const rows: V[][] = Array.from({ length: R }, () => []);
  let seq = 0;
  const vOf = new Map<string, V>();
  for (const n of nodes) { const v: V = { id: seq++, node: n, w: n.w, h: n.h, rank: rank.get(n.id)!, x: 0, port: 0 }; vOf.set(n.id, v); rows[v.rank].push(v); }
  const segs: Seg[] = [];
  const chains: (V[] | null)[] = edges.map((e, i) => {
    if (e.from === e.to) return null;
    const [f, t] = reversed.has(i) ? [e.to, e.from] : [e.from, e.to];
    const a = vOf.get(f)!, b = vOf.get(t)!;
    if (a.rank === b.rank) return null;
    const chain = [a];
    for (let r = a.rank + 1; r < b.rank; r++) {
      const label = !!e.lw && r === (reversed.has(i) ? b.rank - 1 : a.rank + 1);
      const above = o.labelSide === "above";
      const w = label ? (above ? e.lh! + 8 : e.lw! + 12) : 8;
      const v: V = { id: seq++, w, h: label ? (above ? e.lw! + 12 : e.lh!) : 0, rank: r, x: 0, port: label ? (above ? w / 2 - 2 : -w / 2 + 3) : 0, edge: i, label };
      rows[r].push(v);
      chain.push(v);
    }
    chain.push(b);
    for (let k = 1; k < chain.length; k++) segs.push({ a: chain[k - 1], b: chain[k], edge: i });
    return chain;
  });
  const up = new Map<number, V[]>(), down = new Map<number, V[]>();
  segs.forEach((s) => { down.set(s.a.id, [...(down.get(s.a.id) ?? []), s.b]); up.set(s.b.id, [...(up.get(s.b.id) ?? []), s.a]); });

  // ---------- 同一行内的次序：反复按邻居的平均位置排，取交叉最少的一次 ----------
  const place = () => rows.forEach((row) => row.forEach((v, i) => { v.x = v.node?.fixed ?? i; }));
  const crossings = () => {
    let c = 0;
    for (let r = 0; r + 1 < R; r++) {
      const s = segs.filter((g) => g.a.rank === r).map((g) => [rows[r].indexOf(g.a), rows[r + 1].indexOf(g.b)]);
      for (let i = 0; i < s.length; i++) for (let j = i + 1; j < s.length; j++) if ((s[i][0] - s[j][0]) * (s[i][1] - s[j][1]) < 0) c++;
    }
    return c;
  };
  const fixed = nodes.some((n) => n.fixed !== undefined);
  if (fixed) {
    // 泳道：方框位置已定，经过的线排在相邻泳道之间
    rows.forEach((row) => row.forEach((v) => { if (v.node) v.x = v.node.fixed!; }));
    for (let it = 0; it < 6; it++) rows.forEach((row) => row.forEach((v) => {
      if (v.node) return;
      const near = [...(up.get(v.id) ?? []), ...(down.get(v.id) ?? [])];
      const want = near.reduce((s, n) => s + n.x, 0) / near.length;
      const hit = row.find((n) => n.node && Math.abs(n.x - want) < n.w / 2 + 6);
      const other = near.reduce((s, n) => s + n.x, 0) / near.length;
      v.x = hit ? hit.x + (other >= hit.x ? 1 : -1) * (hit.w / 2 + 8) : want;
    }));
    rows.forEach((row) => row.sort((a, b) => a.x - b.x));
  } else {
    place();
    let best = rows.map((r) => [...r]), bestC = crossings();
    for (let it = 0; it < 10 && bestC > 0; it++) {
      const downward = it % 2 === 0;
      for (let k = 1; k < R; k++) {
        const r = downward ? k : R - 1 - k;
        const near = downward ? up : down;
        const key = new Map(rows[r].map((v, i) => { const n = near.get(v.id) ?? []; return [v.id, n.length ? n.reduce((s, m) => s + rows[m.rank].indexOf(m), 0) / n.length / Math.max(1, rows[n[0].rank].length) : i / rows[r].length]; }));
        rows[r].sort((a, b) => key.get(a.id)! - key.get(b.id)!);
      }
      const c = crossings();
      if (c < bestC) { bestC = c; best = rows.map((r) => [...r]); }
    }
    best.forEach((r, i) => { rows[i] = r; });
  }

  // ---------- 横向位置 ----------
  const sep = (a: V, b: V) => (a.w + b.w) / 2 + (a.node && b.node ? gap : 12);
  const needs = rows.map((r) => r.reduce((s, v, i) => s + (i ? sep(r[i - 1], v) : v.w / 2), 0) + (r.length ? r[r.length - 1].w / 2 : 0));
  const width = Math.max(o.width, Math.max(0, ...needs) + pad * 2);
  rows.forEach((row) => { if (row.length) settle(row, row.map((v, i) => v.node?.fixed ?? (width * (i + 1)) / (row.length + 1)), row.map((v) => (v.node?.fixed !== undefined ? 1000 : 1)), sep, pad, width - pad); });
  for (let it = 0; it < 14; it++) {
    for (let k = 0; k < R; k++) {
      const r = it % 2 ? R - 1 - k : k;
      const row = rows[r];
      if (!row.length) continue;
      const want = row.map((v) => {
        if (v.node?.fixed !== undefined) return v.node.fixed;
        const near = it < 10 ? ((it % 2 ? down : up).get(v.id) ?? []) : [...(up.get(v.id) ?? []), ...(down.get(v.id) ?? [])];
        const all = near.length ? near : [...(up.get(v.id) ?? []), ...(down.get(v.id) ?? [])];
        return all.length ? all.reduce((s, n) => s + n.x + n.port, 0) / all.length - v.port : it < 10 ? v.x : width / 2;
      });
      settle(row, want, row.map((v) => (v.node?.fixed !== undefined ? 1000 : v.node ? 1 + 0.2 * ((up.get(v.id)?.length ?? 0) + (down.get(v.id)?.length ?? 0)) : 2)), sep, pad, width - pad);
    }
  }

  // 整体居中
  if (!fixed && nodes.length) {
    const vs = [...vOf.values()], all = rows.flat();
    const mid = (Math.min(...vs.map((v) => v.x - v.w / 2)) + Math.max(...vs.map((v) => v.x + v.w / 2))) / 2;
    const lo = Math.min(...all.map((v) => v.x - v.w / 2)), hi = Math.max(...all.map((v) => v.x + v.w / 2));
    const shift = Math.min(Math.max(width / 2 - mid, pad - lo), Math.max(width - pad - hi, pad - lo));
    all.forEach((v) => { v.x += shift; });
  }

  // ---------- 接点：能与对面拉直就拉直，否则在边上均匀分开；同一条边上至少隔 12 ----------
  const inP = new Map<Seg, number>(), outP = new Map<Seg, number>(), side = new Map<Seg, number>();
  const outOf = new Map<V, Seg[]>(), into = new Map<V, Seg[]>();
  segs.forEach((s) => { outOf.set(s.a, [...(outOf.get(s.a) ?? []), s]); into.set(s.b, [...(into.get(s.b) ?? []), s]); });
  const ports = (v: V, list: Seg[], aim: (s: Seg) => number, set: Map<Seg, number>) => {
    if (!list.length) return;
    if (!v.node) { list.forEach((s) => set.set(s, v.x + v.port)); return; }
    list.sort((p, q) => aim(p) - aim(q));
    if (v.node.diamond && list.length === 1) { set.set(list[0], v.x); return; }
    const half = v.node.diamond ? v.w * 0.3 : v.w / 2 - 12;
    const each = Math.min((v.node.diamond ? v.w * 0.5 : v.w) / (list.length + 1), 34);
    const want = list.map((s, i) => (Math.abs(aim(s) - v.x) <= half ? aim(s) : v.x + (i - (list.length - 1) / 2) * each));
    const slot = list.map((): V => ({ id: 0, w: 0, h: 0, rank: 0, x: 0, port: 0 }));
    settle(slot, want, want.map(() => 1), () => Math.min(12, (half * 2) / Math.max(1, list.length - 1)), v.x - half, v.x + half);
    list.forEach((s, i) => set.set(s, slot[i].x));
  };
  for (const row of rows) for (const v of row) {
    let outs = outOf.get(v) ?? [];
    if (v.node?.diamond && outs.length > 1) {
      // 判断框：偏向一侧的分支从侧角引出
      for (const dir of [-1, 1]) {
        const s = [...outs].sort((p, q) => dir * (q.b.x + q.b.port - p.b.x - p.b.port))[0];
        const x = s.b.x + s.b.port;
        const clear = !row.some((n) => n !== v && (n.x - v.x) * dir > 0 && (n.x - (dir * n.w) / 2 - x) * dir < 6);
        if (outs.length > 1 && (x - v.x) * dir > v.w / 2 + 8 && clear) { side.set(s, x); outP.set(s, x); outs = outs.filter((q) => q !== s); }
      }
      outOf.set(v, outs);
    }
    ports(v, outs, (s) => s.b.x + s.b.port, outP);
  }
  for (const row of rows) for (const v of row) ports(v, into.get(v) ?? [], (s) => outP.get(s)!, inP);
  for (const row of rows) for (const v of row) ports(v, outOf.get(v) ?? [], (s) => inP.get(s)!, outP);
  for (const row of rows) for (const v of row) ports(v, into.get(v) ?? [], (s) => outP.get(s)!, inP);
  // 不到半像素的偏差直接归零；经过点可以小幅挪动来消掉折弯
  const slide = (v: V, x: number) => {
    const row = rows[v.rank], i = row.indexOf(v), at = x - v.port;
    const okL = !row[i - 1] || at - row[i - 1].x >= (v.w + row[i - 1].w) / 2 + 6, okR = !row[i + 1] || row[i + 1].x - at >= (v.w + row[i + 1].w) / 2 + 6;
    if (!okL || !okR || at - v.w / 2 < 0 || at + v.w / 2 > width) return;
    v.x = at;
    into.get(v)!.forEach((s) => inP.set(s, x));
    outOf.get(v)!.forEach((s) => outP.set(s, x));
  };
  for (let it = 0; it < 3; it++) for (const s of segs) {
    const p = outP.get(s)!, q = inP.get(s)!;
    if (p === q || Math.abs(p - q) > 48) continue;
    if (!s.b.node) slide(s.b, p);
    else if (!s.a.node) slide(s.a, q);
  }
  // 剩下的小折角：把方框一侧的接点挪过去拉直
  const nudge = (v: V, s: Seg, list: Seg[], set: Map<Seg, number>, x: number) => {
    if (!v.node || Math.abs(x - v.x) > (v.node.diamond ? (list.length > 1 ? v.w * 0.3 : 3) : v.w / 2 - 10) || list.some((q) => q !== s && Math.abs(set.get(q)! - x) < 10)) return false;
    set.set(s, x);
    return true;
  };
  for (const s of segs) {
    const p = outP.get(s)!, q = inP.get(s)!;
    if (p !== q && Math.abs(p - q) < 16 && !side.has(s) && !nudge(s.a, s, outOf.get(s.a)!, outP, q)) nudge(s.b, s, into.get(s.b)!, inP, p);
  }
  for (const s of segs) if (Math.abs(outP.get(s)! - inP.get(s)!) < 0.75) inP.set(s, outP.get(s)!);

  // ---------- 行间通道：每条横线各占一道 ----------
  const rowH = rows.map((r) => Math.max(0, ...r.map((v) => v.h)));
  const track = new Map<Seg, number>();
  const room: number[] = [];
  const bandAt = (r: number) => nodes.find((n) => rank.get(n.id) === r)?.band;
  for (let r = 0; r + 1 < R; r++) {
    const here = segs.filter((s) => s.a.rank === r && Math.abs(outP.get(s)! - inP.get(s)!) > 0.5);
    const right = here.filter((s) => inP.get(s)! > outP.get(s)!).sort((p, q) => outP.get(q)! - outP.get(p)!);
    const left = here.filter((s) => inP.get(s)! < outP.get(s)!).sort((p, q) => outP.get(p)! - outP.get(q)!);
    let best: { t: Map<Seg, number>; n: number; cost: number } | null = null;
    for (const list of [[...right, ...left], [...left, ...right]]) {
      const t = new Map<Seg, number>();
      let n = 0;
      for (const s of list) {
        const [lo, hi] = [Math.min(outP.get(s)!, inP.get(s)!) - 8, Math.max(outP.get(s)!, inP.get(s)!) + 8];
        let k = 0;
        for (const [q, kq] of t) {
          const a = Math.min(outP.get(q)!, inP.get(q)!), b = Math.max(outP.get(q)!, inP.get(q)!);
          if (a < hi && b > lo) k = Math.max(k, kq + 1);
        }
        t.set(s, k);
        n = Math.max(n, k + 1);
      }
      let cost = n * 0.1;
      for (const s of here) for (const q of here) if (s !== q) {
        const lo = Math.min(outP.get(s)!, inP.get(s)!), hi = Math.max(outP.get(s)!, inP.get(s)!);
        const po = outP.get(q)!, pi = inP.get(q)!;
        if (po > lo && po < hi && t.get(q)! > t.get(s)!) cost++;
        if (pi > lo && pi < hi && t.get(q)! < t.get(s)!) cost++;
        if (Math.abs(outP.get(s)! - pi) < 5 && t.get(s)! > t.get(q)!) cost += 20; // 两条竖线会叠在一起
      }
      if (!best || cost < best.cost) best = { t, n, cost };
    }
    best!.t.forEach((k, s) => track.set(s, k));
    const tracks = best!.n;
    // 紧挨标签行时留得窄些；进入方框的一侧要放得下箭头
    const roomy = !rows[r].some((v) => v.node) || !rows[r + 1].some((v) => v.node);
    room[r] = roomy ? Math.max(channel / 2, tracks ? 22 + (tracks - 1) * 10 : 0) : Math.max(channel, tracks ? 28 + (tracks - 1) * 10 : 0);
  }

  // ---------- 行的位置；分区留出标题与内边距 ----------
  const y: number[] = [];
  const bands = (o.bands ?? []).map(() => ({ y0: 0, y1: 0 }));
  let at = 0, open: number | undefined;
  const extra: { before: number; after: number }[] = rows.map(() => ({ before: 0, after: 0 }));
  if (o.bands) for (let r = 0; r < R; r++) {
    const b = bandAt(r);
    if (b === undefined) continue;
    if (b !== open) {
      extra[r].before = o.bands[b].top;
      if (open !== undefined) { let p = r - 1; while (p >= 0 && bandAt(p) === undefined) p--; extra[p].after = o.bands[open].bottom; }
      open = b;
    }
    if (r === R - 1 || !rows.slice(r + 1).some((_, k) => bandAt(r + 1 + k) !== undefined)) extra[r].after = o.bands[b].bottom;
  }
  for (let r = 0; r < R; r++) {
    at += extra[r].before;
    y[r] = at;
    const b = bandAt(r);
    if (o.bands && b !== undefined) { if (extra[r].before || !bands[b].y1) bands[b].y0 = at - o.bands[b].top; bands[b].y1 = at + rowH[r] + o.bands[b].bottom; }
    at += rowH[r] + extra[r].after + (room[r] ?? 0);
  }
  const height = at;

  const pos = new Map<string, { x: number; y: number }>();
  for (const row of rows) for (const v of row) if (v.node) pos.set(v.node.id, { x: v.x - v.w / 2, y: y[v.rank] + (rowH[v.rank] - v.h) / 2 });
  const edgeY = (v: V, x: number, bottom: boolean) => {
    const top = v.node ? pos.get(v.node.id)!.y : y[v.rank];
    const h = v.node ? v.h : rowH[v.rank];
    const slack = v.node?.diamond ? (h / 2) * (Math.abs(x - v.x) / (v.w / 2)) : 0;
    return bottom ? top + h - slack : top + slack;
  };
  const routes: (LRoute | null)[] = chains.map((chain, i) => {
    if (!chain) return null;
    const pts: Pt[] = [];
    let label: LRoute["label"];
    for (let k = 1; k < chain.length; k++) {
      const s = segs.find((g) => g.edge === i && g.a === chain[k - 1] && g.b === chain[k])!;
      const x1 = outP.get(s)!, x2 = inP.get(s)!;
      if (side.has(s)) { const cy = pos.get(s.a.node!.id)!.y + s.a.h / 2; pts.push([s.a.x + (Math.sign(x1 - s.a.x) * s.a.w) / 2, cy], [x1, cy]); }
      else pts.push([x1, edgeY(s.a, x1, true)]);
      if (track.has(s)) {
        const r = s.a.rank, from = y[r] + rowH[r] + extra[r].after, tracks = Math.max(...segs.filter((g) => g.a.rank === r && track.has(g)).map((g) => track.get(g)!)) + 1;
        const free = room[r] - (tracks - 1) * 10;
        const ty = from + Math.max(8, Math.min(free * 0.45, free - 14)) + track.get(s)! * 10;
        pts.push([x1, ty], [x2, ty]);
      }
      pts.push([x2, edgeY(s.b, x2, false)]);
      if (s.b.label) label = { x: s.b.x - s.b.w / 2, y: y[s.b.rank], w: s.b.w, h: rowH[s.b.rank] };
    }
    const flat = pts.filter((p, k) => k === 0 || k === pts.length - 1 || !((Math.abs(p[0] - pts[k - 1][0]) < 0.01 && Math.abs(p[0] - pts[k + 1][0]) < 0.01) || (Math.abs(p[1] - pts[k - 1][1]) < 0.01 && Math.abs(p[1] - pts[k + 1][1]) < 0.01)));
    return { pts: reversed.has(i) ? flat.reverse() : flat, label };
  });
  return { pos, routes, width, height, bands, perRank: Math.max(...rows.map((r) => r.filter((v) => v.node).length)) };
}

/** 横线与别的竖线相交的位置：画线时在这里拱过去 */
export function hopsOf(lines: (Pt[] | null | undefined)[]): Pt[][] {
  return lines.map((a, i) => {
    const out: Pt[] = [];
    a?.forEach((p, k) => {
      const q = a[k + 1];
      if (!q || Math.abs(p[1] - q[1]) > 0.01) return;
      lines.forEach((b, j) => { if (b && i !== j) b.forEach((u, m) => {
        const v = b[m + 1];
        if (v && Math.abs(u[0] - v[0]) < 0.01 && u[0] > Math.min(p[0], q[0]) + 1 && u[0] < Math.max(p[0], q[0]) - 1 && p[1] > Math.min(u[1], v[1]) + 1 && p[1] < Math.max(u[1], v[1]) - 1) out.push([u[0], p[1]]);
      }); });
    });
    return out;
  });
}
