// M6-3（v30，D27）：统一导入路由器——单入口多选，按文件扩展名自动路由到对应导入管线。
// 路由表（决策 D27）：epub/html 渲染层解析（需 DOM/DOMParser）；docx/txt/md/pdf 主进程转换（路径入参）；
// mobi/azw3/azw/fb2/fbz/cbz 原文件入库（foliate 内核直读，扩展名保真）。
// 批量语义：逐文件独立尝试，单个失败不中断整批；返回聚合结果供 UI 报告。
// v49.66（D237）：EPUB（@likecoin/epub-ts + turndown + JSZip）与 HTML（Readability + turndown）解析管线
// 只在真的导入这两类文件时按需装载——不再随主窗口首屏打包（~0.7MB）。
import { libraryApi } from "./library";

import { kindForFilename, type ImportKind } from "./importKinds";
export { kindForFilename };
export type { ImportKind };

export interface ImportOutcome {
  name: string;
  ok: boolean;
  title?: string;
  error?: string;
  /** 书已建好，但有这么多处图片 / 音视频没能取到（D458） */
  missingMedia?: number;
  /** 书已建好，但原文件残缺，有这么多章没能读出（D470） */
  missingChapters?: number;
}

export type PickedFile = { name: string; path: string };

/** 单文件导入（按扩展名路由）。不抛错——失败以 { ok:false, error } 返回，供批量聚合。 */
export async function importOne(picked: PickedFile): Promise<ImportOutcome> {
  const name = picked?.name || picked?.path || "";
  const kind = kindForFilename(name);
  if (!kind) {
    return { name, ok: false, error: "不支持的文件类型" };
  }
  try {
    if (kind === "epub") {
      const file = await libraryApi.openBookFile({ path: picked.path });
      if (!file) return { name, ok: false, error: "读取文件失败" };
      const { parseEpubFile } = await import("./epub");
      const parsed = await parseEpubFile(file);
      const ok = await libraryApi.createFromEpub({ ...parsed, sourcePath: picked.path });
      return ok ? { name, ok: true, title: parsed.title, missingChapters: parsed.missingChapters } : { name, ok: false, error: "建册失败" };
    }
    if (kind === "html") {
      const bytes = await libraryApi.readFileBytes(picked.path);
      if (!bytes) return { name, ok: false, error: "读取文件失败" };
      const { decodeHtmlBytes, htmlToMarkdown } = await import("./htmlImport");
      const { title, markdown, sources, pageUrl } = htmlToMarkdown(decodeHtmlBytes(bytes));
      if (!markdown.trim()) return { name, ok: false, error: "未能提取到正文内容" };
      const created = await libraryApi.createFromHtml({ path: picked.path, name, title, markdown, sources, pageUrl });
      return created ? { name, ok: true, title: created.title, missingMedia: created.missingMedia } : { name, ok: false, error: "建册失败" };
    }
    if (kind === "ebook") {
      const created = await libraryApi.createFromBookFile({ path: picked.path, name });
      return created ? { name, ok: true, title: created.title } : { name, ok: false, error: "建册失败" };
    }
    // word / txt / markdown / pdf：主进程按路径读盘并转换
    const created = await libraryApi.createImported(kind, { name, path: picked.path });
    if (created && kind === "pdf") {
      void import("./pdfCoverQueue").then(queue => queue.pokeCoverQueue(created.id))
        .catch(error => console.warn("[pdf-cover] Queue unavailable:", error?.name));
    }
    return created ? { name, ok: true, title: created.title, missingMedia: created.missingMedia } : { name, ok: false, error: "未能提取到内容" };
  } catch (err) {
    return { name, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 批量导入：逐文件独立尝试（单失败不中断），onProgress 报「第 done/total 个」 */
export async function importMany(
  picked: PickedFile[],
  onProgress?: (done: number, total: number, current: string) => void
): Promise<ImportOutcome[]> {
  const out: ImportOutcome[] = [];
  const total = picked.length;
  for (let i = 0; i < total; i += 1) {
    onProgress?.(i, total, picked[i]?.name || "");
    out.push(await importOne(picked[i]));
    onProgress?.(i + 1, total, picked[i]?.name || "");
  }
  return out;
}
