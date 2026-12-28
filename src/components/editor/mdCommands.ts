// v49.289 / D462：工具条命令（纯 ProseMirror Command，按节点名取类型）。
// 共同约定：插入类不删除选中文字；块级格式再点一次即还原；不适用时返回 false，由调用方提示。
import { setBlockType, toggleMark } from "@milkdown/kit/prose/commands";
import { redoDepth, undoDepth } from "@milkdown/kit/prose/history";
import { Fragment, NodeRange, type Mark, type MarkType, type Node as ProseNode, type ResolvedPos } from "@milkdown/kit/prose/model";
import { liftListItem, wrapInList } from "@milkdown/kit/prose/schema-list";
import { EditorState, NodeSelection, Selection, TextSelection, type Command, type Transaction } from "@milkdown/kit/prose/state";
import { findWrapping, liftTarget } from "@milkdown/kit/prose/transform";

export type ListKind = "bullet" | "ordered" | "task";

/** 光标所在的同一 mark 连续区间 */
export function markRange($pos: ResolvedPos, type: MarkType): { from: number; to: number; mark: Mark } | null {
  let pos = $pos.start();
  let run: { from: number; to: number; mark: Mark } | null = null;
  for (let i = 0; i < $pos.parent.childCount; i++) {
    const node = $pos.parent.child(i);
    const mark = type.isInSet(node.marks);
    if (mark && run && run.to === pos && run.mark.eq(mark)) run.to = pos + node.nodeSize;
    else {
      if (run && run.from <= $pos.pos && $pos.pos <= run.to) return run;
      run = mark ? { from: pos, to: pos + node.nodeSize, mark } : null;
    }
    pos += node.nodeSize;
  }
  return run && run.from <= $pos.pos && $pos.pos <= run.to ? run : null;
}

function allMarked(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks || $from.marks());
  let seen = false;
  let missing = false;
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText || missing) return;
    if (!node.text!.slice(Math.max(0, from - pos), to - pos).trim()) return;
    seen = true;
    if (!type.isInSet(node.marks)) missing = true;
  });
  return seen && !missing;
}

/** 选区只有部分带格式时补全为全部，再点才取消 */
export const toggleFormat = (name: string): Command => (state, dispatch) =>
  toggleMark(state.schema.marks[name], null, { removeWhenPresent: false })(state, dispatch);

/** 行内代码不随输入延续（inclusive: false），故无选区时只用于取消光标所在的一段 */
export const toggleCode: Command = (state, dispatch) => {
  const type = state.schema.marks.inlineCode;
  if (!state.selection.empty) return toggleFormat("inlineCode")(state, dispatch);
  const run = markRange(state.selection.$from, type);
  if (!run) return false;
  dispatch?.(state.tr.removeMark(run.from, run.to, type));
  return true;
};

/** 链接作用范围：选区（去首尾空白）或光标所在的链接 */
export function linkTarget(state: EditorState): { from: number; to: number; href: string } | null {
  const type = state.schema.marks.link;
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return null;
  const run = markRange(selection.$from, type) ?? (selection.empty ? null : markRange(selection.$to, type));
  if (run && selection.from >= run.from && selection.to <= run.to) return { from: run.from, to: run.to, href: String(run.mark.attrs.href ?? "") };
  if (selection.empty || !selection.$from.sameParent(selection.$to)) return null;
  const text = state.doc.textBetween(selection.from, selection.to, "", " ");
  if (!text.trim()) return null;
  return { from: selection.from + (text.length - text.trimStart().length), to: selection.to - (text.length - text.trimEnd().length), href: "" };
}

export const setLink = (range: { from: number; to: number }, href: string | null): Command => (state, dispatch) => {
  const type = state.schema.marks.link;
  if (range.to > state.doc.content.size) return false;
  const tr = state.tr.removeMark(range.from, range.to, type);
  if (href) tr.addMark(range.from, range.to, type.create({ href }));
  tr.setSelection(TextSelection.create(tr.doc, range.to)).removeStoredMark(type);
  dispatch?.(tr);
  return true;
};

/** 用户输入 → 可用地址；不支持的协议返回 null */
export function normalizeLink(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  if (/^(https?:\/\/|mailto:)[^\s]+$/i.test(s)) return s;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(s)) return `mailto:${s}`;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null;
  return `https://${s}`;
}

const hasAtom = (state: EditorState, from: number, to: number): boolean => {
  let found = false;
  state.doc.nodesBetween(from, to, (n) => { if (n.isInline && !n.isText && n.type.name !== "hardbreak" && n.type.name !== "extract_math_inline") found = true; });
  return found;
};

