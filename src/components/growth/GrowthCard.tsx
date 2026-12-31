// v49.299 / D472：一枚勋章 + 一句话 + 一个数 + 一张图。提示、本轮成果、勋章柜共用。
import type { GrowthEventHit } from "../../lib/growth";
import { growthEventText, growthFigure, growthMedalName, growthRecordFullDate } from "../../lib/growthStrings";
import { useT } from "../../lib/i18n";
import { isPrecious } from "./looks";
import GrowthMedal from "./GrowthMedal";
import GrowthScene from "./GrowthScene";
import "./growth.css";

export default function GrowthCard({ hit, size = 132, animate, dated }: { hit: GrowthEventHit; size?: number; animate?: boolean; dated?: boolean }) {
  const T = useT();
  const precious = isPrecious(hit);
  const fig = growthFigure(hit);
  const src = hit.evidence.docTitle && hit.type !== "material" ? `《${hit.evidence.docTitle}》` : "";
  return (
    <div className={`gc${animate ? " is-minting" : ""}${precious ? " is-precious" : ""}`} data-growth-card={hit.type}>
      <GrowthMedal hit={hit} size={size} animate={animate} />
      <div className="gc-words">
        <p className="gc-name">{growthMedalName(hit.type)}{precious && <span className="gc-rare">{T("珍稀")}</span>}{dated ? <span>{growthRecordFullDate(hit.triggerAt)}</span> : null}</p>
        {fig && <p className="gc-figure"><b>{fig.value}</b><span>{fig.unit}</span></p>}
        <p className="gc-text" data-growth-text>{growthEventText(hit)}</p>
        {src && <p className="gc-src" title={src}>{src}</p>}
      </div>
      <GrowthScene hit={hit} />
    </div>
  );
}
