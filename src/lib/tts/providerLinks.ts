export type CloudTtsProvider =
  | "gemini"
  | "azure"
  | "openai"
  | "google"
  | "elevenlabs"
  | "volc"
  | "qwen"
  | "stepfun";

const KEY_URLS: Record<CloudTtsProvider, string> = {
  gemini: "https://aistudio.google.com/apikey",
  azure: "https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices",
  openai: "https://platform.openai.com/api-keys",
  google: "https://console.cloud.google.com/apis/api/texttospeech.googleapis.com/credentials",
  elevenlabs: "https://elevenlabs.io/app/settings/api-keys",
  volc: "https://console.volcengine.com/speech/new/setting/apikeys",
  qwen: "https://bailian.console.aliyun.com/?apiKey={{SECRET_68h9m3}}",
  stepfun: "https://platform.stepfun.com/interface-key"
};

function isOfficialOpenAiBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl.trim());
    return url.protocol === "https:" && url.hostname.toLowerCase() === "api.openai.com";
  } catch {
    return false;
  }
}

export function ttsKeyUrl(provider: string, baseUrl = ""): string | null {
  if (!Object.prototype.hasOwnProperty.call(KEY_URLS, provider)) return null;
  if (provider === "openai" && !isOfficialOpenAiBaseUrl(baseUrl)) return null;
  return KEY_URLS[provider as CloudTtsProvider];
}
