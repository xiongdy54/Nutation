// v49.293 / D466：每个组件右上角的两个图标——复制、制卡。取代底部的四个文字按钮。
import { useEffect, useRef, useState } from "react";
import { useT } from "../../lib/i18n";
import { IconCheck, IconCopy, IconMakeCard } from "../icons";

export default function BlockTools({ onCopy, onMake }: { onCopy: () => Promise<boolean>; onMake?: () => void }) {
  const T = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => void onCopy().then((ok) => {
    if (!ok) return;
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1400);
  });
  return (
    <span className="nui-tools" data-nui-tools>
      <button type="button" className="nui-icon" aria-label={T("复制")} title={copied ? T("已复制") : T("复制")} onClick={copy}>{copied ? <IconCheck size={15} /> : <IconCopy size={15} />}</button>
      {onMake && <button type="button" className="nui-icon" data-open-cards aria-label={T("制卡")} title={T("制卡")} onClick={onMake}><IconMakeCard size={15} /></button>}
    </span>
  );
}
