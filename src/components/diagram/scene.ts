// v49.293 / D466：图表场景。各绘制模块只算位置，产出同一份场景；界面、放大视图与复制出去的图片都由它画出。
// 线与形状走 SVG；文字走 HTML（可选中、可改字、可遮挡），导出图片时再按测量结果逐行写进 SVG。
import type { FieldPath } from "../../lib/genui/fields";
import type { DiagramBlock } from "../../lib/genui/diagram";
import { textW } from "../charts/kit";

/** 颜色角色，具体取值在 diagram.css（明暗两套） */
export type Tone = "ink" | "muted" | "soft" | "line" | "rule" | "accent" | "tint" | "paper" | "fill" | "fill2" | "on" | "none" | "c1" | "c2" | "c3" | "c4" | "c5";
export interface Mark { k: "path"; d: string; fill: Tone; stroke: Tone; sw: number; dash?: string; op?: number; tip?: string; z: number }
export interface Label { k: "text"; x: number; y: number; w: number; h: number; text: string; lines: string[]; size: number; weight: number; lh: number; tone: Tone; align: "left" | "center" | "right"; path?: FieldPath; bg?: Tone }
export interface Scene { w: number; h: number; marks: Mark[]; labels: Label[]; legend: { tone: Tone; label: string; stroke?: Tone; dash?: boolean; line?: boolean }[] }

export interface TextStyle { size: number; weight: number; tone: Tone; lh: number }
export const S = {
  big: { size: 15, weight: 600, tone: "ink", lh: 21 },
  name: { size: 13, weight: 600, tone: "ink", lh: 18 },
  body: { size: 12.5, weight: 400, tone: "ink", lh: 18 },
  note: { size: 12, weight: 400, tone: "muted", lh: 17 },
  tag: { size: 11, weight: 500, tone: "muted", lh: 15 },
  axis: { size: 11, weight: 400, tone: "soft", lh: 15 }
} satisfies Record<string, TextStyle>;

