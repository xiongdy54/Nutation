// C-09：渲染页 CSP（唯一来源）。构建期由 cspPlugin 注入 <meta>；开发模式不注入（Vite HMR 依赖内联脚本）。
// v49.237 / D410：media-src 移除 https:——在线词典真人发音改由主进程 dict:fetchAudio 下载固化为 bookasset://，
// 渲染层不再直连任何远程音频地址；nuitts: 是云端 TTS 的本地音频缓存（D392，主进程协议只读 userData/cache/tts）。
// img-src 的 https: 对应决策 D-08（未答复前按报告默认保留；卡片 / 摘录落库时仍由 materializeMedia 固化为本地资产）。
import type { Plugin } from "vite";

export const CSP_DIRECTIVES: readonly string[] = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: bookasset: nuiimg: nuidict: https:",
  "font-src 'self' data: blob: pdfres:",
  "media-src 'self' data: blob: bookasset: nuitts: nuidict:",
  "connect-src 'self' data: blob: bookasset: pdfres:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
];

export const CSP_POLICY = CSP_DIRECTIVES.join("; ");

export function cspPlugin(): Plugin {
  return {
    name: "nutation-csp",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP_POLICY}">`);
    }
  };
}
