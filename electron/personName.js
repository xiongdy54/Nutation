// v49.251 / D424：人物名牌的本名解析。AI 只说「这是谁」，写法由知识全谱给出（GUIDE §1.10：AI 不是事实源）。
// 本机库优先；只有本机没有此人时才查既有的在线分片（受原有联网设置控制，不新增出站域名）。
"use strict";

const defaultAtlas = require("./atlas");

const MAX_ITEMS = 4;
const GAP = 0.6; // 与配图同一口径：第一名的权重须明显高于第二名才算唯一
const LANG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

const text = (value, max) => {
  if (typeof value !== "string") return "";
  const s = value.normalize("NFC").replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  return s && [...s].length <= max && !/[:：][/\\]{2}|www\.|[〈〉<>\p{Cc}]/iu.test(s) ? s : "";
};
const baseLang = (tag) => {
  const b = String(tag || "").toLowerCase().split("-")[0];
  return b === "no" || b === "nn" ? "nb" : b === "cmn" || b === "yue" ? "zh" : b === "iw" ? "he" : b;
};

function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const said = text(raw.said, 60);
  const name = text(raw.name, 60) || said;
  if (!name) return null;
  const lang = typeof raw.lang === "string" && LANG.test(raw.lang.trim()) ? raw.lang.trim() : "";
  return { said, name, alias: text(raw.alias, 80), native: text(raw.native, 80), lang };
}

function createPersonNames({ atlas = defaultAtlas, online = () => require("./atlasOnline") } = {}) {
  /** 名称 → 该名称指向的人物 [{id, w}]，权重从高到低 */
  function localHits(key) {
    const { db } = atlas.openHandle();
    if (!db || !key) return [];
    return db.prepare(`SELECT n.id AS id, m.w AS w FROM name m JOIN node n ON n.id = m.node
      WHERE m.norm = ? AND n.kind = 'person' AND NOT coalesce(n.redirect, 0) ORDER BY m.w DESC, n.id LIMIT 40`).all(key);
  }
  async function onlineHits(key) {
    if (!key) return [];
    const rows = (await online().lookupName(key)).slice().sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (!rows.length) return [];
    const people = new Set((await atlas.getNodesAsync(rows.map(([id]) => id))).filter((n) => n.kind === "person").map((n) => n.id));
    return rows.filter(([id]) => people.has(`Q${id}`)).map(([id, w]) => ({ id, w }));
  }

  /** 两个名称共同指向的人最可信；只有一个名称有结果时用它；两个名称各指一人＝矛盾，不猜 */
  function pick(byName, byAlias) {
    const unique = (rows) => (rows[0] && !(rows[1] && rows[0].w - rows[1].w + 1e-9 < GAP) ? rows[0].id : null);
    if (byName.length && byAlias.length) {
      const other = new Map(byAlias.map((r) => [r.id, r.w]));
      const both = byName.filter((r) => other.has(r.id)).map((r) => ({ id: r.id, w: Math.max(r.w, other.get(r.id)) })).sort((a, b) => b.w - a.w);
      return both.length ? unique(both) : null;
    }
    return unique(byName.length ? byName : byAlias);
  }

  async function locate(item) {
    const name = atlas.norm(item.name);
    const alias = atlas.norm(item.alias);
    const [a, b] = [localHits(name), alias === name ? [] : localHits(alias)];
    if (a.length || b.length) return pick(a, b);
    const [c, d] = await Promise.all([onlineHits(name), alias === name ? [] : onlineHits(alias)]);
    return pick(c, d);
  }

  /** AI 给的写法是否就是此人在全谱里的某个名称 */
  async function isNameOf(id, native) {
    const key = atlas.norm(native);
    if (!key) return false;
    const { db } = atlas.openHandle();
    if (db && db.prepare("SELECT 1 FROM name WHERE norm = ? AND node = ?").get(key, id)) return true;
    if (db && db.prepare("SELECT 1 FROM node WHERE id = ?").get(id)) return false;
    return (await online().lookupName(key)).some(([n]) => n === id);
  }

  async function resolveOne(raw) {
    const item = normalizeItem(raw);
    if (!item) return null;
    let id = null;
    let node = null;
    let known = null;
    try {
      id = await locate(item);
      if (id) [[node], known] = await Promise.all([atlas.getNodesAsync([id]), atlas.personNames(id)]);
    } catch { /* 联网失败或库损坏：按查不到处理，不影响解释正文 */ }
    const base = {
      qid: node ? node.id : null,
      labels: { zh: node?.zh || null, zht: node?.zht || null, en: node?.en || null, ja: node?.ja || null },
      accent: known?.accent || null
    };
    if (node && known?.names.length) return { ...base, tier: "atlas", names: known.names };
    if (!item.native) return node ? { ...base, tier: "none", names: [] } : null;
    const names = [{ text: item.native, lang: item.lang || null, role: "native", kana: null }];
    let checked = false;
    if (node && item.lang && known?.langs.some((l) => baseLang(l) === baseLang(item.lang))) {
      checked = await isNameOf(id, item.native).catch(() => false);
    }
    return { ...base, accent: checked ? base.accent : null, tier: checked ? "checked" : "ai", names };
  }

  /** 与输入等长；认不出且 AI 也没给写法的项为 null */
  async function resolve(items) {
    return Promise.all((Array.isArray(items) ? items : []).slice(0, MAX_ITEMS).map(resolveOne));
  }
  return { resolve };
}

/** 名牌肖像的取图节点：与配图解析器同形（qid / 标签 / 图片文件名） */
async function personImageNode(qid, atlas = defaultAtlas) {
  const [node] = await atlas.getNodesAsync([qid]);
  if (!node || node.kind !== "person") return null;
  return { qid: node.id, zh: node.zh, en: node.en, ...(await atlas.imagesOfAsync(node.id)) };
}

module.exports = { createPersonNames, personImageNode };
