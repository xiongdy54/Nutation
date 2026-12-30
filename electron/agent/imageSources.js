// D464：配图候选——百科与专业图源按名称直接查，不经知识全谱。只返回候选，是否采用由 imageFinder 判断。
"use strict";

const q = encodeURIComponent;
const SOFT_WAIT_MS = 2500; // 已有候选时，不为最慢的图源多等
const CANDIDATE_MAX = 10; // 再多会拖慢 AI 选图
const WIKI_WAIT_MS = 5000; // D465：维基的图优先，至多多等它这么久
const host = (u) => { try { return new URL(u).hostname; } catch { return ""; } };
const bare = (u) => (typeof u === "string" ? u.replace(/^http:/, "https:").split("?")[0] : "");
const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u, han = /\p{Script=Han}/u, latin = /\p{Script=Latin}/u;

function wikiLang(name) {
  if (kana.test(name)) return "ja";
  if (/\p{Script=Hangul}/u.test(name)) return "ko";
  if (/\p{Script=Cyrillic}/u.test(name)) return "ru";
  return han.test(name) ? "zh" : latin.test(name) ? "en" : null;
}

/** 维基共享的原图往往过大，Openverse 又常取不到它的缩略图：直接用维基自己的 1280 宽缩略图 */
function commonsThumb(url) {
  const m = /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/([\da-f]\/[\da-f]{2})\/([^/?#]+\.(?:jpe?g|png))$/i.exec(url || "");
  return m && `https://upload.wikimedia.org/wikipedia/commons/thumb/${m[1]}/${m[2]}/1280px-${m[2]}`;
}

/** D465：图片来自维基（词条主图、共享资源，或 Openverse 转引的共享资源） */
const isWiki = (c) => /(^|\.)wikimedia\.org$/.test(host(c.image));
/** 同一个维基文件的原图与各尺寸缩略图算同一张 */
const fileOf = (c) => (isWiki(c) && /\/commons\/(?:thumb\/)?[\da-f]\/[\da-f]{2}\/([^/]+)/.exec(c.image)?.[1]) || c.image;
const plain = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

const SOURCES = {
  async baike(name, get) {
    if (!han.test(name) || kana.test(name)) return [];
    const r = await get(`https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?appid=379020&bk_key=${q(name)}`);
    return r?.title && r.image ? [{ title: r.title, desc: String(r.desc || r.abstract || "").slice(0, 160), image: bare(r.image), page: `https://baike.baidu.com/item/${q(r.title)}`, source: "百度百科" }] : [];
  },
  async wiki(name, get) {
    const lang = wikiLang(name);
    if (!lang) return [];
    const r = await get(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrlimit=4&gsrsearch=${q(name)}&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=1280&pilicense=any&exintro=1&explaintext=1&exchars=160&exlimit=4`);
    return (r?.query?.pages || []).sort((a, b) => a.index - b.index).filter((p) => p.thumbnail?.source).map((p) => ({
      title: p.title, desc: String(p.extract || "").slice(0, 160), image: bare(p.thumbnail.source), page: `https://${lang}.wikipedia.org/wiki/${q(p.title.replace(/ /g, "_"))}`, source: "Wikipedia"
    }));
  },
  async taxon(name, get) {
    const r = await get(`https://api.inaturalist.org/v1/taxa?per_page=3&q=${q(name)}`);
    return (r?.results || []).filter((x) => x.default_photo?.medium_url).map((x) => ({
      title: x.name, desc: `${x.rank || ""} ${x.preferred_common_name || ""}`.trim(), image: bare(x.default_photo.medium_url).replace("/medium.", "/large."), page: `https://www.inaturalist.org/taxa/${x.id}`, source: "iNaturalist", author: x.default_photo.attribution
    }));
  },
  async book(name, get) {
    const r = await get(`https://openlibrary.org/search.json?limit=4&fields=key,title,author_name,first_publish_year,cover_i&q=${q(name)}`);
    return (r?.docs || []).filter((d) => d.cover_i > 0).map((d) => ({
      title: d.title, desc: [d.author_name?.slice(0, 2).join(", "), d.first_publish_year].filter(Boolean).join(" · "), image: `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`, page: `https://openlibrary.org${d.key}`, source: "Open Library"
    }));
  },
  async artwork(name, get) {
    const r = await get(`https://api.artic.edu/api/v1/artworks/search?limit=3&fields=id,title,image_id,artist_title,date_display&q=${q(name)}`);
    return (r?.data || []).filter((d) => /^[\w-]{10,}$/.test(d.image_id || "")).map((d) => ({
      title: d.title, desc: [d.artist_title, d.date_display].filter(Boolean).join(" · "), image: `https://www.artic.edu/iiif/2/${d.image_id}/full/843,/0/default.jpg`, page: `https://www.artic.edu/artworks/${d.id}`, source: "Art Institute of Chicago", author: d.artist_title
    }));
  },
  async met(name, get) {
    const r = await get(`https://collectionapi.metmuseum.org/public/collection/v1/search?hasImages=true&title=true&q=${q(name)}`);
    const rows = await Promise.all((r?.objectIDs || []).slice(0, 2).map((id) => get(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${Number(id)}`)));
    return rows.filter((d) => d?.primaryImageSmall).map((d) => ({
      title: d.title, desc: [d.artistDisplayName, d.objectDate].filter(Boolean).join(" · "), image: d.primaryImageSmall, page: `https://www.metmuseum.org/art/collection/search/${d.objectID}`, source: "The Metropolitan Museum of Art", author: d.artistDisplayName
    }));
  },
  async nasa(name, get) {
    const r = await get(`https://images-api.nasa.gov/search?media_type=image&page_size=4&q=${q(name)}`);
    return (r?.collection?.items || []).filter((x) => x.links?.[0]?.href && x.data?.[0]).map((x) => ({
      title: x.data[0].title, desc: String(x.data[0].description || "").slice(0, 160), image: bare(x.links[0].href), page: `https://images.nasa.gov/details/${q(x.data[0].nasa_id)}`, source: "NASA"
    }));
  },
  /** D465：维基共享资源按名称搜图；没有对应词条的东西也常有好照片 */
  async commons(name, get) {
    const r = await get(`https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrnamespace=6&gsrlimit=5&gsrsearch=${q(`${name} filetype:bitmap`)}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1280&iiextmetadatafilter=Artist|ImageDescription|LicenseShortName`);
    return (r?.query?.pages || []).sort((a, b) => a.index - b.index).filter((p) => p.imageinfo?.[0]?.thumburl).map((p) => {
      const i = p.imageinfo[0], m = i.extmetadata || {};
      return {
        title: p.title.replace(/^File:|\.\w+$/g, ""), desc: plain(m.ImageDescription?.value).slice(0, 160), image: bare(i.thumburl), page: i.descriptionurl, source: "Wikimedia Commons",
        author: [plain(m.Artist?.value).slice(0, 40), plain(m.LicenseShortName?.value)].filter(Boolean).join(" · ")
      };
    });
  },
  /** 开放授权图片搜索，免密钥；只用它自己或维基共享的缩略图，不直连其他图床 */
  async openverse(name, get) {
    const r = await get(`https://api.openverse.org/v1/images/?page_size=6&mature=false&q=${q(name)}`);
    return (r?.results || []).map((x) => ({ ...x, thumbnail: commonsThumb(x.url) || x.thumbnail })).filter((x) => /^https:\/\/(api\.openverse\.org\/v1\/images\/[\w-]+\/thumb\/?$|upload\.wikimedia\.org\/)/.test(x.thumbnail || "")).map((x) => ({
      title: x.title || "", desc: (x.tags || []).slice(0, 8).map((t) => t.name).join(", ").slice(0, 160), image: x.thumbnail, page: x.foreign_landing_url?.startsWith("https://") ? x.foreign_landing_url : "https://openverse.org/",
      source: "Openverse", author: [x.creator, x.license && `${/^(cc0|pdm)$/.test(x.license) ? "" : "CC "}${x.license} ${x.license_version || ""}`.trim().toUpperCase()].filter(Boolean).join(" · ")
    }));
  },
  async compound(name) {
    return [{ title: name, desc: "分子结构图（按名称检索）", image: `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${q(name)}/PNG?image_size=500x500`, page: `https://pubchem.ncbi.nlm.nih.gov/#query=${q(name)}`, source: "PubChem" }];
  }
};
const BY_KIND = { taxon: ["taxon"], book: ["book"], document: ["book"], work: ["artwork", "met"], artifact: ["met"], astronomy: ["nasa"], chemical: ["compound"], structure: ["compound"] };

