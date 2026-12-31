// v49.305 / D478：Tab / Shift+Tab 缩进，全部编辑面共用一套规则。
// 列表＝升降一级；代码＝两个空格；段落＝段首两个全角空格（半角空格会被 Markdown 吞掉或变成代码块）；其余位置不动作。
// Tab 在编辑器内一律不移走焦点（Esc 退出编辑）。
import { sinkListItem, liftListItem } from "@milkdown/kit/prose/schema-list";
import { Plugin, TextSelection, type Command, type EditorState } from "@milkdown/kit/prose/state";
import { goToNextCell, isInTable } from "@milkdown/kit/prose/tables";
import { isImeComposing } from "../../lib/ime";

export const PARA_INDENT = "\u3000\u3000";

/** 选区涉及的各行：文档位置与文字（行内原子节点占一个字符） */
function linesOf(state: EditorState) {
  const { $from, $to } = state.selection;
  const text = $from.parent.textBetween(0, $from.parent.content.size, "", "\ufffc");
  const base = $from.start();
  const end = $from.sameParent($to) ? $to.parentOffset : text.length;
  const all: Array<{ at: number; text: string; hit: boolean }> = [];
  let at = 0;
  for (const line of text.split("\n")) {
    all.push({ at: base + at, text: line, hit: at <= end && at + line.length >= $from.parentOffset });
    at += line.length + 1;
  }
  return all;
}

const leading = (text: string, re: RegExp) => re.exec(text)?.[0].length ?? 0;

const indentCode = (dir: 1 | -1): Command => (state, dispatch) => {
  const { tr, selection } = state;
  if (dir > 0 && selection.empty) tr.insertText("  ");
  else for (const line of linesOf(state).filter((l) => l.hit).reverse()) {
    if (dir > 0) tr.insertText("  ", line.at);
    else tr.delete(line.at, line.at + leading(line.text, /^(\t| {1,2})/));
  }
  dispatch?.(tr.scrollIntoView());
  return true;
};

const indentParagraphs = (dir: 1 | -1): Command => (state, dispatch) => {
  const { tr, doc, selection } = state;
  const at: Array<{ pos: number; cut: number }> = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    if (node.type.name === "paragraph") at.push({ pos: pos + 1, cut: leading(node.textBetween(0, node.content.size, "", "\ufffc"), /^\u3000{1,2}/) });
  });
  for (const { pos, cut } of at.reverse()) {
    if (dir > 0) tr.insertText(PARA_INDENT, pos);
    else if (cut) tr.delete(pos, pos + cut);
  }
  if (tr.docChanged) dispatch?.(tr.scrollIntoView());
  return true;
};

const indentRich = (dir: 1 | -1): Command => (state, dispatch) => {
  if (isInTable(state)) return goToNextCell(dir)(state, dispatch);
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return indentCode(dir)(state, dispatch);
  const item = state.schema.nodes.list_item;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type === item) return (dir > 0 ? sinkListItem(item) : liftListItem(item))(state, dispatch);
  }
  return indentParagraphs(dir)(state, dispatch);
};

const tabPlugin = (indent: (dir: 1 | -1) => Command) => new Plugin({
  props: {
    handleKeyDown(view, e) {
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey || isImeComposing(e)) return false;
      indent(e.shiftKey ? -1 : 1)(view.state, view.dispatch);
      return true;
    }
  }
});

/** Milkdown 编辑器用；须排在「/」菜单插件之后 */
export const richTabPlugin = () => tabPlugin(indentRich);

/** 列表项回车前先去掉光标后的空格与换行：否则它们被带进新项，新项看着是空的却有内容，再回车只会不断新建而退不出列表。
 *  项内只剩空白时整段清空。清理后交回默认处理（有内容＝续一项，空项＝升一级或退出）。 */
export const listEnterPlugin = () => new Plugin({
  props: {
    handleKeyDown(view, e) {
      if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || isImeComposing(e)) return false;
      const { empty, $from } = view.state.selection;
      if (!empty || $from.depth < 2 || $from.parent.type.name !== "paragraph" || $from.node(-1).type.name !== "list_item") return false;
      const text = $from.parent.textBetween(0, $from.parent.content.size, "", (n) => (n.type.name === "hardbreak" ? "\n" : "\ufffc"));
      const blank = !/[^\s\u200b]/.test(text);
      const from = blank ? 0 : $from.parentOffset;
      const to = from + leading(text.slice(from), /^[\s\u200b]+/);
      if (to > from) view.dispatch(view.state.tr.delete($from.start() + from, $from.start() + to));
      return false;
    }
  }
});

// ---------- 填空源文本（一个文本块，列表以源码书写） ----------

const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])( +)(\[[ xX]\] +)?/;
const listOf = (text: string) => {
  const m = LIST.exec(text);
  return m && { indent: m[1].length, marker: m[2], body: m[1].length + m[2].length + m[3].length, prefix: m[0], task: !!m[4] };
};

const indentSource = (dir: 1 | -1): Command => (state, dispatch) => {
  const all = linesOf(state);
  const first = all.findIndex((l) => l.hit);
  const head = listOf(all[first].text);
  const { tr } = state;
  let shift = 0;
  if (head) {
    const above = all.slice(0, first).reverse().map((l) => listOf(l.text));
    if (dir > 0) {
      const prev = above[0]; // 上一行不是列表项时不能再降级，否则会变成代码块
      if (prev && prev.indent >= head.indent) shift = (prev.indent > head.indent ? prev.indent : prev.body) - head.indent;
    } else {
      shift = (above.find((l) => l && l.indent < head.indent)?.indent ?? 0) - head.indent;
    }
  }
  for (const line of all.filter((l) => l.hit).reverse()) {
    if (head) {
      if (shift > 0) tr.insertText(" ".repeat(shift), line.at);
      else if (shift < 0) tr.delete(line.at, line.at + Math.min(-shift, leading(line.text, /^[ \t]*/)));
    } else if (dir > 0) tr.insertText(PARA_INDENT, line.at);
    else tr.delete(line.at, line.at + leading(line.text, /^\u3000{1,2}/));
  }
  if (tr.docChanged) dispatch?.(tr.scrollIntoView());
  return true;
};

export const sourceTabPlugin = () => tabPlugin(indentSource);

/** 列表行回车＝续一项；空项回车＝升一级，已在最外层则退出列表 */
export const sourceEnter: Command = (state, dispatch) => {
  const { empty, from } = state.selection;
  if (!empty) return false;
  const line = linesOf(state).find((l) => l.hit);
  const list = line && listOf(line.text);
  if (!line || !list || from < line.at + list.prefix.length) return false;
  if (!line.text.slice(list.prefix.length).trim()) {
    if (list.indent) return indentSource(-1)(state, dispatch);
    const tr = state.tr.delete(line.at, line.at + line.text.length);
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, line.at)).scrollIntoView());
    return true;
  }
  const next = /^\d/.test(list.marker) ? `${parseInt(list.marker, 10) + 1}${list.marker.slice(-1)}` : list.marker;
  dispatch?.(state.tr.insertText(`\n${line.text.slice(0, list.indent)}${next} ${list.task ? "[ ] " : ""}`).scrollIntoView());
  return true;
};
