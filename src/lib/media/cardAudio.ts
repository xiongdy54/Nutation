// 复习自动发音的唯一取源（v49.247 / D420；v49.290 / D463 起只认卡面按钮）。
import { backAttachmentAudio } from "./audioToken";

export interface SavedCardAudio {
  href: string;
  title?: string;
}

/**
 * v49.264 / D437：自动发音取哪个按钮——当前面的第一个音频令牌
 * （已保存与虚拟令牌都算，与点击该按钮同一地址）；背面正文没有时取「原声」附件。该面没有发音按钮时返回 null。
 */
export function faceAudio(
  card: { frontMarkdown?: string | null; backMarkdown?: string | null; backAttachmentMarkdown?: string | null },
  face: "front" | "back"
): SavedCardAudio | null {
  const hit =
    face === "front"
      ? backAttachmentAudio(card.frontMarkdown ?? "")
      : backAttachmentAudio(card.backMarkdown ?? "") ?? backAttachmentAudio(card.backAttachmentMarkdown ?? "");
  if (!hit) return null;
  return hit.title ? { href: hit.href, title: hit.title } : { href: hit.href };
}

/**
 * v49.290 / D463：翻到某一面时自动发音读什么。卡面有发音按钮就读当前面的第一个按钮（与点击它同一来源）；
 * 词典快照只用于卡面完全没有按钮的存量卡（"dict"，对应旁路喇叭 VocabSpeakButton）——按钮可被用户改写，快照不会跟着变。
 */
export function autoSpeakTarget(
  card: {
    frontMarkdown?: string | null;
    backMarkdown?: string | null;
    backAttachmentMarkdown?: string | null;
    dictJson?: { kind?: string | null } | null;
  },
  face: "front" | "back"
): SavedCardAudio | "dict" | null {
  const dj = card.dictJson;
  const front = card.frontMarkdown ?? "";
  const listening = !!dj && (dj.kind ? dj.kind === "listening" || dj.kind === "dictation" : front.startsWith("发音："));
  const frontAudio = backAttachmentAudio(front);
  if (dj && !frontAudio && !backAttachmentAudio(card.backMarkdown ?? "")) return face === (listening ? "front" : "back") ? "dict" : null;
  // 听音 / 听写卡两面都有按钮：题面已读过，翻面不重复
  if (listening && frontAudio && face === "back") return null;
  return faceAudio(card, face);
}
