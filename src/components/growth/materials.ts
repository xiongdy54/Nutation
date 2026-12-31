// v49.300 / D473：材质。每种材质只回答三件事：表面的细微起伏、颜色、怎样反光；光照本身在 forge.ts。
// 配色是逐种挑过的，种子只在其中选一套并略微偏移，不在整个色环上乱取。颜色写作 oklch 的 [明度, 彩度, 色相]。
import { CLOTH } from "./materialsCloth";
import { GLASS } from "./materialsGlass";
import { PLAY } from "./materialsPlay";
import { WILD } from "./materialsWild";

type C = [number, number, number];
export interface Material {
  /** 每套配色三色：a 底、b 浮雕、c 点睛 */
  sets: [C, C, C][];
  /** 拱起、边缘圆角宽、镶边宽、镶边高、浮雕高（负数为凹刻） */
  form: { dome?: number; bevel?: number; rim?: number; rimH?: number; rel?: number; /** 图形轮廓跟着底材走的偏移（GLSL vec2 表达式）：干裂的底让茎折裂，流动的底让茎漂移 */ bend?: string };
  /** GLSL：float micro(vec2 p, I i) 与 void mat(vec2 p, I i, inout S s) */
  glsl: string;
}
const flat = "float micro(vec2 p, I i) { return 0.; }";

