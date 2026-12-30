// 解读方式与「简明解读」的机器标记解析。纯函数，不发请求。
// v49.291 / D464：本地路由器、文言判断与「切换到通用解读」建议随自动改走简明解读一起退役；简明解读只由用户手动选。

/** 解读方式：通用解读（默认）/ 简明解读；会话内记忆 */
export type ExplainModePref = "general" | "ste";

/**
 * 歧义类别封闭集（D91 §4.3）：语言中立 key，展示名按 locale 渲染。
 * prompt 只枚举 key，模型只能从中选；新增类别 = 契约变更（bump 版本 + 决策号）。
 */
export const STE_CATEGORIES: ReadonlyArray<{ key: string; zh: string }> = [
  { key: "polysemy", zh: "一词多义" },
  { key: "pronoun-ref", zh: "指代不明" },
  { key: "long-nesting", zh: "长句嵌套" },
  { key: "hidden-agent", zh: "施动者隐藏" },
  { key: "negation-stack", zh: "否定叠加" },
  { key: "undefined-term", zh: "术语未定义" },
  { key: "register-mix", zh: "语域混杂" },
  { key: "quantity-vague", zh: "数量含糊" },
  { key: "idiom-figurative", zh: "比喻成语" },
  { key: "missing-condition", zh: "隐含前提" }
];

export interface SteMarkers {
  matLang?: string;
  points?: number;
  readings?: number;
}

/** 从答案原文解析 ste 机器标记（HTML 注释，Markdown 渲染不可见） */
export function parseSteMarkers(answer: string): SteMarkers {
  const out: SteMarkers = {};
  // v48.74（D118 追加）：值字符集放宽为 [^>]*——原 [^>-]* 把连字符排除在外，
  // BCP-47 语言代码（zh-Hans / en-US）含连字符 ⇒ matLang 标记既解析不出也剥不掉（界面露出代码）
  const re = /<!--ste:([a-zA-Z]+)=([^>]*)-->/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(answer ?? "")))) {
    const key = m[1];
    const raw = m[2].trim();
    if (key === "matLang") out.matLang = raw || undefined;
    else if (key === "points") out.points = Number.isFinite(Number(raw)) ? Number(raw) : undefined;
    else if (key === "readings") out.readings = Number.isFinite(Number(raw)) ? Number(raw) : undefined;
  }
  return out;
}

/** 剥掉机器标记后的正文（渲染层不需要——HTML 注释本身不渲染；供相似性比较用） */
export function stripSteMarkers(answer: string): string {
  return String(answer ?? "").replace(/<!--(?:ste:[a-zA-Z]+=[^>]*|nui:fixed)-->/g, "");
}
