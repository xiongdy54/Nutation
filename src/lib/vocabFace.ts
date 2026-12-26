// 语言卡卡面：题头（「日语 → 释义」：给什么、答什么）与题面内容分开。
// 题头存 context_prefix，复习 / 浏览 / 导出共用；题面只放内容本身，不写「拼写：」「请回忆…」。
// 旧模板的卡片不改库，显示时由 vocabFace 归一成同一形式。
export type CueSide = "word" | "phrase" | "pattern" | "example";
const SIDE_LABEL: Record<CueSide, string> = { word: "", phrase: "搭配", pattern: "句型", example: "例句" };
/** 填空类题头 */
const BLANK_CUE = { cloze: "原句填空", example: "例句填空", collocation: "搭配填空", scene: "情景填空" } as const;

/** 题头：ask＝答案是什么（meaning 释义 / form 外语 / rule 接续），heard＝题面只有发音 */
export function cueOf(lang: string, ask: "meaning" | "form" | "both" | "rule" | "contrast" | keyof typeof BLANK_CUE, side: CueSide = "word", heard = false): string {
  const name = `${lang}${SIDE_LABEL[side]}`;
  if (ask in BLANK_CUE) return `${lang} · ${BLANK_CUE[ask as keyof typeof BLANK_CUE]}`;
  if (ask === "contrast") return `${lang} · 辨析`;
  if (ask === "rule") return `${name} → 接续`;
  if (ask === "meaning") return `${name} → 释义`;
  return `${heard ? "听音" : "释义"} → ${name}${ask === "both" ? " · 释义" : ""}`;
}

export interface VocabFace {
  prefix: string;
  front: string;
  /** 挖空题的释义提示（从题面末段拆出，单独以小字显示） */
  hint: string;
}

const LANG_PREFIX = /^(.{1,4}语|中文|词汇)[:：]$/;
const CUE_PREFIX = /^(?:.{1,4}语|中文|外语) · (?:原句|例句|搭配|情景)填空$/;
const HINT = /\n\n（提示：([^\n]*)）\s*$/;

/** 旧句式 → [题头参数, 题面] */
const LEGACY: [RegExp, Parameters<typeof cueOf> extends [string, ...infer R] ? R : never][] = [
  [/^释义：([\s\S]*)（请(?:回忆|输入)[^（）]*拼写）$/, ["form"]],
  [/^拼写：([\s\S]*)（请回忆单词含义）$/, ["meaning"]],
  [/^发音：([\s\S]*)（请回忆[^（）]*拼写与单词含义）$/, ["both", "word", true]],
  [/^发音：([\s\S]*)（请输入听到的[^（）]*单词）$/, ["form", "word", true]],
  [/^搭配：([\s\S]*)（请回忆含义）$/, ["meaning", "phrase"]],
  [/^搭配：([\s\S]*)（请(?:回忆|输入)[^（）]*说法）$/, ["form", "phrase"]],
  [/^句型：「([\s\S]*)」表示什么意思？$/, ["meaning", "pattern"]],
  [/^句型：哪个[^「]*句型表示「([\s\S]*)」？$/, ["form", "pattern"]],
  [/^句型：「([\s\S]*)」的接续形式是什么？$/, ["rule", "pattern"]]
];

/** 只处理语言卡；其余卡片原样返回 */
export function vocabFace(prefix: string | null | undefined, front: string): VocabFace {
  const p = String(prefix ?? "").trim();
  const old = LANG_PREFIX.exec(p);
  if (!old && !CUE_PREFIX.test(p)) return { prefix: p, front, hint: "" };
  const hint = HINT.exec(front);
  const body = hint ? front.slice(0, hint.index) : front;
  if (!old) return { prefix: p, front: body, hint: hint?.[1] ?? "" };
  const lang = old[1] === "词汇" ? "外语" : old[1];
  if (hint) return { prefix: cueOf(lang, "cloze"), front: body, hint: hint[1] };
  for (const [re, args] of LEGACY) {
    const m = re.exec(front.trim());
    if (m) return { prefix: cueOf(lang, ...args), front: m[1].trim(), hint: "" };
  }
  return { prefix: p, front, hint: "" };
}
