import { cardsApi, lintCard, similaritySearch } from "./cards";
import type { OcclusionShape } from "./occlusion";
import type { AnswerSpec } from "./typedAnswer";

/** 手动建卡写入面（字段名照 `CardRecord`；写库时恒记 generatedBy="manual"） */
export interface CardUpsert {
  noteText: string;
  cardType: string;
  frontMarkdown: string;
  backMarkdown: string;
  clozeOrds: number[];
  cardOrd: number;
  occlusionJson: {
    rects: { x: number; y: number; w: number; h: number; ord: number }[];
    assetPath: string;
    shapes?: OcclusionShape[] | null;
    /** v30：区域归属——"shared"=全图区域共享（cardOrd 单区 accent）；缺省=每卡自带。D98 编辑器共遮呈现写入 */
    regionScope?: string;
  } | null;
  contextPrefix: string | null;
  contextRef: Record<string, unknown> | null;
  mnemonic: string | null;
  sourceRef: { title?: string; author?: string } | null;
  dateStamp: string | null;
  priority: number;
  tags: string[];
  domain: string[];
  knowledgePointId: string | null;
  siblingKey: string | null;
  answerSpec?: AnswerSpec | null;
}

export type CardLintInput = NonNullable<Parameters<typeof lintCard>[0]>;

export interface ManualCardInput {
  card: CardUpsert;
  lint: CardLintInput;
  /** 相似检索：缺省用 card.frontMarkdown 查、取前 2 条（与既有建卡链一致） */
  similarity?: { text?: string; k?: number };
}

/** 手动建卡三步：lint → 写库 → 批量 addIssues → 相似检索记 S1。
 *  抽自 `Reader.tsx` 的 `createSingleCard`，三步顺序与文案原样未改。
 *  D276（审计 #56）：lint 问题由逐条 addIssue（N 次 checkpoint）改为一次 addIssues 批量（1 次）；
 *  S1 仍单发——依赖 lint 写入之后的异步相似检索，保持既有顺序与错误路径行为。 */
export async function createManualCard(input: ManualCardInput): Promise<{ id: string }> {
  const { card, lint } = input;
  const issues = lintCard(lint);
  const created = await cardsApi.create({ ...card, generatedBy: "manual" });
  await cardsApi.addIssues(issues.map((issue) => ({ cardId: created.id, ...issue, source: "lint" })));
  const similar = await similaritySearch.findSimilar(
    input.similarity?.text ?? card.frontMarkdown,
    input.similarity?.k ?? 2
  );
  if (similar.length > 0) {
    await cardsApi.addIssue({
      cardId: created.id,
      ruleId: "S1",
      severity: "warn",
      message: `与已有卡相似（${Math.round(similar[0].score * 100)}%）：「${similar[0].front.slice(0, 30)}…」`,
      source: "lint"
    });
  }
  return created;
}
