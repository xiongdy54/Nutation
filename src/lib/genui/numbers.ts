// v49.280 / D453：图表数字的本地核对——先把各种写法换算成数值，再与材料比对。
// 汉字数字、全角、万 / 亿、百分数、几成、几分之几、一半、翻番、英文数词都算数；由材料数字算出的和差与占比也认。

const DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 贰: 2, 貳: 2, 两: 2, 兩: 2, 三: 3, 叁: 3, 參: 3, 四: 4, 肆: 4, 五: 5, 伍: 5,
  六: 6, 陆: 6, 陸: 6, 七: 7, 柒: 7, 八: 8, 捌: 8, 九: 9, 玖: 9
};
const SMALL: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 佰: 100, 千: 1000, 仟: 1000 };
const BIG: Record<string, number> = { 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8, 兆: 1e12 };
const HAN_CLASS = `${Object.keys(DIGIT).join("")}${Object.keys(SMALL).join("")}${Object.keys(BIG).join("")}`;

/** 汉字数字 → 数值；不是合法写法 → null */
export function hanNumber(src: string): number | null {
  const [int, frac] = src.split("点");
  if (!int || (frac !== undefined && (!frac || [...frac].some((c) => !(c in DIGIT))))) return null;
  const chars = [...int];
  let value = 0;
  if (chars.every((c) => c in DIGIT)) {
    // 逐位写法：二〇二四
    value = Number(chars.map((c) => DIGIT[c]).join(""));
  } else {
    let section = 0, digit = 0, last = 1;
    for (const c of chars) {
      if (c in DIGIT) { digit = DIGIT[c]; if (digit === 0) last = 1; continue; }
      if (c in SMALL) { section += (digit || 1) * SMALL[c]; last = SMALL[c]; }
      else {
        // 一亿二千万：后面的万只管「二千」；一万亿：亿管前面全部
        const part = section + digit;
        value = value >= BIG[c] ? value + part * BIG[c] : (value + part || 1) * BIG[c];
        section = 0;
        last = BIG[c];
      }
      digit = 0;
    }
    // 口语省略：三百五＝350、一万二＝12000
    value += section + (digit && last >= 100 ? (digit * last) / 10 : digit);
  }
  return frac === undefined ? value : value + Number(`0.${[...frac].map((c) => DIGIT[c]).join("")}`);
}

const EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALE: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const EN_WORD = [...EN_ONES, ...EN_TENS, ...Object.keys(EN_SCALE)].join("|");
const RE_EN = new RegExp(`\\b(?:${EN_WORD})(?:(?:[\\s-]+and)?[\\s-]+(?:${EN_WORD}))*\\b`, "gi");
function englishNumber(src: string): number {
  let total = 0, cur = 0;
  for (const w of src.toLowerCase().split(/[\s-]+/)) {
    if (w === "and") continue;
    const one = EN_ONES.indexOf(w), ten = EN_TENS.indexOf(w);
    if (one >= 0) cur += one;
    else if (ten >= 0) cur += (ten + 2) * 10;
    else if (w === "hundred") cur = (cur || 1) * 100;
    else { total += (cur || 1) * EN_SCALE[w]; cur = 0; }
  }
  return total + cur;
}

const SCALE: [RegExp, number][] = [
  [/^\s*(?:万亿|萬億|兆|trillion\b)/i, 1e12], [/^\s*(?:十亿|billion\b|bn\b)/i, 1e9], [/^\s*(?:亿|億)/, 1e8], [/^\s*(?:千万)/, 1e7],
  [/^\s*(?:百万|million\b|mn\b)/i, 1e6], [/^\s*(?:万|萬)/, 1e4], [/^\s*(?:千(?!克|米|瓦|卡|帕|赫)|thousand\b|k\b)/i, 1e3], [/^\s*百(?!分)/, 100]
];
const scaleOf = (after: string) => SCALE.find(([re]) => re.test(after))?.[1] ?? 1;
const PERCENT = /^\s*(?:%|％|﹪|percent\b|per cent\b|个百分点|個百分點)/i;

