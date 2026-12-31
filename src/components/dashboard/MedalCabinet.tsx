// v49.299 / D472：勋章柜。按种类陈列：拿到的可点开看当时的图与日期，没拿到的只有轮廓和条件。
// 枚数与图数据来自 overview.medals（由复习记录现算，不落表；撤销评分后随之消失）。
import { useState } from "react";
import type { GrowthEventType, GrowthMedalShelf } from "../../lib/growth";
import { growthMedalKinds, growthMedalName } from "../../lib/growthStrings";
import { useT } from "../../lib/i18n";
import GrowthMedal from "../growth/GrowthMedal";
import MedalStrip from "../growth/MedalStrip";
import "../growth/growth.css";

export default function MedalCabinet({ shelves }: { shelves: GrowthMedalShelf[] }) {
  const T = useT();
  const [open, setOpen] = useState<GrowthEventType | null>(null);
  const kinds = growthMedalKinds();
  const byType = new Map(shelves.map((s) => [s.type, s]));
  const got = kinds.filter((k) => byType.has(k.type)).length;
  const shelf = open ? byType.get(open) : undefined;
  return (
    <section className="cab" data-medal-cabinet>
      <header className="cab-head">
        <h3>{T("勋章柜")}</h3>
        <span>{T("已收集 {n} / {total} 种", { n: got, total: kinds.length })}</span>
      </header>
      <ul className="cab-grid">
        {kinds.map(({ type, hint }) => {
          const s = byType.get(type);
          return (
            <li key={type}>
              {s ? (
                <button type="button" className="cab-cell" aria-expanded={open === type} data-cabinet-medal={type} title={hint} onClick={() => setOpen(open === type ? null : type)}>
                  <GrowthMedal hit={s.items[0]} size={108} />
                  <b>{growthMedalName(type)}</b>
                  <span>{T("{n} 枚", { n: s.count })}</span>
                </button>
              ) : (
                <div className="cab-cell is-empty" data-cabinet-empty={type}>
                  <GrowthMedal ghost={type} size={108} />
                  <b>{growthMedalName(type)}</b>
                  <span>{hint}</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {shelf && (
        <div className="cab-detail" data-cabinet-detail={shelf.type}>
          <MedalStrip key={shelf.type} hits={shelf.items} rest={shelf.count - shelf.items.length} initial={shelf.items[0].key} />
        </div>
      )}
    </section>
  );
}
