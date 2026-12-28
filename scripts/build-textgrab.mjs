// 编译跨软件取词程序（D456）。用法：node scripts/build-textgrab.mjs [x64] [arm64]（缺省＝本机架构）
// 需要 Visual Studio 生成工具（C++）；非 Windows 直接跳过。产物不进 git，由 CI 与本机各自编译。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32") {
  console.log("[textgrab] 仅 Windows 需要，跳过");
  process.exit(0);
}
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../native/textgrab");
const pf = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
const found = spawnSync(path.join(pf, "Microsoft Visual Studio/Installer/vswhere.exe"), ["-latest", "-products", "*", "-property", "installationPath"], { encoding: "utf8" });
const vcvars = path.join((found.stdout || "").trim(), "VC/Auxiliary/Build/vcvarsall.bat");
if (!(found.stdout || "").trim() || !fs.existsSync(vcvars)) {
  console.error("[textgrab] 未找到 Visual Studio C++ 生成工具");
  process.exit(1);
}
for (const arch of process.argv.slice(2).length ? process.argv.slice(2) : [process.arch]) {
  if (arch !== "x64" && arch !== "arm64") throw new Error(`不支持的架构：${arch}`);
  const out = path.join(dir, "bin", `win32-${arch}`);
  fs.mkdirSync(out, { recursive: true });
  const target = arch === process.arch ? arch : `${process.arch === "arm64" ? "arm64" : "amd64"}_${arch === "x64" ? "amd64" : arch}`;
  const bat = path.join(out, "build.bat");
  fs.writeFileSync(bat, `@echo off\r\ncall "${vcvars}" ${target} >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /utf-8 /O1 /GL /EHsc /std:c++20 /MT /W3 /DUNICODE /D_UNICODE "${path.join(dir, "textgrab.cpp")}" /Fo"${out}\\textgrab.obj" /Fe"${out}\\textgrab.exe" /link /LTCG /SUBSYSTEM:CONSOLE\r\n`);
  const r = spawnSync("cmd.exe", ["/d", "/c", bat], { stdio: "inherit", windowsHide: true });
  for (const f of ["build.bat", "textgrab.obj"]) fs.rmSync(path.join(out, f), { force: true });
  if (r.status !== 0) process.exit(r.status || 1);
  console.log(`[textgrab] ${arch}: ${fs.statSync(path.join(out, "textgrab.exe")).size} B`);
}
