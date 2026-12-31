// v48.85（D129，B1）：§6.6.1 正反馈分级总表的**文案模板唯一实现**（keyed by 事件类型；插值参数化）。
// 契约：设计稿 §2「文案只在 growthStrings.ts」+ §6.6.1（文案与优先级的唯一事实来源，禁自行发明文案）。
// 措辞分层（D36③）：记忆层事件只说记忆语言（卡片 / 间隔 / 复习节奏）；禁「掌握 +1」「你已掌握」（§4.7-6）。
// 取消项占位说明（§6.6.1 序 13/14，用户 2026-09-15 判定，**禁加回**）：
//   "consolidate-21d"（单卡巩固 21 天）与 "learning-graduate"（学习步毕业）**不是** GrowthEventType 枚举
//   成员——判定函数（electron/growth.js）显式不产事件，故本表无其条目；此处仅登记占位，防止未来实现者
//   「顺手补表加回」。同理本文件也不提供其任何文案。
import type { GrowthEventHit, GrowthEventType, GrowthTerritoryRow, GrowthTotals } from "./growth";
// v49.8（D182）：成长反馈文案随界面语言
import { t } from "./i18n";
// v49.23（D196）：领域维信号的展示名走 udcLabel（D151 口径：界面只显领域名、不显分类号）
import { udcLabel } from "./udc";

type Hit = GrowthEventHit;

// 材料 / 领域名（v49.23 / D196）：书维 = evidence.docTitle（书名）；领域维 = UDC 主领域码 → udcLabel（领域名）
function materialName(h: Hit): string {
  if (h.evidence.docTitle) return String(h.evidence.docTitle);
  return udcLabel(String(h.entityLabel || ""));
}

// material 的关口号 N（v49.23 / D196）：dimension = `${kind}:${N}`（如 "book:150"）
function materialGate(h: Hit): number {
  const n = Number(String(h.dimension || "").split(":")[1]);
  return Number.isFinite(n) ? n : 0;
}

// —— §6.6.1 文案列（示例即定稿，随稿登记；插值参数 = hit 的结构化字段） ——
// 键 ≡ 事件类型（v49.23 / D196：`group` 退役；v49.299 / D472：新增六种）。
const GROWTH_EVENT_TEMPLATES: Record<GrowthEventType, (h: Hit) => string> = {
  // —— L0 能力（GF-2 预留：类型在场、判定阻塞于缺口 G1，出现即按表渲染） ——
  "transfer-first": (h) => t("首次迁移成功：你把『{name}』用到了新情境里", { name: h.entityLabel }),
  "application-first": (h) => t("首次应用成功：你用『{name}』解决了一个实际问题", { name: h.entityLabel }),
  "kp-strong": (h) => t("『{name}』达到 strong：能回忆、能讲清、能应用", { name: h.entityLabel }),
  "kp-functional": (h) => t("『{name}』达到 functional：第一次能脱离提示讲清楚", { name: h.entityLabel }),
  // —— L1 结构（GF-2 预留） ——
  "structure-link": (h) => t("你确认了一条跨领域连接：『{name}』", { name: h.entityLabel }),
  "domain-entry": (h) => t("开始进入新领域：{name}", { name: udcLabel(String(h.entityId || h.entityLabel || "")) }),
  // —— L2 建制（GF-1） ——
  // material（v49.23 / D196 重定义）：某材料**累计「曾进入长期记忆」的卡数**达到关口 N（dimension = `${kind}:${N}`）。
  "material": (h) => {
    const n = materialGate(h);
    return h.evidence.docTitle
      ? t("《{name}》已有 {n} 张卡进入长期记忆", { name: materialName(h), n })
      : t("『{label}』已有 {n} 张卡进入长期记忆", { label: materialName(h), n });
  },
  "total-gate": (h) => t("长期记忆里已经有 {n} 张卡了", { n: h.evidence.count ?? 0 }),
  "retention-up": () => t("最近一个月，你记得更牢了"),
  "farthest-recall": (h) => h.evidence.prevDays
    ? t("隔了这么久还记得，这是你最远的一次回忆")
    : t("第一次隔了一个多月，仍然记得"),
  "lapse-surpass": () => t("上次在这里忘了，这次隔得更久，还记得"),
  "turned-easy": () => t("这张难卡，你开始答得轻松了"),
  "recall-faster": () => t("这张卡，你答得更快了"),
  "leech-recovery": () => t("那张总记不住的卡稳住了"),
  "relearning-recovery": () => t("这张卡遗忘后又回来了"),
  "retention-180": () => t("这张卡半年不用复习了"),
  "retention-60": () => t("这张卡进入 60 天档")
};

