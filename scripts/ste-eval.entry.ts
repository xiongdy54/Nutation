// D334 离线评测入口（scripts/ste-eval.mjs 用 esbuild 打包后在系统 Node 里加载）。
// 装配逻辑与 src/lib/cards.ts「简明解读」分支逐项一致：模板槽位替换、程序切句、来源与前后文、范例选择。
import { formatProfile, resolveProfile } from "../src/lib/steProfiles";
import { explainContextBlocks, explainGroundText, type ExplainContext } from "../src/lib/explainContext";
import { parseSteJson, renderSteMarkdown, splitSentences, steLimitText, steLint, steNeedsRepair, steOutLangOf, steRepairPrompt, steScore } from "../src/lib/steJson";
import { steExampleBlock, steExampleBlockV7 } from "../src/lib/steExamples";

const LANG_NAME: Record<string, string> = { "zh-Hans": "中文", "zh-Hant": "繁體中文", en: "English", ja: "日本語" };

export interface EvalItem {
  id: string;
  kind: string;
  matLang: string;
  text: string;
  context?: ExplainContext;
}

export function buildMessages(tpl: string, item: EvalItem, outLang: string) {
  const contract: "v6" | "v7" = tpl.includes('"rewrites"') ? "v7" : "v6";
  const lang = steOutLangOf(outLang);
  const sys = tpl
    .split("{{OUTPUT_LANG_NAME}}").join(LANG_NAME[outLang] ?? outLang)
    .replace("{{ANALYSIS_PROFILE}}", formatProfile(resolveProfile(item.matLang)))
    .replace("{{OUTPUT_PROFILE}}", formatProfile(resolveProfile(outLang)))
    .split("{{SENTENCE_LIMIT}}").join(steLimitText(lang))
    .split("{{EXAMPLE}}").join(contract === "v7" ? steExampleBlockV7(lang, item.matLang, item.text) : steExampleBlock(lang));
  const split = splitSentences(item.text);
  const sentences = split.length ? split : [item.text.trim()];
  const ctxBlocks = explainContextBlocks(item.text, item.context ?? null);
  const user = [
    `【原句】（共 ${sentences.length} 句）\n${sentences.map((s, i) => `[${i + 1}] ${s}`).join("\n")}`,
    ...ctxBlocks,
    `【材料语言】${item.matLang}`,
    `【解读语言】${outLang}（${LANG_NAME[outLang] ?? outLang}）`
  ].join("\n\n");
  const lintCtx = { outLang, sentences, source: item.text, context: explainGroundText(item.context ?? null), contract };
  return { sys, user, lintCtx, contract };
}

export function evaluate(raw: string, lintCtx: Parameters<typeof steLint>[1], outLang: string) {
  const { doc } = parseSteJson(raw);
  const v = steLint(doc, lintCtx);
  return { violations: v, score: steScore(v), needsRepair: steNeedsRepair(v), markdown: doc ? renderSteMarkdown(doc, outLang) : raw, repairPrompt: steRepairPrompt(v) };
}
