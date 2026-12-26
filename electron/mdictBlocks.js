// v49.265 / D438：词条 HTML → 统一内容条目。只取文字、音标、发音、图片等原始数据，
// 丢弃词典自带的样式与脚本；显示一律由应用自己的组件完成。
// 条目：{ t: "pos"|"def"|"ex"|"syn"|"note"|"img", text, tr?, audio?, ref?, label? }
"use strict";
const { decode, VOID } = require("./mdictExtract");

const ATTR = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs);
  return m ? decode(m[1] ?? m[2] ?? m[3]) : "";
};

function parse(html) {
  const src = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const root = { name: "#root", cls: [], attrs: "", kids: [] };
  const stack = [root];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>|([^<]+|<)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) { top.kids.push(decode(m[4])); continue; }
    const name = m[2].toLowerCase();
    if (m[1]) {
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].name === name) { stack.length = i; break; }
      continue;
    }
    const el = { name, cls: ATTR(m[3], "class").split(/\s+/).filter(Boolean), attrs: m[3], kids: [] };
    top.kids.push(el);
    if (!VOID.has(name) && !/\/$/.test(m[3]) && stack.length < 200) stack.push(el);
  }
  return root;
}

const is = (el, ...names) => names.some((n) => el.cls.includes(n));
const tidy = (s) => s.replace(/[\s\u3000]+/g, " ").replace(/ ([,.;:，。；、）)])/g, "$1").trim();

