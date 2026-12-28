// v49.266 / D439：词典候选卡列表——本地预制卡先出，AI 卡片逐张追加在末尾。
// v49.267 / D440：素材随点选增减；编辑、已接受与 AI 结果按卡片记住，增减其他卡不受影响。
import { useEffect, useMemo, useRef, useState } from "react";
import { aiConfigUsable, aiGateway } from "../lib/ai";
import type { CardDraft } from "../lib/cards";
import { editVocabDraft, vocabDraftToCardDraft, type DictionaryEntry, type ReadingContext, type VocabDraft } from "../lib/dict";
import type { MdictHit } from "../lib/dictClient";
import type { CardPart } from "../lib/dictParts";
import { useT } from "../lib/i18n";
import { steOutputLangName } from "../lib/steProfiles";
import { AUTO_CONTRAST, aiCardJobs, runAiCards, type AiCardJob } from "../lib/vocabAi";
import { CARD_PRESETS, buildPresetDrafts } from "../lib/vocabPresets";
import CardSuggestions from "./genui/CardSuggestions";

export type AcceptVocab = (entry: DictionaryEntry, ctx: ReadingContext, draft: VocabDraft) => Promise<void>;
interface ListedCard { key: string; draft: VocabDraft; entry: DictionaryEntry; group: number }

/** 停留片刻才请求，连续点选或快速切换词典时不浪费额度 */
const SETTLE_MS = 600;
const RANK = new Map(CARD_PRESETS.map((p, i) => [p.kind, i]));
const keyOf = (d: VocabDraft) => [d.kind, d.front, d.back].join("\u0000");

/** 本地卡片：按词条分组，组内按卡型排列，同卡型按条目顺序 */
export function localCards(parts: CardPart[], reading: ReadingContext): ListedCard[] {
  const seen = new Set<string>();
  return parts
    .flatMap((p) => buildPresetDrafts(p.entry, reading, p.kinds).map((draft) => ({ key: keyOf(draft), draft, entry: p.entry, group: p.group })))
    .filter((c) => !seen.has(c.key) && !!seen.add(c.key))
    .sort((a, b) => a.group - b.group || RANK.get(a.draft.kind)! - RANK.get(b.draft.kind)!);
}
/** 多个词条时，每组卡片上方的小标题 */
export function groupTitle(hit: MdictHit, group: number): string {
  const e = hit.entries[group];
  return [e.word, e.section || e.reading].filter(Boolean).join(" · ");
}

