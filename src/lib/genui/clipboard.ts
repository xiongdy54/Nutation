// D299：组件复制——同时写入 text/plain（Markdown，任意编辑器/Anki/制卡面板可用）与 text/html（富文本，
// Word/飞书/Notion 等粘贴保留表格与公式），HTML 根元素携带 data-nui（base64 JSON），
// 将来制卡面板粘贴可据此无损还原为原生组件（任务卡 T-G5）。
import { blockToMarkdown, fmtSci, PARSE_KIND_LABEL, PARSE_KINDS, type TreeNode, type UIBlock } from "./spec";
export { copyText, decodeNuiHtml } from "./copyLazy";
import { diagramOf } from "./diagramFrom";
import type { ImageResolveResult } from "./imageAPI";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export function b64json(v: unknown): string {
  const s = JSON.stringify(v);
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** 组件 → 富文本 HTML（不依赖 React；公式 HTML 由调用方传入 KaTeX 渲染结果） */
export function blockToHtml(b: UIBlock, formulaHtml?: string, image?: { src: string; credit?: ImageResolveResult["credit"]; width?: number }): string {
  const title = b.title ? `<p><strong>${esc(b.title)}</strong></p>` : "";
  let body = "";
  // 图表贴成图片（图片里已有标题）
  if (image && b.type !== "image") return `<div data-nui="${b64json(b)}"><p><img src="${esc(image.src)}" width="${image.width ?? 560}" alt="${esc(b.title ?? "")}"></p></div>`;
  switch (b.type) {
    case "formula":
      body = (formulaHtml ?? `<pre>${esc(b.latex)}</pre>`) + (b.vars?.length ? `<ul>${b.vars.map((v) => `<li><code>${esc(v.symbol)}</code>：${esc(v.meaning)}</li>`).join("")}</ul>` : "");
      break;
    case "compare":
      body = `<table border="1" cellpadding="4" style="border-collapse:collapse"><thead><tr><th></th>${b.entities.map((e) => `<th>${esc(e)}</th>`).join("")}</tr></thead><tbody>${b.rows
        .map((r) => `<tr><th>${esc(r.dimension)}</th>${r.values.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`;
      break;
    case "chart":
      body = `<table border="1" cellpadding="4" style="border-collapse:collapse"><thead><tr><th></th>${b.series.map((s) => `<th>${esc(s.name)}${b.unit ? `（${esc(b.unit)}）` : ""}</th>`).join("")}</tr></thead><tbody>${b.labels
        .map((l, i) => `<tr><th>${esc(l)}</th>${b.series.map((s) => `<td>${s.values[i]}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>${b.note ? `<p>${esc(b.note)}</p>` : ""}`;
      break;
    case "diagram":
      body = blockToMarkdown({ ...b, title: undefined }).split("\n").filter((l) => l.trim() && !/^\|(?: --- \|)+$/.test(l)).map((l) => `<p>${esc(l.replace(/\*\*/g, "").replace(/^\| | \|$/g, "").replace(/(?<!\\) \| /g, "\u3000"))}</p>`).join("");
      break;
    case "steps":
      body = `<ol>${b.steps.map((s) => `<li><strong>${esc(s.title)}</strong>${s.detail ? `：${esc(s.detail)}` : ""}</li>`).join("")}</ol>`;
      break;
    case "timeline":
      body = `<ul>${b.events.map((e) => `<li><strong>${esc(e.time)}</strong> ${esc(e.title)}${e.detail ? `：${esc(e.detail)}` : ""}</li>`).join("")}</ul>`;
      break;
    case "tree": {
      const walk = (n: TreeNode): string =>
        `<li>${esc(n.label)}${n.note ? `：${esc(n.note)}` : ""}${n.children?.length ? `<ul>${n.children.map(walk).join("")}</ul>` : ""}</li>`;
      body = `<ul>${walk(b.root)}</ul>`;
      break;
    }
    case "quiz":
      body = `<p>${esc(b.question)}</p><ol type="A">${b.options.map((o, i) => `<li>${esc(o)}${i === b.answer ? " ✓" : ""}</li>`).join("")}</ol>${b.explain ? `<p>${esc(b.explain)}</p>` : ""}`;
      break;
    case "speech":
      body = `<ul>${b.items.map((i) => `<li>${esc(i.text)}</li>`).join("")}</ul>`;
      break;
    case "glossary":
      body = `<dl>${b.terms.map((t) => `<dt><strong>${esc(t.term)}</strong>${t.alias ? `（${esc(t.alias)}）` : ""}</dt><dd>${esc(t.def)}</dd>`).join("")}</dl>`;
      break;
    case "analogy":
      body = `<table border="1" cellpadding="4" style="border-collapse:collapse"><thead><tr><th>${esc(b.source)}</th><th>${esc(b.target)}</th></tr></thead><tbody>${b.pairs
        .map((p) => `<tr><td>${esc(p.from)}</td><td>${esc(p.to)}</td></tr>`)
        .join("")}</tbody></table>${b.limit ? `<p>${esc(b.limit)}</p>` : ""}`;
      break;
    case "scale":
      body = `<ul>${b.items.map((i) => `<li>${esc(i.label)}：${esc(fmtSci(i.value))}${b.unit ? ` ${esc(b.unit)}` : ""}${i.note ? `（${esc(i.note)}）` : ""}</li>`).join("")}</ul>`;
      break;
    case "examples":
      body = `<ul>${b.items.map((i) => `<li><strong>${i.kind === "counter" ? "✗" : "✓"}</strong> ${esc(i.text)}${i.why ? `（${esc(i.why)}）` : ""}</li>`).join("")}</ul>`;
      break;
    case "breakdown":
      body = `<blockquote>${esc(b.sentence)}</blockquote><ul>${b.parts.map((p) => `<li><strong>${esc(p.role)}</strong>：${esc(p.text)}${p.note ? ` —— ${esc(p.note)}` : ""}</li>`).join("")}</ul>`;
      break;
    case "parse":
      body = `<blockquote>${esc(b.sentence)}</blockquote>${b.gloss ? `<p>${esc(b.gloss)}</p>` : ""}${PARSE_KINDS.map((k) => {
        const rows = b.items.filter((i) => i.kind === k);
        if (!rows.length) return "";
        return `<p><strong>${esc(PARSE_KIND_LABEL[k])}</strong></p><ul>${rows
          .map((i) => {
            const meta = [i.reading, i.pos].filter(Boolean).join(" · ");
            const extra = [i.rule, i.steps?.join(" → "), i.warn].filter(Boolean).join("；");
            return `<li><strong>${esc(i.form ?? i.text)}</strong>${meta ? `（${esc(meta)}）` : ""}：${esc(i.meaning)}${extra ? `（${esc(extra)}）` : ""}</li>`;
          })
          .join("")}</ul>`;
      }).join("")}`;
      break;
    case "lexeme":
      body = `<p><strong>${esc(b.word)}</strong> ${esc([b.form, b.reading, b.pos].filter(Boolean).join(" · "))}</p><ol>${b.senses.map((s) => `<li>${s.pos ? `<em>${esc(s.pos)}</em> ` : ""}${esc(s.def)}</li>`).join("")}</ol>${b.parts ? `<p>${b.parts.map((p) => `${esc(p.text)}（${esc(p.meaning)}）`).join(" + ")}</p>` : ""}`;
      break;
    case "usage":
      body = `<ul>${b.collocations.map((c) => `<li><strong>${esc(c.text)}</strong>${c.meaning ? `：${esc(c.meaning)}` : ""}${c.example ? `<br>${esc(c.example)}` : ""}</li>`).join("")}${b.similar.map((s) => `<li><strong>${esc(s.word)}</strong>：${esc(s.diff)}</li>`).join("")}</ul>${b.warn ? `<p>${esc(b.warn)}</p>` : ""}`;
      break;
    case "classical":
      body = `<blockquote>${esc(b.sentence)}</blockquote><ul>${b.notes.map((n) => `<li><strong>${esc(n.text)}</strong>${n.reading ? `（${esc(n.reading)}）` : ""}：${esc(n.meaning)}</li>`).join("")}</ul><p>${esc(b.translation ?? "")}</p>`;
      break;
    case "argument":
      body = `<p><strong>${esc(b.claim)}</strong></p>${b.against ? `<p>${esc(b.against)}</p>` : ""}<ol>${b.reasons.map((r) => `<li>${esc(r.text)}${r.evidence ? `<br>${esc(r.evidence)}` : ""}</li>`).join("")}</ol>`;
      break;
    case "html":
      body = `<pre>${esc(b.html)}</pre>`;
      break;
    case "entity":
      body = b.items.map((i) => {
        const meta = [i.reading, i.label, i.formal].filter(Boolean).map((x) => esc(x!)).concat(i.latin ? [`<em>${esc(i.latin)}</em>`] : [], [i.formula, i.by, i.detail].filter(Boolean).map((x) => esc(x!)));
        return `<p><strong>${esc(i.name)}</strong>${meta.length ? `（${meta.join("，")}）` : ""}${i.about ? `：${esc(i.about)}` : ""}</p>`;
      }).join("");
      break;
    case "dict":
      body = `<ul>${b.items.map((i) => `<li><strong>${esc(i.word)}</strong>${i.reading ? `（${esc(i.reading)}）` : ""}：${esc(i.gloss)}</li>`).join("")}</ul>`;
      break;
    case "research":
      body = `<p>${esc(b.answer)}</p><ol>${b.sources.map((x) => `<li><a href="${esc(x.url)}">${esc(x.title)}</a>${x.date ? `（${esc(x.date)}）` : ""}</li>`).join("")}</ol>`;
      break;
    case "person":
      body = `<p>${esc(blockToMarkdown(b))}</p>`;
      break;
    case "image": {
      if (!image || !/^(?:nuiimg:\/\/g\/[a-f0-9]{64}\.(?:jpg|png|webp)|data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+)$/.test(image.src)) {
        body = `<p>${esc(blockToMarkdown(b))}</p>`;
        break;
      }
      const credit = [image.credit?.author, image.credit?.source].filter(Boolean).join(" · ");
      body = `<figure><img src="${esc(image.src)}" alt="${esc(b.subject)}">${credit ? `<figcaption>${esc(credit)}</figcaption>` : ""}</figure>`;
      break;
    }
  }
  return `<div data-nui="${b64json(b)}">${title}${body}</div>`;
}

/** 实物卡与人物名牌里已查到的图片，粘贴到其他软件时一并带上 */
async function frozenImages(b: UIBlock): Promise<string> {
  const srcs = Object.entries(b.frozen ?? {}).flatMap(([k, v]) => (k.startsWith("image:") && typeof (v as ImageResolveResult)?.src === "string" ? [(v as ImageResolveResult).src!] : []));
  const urls = await Promise.all(srcs.slice(0, 6).map((s) => window.genuiImageAPI?.dataUrl(s).catch(() => null) ?? null));
  return urls.flatMap((u) => (u ? [`<p><img src="${esc(u)}" width="240"></p>`] : [])).join("");
}

export async function copyBlock(b: UIBlock, formulaHtml?: string, resolved?: ImageResolveResult): Promise<boolean> {
  const md = blockToMarkdown(b);
  resolved ??= b.type === "image" ? (Object.values(b.frozen ?? {})[0] as ImageResolveResult | undefined) : undefined;
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const html = async () => {
        const chart = diagramOf(b);
        if (chart) {
          const pic = await import("../../components/diagram/picture").then((m) => m.diagramPicture(chart)).catch(() => null);
          return new Blob([blockToHtml(b, undefined, pic ?? undefined)], { type: "text/html" });
        }
        const src = b.type === "image" ? resolved?.src : undefined;
        let dataUrl: string | null = null;
        if (src) {
          try {
            dataUrl = await window.genuiImageAPI?.dataUrl(src) ?? null;
          } catch { /* Use the local cache URL if embedding fails. */ }
        }
        return new Blob([blockToHtml(b, formulaHtml, src ? { src: dataUrl ?? src, credit: resolved?.credit } : undefined) + (b.type === "image" ? "" : await frozenImages(b))], { type: "text/html" });
      };
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([md], { type: "text/plain" }),
          "text/html": html()
        })
      ]);
      return true;
    }
  } catch {
    /* 回落纯文本 */
  }
  try {
    await navigator.clipboard.writeText(md);
    return true;
  } catch {
    return false;
  }
}
