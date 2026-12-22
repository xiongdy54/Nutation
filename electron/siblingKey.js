// v49.248 / D421（§4.16 item 5）：有效同源键的唯一推导处。
// 单词卡（带 dict_json 词典快照）按「词」同源，与在哪里制卡无关；其余卡沿用落库的 cards.sibling_key。
// 读取时推导、零写库：存量单词卡（包括独立制卡台制的、sibling_key 为 NULL 的）无需迁移即生效。
"use strict";

function parseDict(dict) {
  if (!dict) return null;
  if (typeof dict === "object") return dict;
  try {
    return JSON.parse(dict);
  } catch {
    return null; // 快照损坏：回落落库键
  }
}

/** 词典快照 → `word:<主语言>:<词形>`；不是有效快照返回 null。dict 接受对象或 JSON 文本。 */
function vocabSiblingKey(dict) {
  const d = parseDict(dict);
  if (!d || typeof d !== "object") return null;
  const raw = [d.normalizedWord, d.word].find((w) => typeof w === "string" && w.trim());
  if (!raw) return null;
  const word = raw.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const lang = typeof d.language === "string" ? d.language.trim().toLowerCase().split(/[-_]/)[0] : "";
  return `word:${lang}:${word}`;
}

/** 有效同源键：词键优先，其次落库键，都没有为 null（不参与延后）。 */
function effectiveSiblingKey(storedKey, dict) {
  return vocabSiblingKey(dict) || storedKey || null;
}

module.exports = { vocabSiblingKey, effectiveSiblingKey };
