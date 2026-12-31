// v49.300 / D473：材质勋章的画布。排队逐枚画，不堵住界面；着色器在后台编译好才画。
// 动效开启时：入场有一道光扫过表面，指针移动时灯跟着动，反光随之流转；动效关闭时是静止成品。
import { useEffect, useRef } from "react";
import type { GrowthEventHit } from "../../lib/growth";
import { forge, ready, type Cast } from "./forge";
import { inlayOf } from "./inlay";
import { bloomOf, type Look } from "./looks";
import { rng } from "./medalArt";
import { motifOf } from "./motif";
import type { MaterialId } from "./materials";
import { fieldOf } from "./relief";
import { shapeOf } from "./shape";

const still = () => document.body.classList.contains("motion-off") || matchMedia("(prefers-reduced-motion: reduce)").matches;
const kept = new Map<string, Cast>(); // 只留最近几枚的浮雕，每枚有几兆
function castOf(hit: GrowthEventHit, { art, seed }: Look): Cast {
  const key = `${hit.key}:${hit.triggerSeq}:${art}:${seed}`, old = kept.get(key);
  if (old) return old;
  const r = rng(seed ^ 0x5bd1), shape = shapeOf(r), c: Cast = { id: art as MaterialId, inlay: inlayOf(art as MaterialId, seed), seed, field: fieldOf(motifOf(hit, rng(seed ^ 0x2f1b), bloomOf(art)), shape) };
  kept.set(key, c);
  if (kept.size > 4) kept.delete(kept.keys().next().value as string);
  return c;
}
let line: Promise<void> = Promise.resolve();
const nextFrame = () => new Promise<void>((ok) => { let done = false; const go = () => { if (!done) { done = true; ok(); } }; requestAnimationFrame(go); setTimeout(go, 120); });

export default function CastMedal({ hit, look, size, animate }: { hit: GrowthEventHit; look: Look; size: number; animate?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { art, tint, seed } = look;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    let gone = false, frame = 0;
    const px = Math.round(size * Math.min(3, Math.max(1.5, window.devicePixelRatio || 1)));
    const draw = (x: number, y: number) => { if (!gone) forge(cv, castOf(hit, { art, tint, seed }), px, [x, y]); };
    line = line.then(async () => {
      await ready(art as MaterialId, inlayOf(art as MaterialId, seed)?.id); await nextFrame();
      if (gone) return;
      draw(0, 0); cv.dataset.drawn = "1";
      if (!animate || still()) return;
      const t0 = performance.now(), ms = parseFloat(getComputedStyle(cv).getPropertyValue("--dur-medal")) * (getComputedStyle(cv).getPropertyValue("--dur-medal").includes("ms") ? 1 : 1000) * 1.6 || 1400;
      const sweep = (t: number) => { const u = Math.min(1, (t - t0) / ms), e = 1 - (1 - u) ** 3; draw((1 - e) * -1.5, (1 - e) * 0.5); if (u < 1 && !gone) frame = requestAnimationFrame(sweep); };
      frame = requestAnimationFrame(sweep);
    }).catch((e) => { console.warn("[medal]", e); });
    const move = (e: PointerEvent) => {
      if (still() || !cv.dataset.drawn) return;
      const b = cv.getBoundingClientRect(), x = (e.clientX - b.left) / b.width - 0.5, y = (e.clientY - b.top) / b.height - 0.5;
      cancelAnimationFrame(frame); frame = requestAnimationFrame(() => draw(x * 0.9, -y * 0.7));
    };
    const rest = () => { if (cv.dataset.drawn && !still()) { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => draw(0, 0)); } };
    cv.addEventListener("pointermove", move); cv.addEventListener("pointerleave", rest);
    return () => { gone = true; cancelAnimationFrame(frame); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerleave", rest); };
  }, [hit, art, tint, seed, size, animate]);
  return <canvas ref={ref} className="gm-cast" />;
}