// 事件主文案（提示条 / 会话汇总 / 成长记录共用同一模板——三消费端零第二套文案，§2 消费端隔离）
export function growthEventText(h: Hit): string {
  const tpl = GROWTH_EVENT_TEMPLATES[h.type];
  return tpl ? tpl(h) : "";
}

// L2 单日折叠行文案（§4.17-6⑤；v49.299 / D472 起折叠项直接陈列成小勋章）
export function growthFoldText(count: number): string {
  return t("今天还有 {n} 枚", { n: count });
}

// ---------- 勋章（v49.299 / D472） ----------

const MEDAL_NAMES: Record<GrowthEventType, () => string> = {
  "transfer-first": () => t("能力"), "application-first": () => t("能力"), "kp-strong": () => t("能力"), "kp-functional": () => t("能力"),
  "structure-link": () => t("结构"),
  "domain-entry": () => t("破土"),
  "total-gate": () => t("结籽"),
  "retention-up": () => t("深根"),
  "farthest-recall": () => t("长虹"),
  "material": () => t("藏书印"),
  "leech-recovery": () => t("磐石"),
  "lapse-surpass": () => t("越坎"),
  "turned-easy": () => t("花开"),
  "recall-faster": () => t("一念"),
  "relearning-recovery": () => t("续生"),
  "retention-180": () => t("半年"),
  "retention-60": () => t("六十日")
};
export const growthMedalName = (type: GrowthEventType): string => MEDAL_NAMES[type]?.() ?? "";

// 勋章柜陈列的种类与获得条件（GF-2 未实现的类型不陈列）；顺序 = 陈列顺序
const MEDAL_HINTS: [GrowthEventType, () => string][] = [
  ["relearning-recovery", () => t("忘记的卡重新记住")],
  ["lapse-surpass", () => t("隔得比上次忘记时更久，仍然记得")],
  ["recall-faster", () => t("答题用时降到最初的一半")],
  ["turned-easy", () => t("难卡连续 3 次轻松答对")],
  ["leech-recovery", () => t("反复忘记的卡稳定下来")],
  ["retention-60", () => t("一张卡能记住 60 天")],
  ["retention-180", () => t("一张卡能记住 180 天")],
  ["farthest-recall", () => t("隔 30 天以上仍记得，并刷新纪录")],
  ["material", () => t("一本书有 50 张卡进入长期记忆")],
  ["domain-entry", () => t("在新领域形成第一段长期记忆")],
  ["retention-up", () => t("一个月的记住率明显提高")],
  ["total-gate", () => t("100 张卡进入长期记忆")]
];
export const growthMedalKinds = (): { type: GrowthEventType; hint: string }[] => MEDAL_HINTS.map(([type, hint]) => ({ type, hint: hint() }));

export function growthDuration(ms: number): string {
  if (ms < 60_000) return t("{n} 秒", { n: ms < 9_950 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000) });
  if (ms < 3_600_000) return t("{n} 分钟", { n: Math.round(ms / 60_000) });
  if (ms < 86_400_000) return t("{n} 小时", { n: Math.round(ms / 3_600_000) });
  return t("{n} 天", { n: Math.round(ms / 86_400_000) });
}
export const growthDays = (days: number): string => growthDuration(days * 86_400_000);

