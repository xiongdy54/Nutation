// M6-3（v30）：HTML 文件导入转换（渲染层）
// 管线：DOMParser 解析 → @mozilla/readability 提取正文 → DOMPurify 清洗 → turndown（ATX + GFM 表格）→ markdown
// 回退链：Readability 返回 null（非文章页/结构异常）时整页 body 走同一 DOMPurify+turndown 管线，保证任意 HTML 可导入。
// 渲染层执行的理由：DOMParser/DOMPurify 是浏览器原生能力；主进程等价需 jsdom（不为单一功能引入运行时重依赖，
// jsdom 仅作测试 devDependency，见 tests/m6-3.test.cjs）。
// 规格：AI_DEVELOPMENT_GUIDE.md §9.1 M6-3。
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import DOMPurify from "dompurify";

// turndown（与 main-process importers.js 同配置：ATX 标题供合成管线章节切分）
const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-"
});

/** 单元格文字；图片等媒体保留为 markdown 引用（只取 textContent 会把它们丢掉，D458） */
function cellText(cell: Element): string {
  let out = "";
  for (const n of Array.from(cell.childNodes) as Element[]) {
    if (n.nodeType === 3) out += n.nodeValue || "";
    else if (n.nodeName === "IMG") out += ` ![${String(n.getAttribute("alt") || "").replace(/[[\]\n]/g, " ")}](${n.getAttribute("src") || ""}) `;
    else if (n.nodeType === 1) out += cellText(n);
  }
  return out;
}

/** 版式表格：没有并列的列，或表中套表——按普通正文处理，不压成一格 */
function isLayoutTable(tableNode: Element): boolean {
  if (tableNode.querySelector("table")) return true;
  const rows = Array.from(tableNode.querySelectorAll("tr"));
  return Boolean(tableNode.querySelector("img")) && rows.every((r) => r.querySelectorAll("th,td").length < 2);
}

// word 导入的表格 GFM 规则同源实现（HTML 表格在文章里常见：词表/对照表）
function tableToGfm(tableNode: Element): string {
  const rows = Array.from(tableNode.querySelectorAll("tr"));
  if (!rows.length) return "";
  const grid = rows.map((r) =>
    Array.from(r.querySelectorAll("th,td")).map((c) => {
      const t = cellText(c).replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
      return t || " ";
    })
  );
  const cols = Math.max(...grid.map((r) => r.length));
  const pad = (row: string[]) => {
    const a = row.slice();
    while (a.length < cols) a.push(" ");
    return a;
  };
  const lines: string[] = [];
  lines.push("| " + pad(grid[0]).join(" | ") + " |");
  lines.push("|" + new Array(cols).fill(" --- ").join("|") + "|");
  for (let i = 1; i < grid.length; i++) lines.push("| " + pad(grid[i]).join(" | ") + " |");
  return lines.join("\n");
}

turndown.addRule("gfmTable", {
  filter: (node) => node.nodeName === "TABLE",
  replacement: (content, node) => (isLayoutTable(node as unknown as Element) ? `\n\n${content}\n\n` : "\n\n" + tableToGfm(node as unknown as Element) + "\n\n")
});

/** 清洗配置：剥脚本/样式等非正文元素（图片与音视频此前已换成占位图，D458），禁 style/class/id 属性 */
const SANITIZE_CONFIG = {
  FORBID_TAGS: ["style", "script", "link", "meta", "noscript", "iframe", "video", "audio", "form"],
  FORBID_ATTR: ["style", "class", "id", "onerror", "onload"]
};

// ---------- 敌意结构护栏（F40 C-03 / C-05）----------
// Readability / DOMPurify / turndown 都按 DOM 递归；5 万层嵌套会栈溢出或把导入拖到十几秒。
// 超深/超多标签的输入直接降级为纯文本（保留可读正文），不进入递归管线。
const MAX_HTML_DEPTH = 128;
const MAX_HTML_TAGS = 200000;
const MAX_HTML_CHARS = 8 * 1024 * 1024;
// 浏览器会隐式闭合这些元素：网页里大量不带 </p></li> 的写法不能被误判成「深度嵌套」。
const HTML_IMPLIED_END: Record<string, string[]> = {
  p: ["p"],
  li: ["li"],
  dt: ["dt", "dd"],
  dd: ["dt", "dd"],
  tr: ["tr"],
  td: ["td", "th"],
  th: ["td", "th"],
  option: ["option"]
};

