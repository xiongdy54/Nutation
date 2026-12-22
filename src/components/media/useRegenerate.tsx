// 「重新生成发音」的统一手势与图标变形（朗读台 / 查词 / 卡面音频令牌 / nui speech / 旧单词卡喇叭共用）。
//
// 交互：
//   1. 右键、长按（≈0.5 秒，不移动）或键盘菜单键（Shift+F10 / ContextMenu）→ 按钮进入「待重新生成」：
//      喇叭 / 播放图标原位旋转淡出、↻ 旋入，按钮着强调色；提示改为「点击重新生成发音」。
//   2. 再点一次 → ↻ 持续旋转（合成中）→ 新音频自动播放；轻提示说明结果（已更新 / 与之前相同 / 失败原因）。
//   3. 不点 → Esc、点别处、失焦或 5 秒后自动复原，什么都不发生。
// 全局同一时刻只有一个按钮处于待重新生成状态。长按触发后吞掉随之而来的 click，避免同时触发播放。
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { useT } from "../../lib/i18n";
import { toast } from "../../lib/toast";
import type { RegenerateResult } from "../../lib/tts/client";
import { IconRegenerate } from "../icons";
import { inAudioPopover } from "./AudioChipPopover";

const LONG_PRESS_MS = 480;
const MOVE_TOLERANCE = 6;
const ARM_TIMEOUT_MS = 5000;

