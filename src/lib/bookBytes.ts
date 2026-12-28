// v49.284 / D457：按需读取的书籍文件。
// 形状与 Blob 兼容（size / slice / arrayBuffer），foliate 与 zip.js 可直接当 File 用；
// 字节留在磁盘上，读到哪一章才取哪一段，所以打开与导入的内存占用与整本体积无关。

export interface BookFile {
  name: string;
  type: string;
  size: number;
  slice(start?: number, end?: number): BookFile;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type RangeReader = (start: number, end: number) => Promise<Uint8Array | null>;

const BLOCK_BYTES = 1024 * 1024;
/** 最近用过的块：顺序读章节时相邻章节落在同一块，避免一章几次往返。 */
const MAX_BLOCKS = 8;

function createBlockCache(size: number, read: RangeReader) {
  const blocks = new Map<number, Promise<Uint8Array>>();
  const load = (index: number): Promise<Uint8Array> => {
    let hit = blocks.get(index);
    if (hit) {
      blocks.delete(index);
    } else {
      const start = index * BLOCK_BYTES;
      const end = Math.min(size, start + BLOCK_BYTES);
      hit = read(start, end).then((bytes) => {
        if (!bytes || bytes.length !== end - start) throw new Error("读取书籍文件失败：文件缺失或已被改动");
        return bytes;
      });
      hit.catch(() => blocks.delete(index)); // 失败不缓存，下次可重试
    }
    blocks.set(index, hit);
    if (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value as number);
    return hit;
  };
  return async (start: number, end: number): Promise<ArrayBuffer> => {
    const out = new Uint8Array(end - start);
    for (let pos = start; pos < end; ) {
      const index = Math.floor(pos / BLOCK_BYTES);
      const block = await load(index);
      const from = pos - index * BLOCK_BYTES;
      const part = block.subarray(from, Math.min(block.length, from + end - pos));
      out.set(part, pos - start);
      pos += part.length;
    }
    return out.buffer;
  };
}

/** 以「区间读取函数」构造只读文件。 */
export function createBookFile(opts: { name: string; type?: string; size: number; read: RangeReader }): BookFile {
  const readBytes = createBlockCache(opts.size, opts.read);
  const view = (start: number, end: number): BookFile => ({
    name: opts.name,
    type: opts.type ?? "",
    size: end - start,
    slice(a = 0, b = end - start) {
      const len = end - start;
      const clamp = (n: number) => Math.min(len, Math.max(0, n < 0 ? len + n : n));
      const from = clamp(a);
      return view(start + from, start + Math.max(from, clamp(b)));
    },
    arrayBuffer: () => readBytes(start, end)
  });
  return view(0, opts.size);
}

/** 已在内存里的字节（合成 EPUB、测试）包成同一形状。 */
export function bookFileFromBytes(name: string, bytes: Uint8Array): BookFile {
  return createBookFile({ name, size: bytes.length, read: async (start, end) => bytes.subarray(start, end) });
}
