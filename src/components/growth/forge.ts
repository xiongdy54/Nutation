// v49.300 / D473：材质勋章的光照。浮雕（relief.ts）加材质（materials.ts），在同一间「摄影棚」里打光：
// 一盏左上方的柔光箱、一条侧灯、一块黑旗，逐像素算反射、投影与遮蔽。全部勋章共用一个 WebGL2 画布，画完拷到各自的 canvas。
import { MATERIALS, type Material, type MaterialId } from "./materials";
import type { Inlay } from "./inlay";
import { N, type Field } from "./relief";

const VERT = "#version 300 es\nin vec2 v; out vec2 q; void main() { q = v; gl_Position = vec4(v, 0., 1.); }";
const HEAD = `#version 300 es
precision highp float; precision highp int;
in vec2 q; out vec4 o;
uniform sampler2D tA, tB, tH; uniform vec3 cA, cB, cC, dA, dB, dC; uniform vec3 uL, uForm; uniform float uSeed, uVar, uPx, uTame;
struct I { float edge, sd, td, up, on, rim, cav; int kind; float ang, far; };
struct S { vec3 alb; float metal, rough; vec2 ani; float coat, sss, film, phase, wide; vec3 under; float sheen, clear; vec3 glow; };
float i_sd, i_td, i_edge;
float hash(vec2 p) { vec3 a = fract(vec3(p.xyx) * .1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
vec2 hash2(vec2 p) { vec3 a = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); a += dot(a, a.yzx + 33.33); return fract((a.xx + a.yz) * a.zy); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = rot(.6) * p * 2.03 + 11.; a *= .5; } return v; }
float cellDist(vec2 p) { vec2 i = floor(p), f = fract(p); float d = 9.; for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y); d = min(d, length(g + hash2(i + g) - f)); } return d; }
float edgeCell(vec2 p) { vec2 i = floor(p), f = fract(p), mr = vec2(0.); float d = 9.; for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), r = g + hash2(i + g) - f; float l = dot(r, r); if (l < d) { d = l; mr = r; } }
  d = 9.; for (int y = -2; y < 3; y++) for (int x = -2; x < 3; x++) { vec2 g = vec2(x, y), r = g + hash2(i + g) - f; if (dot(mr - r, mr - r) > 1e-4) d = min(d, dot(.5 * (mr + r), normalize(r - mr))); } return d; }
/* 最近的一格：xy 是编号，zw 是从格心指来的向量 */
vec4 cell(vec2 p) { vec2 i = floor(p), f = fract(p); vec4 v = vec4(0.); float d = 9.; for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), r = f - g - hash2(i + g); float l = dot(r, r); if (l < d) { d = l; v = vec4(i + g, r); } } return v; }
vec3 irid(float x) { return .5 + .5 * cos(6.2832 * (x + vec3(0., .33, .67))); }
/* 图形随底材变形：jag 折裂，ooze 漂移 */
float lin(vec2 p) { vec2 i = floor(p), f = fract(p); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
vec2 jag(vec2 p, float k, float a) { return a * (vec2(lin(p * k + uSeed), lin(p * k + uSeed + 19.)) - .5); }
vec2 ooze(vec2 p, float k, float a) { return a * (vec2(noise(p * k + uSeed), noise(p * k + uSeed + 19.)) - .5); }
float bump(float d, float w) { d = clamp(d / w, 0., 1.); return sqrt(d * (2. - d)); }
// 三次样条取样：放大后仍是光滑曲面，镜面上看不出格子
vec4 cubic(sampler2D t, vec2 u) { float n = float(${N}); u = u * n - .5; vec2 f = fract(u); u -= f; vec2 g = 1. - f, w0 = g * g * g / 6., w1 = (4. + f * f * (3. * f - 6.)) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3, a = w0 + w1, b = w2 + w3, x = (u - .5 + w1 / a) / n, y = (u + 1.5 + w3 / b) / n;
  return mix(mix(texture(t, y), texture(t, vec2(x.x, y.y)), a.x), mix(texture(t, vec2(y.x, x.y)), texture(t, x), a.x), a.y); }
I info(vec2 p) {
  vec2 u = p + uTame * (BEND); vec4 a = cubic(tA, u / 200.), b = cubic(tB, u / 200.); a.x = cubic(tA, p / 200.).x; ivec2 t = ivec2(u / 200. * float(${N})); vec4 bn = texelFetch(tB, clamp(t, ivec2(0), ivec2(${N - 1})), 0);
  I i; i.edge = a.x; i.sd = a.z; i.td = b.x; i.kind = b.x > 0. ? int(bn.y + .5) : 0; i.ang = bn.w; i.far = a.w;
  float th = bump(b.x, 2.6) * (i.kind == 3 ? 1. + 4. * bump(b.x, 14.) : i.kind == 4 ? .8 : i.kind == 2 ? 1.5 : 1.9);
  float k = clamp(a.z / max(a.y, .2), 0., 1.); i.up = max(a.y * sqrt(k * (2. - k) + 1e-5) * smoothstep(0., .16, k) * b.z, th); float w = .55; i.on = smoothstep(-w, w, max(a.z, b.x)); i.rim = RIM > 0. ? smoothstep(RIM + .5, RIM - .5, a.x) : 0.; i.cav = exp(-max(0., -max(a.z, b.x)) * .55) * (1. - i.on);
  i_sd = i.sd; i_td = i.td; i_edge = i.edge; return i;
}
`;
/** 第一步：只算高度。R 大形，G 加上材质的细微起伏 */
const LIFT = `
float macro(vec2 p, I i) { vec2 c = (p - 100.) / 100.; return DOME * uForm.x * (1. - dot(c, c)) + BEVEL * .8 * uForm.y * bump(i.edge, BEVEL * uForm.y) + (RIM > 0. ? RIMH * smoothstep(RIM + 1.1, RIM - 1.1, i.edge) : 0.) + REL * uForm.z * i.up; }
void main() { vec2 p = vec2(q.x, -q.y) * 100. + 100.; I i = info(p); float h = macro(p, i); o = vec4(h, h + micro(p, i), 0., 1.); }`;
/** 第二步：按高度打光 */
const TAIL = `
ivec2 px(vec2 p) { return clamp(ivec2(vec2(p.x, 200. - p.y) / uPx), ivec2(0), textureSize(tH, 0) - 1); }
float gWide = 0.;
float plain(vec2 p) { vec2 t = texelFetch(tH, px(p), 0).rg; return mix(t.r, t.g, gWide); }
vec3 nrm(bool fine) { ivec2 c = ivec2(gl_FragCoord.xy); vec2 g = vec2(0.); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec4 t = texelFetch(tH, clamp(c + ivec2(x, y), ivec2(0), textureSize(tH, 0) - 1), 0); float h = fine ? t.g : t.r; g += h * vec2(float(x) * (y == 0 ? 2. : 1.), float(y) * (x == 0 ? 2. : 1.)); } g /= -8. * uPx; return normalize(vec3(g * min(1., 2.6 / max(length(g), .001)), 1.)); }
float box(vec2 q, vec2 c, vec2 s, float w) { vec2 d = abs(q - c) - s; return smoothstep(w, -w, d.x) * smoothstep(w, -w, d.y); }
// 摄影棚：暗部要真的暗，亮部要真的亮，金属才像金属
vec3 env(vec3 r, float w) {
  vec2 q = rot(uL.z) * (r.xy / (1. + max(r.z, -.6)) - uL.xy * .45); w = w * 1.1 + .01;
  float v = mix(.16, .92, smoothstep(-.6 - w, .55 + w, q.y - .35 * q.x)); // 顶光漫开的天幕
  v = mix(v, .5 + .5 * q.y, .35 * smoothstep(.1, .9, w));
  v *= 1. - .93 * box(q, vec2(.135, 0.), vec2(.062, 1.4), w);               // 黑旗
  v += 2.3 * box(q, vec2(.048, 0.), vec2(.017, 1.3), w);                    // 紧贴黑旗的条灯
  v += 1.9 * box(q, vec2(-.36, .3), vec2(.15, .17), w) + .8 * box(q, vec2(.55, .1), vec2(.09, .5), w);
  v *= 1. - .8 * box(q, vec2(-.62, -.1), vec2(.09, .8), w);
  v *= 1. - .75 * smoothstep(-.42 + w, -.5 - w, q.y) * smoothstep(-.8 - w, -.62 + w, q.y); // 地平线
  return v * mix(vec3(1.04, .995, .95), vec3(.93, .98, 1.07), smoothstep(-.4, .5, q.x));
}
vec3 film(float x) { return .5 + .5 * cos(6.2832 * (x + vec3(0., .33, .67))); }
vec3 tone(vec3 x) { x *= .92; return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main() {
  vec2 p = vec2(q.x, -q.y) * 100. + 100.; I i = info(p); float alpha = smoothstep(-uPx * .6, uPx * .6, i.edge); if (alpha <= 0.) { o = vec4(0.); return; }
  S s; s.alb = cA; s.metal = 0.; s.rough = .5; s.ani = vec2(0.); s.coat = 0.; s.sss = 0.; s.film = 0.; s.phase = 0.; s.wide = 0.; s.under = vec3(0.); s.sheen = 0.; s.clear = 0.; s.glow = vec3(0.);
  mat(p, i, s); gWide = s.wide;
  vec3 n0 = nrm(false), n = normalize(nrm(true) + s.under), V = normalize(vec3(-(p.x - 100.) * .0036, (p.y - 100.) * .0036, 1.));
  vec3 L = normalize(vec3(-.5 + uL.x, .62 + uL.y, .72)); float h = plain(p), sh = 1.;
  for (int k = 1; k < 15; k++) { float t = float(k) * .85; vec2 a = p + vec2(L.x, -L.y) * t; sh = min(sh, 1. - smoothstep(0., .9 + t * .13, plain(a) - h - t * L.z * .95)); }
  float ao = 1.; for (int k = 0; k < 8; k++) { float a = float(k) * .785; for (int j = 1; j < 3; j++) { float r = float(j * j) * 1.7; ao -= .045 * clamp((plain(p + vec2(cos(a), sin(a)) * r) - h) / r, 0., 1.6); } }
  ao = clamp(ao, .15, 1.);
  float nl = dot(n, L), wrap = mix(max(nl, 0.), pow(clamp((nl + .55) / 1.55, 0., 1.), 1.3), s.sss), nv = max(dot(n, V), .02);
  vec3 bleed = mix(vec3(sh), pow(vec3(mix(.35, 1., sh)), vec3(1.) - .65 * s.alb / max(max(s.alb.r, s.alb.g), max(s.alb.b, .01))), s.sss);
  vec3 dif = s.alb * (wrap * bleed * .86 + (.25 + .14 * n.y) * mix(ao, 1., s.sss * .35)); // 透光材质的影子带着自身的颜色
  dif += s.alb * s.sss * .3 * exp(-i.edge * .13) + s.alb * s.sss * .12 * (1. - nv);
  dif += s.alb * s.sheen * (.08 + 1.5 * pow(1. - nv, 1.4)) * mix(.4, 1., sh); // 绒面：侧着看才亮
  float solid = 1. - s.clear;
  if (s.clear > 0.) { float t = env(normalize(vec3(-n.xy * 2.4, 1.)), .22).g; dif = mix(dif, s.alb * (.35 + .85 * t), s.clear); solid = clamp(solid + s.clear * .75 * smoothstep(.12, .8, 1. - n.z), 0., 1.); } // 透明体：边缘与斜面折弯背后的光
  vec3 F0 = mix(vec3(.045), s.alb, s.metal), spec = vec3(0.); vec3 g = vec3(s.ani.x, -s.ani.y, 0.), across = vec3(g.y, -g.x, 0.); float al = length(s.ani);
  for (int k = 0; k < 13; k++) { float x = (float(k) - 6.) / 6.; vec3 m = al > .001 ? normalize(n + across / al * x * al * 1.15) : n; float wt = al > .001 ? exp(-x * x * 2.4) / 6.55 : 1.; spec += wt * env(reflect(-V, m), s.rough); if (al <= .001) break; }
  float lip = smoothstep(-.1, 2.2, i.edge); vec3 F = F0 + (1. - F0) * mix(lip, 1., s.metal) * pow(1. - nv, 5.) * (1. - s.rough * .7); vec3 H = normalize(L + V); float a2 = pow(max(s.rough, .05), 4.) + .0006, nh = max(dot(n, H), 0.), D = a2 / (3.1416 * pow(nh * nh * (a2 - 1.) + 1., 2.));
  spec = spec * F * mix(1., ao * mix(.55, 1., sh), .85) + F * min(D, 14.) * .16 * sh * max(nl, 0.);
  if (s.film > 0.) { vec3 ir = film(nv * 1.5 + s.phase + dot(n.xy, vec2(.9, .5)) + dot(uL.xy, vec2(.6, .4))); dif = mix(dif, dif * (.55 + .8 * ir), s.film * .62); spec += ir * env(reflect(-V, n), .3) * .16 * s.film; }
  vec3 col = dif * (1. - s.metal) + spec + s.glow, body = col - spec;
  s.coat *= lip; if (s.coat > 0.) { vec3 r = reflect(-V, n0); float f = .04 + .96 * pow(1. - max(dot(n0, V), 0.), 5.), nh2 = max(dot(n0, H), 0.); col = col * (1. - f * s.coat) + s.coat * f * env(r, .02) * mix(.6, 1., ao) + s.coat * .045 * min(.0009 / (3.1416 * pow(nh2 * nh2 * (.0009 - 1.) + 1., 2.)), 30.) * sh; }
  if (s.clear > 0.) solid = clamp(solid + dot(max(col - body, 0.), vec3(.5)), 0., 1.);
  alpha *= solid; col = pow(tone(col), vec3(1. / 2.2)); col += (hash(gl_FragCoord.xy) - .5) / 255.;
  o = vec4(col * alpha, alpha);
}`;

