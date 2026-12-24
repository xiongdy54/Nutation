// v49.259 / D432：日语活用还原与读音推导（纯函数、不查词典、不经 AI）。
// 还原只产出「按活用规则可能的原形」；哪一个真实存在由词典决定（genui/parseVerify.ts、DictionaryManager）。
// 日语活用只改动词尾假名，因此 原形读音 ⇄ 句中形读音 可以逐字推导，不需要模型给出。

type Cls = "v1" | "v5" | "vs" | "vk" | "adj" | "te" | "masu";
/** [句中词尾, 还原后词尾, 句中形须属于的词类（空＝只能是句中原样的词尾）, 还原后的词类] */
type Rule = readonly [from: string, to: string, needs: Cls | null, gives: Cls];

const RULES: Rule[] = [];
const add = (from: string, to: string, needs: Cls | null, gives: Cls) => RULES.push([from, to, needs, gives]);

/** 接在连用形（ます形词干）后面的成分 */
const RENYO: readonly (readonly [string, Cls | null])[] = [["ます", "masu"], ["たい", "adj"], ["やすい", "adj"], ["にくい", "adj"], ["すぎる", "v1"], ["なさい", null], ["ながら", null], ["そう", null], ["", null]];
const MIZEN: readonly (readonly [string, Cls | null])[] = [["ない", "adj"], ["ず", null], ["ぬ", null]];
const TA = [["", null], ["ら", null], ["り", null]] as const;

// 丁寧体
for (const x of ["ました", "ません", "ませんでした", "ましょう", "まして"]) add(x, "ます", null, "masu");
// 补助动词：て形 + いる / おく / しまう……
for (const [te, chau] of [["て", "ちゃう"], ["で", "じゃう"]] as const) {
  for (const [aux, c] of [["いる", "v1"], ["る", "v1"], ["ある", "v5"], ["おく", "v5"], ["しまう", "v5"], ["いく", "v5"], ["くる", "vk"], ["みる", "v1"], ["くれる", "v1"], ["もらう", "v5"], ["あげる", "v1"], ["ください", null]] as const) add(te + aux, te, c, "te");
  add(chau, te, "v5", "te");
}
add("とく", "て", "v5", "te");
add("どく", "で", "v5", "te");
// サ変（须先于五段：して → する 优先于 す）
for (const [x, c] of MIZEN) add(x === "ない" ? "しない" : `せ${x}`, "する", c, "vs");
for (const [x, c] of RENYO) add(`し${x}`, "する", c, "vs");
for (const [x, c] of [["される", "v1"], ["させる", "v1"], ["できる", "v1"], ["して", "te"], ["しろ", null], ["せよ", null], ["すれば", null], ["しよう", null]] as const) add(x, "する", c, "vs");
for (const [x] of TA) add(`した${x}`, "する", null, "vs");
// カ変
for (const [ki, ko, ku] of [["来", "来", "来"], ["き", "こ", "く"]]) {
  const base = `${ku}る`;
  for (const [x, c] of MIZEN) add(ko + x, base, c, "vk");
  for (const [x, c] of RENYO) if (x) add(ki + x, base, c, "vk");
  for (const [x, c] of [["られる", "v1"], ["させる", "v1"], ["よう", null], ["い", null]] as const) add(ko + x, base, c, "vk");
  add(`${ku}れば`, base, null, "vk");
  add(`${ki}て`, base, "te", "vk");
  for (const [x] of TA) add(`${ki}た${x}`, base, null, "vk");
}
// 行く（促音便例外）
for (const i of ["行", "逝", "い"]) {
  add(`${i}って`, `${i}く`, "te", "v5");
  for (const [x] of TA) add(`${i}った${x}`, `${i}く`, null, "v5");
}
// 五段：[辞书形尾, 未然, 连用, 已然 / 命令 / 可能, 意志, 音便]
for (const [u, a, i, e, o, onbin] of [["う", "わ", "い", "え", "お", "っ"], ["つ", "た", "ち", "て", "と", "っ"], ["る", "ら", "り", "れ", "ろ", "っ"], ["く", "か", "き", "け", "こ", "い"], ["ぐ", "が", "ぎ", "げ", "ご", "い゛"], ["す", "さ", "し", "せ", "そ", "し"], ["ぬ", "な", "に", "ね", "の", "ん"], ["ぶ", "ば", "び", "べ", "ぼ", "ん"], ["む", "ま", "み", "め", "も", "ん"]]) {
  for (const [x, c] of MIZEN) add(a + x, u, c, "v5");
  add(`${a}れる`, u, "v1", "v5");
  add(`${a}せる`, u, "v1", "v5");
  for (const [x, c] of RENYO) add(i + x, u, c, "v5");
  add(`${e}る`, u, "v1", "v5");
  add(`${e}ば`, u, null, "v5");
  add(e, u, null, "v5");
  add(`${o}う`, u, null, "v5");
  const voiced = onbin === "ん" || onbin === "い゛";
  const stem = onbin.replace("゛", "");
  add(stem + (voiced ? "で" : "て"), u, "te", "v5");
  for (const [x] of TA) add(stem + (voiced ? "だ" : "た") + x, u, null, "v5");
}
// 形容词
for (const [x, c] of [["くない", "adj"], ["くて", "te"], ["かったら", null], ["かった", null], ["ければ", null], ["すぎる", "v1"], ["そう", null], ["く", null], ["さ", null]] as const) add(x, "い", c, "adj");
// 一段（词干即连用形；最宽，放最后）
for (const [x, c] of [...MIZEN, ["られる", "v1"], ["れる", "v1"], ["させる", "v1"], ["ろ", null], ["よ", null], ["れば", null], ["よう", null], ["て", "te"], ...TA.map(([t]) => [`た${t}`, null] as const), ...RENYO] as const) add(x, "る", c, "v1");

