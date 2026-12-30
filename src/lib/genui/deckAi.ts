// v49.293 / D466：「AI 出题」。AI 只决定考哪里、问什么；卡面仍是原组件，由本地生成。
import { askCard, maskCard, type DeckCard } from "./deck";
import { listFields, type Field } from "./fields";
import { maskable } from "./mask";
import type { UIBlock } from "./spec";

const CARDS_MAX = 8;
const fieldsOf = (block: UIBlock): Field[] => listFields({ ...block, mask: undefined, frozen: undefined });

export function deckMessages(block: UIBlock, outputLang: string): { role: "system" | "user"; content: string }[] {
  const rows = fieldsOf(block).map((f, i) => `${i}${maskable(block, f.path) ? "" : "（不可遮）"}：${f.text}`);
  return [
    {
      role: "system",
      content: `你为一份图示选择值得记忆的考点。只输出 JSON：{"cards":[{"mask":[编号]},{"ask":"问题"}]}。
- mask：遮住这些编号的文字让人回忆。一张只考一件事，通常一个编号；必须一起回忆时才放多个。遮住后，其余内容要足以推出答案。
- ask：答案能在图示里直接找到的问题，用${outputLang}书写，一句话，不泄露答案。
- 按重要程度排序，最多 ${CARDS_MAX} 张。只考核心内容，不考标题和修饰语，不添加图示以外的知识。`
    },
    { role: "user", content: `图示类型：${block.type}${block.title ? `\n标题：${block.title}` : ""}\n\n${rows.join("\n")}` }
  ];
}

export function parseDeckAnswer(answer: string, block: UIBlock, sourceTitle?: string | null): DeckCard[] {
  let list: unknown;
  try {
    list = (JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as { cards?: unknown }).cards;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const fields = fieldsOf(block);
  const out: DeckCard[] = [];
  for (const x of list.slice(0, CARDS_MAX) as { mask?: unknown; ask?: unknown }[]) {
    const paths = Array.isArray(x?.mask) ? x.mask.flatMap((n) => (Number.isInteger(n) && fields[n as number] ? [fields[n as number].path] : [])) : [];
    const card = paths.length ? maskCard(block, paths, { sourceTitle, ai: true }) : typeof x?.ask === "string" ? askCard(block, x.ask.slice(0, 200), { sourceTitle, ai: true }) : null;
    if (card && !out.some((c) => c.id === card.id)) out.push(card);
  }
  return out;
}