export default function DictCards({ parts, hit, reading, acceptedKeys, onAccept }: {
  parts: CardPart[];
  hit: MdictHit;
  reading: ReadingContext;
  /** 本次查词已接受的卡（改选条目 / 换词典再回来仍标为已接受） */
  acceptedKeys: Set<string>;
  onAccept: AcceptVocab;
}) {
  const T = useT();
  const [, refresh] = useState(0);
  const redraw = () => setTimeout(() => alive.current && refresh((n) => n + 1), 0);
  const alive = useRef(true);
  const [edits, setEdits] = useState<Map<string, VocabDraft>>(() => new Map());
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(new Set<string>());
  const local = useMemo(() => localCards(parts, reading), [parts, reading]);

  // ---------- AI ----------
  const jobs = useMemo(() => {
    const seen = new Set<string>();
    return parts
      .flatMap((p) => aiCardJobs(p.entry, reading, p.kinds, steOutputLangName()).map((job) => ({ id: JSON.stringify(job.messages), job, part: p })))
      .filter((j) => !seen.has(j.id) && !!seen.add(j.id))
      .sort((a, b) => a.part.group - b.part.group || RANK.get(a.job.kind)! - RANK.get(b.job.kind)!);
  }, [parts, reading]);
  /** 请求状态：run＝进行中，fail＝失败，数组＝已返回 */
  const state = useRef(new Map<string, "run" | "fail" | VocabDraft[]>());
  const stops = useRef(new Set<() => void>());
  const [noAi, setNoAi] = useState(false);
  // 点选的近义词全部处理；默认列出的只自动处理前几个，其余由用户继续
  const spare = jobs.filter((j) => j.job.kind === "aiContrast" && !j.part.picked).slice(AUTO_CONTRAST);
  const auto = jobs.filter((j) => !spare.includes(j));

  function run(list: typeof jobs) {
    if (!list.length) return;
    const ids = new Map<AiCardJob, string>(list.map((j) => [j.job, j.id]));
    list.forEach((j) => state.current.set(j.id, "run"));
    redraw();
    const stop = runAiCards(list.map((j) => j.job), (messages, onCancel) => aiGateway.chat(messages, undefined, 0.3, undefined, onCancel, "card_gen"), {
      cards: (drafts, job) => { state.current.set(ids.get(job)!, drafts); redraw(); },
      failed: (job) => { state.current.set(ids.get(job)!, "fail"); redraw(); },
      settled: () => { stops.current.delete(stop); },
    });
    stops.current.add(stop);
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stops.current.forEach((stop) => stop());
      stops.current.clear();
      for (const [id, v] of state.current) if (v === "run") state.current.delete(id);
    };
  }, []);
  const wanted = auto.map((j) => j.id).join("\n");
  useEffect(() => {
    if (!wanted) return setNoAi(false);
    let live = true;
    const timer = window.setTimeout(() => {
      void aiGateway.getConfig().then((cfg) => {
        if (!live) return;
        const usable = aiConfigUsable(cfg);
        setNoAi(!usable);
        if (usable) run(auto.filter((j) => !state.current.has(j.id)));
      }, () => {});
    }, SETTLE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // 只随需要请求的内容变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const running = jobs.some((j) => state.current.get(j.id) === "run");
  const failed = jobs.filter((j) => state.current.get(j.id) === "fail");
  const rest = spare.filter((j) => !state.current.has(j.id));
  const made: ListedCard[] = jobs.flatMap((j) => {
    const got = state.current.get(j.id);
    return Array.isArray(got) ? got.map((draft) => ({ key: keyOf(draft), draft, entry: j.part.entry, group: j.part.group })) : [];
  });

  async function accept(card: ListedCard) {
    if (pending.current.has(card.key) || acceptedKeys.has(card.key)) return;
    pending.current.add(card.key);
    setError(null);
    acceptedKeys.add(card.key);
    redraw();
    try {
      await onAccept(card.entry, reading, edits.get(card.key) ?? card.draft);
    } catch (err) {
      acceptedKeys.delete(card.key);
      setError(T("生成失败：{msg}", { msg: err instanceof Error ? err.message : String(err) }));
    } finally {
      pending.current.delete(card.key);
      redraw();
    }
  }

  /** 每张卡各自一个候选组件：增减其他卡时，正在编辑的内容不会错位 */
  const show = (card: ListedCard, ai: boolean) => {
    const draft = edits.get(card.key) ?? card.draft;
    return (
      <CardSuggestions
        key={card.key}
        showLint={false}
        panel={{
          kind: "cards",
          drafts: [{ ...vocabDraftToCardDraft(draft), dictJson: { language: card.entry.language, kind: draft.kind } as CardDraft["dictJson"] }],
          accepted: new Set(acceptedKeys.has(card.key) ? [0] : []),
          aiMade: new Set(ai ? [0] : []),
          running: false,
        }}
        onAccept={() => accept(card)}
        onAcceptOcclusion={async () => {}}
        onEdit={(_index, patch) => setEdits((prev) => new Map(prev).set(card.key, editVocabDraft(draft, patch)))}
        onSearchBackground={() => {}}
      />
    );
  };

  const unusable = parts.filter((p) => p.picked && !p.kinds.some((k) => k.startsWith("ai")) && !buildPresetDrafts(p.entry, reading, p.kinds).length).length;
  if (!local.length && !made.length && !running && !failed.length && !rest.length && !noAi && !unusable) return null;
  return (
    <div className="dict-cards">
      {error && <div className="ai-error">{error}</div>}
      {local.flatMap((card, i) => [
        ...(hit.entries.length > 1 && card.group !== local[i - 1]?.group ? [<h6 key={`g${card.group}`} className="dict-cards-title">{groupTitle(hit, card.group)}</h6>] : []),
        show(card, false),
      ])}
      {made.map((card) => show(card, true))}
      {(running || failed.length > 0 || noAi || rest.length > 0 || unusable > 0) && (
        <div className="dict-ai" role="status" data-running={running || undefined}>
          {unusable > 0 && <span>{T("{n} 条所选内容里找不到这个词，无法制卡", { n: unusable })}</span>}
          {running && <span>{T("AI 卡片生成中…")}</span>}
          {!running && failed.length > 0 && (
            <>
              <span>{T("{n} 张 AI 卡片未能生成", { n: failed.length })}</span>
              <button type="button" className="dict-more" onClick={() => run(failed)}>{T("重试")}</button>
            </>
          )}
          {noAi && <span>{T("尚未配置 AI 服务，AI 卡片未生成")}</span>}
          {!running && !noAi && rest.length > 0 && (
            <button type="button" className="dict-more" onClick={() => run([...failed, ...rest])}>{T("继续辨析其余 {n} 个近义词", { n: rest.length })}</button>
          )}
        </div>
      )}
    </div>
  );
}
