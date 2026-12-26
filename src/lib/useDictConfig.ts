// v49.266 / D439：查词面板的显示配置；设置里改动后，已打开的面板与设置预览立即跟随。
import { useEffect, useState } from "react";
import { loadDictSettings, type DictSettings } from "./dictClient";
import { eventBus } from "./eventbus";

export function useDictConfig(): DictSettings | null {
  const [config, setConfig] = useState<DictSettings | null>(null);
  useEffect(() => {
    let live = true;
    let seq = 0;
    const load = () => {
      const my = ++seq;
      void loadDictSettings().then((c) => { if (live && my === seq) setConfig(c); }, () => {});
    };
    load();
    const off = eventBus.on("settings/changed", (p) => {
      const key = (p as { key?: string } | undefined)?.key;
      if (!key || key === "dictPopupFields" || key === "dictCardKinds") load();
    });
    return () => { live = false; off(); };
  }, []);
  return config;
}