/** 选中文字 ⇄ 行内公式；转换后仍选中，可再点还原 */
export const toggleInlineMath: Command = (state, dispatch) => {
  const type = state.schema.nodes.extract_math_inline;
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.type === type) {
    const value = String(selection.node.attrs.value ?? "");
    const tr = state.tr.delete(selection.from, selection.to).insertText(value, selection.from);
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, selection.from, selection.from + value.length)));
    return true;
  }
  const { empty, $from, $to } = selection;
  // 双击选词会带上尾随空格：空白留在公式外
  const raw = state.doc.textBetween(selection.from, selection.to, "", " ");
  const from = selection.from + (raw.length - raw.trimStart().length);
  const to = selection.to - (raw.length - raw.trimEnd().length);
  if (empty || from >= to || !$from.sameParent($to) || $from.parent.type.spec.code || hasAtom(state, from, to)) return false;
  const value = state.doc.textBetween(from, to, "", (n) => String(n.attrs.value ?? " "));
  const tr = state.tr.replaceRangeWith(from, to, type.create({ value }));
  dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, from)));
  return true;
};

/** 引用：已在引用内则移出，否则从最内层可行处包一层 */
export const toggleQuote: Command = (state, dispatch) => {
  const type = state.schema.nodes.blockquote;
  const { $from, $to } = state.selection;
  const inside = $from.blockRange($to, (n) => n.type === type);
  if (inside) {
    const target = liftTarget(inside);
    if (target == null) return false;
    dispatch?.(state.tr.lift(inside, target).scrollIntoView());
    return true;
  }
  for (let range = $from.blockRange($to), d = range?.depth ?? -1; range && d >= 0; d--) {
    range = new NodeRange($from, $to, d);
    const wrap = findWrapping(range, type);
    if (!wrap) continue;
    dispatch?.(state.tr.wrap(range, wrap).scrollIntoView());
    return true;
  }
  return false;
};

function listAt($pos: ResolvedPos) {
  for (let d = $pos.depth; d > 1; d--) {
    if ($pos.node(d).type.name === "list_item") return { item: $pos.node(d), list: $pos.node(d - 1), pos: $pos.before(d - 1) };
  }
  return null;
}
const kindOf = (at: NonNullable<ReturnType<typeof listAt>>): ListKind =>
  at.item.attrs.checked != null ? "task" : at.list.type.name === "ordered_list" ? "ordered" : "bullet";

function markItems(tr: Transaction, listPos: number, kind: ListKind): void {
  let pos = listPos + 1;
  tr.doc.nodeAt(listPos)?.forEach((item, _o, i) => {
    tr.setNodeMarkup(pos, undefined, {
      ...item.attrs,
      listType: kind === "ordered" ? "ordered" : "bullet",
      label: kind === "ordered" ? `${i + 1}.` : "•",
      checked: kind === "task" ? item.attrs.checked ?? false : null
    });
    pos += item.nodeSize;
  });
}

const capture = (cmd: Command, state: EditorState): Transaction | null => {
  let out: Transaction | null = null;
  return cmd(state, (tr) => { out = tr; }) ? out : null;
};

/** 列表：同类再点还原为正文；不同类就地互换；否则每个段落成为一项 */
export const toggleList = (kind: ListKind): Command => (state, dispatch) => {
  const { nodes } = state.schema;
  const type = kind === "ordered" ? nodes.ordered_list : nodes.bullet_list;
  const at = listAt(state.selection.$from);
  if (at) {
    if (kindOf(at) === kind) return liftListItem(nodes.list_item)(state, dispatch);
    const tr = state.tr;
    if (at.list.type !== type) tr.setNodeMarkup(at.pos, type, { spread: at.list.attrs.spread });
    markItems(tr, at.pos, kind);
    dispatch?.(tr);
    return true;
  }
  let tr = capture(wrapInList(type), state);
  if (!tr) {
    // 标题 / 代码等不能做列表项首段：先转正文再包
    const plain = capture(setBlockType(nodes.paragraph), state);
    const wrapped = plain && capture(wrapInList(type), EditorState.create({ doc: plain.doc, selection: plain.selection }));
    if (!plain || !wrapped) return false;
    for (const step of wrapped.steps) plain.step(step);
    tr = plain;
  }
  const made = listAt(tr.selection.$from);
  if (made) markItems(tr, made.pos, kind);
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** 代码块：选中的几段合为一块；再点按行还原为正文 */
export const toggleCodeBlock: Command = (state, dispatch) => {
  const { code_block, paragraph } = state.schema.nodes;
  const { $from, $to } = state.selection;
  if ($from.parent.type === code_block) {
    if (!$from.sameParent($to)) return false;
    const lines = $from.parent.textContent.split("\n").filter((l) => l.trim());
    const paras = (lines.length ? lines : [""]).map((l) => paragraph.create(null, l ? state.schema.text(l) : null));
    const at = $from.before();
    const tr = state.tr.replaceWith(at, $from.after(), Fragment.fromArray(paras));
    dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(at + 1))));
    return true;
  }
  const range = $from.blockRange($to);
  if (!range || hasAtom(state, range.start, range.end)) return false;
  const texts: string[] = [];
  let flat = true;
  for (let i = range.startIndex; i < range.endIndex; i++) {
    const n = range.parent.child(i);
    if (!n.isTextblock) flat = false;
    else texts.push(n.textBetween(0, n.content.size, "", (l) => (l.type.name === "hardbreak" ? "\n" : String(l.attrs.value ?? ""))));
  }
  if (!flat || !range.parent.canReplaceWith(range.startIndex, range.endIndex, code_block)) return false;
  const text = texts.join("\n");
  const tr = state.tr.replaceWith(range.start, range.end, code_block.create(null, text ? state.schema.text(text) : null));
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, range.start + 1 + text.length)).scrollIntoView());
  return true;
};

