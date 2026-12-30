// v49.293 / D466：图表组件的显示。量出实际宽度后排布，1 单位＝1 像素，字号不随宽度缩放；点「放大」用宽版重新排布。
import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { DIAGRAMS, type DiagramBlock, type Drawer } from "../../lib/genui/diagram";
import { useT } from "../../lib/i18n";
import { useDialogA11y } from "../../lib/dialogA11y";
import { useOverlayBackdrop } from "../../lib/overlayDismiss";
import { IconClose, IconExpand } from "../icons";
import { Canvas, type Draw, type Scene, type Tone } from "./scene";
import "./diagram.css";

/** 各绘制模块按需加载；加载过的直接用，重绘时不闪 */
const LOAD: Record<Drawer, () => Promise<Draw>> = {
  graph: () => import("./graph").then((m) => m.drawGraph),
  lanes: () => import("./lanes").then((m) => m.drawLanes),
  matrix: () => import("./matrix").then((m) => m.drawMatrix),
  axes: () => import("./axes").then((m) => m.drawAxes),
  round: () => import("./round").then((m) => m.drawRound),
  order: () => import("./order").then((m) => m.drawOrder),
  tree: () => import("./tree").then((m) => m.drawTree),
  share: () => import("./share").then((m) => m.drawShare),
  space: () => import("./space").then((m) => m.drawSpace)
};
const ready = new Map<Drawer, Draw>();
export async function loadDrawer(b: DiagramBlock): Promise<Draw> {
  const id = DIAGRAMS[b.kind][2];
  const draw = ready.get(id) ?? await LOAD[id]();
  ready.set(id, draw);
  return draw;
}
export function sceneOf(b: DiagramBlock, draw: Draw, width: number, wide = false): Scene {
  const c = new Canvas(width, b, wide);
  draw(c);
  c.scene.marks.sort((p, q) => p.z - q.z);
  c.scene.h = Math.ceil(c.scene.h + 2);
  return c.scene;
}
const ink = (t: Tone) => (t === "none" ? "none" : `var(--dg-${t})`);

const Figure = memo(function Figure({ scene, title }: { scene: Scene; title: string }) {
  // 入场次序跟着自上而下的阅读方向，总时长有上限
  const late = (y: number): CSSProperties => ({ ["--dg-at" as string]: String(Math.min(1, Math.max(0, y / Math.max(scene.h, 1)))) });
  return (
    <>
      <div className="dg-stage" style={{ width: scene.w, height: scene.h }}>
        <svg className="dg-marks" width={scene.w} height={scene.h} viewBox={`0 0 ${scene.w} ${scene.h}`} role="img" aria-label={title}>
          {scene.marks.map((m, i) => (
            <path key={i} d={m.d} style={{ fill: ink(m.fill), stroke: ink(m.stroke) }} strokeWidth={m.sw} strokeDasharray={m.dash} opacity={m.op} strokeLinejoin="round" strokeLinecap={m.dash ? "butt" : "round"}>
              {m.tip && <title>{m.tip}</title>}
            </path>
          ))}
        </svg>
        {scene.labels.map((l, i) => (
          <div key={i} className="dg-text" data-path={l.path && JSON.stringify(l.path)}
            style={{ left: l.x - 1, top: l.y, width: l.w + 2, fontSize: l.size, fontWeight: l.weight, lineHeight: `${l.lh}px`, textAlign: l.align, color: ink(l.tone), background: l.bg ? ink(l.bg) : undefined, whiteSpace: l.lines.length === 1 ? "nowrap" : undefined, ...late(l.y) }}>{l.text}</div>
        ))}
      </div>
      {scene.legend.length > 0 && (
        <div className="dg-legend">
          {scene.legend.map((g, i) => <span key={i}><i className={g.line ? "is-line" : undefined} style={{ background: ink(g.tone), borderColor: ink(g.stroke ?? g.tone), borderStyle: g.dash ? "dashed" : "solid" }} />{g.label}</span>)}
        </div>
      )}
    </>
  );
});

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(Math.floor(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function Plot({ block, wide }: { block: DiagramBlock; wide?: boolean }) {
  const T = useT();
  const [ref, w] = useWidth<HTMLDivElement>();
  const id = DIAGRAMS[block.kind][2];
  const [draw, setDraw] = useState<Draw | null>(() => ready.get(id) ?? null);
  useLayoutEffect(() => {
    let live = true;
    const have = ready.get(id);
    if (have) setDraw(() => have);
    else void loadDrawer(block).then((d) => { if (live) setDraw(() => d); });
    return () => { live = false; };
  }, [id, block]);
  const scene = useMemo(() => {
    if (!draw || w < 40 || ready.get(id) !== draw) return null;
    try { return sceneOf(block, draw, w, wide || w >= 700); } catch (e) { console.warn("[diagram]", block.kind, e); return null; }
  }, [block, draw, w, wide, id]);
  // 内容实在放不下时整体缩小，不出横向滚动条
  const k = scene && scene.w > w ? w / scene.w : 1;
  return (
    <div ref={ref} className="dg" data-diagram={block.kind}>
      {scene && (k < 1
        ? <div style={{ height: scene.h * k }}><div style={{ transform: `scale(${k})`, transformOrigin: "0 0", width: scene.w }}><Figure scene={scene} title={block.title ?? T(DIAGRAMS[block.kind][0])} /></div></div>
        : <Figure scene={scene} title={block.title ?? T(DIAGRAMS[block.kind][0])} />)}
      {block.note && <p className="dg-note" data-path='["note"]'>{block.note}</p>}
    </div>
  );
}

function Enlarged({ block, onClose }: { block: DiagramBlock; onClose: () => void }) {
  const T = useT();
  const ref = useDialogA11y<HTMLDivElement>(onClose);
  const backdrop = useOverlayBackdrop(ref, onClose);
  return createPortal(
    <div className="dg-overlay" {...backdrop}>
      <div ref={ref} className="dg-dialog" role="dialog" aria-modal="true" aria-label={block.title ?? T("图表")} tabIndex={-1}>
        <header><span>{block.title ?? T(DIAGRAMS[block.kind][0])}</span><button type="button" className="nui-icon" onClick={onClose} aria-label={T("关闭")}><IconClose size={16} /></button></header>
        <div className="dg-dialog-body"><Plot block={block} wide /></div>
      </div>
    </div>, document.body);
}

export default function DiagramView({ block, zoom }: { block: DiagramBlock; zoom?: boolean }) {
  const T = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="dg-wrap">
      <Plot block={block} />
      {zoom && <button type="button" className="nui-icon dg-zoom reveal-on-hover" onClick={() => setOpen(true)} title={T("放大")} aria-label={T("放大")}><IconExpand size={15} /></button>}
      {open && <Enlarged block={block} onClose={() => setOpen(false)} />}
    </div>
  );
}