/** 由种子定下的一串随机数：同一枚勋章每次都一样 */
const dice = (seed: number) => (k: number) => { const v = Math.sin(((seed % 9973) + 1) * 12.9898 * k + k * 78.233) * 43758.5453; return v - Math.floor(v); };
export const setOf = (id: MaterialId, seed: number) => Math.floor(dice(seed)(1) * MATERIALS[id].sets.length);
type Triple = [number, number, number];
function linear([L, c, h]: Triple): Triple {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.max(0, v)) as Triple;
}

interface Bench { gl: WebGL2RenderingContext; cv: HTMLCanvasElement; made: Map<string, WebGLProgram>; fine: Set<string>; frame: WebGLFramebuffer; high: WebGLTexture; tex: [WebGLTexture, WebGLTexture]; held: Field | null }
let bench: Bench | null | undefined;
function open(): Bench | null {
  if (bench !== undefined) return bench;
  const cv = document.createElement("canvas"), gl = cv.getContext("webgl2", { premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) return (bench = null);
  cv.addEventListener("webglcontextlost", () => { bench = undefined; });
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const [t0, t1, high] = [0, 1, 2].map((u) => { const t = gl.createTexture() as WebGLTexture; gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t); const smooth = u < 2 ? gl.LINEAR : gl.NEAREST; for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, smooth], [gl.TEXTURE_MAG_FILTER, smooth], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; });
  const frame = gl.createFramebuffer() as WebGLFramebuffer; gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, high, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); cv.width = cv.height = 0;
  return (bench = { gl, cv, made: new Map(), fine: new Set(), frame, high, tex: [t0, t1], held: null });
}
/** 镶嵌：底与图案各用一种材质。两段 GLSL 里的函数各自改名，互不相撞 */
function alias(glsl: string, tag: string): string {
  const names = new Set([...glsl.matchAll(/(?:float|vec[234]|void)\s+(\w+)\s*\((?:vec2|float|int|I) /g)].map((m) => m[1]));
  for (const m of glsl.matchAll(/const \w+ (\w+) =/g)) names.add(m[1]);
  return [...names].reduce((s, k) => s.replace(new RegExp(`(?<![.\\w])${k}\\b`, "g"), `${k}_${tag}`), glsl);
}
const SET = `
I bare(I i) { i.on = 0.; i.kind = 0; i.up = 0.; return i; }
float micro(vec2 p, I i) { return mix(micro_0(p, bare(i)), micro_1(p, i), i.on); }
void mat(vec2 p, I i, inout S s) { S a = s, b = s; mat_0(p, bare(i), a); I j = i; j.on = 1.; j.rim = 0.; mat_1(p, j, b); float k = i.on;
  s.alb = mix(a.alb, b.alb, k); s.metal = mix(a.metal, b.metal, k); s.rough = mix(a.rough, b.rough, k); s.ani = mix(a.ani, b.ani, k); s.coat = mix(a.coat, b.coat, k); s.sss = mix(a.sss, b.sss, k); s.film = mix(a.film, b.film, k); s.phase = mix(a.phase, b.phase, k); s.under = mix(a.under, b.under, k); s.sheen = mix(a.sheen, b.sheen, k); s.clear = mix(a.clear, b.clear, k); s.glow = mix(a.glow, b.glow, k); }`;
/** 先只发起编译；真正用到时才取结果，中间由浏览器在后台编 */
function program(b: Bench, id: MaterialId, inlay: MaterialId | undefined, lift: boolean, check = true): WebGLProgram {
  const { gl } = b, key = `${id}+${inlay ?? ""}:${lift}`;
  let p = b.made.get(key);
  if (!p) {
    const m: Material = MATERIALS[id], n = (v: number | undefined, d: number) => (v ?? d).toFixed(3), q = gl.createProgram() as WebGLProgram;
    const defs = `#define DOME ${n(m.form.dome, 8)}\n#define BEVEL ${n(m.form.bevel, 4)}\n#define RIM ${n(m.form.rim, 0)}\n#define RIMH ${n(m.form.rimH, 0)}\n#define BEND ${m.form.bend ?? "vec2(0.)"}\n#define REL ${n(inlay ? Math.max(0.55, Math.abs(MATERIALS[inlay].form.rel ?? 1)) : m.form.rel, 1)}\n`, skin = inlay ? alias(m.glsl, "0") + alias(MATERIALS[inlay].glsl, "1").replace(/\bc([ABC])\b/g, "d$1") + SET : m.glsl;
    for (const [k, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, HEAD.replace("precision highp float;", `precision highp float;\n${defs}`) + skin + (lift ? LIFT : TAIL)]] as [number, string][]) { const s = gl.createShader(k) as WebGLShader; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(q, s); }
    gl.bindAttribLocation(q, 0, "v"); gl.linkProgram(q); b.made.set(key, (p = q));
  }
  if (check && !b.fine.has(key)) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`forge ${key}: ${(gl.getAttachedShaders(p) ?? []).map((s) => gl.getShaderInfoLog(s)).join("")}`);
    b.fine.add(key);
  }
  return p;
}
/** 等这种材质编译好；最多等三秒，之后照常画 */
export async function ready(id: MaterialId, inlay?: MaterialId): Promise<void> {
  const b = open(), ext = b?.gl.getExtension("KHR_parallel_shader_compile");
  if (!b) return;
  const ps = [program(b, id, inlay, true, false), program(b, id, inlay, false, false)];
  for (let i = 0; ext && i < 180 && !ps.every((p) => b.gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR)); i++) await new Promise((ok) => setTimeout(ok, 16));
}