/** 去掉脚本、样式与注释。从左到右只扫一遍：脚本里的 `<!--` 不会被当成注释开头吞掉后面的正文，未闭合的也不会反复回扫。 */
function dropNonContent(src: string): string {
  const open = /<!--|<(script|style)\b/gi;
  const unclosed = new Set<string>();
  let out = "";
  let from = 0;
  for (let m = open.exec(src); m; m = open.exec(src)) {
    const kind = (m[1] || "!--").toLowerCase();
    if (unclosed.has(kind)) continue;
    const close = kind === "!--" ? /-->/g : kind === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;
    close.lastIndex = open.lastIndex;
    if (!close.exec(src)) {
      unclosed.add(kind);
      continue;
    }
    out += src.slice(from, m.index) + " ";
    from = open.lastIndex = close.lastIndex;
  }
  return out + src.slice(from);
}

/** 替换标签；最后一个 > 之后没有完整标签，不进正则（大量落单的 < 会让它逐个扫到文件尾） */
function replaceTags(html: string, re: RegExp, fn: (tag: string) => string): string {
  const end = html.lastIndexOf(">") + 1;
  return html.slice(0, end).replace(re, fn) + html.slice(end);
}

/** 迭代扫描标签深度与数量：不建 DOM、不递归，超限立即返回。 */
function htmlExceedsBudget(src: string): boolean {
  if (src.length > MAX_HTML_CHARS * 8) return true;
  const content = dropNonContent(src);
  const stripped = content.slice(0, content.lastIndexOf(">") + 1); // 最后一个 > 之后不会再有标签，免得逐个回扫到文件尾
  if (content.length > MAX_HTML_CHARS) return true; // 只算正文结构：内嵌脚本再大也不影响转换
  const re = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g;
  const stack: string[] = [];
  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  let tags = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stripped)) !== null) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    const selfClosing = /\/\s*$/.test(m[3] || "");
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i] === name) {
          stack.length = i;
          break;
        }
      }
    } else if (!selfClosing && !voidTags.has(name)) {
      const implied = HTML_IMPLIED_END[name];
      if (implied) {
        for (let i = stack.length - 1; i >= 0; i--) {
          if (implied.includes(stack[i])) {
            stack.length = i;
            break;
          }
        }
      }
      stack.push(name);
      if (stack.length > MAX_HTML_DEPTH) return true;
    }
    if (++tags > MAX_HTML_TAGS) return true;
  }
  return false;
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", middot: "·", times: "×", divide: "÷", copy: "©",
  reg: "®", trade: "™", deg: "°", plusmn: "±", sup2: "²", sup3: "³", frac12: "½", frac14: "¼",
  frac34: "¾", laquo: "«", raquo: "»", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§",
  para: "¶", bull: "•", larr: "←", rarr: "→", uarr: "↑", darr: "↓", harr: "↔"
};

/** 有界实体解码：未知实体原样保留，不吞正文。 */
function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{0,31});?/g, (m, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m;
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    const v = HTML_ENTITIES[body.toLowerCase()];
    return v === undefined ? m : v;
  });
}

function htmlToPlainText(html: string): string {
  const stripped = replaceTags(dropNonContent(String(html || "")), /<[^>]*>/g, () => " ");
  return decodeEntities(stripped).replace(/\s+/g, " ").trim();
}

/**
 * 把病理级单字符长串收敛到短串。
 * 只在「可读字符（字母/数字/CJK）占比 < 5%」时启用——正常文章/代码即使偶有长分隔线也不改写；
 * 触发场景是 4 万个解不开的 `&` 或 5 万个 `×` 这类把正文挤没的解码产物。
 */
function collapseSymbolRuns(markdown: string): string {
  if (!markdown) return markdown;
  const readable = (markdown.match(/[\p{L}\p{N}]/gu) || []).length;
  if (readable >= markdown.length * 0.05) return markdown;
  return markdown.replace(/([^\s\p{L}\p{N}])\1{999,}/gu, (_m, ch: string) => ch.repeat(8));
}

export interface HtmlImportResult {
  title: string;
  markdown: string;
  /** 提取方式（诊断留痕）：readability=正文提取成功；fallback=整页回退 */
  via: "readability" | "fallback";
  /** D458：正文里 `https://media.invalid/<n>` 占位 → 第 n 处媒体的候选地址（按优先级），由主进程取回入库 */
  sources: string[][];
  /** 网页原地址（取不到为空）：主进程用它解析本机没有的相对路径 */
  pageUrl: string;
}