// 卡片上的那个大数字：每种只取最能说明变化的一个；没有可靠数据就不显示
export function growthFigure(h: Hit): { value: string; unit: string } | null {
  const ev = h.evidence;
  const days = (n: number | undefined, unit: string) => (n && n >= 1 ? { value: String(Math.round(n)), unit } : null);
  switch (h.type) {
    case "relearning-recovery": {
      const ms = h.viz.lapse?.recoverMs;
      if (!ms || ms < 60_000) return null;
      if (ms < 3_600_000) return { value: String(Math.round(ms / 60_000)), unit: t("分钟后找回") };
      if (ms < 86_400_000) return { value: String(Math.round(ms / 3_600_000)), unit: t("小时后找回") };
      return { value: String(Math.round(ms / 86_400_000)), unit: t("天后找回") };
    }
    case "leech-recovery": return days(h.viz.nextDays, t("天后再见"));
    case "retention-60":
    case "retention-180": return days(ev.stabilityDays, t("天", { n: Math.round(ev.stabilityDays ?? 0) }));
    case "farthest-recall": return days(ev.days, t("天", { n: Math.round(ev.days ?? 0) }));
    case "material":
    case "total-gate": return ev.count ? { value: String(ev.count), unit: t("张", { n: ev.count }) } : null;
    case "domain-entry": return h.viz.domains?.length ? { value: String(h.viz.domains.length), unit: t("个领域") } : null;
    case "lapse-surpass": return ev.failDays && ev.passDays ? { value: (ev.passDays / ev.failDays).toFixed(1), unit: t("倍的间隔") } : null;
    case "recall-faster": return ev.toMs ? { value: (ev.toMs / 1000).toFixed(1), unit: t("秒") } : null;
    case "turned-easy": return { value: "3", unit: t("次连续答对") };
    case "retention-up": return ev.after && ev.before ? { value: `+${Math.round((ev.after - ev.before) * 100)}`, unit: t("个百分点") } : null;
    default: return null;
  }
}

export function growthRecordFullDate(ts: number): string {
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}
export const growthShortDate = (ts: number): string => growthRecordFullDate(ts).slice(0, 7);

// ---------- 仪表盘 growth-events widget（§5.3） ----------

export function growthRecordsEmptyText(): string {
  return t("暂无成长记录——完成复习后，真实的跨越会出现在这里。");
}

// 头部计数（§5.3：`L0 能力 N · L1 结构 N · L2 建制 N`，mono meta）
export function growthTotalsText(t2: GrowthTotals): string {
  return t("L0 能力 {l0} · L1 结构 {l1} · L2 建制 {l2}", { l0: t2.l0, l1: t2.l1, l2: t2.l2 });
}

// 行首日期（设计稿示例「09-14」；记录 ts = triggerAt）
export function growthRecordDate(ts: number): string {
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 行尾来源（书名《XX》/ 领域名；无来源给空串）
export function growthRecordSource(h: Hit): string {
  if (h.evidence.docTitle) return `《${h.evidence.docTitle}》`;
  if (h.type === "material" || h.type === "domain-entry") return udcLabel(String(h.entityId || ""));
  return "";
}

// ---------- 仪表盘 territory widget（§5.3，GF-1 材料/领域巩固地图——不自称知识疆域） ----------

// aria-label（设计稿 §5.3 示例：「共 24 张：未学 4 · 学习中 6 · 长期复习 8 · 已巩固 6」）
export function territoryAriaLabel(r: GrowthTerritoryRow): string {
  return t("共 {total} 张：未学 {n} · 学习中 {l} · 长期复习 {r} · 已巩固 {c}", { total: r.total, n: r.new, l: r.learning, r: r.reviewing, c: r.consolidated });
}

// 脚注（设计稿示例：「覆盖 = 已巩固 / 活跃卡 · ≥8 张参与 · 已过半材料 3 本」）
export function territoryFootText(crossedHalfCount: number): string {
  return t("覆盖 = 已巩固 / 活跃卡 · ≥8 张参与 · 已过半材料 {n} 本", { n: crossedHalfCount });
}

// 覆盖率百分比（四舍五入取整；回落呈现纪律 §4.17-7③：只显示现状）
export function territoryPctText(r: GrowthTerritoryRow): string {
  return `${Math.round(r.coverage * 100)}%`;
}
