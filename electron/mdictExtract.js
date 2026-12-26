// v49.265 / D438：从 MDict 词条 HTML 提取纯文本与结构化字段（供制卡、反查；展示仍用词典原排版）。
"use strict";

const VOID = new Set(["br", "img", "hr", "link", "meta", "input", "source", "wbr", "col", "area", "base", "embed", "param", "track"]);
const ENTITIES = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", ndash: "–", mdash: "—", hellip: "…", middot: "·", amp: "&" };
const decode = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => {
  if (n) return ENTITIES[n.toLowerCase()] ?? m;
  const cp = h ? parseInt(h, 16) : Number(d);
  return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
});
const clean = (s) => decode(s).replace(/[\s\u3000]+/g, " ").trim();
const dropCode = (html) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");

function plainText(html) {
  return clean(dropCode(html).replace(/<\/?(?:span|a|b|i|em|strong|sup|sub|font|lal|lar|rect|hw|lya|smb|smc)\b[^>]*>/gi, "").replace(/<[^>]+>/g, " "));
}

/** 收集匹配元素的文本；skip 命中的子树不计入。标签不配对时按同名最近祖先收口。 */
function collect(html, match, skip = () => false, limit = 12) {
  const out = [];
  const stack = [];
  let cur = null;   // 正在收集的元素在栈中的深度
  let muted = null; // 正在跳过的元素在栈中的深度
  let buf = "";
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*)>|([^<]+|<)/g;
  const src = dropCode(html);
  const popTo = (depth) => {
    stack.length = depth;
    if (muted !== null && depth <= muted) muted = null;
    if (cur !== null && depth <= cur) {
      const t = clean(buf);
      if (t) out.push(t);
      cur = null;
      buf = "";
    }
  };
  let m;
  while (out.length < limit && (m = re.exec(src))) {
    if (m[4] !== undefined) {
      if (cur !== null && muted === null) buf += m[4];
      continue;
    }
    const name = m[2].toLowerCase();
    if (m[1]) {
      const i = stack.lastIndexOf(name);
      if (i >= 0) popTo(i);
      continue;
    }
    if (VOID.has(name) || /\/$/.test(m[3])) { if (name === "br" && cur !== null) buf += " "; continue; }
    const cls = /\bclass\s*=\s*["']?([^"'>]*)/i.exec(m[3]);
    const el = { name, cls: new Set((cls ? cls[1] : "").split(/\s+/).filter(Boolean)) };
    if (cur === null) { if (match(el)) cur = stack.length; }
    else if (muted === null && skip(el)) muted = stack.length;
    stack.push(name);
  }
  if (cur !== null) popTo(0);
  return out.slice(0, limit);
}

const has = (...names) => (el) => names.some((n) => el.cls.has(n));
const tag = (...names) => (el) => names.includes(el.name);

