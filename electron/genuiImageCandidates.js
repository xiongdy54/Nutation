// D369 / D464：人物肖像在没有节点编号时，按名称在本地知识全谱里定位。只读本地，绝不联网；其他对象的配图不经这里。
"use strict";

const atlas = require("./atlas");

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const COMPATIBLE_KINDS = {
  person: ["person"], taxon: ["taxon"], work: ["work"], document: ["work"], event: ["event"],
  building: ["place", "artifact"], place: ["place", "artifact"], artifact: ["artifact"], flag: ["artifact"],
  anatomy: ["concept", "artifact"], chemical: ["concept", "artifact"], astronomy: ["concept", "artifact"],
  structure: ["concept", "artifact"], object: ["concept", "artifact"]
};
function localMatcher() {
  const { db } = atlas.openHandle();
  if (!db) return null;
  const parentIndex = db.prepare("SELECT name FROM pragma_index_list('node') WHERE partial = 0").all()
    .some(({ name }) => db.prepare(`PRAGMA index_info("${name.replace(/"/g, '""')}")`).all().some((col) => col.seqno === 0 && col.name === "parent"));
  const hasChildren = parentIndex && db.prepare("SELECT 1 FROM node WHERE parent = ? AND id != ? LIMIT 1 OFFSET 19");
  const lookups = new Map();
  return (key, { alias = "", kind } = {}) => {
    const compatible = kind && Object.hasOwn(COMPATIBLE_KINDS, kind) ? COMPATIBLE_KINDS[kind] : null;
    if (kind && !compatible) return null;
    if (!lookups.has(kind)) {
      const kindFilter = compatible ? `AND n.kind IN (${compatible.map(() => "?").join(",")})` : "";
      lookups.set(kind, db.prepare(`SELECT n.id, n.kind, n.rank, n.parent, n.y0, n.y1, n.zh, n.en, m.w
        FROM name m JOIN node n ON n.id = m.node
        WHERE m.norm = ? AND NOT coalesce(n.redirect, 0)
        AND (? = '' OR EXISTS (SELECT 1 FROM name a WHERE a.norm = ? AND a.node = m.node))
        ${kindFilter} ORDER BY m.w DESC, n.id LIMIT 2`));
    }
    const matches = lookups.get(kind).all(key, alias, alias, ...(compatible || []));
    const [node, other] = compatible ? matches : matches.filter((row) => row.kind !== "organization");
    if (!node || (other && node.w - other.w + 1e-9 < 0.6)) return null;
    if (node.kind === "concept" && node.parent === node.id) return null;
    if (node.kind === "organization") return null;
    if (hasChildren && [...key].length <= (CJK.test(key) ? 3 : 8) && hasChildren.get(node.id, node.id)) return null;
    return node;
  };
}

function resolveImageNode({ subject, kind, alias } = {}) {
  const key = atlas.norm(subject);
  const aliasKey = atlas.norm(alias);
  if (!key || !kind || (alias && !aliasKey)) return null;
  const match = localMatcher();
  if (!match) return null;
  // AI 按上下文给出完整名称 + 另一语言名：先要求两名同指一个节点（最准），再分别单独解析
  const node = (aliasKey && match(key, { alias: aliasKey, kind })) || match(key, { kind }) || (aliasKey && match(aliasKey, { kind }));
  if (!node) return null;
  const qid = `Q${node.id}`;
  return { qid, zh: node.zh, en: node.en, ...atlas.imagesOf(qid) };
}

module.exports = { resolveImageNode };
