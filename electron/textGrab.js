// D456：常驻取词程序的进程管理。程序平时空闲；卡住就结束并重启，不影响主窗口。
// 日志只记耗时、路径与失败原因，绝不记文字。
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const TIMEOUT_MS = 2500; // 首次访问内容很多的软件可能要一秒左右
const MAX_LINE = 1024 * 1024;

function exePath({ isPackaged, resourcesPath, arch = process.arch }) {
  return isPackaged ? path.join(resourcesPath, "textgrab", "textgrab.exe") : path.join(__dirname, "../native/textgrab/bin", `win32-${arch}`, "textgrab.exe");
}

function createTextGrab({ file, log = () => {}, timeoutMs = TIMEOUT_MS, spawnFn = spawn, args = [] }) {
  let child = null, buf = "", seq = 0, waiting = null, closed = false, crashes = [];
  const activating = new Map();
  const settle = (result) => { const w = waiting; waiting = null; if (w) { clearTimeout(w.timer); w.resolve(result); } };
  const drop = (c, reason) => { if (child !== c) return; child = null; buf = ""; settle({ ok: false, reason }); for (const done of [...activating.values()]) done(null); };

  function start() {
    if (child || closed) return child;
    crashes = crashes.filter((t) => Date.now() - t < 60000);
    if (crashes.length >= 5 || !fs.existsSync(file)) return null;
    let c;
    try { c = spawnFn(file, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] }); } catch (err) { log("WARN", `启动失败 ${err.code || err.message}`); return null; }
    child = c;
    const gone = (why) => { if (child === c && !closed) { crashes.push(Date.now()); log("WARN", `取词程序退出 ${why}`); } drop(c, "crashed"); };
    c.on("error", (err) => gone(err.code || "error"));
    c.on("exit", (code) => gone(code));
    c.stdin.on("error", () => {});
    c.stdout.setEncoding("utf8");
    c.stdout.on("data", (d) => {
      if (child !== c) return;
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0;) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m = null;
        try { m = JSON.parse(line); } catch { /* 非法应答：等超时 */ }
        if (m && activating.has(m.id)) { activating.get(m.id)(m.ok === true); continue; }
        if (!m || !waiting || m.id !== waiting.id) continue;
        log("INFO", `取词 ok=${!!m.ok} via=${String(m.via || "-")} reason=${String(m.reason || "-")} ms=${Number(m.ms) || 0}`);
        settle(m);
      }
      if (buf.length > MAX_LINE) { c.kill(); drop(c, "bad-output"); }
    });
    return c;
  }

  /** 后一次请求取代前一次：前一次立即以 superseded 结束 */
  function grab({ allowCopy = true } = {}) {
    settle({ ok: false, reason: "superseded" });
    const c = start();
    if (!c) return Promise.resolve({ ok: false, reason: "unavailable" });
    return new Promise((resolve) => {
      const id = ++seq;
      waiting = { id, resolve, timer: setTimeout(() => { log("WARN", "取词超时，重启取词程序"); c.kill(); drop(c, "timeout"); start(); }, timeoutMs) };
      c.stdin.write(`${JSON.stringify({ id, op: "grab", allowCopy })}\n`);
    });
  }

  /** activate＝把窗口切到系统前台，返回是否真的成功；front＝只问是否在前台。程序不可用或没应答时返回 null */
  function ask(op, hwnd) {
    const c = start();
    if (!c) return Promise.resolve(null);
    return new Promise((resolve) => {
      const id = ++seq;
      const done = (ok) => { clearTimeout(t); activating.delete(id); resolve(ok); };
      const t = setTimeout(() => done(null), 400);
      activating.set(id, done);
      c.stdin.write(`${JSON.stringify({ id, op, hwnd })}\n`);
    });
  }

  function stop() {
    closed = true;
    settle({ ok: false, reason: "closed" });
    const c = child;
    child = null;
    c?.stdin.end(); // 程序读到输入结束即自行退出
  }
  return { start, grab, activate: (hwnd) => ask("activate", hwnd), isFront: (hwnd) => ask("front", hwnd), stop, available: () => fs.existsSync(file) };
}

module.exports = { createTextGrab, exePath };