export interface MaterialNumbers {
  /** 材料里出现的全部数值（同一处可有多种读法，如 1.2 万＝1.2 与 12000） */
  all: Set<number>;
  /** 明确是数量的数值，可用来推算 */
  solid: number[];
}

/** 取出材料里的全部数值 */
export function numbersIn(text: string): MaterialNumbers {
  const s = String(text ?? "").normalize("NFKC").replace(/(\d)[,，](?=\d{3}(?!\d))/g, "$1");
  const all = new Set<number>();
  const solid = new Set<number>();
  const add = (isSolid: boolean, ...vs: number[]) => vs.forEach((v) => {
    if (!Number.isFinite(v)) return;
    all.add(v);
    if (isSolid) solid.add(v);
  });
  const ratio = (v: number) => add(true, v, v * 100);
  const NUM = `(?:\\d+(?:\\.\\d+)?|[${HAN_CLASS}]+(?:点[${HAN_CLASS}]+)?)`;
  const read = (x: string) => (/^\d/.test(x) ? Number(x) : hanNumber(x) ?? NaN);

  // 有固定意思的整体写法先取走，免得「百分之三十」被读成 100 与 30
  let rest = s;
  const take = (re: RegExp, on: (m: RegExpExecArray) => void) => {
    rest = rest.replace(re, (...args) => { on(args as unknown as RegExpExecArray); return " ".repeat(String(args[0]).length); });
  };
  take(new RegExp(`百分之(${NUM})`, "g"), (m) => { const v = read(m[1]); add(true, v, v / 100); });
  take(new RegExp(`千分之(${NUM})`, "g"), (m) => { const v = read(m[1]); add(true, v, v / 10, v / 1000); });
  take(new RegExp(`(${NUM})分之(${NUM})`, "g"), (m) => ratio(read(m[2]) / read(m[1])));
  take(/(\d+)\s*\/\s*(\d+)(?!\s*[/\d])/g, (m) => { add(true, Number(m[1]), Number(m[2])); ratio(Number(m[1]) / Number(m[2])); });
  take(new RegExp(`(${NUM})成(?:([${Object.keys(DIGIT).join("")}\\d])(?![${HAN_CLASS}\\d])|(半))?(?!为|了|立|功|本|果|员|绩|就|长|熟|分|年|人|交|语|都)`, "g"), (m) => {
    const v = read(m[1]) * 10 + (m[3] ? 5 : m[2] ? read(m[2]) : 0);
    add(true, v, v / 100);
  });
  take(new RegExp(`翻(?:了)?(${NUM})?(?:番|倍)`, "g"), (m) => { const x = 2 ** (m[1] ? read(m[1]) : 1); add(true, x, (x - 1) * 100, x * 100); });
  take(/一半|半数|半數|过半|\bhalf\b/gi, () => ratio(0.5));
  take(/\b(?:a|one)[\s-]third\b/gi, () => ratio(1 / 3));
  take(/\btwo[\s-]thirds\b/gi, () => ratio(2 / 3));
  take(/\b(?:a|one)[\s-]quarter\b/gi, () => ratio(0.25));
  take(/\bthree[\s-]quarters\b/gi, () => ratio(0.75));
  take(/\b(?:doubled|twice)\b/gi, () => add(true, 2, 100, 200));
  take(/\btripled\b/gi, () => add(true, 3, 200, 300));

  const tail = (end: number, v: number, isSolid: boolean) => {
    const after = rest.slice(end, end + 12);
    const k = scaleOf(after);
    add(isSolid || k > 1, v, v * k);
    if (PERCENT.test(after)) add(true, v, v / 100);
    // 两个半、三倍半
    if (/^\s*(?:个|個|倍|年|小时|小時|天|公里|米)半/.test(after)) add(true, v + 0.5);
  };
  for (const m of rest.matchAll(/\d+(?:\.\d+)?/g)) tail(m.index + m[0].length, Number(m[0]), true);
  for (const m of rest.matchAll(new RegExp(`[${HAN_CLASS}]+(?:点[${Object.keys(DIGIT).join("")}]+)?`, "g"))) {
    const v = hanNumber(m[0]);
    if (v === null || /^[万萬亿億兆百千]/.test(m[0])) continue; // 「万一」「百姓」「1.2 万」的单位部分
    const end = m.index + m[0].length;
    // 单个汉字数字多半不是数量（一个、三心二意）：只供直接比对
    tail(end, v, [...m[0]].length > 1);
    // 十二万＝12（万）也常作图表数值
    const unit = /^(.+?)(?:万|萬|亿|億)$/.exec(m[0]);
    const lead = unit ? hanNumber(unit[1]) : null;
    if (lead !== null) add(true, lead);
  }
  for (const m of rest.matchAll(RE_EN)) tail(m.index + m[0].length, englishNumber(m[0]), /[\s-]/.test(m[0]));
  return { all, solid: [...solid] };
}