/** 实拍照片帮不上忙的类别，不查开放图库 */
const NO_PHOTO = new Set(["book", "document", "structure", "chemical"]);

/** 并行查各图源；单个图源失败不影响其他。返回去重后的候选（同名的在前），至多 CANDIDATE_MAX 个 */
async function gather(input, { getJson, signal }) {
  const names = [...new Set([input.subject, input.alias].filter(Boolean))];
  const foreign = names.find((n) => latin.test(n) && !han.test(n));
  // 共享资源只搜一次（外语名结果更多），请求太密会被维基限流
  const wiki = [...names.map((n) => SOURCES.wiki(n, getJson)), ...(NO_PHOTO.has(input.kind) ? [] : [SOURCES.commons(foreign || input.subject, getJson)])];
  const jobs = [...wiki, ...names.map((n) => SOURCES.baike(n, getJson))];
  for (const k of BY_KIND[input.kind] || []) {
    const n = foreign || (k === "book" || k === "taxon" ? input.subject : null); // 其余图源只收英文名称
    if (n) jobs.push(SOURCES[k](n, getJson));
  }
  if (foreign && !NO_PHOTO.has(input.kind)) jobs.push(SOURCES.openverse(foreign, getJson));
  const found = [];
  let left = jobs.length, wikiLeft = wiki.length;
  for (const j of wiki) j.catch(() => {}).finally(() => { wikiLeft--; });
  await new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => { if (found.length && Date.now() - started > (wikiLeft ? WIKI_WAIT_MS : SOFT_WAIT_MS)) finish(); }, 100);
    const finish = () => { clearInterval(timer); signal?.removeEventListener("abort", finish); resolve(); };
    signal?.addEventListener("abort", finish, { once: true });
    for (const j of jobs) j.then((rows) => found.push(...rows), () => {}).finally(() => { if (--left === 0) finish(); });
  });
  const keys = names.map(norm);
  const seen = new Set();
  // 先排序再去重：维基词条的主图常与共享资源搜到的是同一个文件，要留下带词条名的那条
  const rank = (c) => (c.exact ? 4 : 0) + (isWiki(c) ? 2 : 0) + (c.source === "Wikipedia" ? 1 : 0);
  return found.filter((c) => host(c.image) && !/\.(svg|gif|tiff?)$/i.test(c.image))
    .map((c) => ({ ...c, exact: keys.includes(norm(c.title)) }))
    .sort((a, b) => rank(b) - rank(a))
    .filter((c) => !seen.has(fileOf(c)) && seen.add(fileOf(c))).slice(0, CANDIDATE_MAX);
}

const searchOpen = (query, getJson) => SOURCES.openverse(query, getJson);

module.exports = { gather, isWiki, searchOpen, norm };
