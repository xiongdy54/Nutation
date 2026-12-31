// v49.298 / D471：复习面板的知识点选择浮层（移到 / 合并 / 易混共用）。
// 任何输入都有回应：候选、可新建、或一句「没有找到」；回车只作用于当前输入查到的结果，不会选中上一次的候选。
import { useEffect, useRef, useState } from "react";
import { useT } from "../../lib/i18n";
import { isImeComposing } from "../../lib/ime";
import { knowledgeApi } from "../../lib/knowledge";
import { rankKpPicks, type KpPick } from "../../lib/kpPick";

interface Props {
  current: { id: string; label: string; aliases: string[] };
  label: string;
  onPick: (target: KpPick) => Promise<void>;
  /** 给出时允许以输入的名称新建 */
  onCreate?: (label: string) => Promise<void>;
  onClose: () => void;
}

export default function KpPicker({ current, label, onPick, onCreate, onClose }: Props) {
  const T = useT();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; picks: KpPick[]; exact: boolean } | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 候选还没查完就按了回车：查完后再执行 */
  const enterRef = useRef(false);
  const listRef = useRef<HTMLDivElement>(null);
  const q = query.trim();
  const currentId = current.id;

  useEffect(() => {
    let alive = true;
    knowledgeApi
      .listPoints({ query: q, status: "active", limit: q ? 1000 : 13 })
      .then((r) => {
        if (!alive) return;
        setFound({ q, ...rankKpPicks(r.points || [], q, currentId) });
        setActive(0);
      })
      .catch((e) => alive && setError(String((e as Error)?.message || e)));
    return () => {
      alive = false;
    };
  }, [q, currentId]);

  const ready = found?.q === q;
  const isCurrent = !!q && [current.label, ...current.aliases].some((x) => x.trim().toLowerCase() === q.toLowerCase());
  const canCreate = ready && !!onCreate && !!q && !found.exact && !isCurrent;
  const picks = found?.picks ?? [];
  const count = picks.length + (canCreate ? 1 : 0);

  const run = async (i: number) => {
    if (busy || i >= count) return;
    setBusy(true);
    setError(null);
    try {
      if (i < picks.length) await onPick(picks[i]);
      else await onCreate!(q);
    } catch (e) {
      setError(String((e as Error)?.message || e));
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!ready || !enterRef.current) return;
    enterRef.current = false;
    void run(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, found]);
  useEffect(() => {
    listRef.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div className="kp-picker-pop" role="dialog" aria-label={label} data-testid="kp-picker">
      <input
        value={query}
        autoFocus
        disabled={busy}
        placeholder={onCreate ? T("搜索或输入新知识点名称") : T("搜索知识点")}
        aria-label={onCreate ? T("搜索或输入新知识点名称") : T("搜索知识点")}
        onChange={(e) => {
          enterRef.current = false;
          setError(null);
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (!q) return;
            if (ready) void run(active);
            else enterRef.current = true;
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (count) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <div ref={listRef} className="kp-picker-list" role="listbox" aria-label={label}>
        {picks.map((p, i) => (
          <button key={p.id} type="button" role="option" aria-selected={i === active} disabled={busy || !ready} className={`tag-suggest-row${i === active ? " active" : ""}`} onClick={() => void run(i)}>
            <span className="tag-suggest-path">{p.label}</span>
            {p.alias && <span className="tag-suggest-meta">{p.alias}</span>}
          </button>
        ))}
        {canCreate && (
          <button type="button" role="option" aria-selected={active === picks.length} disabled={busy} className={`tag-suggest-row kp-picker-new${active === picks.length ? " active" : ""}`} onClick={() => void run(picks.length)}>
            <span className="tag-suggest-path">{T("新建「{x}」并移过去", { x: q })}</span>
          </button>
        )}
      </div>
      {error ? (
        <div className="kp-picker-hint is-error" role="alert">{error}</div>
      ) : ready && isCurrent ? (
        <div className="kp-picker-hint">{T("「{x}」就是当前知识点", { x: q })}</div>
      ) : ready && !count ? (
        <div className="kp-picker-hint">{q ? T("没有找到「{x}」", { x: q }) : T("还没有其他知识点")}</div>
      ) : null}
    </div>
  );
}
