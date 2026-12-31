// v49.302 / D475：每种成长提示旁边的图表。都是常规图表（曲线、直柱、横条、面积），不使用品牌的茎与叶，那只属于勋章。
// 数据全部来自复习记录（hit.evidence / hit.viz），这里只负责画。画布固定 340×132，随容器等比缩放；颜色取 --medal-* 与主题灰阶。
import { memo, useId, type CSSProperties, type ReactNode } from "react";
import type { GrowthEventHit } from "../../lib/growth";
import { growthDays, growthDuration, growthShortDate } from "../../lib/growthStrings";
import { useT } from "../../lib/i18n";
import { udcLabel } from "../../lib/udc";
import { Svg } from "../icons";
import { smoothPath } from "../charts/kit";
import { f, line } from "./medalArt";

const W = 340;
const H = 132;
/** 横轴的高度，与轴下文字的基线 */
const Y0 = 106, YT = 124;
const at = (n: number) => ({ "--at": f(n) }) as CSSProperties;
type Pt = [number, number];
type Tone = "gold" | "warn" | "mute" | "soft";

function T({ x, y, children, tone, end, mid, d = 0.6 }: { x: number; y: number; children: ReactNode; tone?: "gold" | "warn"; end?: boolean; mid?: boolean; d?: number }) {
  return <text x={f(x)} y={f(y)} textAnchor={end ? "end" : mid ? "middle" : "start"} className={`gs-t gs-pop${tone ? ` is-${tone}` : ""}`} style={at(d)}>{children}</text>;
}
const Draw = ({ d, cls, delay = 0 }: { d: string; cls: string; delay?: number }) => <path d={d} pathLength={1} className={`gs-draw ${cls}`} style={at(delay)} />;
const Base = ({ y = Y0, x0 = 4, x1 = W - 4 }: { y?: number; x0?: number; x1?: number }) => <path d={line([[x0, y], [x1, y]])} className="gs-base" />;
/** 图表的落点：这次达到的位置 */
const Dot = ({ x, y, delay = 0.8 }: { x: number; y: number; delay?: number }) => (
  <g className="gs-pop" style={at(delay)}><circle cx={f(x)} cy={f(y)} r={8} className="gs-halo" /><circle cx={f(x)} cy={f(y)} r={3.8} className="gs-dot" /></g>
);
/** 忘记的那一次：空心红点 */
const Miss = ({ x, y, delay }: { x: number; y: number; delay: number }) => <circle cx={f(x)} cy={f(y)} r={3.6} className="gs-turn gs-pop" style={at(delay)} />;
/** 直柱，从横轴升起 */
const Col = ({ x, w, h, tone, delay }: { x: number; w: number; h: number; tone: Tone; delay: number }) =>
  <rect x={f(x - w / 2)} y={f(Y0 - Math.max(2, h))} width={f(w)} height={f(Math.max(2, h))} className={`gs-bar is-up is-${tone}`} style={at(delay)} />;
/** 横条，从左端伸出 */
const Row = ({ x, y, w, h, tone, delay }: { x: number; y: number; w: number; h: number; tone: Tone; delay: number }) =>
  <rect x={f(x)} y={f(y)} width={f(Math.max(2, w))} height={f(h)} className={`gs-bar is-along is-${tone}`} style={at(delay)} />;

