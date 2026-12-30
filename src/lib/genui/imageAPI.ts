import type { PersonResolved } from "./person";
import type { ImageKind, ImageViewKind, PersonItem } from "./spec";

export interface ImageCredit {
  author?: string;
  source: string;
  sourceUrl: string;
}

export interface ImageResolveInput {
  subject: string;
  kind: ImageKind;
  alias?: string;
  view?: ImageViewKind;
  /** D464：它是什么（一句说明）；同名的不同东西据此区分 */
  about?: string;
  lang: string;
  cacheOnly?: boolean;
  /** D424：已由 person:resolve 定位的人物节点（来自主进程，不接受模型给的编号） */
  qid?: string;
}

export interface ImageResolveResult {
  state: "ok" | "none";
  src?: string;
  credit?: ImageCredit;
  w?: number;
  h?: number;
  bytes?: number;
  confidence: "high" | "low" | "none";
  tier: "atlas" | "wp" | "ext" | "web" | "none";
}

/** D464：查资料与搜索服务配置。密钥只写不读 */
export type LookupProvider = "" | "brave" | "tavily";
export interface LookupConfig {
  provider: LookupProvider;
  hasKey: Record<Exclude<LookupProvider, "">, boolean>;
  /** 已选服务、有密钥且允许访问公开网页 */
  ready: boolean;
  /** session＝系统加密不可用，密钥只在本次运行有效 */
  keyStorage: "secure" | "session";
}
export interface ResearchResult {
  answer: string;
  sources: { title: string; url: string; date?: string }[];
}

declare global {
  interface Window {
    lookupAPI?: {
      getConfig(): Promise<LookupConfig>;
      setConfig(patch: { provider?: LookupProvider; key?: string }): Promise<LookupConfig>;
      test(): Promise<{ ok: boolean; error?: string }>;
      research(id: string, input: { query: string; goal: string; outLang: string }): Promise<ResearchResult | null>;
      abort(id: string): void;
    };
    genuiImageAPI?: {
      resolve(input: ImageResolveInput): Promise<ImageResolveResult>;
      toAsset(input: { src: string; ownerKey: string; subject: string }): Promise<{ assetPath: string; width: number; height: number } | { error: string }>;
      dataUrl(src: string): Promise<string | null>;
      clearCache(): Promise<{ freed: number }>;
      persons(items: PersonItem[]): Promise<(PersonResolved | null)[]>;
    };
  }
}
