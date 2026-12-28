// v49.288 / D461：为选中文字添加发音按钮——在选区之后插入并试听（两个编辑器与批注共用；入口＝工具条，v49.289 / D462）。
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { Selection, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { t } from "../../lib/i18n";
import { SPEAKER_PREFIX, buildAudioMarkdown, buildNuispeakHref } from "../../lib/media/audioToken";
import type { AudioTokenParts } from "../../lib/media/copyAudio";
import { mediaLangTag } from "../../lib/media/insert";
import { audioTokenId, playAudioToken } from "../../lib/media/player";
import { toast } from "../../lib/toast";

/** 单个按钮的朗读上限（`nuispeak:` 契约） */
export const SPEAK_MAX = 200;

type MakeNode = (token: AudioTokenParts, state: EditorState) => ProseNode;

/** 选中的源文本 → 朗读文本：去掉挖空标记与提示，合并空白；没有可读内容时返回 "" */
export function speakSource(raw: string): string {
  const text = raw
    .replace(/\{\{c\d+::/g, "")
    .replace(/(?:::[^{}]*)?\}\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

function selectedText({ doc, selection }: EditorState): string {
  return selection instanceof TextSelection && !selection.empty ? speakSource(doc.textBetween(selection.from, selection.to, " ", " ")) : "";
}

/** 插入点：选区末尾；去掉尾随空白，落在挖空内时移到该空之后 */
function insertPos({ doc, selection }: EditorState): number {
  let pos = selection.to;
  if (doc.resolve(pos).parentOffset === 0) pos = Selection.near(doc.resolve(pos - 1), -1).to;
  while (pos - 1 > selection.from && /^\s$/.test(doc.textBetween(pos - 1, pos))) pos--;
  const $pos = doc.resolve(pos);
  const before = doc.textBetween($pos.start(), pos, "", " ");
  if (before.search(/\{\{c\d+::(?:(?!\}\})[\s\S])*$/) >= 0) {
    for (let p = pos + 1; p <= $pos.end(); p++) if (doc.textBetween(p - 2, p) === "}}") return p;
  }
  return pos;
}

/** 朗读文本 → 令牌地址；不可用时提示原因 */
function speechHref(text: string): string | null {
  if (!text) { toast(t("请先选中要朗读的文字")); return null; }
  if (Array.from(text).length > SPEAK_MAX) { toast(t("一个发音按钮最多朗读 {n} 个字，请缩短选区", { n: SPEAK_MAX })); return null; }
  return buildNuispeakHref(mediaLangTag(text), text);
}

/** 纯文本框（批注）：选中的文字 → 要插到选区之后的令牌，并试听 */
export function speechMarkdown(selected: string): string | null {
  const href = speechHref(speakSource(selected));
  if (!href) return null;
  void playAudioToken({ id: audioTokenId(href), href });
  return buildAudioMarkdown("", href);
}

/** 为当前选区添加发音按钮并试听；原文不变，一步可撤销 */
export function addSpeech(view: EditorView, makeNode: MakeNode): void {
  const { state } = view;
  const href = speechHref(selectedText(state));
  if (!href) return;
  const node = makeNode({ label: SPEAKER_PREFIX, href, title: "" }, state);
  const pos = insertPos(state);
  const $pos = state.doc.resolve(pos);
  if (!$pos.parent.canReplaceWith($pos.index(), $pos.index(), node.type)) { toast(t("此处不能添加发音按钮")); return; }
  const tr = state.tr.insert(pos, node);
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + node.nodeSize)).scrollIntoView());
  void playAudioToken({ id: audioTokenId(href), href });
}
