"use strict";

const { createHash } = require("crypto");
const { isIP } = require("net");

const PROPERTIES = {
  anatomy: ["P5555", "P2713", "P18"], taxon: ["P18", "P181"], structure: ["P5555", "P2713", "P18"],
  person: ["P18"], work: ["P18", "P996"], artifact: ["P18", "P2716"],
  building: ["P18", "P3311", "P5775", "P8592"], place: ["P242", "P1621", "P1943", "P1944"],
  chemical: ["P117", "P8224"], astronomy: ["P18", "P491"], flag: ["P41", "P94", "P4004", "P154", "P158"],
  document: ["P996", "P3030", "P109"], object: ["P18", "P5555"], event: ["P18", "P242"],
};
const IMAGE_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org", "images.weserv.nl", "i0.wp.com", "inaturalist-open-data.s3.amazonaws.com", "static.inaturalist.org", "www.inaturalist.org", "images.metmuseum.org", "www.artic.edu", "images-assets.nasa.gov", "pubchem.ncbi.nlm.nih.gov", "bkimg.cdn.bcebos.com", "p0.qhimg.com", "p1.qhimg.com", "qhimg0.qhimg.com", "qhimg1.qhimg.com", "api.openverse.org"]);
const JSON_HOSTS = new Set(["api.inaturalist.org", "api.gbif.org", "collectionapi.metmuseum.org", "api.artic.edu", "images-api.nasa.gov", "baike.baidu.com", "image.so.com", "api.openverse.org"]);
const SEARCH_HOSTS = new Set(["baike.baidu.com", "image.so.com", "api.openverse.org"]);
function isImageHost(host) { return IMAGE_HOSTS.has(host); }
function isJsonHost(host) { return JSON_HOSTS.has(host); }
function isSearchHost(host) { return SEARCH_HOSTS.has(host); }
const VIEW_PROPERTIES = {
  schematic: ["P5555"], section: ["P2713"], plan: ["P3311"], portrait: ["P18"],
  structure: ["P117", "P8224"], map: ["P181", "P1621", "P1943", "P1944", "P242"], interior: ["P5775"],
};

function httpsUrl(value) {
  if (typeof value !== "string" || value.length > 4096 || /[\s\\\u0000-\u001f]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash) return url;
  } catch { /* Invalid URL */ }
  return null;
}

function allowedUrl(value, hosts, pathPattern) {
  const url = httpsUrl(value);
  return url && !url.search && hosts.includes(url.hostname) && pathPattern.test(url.pathname) ? url.href : null;
}

function normalizeImageRelay(value) {
  if (typeof value === "string") value = value.trim();
  if (["weserv", "photon", "off"].includes(value)) return value;
  if (typeof value !== "string" || !value.startsWith("https://") || value.split("{url}").length !== 2) return "weserv";
  const url = httpsUrl(value.replace("{url}", "relay-url-placeholder"));
  if (!url || !url.hostname.includes(".") || isIP(url.hostname.replace(/\.$/, "")) || url.hostname.includes("relay-url-placeholder") ||
      /\.(?:localhost|local|internal|test|invalid|onion)\.?$/i.test(url.hostname)) return "weserv";
  return value;
}

