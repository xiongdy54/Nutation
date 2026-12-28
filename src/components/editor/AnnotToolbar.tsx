// v49.289 / D462：批注（纯文本框）的三个工具，外观与编辑工具条一致；发音插在选区之后，保留原文。
import type { RefObject } from "react";
import { useT } from "../../lib/i18n";
import EditorToolbar from "./EditorToolbar";
import { speechMarkdown } from "./speakSelection";
import { IconAudio, IconImage, IconSpeak } from "./toolbarIcons";

export default function AnnotToolbar({ textarea, onImage, onAudio, onSpeech }: { textarea: RefObject<HTMLTextAreaElement | null>; onImage: () => void; onAudio: () => void; onSpeech: (md: string) => void }) {
  const T = useT();
  const speak = () => {
    const el = textarea.current;
    const md = el && speechMarkdown(el.value.slice(el.selectionStart, el.selectionEnd));
    if (md) onSpeech(md);
  };
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <EditorToolbar
        mode="bottom"
        className="annot-toolbar"
        label={T("批注工具")}
        groups={[
          [{ id: "speak", title: T("为选中文字添加发音"), icon: <IconSpeak />, run: speak }],
          [
            { id: "image", title: T("插入图片"), icon: <IconImage />, run: onImage },
            { id: "audio", title: T("插入音频"), icon: <IconAudio />, run: onAudio }
          ]
        ]}
      />
    </div>
  );
}