/** 元素文字；drop 命中的子树不计入；行内注音写成「生（なま）」 */
function textOf(el, drop = () => false) {
  let out = "";
  for (const k of el.kids) {
    if (typeof k === "string") out += k;
    else if (k.name === "br") out += " ";
    else if (drop(k)) continue;
    else if (k.name === "wari") out += `（${textOf(k)}）`;
    else out += (/^(?:div|li|p|dd|dt|tr|td)$/.test(k.name) ? " " : "") + textOf(k, drop);
  }
  return out;
}
const text = (el, drop) => tidy(textOf(el, drop));
function find(el, match, out = []) {
  for (const k of el.kids) if (typeof k !== "string") { if (match(k)) out.push(k); else find(k, match, out); }
  return out;
}
const soundOf = (el) => {
  const a = find(el, (e) => e.name === "a" && /^sound:\/\//i.test(ATTR(e.attrs, "href")))[0];
  return a ? ATTR(a.attrs, "href").replace(/^sound:\/\//i, "") : "";
};

const TRANS = (e) => ["xt", "unxt", "deft", "undt"].includes(e.name);
const NOISE = (e) => is(e, "symbols", "topic-g", "oaldpe-nav", "navigation", "pseudo-footer", "entry-id", "juan_drop", "origin", "logoarea", "jumplinks",
  "headword", "pageTitle", "definitionOf", "iteration", "ncdata-header", "headw", "hw", "entry_name", "moreInformationExemples", "entrySynMore",
  "moreInformationSynonyms", "headlinebreaks", "headsyllabified", "ncdata-sense-id", "divide-imgs", "見出G", "verb_forms_table")
  || ["entry-index", "header", "headertitle", "ci", "title", "url", "head", "input", "label", "dt", "rect"].includes(e.name);
const HARD_SKIP = new Set(["header", "head"]);

const LIMIT = { ex: 40, total: 120, sentence: 3 };

function entryBlocks(html) {
  const root = parse(html);
  const items = [];
  const count = { ex: 0 };
  let label = "";
  const push = (t, value, extra = {}) => {
    if (items.length >= LIMIT.total || (t !== "img" && !value)) return null;
    if (t === "ex" && ++count.ex > LIMIT.ex) return null;
    const it = { t, text: String(value).slice(0, 600), ...extra };
    for (const k of Object.keys(it)) if (it[k] === "" || it[k] === undefined) delete it[k];
    if (it.text === undefined) it.text = "";
    if (label && !it.label) it.label = label;
    items.push(it);
    return it;
  };
  const withTrans = (t, el, drop = () => false) => push(t, text(el, (e) => TRANS(e) || drop(e)), {
    tr: find(el, TRANS).map((e) => text(e)).join(" "), audio: soundOf(el),
  });

  const visit = (el) => {
    if (HARD_SKIP.has(el.name) && !is(el, "entryHeader")) return;
    // 牛津 ODE 同页含英 / 美两套内容：英式在时略去美式重复
    if (el.name === "div" && is(el, "entryContent") && /\(US\)/.test(ATTR(el.attrs, "data-dictname")) && /data-dictname="ENG\(UK\)"/.test(html)) return;
    if (el.name === "img") {
      const src = ATTR(el.attrs, "src");
      // 同一张图的缩略图与大图只留一张
      const same = (r) => r.replace(/(^|[\\/])(?:fullsize|thumb)_/i, "$1");
      if (is(el, "thumb") && items.some((i) => i.t === "img" && i.ref !== src && same(i.ref) === same(src))) return;
      if (src && !/^(?:data|https?):/i.test(src) && !/(?:^|\/)(?:audio\d*|ic_)[^/]*$/i.test(src)) push("img", "", { ref: src.replace(/^file:\/\/\/?/i, "") });
      return;
    }
    if (el.name === "mcaption") {
      const last = items[items.length - 1];
      if (last?.t === "img" && !last.text) last.text = text(el);
      return;
    }
    if (is(el, "pos", "partOfSpeech", "sense-cat", "cat-cat") || el.name === "hinshi") { const v = text(el); if (items[items.length - 1]?.text !== v) push("pos", v); return; }
    // 牛津高阶
    if (is(el, "def")) { withTrans("def", el); return; }
    if (TRANS(el)) {
      const last = items[items.length - 1];
      if (last && !last.tr && (last.t === "def" || last.t === "note")) last.tr = text(el);
      return;
    }
    if (is(el, "x", "unx")) { withTrans("ex", el); return; }
    if (is(el, "unbox") && find(el, (e) => is(e, "box_title")).length) {
      const old = label;
      label = text(find(el, (e) => is(e, "box_title"))[0]).replace(/([a-z])([\u4e00-\u9fff])/i, "$1 $2").slice(0, 60);
      el.kids.forEach((k) => typeof k !== "string" && !is(k, "box_title") && visit(k));
      label = old;
      return;
    }
    if (is(el, "collocs_list")) { push("note", el.kids.filter((k) => k.name === "li").map((k) => text(k)).join("；")); return; }
    if (is(el, "p") && label) { push("note", text(el, TRANS), { tr: find(el, TRANS).map((e) => text(e)).join(" ") }); return; }
    if (is(el, "xrefs")) { push("syn", text(el, NOISE)); return; }
    // 牛津 ODE
    if (is(el, "definition")) { push("def", text(el).replace(/:$/, "")); return; }
    if (is(el, "example") && el.name === "em") { push("ex", text(el)); return; }
    if (is(el, "sentence_dictionary")) {
      el.kids.filter((k) => k.name === "li").slice(0, LIMIT.sentence).forEach((k) => push("ex", text(k)));
      return;
    }
    if (is(el, "etymology")) { push("note", text(el, (e) => e.name === "h2"), { label: "etymology" }); return; }
    if (is(el, "entrySynList") || (el.name === "div" && el.kids.some((k) => k.name === "strong" && !is(k, "dot")) && !find(el, (e) => is(e, "definition", "example")).length)) {
      push("syn", text(el, NOISE)); return;
    }
    // 大辞泉
    if (el.name === "meaning") {
      find(el, (e) => e.name === "hinshi").forEach(visit);
      const logo = find(el, (e) => is(e, "補足ロゴ")).map((e) => text(e))[0] ?? "";
      push(logo === "類語" ? "syn" : is(el, "C") ? "note" : "def", text(el, (e) => ["exg", "hinshi", "rect", "img", "l4"].includes(e.name) || is(e, "補足ロゴG")), logo && logo !== "類語" ? { label: logo } : {});
      find(el, (e) => e.name === "exg").forEach(visit);
      return;
    }
    if (el.name === "exg") { push("ex", text(el)); return; }
    // 新世纪日汉双解：原文与中文译文是相邻的两个 span
    if (is(el, "unit-example")) {
      const src = find(el, (e) => is(e, "example-source"))[0];
      if (src) push("ex", text(src), { tr: text(el, (e) => is(e, "example-source", "dot")) });
      else push("ex", text(el, (e) => is(e, "dot")));
      return;
    }
    if (is(el, "ncdata-sense")) {
      for (const li of find(el, (e) => e.name === "li")) {
        const parts = li.kids.filter((k) => k.name === "span" && !is(k, "divide-imgs")).map((k) => text(k)).filter(Boolean);
        if (parts.length) push("def", parts[0], { tr: parts.slice(1).join(" ") });
        find(li, (e) => is(e, "unit-example")).forEach(visit);
      }
      return;
    }
    // 小学館
    if (el.name === "dct") {
      const cn = find(el, (e) => is(e, "cn"))[0];
      push("def", text(find(el, (e) => is(e, "en"))[0] ?? el, (e) => e.name === "exp"), { tr: cn ? text(cn, (e) => e.name === "exp") : "" });
      const all = find(el, (e) => is(e, "ea", "eb"));
      for (let i = 0; i < all.length; i++) if (is(all[i], "ea")) push("ex", text(all[i]), { tr: all[i + 1] && is(all[i + 1], "eb") ? text(all[i + 1]) : "" });
      return;
    }
    if (is(el, "zm")) { push("def", text(el)); return; }
    if (is(el, "jh")) { push("syn", find(el, (e) => is(e, "hl", "tyc")).map((e) => text(e)).join("、")); return; }
    // 講談社
    if (el.name === "dd") { push(is(el, "example", "phrase") ? "ex" : is(el, "note", "column") ? "note" : "def", text(el)); find(el, (e) => e.name === "img").forEach(visit); return; }
    // 中文反查 / 大辞海
    if (el.name === "li" && el.kids.some((k) => k.cls && is(k, "en-link"))) {
      const zh = find(el, (e) => is(e, "zh"))[0];
      push("def", text(find(el, (e) => is(e, "en-link"))[0]), { tr: zh ? text(zh) : "" });
      return;
    }
    if (is(el, "para")) {
      // 大辞海把 ❶❷❸ 各义项连写在一段：拆成多条，便于逐条点选
      const all = text(el);
      const parts = all.split(/(?=[❶-❿⓫-⓴])/).map((t) => t.trim()).filter(Boolean);
      for (const t of parts.length > 1 ? parts.map((x) => x.replace(/^[❶-❿⓫-⓴]\s*/, "")) : [all]) push("def", t);
      find(el, (e) => e.name === "img").forEach(visit); return; }
    if (el.name === "ci") { push("note", find(el, (e) => e.name === "a").map((e) => text(e)).join("、"), { label: text(find(el, (e) => is(e, "title"))[0] ?? { kids: [] }) }); return; }
    if (NOISE(el)) return;
    el.kids.forEach((k) => typeof k !== "string" && visit(k));
  };
  root.kids.forEach((k) => typeof k !== "string" && visit(k));

  // 认不出结构的词典：整条正文作为一条释义
  if (!items.some((i) => i.t === "def" || i.t === "syn" || i.t === "note")) {
    const all = text(root, (e) => HARD_SKIP.has(e.name) || e.name === "entry-index");
    if (all) items.unshift({ t: "def", text: all.slice(0, 1500) });
  }
  // 全部发音（去重，最多 4 个；例句发音已随例句）
  const sounds = [...new Set(find(root, (e) => e.name === "a" && /^sound:\/\//i.test(ATTR(e.attrs, "href"))).map((e) => ATTR(e.attrs, "href").slice(8)))]
    .filter((s) => !items.some((i) => i.audio === s) && !/^_/.test(s)).slice(0, 4);
  const phons = [...new Set(find(root, (e) => is(e, "phon")).map((e) => text(e).replace(/^[|/\s]+|[|/\s]+$/g, "")).filter(Boolean))].slice(0, 4);
  return { items, sounds, phons };
}

module.exports = { entryBlocks };