const CORE = {
  // 精制币：镜面底、喷砂浮雕
  proof: {
    sets: [[[0.9, 0.006, 250], [0.93, 0.004, 250], [0.95, 0.004, 250]], [[0.8, 0.012, 265], [0.92, 0.006, 260], [0.95, 0.004, 250]], [[0.84, 0.03, 20], [0.93, 0.014, 25], [0.96, 0.008, 25]]],
    form: { dome: 9, bevel: 3.4, rim: 7, rimH: 2, rel: 1.15 },
    glsl: `float micro(vec2 p, I i) { return i.on * .05 * noise(p * 7.); }
    void mat(vec2 p, I i, inout S s) { s.metal = 1.; s.alb = mix(cA, cB, i.on); s.rough = mix(.015, .3, i.on); s.rough = mix(s.rough, .05, i.rim); }`
  },
  // 镜面铬：整块抛光，边缘与茎像液态金属
  chrome: {
    sets: [[[0.94, 0.004, 250], [0.96, 0.002, 250], [0.97, 0.002, 250]], [[0.8, 0.02, 262], [0.95, 0.006, 262], [0.97, 0.002, 250]], [[0.88, 0.035, 5], [0.96, 0.012, 5], [0.97, 0.002, 250]]],
    form: { dome: 15, bevel: 9, rel: 1.3 },
    glsl: `float micro(vec2 p, I i) { return .9 * noise(p * .022 + uSeed) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { s.metal = 1.; s.alb = mix(cA, cB, i.on); s.rough = .012; }`
  },
  // 火彩钛：细拉丝，热处理出的蓝紫渐次过渡
  titanium: {
    sets: [[[0.62, 0.1, 250], [0.9, 0.012, 250], [0.95, 0.01, 250]], [[0.56, 0.12, 292], [0.9, 0.014, 290], [0.95, 0.01, 290]], [[0.66, 0.09, 205], [0.9, 0.012, 210], [0.95, 0.01, 210]], [[0.68, 0.01, 250], [0.93, 0.005, 250], [0.95, 0.01, 250]]],
    form: { dome: 7, bevel: 3.6, rim: 0, rel: 1.05 },
    glsl: `vec2 grain(vec2 p) { vec2 c = vec2(100.) + 26. * (hash2(vec2(uSeed, 3.)) - .5); return uVar > .45 ? normalize(vec2(-(p.y - c.y), p.x - c.x) + 1e-3) : vec2(cos(uVar * 7.), sin(uVar * 7.)); }
    float scratch(vec2 p) { vec2 g = grain(p); vec2 c = vec2(100.) + 26. * (hash2(vec2(uSeed, 3.)) - .5); float q = uVar > .45 ? length(p - c) : dot(p, vec2(-g.y, g.x)), l = uVar > .45 ? atan(p.y - c.y, p.x - c.x) * 9. : dot(p, g) * .06; return noise(vec2(q * 5.5, l)) * .55 + noise(vec2(q * 13., l * 1.7)) * .45; }
    float micro(vec2 p, I i) { return .055 * scratch(p) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { s.metal = 1.; float k = scratch(p); vec3 heat = mix(cA, cA.zxy * vec3(1., .8, 1.1), .5 * smoothstep(.2, 1., fbm(p * .011 + uSeed)));
      s.alb = mix(heat * (.82 + .36 * k), cB, i.on); s.rough = mix(.13, .05, i.on); s.ani = grain(p) * (1. - i.on) * .5; }`
  },
  // 大马士革钢：反复折叠锻打的水纹，酸蚀出深浅
  damascus: {
    sets: [[[0.42, 0.012, 255], [0.9, 0.006, 250], [0.93, 0.005, 250]], [[0.36, 0.03, 262], [0.88, 0.012, 255], [0.93, 0.005, 250]], [[0.4, 0.02, 320], [0.9, 0.01, 320], [0.93, 0.005, 250]]],
    form: { dome: 8, bevel: 4.5, rel: 1.1 },
    glsl: `float fold(vec2 p) { p = rot(uVar * 3.) * p; vec2 q = p * vec2(.009, .015) + uSeed; q += .5 * vec2(noise(q * 1.7), noise(q * 1.7 + 7.)); float v = noise(q * 1.6) * 15. + noise(q * 4.3) * 2.6 + p.y * .06; return smoothstep(.06, .4, abs(fract(v) - .5) + .1 * (noise(p * vec2(.25, 1.3)) - .5)); }
    float micro(vec2 p, I i) { return .1 * fold(p) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { s.metal = 1.; float k = fold(p); s.alb = mix(mix(cA, cB * .62, k) * (1. - .6 * exp(i.far * .28)), cB, i.on); s.rough = mix(mix(.42, .2, k), .03, i.on); }`
  },
  // 铜绿：凹处积着绿锈，凸处被摩挲得发亮
  verdigris: {
    sets: [[[0.5, 0.062, 180], [0.5, 0.045, 45], [0.66, 0.06, 178]], [[0.46, 0.055, 205], [0.46, 0.04, 40], [0.64, 0.055, 200]], [[0.42, 0.045, 162], [0.44, 0.04, 45], [0.6, 0.055, 165]]],
    form: { bend: "ooze(p, .3, 1.3)", dome: 7, bevel: 5, rim: 6, rimH: 1.6, rel: 1.25 },
    glsl: `float rust(vec2 p) { return fbm(p * .055 + uSeed) * .65 + fbm(p * .24 + uSeed) * .35; }
    float micro(vec2 p, I i) { return .5 * rust(p) * (1. - .8 * i.on) + .1 * noise(p * 2.4); }
    void mat(vec2 p, I i, inout S s) { float worn = clamp(i.on * smoothstep(.2, 1.5, i.up) + i.rim * .8, 0., 1.), r = smoothstep(.22, .74, rust(p) + .35 * i.cav); r = clamp(r * (1. - worn * .9) + (1. - worn) * .35, 0., 1.);
      vec3 pat = mix(cA * .5, cC, smoothstep(.25, .8, fbm(p * .16 + 3.))); pat = mix(pat, cC * 1.25, .35 * smoothstep(.62, .8, noise(p * 1.7))); s.alb = mix(cB, pat, r); s.metal = 1. - r; s.rough = mix(.2, .85, r); }`
  },
  // 机刻珐琅：银底车出放射纹，罩一层透亮的釉
  guilloche: {
    sets: [[[0.42, 0.14, 262], [0.95, 0.006, 250], [0.9, 0.05, 220]], [[0.46, 0.1, 172], [0.95, 0.006, 200], [0.9, 0.05, 170]], [[0.42, 0.15, 12], [0.95, 0.008, 20], [0.92, 0.04, 20]], [[0.5, 0.11, 305], [0.95, 0.008, 300], [0.93, 0.04, 320]], [[0.8, 0.045, 215], [0.96, 0.004, 220], [0.97, 0.02, 220]]],
    form: { dome: 9, bevel: 3, rim: 6.4, rimH: 1.2, rel: 1 },
    glsl: `float turned(vec2 p) { vec2 q = p - 100. ; float r = length(q), a = atan(q.y, q.x), n = 24. + floor(uVar * 5.) * 6.; float w = r + 2.4 * sin(a * n + (uVar > .5 ? r * .09 : 0.)); return .5 + .5 * sin(w * (1.15 + .5 * fract(uVar * 7.))); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { float m = max(i.on, i.rim), e = .35; vec2 g = vec2(turned(p + vec2(e, 0.)) - turned(p - vec2(e, 0.)), turned(p + vec2(0., e)) - turned(p - vec2(0., e))) / (2. * e);
      s.metal = 1.; s.alb = mix(cA, cB, m); s.rough = mix(.12, .03, m); s.under = vec3(-g.x, g.y, 0.) * .55 * (1. - m) * smoothstep(-.8, -4., i.far); s.coat = 1. - m; s.alb = mix(s.alb * mix(1.5, .75, smoothstep(0., 9., min(i.edge, -i.sd + 2.))), s.alb, m); }`
  },
  // 和田玉：温润，边缘薄处透光，内里有棉絮
  jade: {
    sets: [[[0.78, 0.055, 155], [0.86, 0.04, 148], [0.9, 0.03, 140]], [[0.58, 0.105, 160], [0.68, 0.1, 157], [0.82, 0.07, 150]], [[0.86, 0.03, 98], [0.92, 0.022, 98], [0.94, 0.02, 98]], [[0.7, 0.07, 305], [0.8, 0.05, 305], [0.88, 0.035, 305]]],
    form: { dome: 12, bevel: 12, rel: 1.05 },
    glsl: `float micro(vec2 p, I i) { return .5 * noise(p * .06); }
    void mat(vec2 p, I i, inout S s) { float c = fbm(p * .024 + uSeed + 1.3 * fbm(p * .03)), v = smoothstep(.52, .8, fbm(p * vec2(.07, .03) + uSeed)); s.alb = mix(cA, cB, .35 + .45 * i.on); s.alb *= mix(.55, 1.25, smoothstep(.25, .8, c)); s.alb = mix(s.alb, vec3(.85, .9, .84), v * .16 * (1. - .5 * i.on)); s.alb *= 1. - .35 * i.cav; s.alb *= mix(vec3(1.), normalize(cA) * 1.75, .3); s.alb *= 1. + .75 * exp(-i.edge * .11) + .35 * i.on; s.sss = 1.; s.rough = .14; s.coat = .75; }`
  },
  // 青瓷：厚釉开片，釉在凹处积得更深
  celadon: {
    sets: [[[0.64, 0.085, 178], [0.8, 0.062, 172], [0.42, 0.05, 60]], [[0.66, 0.075, 232], [0.83, 0.048, 226], [0.42, 0.04, 60]], [[0.72, 0.03, 150], [0.85, 0.022, 140], [0.45, 0.05, 50]]],
    form: { dome: 9, bevel: 8, rim: 5, rimH: 1, rel: .85 },
    glsl: `float crack(vec2 p) { vec2 q = p + 3. * vec2(noise(p * .09), noise(p * .09 + 5.)); float a = edgeCell(q * .062 + uSeed), b = edgeCell(q * .15 + uSeed + 9.); return max(1. - smoothstep(.006, .022, a), .55 * (1. - smoothstep(.006, .03, b))); }
    float micro(vec2 p, I i) { return .25 * noise(p * .07); }
    void mat(vec2 p, I i, inout S s) { float deep = i.cav * .8 + .25 * (1. - i.on); s.alb = mix(cB, cA * .93, clamp(deep, 0., 1.)); s.alb = mix(s.alb, vec3(.97, .96, .92), .5 * smoothstep(1.2, 2.6, i.up)); s.alb = mix(s.alb, cC * .8, .5 * crack(p)); s.sss = .35; s.rough = .1; s.coat = 1.; }`
  },
  // 浮雕细陶：哑光粉彩底，白色浅浮雕
  jasper: {
    sets: [[[0.72, 0.055, 250], [0.965, 0.006, 90], [0.965, 0.006, 90]], [[0.76, 0.045, 160], [0.965, 0.006, 90], [0.965, 0.006, 90]], [[0.76, 0.045, 310], [0.965, 0.006, 90], [0.965, 0.006, 90]], [[0.84, 0.045, 25], [0.97, 0.006, 90], [0.97, 0.006, 90]], [[0.36, 0.025, 265], [0.95, 0.008, 90], [0.95, 0.008, 90]]],
    form: { dome: 5, bevel: 4, rim: 5, rimH: 1.1, rel: 1.15 },
    glsl: `float micro(vec2 p, I i) { return .07 * noise(p * 3.1) + .05 * noise(p * 7.); }
    void mat(vec2 p, I i, inout S s) { float m = max(i.on, i.rim); s.alb = mix(cA, cB, m); s.sss = .3 * m; s.rough = .62; }`
  },
  // 大理石圆雕
  marble: {
    sets: [[[0.94, 0.006, 90], [0.97, 0.004, 90], [0.6, 0.012, 255]], [[0.9, 0.018, 30], [0.95, 0.01, 30], [0.6, 0.04, 20]], [[0.3, 0.012, 170], [0.9, 0.006, 120], [0.86, 0.012, 150]]],
    form: { dome: 7, bevel: 5, rim: 5, rimH: 1.4, rel: 1.3 },
    glsl: `float vein(vec2 p) { vec2 q = p * .017 + uSeed; q += .8 * vec2(fbm(q * 2.), fbm(q * 2. + 4.)); float a = abs(fbm(q * 1.4) - .5), b = abs(fbm(q * 3.1 + 8.) - .5); return pow(1. - smoothstep(0., .075, a), 2.) + .4 * pow(1. - smoothstep(0., .05, b), 2.); }
    float micro(vec2 p, I i) { return .02 * noise(p * 5.); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on); s.alb = mix(s.alb, cC, clamp(vein(p), 0., 1.) * mix(.75, .3, i.on)); s.sss = .45; s.rough = .24; s.coat = .35; }`
  },
  // 黑曜石嵌银
  obsidian: {
    sets: [[[0.17, 0.012, 280], [0.95, 0.005, 250], [0.95, 0.005, 250]], [[0.19, 0.03, 200], [0.95, 0.005, 220], [0.95, 0.005, 220]], [[0.2, 0.035, 340], [0.95, 0.008, 350], [0.95, 0.008, 350]]],
    form: { dome: 13, bevel: 10, rel: .5 },
    glsl: `float micro(vec2 p, I i) { return .5 * noise(p * .025 + uSeed); }
    void mat(vec2 p, I i, inout S s) { float sheen = pow(fbm(p * .02 + uSeed + fbm(p * .012)), 2.); s.alb = mix(cA * (1. + 2.4 * sheen), cB, i.on); s.metal = i.on; s.rough = mix(.03, .1, i.on); s.coat = 1. - i.on; }`
  },
  // 珠母贝：随角度流转的柔和虹彩
  nacre: {
    sets: [[[0.93, 0.012, 200], [0.98, 0.004, 90], [0.98, 0.004, 90]], [[0.88, 0.03, 330], [0.98, 0.006, 330], [0.98, 0.004, 90]], [[0.5, 0.05, 190], [0.95, 0.01, 190], [0.95, 0.01, 190]]],
    form: { dome: 11, bevel: 7, rel: 1 },
    glsl: `float lay(vec2 p) { return fbm(p * vec2(.016, .034) + uSeed + 1.6 * fbm(p * .013 + uSeed)); }
    float micro(vec2 p, I i) { return 3.2 * lay(p) * (1. - i.on * .8) + .1 * sin(lay(p) * 90.) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on) * .86; s.film = mix(.85, .3, i.on); s.phase = lay(p) * 2.6; s.rough = .16; s.coat = .8; s.sss = .3; }`
  },
  // 火漆：厚而软，边缘被压得溢出来
  wax: {
    sets: [[[0.4, 0.15, 25], [0.45, 0.16, 25], [0.5, 0.16, 28]], [[0.33, 0.07, 262], [0.39, 0.08, 262], [0.45, 0.08, 262]], [[0.36, 0.07, 160], [0.42, 0.075, 160], [0.48, 0.08, 160]], [[0.4, 0.09, 345], [0.46, 0.1, 345], [0.52, 0.1, 345]]],
    form: { bend: "ooze(p, .06, 2.4)", dome: 3, bevel: 9, rim: 13, rimH: 5, rel: 1.05 },
    glsl: `float micro(vec2 p, I i) { return 1.6 * noise(p * .05 + uSeed) * (1. - i.on) * (.4 + i.rim) + .05 * noise(p * 1.3); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on); s.sss = .65; s.rough = .27; s.coat = .45; }`
  },
  // 皮革压印：毛孔与压痕，边上一圈缝线
  leather: {
    sets: [[[0.42, 0.075, 45], [0.33, 0.06, 42], [0.9, 0.03, 85]], [[0.34, 0.05, 160], [0.26, 0.04, 160], [0.88, 0.03, 90]], [[0.32, 0.05, 262], [0.25, 0.04, 262], [0.88, 0.02, 90]], [[0.4, 0.09, 18], [0.31, 0.07, 18], [0.9, 0.03, 70]]],
    form: { dome: 5, bevel: 7, rel: -1.1 },
    glsl: `float seam(vec2 p, float e) { float a = atan(p.y - 100., p.x - 100.) * 15.; return smoothstep(1.15, .5, abs(e - 9.)) * smoothstep(.36, .28, abs(fract(a) - .5)); }
    float micro(vec2 p, I i) { float c = edgeCell(p * .34 + 1.5 * noise(p * .12)); return (.55 * smoothstep(0., .3, c) + .25 * noise(p * .5)) * (1. - .75 * i.on) + 1.1 * seam(p, i.edge) - .7 * smoothstep(3., 0., abs(i.edge - 9.)); }
    void mat(vec2 p, I i, inout S s) { float t = seam(p, i.edge); s.alb = mix(cA * 1.15, cB * .6, i.on) * (.82 + .36 * fbm(p * .05 + uSeed)); s.alb = mix(s.alb, cC, t); s.rough = mix(.46, .8, t); s.coat = .12 * (1. - t); }`
  },
  // 胡桃木镶嵌浅色枫木
  walnut: {
    sets: [[[0.4, 0.06, 50], [0.86, 0.05, 80], [0.6, 0.1, 40]], [[0.33, 0.04, 40], [0.82, 0.05, 75], [0.55, 0.07, 160]], [[0.56, 0.07, 60], [0.94, 0.02, 85], [0.4, 0.06, 40]]],
    form: { dome: 6, bevel: 6, rel: .32 },
    glsl: `float ring(vec2 p, float a) { p = rot(a) * (p - 100.); vec2 q = vec2(p.x * .012, p.y * .085) + uSeed; float v = q.y + 1.1 * fbm(q * vec2(1., .6)) ; return fract(v * 2.1); }
    float pore(vec2 p, float a) { p = rot(a) * (p - 100.); return smoothstep(.7, .9, noise(vec2(p.x * .16, p.y * 3.4) + uSeed)); }
    float micro(vec2 p, I i) { return -.16 * pore(p, i.on > .5 ? 1.1 : .3 + uVar); }
    void mat(vec2 p, I i, inout S s) { float a = i.on > .5 ? 1.1 : .3 + uVar, r = ring(p, a); vec3 c = mix(cA, i.kind == 1 ? cC : cB, i.on); s.alb = c * mix(1.16, .62, smoothstep(.2, 1., r) * mix(1., .4, i.on)) * (1. - .35 * pore(p, a)); s.alb *= .9 + .2 * noise(vec2(rot(a) * p) * vec2(.05, 1.6)); s.alb *= 1. - .55 * smoothstep(.7, 0., abs(max(i.sd, i.td))) ; s.rough = .34; s.coat = .4; }`
  },
  // 素压纹纸：只有凹凸，没有颜色
  emboss: {
    sets: [[[0.965, 0.006, 85], [0.97, 0.005, 85], [0.97, 0.005, 85]], [[0.93, 0.014, 235], [0.94, 0.012, 235], [0.94, 0.012, 235]], [[0.94, 0.016, 25], [0.95, 0.014, 25], [0.95, 0.014, 25]], [[0.92, 0.02, 155], [0.93, 0.018, 155], [0.93, 0.018, 155]]],
    form: { dome: 1.5, bevel: 1.2, rim: 0, rel: 1.35 },
    glsl: `float micro(vec2 p, I i) { float r = smoothstep(.8, .2, abs(i.edge - 9.)) + .7 * smoothstep(.5, .1, abs(i.edge - 12.)); return .16 * fbm(p * .55 + uSeed) + .07 * noise(p * 2.6) + .7 * r; }
    void mat(vec2 p, I i, inout S s) { s.alb = cA * 2.3 * (.975 + .04 * noise(p * vec2(.3, 1.4))); s.rough = .9; s.sss = .15; }`
  },
  // 孔雀石：一层层生长的绿纹，嵌银
  malachite: {
    sets: [[[0.42, 0.1, 162], [0.95, 0.005, 200], [0.78, 0.1, 165]], [[0.38, 0.12, 264], [0.95, 0.005, 250], [0.62, 0.11, 258]], [[0.5, 0.11, 12], [0.96, 0.006, 20], [0.86, 0.05, 20]]],
    form: { bend: "ooze(p, .055, 3.6)", dome: 10, bevel: 7, rel: .8 },
    glsl: `float band(vec2 p) { vec2 q = p * .013 + uSeed; q += .35 * vec2(fbm(q * 2.), fbm(q * 2. + 3.)); float v = cellDist(q * 1.5) * 9. + fbm(q * 5.) * .7; return .5 + .5 * sin(v * 6.283) * (.6 + .4 * sin(v * 1.7)); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { float b = band(p); vec3 c = mix(cA * .5, cC, pow(b, 1.4)); c = mix(c, cA, .3); s.alb = mix(c, cB, i.on); s.metal = i.on; s.rough = mix(.07, .07, i.on); s.coat = 1. - i.on; }`
  },
  // 陨铁：酸蚀后显出的晶带，百万年才冷却成这样
  meteorite: {
    sets: [[[0.6, 0.008, 250], [0.94, 0.004, 250], [0.95, 0.004, 250]], [[0.5, 0.02, 255], [0.92, 0.008, 250], [0.95, 0.004, 250]]],
    form: { dome: 8, bevel: 5, rel: 1.15 },
    glsl: `vec2 lath(vec2 p) { float best = 0., tone = .5; for (int k = 0; k < 3; k++) { vec2 q = rot(uSeed + float(k) * 1.047) * p * .085; float row = floor(q.y * 1.7), h = hash(vec2(row, float(k) * 9.)), l = floor(q.x * (.18 + .25 * h) + h * 7.), a = hash(vec2(row * 3.1 + float(k), l)); if (a > best) { best = a; tone = hash(vec2(l, row + float(k) * 5.)); float e = abs(fract(q.y * 1.7) - .5); tone = mix(tone, -.4, smoothstep(.42, .5, e)); } } return vec2(tone, best); }
    float micro(vec2 p, I i) { return .07 * lath(p).x * (1. - i.on) + .02 * noise(p * 5.); }
    void mat(vec2 p, I i, inout S s) { vec2 t = lath(p); s.metal = 1.; s.alb = mix(cA * (.6 + .85 * t.x) * (.92 + .16 * noise(p * 4.)), cB, i.on); s.rough = mix(.2 + .2 * t.y, .03, i.on); float a = floor(t.y * 40.); s.under = .16 * vec3(cos(a), sin(a), 0.) * (1. - i.on); }`
  },
  // 螺钿：黑漆里嵌着贝片，每一片的虹彩朝向都不同
  raden: {
    sets: [[[0.14, 0.012, 280], [0.8, 0.05, 190], [0.85, 0.05, 330]], [[0.17, 0.04, 262], [0.8, 0.05, 200], [0.85, 0.05, 300]], [[0.17, 0.045, 15], [0.8, 0.05, 160], [0.85, 0.05, 330]]],
    form: { dome: 11, bevel: 8, rel: .16 },
    glsl: `float chip(vec2 p) { vec2 g = floor(p * .9), h = hash2(g + uSeed); float band = smoothstep(5., 7., i_edge) * smoothstep(12., 10., i_edge); return step(1. - .36 * band - .018, h.x) * step(length(fract(p * .9) - .5), .22 + .22 * h.y); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { float m = max(i.on, chip(p)); vec2 q = p * .16 + uSeed; float id = hash(floor(q + .7 * noise(q)) + 3.), cut = smoothstep(.0, .05, edgeCell(p * .11 + uSeed)); s.alb = mix(cA, mix(cB, cC, id) * mix(.45, 1., cut), m); s.film = m; s.phase = id * 1.3 + 1.4 * fbm(p * vec2(.12, .4)) ; s.metal = m * .35; s.rough = .1; s.coat = 1.; }`
  },
  // 绣：丝线一针挨一针，光顺着线走
  satin: {
    sets: [[[0.93, 0.014, 85], [0.52, 0.09, 165], [0.66, 0.13, 20]], [[0.3, 0.04, 262], [0.88, 0.03, 90], [0.76, 0.09, 20]], [[0.82, 0.035, 20], [0.44, 0.09, 350], [0.5, 0.08, 160]], [[0.72, 0.035, 165], [0.95, 0.012, 95], [0.62, 0.11, 25]]],
    form: { dome: 2, bevel: 3, rel: 1.05 },
    glsl: `vec2 across(vec2 p, I i) { float a = i.td > i.sd ? .8 + uVar : i.ang + 1.15; return vec2(cos(a), sin(a)); }
    float thread(vec2 p, I i) { vec2 a = across(p, i); float v = dot(p, vec2(-a.y, a.x)) * 1.35; return sqrt(abs(sin(v * 3.1416))); }
    float weave(vec2 p) { vec2 q = p * 1.05; float c = mod(floor(q.x) + floor(q.y), 2.); vec2 f = abs(fract(q) - .5); return mix(sqrt(max(0., 1. - 4. * f.x * f.x)), sqrt(max(0., 1. - 4. * f.y * f.y)), c) * (.8 + .4 * hash(floor(q))); }
    float seam(vec2 p, float e) { float a = atan(p.y - 100., p.x - 100.) * 17.; return smoothstep(1., .4, abs(e - 8.)) * smoothstep(.34, .26, abs(fract(a) - .5)); }
    float micro(vec2 p, I i) { return mix(.3 * weave(p), .34 * thread(p, i), i.on) + .9 * seam(p, i.edge); }
    void mat(vec2 p, I i, inout S s) { float t = seam(p, i.edge); s.alb = mix(cA * (.72 + .34 * weave(p)), (i.kind == 1 ? cC : cB) * (.7 + .5 * thread(p, i)) * (.86 + .28 * noise(p * 1.3)), i.on); s.alb = mix(s.alb, cC, t); vec2 a = across(p, i); s.ani = a * .35 * i.on; s.rough = mix(.95, .34, i.on); s.metal = .22 * i.on; }`
  },
  // 海玻璃：被浪磨成磨砂的玻璃，光从边上聚过来
  seaglass: {
    sets: [[[0.74, 0.09, 190], [0.9, 0.05, 185], [0.95, 0.03, 180]], [[0.72, 0.09, 245], [0.9, 0.045, 235], [0.95, 0.03, 230]], [[0.8, 0.07, 15], [0.92, 0.04, 15], [0.95, 0.025, 20]], [[0.76, 0.085, 150], [0.92, 0.05, 145], [0.96, 0.03, 140]]],
    form: { dome: 14, bevel: 14, rel: 1.1 },
    glsl: `float micro(vec2 p, I i) { return .09 * noise(p * 3.3) + .5 * noise(p * .05); }
    void mat(vec2 p, I i, inout S s) { float lit = smoothstep(-.6, 1., dot(normalize(vec2(p.x - 100., 100. - p.y)), vec2(.6, -.75)) * length(p - 100.) / 90.); s.alb = mix(cA, cB, .75 * i.on + .55 * lit) * (1. + .5 * lit) * (1. - .3 * i.cav); vec2 b = floor(p * .11 + uSeed), f = fract(p * .11 + uSeed) - hash2(b); s.alb = mix(s.alb, vec3(1.), .3 * smoothstep(.09, .05, abs(length(f) - .07)) * step(.8, hash(b))); s.sss = 1.; s.rough = .42; s.coat = .3; }`
  },
  // 清水混凝土
  concrete: {
    sets: [[[0.72, 0.006, 90], [0.76, 0.005, 90], [0.76, 0.005, 90]], [[0.5, 0.008, 250], [0.55, 0.008, 250], [0.55, 0.008, 250]], [[0.78, 0.025, 45], [0.82, 0.022, 45], [0.82, 0.022, 45]]],
    form: { bend: "ooze(p, .5, 1.1)", dome: 1.5, bevel: 3, rel: -1.15 },
    glsl: `float pit(vec2 p, float k) { vec2 g = floor(p * k), h = hash2(g + uSeed); return step(.86, h.x) * smoothstep(.34 * h.y + .06, .0, length(fract(p * k) - .5)); }
    float micro(vec2 p, I i) { return .28 * fbm(p * .5) + .06 * noise(p * 6.) - 1.1 * pit(p, .13) - .5 * pit(p, .42); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on) * (.74 + .44 * fbm(p * .028 + uSeed)) * (.92 + .16 * noise(p * 2.7)); s.alb *= 1. - .45 * max(pit(p, .13), pit(p, .42)); s.rough = .86; }`
  },
  // 枯山水：耙过的白沙绕着茎一圈圈荡开
  zen: {
    sets: [[[0.9, 0.012, 85], [0.4, 0.05, 150], [0.52, 0.08, 145]], [[0.82, 0.012, 250], [0.3, 0.02, 260], [0.6, 0.09, 20]], [[0.88, 0.022, 50], [0.42, 0.06, 35], [0.5, 0.07, 150]]],
    form: { dome: 1, bevel: 2.4, rim: 4.4, rimH: 1.6, rel: 1.35 },
    glsl: `float rake(vec2 p, I i) { float d = -i.far, w = d < 26. ? d : 26. + (p.y - 100. + 7. * sin(p.x * .03 + uSeed)) ; float k = smoothstep(24., 28., d); float a = sin(d * 1.9), b = sin((p.y + 5. * sin(p.x * .035 + uSeed)) * 1.9); return mix(a, b, k) * smoothstep(1., 3., d) * smoothstep(5.2, 7., i.edge); }
    float micro(vec2 p, I i) { return (.42 * rake(p, i) + .26 * noise(p * 4.6) + .13 * noise(p * 9.)) * (1. - i.on) * (1. - i.rim) + .1 * i.on * noise(p * 1.5); }
    void mat(vec2 p, I i, inout S s) { float g = hash(floor(p * 5.)); s.alb = cA * (.86 + .26 * g); s.alb = mix(s.alb, cB * .8, i.rim); s.alb = mix(s.alb, (i.kind == 1 ? cC : cB) * (.8 + .4 * noise(p * .9)), i.on); s.rough = mix(.95, .5, max(i.on, i.rim)); s.coat = .15 * i.rim; }`
  },
  // 层叠纸雕：一层层纸按远近退下去，影子落在下一层
  strata: {
    sets: [[[0.93, 0.02, 90], [0.52, 0.07, 215], [0.98, 0.006, 90]], [[0.94, 0.02, 40], [0.56, 0.11, 20], [0.98, 0.006, 80]], [[0.92, 0.025, 160], [0.44, 0.06, 170], [0.98, 0.006, 90]], [[0.9, 0.025, 290], [0.42, 0.08, 282], [0.98, 0.006, 90]]],
    form: { dome: 0, bevel: 1, rel: .55 },
    glsl: `float level(vec2 p, I i) { float d = -i.far + 5. * (noise(p * .035 + uSeed) - .5) * smoothstep(0., 8., -i.far); return clamp(d / (6.4 + uVar * 2.), 0., 6.); }
    float micro(vec2 p, I i) { float v = level(p, i), k = floor(v), f = fract(v); return 1.7 * (k + smoothstep(.0, .07, f)) * (1. - i.on) + .05 * noise(p * 2.2); }
    void mat(vec2 p, I i, inout S s) { float k = floor(level(p, i) + .97) / 7.; s.alb = mix(mix(cB, cA, pow(k, .8)), cC, i.on) * (.97 + .06 * noise(p * vec2(.6, 2.))) * 1.12; s.rough = .92; s.wide = 1.; }`
  },
  // 厚涂：颜料顺着看不见的气流走，绕着几处旋涡打转（梵高）
  vangogh: {
    sets: [[[0.4, 0.12, 262], [0.93, 0.05, 95], [0.84, 0.14, 88]], [[0.42, 0.08, 195], [0.95, 0.04, 90], [0.76, 0.14, 55]], [[0.36, 0.09, 290], [0.94, 0.04, 80], [0.8, 0.12, 20]], [[0.4, 0.075, 150], [0.95, 0.05, 95], [0.84, 0.13, 70]]],
    form: { dome: 0, bevel: 1.6, rel: .62 },
    glsl: `vec3 eye(int k) { vec2 h = hash2(vec2(float(k) * 7. + 1., uSeed)); float a = float(k) * 1.9 + uVar * 6.; return vec3(100. + cos(a) * (44. + 34. * h.x), 100. + sin(a) * (44. + 34. * h.x), 10. + 9. * h.y); }
    vec2 wind(vec2 p) { vec2 v = vec2(cos(.5 * sin(p.y / 27. + uSeed) + uVar - .5), sin(.5 * sin(p.y / 27. + uSeed) + uVar - .5)); for (int k = 0; k < 4; k++) { vec3 e = eye(k); vec2 d = p - e.xy; float r = length(d) + .1; v += vec2(-d.y, d.x) / r * (k % 2 == 0 ? 1. : -1.) * 2.6 * exp(-r * r / (e.z * e.z * 4.)); } vec4 a = texture(tA, p / 200.); if (a.z > -8.) { float t = texture(tB, p / 200.).w; vec2 g = vec2(cos(t), sin(t)); v = mix(v, g * (dot(g, v) < 0. ? -1. : 1.) * 1.6, exp(min(a.z, 0.) * .28)); } return normalize(v); }
    vec3 stroke(vec2 p) { float s = 0., b = 0., c = 0., w = 0.; for (int dir = -1; dir < 2; dir += 2) { vec2 q = p; for (int k = 0; k < 9; k++) { float g = 1. - float(k) / 10.; s += g * noise(q * 1.15 + 9.); b += g * noise(q * 2.6); c += g * noise(q * .33 + 40.); w += g; q += wind(q) * float(dir) * 1.05; } } return vec3(s, b, c) / w; }
    float micro(vec2 p, I i) { vec3 t = stroke(p); return 2.3 * smoothstep(.3, .7, t.x) + .8 * t.y; }
    void mat(vec2 p, I i, inout S s) { vec3 t = stroke(p); float glow = 0., core = 0.; for (int k = 0; k < 4; k++) { vec3 e = eye(k); float r = length(p - e.xy) / e.z; glow = max(glow, exp(-r * r * .8)); core = max(core, smoothstep(.5, .35, r)); }
      float k = smoothstep(.36, .64, t.z), j = smoothstep(.35, .65, t.x); vec3 sky = mix(cA * .5, cA * 1.6, k); sky = mix(sky, mix(cA, vec3(.75, .85, .8), .55), smoothstep(.62, .72, t.z) * .8); sky = mix(sky, cC, clamp(glow * 1.35 * smoothstep(.25, .6, j + glow * .5), 0., 1.)); sky = mix(sky, vec3(.97, .9, .66), core * .7);
      s.alb = mix(sky, (i.kind == 1 ? cC : cB) * mix(.55, 1.1, j), i.on); s.alb *= 1. - .5 * smoothstep(1.4, .0, abs(max(i.sd, i.td) + .7)) * (1. - i.on); s.rough = .42; s.coat = .22; }`
  },
  // 睡莲池：横向的碎光、倒影与莲叶（莫奈）
  monet: {
    sets: [[[0.5, 0.07, 225], [0.3, 0.05, 160], [0.88, 0.07, 345]], [[0.58, 0.07, 165], [0.3, 0.05, 220], [0.92, 0.06, 80]], [[0.6, 0.075, 295], [0.32, 0.06, 285], [0.93, 0.06, 65]], [[0.68, 0.06, 40], [0.34, 0.06, 300], [0.95, 0.05, 90]]],
    form: { bend: "vec2(2.6 * (noise(vec2(p.x * .03, p.y * .22) + uSeed) - .5), 0.)", dome: 0, bevel: 1.6, rel: .55 },
    glsl: `vec3 dab(vec2 p) { vec3 r = vec3(0.); float top = -1.; for (int l = 0; l < 3; l++) { vec2 z = vec2(.062, .2) * (1. + .3 * float(l)), q = p * z + vec2(3.1, 7.7) * float(l) + uSeed; q.y += .3 * sin(q.x * 1.7); q.x += .5 * mod(floor(q.y), 2.); for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = floor(q) + vec2(x, y), h = hash2(g + float(l) * 31.); vec2 d = (q - g - .5 - (h - .5) * .8) / vec2(.78, .52); float e = 1. - dot(d, d), pr = hash(g + 5.) + float(l) * .3; if (e > 0. && pr > top) { top = pr; r = vec3(hash(g + 11.), sqrt(e), (g.y + .5 - 7.7 * float(l) - uSeed) / z.y); } } } return r; }
    float pads(vec2 p) { float v = 0.; for (int k = 0; k < 7; k++) { vec2 h = hash2(vec2(float(k), uSeed)); vec2 c = vec2(25. + 150. * h.x, 112. + 70. * h.y), d = (p - c) / vec2(1., .38); float r = 9. + 9. * hash(h * 50.); v = max(v, smoothstep(r, r - 1.4, length(d) + 1.2 * noise(p * .5)) * (1. - smoothstep(.35, .2, abs(atan(d.y, d.x) - 1.2 + h.y)))); } return v; }
    float micro(vec2 p, I i) { vec3 d = dab(p); return .55 * d.y + .4 * noise(p * vec2(.3, 2.6)) * d.y + .5 * pads(p); }
    void mat(vec2 p, I i, inout S s) { vec3 d = dab(p); float g = 60. + 60. * uVar, lit = exp(-pow((d.z - g) / 26., 2.)), deep = smoothstep(40., 190., d.z); vec3 c = mix(cA * 1.7, cA * .75, deep); c = mix(c, c.zxy * vec3(1.1, 1., .9), .35 * step(.62, d.x)); c = mix(c, cC, step(1. - .78 * lit, d.x) * .85); c = mix(c, cC * 1.05, step(.965, d.x)); c = mix(c, mix(vec3(.12, .24, .13), vec3(.34, .46, .22), d.x), pads(p));
      s.alb = mix(c, (i.kind == 1 ? cC : cB) * (.75 + .6 * d.x), i.on); s.rough = .5; s.coat = .16; }`
  },
  // 水彩：颜料在湿纸上漫开，边缘积出一道深色
  aquarelle: {
    sets: [[[0.965, 0.008, 90], [0.4, 0.075, 175], [0.66, 0.14, 28]], [[0.965, 0.008, 90], [0.36, 0.11, 262], [0.7, 0.13, 345]], [[0.965, 0.008, 90], [0.38, 0.1, 330], [0.56, 0.1, 150]], [[0.965, 0.008, 90], [0.34, 0.06, 235], [0.76, 0.13, 70]]],
    form: { bend: "ooze(p, .06, 3.4)", dome: 0, bevel: .8, rel: 0 },
    glsl: `float paper(vec2 p) { return fbm(p * .85) * .6 + noise(p * 1.9) * .4; }
    float micro(vec2 p, I i) { return .34 * paper(p); }
    float wash(float d, float w) { return smoothstep(-.5, .5, d) * (.5 + .6 * exp(-max(d, 0.) / w)); }
    void mat(vec2 p, I i, inout S s) { vec2 w = p + 9. * (vec2(fbm(p * .035 + uSeed), fbm(p * .035 + uSeed + 9.)) - .5); float g = .75 + .5 * paper(p); vec3 ink = vec3(1.); vec2 h = hash2(vec2(uSeed, 2.));
      for (int k = 0; k < 3; k++) { vec2 q = hash2(vec2(uSeed, float(k) * 5.)); vec2 c = 100. + 88. * (q - .5); float r = 24. + 26. * hash(q * 9.), d = r - length((w - c) * vec2(1., 1.1 + .3 * q.y)) + 9. * (fbm(p * .06 + float(k) * 7.) - .5); float dens = wash(d, 1.1) * (.34 + .5 * fbm(p * .03 + float(k))) * g; ink *= mix(vec3(1.), mix(cB, cC, float(k) * .5) * .9 + .1, clamp(dens, 0., 1.)); }
      float m = max(i.sd, i.td) + .7 * (noise(p * .8) - .5); float dens = wash(m, .7) * (.62 + .55 * fbm(p * .09 + uSeed)) * g; ink *= mix(vec3(1.), i.kind == 1 ? cC : cB, clamp(dens * 1.7, 0., 1.)); s.alb = cA * 2.3 * ink; s.rough = .95; }`
  },
  // 光场：一片极静的、几乎不动的光（特瑞尔）
  mist: {
    sets: [[[0.76, 0.07, 235], [0.93, 0.055, 60], [0.99, 0.008, 90]], [[0.7, 0.08, 295], [0.9, 0.065, 25], [0.99, 0.006, 90]], [[0.74, 0.06, 175], [0.94, 0.06, 95], [0.99, 0.006, 90]], [[0.4, 0.07, 270], [0.76, 0.09, 20], [0.98, 0.012, 80]]],
    form: { dome: 5, bevel: 5, rel: .7 },
    glsl: `float micro(vec2 p, I i) { return .03 * noise(p * 6.); }
    void mat(vec2 p, I i, inout S s) { vec2 c = vec2(100. + 26. * cos(uSeed), 100. + 26. * sin(uSeed)); float d = length((p - c) * vec2(1., 1.1)) / 84., k = smoothstep(1.05, .0, d); k = k * k * (3. - 2. * k); vec3 a = pow(cA, vec3(1. / 3.)), b = pow(cB, vec3(1. / 3.)); s.alb = pow(mix(a, b, k), vec3(3.)) * 1.16; float ring = exp(-pow((d - .62) / .035, 2.)); s.alb *= 1. + .16 * ring; s.alb = mix(s.alb, cC * 1.2, .9 * i.on); s.sss = .7; s.rough = .55; }`
  },
  // 镭射：细光栅把白光拆开，随角度流动
  holo: {
    sets: [[[0.86, 0.01, 250], [0.97, 0.004, 250], [0.97, 0.004, 250]], [[0.34, 0.02, 270], [0.97, 0.004, 250], [0.97, 0.004, 250]]],
    form: { dome: 6, bevel: 3, rel: .9 },
    glsl: `vec3 facet(vec2 p) { vec2 q = rot(uVar * 3.) * p * .055 + uSeed; vec2 g = floor(q), f = fract(q); float a = floor(hash(g) * 4.) * .785, t = f.x + f.y > 1. ? 1. : 0.; return vec3(a + t * .785, hash(g + t * 7.), min(min(f.x, f.y), abs(f.x + f.y - 1.) * .7)); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { vec3 t = facet(p); s.metal = 1.; s.alb = mix(cA, cB, i.on); vec2 d = vec2(cos(t.x), sin(t.x)); float x = dot((p - 100.) / 100., d) * 1.5 + dot(uL.xy, d) * 1.6 + t.y; vec3 c = .5 + .5 * cos(6.2832 * (x + vec3(0., .33, .67))); s.alb *= mix(vec3(1.), .35 + 1.05 * c, .62 * (1. - i.on)); s.alb *= mix(1., .7, smoothstep(.03, .0, t.z) * (1. - i.on)); s.rough = mix(.2, .04, i.on); s.ani = d * .3 * (1. - i.on); }`
  },
  // 玻璃马赛克：小块料器，块块角度略不同
  mosaic: {
    sets: [[[0.36, 0.09, 240], [0.93, 0.02, 95], [0.68, 0.13, 25]], [[0.42, 0.08, 175], [0.94, 0.02, 95], [0.78, 0.1, 60]], [[0.86, 0.025, 85], [0.4, 0.09, 250], [0.56, 0.12, 25]], [[0.34, 0.09, 325], [0.93, 0.03, 60], [0.72, 0.09, 175]]],
    form: { dome: 3, bevel: 3, rel: .3 },
    glsl: `vec4 tile(vec2 p, I i) { vec2 q; float on = step(.0, max(i.sd, i.td)); if (i.sd > -4.6 && i.td < 0.) { vec2 g = vec2(cos(i.ang), sin(i.ang)); q = vec2(dot(p, g) * .27, floor((i.sd + 9.) * .3) * 3. + fract((i.sd + 9.) * .3)); vec2 e = fract(vec2(dot(p, g) * .27, (i.sd + 9.) * .3)); vec2 id = vec2(floor(q.x), floor((i.sd + 9.) * .3)); vec2 m = min(e, 1. - e); return vec4(id + 50., min(m.x, m.y), on); }
      float d = -i.far * .2; vec2 v = rot(.3 + uVar) * p * .2; vec2 e = fract(v), m = min(e, 1. - e); return vec4(floor(v), min(m.x, m.y), on); }
    float micro(vec2 p, I i) { vec4 t = tile(p, i); vec2 h = hash2(t.xy + uSeed) - .5; return 1.1 * smoothstep(.0, .17, t.z) + dot(h, p - 100.) * .0 + .25 * hash(t.xy); }
    void mat(vec2 p, I i, inout S s) { vec4 t = tile(p, i); float h = hash(t.xy + uSeed), j = smoothstep(.05, .12, t.z); vec3 c = mix(cA * (.5 + 1.1 * h), i.kind == 1 ? cC : cB * (.8 + .3 * h), i.on); c = mix(c, cC, step(.965, h) * (1. - i.on)); s.alb = mix(vec3(.2, .19, .18), c, j); vec2 k = hash2(t.xy + 3.) - .5; s.under = vec3(k * .3, 0.) * j; s.rough = mix(.9, .12, j); s.sss = .4 * j; s.metal = .12 * j; s.coat = 0.; }`
  },
  // 彩窗：铅条、手工玻璃里的气泡与条纹，背后有天光
  vitrail: {
    sets: [[[0.46, 0.14, 262], [0.94, 0.06, 95], [0.7, 0.16, 30]], [[0.5, 0.11, 165], [0.95, 0.05, 90], [0.66, 0.16, 15]], [[0.46, 0.14, 330], [0.95, 0.05, 80], [0.72, 0.11, 200]]],
    form: { dome: 2, bevel: 2, rim: 4, rimH: 1.4, rel: .5 },
    glsl: `vec4 pane(vec2 p) { vec2 q = p * .036 + uSeed + .12 * noise(p * .04); vec2 i = floor(q), f = fract(q), id = i, mr = vec2(0.); float d = 9.; for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 g = vec2(x, y), r = g + hash2(i + g) - f; float l = dot(r, r); if (l < d) { d = l; id = i + g; mr = r; } } return vec4(id, edgeCell(q) / .036, 0.); }
    float lead(vec2 p, I i) { vec4 c = pane(p); float a = smoothstep(1.5, .7, c.z) * step(i.far, -1.5), b = smoothstep(1.25, .5, abs(i.far + .3)); return max(max(a, b), i.rim); }
    float micro(vec2 p, I i) { float l = lead(p, i); return 1.5 * sqrt(l) + (1. - l) * .5 * noise(p * vec2(.09, .3) + uSeed); }
    void mat(vec2 p, I i, inout S s) { vec4 c = pane(p); float l = lead(p, i), h = hash(c.xy + 2.), g = 1. - length(p - vec2(88., 74.)) / 150.; vec3 t = h < .5 ? cA : h < .68 ? cA * 1.8 + .03 : h < .86 ? mix(cA, cB, .45) : cC; t *= .65 + .8 * hash(c.xy + 8.); t = mix(t, i.kind == 1 ? cC * 1.15 : cB, i.on); t *= .55 + 1.35 * g + .3 * noise(p * vec2(.12, .8) + uSeed); s.alb = mix(t, vec3(.09), l); s.sss = .9 * (1. - l); s.metal = l * .8; s.rough = mix(.12, .4, l); s.coat = .5 * (1. - l); }`
  },
  // 莳绘：黑漆上的真金浮雕，只给极难达成的成就
  makie: {
    sets: [[[0.12, 0.012, 30], [0.83, 0.125, 84], [0.86, 0.12, 88]], [[0.2, 0.07, 22], [0.83, 0.125, 84], [0.86, 0.12, 88]]],
    form: { dome: 11, bevel: 4, rim: 5.5, rimH: 1.8, rel: 1.3 },
    glsl: `float dust(vec2 p) { vec2 g = floor(p * 1.7), h = hash2(g + uSeed); float near = exp(-max(0., -max(i_sd, i_td)) * .16), r = length(p - 100.) / 100.; return step(1. - (.05 + .55 * near * near + .22 * smoothstep(.5, .95, r) * fbm(p * .03 + uSeed)), h.x) * smoothstep(.55, .3, length(fract(p * 1.7) - .5)); }
    float micro(vec2 p, I i) { return i.on * (.09 * noise(p * 3.) + .1 * noise(p * .5)); }
    void mat(vec2 p, I i, inout S s) { float m = max(i.on, i.rim), d = dust(p) * (1. - m), g = max(m, d); s.alb = mix(cA, i.kind == 1 ? cC : cB, g); s.metal = g; s.rough = mix(.03, mix(.17, .06, i.rim), g); s.coat = 1. - m; }`
  }
} satisfies Record<string, Material>;
export const MATERIALS = { ...CORE, ...CLOTH, ...GLASS, ...WILD, ...PLAY };
export type MaterialId = keyof typeof MATERIALS;
