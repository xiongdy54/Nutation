// D464：公开网页的只读访问与搜索服务。出站边界见 GUIDE §7.2：HTTPS、GET、不带 Cookie、逐跳核对并拒绝私网。
"use strict";
const { isPublicHost } = require("../assetRemote");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
const PAGE_MAX = 3 * 1024 * 1024;
const QUERY_MAX = 100;

async function readBody(response, max, truncate) {
  if (!truncate && Number(response.headers.get("content-length")) > max) throw new Error("内容过大");
  const chunks = [];
  let total = 0;
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => {});
      if (!truncate) throw new Error("内容过大");
      break;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** 只读 GET 一个公开 HTTPS 地址；每一跳都核对主机。来源头只带站点首页：完整地址会被 Chromium 拦下 */
async function fetchPublic(url, { fetch, signal, max = PAGE_MAX, truncate = false, accept = "*/*", timeoutMs = 8000, lookup, referer }) {
  let next = String(url);
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(next);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new Error("只能访问公开的 HTTPS 网页");
    if (u.hostname.startsWith("[") || !(await isPublicHost(u.hostname, lookup))) throw new Error("不能访问本机或内网地址");
    const response = await fetch(u.href, {
      method: "GET", redirect: "manual", credentials: "omit",
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
      headers: { "User-Agent": UA, Accept: accept, ...(referer ? { Referer: `${new URL(referer).origin}/` } : {}) }
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      void response.body?.cancel().catch(() => {});
      if (!location) throw new Error("跳转地址缺失");
      next = new URL(location, u).href;
      continue;
    }
    if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error(`网页返回 ${response.status}`); }
    return { url: u.href, type: (response.headers.get("content-type") || "").toLowerCase(), body: await readBody(response, max, truncate) };
  }
  throw new Error("跳转次数过多");
}

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) => String(s || "").replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, d, h, n) => {
  const code = d ? Number(d) : h ? parseInt(h, 16) : 0;
  if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  return ENTITY[n?.toLowerCase()] ?? all;
});
const clean = (s) => decode(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)].map((m) => [m[1].toLowerCase(), decode(m[2] ?? m[3] ?? m[4])]));