function commonsImage(file, width) {
  if (typeof file !== "string" || file.length > 255 || /[/\\:#?%\p{Cc}]/u.test(file)) return null;
  const name = file.trim().replace(/ /g, "_");
  const ext = /\.(jpe?g|png|webp|svg|pdf|djvu)$/i.exec(name)?.[1].toLowerCase();
  if (!ext) return null;
  const hash = createHash("md5").update(name).digest("hex");
  const encoded = encodeURIComponent(name);
  const base = "https://upload.wikimedia.org/wikipedia/commons";
  const filename = `${hash[0]}/${hash.slice(0, 2)}/${encoded}`;
  const document = ext === "pdf" || ext === "djvu";
  if (!width) return document || ext === "svg" ? null : `${base}/${filename}`;
  const thumb = document ? `page1-${width}px-${encoded}.jpg` : `${width}px-${encoded}${ext === "svg" ? ".png" : ""}`;
  return `${base}/thumb/${filename}/${thumb}`;
}

function relayImage(url, relay) {
  if (relay === "off") return null;
  if (relay === "weserv") return `https://images.weserv.nl/?url=${encodeURIComponent(url)}`;
  if (relay === "photon") return `https://i0.wp.com/${url.slice("https://".length)}`;
  const template = normalizeImageRelay(relay);
  return template.startsWith("https://") ? template.replace("{url}", encodeURIComponent(url)) : relayImage(url, template);
}

function cleanAuthor(value) {
  if (typeof value !== "string") return undefined;
  return value.replace(/<[^>]*>/g, "").replace(/\p{Cc}/gu, " ").trim().slice(0, 60) || undefined;
}

function credit(source, sourceUrl, author) {
  return { source, sourceUrl, author: cleanAuthor(author) };
}

async function findCommons(node, input, request, relay) {
  const props = PROPERTIES[input.kind];
  const order = [...new Set([...(VIEW_PROPERTIES[input.view] || []).filter(p => props.includes(p)), ...props])];
  const images = order.flatMap(prop => (node.images || []).filter(row => row.prop === prop));
  const wp = [...(node.wp || [])].sort((a, b) => Number(b.lang === input.lang) - Number(a.lang === input.lang));
  const visited = new Set();
  for (const [tier, rows] of [["atlas", images], ["wp", wp]]) {
    for (const row of rows) {
      for (const width of [undefined, 1280, 330]) {
        const url = commonsImage(row.file, width);
        if (!url || visited.has(url)) continue;
        visited.add(url);
        const timeoutMs = width ? undefined : 3500;
        const response = await request.image(url, { wikimedia: true, timeoutMs }) ||
          await request.image(relayImage(url, relay), { relay: true, timeoutMs });
        if (response) return { ...response, tier, credit: credit("Wikimedia Commons", `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(row.file)}`, row.author) };
      }
    }
  }
  return null;
}

const numberId = value => /^\d{1,16}$/.test(String(value ?? "")) ? String(value) : null;

async function findTaxon(ext, request) {
  const inat = numberId(ext.P3151);
  if (inat) {
    const data = await request.json(`https://api.inaturalist.org/v1/taxa/${inat}`);
    const photo = (Array.isArray(data?.results) ? data.results : []).find(row => String(row?.id) === inat)?.default_photo;
    const hosts = ["inaturalist-open-data.s3.amazonaws.com", "static.inaturalist.org", "www.inaturalist.org"];
    const urls = [photo?.medium_url, photo?.url];
    const url = urls.map(value => allowedUrl(value, hosts, /^\/photos\/\d+\/(?:square|small|medium)\.(?:jpe?g|png|webp)$/i)).find(Boolean);
    const image = url && await request.image(url.replace(/\/(?:square|small)(\.[a-z]+)$/i, "/medium$1"));
    const author = cleanAuthor(photo?.attribution)?.replace(/\s*\([^()]*rights reserved[^()]*\)\s*$/i, "");
    if (image) return { ...image, credit: credit("iNaturalist", `https://www.inaturalist.org/taxa/${inat}`, author) };
  }
  const gbif = numberId(ext.P846);
  if (!gbif) return null;
  const media = await request.json(`https://api.gbif.org/v1/species/${gbif}/media?limit=5`);
  for (const row of Array.isArray(media?.results) ? media.results.slice(0, 5) : []) {
    if (row?.type !== "StillImage") continue;
    const url = allowedUrl(row.identifier, ["inaturalist-open-data.s3.amazonaws.com", "static.inaturalist.org"], /^\/photos\/\d+\/(?:square|small|medium|large|original)\.(?:jpe?g|png|webp)$/i) ||
      allowedUrl(row.identifier, ["upload.wikimedia.org"], /^\/wikipedia\/commons\/(?:thumb\/)?[a-f]\/[a-f0-9]{2}\//);
    const image = url && await request.image(url);
    if (image) return { ...image, credit: credit("GBIF", `https://www.gbif.org/species/${gbif}`, row.rightsHolder) };
  }
  return null;
}

async function findWork(ext, request) {
  const met = numberId(ext.P3634);
  if (met) {
    const data = await request.json(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${met}`);
    const url = allowedUrl(data?.primaryImageSmall, ["images.metmuseum.org"], /^\/(?:CRDImages|content)\/.+\.(?:jpe?g|png)$/i);
    const image = url && await request.image(url);
    if (image) return { ...image, credit: credit("The Metropolitan Museum of Art", `https://www.metmuseum.org/art/collection/search/${met}`, data.artistDisplayName) };
  }
  const artic = numberId(ext.P4610);
  if (!artic) return null;
  const data = (await request.json(`https://api.artic.edu/api/v1/artworks/${artic}?fields=image_id,artist_title`))?.data;
  const id = data?.image_id;
  if (typeof id !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return null;
  const image = await request.image(`https://www.artic.edu/iiif/2/${id}/full/!330,330/0/default.jpg`, { artic: true });
  return image && { ...image, credit: credit("Art Institute of Chicago", `https://www.artic.edu/artworks/${artic}`, data.artist_title) };
}

function englishLabel(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9 .,'’()&-]{0,79}$/u.test(value) ? value : null;
}

function containsLabel(title, label) {
  const words = value => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return typeof title === "string" && ` ${words(title)} `.includes(` ${words(label)} `);
}

async function findExternal(node, kind, request) {
  const ext = node.ext || {};
  if (kind === "taxon") return findTaxon(ext, request);
  if (kind === "work") return findWork(ext, request);
  if (kind === "chemical") {
    const cid = numberId(ext.P662);
    if (!cid) return null;
    const image = await request.image(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/PNG?image_size=300x300`);
    return image && { ...image, credit: credit("PubChem", `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`) };
  }
  const en = englishLabel(node.en);
  if (kind !== "astronomy" || !en) return null;
  const data = await request.json(`https://images-api.nasa.gov/search?q=${encodeURIComponent(en)}&media_type=image&page_size=5`);
  const items = data?.collection?.items;
  for (const row of Array.isArray(items) ? items.slice(0, 5) : []) {
    const meta = row?.data?.[0];
    if (!containsLabel(meta?.title, en) || !/^[\w.-]{1,100}$/.test(meta.nasa_id || "")) continue;
    const url = allowedUrl(row.links?.[0]?.href, ["images-assets.nasa.gov"], /^\/image\/[\w.-]+\/[\w.~%-]+\.(?:jpe?g|png)$/i);
    const image = url && await request.image(url);
    if (image) return { ...image, credit: credit("NASA", `https://images.nasa.gov/details/${meta.nasa_id}`, meta.secondary_creator) };
  }
  return null;
}

async function findSearch(node, request, norm) {
  const zh = typeof node.zh === "string" && /^[\p{L}\p{N} ·・（）()《》-]{1,80}$/u.test(node.zh) ? node.zh : null;
  const en = englishLabel(node.en);
  if (zh) {
    const term = encodeURIComponent(zh);
    const baike = await request.json(`https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?appid=379020&bk_key=${term}`);
    const title = baike?.title;
    const foreign = baike?.m25_nameE || (Array.isArray(baike?.card) ? baike.card : []).find(row => row?.name === "外文名")?.value?.[0];
    const conflictingAlias = foreign && (!en || norm(foreign) !== norm(en));
    const url = allowedUrl(baike?.image, ["bkimg.cdn.bcebos.com"], /^\/pic\/[a-f0-9]+$/i);
    if (title === zh && !conflictingAlias && !/小游戏|电子游戏/.test(baike?.desc || "") && url) {
      return { url, credit: credit("百度百科", `https://baike.baidu.com/item/${term}`) };
    }
    const so = await request.json(`https://image.so.com/j?q=${term}&pn=5`);
    for (const row of Array.isArray(so?.list) ? so.list.slice(0, 5) : []) {
      if (typeof row?.title !== "string" || !row.title.includes(zh) || /卡通|游戏|壁纸|表情包/.test(row.title)) continue;
      const thumb = httpsUrl(row.thumb);
      if (thumb && !thumb.search && isImageHost(thumb.hostname) && /\.qhimg\.com$/.test(thumb.hostname) && /^\/[-\w./%]+$/.test(thumb.pathname)) {
        return { url: thumb.href, credit: credit("搜索结果，未核实", `https://image.so.com/i?q=${term}`) };
      }
    }
  }
  if (!en) return null;
  const data = await request.json(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(en)}&page_size=5`);
  for (const row of Array.isArray(data?.results) ? data.results.slice(0, 5) : []) {
    const id = row?.id;
    if (!containsLabel(row?.title, en) || typeof id !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) continue;
    return { url: `https://api.openverse.org/v1/images/${id}/thumb/`, credit: credit("Openverse", `https://openverse.org/image/${id}`, row.creator) };
  }
  return null;
}

module.exports = { PROPERTIES, VIEW_PROPERTIES, httpsUrl, normalizeImageRelay, isImageHost, isJsonHost, isSearchHost, commonsImage, findCommons, findExternal, findSearch };
