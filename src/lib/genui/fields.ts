// v49.293 / D466：组件里可改、可遮的文字。画面上的一段文字 ⇄ 组件数据里的一个字段，就地改字与挖空共用。
export type FieldPath = (string | number)[];
export interface Field {
  path: FieldPath;
  text: string;
}

/** 只供程序使用、不显示在画面上的字段 */
const HIDDEN = new Set(["type", "kind", "lang", "accent", "src", "href", "url", "subject", "alias", "qid", "view", "answer", "html", "latex", "symbol", "height", "at", "check", "image", "bare", "here", "id", "from_id", "to_id", "frozen", "mask", "said",
  // 图表：编号、所属与坐标
  "in", "lane", "shape", "state", "of", "totals", "per", "x", "y", "w", "d", "size", "start", "end", "mark", "over"]);
/** 类比组件的 from / to 是文字；连线的 from / to 是节点编号 */
const isEdge = (o: Record<string, unknown>, path: FieldPath) => "from" in o && "to" in o && (path[path.length - 2] === "edges" || "label" in o || typeof o.from === "number" || "edge" in o);

/** 按数据顺序列出全部可见字段 */
export function listFields(value: unknown): Field[] {
  const out: Field[] = [];
  const walk = (v: unknown, path: FieldPath) => {
    if (typeof v === "string") {
      if (v.trim()) out.push({ path, text: v });
    } else if (typeof v === "number") {
      out.push({ path, text: String(v) });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, [...path, i]));
    } else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const edge = isEdge(o, path);
      for (const k of Object.keys(o)) if ((!HIDDEN.has(k) || ((k === "x" || k === "y") && typeof o[k] === "object")) && !(edge && (k === "from" || k === "to"))) walk(o[k], [...path, k]);
    }
  };
  walk(value, []);
  return out;
}

export function getField(value: unknown, path: FieldPath): unknown {
  return path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string | number, unknown>)[k] : undefined), value);
}

/** 返回改过的副本；数字字段只接受数字，不合法返回 null */
export function setField<T>(value: T, path: FieldPath, text: string): T | null {
  const old = getField(value, path);
  let next: string | number = text;
  if (typeof old === "number") {
    next = Number(text.replace(/[,\s，]/g, ""));
    if (!text.trim() || !Number.isFinite(next)) return null;
  } else if (typeof old !== "string" || !text.trim()) return null;
  const copy = JSON.parse(JSON.stringify(value)) as T;
  const parent = getField(copy, path.slice(0, -1)) as Record<string | number, unknown>;
  parent[path[path.length - 1]] = next;
  return copy;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** 画面上第 nth 处（从 0 起）写着 text 的文字对应哪个字段 */
export function matchField(value: unknown, text: string, nth: number): Field | null {
  const want = squash(text);
  if (!want) return null;
  const all = listFields(value);
  let same = all.filter((f) => squash(f.text) === want);
  if (!same.length) {
    // 图上的数值带千分位、正号或单位
    const unit = (value as { unit?: unknown } | null)?.unit;
    const bare = (typeof unit === "string" && want.endsWith(unit) ? want.slice(0, -unit.length) : want).replace(/^[+＋]|,/g, "").trim();
    same = all.filter((f) => typeof getField(value, f.path) === "number" && f.text === bare);
  }
  return same[Math.min(nth, same.length - 1)] ?? null;
}
