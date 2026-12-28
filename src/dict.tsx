// 查词小窗入口（D456）。窗口预先建好并隐藏，外观与语言跟随主应用（同独立制卡台）。
import "./lib/roWatch";
import "./lib/cspReport";
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import QuickDict from "./components/QuickDict";
import { applyCaptureAppearance } from "./components/CaptureEditor";
import { WindowSkin } from "./skins/WindowSkin";
import { installThemePluginBridge } from "./lib/themePlugins";
import { eventBus } from "./lib/eventbus";
import { loadLocale } from "./lib/i18n";
import { settingsStore } from "./lib/settings";
import "./styles/layers.css";
import "./theme.css";

function DictWindow() {
  // 建卡后转告主窗口（各渲染进程的 eventBus 互不相通）
  useEffect(() => eventBus.on("cards/changed", () => window.windowAPI?.notifyCardsChanged?.()), []);
  return (
    <>
      <WindowSkin />
      <QuickDict />
    </>
  );
}

installThemePluginBridge();
void applyCaptureAppearance()
  .then(() => settingsStore.get<string>("app", "language", "zh-CN"))
  .then((lang) => loadLocale(lang))
  .then(() => {
    createRoot(document.getElementById("root")!).render(<React.StrictMode><DictWindow /></React.StrictMode>);
  });
