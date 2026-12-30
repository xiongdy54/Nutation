// v49.293 / D466：制卡浮窗的候选卡（纯函数）。遮挡卡的正反两面都是完整组件，只差 mask；
// 同一组件的卡共用同源键，错开日期复习。
import type { CardDraft } from "../cards";
import { t } from "../i18n";
import { DIAGRAMS } from "./diagram";
import { diagramOf } from "./diagramFrom";
import { getField, listFields, type FieldPath } from "./fields";
import { hasPath, maskAnswers, maskable } from "./mask";
import { componentFence, parseUIBlock, type UIBlock } from "./spec";

export interface DeckCard {
  id: string;
  draft: CardDraft;
  /** 遮挡卡：在共用大图上预览 */
  paths?: FieldPath[];
  /** 以完整组件为背面的提问卡 */
  ask?: boolean;
  own?: boolean;
  ai?: boolean;
}

/** FNV-1a 32 位 */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

const bare = (block: UIBlock): UIBlock => ({ ...block, mask: undefined });
/** 组件身份：只看内容，不看后来查到的图片与读音 */
export const deckKey = (block: UIBlock): string => `nui:${hash(JSON.stringify({ ...block, mask: undefined, frozen: undefined }))}`;

const base = (block: UIBlock, sourceTitle?: string | null): Pick<CardDraft, "cardType" | "cloze" | "sourceRef" | "prioritySuggestion" | "siblingKey"> => ({
  cardType: "qa",
  cloze: null,
  sourceRef: sourceTitle ? { title: sourceTitle } : null,
  prioritySuggestion: 50,
  siblingKey: deckKey(block)
});

export const maskId = (paths: readonly FieldPath[]): string => `mask:${paths.map((p) => p.join(".")).sort().join("+")}`;

/** 一处或多处文字合成一张遮挡卡；没有可遮的文字 → null */
export function maskCard(block: UIBlock, paths: readonly FieldPath[], opts: { sourceTitle?: string | null; own?: boolean; ai?: boolean } = {}): DeckCard | null {
  const ok = paths.filter((p) => maskable(block, p));
  if (!ok.length) return null;
  return {
    id: maskId(ok),
    paths: ok,
    draft: {
      ...base(block, opts.sourceTitle),
      front: componentFence({ ...bare(block), mask: { paths: ok } }),
      back: componentFence({ ...bare(block), mask: { paths: ok, show: true } })
    },
    ...(opts.own ? { own: true } : {}),
    ...(opts.ai ? { ai: true } : {})
  };
}

/** 自己写的问题：背面为完整组件 */
export function askCard(block: UIBlock, question: string, opts: { sourceTitle?: string | null; own?: boolean; ai?: boolean } = {}): DeckCard | null {
  const q = question.trim();
  if (!q) return null;
  return {
    id: `ask:${hash(q)}`,
    ask: true,
    draft: { ...base(block, opts.sourceTitle), front: q, back: componentFence(bare(block)) },
    ...(opts.own ? { own: true } : {}),
    ...(opts.ai ? { ai: true } : {})
  };
}

const CHART_CARDS = 40;
/** 图表的预制卡：重点各一张在前，其余节点、关系、数值随后，最后回忆整张图。其他组件没有 */
export function chartCards(block: UIBlock, sourceTitle?: string | null): DeckCard[] {
  const chart = diagramOf(block);
  if (!chart) return [];
  const last = (p: FieldPath) => p[p.length - 1];
  const rank = (path: FieldPath): number | null => {
    const leaf = last(path), at = String(path[0]);
    if (at === "title" || at === "unit" || at === "note" || at === "x" || at === "y") return null;
    if (at === "edges") return leaf === "label" ? 4 : leaf === "value" ? 5 : null;
    if (leaf === "note" || leaf === "detail" || leaf === "tag" || leaf === "kind" || leaf === "name" && at === "nodes") return null;
    if (path.includes("values") || leaf === "value") return 5;
    if (at === "lanes" || at === "groups" && path.length === 3 || at === "cols" || at === "root" && path.length === 2 || at === "corners") return 3;
    if (path.includes("cells")) return typeof getField(block, path) === "number" ? 5 : 2;
    if (leaf === "time") return 2;
    if (at === "series") return 3;
    return 1;
  };
  const rows = listFields(bare(block)).flatMap(({ path }, i) => {
    const r = rank(path);
    if (r === null) return [];
    const own = getField(block, path.slice(0, -1)) as { key?: unknown } | undefined;
    return [{ path, i, r: own?.key === true && r <= 2 ? 0 : r }];
  }).sort((a, b) => a.r - b.r || a.i - b.i);
  const seen = new Set<string>();
  const out = rows.flatMap(({ path }) => {
    // 同一文字在图上出现几次，遮住时会一起遮，只出一张
    const text = String(getField(block, path)), id = typeof getField(block, path) === "number" ? path.join(".") : text;
    if (seen.has(id)) return [];
    seen.add(id);
    const card = maskCard(block, [path], { sourceTitle });
    return card ? [card] : [];
  }).slice(0, CHART_CARDS);
  const whole = block.title ? askCard(block, t("回忆并说出这张图的全部内容：{title}（{kind}）", { title: block.title, kind: t(DIAGRAMS[chart.kind][0]) }), { sourceTitle }) : null;
  return whole ? [...out, whole] : out;
}

