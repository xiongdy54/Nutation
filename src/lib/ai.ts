// AIGateway 渲染层客户端（文档§3.11）— 所有 AI 功能经此，不直调 LLM
import { t } from "./i18n";
import { track } from "./behavior/track";

// 供应商注册表元数据（v48.68 / D112）：随 ai:getConfig 下发，仅公开字段、永不含 Key
export interface AiPresetMeta {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  keyUrl: string;
  hint: string;
  group: string;
  /** v49.270 / D443：邀请注册链接（存在时设置页在该预设选项右侧增加「注册」外链按钮） */
  promoUrl?: string;
  /** v49.271 / D444：是否在选项内标出「注册即得 $5」促销徽标（仅真实携带此优惠的预设为 true） */
  promoBadge?: boolean;
  /** v49.272 / D445：模型为空时的输入框占位提示（zh-CN 源键，经四语词典翻译；缺省回落通用占位） */
  modelPlaceholder?: string;
}

// 本地运行时探测结果（v48.68 / D112）：未命中 detected:false + 可读指引，主进程不抛错
export interface LocalDetectResult {
  detected: boolean;
  runtime?: string;
  runtimeName?: string;
  baseUrl?: string;
  models?: string[];
  message?: string;
}

declare global {
  interface Window {
    aiAPI?: {
      getConfig: () => Promise<{ preset: string; baseUrl: string; model: string; hasKey: boolean; keyUrl?: string; hint?: string; presetName?: string; reasoningEffort?: string; presets?: AiPresetMeta[] }>;
      setConfig: (partial: unknown) => Promise<unknown>;
      test: () => Promise<{ ok: boolean; message: string }>;
      listModels: () => Promise<string[]>;
      detectLocal?: () => Promise<LocalDetectResult>;
      websearch: (query: string) => Promise<{ title: string; snippet: string }[]>;
      chat: (requestId: string, messages: unknown[], temperature?: number) => void;
      /** v48.74（D118 §3④）：按 requestId 取消在途请求（AIGateway cancel 契约） */
      abortChat: (requestId: string) => void;
      onStream: (cb: (requestId: string, msg: { delta?: string; thinking?: number; done?: boolean; error?: string }) => void) => () => void;
    };
  }
}

export interface AIConfig {
  preset: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  /** C-20：Key 当前来源——encrypted（密文落盘可解）/ session（仅本进程内存）/ none */
  keyStorage?: "encrypted" | "session" | "none";
  /** C-20：系统密钥库强度——secure / weak（Linux basic_text，等同明文）/ none */
  encryptionStrength?: "secure" | "weak" | "none";
  reasoningEffort?: string;
  /** D331：思考模式 auto（保持模型默认）/ off / on */
  thinking?: "auto" | "off" | "on";
  presets?: AiPresetMeta[];
}

// 「AI 功能可用」单一判据（v48.68 / D112）：本地预设免 Key（与主进程 needKey 纪律对齐）。
// kpExtract / InsightPanel / SettingsPanel 的无 Key 预检统一走这里——
// 此前 kpExtract/InsightPanel 只看 hasKey，本地无 Key 配置被误判为「无 Key」而静默跳过。
export function aiConfigUsable(cfg: { hasKey: boolean; preset: string } | null | undefined): boolean {
  return Boolean(cfg && (cfg.hasKey || cfg.preset === "local"));
}

// M1.1：多模态消息（图片挖空走 GLM vision）。文本消息保持 string 形态不变
export interface ChatTextPart {
  type: "text";
  text: string;
}
export interface ChatImagePart {
  type: "image_url";
  image_url: { url: string };
}
export interface ChatMessage {
  role: string;
  content: string | (ChatTextPart | ChatImagePart)[];
}

export const aiGateway = {
  async getConfig(): Promise<AIConfig | null> {
    if (!window.aiAPI) return null;
    return window.aiAPI.getConfig();
  },
  async setConfig(partial: Record<string, unknown>): Promise<void> {
    await window.aiAPI?.setConfig(partial);
  },
  async test(): Promise<{ ok: boolean; message: string }> {
    if (!window.aiAPI) return { ok: false, message: t("API 不可用") };
    return window.aiAPI.test();
  },
  async listModels(): Promise<string[]> {
    if (!window.aiAPI) return [];
    return window.aiAPI.listModels();
  },
  async detectLocal(): Promise<LocalDetectResult | null> {
    if (!window.aiAPI?.detectLocal) return null;
    return window.aiAPI.detectLocal();
  },
  async websearch(query: string): Promise<{ title: string; snippet: string }[]> {
    if (!window.aiAPI) return [];
    return window.aiAPI.websearch(query);
  },
  // 流式对话：onDelta 累积增量；onThinking 上报思考模型（reasoning_content）的已思考字数；resolve 返回全文
  // v48.74（D118 §3④）：onCancelRegister（可选）在请求发出前收到一次性取消闭包——宿主据此实现
  // 「停止」按钮与新运行取消旧流（ai:abort → 主进程 AbortController → chatStream reject）。
  chat(
    messages: ChatMessage[],
    onDelta?: (acc: string, delta: string) => void,
    temperature?: number,
    onThinking?: (thinkChars: number) => void,
    onCancelRegister?: (cancel: () => void) => void,
    feature: "card_gen" | "explain" | "ste" | "translate" | "chat" | "next_extract" | "mindmap" | "kp_extract" | "insight" | "memory" | "judge" | "other" = "other"
  ): Promise<string> {
    // D248（T9）：每次 AI 调用一条 ai.invoked（只记功能/结果/耗时/输出字数，不记正文）
    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    const finish = (outcome: "ok" | "error" | "aborted", chars: number) => {
      const dur = Math.max(0, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - started));
      track("ai.invoked", { props: { feature, outcome, dur_ms: dur, num: chars } });
    };
    const run = new Promise<string>((resolve, reject) => {
      if (!window.aiAPI) {
        reject(new Error(t("AI API 不可用")));
        return;
      }
      const requestId = Math.random().toString(36).slice(2);
      let acc = "";
      let finished = false;
      onCancelRegister?.(() => window.aiAPI?.abortChat(requestId));
      const off = window.aiAPI.onStream((rid, msg) => {
        if (rid !== requestId) return;
        if (msg.error) {
          if (!finished) {
            finished = true;
            off();
            reject(new Error(msg.error));
          }
          return;
        }
        if (msg.thinking !== undefined) {
          onThinking?.(msg.thinking);
        }
        if (msg.delta) {
          acc += msg.delta;
          onDelta?.(acc, msg.delta);
        }
        if (msg.done && !finished) {
          finished = true;
          off();
          resolve(acc);
        }
      });
      window.aiAPI.chat(requestId, messages, temperature);
    });
    return run.then(
      (text) => { finish("ok", text.length); return text; },
      (err) => {
        finish(/abort|cancel|取消|停止/i.test(String(err && err.message)) ? "aborted" : "error", 0);
        throw err;
      }
    );
  }
};