const UNIT_WORDS = "平方公里|平方米|立方米|公里|千米|厘米|毫米|公斤|千克|毫克|千瓦时|千瓦|小时|分钟|美元|欧元|英镑|日元|人次|米|吨|克|升|亩|顷|公顷|石|斤|两|元|人|户|家|辆|台|座|所|本|册|种|倍|度|岁|天|秒|分|票|件|次|名|位|头|只|棵|℃|°C";
/** 不是数量的写法：年月日、序号、章节页码 */
const NOT_QUANTITY = /^\s*(?:年|月|日|号|號|世纪|世紀|章|节|節|页|頁|条|條|届|届|点钟|时(?!间)|[-/.:：]\d)/;
const EN_UNIT = /^\s*(million|billion|trillion|thousand|hundred)?\s*(?:(?:of|more|the)\s+)?(dollars?|euros?|pounds?|people|persons?|years old|kilometers?|kilometres?|km|miles?|meters?|metres?|cm|mm|kg|kilograms?|tons?|tonnes?|grams?|hours?|minutes?|days?|liters?|litres?|times|degrees?|votes?|students?|workers?|households?|cases|deaths?)\b/i;

/** 选文里可以互相比较的数量：同一单位至少两个不同的数。每组写成一行，如「46%、31%、15%」（D467） */
export function comparableQuantities(text: string): string[] {
  const s = String(text ?? "").normalize("NFKC").replace(/(\d)[,，](?=\d{3}(?!\d))/g, "$1");
  const groups = new Map<string, Map<number, string>>();
  const add = (unit: string, value: number, shown: string) => {
    if (!Number.isFinite(value)) return;
    const g = groups.get(unit) ?? new Map<number, string>();
    if (!g.has(value)) g.set(value, shown.replace(/\s+/g, " ").trim());
    groups.set(unit, g);
  };
  const D = `\\d+(?:\\.\\d+)?|[${HAN_CLASS}]+(?:点[${HAN_CLASS}]+)?`;
  const read = (x: string) => (/^\d/.test(x) ? Number(x) : hanNumber(x) ?? NaN);
  const rest = s
    .replace(new RegExp(`百分之(${D})`, "g"), (m, n: string) => { add("%", read(n), m); return " "; })
    .replace(new RegExp(`(${D})成(半)?(?!为|了|立|功|本|果|员|绩|就|长|熟|分|年|人|交|语|都)`, "g"), (m, n: string, half?: string) => { add("%", read(n) * 10 + (half ? 5 : 0), m); return " "; });
  const unitRe = new RegExp(`^\\s*(?:余|多)?\\s*(万亿|萬億|千万|百万|万|萬|亿|億)?\\s*(?:余|多)?\\s*(${UNIT_WORDS})?`);
  for (const m of rest.matchAll(new RegExp(D, "g"))) {
    const digits = /^\d/.test(m[0]), end = m.index + m[0].length;
    const before = rest.slice(Math.max(0, m.index - 2), m.index), after = rest.slice(end, end + 28);
    if (/第\s*$|[A-Za-z_\d.]$/.test(before) || NOT_QUANTITY.test(after)) continue;
    const v = read(m[0]);
    if (PERCENT.test(after)) { add("%", v, `${m[0]}%`); continue; }
    if (digits && EN_UNIT.test(after)) {
      const e = EN_UNIT.exec(after)!;
      add(e[2].toLowerCase().replace(/s$/, ""), v * (e[1] ? EN_SCALE[e[1].toLowerCase()] : 1), m[0] + e[0]);
      continue;
    }
    const u = unitRe.exec(after)!;
    const big = /[万萬亿億]/.test(m[0]) || !!u[1];
    // 「一人」「三心二意」这类单个汉字数字多半不是数量
    if (!digits && !big && [...m[0]].length < 2) continue;
    const money = /[$€£¥]\s*$/.exec(before)?.[0].trim();
    const scale = !u[1] && money ? scaleOf(after) : u[1] ? scaleOf(u[1]) : 1;
    const unit = money ?? u[2] ?? (big ? "数" : "");
    if (unit) add(unit, v * scale, (money ?? "") + m[0] + (u[0] || (scale > 1 ? /^\s*\w+/.exec(after)?.[0] ?? "" : "")));
  }
  return [...groups.values()].filter((g) => g.size >= 2).map((g) => [...g.values()].slice(0, 12).join("、"));
}