/** 由 html 文本提取书名：Readability 标题 → <title> → 首个一级标题 → 空 */
function deriveTitle(doc: Document, readTitle: string | null | undefined, markdown: string): string {
  const t = (readTitle || doc.title || "").trim();
  if (t) return t;
  const h1 = doc.querySelector("h1");
  if (h1?.textContent?.trim()) return h1.textContent.trim();
  const m = /^#\s+(.+)$/m.exec(markdown);
  return m ? m[1].trim() : "";
}

/**
 * HTML 文件字节 → 文本（与主进程 decodeTextBytes 同策略：BOM → 严格 UTF-8 → GBK 回退）。
 * 渲染层 TextDecoder 走 Chromium full-ICU，GBK 可用；主进程那份走 Node 的 ICU。
 * 注意：HTML 常声明 charset（gb2312/gbk），严格 UTF-8 失败即 GBK 能覆盖绝大多数中文网页存档。
 */
export function decodeHtmlBytes(buf: Uint8Array): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(buf.subarray(3));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buf.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder("gbk").decode(buf);
    } catch {
      return new TextDecoder("utf-8").decode(buf);
    }
  }
}

// ---------- 媒体占位（D458）----------
// 正文提取与清洗都不认识懒加载、音视频和内嵌数据，会把它们当噪音删掉。
// 先把每一处媒体统一换成一张普通占位图，候选地址另存；取文件、判类型、入库都由主进程 importMedia.js 完成。
const MEDIA_TOKEN_PREFIX = "https://media.invalid/";
const INLINE_MEDIA_RE = /data:(?:image|audio|video)\/[\w.+-]+(?:;[\w=.-]+)*;base64,[A-Za-z0-9+/=]+/gi;
const MEDIA_FILE_RE = /\.(?:mp3|m4a|aac|wav|ogg|oga|opus|flac|mp4|m4v|webm)(?:[?#].*)?$/i;
/** 网页里嵌的播放器取不到文件，留成可点开的链接 */
const PLAYER_HOST_RE = /(?:^|\.)(?:youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com|bilibili\.com|youku\.com|v\.qq\.com|iqiyi\.com|dailymotion\.com|soundcloud\.com|spotify\.com|music\.163\.com|podcasts\.apple\.com)$/i;
const LAZY_ATTRS = ["data-src", "data-original", "data-original-src", "data-actualsrc", "data-lazy-src", "data-lazy", "data-url"];

function mediaToken(sources: string[][], candidates: string[]): string {
  return MEDIA_TOKEN_PREFIX + (sources.push(candidates) - 1);
}

const sourceSrcset = (s: Element) => bestOfSrcset(s.getAttribute("data-srcset") || s.getAttribute("srcset"));

/** srcset 里最清晰的一张 */
function bestOfSrcset(srcset: string | null): string {
  let best = "";
  let score = -1;
  for (const part of String(srcset || "").split(/,\s+|,(?=https?:)/)) {
    const [url, size] = part.trim().split(/\s+/);
    const n = parseFloat(size || "1") || 1;
    if (url && n > score) {
      best = url;
      score = n;
    }
  }
  return best;
}

/** 只给深色模式或打印用的版本，默认不该选它 */
const isAltScheme = (s: Element) => /prefers-color-scheme:\s*dark|\bprint\b/i.test(s.getAttribute("media") || "");

/** 按优先级排好的候选地址；src 放最后——有懒加载属性或多分辨率来源时它往往只是占位图（本机副本由主进程先找） */
function imageCandidates(img: Element, extra: Element[] = []): string[] {
  const src = img.getAttribute("src") || "";
  const pictures = [...Array.from(img.closest("picture")?.querySelectorAll("source") ?? []), ...extra];
  const lazy = LAZY_ATTRS.map((a) => img.getAttribute(a) || "").filter((v) => /[/.]/.test(v));
  return [
    ...lazy,
    bestOfSrcset(img.getAttribute("data-srcset")),
    bestOfSrcset(img.getAttribute("srcset")),
    ...pictures.filter((s) => !isAltScheme(s)).map(sourceSrcset),
    src,
    ...pictures.filter(isAltScheme).map(sourceSrcset)
  ];
}

function pageUrlOf(doc: Document, src: string): string {
  const found = [
    doc.querySelector("base[href]")?.getAttribute("href"),
    /<!--\s*saved from url=\(\d+\)(\S+)/i.exec(src.slice(0, 4096))?.[1],
    /Page saved with SingleFile[\s\S]{0,40}?url:\s*(\S+)/i.exec(src.slice(0, 4096))?.[1],
    doc.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    doc.querySelector('meta[property="og:url"]')?.getAttribute("content")
  ];
  return found.find((u) => /^https?:\/\//i.test(u || "")) || "";
}

/** 自成一体的插图 SVG（不依赖页面样式）；图标返回空 */
function standaloneSvg(svg: Element): string {
  const box = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const w = parseFloat(svg.getAttribute("width") || "") || box[2] || 0;
  const h = parseFloat(svg.getAttribute("height") || "") || box[3] || 0;
  if (Math.max(w, h) < 100 || svg.closest('button, a, nav, [aria-hidden="true"]')) return "";
  const copy = svg.cloneNode(true) as Element;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  if (!copy.getAttribute("width") && box[2]) copy.setAttribute("width", String(box[2]));
  if (!copy.getAttribute("height") && box[3]) copy.setAttribute("height", String(box[3]));
  const text = new XMLSerializer().serializeToString(copy);
  if (/var\(--|<use\b|<foreignObject\b/i.test(text) || (/\sclass=/.test(text) && !/<style\b/i.test(text))) return "";
  return `data:image/svg+xml,${encodeURIComponent(text)}`;
}

/** 把文档里的图片、音频、视频、插图统一换成占位图 */
function tokenizeMedia(doc: Document, sources: string[][]): void {
  const place = (el: Element, candidates: string[], alt: string, block = false) => {
    // 已是占位的内嵌数据并回候选表，保持原有优先级
    const list = [...new Set(candidates.filter(Boolean).flatMap((c) =>
      c.startsWith(MEDIA_TOKEN_PREFIX) ? sources[Number(c.slice(MEDIA_TOKEN_PREFIX.length))] ?? [] : [c]))];
    if (!list.length) return el.remove();
    const img = doc.createElement("img");
    img.setAttribute("src", mediaToken(sources, list));
    img.setAttribute("alt", alt.replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim());
    if (!block) return el.replaceWith(img);
    const p = doc.createElement("p");
    p.appendChild(img);
    el.replaceWith(p);
  };
  const label = (el: Element) => el.getAttribute("alt") || el.getAttribute("title") || el.getAttribute("aria-label") || "";

  // 懒加载的后备图：并入前一张图的候选，避免同图出现两次
  for (const ns of Array.from(doc.querySelectorAll("noscript"))) {
    const real = ns.querySelector("img");
    if (!real) continue;
    const prev = ns.previousElementSibling;
    const lazy = prev?.matches("img") ? prev : prev?.querySelector("img");
    if (lazy && !lazy.getAttribute("data-src")) lazy.setAttribute("data-src", bestOfSrcset(real.getAttribute("srcset")) || real.getAttribute("src") || "");
    if (lazy) ns.remove();
    else ns.replaceWith(real);
  }
  for (const el of Array.from(doc.querySelectorAll("audio, video"))) {
    place(el, [el.getAttribute("src") || "", el.getAttribute("data-src") || "", ...Array.from(el.querySelectorAll("source")).map((s) => s.getAttribute("src") || "")], label(el), !el.closest("p"));
  }
  for (const el of Array.from(doc.querySelectorAll("embed[src], object[data]"))) {
    const src = el.getAttribute("src") || el.getAttribute("data") || "";
    if (MEDIA_FILE_RE.test(src) || /^(?:audio|video|image)\//i.test(el.getAttribute("type") || "")) place(el, [src], label(el), !el.closest("p"));
  }
  for (const el of Array.from(doc.querySelectorAll("iframe"))) {
    const src = (el.getAttribute("src") || el.getAttribute("data-src") || "").replace(/^\/\//, "https://");
    let host = "";
    try { host = new URL(src).hostname; } catch { /* 相对地址 */ }
    if (!PLAYER_HOST_RE.test(host)) continue;
    const p = doc.createElement("p");
    const a = doc.createElement("a");
    a.setAttribute("href", src);
    a.textContent = label(el).trim() || src;
    p.appendChild(a);
    el.replaceWith(p);
  }
  for (const el of Array.from(doc.querySelectorAll("svg"))) {
    if (!doc.contains(el) || el.parentElement?.closest("svg")) continue;
    const data = standaloneSvg(el);
    if (data) place(el, [data], label(el));
  }
  for (const el of Array.from(doc.querySelectorAll("img"))) {
    const alt = label(el);
    // 表情图（WordPress 等把 😀 换成图片）：还原成字符
    if (/^\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\p{M}]*$/u.test(alt)) {
      el.replaceWith(doc.createTextNode(alt));
      continue;
    }
    const target = el.closest("picture") ?? el;
    place(target, imageCandidates(el), alt);
  }
}

/**
 * HTML 文件 → { title, markdown }（M6-3 主入口）。
 * 注意：调用方须在 DOM 可用的环境（渲染层）执行；纯函数化到「文本进、markdown 出」便于上下文理解。
 */
/** 降级为纯文本时也留住媒体：标签摊平成一层再解析，不受原文嵌套深度影响。 */
function flattenMedia(src: string, sources: string[][]): string {
  const re = /<(?:img|audio|video|source|picture)\b[^>]*>/gi;
  let pictureSources: Element[] = [];
  const flat = new DOMParser().parseFromString("<body></body>", "text/html");
  return replaceTags(dropNonContent(src), re, (tag) => {
    if (/^<picture/i.test(tag)) {
      pictureSources = [];
      return "";
    }
    flat.body.innerHTML = /^<source/i.test(tag) ? `<audio>${tag}</audio>` : tag;
    const el = flat.body.querySelector("source") ?? flat.body.firstElementChild;
    if (!el) return "";
    if (el.matches("source") && sourceSrcset(el)) {
      pictureSources.push(el);
      return "";
    }
    const list = el.matches("img") ? imageCandidates(el, pictureSources.splice(0)) : [el.getAttribute("src") || ""];
    const candidates = list.filter(Boolean).flatMap((c) =>
      c.startsWith(MEDIA_TOKEN_PREFIX) ? sources[Number(c.slice(MEDIA_TOKEN_PREFIX.length))] ?? [] : [c]);
    if (!candidates.length) return "";
    const alt = (el.getAttribute("alt") || "").replace(/[[\]<>]/g, " ").replace(/\s+/g, " ").trim();
    return `<p>![${alt}](${mediaToken(sources, candidates)})</p>`;
  });
}

export function htmlToMarkdown(html: string): HtmlImportResult {
  // 内嵌媒体先换成短占位：单文件网页动辄几十 MB 的 base64 不该算进结构体积，也不必过 DOM
  const sources: string[][] = [];
  const src = String(html || "").replace(INLINE_MEDIA_RE, (m) => mediaToken(sources, [m]));
  if (!src.trim()) return { title: "", markdown: "", via: "fallback", sources: [], pageUrl: "" };

  // C-03：深嵌套/超大结构不进递归管线，直接降级为纯文本
  if (htmlExceedsBudget(src)) {
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(src);
    // 压成一行后，零散的反引号会把中间的图片圈成「代码」
    const plain = htmlToPlainText(flattenMedia(src, sources)).replace(/`/g, "\\`");
    const head = src.slice(0, 1_000_000).split(/<\/head\s*>/i)[0];
    return {
      title: decodeEntities((titleMatch?.[1] || "").replace(/\s+/g, " ").trim()),
      markdown: collapseSymbolRuns(plain),
      via: "fallback",
      sources,
      pageUrl: pageUrlOf(new DOMParser().parseFromString(head, "text/html"), head)
    };
  }

  const doc = new DOMParser().parseFromString(src, "text/html");
  const pageUrl = pageUrlOf(doc, src);
  tokenizeMedia(doc, sources);

  // 回退链第 1 步：Readability 正文提取（article 结构）
  let markdown = "";
  let via: HtmlImportResult["via"] = "fallback";
  let readTitle: string | null = null;
  try {
    const article = new Readability(doc.cloneNode(true) as Document).parse();
    if (article && (article.content || "").trim()) {
      const cleanHtml = DOMPurify.sanitize(article.content || "", SANITIZE_CONFIG);
      markdown = turndown.turndown(cleanHtml).trim();
      readTitle = article.title || null;
      via = "readability";
    }
  } catch {
    /* 落到整页回退 */
  }

  // 回退链第 2 步：整页 body（非文章页：列表页/说明页等）
  if (!markdown) {
    const cleanHtml = DOMPurify.sanitize(doc.body?.innerHTML ?? "", SANITIZE_CONFIG);
    markdown = turndown.turndown(cleanHtml).trim();
    via = "fallback";
  }

  // 尾部空行收敛 + 连续空白压缩（与合成管线输入整洁度要求一致）
  markdown = collapseSymbolRuns(markdown.replace(/\n{3,}/g, "\n\n").trim());
  return { title: deriveTitle(doc, readTitle, markdown), markdown, via, sources, pageUrl };
}