export const setHeading = (level: number): Command => (state, dispatch) =>
  level ? setBlockType(state.schema.nodes.heading, { level })(state, dispatch) : setBlockType(state.schema.nodes.paragraph)(state, dispatch);

/** 在当前块之后插入（空段落则原地替换），不动选中文字 */
export const insertBlock = (make: (state: EditorState) => ProseNode): Command => (state, dispatch) => {
  const node = make(state);
  const { $to } = state.selection;
  const tr = state.tr;
  let pos = -1;
  for (let d = $to.depth; d > 0 && pos < 0; d--) {
    const parent = $to.node(d - 1);
    const i = $to.index(d - 1);
    const cur = $to.node(d);
    if (d === $to.depth && cur.type.name === "paragraph" && !cur.content.size && parent.canReplaceWith(i, i + 1, node.type)) {
      pos = $to.before(d);
      tr.replaceWith(pos, $to.after(d), node);
    } else if (parent.canReplaceWith(i + 1, i + 1, node.type)) {
      pos = $to.after(d);
      tr.insert(pos, node);
    }
  }
  if (pos < 0) {
    if ($to.depth || !$to.parent.canReplaceWith($to.index(), $to.index(), node.type)) return false;
    pos = $to.pos;
    tr.insert(pos, node);
  }
  const after = pos + node.nodeSize;
  if (node.type.spec.code || node.type.name === "table") {
    tr.setSelection(Selection.near(tr.doc.resolve(pos + 1), 1));
  } else {
    if (!tr.doc.resolve(after).nodeAfter) tr.insert(after, state.schema.nodes.paragraph.create());
    tr.setSelection(Selection.near(tr.doc.resolve(after), 1));
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};

export function makeTable({ schema: { nodes } }: EditorState): ProseNode {
  const three = (name: string) => Array.from({ length: 3 }, () => nodes[name].createAndFill()!);
  const row = () => nodes.table_row.create(null, three("table_cell"));
  return nodes.table.create(null, [nodes.table_header_row.create(null, three("table_header")), row(), row()]);
}

export interface BarState {
  /** 已开启的按钮 id，空格分隔 */
  active: string;
  /** 有可用的文字选区 */
  sel: boolean;
  link: boolean;
  /** 光标在代码 / 公式块内 */
  code: boolean;
  undo: boolean;
  redo: boolean;
}

export const EMPTY_BAR: BarState = { active: "", sel: false, link: false, code: false, undo: false, redo: false };

export function readBar(state: EditorState): BarState {
  const { selection, schema: { marks, nodes } } = state;
  const { $from } = selection;
  const on: string[] = [];
  for (const [id, name] of [["bold", "strong"], ["italic", "emphasis"], ["strike", "strike_through"], ["mark", "extract_mark"], ["code", "inlineCode"]]) {
    if (allMarked(state, marks[name])) on.push(id);
  }
  if (!on.includes("code") && selection.empty && markRange($from, marks.inlineCode)) on.push("code");
  const link = linkTarget(state);
  if (link?.href) on.push("link");
  if (selection instanceof NodeSelection && selection.node.type === nodes.extract_math_inline) on.push("inlineMath");
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === nodes.blockquote) { on.push("quote"); break; }
  const list = listAt($from);
  if (list) on.push({ bullet: "ul", ordered: "ol", task: "task" }[kindOf(list)]);
  if ($from.parent.type === nodes.code_block) on.push("codeBlock");
  if ($from.parent.type === nodes.heading) on.push("h", `h${$from.parent.attrs.level}`);
  return {
    active: on.join(" "),
    sel: selection instanceof TextSelection && !!state.doc.textBetween(selection.from, selection.to, " ", " ").trim(),
    link: !!link,
    code: !!$from.parent.type.spec.code,
    undo: undoDepth(state) > 0,
    redo: redoDepth(state) > 0
  };
}
