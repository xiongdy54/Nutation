// v49.297 / D470：残缺 ZIP 的目录重建。
// ZIP 的目录写在文件末尾，下载中断的电子书往往内容完好、只缺这一段，整本便打不开。
// 这里沿每个条目自带的本地头走一遍，重建目录并拼在内存里的文件尾；磁盘上的原件不改。
import { createBookFile, type BookFile } from "./bookBytes";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const DESCRIPTOR = 0x08074b50;
const END = 0x06054b50;
const END_BYTES = 22;
const MAX_COMMENT = 65535;
const SCAN_BYTES = 1024 * 1024;

const readView = async (file: BookFile, start: number, end: number) => new DataView(await file.slice(start, Math.max(start, end)).arrayBuffer());

/** 目录在不在、位置对不对：只读文件尾和目录开头几个字节。 */
async function hasDirectory(file: BookFile): Promise<boolean> {
  const from = Math.max(0, file.size - END_BYTES - MAX_COMMENT);
  const tail = await readView(file, from, file.size);
  for (let i = tail.byteLength - END_BYTES; i >= 0; i--) {
    if (tail.getUint32(i, true) !== END) continue;
    const count = tail.getUint16(i + 10, true);
    const size = tail.getUint32(i + 12, true);
    const offset = tail.getUint32(i + 16, true);
    if (size === 0xffffffff || offset === 0xffffffff || count === 0xffff) return true; // ZIP64：交给 zip.js
    if (!count) return true;
    const start = from + i - size;
    if (start < 0) continue;
    const head = await readView(file, start, start + 4);
    if (head.byteLength === 4 && head.getUint32(0, true) === CENTRAL) return true;
  }
  return false;
}

/** 本地头没写长度的条目：向后找数据描述符，以「记录的长度＝实际距离」确认，避免误认压缩数据。 */
async function findDescriptor(file: BookFile, start: number) {
  for (let base = start; base < file.size; base += SCAN_BYTES) {
    const from = Math.max(start, base - 16);
    const v = await readView(file, from, Math.min(file.size, base + SCAN_BYTES + 16));
    for (let i = 0; i + 4 <= v.byteLength; i++) {
      if (v.getUint8(i) !== 0x50 || v.getUint8(i + 1) !== 0x4b) continue;
      const sig = v.getUint32(i, true);
      const at = from + i - start;
      if (sig === DESCRIPTOR && i + 16 <= v.byteLength && v.getUint32(i + 8, true) === at) {
        return { crc: v.getUint32(i + 4, true), packed: at, size: v.getUint32(i + 12, true), next: from + i + 16 };
      }
      // 描述符的签名是可选的：此时它紧贴在下一个条目之前
      if ((sig === LOCAL || sig === CENTRAL) && i >= 12 && v.getUint32(i - 8, true) === at - 12) {
        return { crc: v.getUint32(i - 12, true), packed: at - 12, size: v.getUint32(i - 4, true), next: from + i };
      }
    }
  }
  return null;
}

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** 目录完好的文件原样返回；缺目录的返回补好目录的只读视图。没有可用条目时原样返回，由解析方报错。 */
export async function ensureZipDirectory(file: BookFile): Promise<BookFile> {
  if (file.size < 30 || (await readView(file, 0, 4)).getUint32(0, true) !== LOCAL || (await hasDirectory(file))) return file;
  const records: Uint8Array[] = [];
  let pos = 0;
  while (pos + 30 <= file.size && records.length < 0xffff) {
    const h = await readView(file, pos, pos + 30);
    if (h.getUint32(0, true) !== LOCAL) break;
    const flags = h.getUint16(6, true);
    const nameLength = h.getUint16(26, true);
    const start = pos + 30 + nameLength + h.getUint16(28, true);
    let crc = h.getUint32(14, true);
    let packed = h.getUint32(18, true);
    let size = h.getUint32(22, true);
    let next = start + packed;
    if (flags & 8 && !packed) {
      const found = await findDescriptor(file, start);
      if (!found) break; // 数据没写完
      ({ crc, packed, size, next } = found);
    } else if (flags & 8 && next + 16 <= file.size) {
      next += (await readView(file, next, next + 4)).getUint32(0, true) === DESCRIPTOR ? 16 : 12;
    }
    if (packed === 0xffffffff || start + packed > file.size || pos > 0xffffffff) break;
    const name = new Uint8Array(await file.slice(pos + 30, pos + 30 + nameLength).arrayBuffer());
    const record = new Uint8Array(46 + nameLength);
    const r = new DataView(record.buffer);
    r.setUint32(0, CENTRAL, true);
    r.setUint16(4, 20, true);
    r.setUint16(6, 20, true);
    r.setUint16(8, isUtf8(name) ? flags | 0x800 : flags, true);
    r.setUint16(10, h.getUint16(8, true), true);
    r.setUint32(12, h.getUint32(10, true), true); // 时间与日期
    r.setUint32(16, crc, true);
    r.setUint32(20, packed, true);
    r.setUint32(24, size, true);
    r.setUint16(28, nameLength, true);
    r.setUint32(42, pos, true);
    record.set(name, 46);
    records.push(record);
    pos = next;
  }
  const directorySize = records.reduce((n, r) => n + r.length, 0);
  if (!records.length || pos > 0xffffffff) return file;
  const tail = new Uint8Array(directorySize + END_BYTES);
  let at = 0;
  for (const r of records) {
    tail.set(r, at);
    at += r.length;
  }
  const e = new DataView(tail.buffer, at);
  e.setUint32(0, END, true);
  e.setUint16(8, records.length, true);
  e.setUint16(10, records.length, true);
  e.setUint32(12, directorySize, true);
  e.setUint32(16, pos, true);
  const body = pos;
  return createBookFile({
    name: file.name,
    type: file.type,
    size: body + tail.length,
    async read(start, end) {
      const out = new Uint8Array(end - start);
      if (start < body) out.set(new Uint8Array(await file.slice(start, Math.min(end, body)).arrayBuffer()));
      if (end > body) out.set(tail.subarray(Math.max(0, start - body), end - body), Math.max(0, body - start));
      return out;
    }
  });
}