/** 图表单位里的倍数（「万辆」→ 1e4） */
const unitScale = (unit?: string) => scaleOf(String(unit ?? "").replace(/^[（(\s]+/, ""));
/** 按图表写出的精度比较：59 可以是 58.9，但 59.2 不行 */
function near(shown: number, real: number): boolean {
  if (shown === real) return true;
  const text = String(shown);
  const decimals = /e/i.test(text) ? 12 : (text.split(".")[1] ?? "").length;
  return Math.abs(shown - real) <= 0.5 * 10 ** -decimals + Math.abs(shown) * 1e-9;
}
/** 推算只取这么多个数，数字很多的材料里两两相算容易凑出巧合 */
const DERIVE_MAX = 16;

/** 图表里的一组数值是否都有依据：材料里写了，或由材料数字直接算出 */
export function chartGrounded(values: readonly number[], unit: string | undefined, source: string): boolean {
  const have = numbersIn(source);
  const k = unitScale(unit);
  const direct = [...have.all];
  const isPercent = /%|％|percent|百分/i.test(unit ?? "");
  // 直接引用不做取整放宽：材料写 28，图表就不能写 27.6；反过来 12.4 写成 12 可以
  const quoted = (v: number) => direct.some((x) => near(v, x) || (k > 1 && near(v, x / k)));
  const base = have.solid.slice(0, DERIVE_MAX);
  let derived: number[] | null = null;
  const derive = () => {
    if (derived) return derived;
    const out: number[] = [];
    const sum = base.reduce((a, b) => a + b, 0);
    for (const a of base) {
      out.push(100 - a);
      if (sum) out.push((a / sum) * 100);
      for (const b of base) {
        if (a === b) continue;
        out.push(a - b, a + b, (a * b) / 100);
        if (b) out.push(a / b, (a / b) * 100, ((a - b) / b) * 100);
      }
    }
    return (derived = out);
  };
  return values.every((raw) => {
    const v = Math.abs(raw);
    if (quoted(v)) return true;
    // 很小的整数几乎总能凑出来，不接受推算
    if (Number.isInteger(v) && v < 10 && !isPercent) return base.some((a) => base.some((b) => a !== b && (a - b === v || (k > 1 && (a - b) / k === v))));
    return derive().some((x) => near(v, Math.abs(x)) || (k > 1 && near(v, Math.abs(x) / k)));
  });
}
