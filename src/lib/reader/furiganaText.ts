// 注音（振り仮名）的轻量文本工具（v49.244 / D417）：断行接回、ruby 形式解析、EPUB/HTML <ruby> 选区取字。
// 首屏会用到（Reader / 制卡 / 朗读），故与 PDF 几何识别（furigana.ts）分开，控制首屏体积。

const KANJI = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3005\u3006\u30f6]/;
const CJK_CHAR = "\\u3000-\\u303f\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef";

export function isRubyNode(n: Node): boolean {
  const el = n.nodeType === 1 ? (n as Element) : n.parentElement;
  return !!el?.closest?.(".nui-ruby-rt, rt, rp");
}

/** 排版断行与汉字间空格：CJK 两侧之间的空白（含单个换行）去掉；空行（段落）保留为一个换行 */
export function joinCjkBreaks(text: string): string {
  const between = new RegExp(`([${CJK_CHAR}])[ \\t\\u00a0]*\\n?[ \\t\\u00a0]*(?=[${CJK_CHAR}])`, "g");
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t\u00a0]*\n\s*/g, "\u0000")
    .replace(between, "$1")
    .replace(/\u0000/g, "\n");
}

/** ruby 形式 → 渲染片段（纯文本 / 汉字+读音），供 React 直接渲染、不走 innerHTML */
export function rubySegments(md: string): Array<string | { base: string; reading: string }> {
  const out: Array<string | { base: string; reading: string }> = [];
  const re = /<ruby>([^<]*)<rt>([^<]*)<\/rt><\/ruby>/g;
  let k = 0;
  for (let m = re.exec(md); m; m = re.exec(md)) {
    if (m.index > k) out.push(md.slice(k, m.index));
    out.push({ base: m[1], reading: m[2] });
    k = m.index + m[0].length;
  }
  if (k < md.length) out.push(md.slice(k));
  return out;
}

/** ruby 形式 → 去注音正文 */
export function stripRuby(md: string): string {
  return md.replace(/<rp>[^<]*<\/rp>/g, "").replace(/<rt>[^<]*<\/rt>/g, "").replace(/<\/?ruby>/g, "");
}

/** ruby 形式 → 全假名读音；有汉字没被注音覆盖时返回 null（读音不完整不能拿去查词） */
export function rubyReading(md: string): string | null {
  if (!md.includes("<ruby>")) return null;
  const reading = md.replace(/<rp>[^<]*<\/rp>/g, "").replace(/<ruby>[^<]*<rt>([^<]*)<\/rt><\/ruby>/g, "$1");
  const plain = reading.replace(/\s+/g, "");
  if (!plain || KANJI.test(plain) || /<[^>]+>/.test(plain)) return null;
  return plain;
}

// ---------------- EPUB / HTML（真 ruby 标签）----------------

const BLOCK = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|TR|SECTION|ARTICLE|PRE|DT|DD|FIGCAPTION)$/;

/** Range 内含 <ruby> 时返回剔注音的正文与 ruby 形式；不含则返回 null（沿用原生 toString） */
export function domRangeText(range: Range): { clean: string; ruby: string } | null {
  const frag = range.cloneContents();
  if (!frag.querySelector("ruby, rt, rp") && !isRubyNode(range.startContainer)) return null;
  let out = "";
  const nl = () => { if (out && !out.endsWith("\n")) out += "\n"; };
  const walk = (n: Node): void => {
    if (n.nodeType === 3) { if (!n.parentElement?.closest("rt, rp")) out += (n as Text).data; return; }
    const tag = (n as Element).tagName ?? "";
    if (tag === "RT" || tag === "RP") return;
    if (tag === "BR") { out += "\n"; return; }
    if (tag === "RUBY") {
      let base = "", read = "";
      n.childNodes.forEach((c) => { const t = (c as Element).tagName; if (t === "RT") read += c.textContent ?? ""; else if (t !== "RP") base += c.textContent ?? ""; });
      out += read.trim() && base ? `<ruby>${base}<rt>${read.trim()}</rt></ruby>` : base;
      return;
    }
    const block = BLOCK.test(tag);
    if (block) nl();
    n.childNodes.forEach(walk);
    if (block) nl();
  };
  walk(frag);
  const ruby = out.replace(/\n{2,}/g, "\n").trim();
  return { clean: stripRuby(ruby), ruby };
}
