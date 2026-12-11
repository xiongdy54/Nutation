import type { ImageCandidate, ImageKind, ImageViewKind } from "./spec";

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
  lang: string;
  cacheOnly?: boolean;
}

export interface ImageResolveResult {
  state: "ok" | "search" | "none";
  src?: string;
  searchToken?: string;
  credit?: ImageCredit;
  w?: number;
  h?: number;
  bytes?: number;
  confidence: "high" | "low" | "none";
  tier: "atlas" | "wp" | "ext" | "search" | "none";
}

declare global {
  interface Window {
    genuiImageAPI?: {
      candidates(text: string, question?: string): Promise<{ items: ImageCandidate[]; enabled?: boolean }>;
      resolve(input: ImageResolveInput | { searchToken: string }): Promise<ImageResolveResult>;
      toAsset(input: { src: string; ownerKey: string; subject: string }): Promise<{ assetPath: string; width: number; height: number } | { error: string }>;
      dataUrl(src: string): Promise<string | null>;
      clearCache(): Promise<{ freed: number }>;
    };
  }
}
