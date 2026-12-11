// D369 / T6：配图设置读侧归一，与主进程写侧保持同规。
import { useEffect, useState } from "react";
import { settingsStore } from "./settings";

export type GenuiImageRelay = "weserv" | "photon" | "off" | `https://${string}`;

export function normalizeGenuiImages(v: unknown): boolean {
  return v !== false;
}

export function normalizeGenuiImageSearch(v: unknown): boolean {
  return v !== false;
}

export function normalizeGenuiImageRelay(v: unknown): GenuiImageRelay {
  if (v === "weserv" || v === "photon" || v === "off") return v;
  if (typeof v === "string") {
    const relay = v.trim();
    if (relay.startsWith("https://") && relay.includes("{url}")) return relay as `https://${string}`;
  }
  return "weserv";
}

export interface GenuiImageSettings {
  enabled: boolean;
  search: boolean;
  relay: GenuiImageRelay;
}

export async function readGenuiImageSettings(): Promise<GenuiImageSettings> {
  try {
    const [enabled, search, relay] = await Promise.all([
      settingsStore.get<unknown>("app", "genuiImages", true),
      settingsStore.get<unknown>("app", "genuiImageSearch", true),
      settingsStore.get<unknown>("app", "genuiImageRelay", "weserv")
    ]);
    return {
      enabled: normalizeGenuiImages(enabled),
      search: normalizeGenuiImageSearch(search),
      relay: normalizeGenuiImageRelay(relay)
    };
  } catch {
    return { enabled: true, search: true, relay: "weserv" };
  }
}

export function useGenuiImageSettings(): [GenuiImageSettings, (patch: Partial<GenuiImageSettings>) => void] {
  const [settings, setSettings] = useState({ enabled: true, search: true, relay: "weserv" as GenuiImageRelay });
  useEffect(() => {
    let alive = true;
    void readGenuiImageSettings().then((value) => alive && setSettings(value));
    return () => { alive = false; };
  }, []);
  const update = (patch: Partial<typeof settings>) => {
    const next = {
      enabled: normalizeGenuiImages(patch.enabled ?? settings.enabled),
      search: normalizeGenuiImageSearch(patch.search ?? settings.search),
      relay: normalizeGenuiImageRelay(patch.relay ?? settings.relay)
    };
    setSettings(next);
    for (const [key, value] of Object.entries({
      genuiImages: next.enabled,
      genuiImageSearch: next.search,
      genuiImageRelay: next.relay
    })) void settingsStore.set("app", key, value);
  };
  return [settings, update];
}