export const canForge = () => open() !== null;
export interface Cast { id: MaterialId; inlay?: Inlay; field: Field; seed: number }
/** 画一枚：px 是目标边长（物理像素），light 是灯的偏移，指针移动时跟着变 */
export function forge(out: HTMLCanvasElement, { id, inlay, field, seed }: Cast, px: number, light: [number, number] = [0, 0]): boolean {
  const b = open();
  if (!b) return false;
  const { gl, cv } = b, S = Math.min(1024, px * 2), rnd = dice(seed);
  if (cv.width !== S) { cv.width = cv.height = S; gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, b.high); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, S, S, 0, gl.RG, gl.FLOAT, null); }
  gl.viewport(0, 0, S, S);
  if (b.held !== field) {
    [field.a, field.b].forEach((d, u) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, b.tex[u]); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N, N, 0, gl.RGBA, gl.FLOAT, d); });
    b.held = field;
  }
  const set = MATERIALS[id].sets[setOf(id, seed)], own = id === "makie", dh = own ? 0 : (rnd(2) - 0.5) * 20, dc = own ? 1 : 0.82 + 0.22 * rnd(8), near = (k: number, amp: number) => (own ? 1 : 1 + (rnd(k) - 0.5) * amp);
  const shift = ([L, c, h]: Triple): Triple => linear([L, c * dc, h + dh]), put = inlay && MATERIALS[inlay.id].sets[inlay.set];
  for (const lift of [true, false]) {
    const p = program(b, id, inlay?.id, lift), at = (k: string) => gl.getUniformLocation(p, k);
    gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, lift ? b.frame : null);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, lift ? null : b.high);
    gl.uniform1i(at("tA"), 0); gl.uniform1i(at("tB"), 1); gl.uniform1i(at("tH"), 2);
    (["cA", "cB", "cC"] as const).forEach((k, i) => { gl.uniform3fv(at(k), shift(set[i])); if (put) gl.uniform3fv(at(["dA", "dB", "dC"][i]), linear(put[i])); });
    gl.uniform3f(at("uForm"), near(9, 0.7), near(10, 0.5), near(11, 0.4));
    gl.uniform3f(at("uL"), light[0] + (rnd(3) - 0.5) * 0.3, light[1] + (rnd(4) - 0.5) * 0.2, (rnd(7) - 0.5) * 1.1);
    gl.uniform1f(at("uSeed"), rnd(5) * 40); gl.uniform1f(at("uVar"), rnd(6)); gl.uniform1f(at("uPx"), 200 / S); gl.uniform1f(at("uTame"), field.num ? 0.4 : 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  if (out.width !== px || out.height !== px) out.width = out.height = px;
  const c = out.getContext("2d") as CanvasRenderingContext2D;
  c.clearRect(0, 0, px, px); c.imageSmoothingQuality = "high"; c.drawImage(cv, 0, 0, px, px);
  return true;
}
