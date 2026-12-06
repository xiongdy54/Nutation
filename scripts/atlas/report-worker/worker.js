// 全谱纠错上报 · Cloudflare Worker（可选通道，对应客户端设置 atlasReportUrl）。
// POST /        只接受白名单字段 {atlasId, kind, note(≤500), atlasBuiltAt, client}；按 IP 每天 20 条限流；写入 D1。
// POST /confirm 匿名汇总确认（D325，客户端默认关闭）：白名单 {a, b, type, device, atlasBuiltAt}；
//               按 IP 与设备各每天 200 条限流；写入 confirmations（同一 a+b+type+device 只留一行）。
const KINDS = new Set(["name", "gloss", "parent", "relation", "duplicate", "other"]);
const DAILY_LIMIT = 20;
const NOTE_MAX = 500;
const KEYS = new Set(["atlasId", "kind", "note", "atlasBuiltAt", "client"]);

// D325 /confirm：匿名汇总确认。只接受 {a, b, type, device, atlasBuiltAt}，按 IP 与设备各每天 200 条限流。
const CONFIRM_TYPES = new Set([
  "prerequisite", "part_of", "related_to", "contrasts_with", "example_of",
  "application_of", "generalization_of", "specialization_of", "analogous_to"
]);
const CONFIRM_KEYS = new Set(["a", "b", "type", "device", "atlasBuiltAt"]);
const QID = /^Q[1-9][0-9]{0,11}$/;
// UUID-like：标准 36 字符（带连字符）或 32 位无连字符的十六进制串；上限 40 字符。
const DEVICE_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const CONFIRM_DAILY_IP = 200;
const CONFIRM_DAILY_DEVICE = 200;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export function validateConfirm(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  for (const k of Object.keys(body)) if (!CONFIRM_KEYS.has(k)) return null; // 多余字段一律拒绝
  if (typeof body.a !== "string" || !QID.test(body.a)) return null;
  if (typeof body.b !== "string" || !QID.test(body.b)) return null;
  if (body.a === body.b) return null;
  if (typeof body.type !== "string" || !CONFIRM_TYPES.has(body.type)) return null;
  if (typeof body.device !== "string" || body.device.length === 0 || body.device.length > 40 || !DEVICE_RE.test(body.device)) return null;
  const built = body.atlasBuiltAt == null ? null : body.atlasBuiltAt;
  if (built !== null && !Number.isFinite(built)) return null;
  return { a: body.a, b: body.b, type: body.type, device: body.device, atlasBuiltAt: built };
}

// 限流沿用 report 的 (key, day) 计数模式；rate.ip 列在这里当通用 key 用，
// 前缀 c:ip: / c:dev: 让 /confirm 的计数与 report 的每 IP 计数互不影响。
async function bumpRate(env, key, day) {
  await env.DB.prepare(
    "INSERT INTO rate (ip, day, n) VALUES (?1, ?2, 1) ON CONFLICT(ip, day) DO UPDATE SET n = n + 1"
  ).bind(key, day).run();
  const row = await env.DB.prepare("SELECT n FROM rate WHERE ip = ?1 AND day = ?2").bind(key, day).first();
  return row ? row.n : 1;
}

async function handleConfirm(request, env) {
  if (request.method !== "POST") return json({ error: "method" }, 405);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "json" }, 400);
  }
  const c = validateConfirm(body);
  if (!c) return json({ error: "invalid" }, 400);

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  const ipN = await bumpRate(env, "c:ip:" + ip, day);
  const devN = await bumpRate(env, "c:dev:" + c.device, day);
  if (ipN > CONFIRM_DAILY_IP || devN > CONFIRM_DAILY_DEVICE) return json({ error: "rate" }, 429);

  await env.DB.prepare(
    "INSERT OR IGNORE INTO confirmations (a, b, type, device, atlas_built_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
  ).bind(c.a, c.b, c.type, c.device, c.atlasBuiltAt, Date.now()).run();
  return json({ ok: true });
}

export function validate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  for (const k of Object.keys(body)) if (!KEYS.has(k)) return null; // 多余字段一律拒绝
  if (typeof body.atlasId !== "string" || !/^Q[1-9][0-9]{0,11}$/.test(body.atlasId)) return null;
  if (typeof body.kind !== "string" || !KINDS.has(body.kind)) return null;
  const note = body.note == null ? "" : body.note;
  if (typeof note !== "string" || note.length > NOTE_MAX) return null;
  const built = body.atlasBuiltAt == null ? null : body.atlasBuiltAt;
  if (built !== null && !Number.isFinite(built)) return null;
  const client = body.client == null ? "" : body.client;
  if (typeof client !== "string" || client.length > 40) return null;
  return { atlasId: body.atlasId, kind: body.kind, note, atlasBuiltAt: built, client };
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/confirm") return handleConfirm(request, env);
    // 以下是原有的纠错上报通道（行为不变）。
    if (request.method !== "POST") return json({ error: "method" }, 405);
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "json" }, 400);
    }
    const rep = validate(body);
    if (!rep) return json({ error: "invalid" }, 400);

    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    const day = new Date().toISOString().slice(0, 10);
    // 限流：每个 (ip, day) 一行计数；原子自增后判断
    await env.DB.prepare(
      "INSERT INTO rate (ip, day, n) VALUES (?1, ?2, 1) ON CONFLICT(ip, day) DO UPDATE SET n = n + 1"
    ).bind(ip, day).run();
    const row = await env.DB.prepare("SELECT n FROM rate WHERE ip = ?1 AND day = ?2").bind(ip, day).first();
    if (row && row.n > DAILY_LIMIT) return json({ error: "rate" }, 429);

    await env.DB.prepare(
      "INSERT INTO reports (atlas_id, kind, note, atlas_built_at, client, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
    ).bind(rep.atlasId, rep.kind, rep.note, rep.atlasBuiltAt, rep.client, Date.now()).run();
    return json({ ok: true });
  }
};
