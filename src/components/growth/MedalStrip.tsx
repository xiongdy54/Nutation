// v49.299 / D472：一排小勋章，点哪枚就在下面看哪枚的图。本轮成果的同类项与勋章柜共用。
import { useState } from "react";
import type { GrowthEventHit } from "../../lib/growth";
import { growthEventText, growthRecordFullDate } from "../../lib/growthStrings";
import GrowthCard from "./GrowthCard";
import GrowthMedal from "./GrowthMedal";

export default function MedalStrip({ hits, label, rest = 0, initial = null }: { hits: GrowthEventHit[]; label?: string; rest?: number; initial?: string | null }) {
  const [open, setOpen] = useState<string | null>(initial);
  const shown = hits.find((h) => h.key === open);
  const single = initial !== null && hits.length === 1;
  return (
    <div className="gm-strip-wrap">
      {!single && (
        <div className="gm-strip">
          {label && <span className="gm-strip-label">{label}</span>}
          {hits.map((h) => (
            <button key={h.key} type="button" className="gm-pick" aria-pressed={h.key === open} data-growth-pick={h.type}
              aria-label={`${growthEventText(h)} ${growthRecordFullDate(h.triggerAt)}`} title={h.evidence.docTitle ? `《${h.evidence.docTitle}》` : growthRecordFullDate(h.triggerAt)}
              onClick={() => setOpen((k) => (k === h.key && initial === null ? null : h.key))}>
              <GrowthMedal hit={h} size={46} />
            </button>
          ))}
          {rest > 0 && <span className="gm-strip-rest">+{rest}</span>}
        </div>
      )}
      {shown && <GrowthCard key={shown.key} hit={shown} size={132} animate dated />}
    </div>
  );
}