// ---------- 换行：汉字逐字、西文按词；标点不落在行首，左括号不落在行尾 ----------
const NO_START = /^[，。、；：！？）》」』】〉”’…·,.;:!?)\]}%％°—～]/;
const NO_END = /[（《「『【〈“‘([{]$/;
function pieces(s: string): string[] {
  const raw = s.match(/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u30ff\uac00-\ud7af]|\s+|[^\s\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u30ff\uac00-\ud7af]+/gu) ?? [];
  const out: string[] = [];
  for (const p of raw) {
    if (out.length && (NO_START.test(p) || NO_END.test(out[out.length - 1])) && p.trim()) out[out.length - 1] += p;
    else out.push(p);
  }
  return out;
}
export function wrap(text: string, w: number, st: TextStyle): string[] {
  const lines: string[] = [];
  let cur = "";
  const fits = (s: string) => textW(s.trimEnd(), st.size, st.weight) <= w;
  for (const p of pieces(text)) {
    if (!cur && !p.trim()) continue;
    if (fits(cur + p)) { cur += p; continue; }
    if (cur.trim()) lines.push(cur.trimEnd());
    cur = "";
    if (!p.trim()) continue;
    if (fits(p)) { cur = p; continue; }
    for (const ch of p) { if (cur && !fits(cur + ch)) { lines.push(cur); cur = ""; } cur += ch; } // 单词比整行还长
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines.length ? lines : [""];
}
export const widthOf = (text: string, st: TextStyle) => textW(text, st.size, st.weight);
/** 宽 w 之内的高度 */
export const heightOf = (text: string, w: number, st: TextStyle) => wrap(text, w, st).length * st.lh;

// ---------- 场景 ----------
const n2 = (v: number) => Math.round(v * 100) / 100;
export const DASH = "4 3";
export type BoxShape = "rect" | "pill" | "diamond" | "circle" | "store" | "hex";
export function boxPath(x: number, y: number, w: number, h: number, shape: BoxShape = "rect", r = 4): string {
  if (shape === "diamond") {
    const cx = x + w / 2, cy = y + h / 2;
    return `M${n2(cx)} ${n2(y)}L${n2(x + w)} ${n2(cy)}L${n2(cx)} ${n2(y + h)}L${n2(x)} ${n2(cy)}Z`;
  }
  if (shape === "store") {
    const e = 5;
    return `M${n2(x)} ${n2(y + e)}A${n2(w / 2)} ${e} 0 0 1 ${n2(x + w)} ${n2(y + e)}V${n2(y + h - e)}A${n2(w / 2)} ${e} 0 0 1 ${n2(x)} ${n2(y + h - e)}ZM${n2(x)} ${n2(y + e)}A${n2(w / 2)} ${e} 0 0 0 ${n2(x + w)} ${n2(y + e)}`;
  }
  const q = shape === "pill" || shape === "circle" ? Math.min(w, h) / 2 : Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${n2(x + q)} ${n2(y)}H${n2(x + w - q)}A${n2(q)} ${n2(q)} 0 0 1 ${n2(x + w)} ${n2(y + q)}V${n2(y + h - q)}A${n2(q)} ${n2(q)} 0 0 1 ${n2(x + w - q)} ${n2(y + h)}H${n2(x + q)}A${n2(q)} ${n2(q)} 0 0 1 ${n2(x)} ${n2(y + h - q)}V${n2(y + q)}A${n2(q)} ${n2(q)} 0 0 1 ${n2(x + q)} ${n2(y)}Z`;
}
export type Pt = [number, number];
export type Head = "arrow" | "open" | "triangle" | "diamond" | "odiamond" | "none";

export class Canvas {
  scene: Scene;
  private layer = 0;
  private over: Map<string, string> | null;
  constructor(public w: number, public b: DiagramBlock, public wide = false) { this.over = b.over ? new Map(b.over) : null; this.scene = { w, h: 0, marks: [], labels: [], legend: [] }; }
  grow(h: number, w = 0) { this.scene.h = Math.max(this.scene.h, h); this.scene.w = Math.max(this.scene.w, w); }
  z(n: number) { this.layer = n; return this; }
  path(d: string, o: { fill?: Tone; stroke?: Tone; sw?: number; dash?: boolean | string; op?: number; tip?: string } = {}) {
    this.scene.marks.push({ k: "path", d, fill: o.fill ?? "none", stroke: o.stroke ?? "none", sw: o.sw ?? 1, dash: o.dash === true ? DASH : o.dash || undefined, op: o.op, tip: this.over ? undefined : o.tip, z: this.layer });
  }
  box(x: number, y: number, w: number, h: number, o: { fill?: Tone; stroke?: Tone; dash?: boolean; shape?: BoxShape; r?: number; sw?: number; op?: number; tip?: string } = {}) {
    this.path(boxPath(x, y, w, h, o.shape, o.r), { fill: o.fill ?? "paper", stroke: o.stroke ?? "line", dash: o.dash, sw: o.sw, op: o.op, tip: o.tip });
    this.grow(y + h + 1);
  }
  line(x1: number, y1: number, x2: number, y2: number, o: { tone?: Tone; dash?: boolean | string; sw?: number; op?: number } = {}) {
    this.path(`M${n2(x1)} ${n2(y1)}L${n2(x2)} ${n2(y2)}`, { stroke: o.tone ?? "rule", dash: o.dash, sw: o.sw, op: o.op });
    this.grow(Math.max(y1, y2) + 1);
  }
  dot(x: number, y: number, r: number, o: { fill?: Tone; stroke?: Tone; sw?: number; op?: number; tip?: string } = {}) {
    this.path(`M${n2(x - r)} ${n2(y)}a${n2(r)} ${n2(r)} 0 1 0 ${n2(r * 2)} 0a${n2(r)} ${n2(r)} 0 1 0 ${n2(-r * 2)} 0Z`, { fill: o.fill ?? "ink", stroke: o.stroke, sw: o.sw, op: o.op, tip: o.tip });
    this.grow(y + r + 1);
  }
  /** 写一段文字，返回占用高度 */
  text(text: string | undefined, x: number, y: number, w: number, st: TextStyle, o: { align?: "left" | "center" | "right"; path?: FieldPath; tone?: Tone; bg?: Tone; max?: number } = {}): number {
    if (!text) return 0;
    text = (o.path && this.over?.get(JSON.stringify(o.path))) ?? text;
    let lines = wrap(text, w, st);
    if (o.max && lines.length > o.max) {
      lines = lines.slice(0, o.max);
      let last = lines[o.max - 1];
      while (last && textW(last + "…", st.size, st.weight) > w) last = last.slice(0, -1);
      lines[o.max - 1] = last + "…";
      text = o.max === 1 ? lines[0] : lines.join("");
    }
    const h = lines.length * st.lh;
    this.scene.labels.push({ k: "text", x: n2(x), y: n2(y), w: n2(w), h, text, lines, size: st.size, weight: st.weight, lh: st.lh, tone: o.tone ?? st.tone, align: o.align ?? "left", path: o.path, bg: o.bg });
    this.grow(y + h);
    return h;
  }
  /** 直角连线：圆角转弯，与别的线相交处拱起；末端按 head 画箭头 */
  wire(pts: Pt[], o: { tone?: Tone; dash?: boolean; sw?: number; head?: Head; tail?: Head; hops?: Pt[]; r?: number } = {}) {
    const tone = o.tone ?? "line";
    const p = pts.filter((q, i) => !i || Math.abs(q[0] - pts[i - 1][0]) + Math.abs(q[1] - pts[i - 1][1]) > 0.01).map((q) => [...q] as Pt);
    if (p.length < 2) return;
    const trim = (at: Pt, from: Pt, head?: Head): Pt => {
      const L = Math.hypot(at[0] - from[0], at[1] - from[1]) || 1;
      const cut = head === "arrow" ? 5 : head === "triangle" ? 9 : head === "diamond" || head === "odiamond" ? 13 : 0;
      return [at[0] - ((at[0] - from[0]) / L) * Math.min(cut, L), at[1] - ((at[1] - from[1]) / L) * Math.min(cut, L)];
    };
    const tip = p[p.length - 1], tipFrom = p[p.length - 2], tail = p[0], tailFrom = p[1];
    const q = [...p];
    q[q.length - 1] = trim(tip, tipFrom, o.head ?? "arrow");
    q[0] = trim(tail, tailFrom, o.tail);
    let d = `M${n2(q[0][0])} ${n2(q[0][1])}`;
    for (let i = 1; i < q.length; i++) {
      const a = q[i - 1], c = q[i], next = q[i + 1];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const r = next ? Math.min(o.r ?? 8, L / 2, Math.hypot(next[0] - c[0], next[1] - c[1]) / 2) : 0;
      const ux = L ? (c[0] - a[0]) / L : 0, uy = L ? (c[1] - a[1]) / L : 0;
      if (Math.abs(uy) < 0.01) {
        const hops = (o.hops ?? []).filter((h) => Math.abs(h[1] - a[1]) < 0.5 && Math.min(a[0], c[0]) + 9 < h[0] && h[0] < Math.max(a[0], c[0]) - 9).sort((m, k) => (m[0] - k[0]) * Math.sign(ux));
        let prev = -Infinity;
        for (const h of hops) {
          if (Math.abs(h[0] - prev) < 9) continue;
          prev = h[0];
          d += `L${n2(h[0] - ux * 4)} ${n2(h[1])}a4 4 0 0 ${ux > 0 ? 1 : 0} ${n2(ux * 8)} 0`;
        }
      }
      d += `L${n2(c[0] - ux * r)} ${n2(c[1] - uy * r)}`;
      if (next && r > 0) {
        const M = Math.hypot(next[0] - c[0], next[1] - c[1]);
        d += `Q${n2(c[0])} ${n2(c[1])} ${n2(c[0] + ((next[0] - c[0]) / M) * r)} ${n2(c[1] + ((next[1] - c[1]) / M) * r)}`;
      }
    }
    this.path(d, { stroke: tone, dash: o.dash, sw: o.sw ?? 1.2 });
    this.head(tip, tipFrom, o.head ?? "arrow", tone);
    if (o.tail) this.head(tail, tailFrom, o.tail, tone);
    this.grow(Math.max(...p.map((v) => v[1])) + 1);
  }
  head(at: Pt, from: Pt, kind: Head, tone: Tone) {
    if (kind === "none") return;
    const a = Math.atan2(at[1] - from[1], at[0] - from[0]);
    const pt = (back: number, side: number) => `${n2(at[0] - Math.cos(a) * back - Math.sin(a) * side)} ${n2(at[1] - Math.sin(a) * back + Math.cos(a) * side)}`;
    if (kind === "arrow") this.path(`M${pt(0, 0)}L${pt(7.5, 3.4)}L${pt(7.5, -3.4)}Z`, { fill: tone });
    else if (kind === "open") this.path(`M${pt(7, 4)}L${pt(0, 0)}L${pt(7, -4)}`, { stroke: tone, sw: 1.2 });
    else if (kind === "triangle") this.path(`M${pt(0, 0)}L${pt(10, 6)}L${pt(10, -6)}Z`, { fill: "paper", stroke: tone, sw: 1.2 });
    else this.path(`M${pt(0, 0)}L${pt(7, 4.2)}L${pt(14, 0)}L${pt(7, -4.2)}Z`, { fill: kind === "diamond" ? tone : "paper", stroke: tone, sw: 1.2 });
  }
}
export type Draw = (c: Canvas) => void;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** 强调色只给前两处；其余仍可作考点 */
export function focusOf(list: readonly { key?: boolean }[] | undefined): (i: number) => boolean {
  const on = (list ?? []).flatMap((n, i) => (n.key ? [i] : [])).slice(0, 2);
  return (i) => on.includes(i);
}
/** 数字的显示写法：与数据完全一致，便于点中修改 */
export const show = (v: number) => (Math.abs(v) >= 10000 && Number.isInteger(v) ? v.toLocaleString("en-US") : String(v));