// 各类词典的释义写法；依次尝试，取第一个有结果的
const DEF_RULES = [
  { when: /<deft>|class="def"/, match: (el) => el.cls.has("def") || el.name === "deft", pair: true },                    // 牛津高阶
  { when: /class="definition/, match: has("definition") },                                                             // 牛津 ODE
  { when: /class="ncdata-sense"/, match: has("ncdata-sense"), skip: has("unit-example", "ncdata-sense-id") },          // 新世纪日汉
  { when: /<meaning\b/, match: (el) => el.name === "meaning" && !el.cls.has("C"), skip: tag("exg", "hinshi", "rect") }, // 大辞泉
  { when: /class="leon-zh-en/, match: tag("li") },                                                                     // 中文反查
  { when: /<dct>/, match: tag("dct"), skip: tag("exp") },                                                              // 小学馆（中→日）
  { when: /class="jh"/, match: has("zm") },                                                                            // 小学馆（日→中）
  { when: /<dt\b/i, match: (el) => el.name === "dd" && !el.cls.has("example") },                                       // 讲谈社
  { when: /class=['"]para['"]/, match: has("para") },                                                                  // 大辞海
];
const EX_RULES = [
  { when: /class="x"/, match: has("x") },
  { when: /class="example"/, match: has("example") },
  { when: /class="unit-example"/, match: has("unit-example"), skip: has("dot") },
  { when: /<exg\b/i, match: tag("exg") },
];

function pickRule(html, rules, limit) {
  for (const r of rules) {
    if (!r.when.test(html)) continue;
    const got = collect(html, r.match, r.skip, limit);
    if (!got.length) continue;
    if (!r.pair) return got;
    // 英文释义后紧跟中文译文：并成一条
    const out = [];
    for (const t of got) {
      if (/[\u4e00-\u9fff]/.test(t) && out.length && !/[\u4e00-\u9fff]/.test(out[out.length - 1])) out[out.length - 1] += " " + t;
      else out.push(t);
    }
    return out;
  }
  return [];
}

/** 反查用文本：优先只取释义，认不出释义结构时退回整条正文 */
function glossText(html, cap = 1500) {
  const defs = pickRule(html, DEF_RULES, 60);
  return (defs.length ? defs.join(" | ") : plainText(html.replace(/<ci>[\s\S]*?<\/ci>/gi, " "))).slice(0, cap);
}

/** 词条 HTML → 结构化字段 */
function extractEntry(html) {
  const head = html.slice(0, 200000);
  let definitions = pickRule(head, DEF_RULES, 12).slice(0, 6).map((d) => d.slice(0, 400));
  if (!definitions.length) {
    const t = plainText(head).slice(0, 300);
    if (t) definitions = [t];
  }
  const phon = /class="phon"[^>]*>([^<]+)</.exec(head);
  const pinyin = /([a-zü]*[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ][a-zɡāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü' ]*)/i;
  let pronunciation = phon ? clean(phon[1]).replace(/^[|/\s]+|[|/\s]+$/g, "") : "";
  if (pronunciation) pronunciation = `/${pronunciation}/`;
  else if (/<dt\b|etitle/i.test(head)) {
    const m = pinyin.exec(plainText(head.slice(0, 1500)));
    if (m) pronunciation = m[1].replace(/ɡ/g, "g").trim();
  }
  const sound = /sound:\/\/([^"'\s>]+)/.exec(head);
  const pos = [...new Set(collect(head, (el) => el.cls.has("pos") || el.cls.has("partOfSpeech"), undefined, 4))].filter((p) => p.length < 30);
  return {
    definitions,
    pronunciation: pronunciation || null,
    sound: sound ? decode(sound[1]) : null,
    partOfSpeech: pos,
    examples: pickRule(head, EX_RULES, 3).map((e) => e.slice(0, 300)),
  };
}

// ---------- 反查分词：汉字假名二元组（单字时取单字）+ 西文词 ----------
const CJK_RUN = /[\u3040-\u30ff\u3400-\u9fff々〆]+/g;
function tokens(text) {
  const t = String(text || "").normalize("NFKC").toLowerCase();
  const out = new Set();
  for (const run of t.match(CJK_RUN) || []) {
    const cs = [...run];
    for (let i = 0; i < cs.length; i++) {
      out.add(cs[i]);
      if (i + 1 < cs.length) out.add(cs[i] + cs[i + 1]);
    }
  }
  for (const w of t.match(/[\p{Script=Latin}\d]+/gu) || []) out.add(w);
  return out;
}
/** 查询用分词：长度 ≥2 的汉字串只取二元组 */
function queryTokens(text) {
  const all = [...tokens(text)];
  const runs = String(text).normalize("NFKC").toLowerCase().match(CJK_RUN) || [];
  const single = new Set(runs.filter((r) => [...r].length === 1));
  return all.filter((t) => [...t].length > 1 || !/[\u3040-\u9fff々〆]/.test(t) || single.has(t));
}

module.exports = { decode, VOID, extractEntry, glossText, plainText, tokens, queryTokens, collect };
