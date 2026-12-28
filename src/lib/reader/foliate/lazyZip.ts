// v49.284 / D457：按需解压的 ZIP（与阅读内核同一份 zip.js）。只读中央目录，条目用到才解。
import { BlobReader, BlobWriter, TextWriter, ZipReader, configure } from "../../../../vendor/foliate-js/vendor/zip.js";
import type { BookFile } from "../../bookBytes";

export interface ZipEntryInfo {
  filename: string;
  directory?: boolean;
  compressedSize: number;
  uncompressedSize: number;
}

/** 形状对齐 epub-ts 的 Archive 所依赖的 JSZip 子集：file(name).async("string" | "uint8array")。 */
export interface LazyZip {
  file(name: string): { name: string; async(kind: string): Promise<unknown> } | null;
}

/** 去掉条目名里的 "./"、".." 与多余斜杠（不少打包工具会写成 "./OEBPS/…"）。 */
function normalizeEntryName(name: string): string {
  const out: string[] = [];
  for (const part of name.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

/** check 在任何条目解压之前执行；抛错即拒绝整包。 */
export async function openLazyZip(file: BookFile, check?: (entries: ZipEntryInfo[]) => void): Promise<LazyZip> {
  // 不少 EPUB 的条目名是 UTF-8 却没设标志位；zip.js 默认按 cp437 解会得到乱码
  configure({ useWebWorkers: false });
  const entries = await new ZipReader(new BlobReader(file as unknown as Blob)).getEntries({ filenameEncoding: "utf-8" });
  check?.(entries);
  const byName = new Map(entries.filter((e) => !e.directory).map((e) => [normalizeEntryName(e.filename), e]));
  return {
    file(name) {
      const entry = byName.get(name);
      if (!entry) return null;
      return {
        name,
        async async(kind) {
          if (kind === "string") return entry.getData(new TextWriter());
          const blob = (await entry.getData(new BlobWriter())) as Blob;
          return new Uint8Array(await blob.arrayBuffer());
        }
      };
    }
  };
}
