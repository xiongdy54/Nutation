// v49.265 / D438：MDict（.mdx / .mdd）读取——纯 Node，无第三方依赖。
// 支持引擎 1.x / 2.x、索引加密（Encrypted=2）、无压缩与 zlib 压缩；LZO 与需注册码的词典抛错说明。
"use strict";
const fs = require("fs");
const zlib = require("zlib");

// ---------- RIPEMD-128（索引加密的密钥派生；Node crypto 不提供） ----------
const R1 = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,7,4,13,1,10,6,15,3,12,0,9,5,2,14,11,8,3,10,14,4,9,15,8,1,2,7,0,6,13,11,5,12,1,9,11,10,0,8,12,4,13,3,7,15,14,5,6,2];
const R2 = [5,14,7,0,9,2,11,4,13,6,15,8,1,10,3,12,6,11,3,7,0,13,5,10,14,15,8,12,4,9,1,2,15,5,1,3,7,14,6,9,11,8,12,2,10,0,4,13,8,6,4,1,3,11,15,0,5,12,2,13,9,7,10,14];
const S1 = [11,14,15,12,5,8,7,9,11,13,14,15,6,7,9,8,7,6,8,13,11,9,7,15,7,12,15,9,11,7,13,12,11,13,6,7,14,9,13,15,14,8,13,6,5,12,7,5,11,12,14,15,14,15,9,8,9,14,5,6,8,6,5,12];
const S2 = [8,9,9,11,13,15,15,5,7,7,8,11,14,14,12,6,9,13,15,7,12,8,9,11,7,7,12,7,6,15,13,11,9,7,15,11,8,6,6,14,12,13,5,14,13,13,7,5,15,5,8,11,14,14,6,14,6,9,12,9,12,5,15,8];
const K1 = [0, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc];
const K2 = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0];
const FN = [
  (x, y, z) => x ^ y ^ z,
  (x, y, z) => (x & y) | (~x & z),
  (x, y, z) => (x | ~y) ^ z,
  (x, y, z) => (x & z) | (y & ~z),
];
const rol = (x, n) => (x << n) | (x >>> (32 - n));

function ripemd128(data) {
  const pad = Buffer.alloc((((55 - data.length) % 64) + 64) % 64 + 9);
  pad[0] = 0x80;
  pad.writeUInt32LE((data.length * 8) >>> 0, pad.length - 8);
  const m = Buffer.concat([data, pad]);
  let h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  for (let o = 0; o < m.length; o += 64) {
    const a = h.slice();
    const b = h.slice();
    for (let j = 0; j < 64; j++) {
      const g = j >> 4;
      let t = rol((a[0] + FN[g](a[1], a[2], a[3]) + m.readInt32LE(o + R1[j] * 4) + K1[g]) | 0, S1[j]);
      a[0] = a[3]; a[3] = a[2]; a[2] = a[1]; a[1] = t;
      t = rol((b[0] + FN[3 - g](b[1], b[2], b[3]) + m.readInt32LE(o + R2[j] * 4) + K2[g]) | 0, S2[j]);
      b[0] = b[3]; b[3] = b[2]; b[2] = b[1]; b[1] = t;
    }
    h = [(h[1] + a[2] + b[3]) | 0, (h[2] + a[3] + b[0]) | 0, (h[3] + a[0] + b[1]) | 0, (h[0] + a[1] + b[2]) | 0];
  }
  const out = Buffer.alloc(16);
  h.forEach((v, i) => out.writeInt32LE(v, i * 4));
  return out;
}

function decryptKeyInfo(buf) {
  const seed = Buffer.alloc(8);
  buf.copy(seed, 0, 4, 8);
  seed.writeUInt32LE(0x3695, 4);
  const key = ripemd128(seed);
  const out = Buffer.from(buf);
  let prev = 0x36;
  for (let i = 8; i < buf.length; i++) {
    const c = buf[i];
    out[i] = (((c >> 4) | (c << 4)) & 0xff) ^ prev ^ ((i - 8) & 0xff) ^ key[(i - 8) % 16];
    prev = c;
  }
  return out;
}

