// v49.299 / D472：成长勋章。构图（motif.ts）由复习记录决定，画法、配色与纹理按触发它的那次复习生成：材质类由 CastMedal 逐像素打光，平面类是 SVG，金色只给极难达成的成就。
// animate：入场时翻面、茎自下而上长出；动效关闭时直接是成品。
import { memo, useId, useMemo, type CSSProperties, type PointerEvent } from "react";
import type { GrowthEventHit, GrowthEventType } from "../../lib/growth";
import { Svg } from "../icons";
import { f, rng } from "./medalArt";
import { ghostHit } from "./ghost";
import { motifOf } from "./motif";
import { ARTS } from "./arts";
import CastMedal from "./CastMedal";
import { canForge } from "./forge";
import { artOf, flatOf, hues, isCast, type Look } from "./looks";
import { HOME, Lines, OUTLINE, Things } from "./styles";

export interface GrowthMedalProps {
  hit?: GrowthEventHit;
  /** 未获得：只画轮廓 */
  ghost?: GrowthEventType;
  size: number;
  animate?: boolean;
  /** 指定画法（看样张用） */
  look?: Look;
}

/** 代码点阵里的数字：触发时间、历次间隔与这次的量 */
const digitsOf = (h: GrowthEventHit) => [h.triggerAt, h.triggerSeq, ...h.viz.steps.map((s) => Math.round((s.gap ?? 0) * 10)), h.evidence.count, h.evidence.days, h.evidence.passDays, h.evidence.toMs].join("").replace(/\D/g, "") || "0";

function GrowthMedal({ hit, ghost, size, animate, look }: GrowthMedalProps) {
  const uid = useId().replace(/[^\w-]/g, "");
  const shown = useMemo(() => hit ?? ghostHit(ghost as GrowthEventType), [hit, ghost]);
  const { art, tint, seed } = useMemo(() => { const l = look ?? artOf(shown); return hit && isCast(l.art) && !canForge() ? flatOf(l) : l; }, [look, shown, hit]);
  const cast = hit && isCast(art);
  const picture = useMemo(() => {
    if (hit && isCast(art)) return null;
    const m = motifOf(shown, hit ? rng(seed ^ 0x2f1b) : undefined);
    if (!hit) return <><path d={OUTLINE[HOME[shown.type] ?? "woodcut"]} className="gm-outline" /><Lines m={m} /><Things m={m} rand={rng(1)} /></>;
    return ARTS[art as keyof typeof ARTS]({ m, type: shown.type, rand: rng(seed ^ 0x5bd1), digits: digitsOf(shown), id: (k) => `gm-${uid}-${k}` });
  }, [shown, hit, art, seed, uid]);

  // 指针移过时勋章微微侧转
  const tilt = (e: PointerEvent<HTMLSpanElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--px", f((e.clientX - b.left) / b.width - 0.5));
    e.currentTarget.style.setProperty("--py", f((e.clientY - b.top) / b.height - 0.5));
  };
  const rest = (e: PointerEvent<HTMLSpanElement>) => {
    e.currentTarget.style.setProperty("--px", "0");
    e.currentTarget.style.setProperty("--py", "0");
  };
  return (
    <span className={`gm${animate ? " is-minting" : ""}${hit ? "" : " is-ghost"}`} data-medal={shown.type} data-art={hit ? art : undefined} data-tint={hit ? tint : undefined}
      style={{ ...(hit ? hues({ art, tint, seed }) : null), width: size, height: size } as CSSProperties} onPointerMove={hit ? tilt : undefined} onPointerLeave={hit ? rest : undefined} aria-hidden="true">
      <span className="gm-body">{cast ? <CastMedal hit={hit} look={{ art, tint, seed }} size={size} animate={animate} /> : <Svg plain viewBox="0 0 200 200">{picture}</Svg>}</span>
    </span>
  );
}

export default memo(GrowthMedal);
