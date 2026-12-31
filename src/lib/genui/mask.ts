// v49.293 / D466：组件遮挡卡。遮挡随组件数据保存（mask）：
// 翻面前把所考文字换成固定长度的空格，翻面后（show）在原位显示并高亮答案，见 maskFace.ts。绘制由 GenUIBlock 的高亮层完成。
import { getField, listFields, type FieldPath } from "./fields";
import type { UIBlock } from "./spec";

export interface Mask {
  paths: FieldPath[];
  /** 翻面后：显示答案并高亮 */
  show?: boolean;
}

/** 空格固定长度，不提示答案长短 */
export const MASK_BLANK = "\u2003?\u2003";
/** 背面答案两端的零宽记号，供高亮层定位 */
export const MASK_MARK = "\u2060";

const PATHS_MAX = 24;

export function parseMask(v: unknown): Mask | undefined {
  const paths = (v as { paths?: unknown } | null)?.paths;
  if (!Array.isArray(paths)) return undefined;
  const ok = paths.filter((p): p is FieldPath => Array.isArray(p) && p.length > 0 && p.length <= 12 && p.every((k) => typeof k === "string" || (Number.isInteger(k) && k >= 0))).slice(0, PATHS_MAX);
  return ok.length ? { paths: ok, ...((v as Mask).show ? { show: true } : {}) } : undefined;
}

/** 文字来自查询结果或整体播放的组件，没有可遮的字段 */
const NO_MASK = new Set(["person", "speech", "html", "dict", "research", "image", "formula", "quiz"]);
/** 数值也能遮的组件：图形照画，只把写着的数字换掉 */
const NUMBERS = new Set(["diagram", "chart"]);
/** 语句拆解靠原句文字定位，只遮说明部分（原句挖空由固定卡型承担） */
const PARSE_OK = new Set(["meaning", "gloss", "rule", "reading"]);

export function maskable(block: UIBlock, path: FieldPath): boolean {
  if (NO_MASK.has(block.type)) return false;
  if (block.type === "parse" && !PARSE_OK.has(String(path[path.length - 1]))) return false;
  const v = getField(block, path);
  return typeof v === "string" || (typeof v === "number" && NUMBERS.has(block.type));
}

const same = (a: FieldPath, b: FieldPath) => a.length === b.length && a.every((k, i) => k === b[i]);
export const hasPath = (paths: readonly FieldPath[], p: FieldPath) => paths.some((x) => same(x, p));

/** 答案在别处原样出现时一并遮住；太短的词容易误伤，只比对整个字段 */
export const spillable = (s: string) => [...s].length >= (/[^\x00-\x7f]/.test(s) ? 2 : 4);

/** 供显示的副本；没有遮挡时原样返回 */
export function maskBlock<T extends UIBlock>(block: T): T {
  const mask = block.mask;
  if (!mask) return block;
  const copy = JSON.parse(JSON.stringify(block)) as T;
  const put = (path: FieldPath, text: string) => {
    const parent = getField(copy, path.slice(0, -1)) as Record<string | number, unknown> | undefined;
    if (parent) parent[path[path.length - 1]] = text;
  };
  const picked = mask.paths.filter((p) => typeof getField(block, p) === "string");
  if (NUMBERS.has(block.type)) {
    const nums = mask.paths.filter((p) => typeof getField(block, p) === "number");
    // 数值要留着才画得出图形，只替换写出来的文字
    (copy as { over?: [string, string][] }).over = nums.map((p) => [JSON.stringify(p), mask.show ? MASK_MARK + String(getField(block, p)) + MASK_MARK : MASK_BLANK]);
  }
  if (mask.show) {
    for (const p of picked) put(p, MASK_MARK + (getField(block, p) as string) + MASK_MARK);
    return copy;
  }
  const answers = maskAnswers(block, mask.paths).map((s) => s.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  for (const f of listFields({ ...block, mask: undefined })) {
    if (typeof getField(block, f.path) !== "string") continue;
    if (hasPath(picked, f.path) || answers.includes(f.text.trim())) put(f.path, MASK_BLANK);
    else {
      const cut = answers.filter(spillable).reduce((s, a) => s.split(a).join(MASK_BLANK), f.text);
      if (cut !== f.text) put(f.path, cut);
    }
  }
  return copy;
}

/** 所考文字，按遮挡顺序 */
export const maskAnswers = (block: UIBlock, paths: readonly FieldPath[]): string[] =>
  paths.map((p) => getField(block, p)).filter((v): v is string | number => typeof v === "string" || typeof v === "number").map(String);