/** 列表里一行的答案文字 */
export const maskText = (block: UIBlock, paths: readonly FieldPath[]): string => maskAnswers(block, paths).join("、");

/** 自己制的卡排在最前；同一张不重复加入 */
export function addCard(cards: readonly DeckCard[], card: DeckCard): DeckCard[] {
  if (cards.some((c) => c.id === card.id)) return [...cards];
  if (!card.own) return [...cards, card];
  return [card, ...cards];
}

export function togglePath(paths: readonly FieldPath[], p: FieldPath): FieldPath[] {
  return hasPath(paths, p) ? paths.filter((x) => !hasPath([x], p)) : [...paths, p];
}

const FENCE = /```nui[^\n]*\n([\s\S]*?)\n```/;
/** 卡面里的组件 */
export function blockOf(markdown: string): UIBlock | null {
  const m = FENCE.exec(markdown);
  const r = m ? parseUIBlock(m[1]) : null;
  return r?.ok ? r.block : null;
}

/** 编辑遮挡卡时，改动过的一面里的组件文字同步到另一面 */
export function syncSides(old: Pick<CardDraft, "front" | "back">, next: Pick<CardDraft, "front" | "back">): Pick<CardDraft, "front" | "back"> {
  const text = (md: string) => { const b = blockOf(md); return b ? JSON.stringify(bare(b)) : null; };
  const put = (md: string, from: string) => {
    const mask = blockOf(md)?.mask;
    const b = blockOf(from);
    return b && mask ? md.replace(FENCE, () => componentFence({ ...bare(b), mask })) : md;
  };
  if (!blockOf(next.front) || !blockOf(next.back)) return next;
  if (text(next.front) !== text(old.front)) return { front: next.front, back: put(next.back, next.front) };
  if (text(next.back) !== text(old.back)) return { front: put(next.front, next.back), back: next.back };
  return next;
}

/** 固定卡型（正反两面各不相同）直接带草稿 */
export const faceCard = (draft: CardDraft, extra: Partial<DeckCard> = {}): DeckCard => ({
  id: `face:${hash([draft.cardType, draft.contextPrefix ?? "", draft.cloze || draft.front, draft.back].join("|"))}`,
  draft,
  ...extra
});

/** 所考文字旁边的内容，帮助在列表里辨认 */
/** 图表里这一处与谁相连、属于哪里；说不出 → null */
function chartPlace(block: UIBlock, at: FieldPath): string | null {
  const b = diagramOf(block)!, i = Number(at[1]);
  const name = (id: string) => [...(b.nodes ?? []), ...(b.lanes ?? []), ...(b.items ?? [])].find((n) => n.id === id)?.label;
  const arrow = (e: { from: string; to: string }) => [name(e.from), name(e.to)].filter(Boolean).join(" → ");
  const own = getField(block, at.slice(0, -1)) as { id?: string; note?: string; time?: string } | undefined;
  if (at[0] === "edges" && b.edges?.[i]) return arrow(b.edges[i]);
  if (at[0] === "nodes") {
    if (own?.note) return own.note;
    const link = b.edges?.find((e) => e.to === own?.id) ?? b.edges?.find((e) => e.from === own?.id);
    return link ? arrow(link) : "";
  }
  if (at[0] === "series") return [b.series?.[i]?.name, b.labels?.[Number(at[3])]].filter(Boolean).join(" · ");
  if (at[0] === "rows" && at[2] === "cells") return [b.rows?.[i]?.label, b.cols?.[Number(at[3])]].filter(Boolean).join(" · ");
  if (at[0] === "root") return at.length > 3 ? (getField(block, at.slice(0, -3)) as { label?: string } | undefined)?.label ?? null : null;
  if (at[0] === "items" || at[0] === "labels" || at[0] === "cols" || at[0] === "lanes") return [own?.time, own?.note].filter((x) => typeof x === "string").join(" · ");
  return null;
}

export function maskContext(block: UIBlock, paths: readonly FieldPath[]): string {
  const first = paths[0];
  if (!first) return "";
  const place = diagramOf(block) && chartPlace(block, first);
  if (place != null) return place;
  const all = listFields(bare(block)).filter((f) => !hasPath(paths, f.path));
  const parent = first.slice(0, -1).join(".");
  const near = all.filter((f) => f.path.length === first.length && f.path.slice(0, -1).join(".") === parent);
  return (near.length ? near : all).slice(0, 3).map((f) => f.text).join(" · ");
}

/** 文字题面里的空，与输入题的写法一致 */
export const CUE_BLANK = "[...]";
/** 遮挡卡的文字题面：旁边的内容，所考文字换成空格，不露答案 */
export function maskCue(block: UIBlock, paths: readonly FieldPath[]): string {
  const answers = maskAnswers(block, paths).map((a) => a.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const near = maskContext(block, paths);
  const cue = near.split(/( → | · )/).map((part) => answers.includes(part.trim()) ? CUE_BLANK : answers.filter((a) => a.length > 1).reduce((s, a) => s.split(a).join(CUE_BLANK), part)).join("");
  return cue.includes(CUE_BLANK) ? cue : [cue, CUE_BLANK].filter(Boolean).join(" · ");
}
