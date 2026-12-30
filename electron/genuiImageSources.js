"use strict";

const { createHash } = require("crypto");
const { isIP } = require("net");

const PROPERTIES = {
  anatomy: ["P5555", "P2713", "P18"], taxon: ["P18", "P181"], structure: ["P5555", "P2713", "P18"],
  person: ["P18"], work: ["P18", "P996"], artifact: ["P18", "P2716"],
  building: ["P18", "P3311", "P5775", "P8592"], place: ["P242", "P1621", "P1943", "P1944"],
  chemical: ["P117", "P8224"], astronomy: ["P18", "P491"], flag: ["P41", "P94", "P4004", "P154", "P158"],
  book: ["P18", "P996"], product: ["P18"], mineral: ["P18"],
  document: ["P996", "P3030", "P109"], object: ["P18", "P5555"], event: ["P18", "P242"],
};
const IMAGE_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org", "images.weserv.nl", "i0.wp.com"]);
function isImageHost(host) { return IMAGE_HOSTS.has(host); }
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

module.exports = { PROPERTIES, VIEW_PROPERTIES, httpsUrl, normalizeImageRelay, isImageHost, relayImage, commonsImage, findCommons };
