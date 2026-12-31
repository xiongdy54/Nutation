// v48.85（D129 B2）建立，v49.299（D472）改版：复习页成长提示。
// 形态：绝对定位浮层（.growth-toast，不占布局流 → 不推挤卡面）；一出现就是完整的一张：勋章 + 数字 + 图，无折叠。
// 停留由 CSS 倒计时细线承担（--dur-growth-stay）：指针移上去即暂停，走完收起；也可点关闭。
// 无障碍：role="status" + aria-live="polite"；不抢焦点、不注册任何快捷键（§6.6.2）。
import { useCallback, useEffect, useRef, useState } from "react";
import type { GrowthEventHit } from "../lib/growth";
import { useT } from "../lib/i18n";
import { motionPreference } from "../lib/mindmap/v2/animate";
import GrowthCard from "./growth/GrowthCard";
import { isPrecious } from "./growth/looks";
import { IconClose } from "./icons";

export default function GrowthToast({ hit, onDone }: { hit: GrowthEventHit; onDone: () => void }) {
  const T = useT();
  const [closing, setClosing] = useState(false);
  const doneRef = useRef(false);
  const finish = useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone();
  }, [onDone]);

  // 动效关闭时没有出场动画 → 立即卸载；兜底定时器防 animationend 丢失
  useEffect(() => {
    if (!closing) return;
    if (motionPreference() === "off") {
      finish();
      return;
    }
    const fallback = window.setTimeout(finish, 400);
    return () => window.clearTimeout(fallback);
  }, [closing, finish]);

  return (
    <div
      className={`growth-toast${closing ? " is-closing" : ""}${isPrecious(hit) ? " is-precious" : ""}`}
      role="status"
      aria-live="polite"
      data-growth-toast
      data-growth-tier={hit.tier}
      data-growth-event={hit.type}
      onAnimationEnd={(e) => {
        if (e.animationName === "growth-toast-out") finish();
        else if (e.animationName === "growth-stay") setClosing(true);
      }}
    >
      <GrowthCard hit={hit} animate />
      <button type="button" className="icon-btn growth-toast-close" title={T("关闭")} aria-label={T("关闭")} data-testid="growth-toast-close"
        onMouseDown={(e) => e.preventDefault()} onClick={() => setClosing(true)}>
        <IconClose size={14} />
      </button>
      <i className="growth-toast-stay" aria-hidden="true" />
    </div>
  );
}