/** 从网页里取标题、简介、正文与值得一看的图片（页面声明的主图在前） */
function parsePage(html, base) {
  const src = String(html);
  const meta = {};
  for (const m of src.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || a.itemprop || "").toLowerCase();
    if (key && a.content && !meta[key]) meta[key] = a.content;
  }
  const abs = (v) => { try { const u = new URL(v, base); return u.protocol === "https:" ? u.href : null; } catch { return null; } };
  const images = [];
  const push = (value, alt, main) => {
    const url = value && abs(value);
    if (url && !/\.(svg|gif|ico)(\?|$)/i.test(url) && !images.some((i) => i.url === url)) images.push({ url, alt: clean(alt).slice(0, 120), main });
  };
  for (const k of ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]) push(meta[k], meta["og:image:alt"] || "", true);
  for (const m of src.matchAll(/"image"\s*:\s*(?:\[\s*)?(?:\{[^{}]*?"url"\s*:\s*)?"(https:[^"]+)"/g)) push(m[1].replace(/\\\//g, "/"), "", true);
  for (const m of src.matchAll(/<img\b[^>]*>/gi)) {
    if (images.length >= 12) break;
    const a = attrs(m[0]);
    if ((Number(a.width) && Number(a.width) < 200) || /logo|icon|avatar|sprite|banner-ad/i.test(`${a.class || ""} ${a.src || ""}`)) continue;
    push(a["data-src"] || a.src, a.alt, false);
  }
  const body = src.replace(/<(script|style|noscript|svg|nav|footer|header|form)\b[\s\S]*?<\/\1>/gi, " ");
  return {
    title: clean(meta["og:title"] || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(src)?.[1]).slice(0, 200),
    description: clean(meta["og:description"] || meta.description).slice(0, 300),
    site: clean(meta["og:site_name"]).slice(0, 60),
    date: (meta["article:published_time"] || meta["article:modified_time"] || "").slice(0, 10),
    text: clean(body).slice(0, 4000),
    images: images.slice(0, 10)
  };
}

const charsetOf = (type, body) => /charset=["']?([\w-]+)/i.exec(type)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString("latin1"))?.[1] || "utf-8";
async function openPage(url, opts) {
  const r = await fetchPublic(url, { ...opts, truncate: true, accept: "text/html,application/xhtml+xml" });
  if (!/text\/html|xhtml/.test(r.type)) throw new Error("不是网页");
  let html;
  try { html = new TextDecoder(charsetOf(r.type, r.body)).decode(r.body); } catch { html = r.body.toString("utf8"); }
  return { url: r.url, ...parsePage(html, r.url) };
}

const cleanQuery = (q) => String(q || "").replace(/\s+/g, " ").trim().slice(0, QUERY_MAX);

/** 用户自己配置的搜索服务；没有配置时返回 null */
function createSearch({ fetch, provider, key }) {
  if (!key || !["brave", "tavily"].includes(provider)) return null;
  const json = async (url, init, signal) => {
    const res = await fetch(url, { ...init, credentials: "omit", redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]) });
    if (!res.ok) throw Object.assign(new Error(res.status === 401 || res.status === 403 ? "搜索服务拒绝了密钥" : res.status === 429 ? "搜索服务的额度已用完或请求过快" : `搜索服务返回 ${res.status}`), { status: res.status });
    return JSON.parse((await readBody(res, PAGE_MAX)).toString("utf8"));
  };
  const https = (u) => typeof u === "string" && u.startsWith("https://");
  if (provider === "brave") {
    const get = (path, params, signal) => json(`https://api.search.brave.com/res/v1/${path}/search?${new URLSearchParams(params)}`, { headers: { Accept: "application/json", "X-Subscription-Token": key } }, signal);
    return {
      async web(q, signal) {
        const r = await get("web", { q: cleanQuery(q), count: "6" }, signal);
        return (r.web?.results || []).filter((x) => https(x.url)).slice(0, 6).map((x) => ({ title: clean(x.title), url: x.url, snippet: clean(x.description).slice(0, 400), date: String(x.page_age || "").slice(0, 10) }));
      },
      async images(q, signal) {
        const r = await get("images", { q: cleanQuery(q), count: "10", safesearch: "strict" }, signal);
        return (r.results || []).filter((x) => https(x.properties?.url)).slice(0, 8).map((x) => ({ title: clean(x.title), image: x.properties.url, page: https(x.url) ? x.url : "", site: String(x.source || "").slice(0, 60) }));
      }
    };
  }
  const post = (body, signal) => json("https://api.tavily.com/search", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify({ search_depth: "basic", ...body }) }, signal);
  return {
    async web(q, signal) {
      const r = await post({ query: cleanQuery(q), max_results: 6 }, signal);
      return (r.results || []).filter((x) => https(x.url)).map((x) => ({ title: clean(x.title), url: x.url, snippet: clean(x.content).slice(0, 600), date: String(x.published_date || "").slice(0, 10) }));
    },
    async images(q, signal) {
      const r = await post({ query: cleanQuery(q), max_results: 5, include_images: true, include_image_descriptions: true }, signal);
      const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
      const rows = (r.results || []).flatMap((x) => (x.images || []).map((i) => ({ i, page: x.url })));
      return [...rows, ...(r.images || []).map((i) => ({ i, page: "" }))].map(({ i, page }) => ({ title: clean(i.description || "").slice(0, 160), image: typeof i === "string" ? i : i.url, page, site: host(page || i.url || i) })).filter((x) => https(x.image)).slice(0, 8);
    }
  };
}

module.exports = { fetchPublic, openPage, parsePage, createSearch, cleanQuery };