export interface Deinflection {
  /** 可能的辞书形 */
  base: string;
  /** 辞书形 → … → 句中形（两端都含；未变形时只有一项） */
  chain: string[];
}

const MAX_DEPTH = 6;
const MAX_NODES = 400;

/** 句中形 → 可能的辞书形（含自身，首项恒为自身）。广度优先、规则定序，结果确定。 */
export function deinflect(surface: string): Deinflection[] {
  const start = String(surface ?? "").normalize("NFKC").trim();
  if (!start) return [];
  const out: Deinflection[] = [{ base: start, chain: [start] }];
  if (!/[\u3041-\u3096]$/.test(start) || start.length > 30) return out;
  const seen = new Set([`${start}|`]);
  const queue: { word: string; cls: Cls | null; chain: string[] }[] = [{ word: start, cls: null, chain: [start] }];
  for (let at = 0; at < queue.length && queue.length < MAX_NODES; at++) {
    const { word, cls, chain } = queue[at];
    if (chain.length > MAX_DEPTH) continue;
    for (const [from, to, needs, gives] of RULES) {
      if (cls ? needs !== cls : false) continue;
      if (!word.endsWith(from)) continue;
      const stem = word.slice(0, word.length - from.length);
      // 「する / くる」本身可以没有词干，其余必须有；空词尾规则只用于整词的连用形
      if (!stem && gives !== "vs" && gives !== "vk" && to.length < 2) continue;
      if (!from && (chain.length > 1 || word.length < 2)) continue;
      const base = stem + to;
      const key = `${base}|${gives}`;
      if (base === word || seen.has(key)) continue;
      seen.add(key);
      const next = [base, ...chain];
      queue.push({ word: base, cls: gives, chain: next });
      if (gives !== "te" && gives !== "masu" && !out.some((x) => x.base === base)) out.push({ base, chain: next });
    }
  }
  return out;
}

const KANA_ONLY = /^[\u3041-\u3096\u30a1-\u30fa\u30fc]+$/;
export const isKana = (x: string | null | undefined): x is string => !!x && KANA_ONLY.test(x);
/** 片假名 → 平假名，去掉空白与分节符 */
export const toHiragana = (x: string) => x.normalize("NFKC").replace(/[\s・.\-]/g, "").replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 去掉相同词干后的两个词尾；词尾含汉字说明两者不是同一写法 → null */
function tails(base: string, surface: string): [string, string] | null {
  let n = 0;
  while (n < base.length && n < surface.length && base[n] === surface[n]) n++;
  const b = base.slice(n);
  const s = surface.slice(n);
  return (b && !isKana(b)) || (s && !isKana(s)) || (n === 0 && !isKana(base)) ? null : [b, s];
}

/** 来る：汉字本身的读音随活用改变（く / き / こ） */
function kuruStem(tail: string): string {
  if (/^(?:る|れば)/.test(tail)) return "く";
  return /^(?:な|ず|ぬ|ら|さ|よ|い$)/.test(tail) ? "こ" : "き";
}

/** 原形读音 → 句中形读音 */
export function inflectReading(base: string, baseReading: string, surface: string): string | null {
  if (isKana(surface)) return surface;
  const t = tails(base, surface);
  const r = toHiragana(baseReading);
  if (!t) return null;
  const [b, s] = t;
  if (b && !r.endsWith(b)) return null;
  const stem = b ? r.slice(0, -b.length) : r;
  if (base.endsWith("来る") && stem.endsWith("く")) return stem.slice(0, -1) + kuruStem(s || "る") + s;
  return stem + s;
}

/** AI 给的读音可能是原形的，也可能是句中形的：一律换算成原形读音；对不上 → null */
export function toBaseReading(reading: string | null | undefined, surface: string, base: string): string | null {
  const r = toHiragana(String(reading ?? ""));
  const t = isKana(r) ? tails(base, surface) : null;
  if (!t) return isKana(r) && isKana(surface) && r !== toHiragana(surface) ? r : null;
  const [b, s] = t;
  if (!b && !s) return r;
  if (s && r.endsWith(s)) {
    const stem = r.slice(0, -s.length);
    return (base.endsWith("来る") ? stem.replace(/[きこ]$/, "く") : stem) + b;
  }
  if (b && r.endsWith(b)) return r;
  return s ? null : r + b;
}

/** 交给语音服务的文字：带送假名的词用已核实的假名，避免汉字被读错；纯汉字词保留原文（假名会丢失声调线索） */
export function speechText(word: string, reading?: string | null): string {
  const r = toHiragana(String(reading ?? ""));
  return /\p{Script=Han}/u.test(word) && /[\u3041-\u3096]$/.test(word) && isKana(r) ? r : word;
}
