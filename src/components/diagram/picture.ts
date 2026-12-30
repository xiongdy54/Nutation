// v49.293 / D466：把图表场景画成图片，复制到 Word、飞书等软件时用。固定用浅色，贴进白底文档也清楚。
import type { DiagramBlock } from "../../lib/genui/diagram";
import type { Scene, Tone } from "./scene";
import { loadDrawer, sceneOf } from "./DiagramView";

const LIGHT: Record<Tone, string> = { ink: "#161616", muted: "#4d4d4d", soft: "#7a7a7a", line: "#6b6b6b", rule: "#dcdcdc", accent: "#16695a", tint: "#e6f0ee", paper: "#ffffff", fill: "#f1f1f1", fill2: "#f9f9f9", on: "#ffffff", none: "none", c1: "#4a6bb5", c2: "#c98f2e", c3: "#8058a6", c4: "#b4552d", c5: "#4d8a9b" };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

export function sceneSvg(s: Scene, title?: string, pad = 20): { svg: string; w: number; h: number } {
  const head = title ? 34 : 0, legend: string[] = [];
  let lx = 0, ly = s.h + head + 14;
  s.legend.forEach((g) => {
    const w = 18 + [...g.label].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 12 : 7), 0) + 16;
    if (lx && lx + w > s.w) { lx = 0; ly += 20; }
    legend.push(`<rect x="${lx}" y="${ly + 3}" width="12" height="${g.line ? 2 : 9}" rx="2" fill="${LIGHT[g.tone]}" stroke="${LIGHT[g.stroke ?? g.tone]}"/><text x="${lx + 18}" y="${ly + 12}" font-size="12" fill="${LIGHT.muted}">${esc(g.label)}</text>`);
    lx += w;
  });
  const w = Math.ceil(s.w + pad * 2), h = Math.ceil((legend.length ? ly + 20 : s.h + head) + pad * 2);
  const marks = s.marks.map((m) => `<path d="${m.d}" fill="${LIGHT[m.fill]}" stroke="${LIGHT[m.stroke]}" stroke-width="${m.sw}"${m.dash ? ` stroke-dasharray="${m.dash}"` : ""}${m.op !== undefined ? ` opacity="${m.op}"` : ""} stroke-linejoin="round"/>`).join("");
  const labels = s.labels.map((l) => {
    const x = l.align === "left" ? l.x : l.align === "right" ? l.x + l.w : l.x + l.w / 2, anchor = { left: "start", center: "middle", right: "end" }[l.align];
    const bg = l.bg ? `<rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" fill="${LIGHT[l.bg]}"/>` : "";
    return bg + l.lines.map((t, i) => `<text x="${x}" y="${l.y + i * l.lh + l.lh / 2 + l.size * 0.36}" text-anchor="${anchor}" font-size="${l.size}" font-weight="${l.weight}" fill="${LIGHT[l.tone]}">${esc(t)}</text>`).join("");
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="'Segoe UI','Microsoft YaHei','PingFang SC','Noto Sans CJK SC',sans-serif"><rect width="${w}" height="${h}" fill="#fff"/><g transform="translate(${pad} ${pad})">${title ? `<text x="0" y="16" font-size="15" font-weight="600" fill="${LIGHT.ink}">${esc(title)}</text>` : ""}<g transform="translate(0 ${head})">${marks}${labels}</g>${legend.join("")}</g></svg>`;
  return { svg, w, h };
}

/** 图表 → PNG（两倍清晰度）；画不出来 → null */
export async function diagramPicture(b: DiagramBlock): Promise<{ src: string; width: number } | null> {
  try {
    const { svg, w, h } = sceneSvg(sceneOf(b, await loadDrawer(b), 560), b.title);
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = w * 2;
    canvas.height = h * 2;
    const g = canvas.getContext("2d");
    if (!g) return null;
    g.scale(2, 2);
    g.drawImage(img, 0, 0, w, h);
    return { src: canvas.toDataURL("image/png"), width: w };
  } catch {
    return null;
  }
}
