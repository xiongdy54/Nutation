// v49.299 / D472：勋章图案的几何。全部由真实复习记录推出；种子只决定纹路的细微起伏，不代表任何数据。

export const C = 100; // 画布 200×200 的圆心
export const R = 64;  // 图案外径

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 确定性随机序列（同一枚勋章每次画出来都一样） */
export function rng(seed: number): () => number {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const f = (n: number) => (Math.round(n * 100) / 100).toString();
export const polar = (r: number, a: number, cx = C, cy = C): [number, number] => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
export const line = (pts: [number, number][]) => pts.map((p, i) => `${i ? "L" : "M"}${f(p[0])} ${f(p[1])}`).join("");

/** 实心小圆合成一条路径：上千颗点也只占一个节点 */
export const dot = (x: number, y: number, r: number) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0`;

/** n 颗点沿一条盘旋线等距排开，由内到外分五层明暗 */
export function spiralDots(n: number, outer: number): { bands: string[] } {
  const d = outer * Math.sqrt(Math.PI / n);
  const size = Math.min(3.4, d * 0.34);
  const bands = ["", "", "", "", ""];
  let a = Math.PI;
  for (let i = 0; i < n; i++) {
    const r = (d * a) / (2 * Math.PI);
    const [x, y] = polar(Math.min(r, outer), a);
    bands[Math.min(4, Math.floor((i / n) * 5))] += dot(x, y, size);
    a += d / Math.max(r, d * 0.5);
  }
  return { bands };
}
