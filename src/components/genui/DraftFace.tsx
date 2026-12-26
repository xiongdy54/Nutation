// 候选卡卡面：题头（方向 / 领域 + 题型）→ 正面 → 背面。所有候选列表（制卡台、词典、对比卡、重新生成）共用。
import type { ReactNode } from "react";
import type { CardDraft } from "../../lib/cards";
import { useT } from "../../lib/i18n";
import { typedOf } from "../../lib/typedAnswer";
import { vocabFace } from "../../lib/vocabFace";
import ReadMarkdown from "../editor/ReadMarkdown";

/** 题头文字：语言（或领域）加重，方向与题型用次级字色；领域前缀去掉收尾冒号 */
export function CardCue({ text, className }: { text: string; className?: string }) {
  const parts = text.trim().replace(/[:：]\s*$/, "").split(/( → | · )/);
  if (!parts[0]) return null;
  const main = ["释义", "听音", "看图"].includes(parts[0]) ? 2 : 0;
  return (
    <span className={`card-cue${className ? ` ${className}` : ""}`}>
      {parts.map((p, i) => (i === main ? <b key={i}>{p}</b> : p))}
    </span>
  );
}

const TYPE_LABEL: Record<string, string> = { qa: "问答题", cloze: "填空题", typed: "输入题", imageOcclusion: "图片挖空" };

/** 词典卡题面 / 答案的语言：汉字按该语言的字形显示，不与中文混淆 */
function faceLang(draft: CardDraft): { front?: string; back?: string } {
  const dj = draft.dictJson as { language?: string; kind?: string } | null | undefined;
  if (!dj?.language) return {};
  if (dj.kind === "zh2foreign" || dj.kind === "spelling") return { back: dj.language };
  return ["foreign2zh", "cloze", "clozeInput", "reading", "exampleCloze", "exampleInput", "exampleMeaning", "antonym", "etymology", "aiCollocation", "aiScene"].includes(dj.kind ?? "") ? { front: dj.language } : {};
}

export default function DraftFace({ draft, meta }: { draft: CardDraft; meta?: ReactNode }) {
  const T = useT();
  const cloze = draft.cardType === "cloze";
  const face = vocabFace(draft.contextPrefix, draft.front);
  const front = cloze ? (draft.cloze || draft.front).replace(/\n\n（提示：[^\n]*）\s*$/, "").replace(/\{\{c\d+::(.*?)(?:::(.*?))?\}\}/g, "〔$1〕") : face.front;
  const typed = typedOf({ cardType: draft.cardType, answerSpec: draft.answerSpec, backMarkdown: draft.back });
  const lang = faceLang(draft);
  return (
    <>
      <header className="ai-draft-head">
        <CardCue text={face.prefix} />
        <span className="ai-draft-meta">
          {meta}
          <span className="ai-draft-type">{T(TYPE_LABEL[draft.cardType] ?? draft.cardType)}</span>
        </span>
      </header>
      <div className="ai-draft-side ai-draft-front">
        <span className="ai-draft-label">{T("正面")}</span>
        <div className={`ai-draft-text${cloze || draft.answerSpec?.inline || front.length > 40 ? " is-sentence" : ""}`} lang={lang.front}>
          <ReadMarkdown text={front} />
          {face.hint && <p className="card-hint" lang="zh"><span>{T("提示")}</span>{face.hint}</p>}
        </div>
      </div>
      <div className="ai-draft-side ai-draft-back">
        <span className="ai-draft-label">{T("背面")}</span>
        <div className="ai-draft-text" lang={lang.back}>
          {typed ? (
            <>
              <p className="ai-draft-answer">{typed.answer}</p>
              {typed.note && <ReadMarkdown text={typed.note} />}
            </>
          ) : (
            <ReadMarkdown text={draft.back} />
          )}
        </div>
      </div>
    </>
  );
}
