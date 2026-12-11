// D369 / T6：生成式 UI 配图候选。候选只来自本地 Atlas，绝不联网。
"use strict";

const atlas = require("./atlas");

const IMAGE_TABLES = ["img", "img_ext", "img_wp"];
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const LATIN_WORD = /[\p{Script=Latin}\p{N}]/u;
const COMPATIBLE_KINDS = {
  person: ["person"], taxon: ["taxon"], work: ["work"], document: ["work"], event: ["event"],
  building: ["place", "artifact"], place: ["place", "artifact"], artifact: ["artifact"], flag: ["artifact"],
  anatomy: ["concept", "artifact"], chemical: ["concept", "artifact"], astronomy: ["concept", "artifact"],
  structure: ["concept", "artifact"], object: ["concept", "artifact"]
};
const EXT_PROPS = {
  chemical: ["P662"],
  taxon: ["P3151", "P846"],
  work: ["P3634", "P4610"]
};

function kindFor(node, props, ext) {
  // Atlas's coarse concept type cannot distinguish anatomical diagrams from mechanical ones.
  if (node.id === 201363 && COMPATIBLE_KINDS.anatomy.includes(node.kind)) return "anatomy";
  switch (node.kind) {
    case "concept":
      if (props.has("P117") || props.has("P8224") || ext.P662) return "chemical";
      if (props.has("P491")) return "astronomy";
      if (props.has("P5555") || props.has("P2713")) return "structure";
      return "object";
    case "artifact":
      return ["P41", "P94", "P4004", "P154", "P158"].some((prop) => props.has(prop)) ? "flag" : "artifact";
    case "place":
      return ["P3311", "P5775", "P8592"].some((prop) => props.has(prop)) ? "building" : "place";
    case "work":
      return (props.has("P996") || props.has("P3030")) && !props.has("P18") ? "document" : "work";
    default:
      return node.kind;
  }
}

// 把 Atlas 召回的规范化名称映回原文，确保提示词可照抄真实的拼写和别名。
function recall(text) {
  if (!text) return new Map();
  const keys = new Set();
  for (const hit of atlas.candidates(text, { limit: 200 })) {
    if (hit.matched) keys.add(hit.matched);
    for (const { norm } of hit.matches) keys.add(norm);
  }
  let folded = "";
  const starts = [];
  const ends = [];
  let offset = 0;
  for (const char of text) {
    const normalized = atlas.norm(char);
    if (CJK.test(char) && normalized.length === 1) keys.add(normalized);
    for (let i = 0; i < normalized.length; i++) {
      starts.push(offset);
      ends.push(offset + char.length);
    }
    folded += normalized;
    offset += char.length;
  }
  const matched = new Map();
  for (const key of keys) {
    if (!key) continue;
    for (let at = folded.indexOf(key); at >= 0; at = folded.indexOf(key, at + 1)) {
      const start = starts[at];
      const end = ends[at + key.length - 1];
      const name = text.slice(start, end);
      if (name.length > 60 || /[〈〉]|:\/\/|www\.|^[/]|^data:/i.test(name) || atlas.norm(name) !== key) continue;
      if (!CJK.test(key) && (LATIN_WORD.test(text[start - 1] || "") || LATIN_WORD.test(text[end] || ""))) continue;
      matched.set(key, name);
      break;
    }
  }
  return matched;
}

function localMatcher(requireImages) {
  const { db } = atlas.openHandle();
  if (!db) return null;
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  if (requireImages && !IMAGE_TABLES.every((name) => table.get(name))) return null;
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
  const match = localMatcher(false);
  if (!match) return null;
  // AI 按上下文给出完整名称 + 另一语言名：先要求两名同指一个节点（最准），再分别单独解析
  const node = (aliasKey && match(key, { alias: aliasKey, kind })) || match(key, { kind }) || (aliasKey && match(aliasKey, { kind }));
  if (!node) return null;
  const qid = `Q${node.id}`;
  return { qid, zh: node.zh, en: node.en, ...atlas.imagesOf(qid) };
}

function imageCandidates(text, question, { search = true } = {}) {
  const match = localMatcher(true);
  if (!match) return [];
  const terms = recall(typeof text === "string" ? text.slice(0, 4096) : "");
  for (const [key, name] of recall(typeof question === "string" ? question.slice(0, 1024) : "")) {
    if (!terms.has(key)) terms.set(key, name);
  }
  const byId = new Map();

  for (const [key, name] of terms) {
    // Compare the leading Atlas senses before checking whether they have images.
    const row = match(key);
    if (!row || (byId.has(row.id) && byId.get(row.id).weight >= row.w)) continue;

    const qid = `Q${row.id}`;
    const { images, wp, ext } = atlas.imagesOf(qid);
    const props = new Set(images.map(({ prop }) => prop));
    const kind = kindFor(row, props, ext);
    // Atlas's regular recall starts at two CJK characters. Include single-character chemical names such as 苯.
    if (key.length === 1 && kind !== "chemical") continue;
    const has = {
      atlas: images.some(({ file }) => typeof file === "string" && !!file && !/\.gif$/i.test(file)),
      wp: wp.some(({ file }) => typeof file === "string" && !!file && !/\.gif$/i.test(file)),
      ext: (EXT_PROPS[kind] || []).some((prop) => /^\d+$/.test(ext[prop] || ""))
    };
    // A bare Atlas concept can be abstract; only more specific types qualify for label-based fallback.
    const hasFallback = search && kind !== "object" && (row.zh || row.en);
    if (!has.atlas && !has.wp && !has.ext && !hasFallback) continue;
    const hint = [has.atlas && "Atlas", has.wp && "Wikipedia", has.ext && "外部标识符"].filter(Boolean).join("、") || "仅可搜索，未核实";
    byId.set(row.id, { id: row.id, weight: row.w, item: { qid, name, kind, has, hint } });
  }
  return [...byId.values()].sort((a, b) => b.weight - a.weight || a.id - b.id).slice(0, 5).map(({ item }) => item);
}

module.exports = { imageCandidates, resolveImageNode };