function unpack(block) {
  const type = block[0];
  if (type === 2) return zlib.inflateSync(block.subarray(8));
  if (type === 0) return block.subarray(8);
  if (type === 1) throw new Error("该词典使用 LZO 压缩，暂不支持");
  throw new Error("词典数据块已损坏或格式未知");
}

const unescapeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");

class MdictFile {
  constructor(filePath) {
    this.path = filePath;
    this.isMdd = /\.mdd$/i.test(filePath);
    this.fd = fs.openSync(filePath, "r");
    this.cache = new Map(); // 最近解压的数据块
    try {
      this.readHead();
    } catch (err) {
      this.close();
      throw err;
    }
  }

  read(pos, len) {
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = fs.readSync(this.fd, buf, got, len - got, pos + got);
      if (!n) throw new Error("词典文件不完整");
      got += n;
    }
    return buf;
  }

  readHead() {
    const size = fs.fstatSync(this.fd).size;
    const headLen = this.read(0, 4).readUInt32BE(0);
    if (!headLen || headLen > 16 * 1024 * 1024 || headLen + 8 > size) throw new Error("不是有效的 MDict 文件");
    const text = this.read(4, headLen).toString("utf16le");
    const attrs = {};
    for (const m of text.matchAll(/(\w+)="([^"]*)"/g)) attrs[m[1]] = unescapeXml(m[2]);
    if (!attrs.GeneratedByEngineVersion) throw new Error("不是有效的 MDict 文件");
    this.attrs = attrs;
    const version = parseFloat(attrs.GeneratedByEngineVersion);
    if (version >= 3) throw new Error("暂不支持 MDict 3.0 格式");
    this.v2 = version >= 2;
    this.w = this.v2 ? 8 : 4;
    const enc = attrs.Encrypted === "Yes" ? 1 : parseInt(attrs.Encrypted, 10) || 0;
    if (enc & 1) throw new Error("该词典需要注册码，无法导入");
    this.encrypted = (enc & 2) !== 0;
    let encoding = this.isMdd ? "utf-16le" : String(attrs.Encoding || "utf-8").toLowerCase();
    if (encoding === "utf-16" || encoding === "utf16") encoding = "utf-16le";
    if (encoding === "gbk" || encoding === "gb2312") encoding = "gb18030";
    this.wide = encoding === "utf-16le";
    this.decoder = new TextDecoder(encoding);
    // 紧凑样式表：编号 / 前缀 / 后缀，三行一组
    this.styles = new Map();
    const lines = String(attrs.StyleSheet || "").split(/\r?\n/);
    for (let i = 0; i + 2 < lines.length; i += 3) this.styles.set(lines[i].trim(), [lines[i + 1], lines[i + 2]]);

    let pos = 4 + headLen + 4;
    const n = this.v2 ? 5 : 4;
    const kh = this.read(pos, n * this.w);
    const num = (i) => this.num(kh, i * this.w);
    this.keyBlockCount = num(0);
    this.entryCount = num(1);
    this.keyInfoLen = num(this.v2 ? 3 : 2);
    const keyBlocksLen = num(this.v2 ? 4 : 3);
    pos += n * this.w + (this.v2 ? 4 : 0);
    this.keyInfoPos = pos;
    this.keyBlocksPos = pos + this.keyInfoLen;
    pos = this.keyBlocksPos + keyBlocksLen;
    const rh = this.read(pos, 4 * this.w);
    const blocks = this.num(rh, 0);
    const infoLen = this.num(rh, 2 * this.w);
    pos += 4 * this.w;
    const info = this.read(pos, infoLen);
    let at = pos + infoLen;
    let raw = 0;
    this.blocks = [];
    for (let i = 0; i < blocks; i++) {
      const c = this.num(info, i * 2 * this.w);
      const d = this.num(info, (i * 2 + 1) * this.w);
      this.blocks.push({ at, c, raw, d });
      at += c;
      raw += d;
    }
    this.rawSize = raw;
  }

  num(buf, off) {
    return this.w === 8 ? Number(buf.readBigUInt64BE(off)) : buf.readUInt32BE(off);
  }

  /** 逐块产出 [{ key, off }] */
  *keyBlocks() {
    let info = this.read(this.keyInfoPos, this.keyInfoLen);
    if (this.v2) {
      if (this.encrypted) info = decryptKeyInfo(info);
      info = unpack(info);
    }
    const unit = this.wide ? 2 : 1;
    let p = 0;
    let at = this.keyBlocksPos;
    for (let i = 0; i < this.keyBlockCount; i++) {
      p += this.w;
      for (let k = 0; k < 2; k++) {
        const len = this.v2 ? info.readUInt16BE(p) + 1 : info[p];
        p += (this.v2 ? 2 : 1) + len * unit;
      }
      const c = this.num(info, p);
      p += this.w * 2;
      const b = unpack(this.read(at, c));
      at += c;
      const out = [];
      let q = 0;
      while (q < b.length) {
        const off = this.num(b, q);
        q += this.w;
        let e = q;
        if (this.wide) while (e + 1 < b.length && (b[e] || b[e + 1])) e += 2;
        else while (e < b.length && b[e]) e++;
        out.push({ key: this.decoder.decode(b.subarray(q, e)), off });
        q = e + unit;
      }
      yield out;
    }
  }

  block(i) {
    const hit = this.cache.get(i);
    if (hit) return hit;
    const b = this.blocks[i];
    const data = unpack(this.read(b.at, b.c));
    this.cache.set(i, data);
    if (this.cache.size > 4) this.cache.delete(this.cache.keys().next().value);
    return data;
  }

  /** 读取解压后区间 [start, end) */
  slice(start, end) {
    let lo = 0;
    let hi = this.blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.blocks[mid].raw <= start) lo = mid; else hi = mid - 1;
    }
    const parts = [];
    for (let i = lo; i < this.blocks.length && this.blocks[i].raw < end; i++) {
      const b = this.blocks[i];
      parts.push(this.block(i).subarray(Math.max(0, start - b.raw), Math.min(b.d, end - b.raw)));
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts);
  }

  text(start, end) {
    const s = this.decoder.decode(this.slice(start, end)).replace(/\0+$/, "");
    if (!this.styles.size) return s;
    let close = "";
    return s.replace(/`(\d+)`/g, (_m, n) => {
      const st = this.styles.get(n);
      const out = close + (st ? st[0] : "");
      close = st ? st[1] : "";
      return out;
    }) + close;
  }

  close() {
    if (this.fd !== null) {
      try { fs.closeSync(this.fd); } catch { /* 已关闭 */ }
      this.fd = null;
    }
  }
}

