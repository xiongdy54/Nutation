// v49.297 / D470：MOBI / AZW3 / AZW 的封面。
// 封面在 EXTH 头里登记为「第几个资源」，按区间读那一条记录即可，不解析正文、不整读文件。
"use strict";
const { fileSize, readRange } = require("./bookFiles");

const MAX_HEADER_BYTES = 1024 * 1024;
const MAX_COVER_BYTES = 16 * 1024 * 1024;
const NONE = 0xffffffff;

function imageExt(b) {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return "png";
  if (b.length > 6 && b.toString("latin1", 0, 4) === "GIF8") return "gif";
  if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/** 候选资源序号：封面 → 封面链接（kindle:embed，32 进制、从 1 起）→ 缩略图。 */
function coverIndexes(record0) {
  const exthAt = 16 + record0.readUInt32BE(20);
  if (!(record0.readUInt32BE(128) & 0x40) || record0.toString("latin1", exthAt, exthAt + 4) !== "EXTH") return [];
  const found = {};
  let at = exthAt + 12;
  for (let n = record0.readUInt32BE(exthAt + 8); n > 0 && at + 8 <= record0.length; n--) {
    const type = record0.readUInt32BE(at);
    const length = record0.readUInt32BE(at + 4);
    if (length < 8 || at + length > record0.length) break;
    const data = record0.subarray(at + 8, at + length);
    if ((type === 201 || type === 202) && data.length === 4) found[type] ??= data.readUInt32BE(0);
    if (type === 129) {
      const m = /^kindle:embed:([0-9A-V]+)/i.exec(data.toString("latin1"));
      if (m) found[129] ??= parseInt(m[1], 32) - 1;
    }
    at += length;
  }
  return [found[201], found[129], found[202]].filter((i) => Number.isInteger(i) && i >= 0 && i !== NONE);
}

/** 返回 { bytes, ext }；不是 MOBI 系、没有封面或文件残缺返回 null。读盘失败照常抛出。 */
async function readMobiCover(file) {
  const size = await fileSize(file);
  if (!size || size < 86) return null;
  const read = async (start, end) => Buffer.from(await readRange(file, start, Math.min(end, size)));
  const head = await read(0, 78);
  if (head.toString("latin1", 60, 68) !== "BOOKMOBI") return null;
  const count = head.readUInt16BE(76);
  const table = await read(78, 78 + count * 8);
  if (table.length < count * 8) return null;
  const offset = (i) => (i < count ? table.readUInt32BE(i * 8) : size);
  const record = async (i, limit) => {
    if (i >= count) return null;
    const start = offset(i);
    const end = offset(i + 1);
    return start < end && end <= size && end - start <= limit ? read(start, end) : null;
  };
  const record0 = await record(0, MAX_HEADER_BYTES);
  if (!record0 || record0.length < 132 || record0.toString("latin1", 16, 20) !== "MOBI") return null;
  const firstResource = record0.readUInt32BE(108);
  for (const index of coverIndexes(record0)) {
    const bytes = await record(firstResource + index, MAX_COVER_BYTES);
    const ext = bytes && imageExt(bytes);
    if (ext) return { bytes, ext };
  }
  return null;
}

module.exports = { readMobiCover };
