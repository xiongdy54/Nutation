// 定位高亮：滚动到位后铺一层浅底，停留后淡出（v49.282 / D455）。语句拆解与制卡浮窗共用。
import { useEffect, useRef } from "react";
import { tokenMs } from "../../lib/glideTo";

export default function Beacon({ onDone }: { onDone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = setTimeout(() => done.current(), tokenMs(ref.current as HTMLSpanElement, "--dur-chart") * 6);
    return () => clearTimeout(t);
  }, []);
  return <span ref={ref} className="nui-parse-beacon" aria-hidden="true" />;
}