// 遗忘后找回：记忆保持曲线。沿 FSRS 遗忘曲线滑落，忘记；找回后重新回到高处，下一段落得更缓
function Recovery({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const { lapse, nextDays } = hit.viz, x0 = 12, xl = lapse ? 150 : x0, x1 = W - 12, top = 24;
  const F = Math.pow(0.9, 1 / -0.5) - 1, keep = (d: number, S: number) => Math.pow(1 + (F * d) / S, -0.5);
  const gap = Math.max(lapse?.gap || 1, 0.5), S = lapse?.stability || gap, next = nextDays || 1;
  // 纵轴从两段里较低的一处再往下留一点；没有上次的记录时只画找回之后的一段
  const lo = Math.min(lapse ? keep(gap, S) : 1, 0.9), y = (v: number) => top + ((1 - v) / (1 - lo)) * 62;
  const curve = (a: number, b: number, d: number, s: number): Pt[] => Array.from({ length: 33 }, (_, i) => [a + ((b - a) * i) / 32, y(keep((d * i) / 32, s))]);
  const was = curve(x0, xl, gap, S), now = curve(xl, x1, next, next), low = was[32][1], area = (p: Pt[]) => `${line(p)}L${f(p[32][0])} ${Y0}L${f(p[0][0])} ${Y0}Z`;
  return (
    <>
      <path d={line([[x0, top], [x1, top]])} className="gs-base is-dash" />
      <Base />
      {lapse && <><path d={area(was)} className="gs-wash gs-pop" style={at(0.1)} /><Draw d={line(was)} cls="gs-mute" /></>}
      <path d={area(now)} className="gs-area gs-pop" style={at(0.6)} />
      {lapse && <Draw d={line([[xl, low], [xl, top]])} cls="gs-gold" delay={0.35} />}
      <Draw d={line(now)} cls="gs-gold" delay={0.5} />
      {lapse && <Miss x={xl} y={low} delay={0.35} />}
      <Dot x={xl} y={top} delay={0.5} />
      {lapse && <T x={x0} y={YT} d={0.1}>{T_("隔了 {t}", { t: growthDays(gap) })}</T>}
      {lapse && <T x={xl} y={YT} mid d={0.4} tone="warn">{T_("第 {n} 次复习，忘了", { n: lapse.ordinal })}</T>}
      <T x={xl + 12} y={14} tone="gold" d={0.6}>{T_("找回")}</T>
      {nextDays ? <T x={x1} y={YT} end d={0.95}>{T_("{t}后再见", { t: growthDays(nextDays) })}</T> : null}
    </>
  );
}

// 难卡稳住：历次间隔（对数）的折线，由反复跌落到一路走高
function Steady({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const s = hit.viz.steps.filter((x) => x.gap !== null);
  if (s.length < 2) return <Recovery hit={hit} />;
  const max = Math.max(...s.map((x) => x.gap ?? 0), 1);
  const pts = s.map((x, i): Pt => [14 + (i * (W - 34)) / (s.length - 1), Y0 - 4 - (Math.log1p(x.gap ?? 0) / Math.log1p(max)) * 80]);
  let li = 0;
  s.forEach((x, i) => { if (x.lapse) li = i; });
  const last = pts[pts.length - 1], after = pts.slice(li), few = s.length <= 16;
  return (
    <>
      <Base />
      <path d={`${line(after)}L${f(last[0])} ${Y0}L${f(pts[li][0])} ${Y0}Z`} className="gs-area gs-pop" style={at(0.6)} />
      {li > 0 && <Draw d={line(pts.slice(0, li + 1))} cls="gs-mute" />}
      <Draw d={line(after)} cls="gs-gold" delay={0.35} />
      {s.map((x, i) => x.lapse ? <Miss key={i} x={pts[i][0]} y={pts[i][1]} delay={(i / s.length) * 0.6} /> : few && i > li && i < s.length - 1 ? <circle key={i} cx={f(pts[i][0])} cy={f(pts[i][1])} r={2.2} className="gs-dot gs-pop" style={at(0.7)} /> : null)}
      <Dot x={last[0]} y={last[1]} />
      <T x={14} y={YT} d={0.1}>{T_("反复忘记")}</T>
      <T x={W - 6} y={YT} end tone="gold" d={0.9}>{T_("隔 {t}仍记得", { t: growthDays(s[s.length - 1].gap ?? 0) })}</T>
    </>
  );
}

// 60 / 180 天：历次间隔的直柱，最后一柱是接下来的间隔
function Intervals({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const next = hit.evidence.stabilityDays ?? hit.viz.nextDays ?? 0;
  const all = [...hit.viz.steps.map((s) => s.gap ?? 0).filter((g) => g >= 0.5).slice(-7), next];
  const max = Math.max(...all, 1), step = (W - 16) / all.length, w = Math.min(30, step * 0.56);
  return (
    <>
      <Base />
      {all.map((g, i) => {
        const last = i === all.length - 1, x = 8 + step * (i + 0.5), h = (g / max) * 80;
        return (
          <g key={i}>
            <Col x={x} w={w} h={h} tone={last ? "gold" : "mute"} delay={(i / all.length) * 0.6} />
            {!last && step > 38 && <T x={x} y={Y0 - Math.max(2, h) - 6} mid d={0.5}>{growthDays(g)}</T>}
          </g>
        );
      })}
      <T x={W - 6} y={YT} end tone="gold" d={0.8}>{T_("接下来 {t}", { t: growthDays(next) })}</T>
    </>
  );
}

// 累计张数：长期记忆一张张攒起来
function Climb({ hit }: { hit: GrowthEventHit }) {
  const uid = useId().replace(/[^\w-]/g, "");
  const s = hit.evidence.series ?? [];
  const n = hit.evidence.count ?? 0;
  if (!s.length) return null;
  const t0 = s[0].at, span = Math.max(1, s[s.length - 1].at - t0);
  const y = (v: number) => 108 - (v / n) * 84;
  let d = `M12 ${f(y(0))}`;
  for (const p of s) d += `L${f(12 + ((p.at - t0) / span) * 304)} ${f(y(p.n))}`;
  const step = hit.type === "material" ? 50 : n >= 2000 ? 1000 : 0;
  const gates = step ? Array.from({ length: Math.max(0, Math.ceil(n / step) - 1) }, (_, i) => (i + 1) * step).slice(-4) : [100, 250, 500].filter((g) => g < n);
  return (
    <>
      <defs><linearGradient id={`gs-${uid}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="gs-a1" /><stop offset="1" className="gs-a0" /></linearGradient></defs>
      <Base y={108} />
      {gates.map((g) => (
        <g key={g} className="gs-pop" style={at(0.2)}>
          <path d={line([[12, y(g)], [316, y(g)]])} className="gs-base is-dash" />
          <text x={W - 2} y={f(y(g) + 3.5)} textAnchor="end" className="gs-t">{g}</text>
        </g>
      ))}
      <path d={`${d}L316 108L12 108Z`} fill={`url(#gs-${uid})`} className="gs-pop" style={at(0.5)} />
      <Draw d={d} cls="gs-gold" />
      <Dot x={316} y={y(n)} />
      <T x={12} y={125} d={0.1}>{growthShortDate(t0)}</T>
      <T x={316} y={125} end tone="gold" d={0.8}>{growthShortDate(s[s.length - 1].at)}</T>
    </>
  );
}

// 新领域：按进入先后累加的领域数，最后一级是这次新增的
function Domains({ hit }: { hit: GrowthEventHit }) {
  const self = String(hit.entityId);
  const others = (hit.viz.domains ?? []).filter((d) => d !== self).slice(-9), n = others.length + 1;
  const step = Math.min(46, 232 / Math.max(1, others.length)), w = Math.min(28, step * 0.62), X = (i: number) => 280 - (others.length - i) * step - (i < others.length ? 8 : 0);
  const every = Math.max(1, Math.ceil(56 / step));
  return (
    <>
      <Base />
      {others.map((d, i) => (
        <g key={d}>
          <Col x={X(i)} w={w} h={(80 * (i + 1)) / n} tone="mute" delay={i * 0.05} />
          {(others.length - 1 - i) % every === every - 1 && <T x={X(i)} y={YT} mid d={0.2}>{udcLabel(d)}</T>}
        </g>
      ))}
      <Col x={290} w={Math.max(w, 22)} h={80} tone="gold" delay={0.5} />
      <T x={290} y={18} mid tone="gold" d={0.8}>{n}</T>
      <T x={290} y={YT} mid tone="gold" d={0.85}>{udcLabel(self)}</T>
    </>
  );
}

// 跨过上次的坎：两次间隔同一把尺
function Surpass({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const { failDays = 0, passDays = 1 } = hit.evidence, x0 = 10, xf = x0 + Math.max(6, (312 * failDays) / passDays);
  return (
    <>
      <T x={x0} y={26} tone="warn" d={0.1}>{T_("{t}，忘了", { t: growthDays(failDays) })}</T>
      <Row x={x0} y={34} w={xf - x0} h={14} tone="soft" delay={0} />
      <path d={line([[xf, 30], [xf, 104]])} className="gs-limit gs-pop" style={at(0.35)} />
      <T x={x0} y={78} tone="gold" d={0.5}>{T_("{t}，记得", { t: growthDays(passDays) })}</T>
      <Row x={x0} y={86} w={312} h={14} tone="gold" delay={0.35} />
    </>
  );
}

// 答得更快：两次用时同一把尺，浅色是省下的时间
function Paces({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const { fromMs = 1, toMs = 1 } = hit.evidence, x0 = 10, len = Math.max(4, (312 * toMs) / fromMs);
  return (
    <>
      <T x={x0} y={26} d={0.1}>{T_("最初 {t}", { t: growthDuration(fromMs) })}</T>
      <Row x={x0} y={34} w={312} h={14} tone="mute" delay={0} />
      <T x={x0} y={78} tone="gold" d={0.5}>{T_("现在 {t}", { t: growthDuration(toMs) })}</T>
      <rect x={x0} y={86} width={312} height={14} className="gs-area gs-pop" style={at(0.35)} />
      <Row x={x0} y={86} w={len} h={14} tone="gold" delay={0.4} />
      <T x={x0 + 312} y={78} end tone="gold" d={0.8}>{T_("快了 {n}%", { n: Math.round((1 - toMs / fromMs) * 100) })}</T>
    </>
  );
}

// 最远的一次回忆：历次纪录逐行排开，这次最长
function Farthest({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const { days = 1, prevDays, records = [] } = hit.evidence, x0 = 10, k = 312 / days;
  const old = [...new Set([...records, ...(prevDays ? [prevDays] : [])])].filter((d) => d < days).sort((a, b) => a - b).slice(-4);
  const unit = days > 720 ? 365 : 30, gap = 14, yb = Y0 - 20;
  let ticks = "";
  for (let d = 0; d <= days; d += unit) ticks += line([[x0 + d * k, Y0], [x0 + d * k, Y0 + 4]]);
  return (
    <>
      <Base x0={x0} x1={x0 + 312} />
      <path d={ticks} className="gs-thin" />
      {old.map((d, i) => <Row key={d} x={x0} y={yb - 5 - (old.length - i) * gap} w={d * k} h={6} tone="mute" delay={i * 0.08} />)}
      <Row x={x0} y={yb - 2} w={312} h={12} tone="gold" delay={0.35} />
      {prevDays ? <T x={x0 + Math.min(prevDays * k + 8, 250)} y={yb + 1 - gap} d={0.3}>{T_("此前 {t}", { t: growthDays(prevDays) })}</T> : <T x={x0} y={YT} d={0.2}>{T_("上次见到它")}</T>}
      <T x={x0 + 312} y={YT} end tone="gold" d={0.85}>{T_("隔了 {t}", { t: growthDays(days) })}</T>
    </>
  );
}

// 终于不难了：每次复习一柱，高低是答得多轻松（四档），最后三柱是连续答对
function Lighter({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const s = hit.viz.steps.slice(-22), h: Record<string, number> = { again: 14, hard: 36, good: 58, easy: 80 };
  const step = Math.min(27, (W - 20) / s.length), x0 = (W - step * s.length) / 2 + step / 2, w = step * 0.6;
  return (
    <>
      {[36, 58, 80].map((v) => <path key={v} d={line([[4, Y0 - v], [W - 4, Y0 - v]])} className="gs-base is-dash" />)}
      <Base />
      {s.map((x, i) => <Col key={i} x={x0 + i * step} w={w} h={h[x.r] ?? 58} tone={i >= s.length - 3 ? "gold" : x.r === "again" ? "warn" : x.r === "hard" ? "soft" : "mute"} delay={(i / s.length) * 0.6} />)}
      <T x={x0 - w / 2} y={YT} d={0.1}>{T_("{n} 次忘记或困难", { n: hit.evidence.hardCount ?? 0 })}</T>
      <T x={x0 + step * (s.length - 1) + w / 2} y={YT} end tone="gold" d={0.85}>{T_("连续 3 次轻松答对")}</T>
    </>
  );
}

// 记得更牢：前后两个 30 天的记住率
function Retention({ hit }: { hit: GrowthEventHit }) {
  const T_ = useT();
  const a = hit.evidence.beforeCurve ?? [], b = hit.evidence.afterCurve ?? [];
  if (!a.length || !b.length) return null;
  const lo = Math.max(0, Math.min(...a, ...b) - 0.04), hi = Math.min(1, Math.max(...a, ...b) + 0.02);
  const y = (v: number) => 102 - ((v - lo) / Math.max(0.01, hi - lo)) * 82;
  const P = (c: number[]) => c.map((v, i): Pt => [12 + (i * 272) / (c.length - 1), y(v)]);
  const pa = P(a), pb = P(b);
  const top = pb.map((p, i): Pt => [p[0], Math.min(p[1], pa[i][1])]); // 只填近 30 天更高的部分
  const ea = pa[pa.length - 1], eb = pb[pb.length - 1];
  const pct = (v?: number) => `${Math.round((v ?? 0) * 100)}%`;
  return (
    <>
      <Base y={108} />
      <path d={`${smoothPath(top)}L${line([...pa].reverse()).slice(1)}Z`} className="gs-area gs-pop" style={at(0.65)} />
      <Draw d={smoothPath(pa)} cls="gs-mute" />
      <Draw d={smoothPath(pb)} cls="gs-gold" delay={0.3} />
      <circle cx={f(ea[0])} cy={f(ea[1])} r={2.6} className="gs-node" />
      <Dot x={eb[0]} y={eb[1]} />
      <T x={12} y={125} d={0.2}>{T_("前 30 天 {p}", { p: pct(hit.evidence.before) })}</T>
      <T x={W - 6} y={125} end tone="gold" d={0.85}>{T_("近 30 天 {p}", { p: pct(hit.evidence.after) })}</T>
    </>
  );
}

const SCENES: Partial<Record<GrowthEventHit["type"], (p: { hit: GrowthEventHit }) => ReactNode>> = {
  "relearning-recovery": Recovery, "leech-recovery": Steady, "retention-60": Intervals, "retention-180": Intervals,
  "material": Climb, "total-gate": Climb, "domain-entry": Domains, "lapse-surpass": Surpass, "recall-faster": Paces,
  "farthest-recall": Farthest, "turned-easy": Lighter, "retention-up": Retention
};

function GrowthScene({ hit }: { hit: GrowthEventHit }) {
  const Scene = SCENES[hit.type];
  if (!Scene) return null;
  return <div className="gs" data-growth-scene={hit.type} aria-hidden="true"><Svg plain viewBox={`0 0 ${W} ${H}`}><Scene hit={hit} /></Svg></div>;
}

export default memo(GrowthScene);