// ---------- 词头归一 ----------
/** 查词归一：NFKC、小写、片假名→平假名、去分节点与零宽字符 */
function normKey(s) {
  return String(s || "").normalize("NFKC").toLowerCase()
    .replace(/[\u00ad\u00b7\u2010\u2022\u2027\u200b-\u200d\ufeff]/g, "")
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, " ").trim();
}

/** 拆开「假名【汉字・汉字】」词头；不是这种写法返回 null */
function splitHeadword(key) {
  const m = /^([^【〖]+)[【〖]([^】〗]+)[】〗]/.exec(String(key || ""));
  if (!m) return null;
  const reading = m[1].replace(/[\u00b7\u2010\u2027]/g, "").trim();
  const forms = [];
  for (const part of m[2].split(/[・･/／,，;；、｜|]/)) {
    const t = part.replace(/[\u00b7\u2010\u2027▽▼△×]/g, "").trim();
    if (!t) continue;
    forms.push(t.replace(/[（()）]/g, ""));
    if (/[（(]/.test(t)) forms.push(t.replace(/[（(][^）)]*[）)]/g, ""));
  }
  return reading ? { reading, forms: [...new Set(forms.filter(Boolean))] } : null;
}

/** 内部编号类词头（di:123、@目录页）不参与联想与反查展示 */
const isInternalKey = (key) => /^@|^[a-z_]+:\d+$|_\d+$/i.test(key);

/** 资源路径归一：反斜杠→斜杠、去前导斜杠、小写 */
const normRes = (p) => String(p || "").replace(/\\/g, "/").replace(/^(?:\.?\/)+/, "").normalize("NFC").toLowerCase();

module.exports = { MdictFile, ripemd128, normKey, splitHeadword, isInternalKey, normRes };
