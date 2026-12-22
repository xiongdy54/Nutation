"use strict";
// v49.237 / D410：卡片 / 摘录 / 批注 / 日记文本里的 bookasset://<itemId>/<file> 引用抽取（纯函数，无 DB 依赖）。
// 与渲染层 src/lib/media/audioToken.ts 的 extractBookassetRefs 同口径（主进程不打包 TS，独立一份纯 JS）。
const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const FILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/;
const REF_RE = /bookasset:\/\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,254})/g;

/** 抽取一段文本里的全部资产引用（返回 `<itemId>/<file>`，保序去重） */
function extractAssetRefs(text) {
  const out = [];
  const seen = new Set();
  const s = typeof text === "string" ? text : "";
  REF_RE.lastIndex = 0;
  let m;
  while ((m = REF_RE.exec(s))) {
    const ref = `${m[1]}/${m[2]}`;
    if (!seen.has(ref)) {
      seen.add(ref);
      out.push(ref);
    }
  }
  return out;
}

/** 多段文本合并抽取 → Set（`<itemId>/<file>`） */
function extractRefsFromTexts(texts) {
  const set = new Set();
  for (const t of texts || []) {
    if (typeof t !== "string" || !t) continue;
    for (const ref of extractAssetRefs(t)) set.add(ref);
  }
  return set;
}

/** 校验 `<itemId>/<file>` 形状（防越界；与 bookassetPath.js 的 resolveAssetFile 同口径） */
function isValidAssetRef(ref) {
  if (typeof ref !== "string") return false;
  const i = ref.indexOf("/");
  if (i <= 0) return false;
  const itemId = ref.slice(0, i);
  const file = ref.slice(i + 1);
  return ITEM_ID_RE.test(itemId) && FILE_RE.test(file);
}

module.exports = { extractAssetRefs, extractRefsFromTexts, isValidAssetRef };