// ---- 全局「当前待重新生成」槽 ----
let armedOwner: symbol | null = null;
const armListeners = new Set<() => void>();
function setArmed(owner: symbol | null) {
  if (armedOwner === owner) return;
  armedOwner = owner;
  armListeners.forEach((fn) => fn());
}
function subscribeArmed(fn: () => void) {
  armListeners.add(fn);
  return () => armListeners.delete(fn);
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const FAIL_TEXT: Record<string, string> = {
  system: "当前使用系统语音，没有可重新生成的缓存",
  nokey: "云端发音未配置 Key，无法重新生成",
  auth: "云端发音 Key 无效，无法重新生成",
  quota: "云端发音额度不足，无法重新生成",
  network: "网络不可用，发音未重新生成",
  timeout: "发音服务超时，请稍后再试",
  toolong: "内容过长，无法重新生成发音",
  local_config: "本机 TTS 未配置，无法重新生成",
  local_network: "本机 TTS 服务未启动或无法连接",
  persist: "新发音未能保存，原发音保持不变",
  recording: "这是词典真人录音，无需重新生成"
};

/** 结果 → 轻提示（返回 null＝不打扰，例如被别的播放打断） */
export function regenerateNotice(r: RegenerateResult, persistent: boolean, T: Translate): string | null {
  if (r.ok) {
    if (r.same) return T("新发音与之前相同，可再试一次");
    return persistent ? T("已重新生成，引用这段发音的卡片已同步更新") : T("已重新生成发音");
  }
  if (r.code === "cancelled") return null;
  const key = FAIL_TEXT[r.code];
  if (key) return T(key);
  return r.message ? T("重新生成失败：{msg}", { msg: r.message }) : T("重新生成失败，原发音保持不变");
}

export interface RegenerateBinding {
  /** 待重新生成（图标已变为 ↻） */
  armed: boolean;
  /** 合成 / 保存中 */
  busy: boolean;
  /** 退出待重新生成 */
  disarm: () => void;
  /** 展开到可交互元素上；宿主已有同名处理器时，用 compose 合并 */
  bind: {
    onContextMenu: (e: MouseEvent) => void;
    onPointerDown: (e: PointerEvent) => void;
    onClickCapture: (e: MouseEvent) => void;
    onBlur: () => void;
  };
  /** 宿主按钮的提示文字：待重新生成时替换为重新生成说明，否则在原提示后补一行手势提示 */
  title: (base: string) => string;
  /** 宿主 aria-label：待重新生成时改为「重新生成发音」 */
  label: (base: string) => string;
  /** 外层 class 片段 */
  className: string;
}

/**
 * run：执行一次重新生成（null＝该入口不支持，手势无效、提示不出现）；
 * persistent：是否会改写已保存的卡片音频（决定成功提示的措辞）。
 */
export function useRegenerate(run: (() => Promise<RegenerateResult>) | null, persistent = false): RegenerateBinding {
  const T = useT();
  const owner = useRef(Symbol("regen")).current;
  const armed = useSyncExternalStore(subscribeArmed, () => armedOwner === owner, () => false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const swallowClick = useRef(false);
  const press = useRef<{ x: number; y: number; timer: number; fired: boolean; cleanup: () => void } | null>(null);
  const hostRef = useRef<Element | null>(null);
  const runRef = useRef(run);
  runRef.current = run;
  const enabled = !!run;

  const disarm = useCallback(() => {
    if (armedOwner === owner) setArmed(null);
  }, [owner]);

  const arm = useCallback(
    (el: Element | null) => {
      if (!runRef.current || busyRef.current) return;
      hostRef.current = el;
      setArmed(owner);
    },
    [owner]
  );

  // 待重新生成期间：Esc / 点别处 / 窗口失焦 / 超时 → 复原
  useEffect(() => {
    if (!armed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        disarm();
      }
    };
    const onDown = (e: globalThis.PointerEvent) => {
      const host = hostRef.current;
      if (host && e.target instanceof Node && host.contains(e.target)) return;
      if (inAudioPopover(e.target)) return; // 同时浮出的「复制」
      disarm();
    };
    const timer = window.setTimeout(disarm, ARM_TIMEOUT_MS);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("blur", disarm);
    window.addEventListener("scroll", disarm, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("blur", disarm);
      window.removeEventListener("scroll", disarm, true);
    };
  }, [armed, disarm]);

  useEffect(
    () => () => {
      press.current?.cleanup();
      if (armedOwner === owner) setArmed(null);
    },
    [owner]
  );

  const fire = useCallback(async () => {
    const job = runRef.current;
    disarm();
    if (!job || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await job();
      const msg = regenerateNotice(r, persistent, T);
      if (msg) toast(msg);
    } catch (e) {
      toast(T("重新生成失败：{msg}", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [disarm, persistent, T]);

  const onContextMenu = useCallback(
    (e: MouseEvent) => {
      if (!enabled) return;
      e.preventDefault();
      e.stopPropagation();
      arm(e.currentTarget);
    },
    [enabled, arm]
  );

  const onPointerDown = useCallback(
    (e: PointerEvent) => {
      if (!enabled || e.button !== 0) return;
      press.current?.cleanup();
      const el = e.currentTarget;
      const start = { x: e.clientX, y: e.clientY };
      const move = (ev: globalThis.PointerEvent) => {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= MOVE_TOLERANCE) return;
        // 长按后又拖动＝用户其实要拖选（朗读台），撤回待重新生成
        if (press.current?.fired) disarm();
        cleanup();
      };
      const up = () => {
        if (press.current?.fired) swallowClick.current = true;
        cleanup();
      };
      const cleanup = () => {
        if (!press.current) return;
        window.clearTimeout(press.current.timer);
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cleanup);
        press.current = null;
      };
      const timer = window.setTimeout(() => {
        if (!press.current) return;
        press.current.fired = true;
        arm(el);
      }, LONG_PRESS_MS);
      press.current = { ...start, timer, fired: false, cleanup };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", cleanup);
    },
    [enabled, arm, disarm]
  );

  const onClickCapture = useCallback(
    (e: MouseEvent) => {
      if (swallowClick.current) {
        // 长按松手带出的 click：只进入待重新生成，不触发播放
        swallowClick.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (busyRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (armedOwner === owner) {
        e.preventDefault();
        e.stopPropagation();
        void fire();
      }
    },
    [owner, fire]
  );

  const hint = T("右键或长按：重新生成发音");
  return {
    armed,
    busy,
    disarm,
    bind: { onContextMenu, onPointerDown, onClickCapture, onBlur: disarm },
    title: (base) => (!enabled ? base : busy ? T("正在重新生成发音…") : armed ? T("点击重新生成发音（Esc 取消）") : base ? `${base}\n${hint}` : hint),
    label: (base) => (enabled && (armed || busy) ? T("重新生成发音") : base),
    className: armed ? " is-regen-armed" : busy ? " is-regen-busy" : ""
  };
}

/** 合并宿主自己的指针处理器与手势处理器（宿主先，手势后） */
export function composePointerDown(a: ((e: PointerEvent) => void) | undefined, b: (e: PointerEvent) => void) {
  return (e: PointerEvent) => {
    a?.(e);
    b(e);
  };
}

/**
 * 原位变形图标：常态显示 base（喇叭 / 播放 / 停止），待重新生成时旋转淡出、↻ 旋入；重新生成中 ↻ 持续旋转。
 * 两枚图标叠在同一格里，切换不改变按钮尺寸。
 */
export function RegenGlyph({ base, armed, busy, size = 16 }: { base: ReactNode; armed: boolean; busy: boolean; size?: number }) {
  const on = armed || busy;
  return (
    <span className={`regen-glyph${on ? " is-on" : ""}${busy ? " is-busy" : ""}`} aria-hidden="true">
      <span className="regen-glyph-base">{base}</span>
      <span className="regen-glyph-alt">
        <IconRegenerate size={size} />
      </span>
    </span>
  );
}
