// v49.306 / D479：组件遮挡卡的翻面。答案在题面的组件里原位揭开，背面只写所考文字，留作补记。
// 旧卡的背面存着整份组件，显示时换成答案文字；用户编辑后才写回，不迁移数据。
import { maskAnswers } from "./mask";
import { componentFence, parseUIBlock, type UIBlock } from "./spec";

const FENCES = /```nui[^\n]*\n([\s\S]*?)\n```/g;

/** 图上的文字原样显示，不当作 Markdown */
export const plainMd = (s: string): string =>
  s.replace(/[\\`*_[\]<>#|~$]/g, "\\$&").replace(/^(\s*)([-+])(?=\s)/gm, "$1\\$2").replace(/^(\s*\d+)([.)])(?=\s)/gm, "$1\\$2");

const parse = (json: string): UIBlock | null => {
  const r = parseUIBlock(json);
  return r.ok ? r.block : null;
};
/** 题面里第一个带遮挡的组件 */
function maskedOf(markdown: string): UIBlock | null {
  if (!markdown.includes('"mask"')) return null;
  for (const m of markdown.matchAll(FENCES)) {
    const b = parse(m[1]);
    if (b?.mask) return b;
  }
  return null;
}
const setShow = (markdown: string, show: boolean): string =>
  !markdown.includes('"mask"') ? markdown : markdown.replace(FENCES, (raw: string, json: string) => {
    const b = parse(json);
    if (!b?.mask || !!b.mask.show === show) return raw;
    return componentFence({ ...b, mask: { paths: b.mask.paths, ...(show ? { show: true } : {}) } });
  });

/** 题面 → 揭开答案的题面 */
export const revealFront = (front: string): string => setShow(front, true);
/** 揭开状态下编辑过的题面 → 入库的题面 */
export const concealFront = (front: string): string => setShow(front, false);

/** 背面的答案文字；题面没有遮挡 → null */
export function answerOf(front: string): string | null {
  const b = maskedOf(front);
  return b?.mask ? plainMd(maskAnswers(b, b.mask.paths).join("、")) : null;
}

const content = (b: UIBlock): string => JSON.stringify({ ...b, mask: undefined, frozen: undefined });

/** 背面与题面重复的组件换成答案文字，其余内容（补记）保留；内容已改得不同的组件不动 */
export function slimBack(front: string, back: string): string {
  const b = maskedOf(front);
  const answer = answerOf(front);
  if (!b || answer === null) return back;
  return back.replace(FENCES, (raw: string, json: string) => {
    const other = parse(json);
    return other?.mask?.show && content(other) === content(b) ? answer : raw;
  });
}

/** 题面里的答案改过后，背面开头仍是原答案的跟着改，补记不变 */
export function followAnswer(oldFront: string, nextFront: string, back: string): string {
  const slim = slimBack(oldFront, back);
  const from = answerOf(oldFront), to = answerOf(nextFront);
  if (!from || !to || from === to) return slim;
  return slim === from || slim.startsWith(`${from}\n`) ? to + slim.slice(from.length) : slim;
}
