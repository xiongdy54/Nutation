// D464：主进程的 fetch。Electron 的 net.fetch 遇到 redirect:"manual" 的跳转会直接报错，拿不到目标地址；
// 这类请求改走 net.request，把跳转作为普通的 3xx 响应交给调用方逐跳核对。其余请求原样交给 net.fetch。
"use strict";

function createNetFetch(net) {
  return function netFetch(url, init = {}) {
    if (init.redirect !== "manual" || (init.method && init.method !== "GET")) return net.fetch(url, init);
    const { signal, headers = {} } = init;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const req = net.request({ url: String(url), redirect: "manual", credentials: "omit", useSessionCookies: false });
      let body = null, over = false;
      const end = () => { over = true; signal?.removeEventListener("abort", onAbort); };
      const fail = (err) => { if (over) return; end(); body?.error(err); reject(err); };
      const onAbort = () => { fail(signal.reason); req.abort(); };
      signal?.addEventListener("abort", onAbort, { once: true });
      for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
      req.on("redirect", (status, _method, location) => {
        if (over) return;
        end();
        resolve(new Response(null, { status, headers: { location } }));
        req.abort();
      });
      req.on("response", (res) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) { try { h.set(k, Array.isArray(v) ? v.join(", ") : String(v)); } catch { /* 不合规的响应头不影响读取 */ } }
        const stream = new ReadableStream({ start(c) { body = c; }, cancel() { if (!over) { end(); req.abort(); } } });
        res.on("data", (chunk) => { if (!over) body.enqueue(new Uint8Array(chunk)); });
        res.on("end", () => { if (!over) { end(); body.close(); } });
        res.on("error", fail);
        res.on("aborted", () => fail(new Error("连接中断")));
        const empty = [204, 205, 304].includes(res.statusCode);
        resolve(new Response(empty ? null : stream, { status: res.statusCode, headers: h }));
      });
      req.on("error", fail);
      req.end();
    });
  };
}

module.exports = { createNetFetch };
