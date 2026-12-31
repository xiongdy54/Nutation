// v49.300 / D473：织物与纸艺。写法见 materials.ts。
import type { Material } from "./materials";

export const CLOTH = {
  // 苏绣：长短针层层套色，绣在有光的素缎上
  suxiu: {
    sets: [[[0.92, 0.018, 90], [0.5, 0.1, 160], [0.72, 0.12, 15]], [[0.32, 0.055, 262], [0.84, 0.06, 95], [0.78, 0.09, 10]], [[0.86, 0.035, 345], [0.42, 0.09, 330], [0.62, 0.1, 150]], [[0.84, 0.035, 190], [0.42, 0.08, 235], [0.7, 0.12, 35]]],
    form: { dome: 2.5, bevel: 3, rel: 0.9 },
    glsl: `vec2 lay(I i) { float a = i.td > i.sd ? .5 + uVar * 1.6 : i.ang + .45; return vec2(cos(a), sin(a)); }
    vec2 hair(vec2 p, I i) { vec2 a = lay(i); float u = dot(p, a), v = dot(p, vec2(-a.y, a.x)) * 1.5, row = floor(v), l = fract(u * .13 + hash(vec2(row, 3.))); return vec2(sqrt(abs(sin(v * 3.1416))) * smoothstep(0., .07, l) * smoothstep(1., .93, l), hash(vec2(row, floor(u * .13 + hash(vec2(row, 3.)))))); }
    float knot(vec2 p) { vec4 c = cell(p * .085 + uSeed); return smoothstep(.13, .05, length(c.zw)) * step(.62, hash(c.xy + 4.)); }
    float micro(vec2 p, I i) { return mix(.09 * noise(p * vec2(.5, 4.2)) + .9 * knot(p) + 1.3 * noise(p * .02 + uSeed), .3 * hair(p, i).x, i.on); }
    void mat(vec2 p, I i, inout S s) { vec2 h = hair(p, i); float d = smoothstep(.2, 3.6, max(i.sd, i.td) + 1.7 * (h.y - .5)); vec3 b = i.kind == 1 ? cC : cB; b = mix(b * .42, mix(b, vec3(.9), .28), d) * (.5 + .68 * h.x); float k = knot(p); s.alb = mix(mix(cA * (.9 + .16 * noise(p * vec2(.4, 5.))), cC, k), b, i.on); s.ani = mix(vec2(.3, 0.), lay(i) * .4, i.on); s.rough = mix(.42, .3, i.on); s.metal = mix(.12, .2, i.on); s.sheen = .4; }`
  },
  // 十字绣：图案一格一格绣出来
  cross: {
    sets: [[[0.94, 0.012, 90], [0.45, 0.1, 160], [0.64, 0.16, 25]], [[0.93, 0.014, 90], [0.4, 0.11, 262], [0.7, 0.13, 350]], [[0.3, 0.035, 262], [0.92, 0.03, 90], [0.74, 0.12, 30]], [[0.88, 0.03, 20], [0.42, 0.11, 345], [0.5, 0.09, 165]]],
    form: { dome: 2, bevel: 2.4, rel: 0 },
    glsl: `const float G = 3.3;
    vec2 pick(vec2 p) { vec2 c = (floor(p / G) + .5) * G; I j = info(c); float e = j.edge, m = max(j.sd, j.td); float id = mod(floor(c.x / G) + floor(c.y / G), 2.); if (m > -.5) return vec2(1., j.td > j.sd && j.kind == 1 ? 1. : 0.); return e > 5. && e < 8.7 && id < .5 ? vec2(1., 1.) : vec2(0.); }
    float legs(vec2 p) { vec2 f = fract(p / G) - .5; float a = abs(f.x - f.y) * .707, b = abs(f.x + f.y) * .707, e = smoothstep(.52, .4, max(abs(f.x), abs(f.y))); return max(sqrt(max(0., 1. - a * a * 32.)) * 1.2, sqrt(max(0., 1. - b * b * 32.)) * .8) * e; }
    float aida(vec2 p) { vec2 f = fract(p / G) - .5; return smoothstep(.08, .22, length(abs(f) - .5)) * (.8 + .2 * noise(p * 2.6)); }
    float micro(vec2 p, I i) { vec2 t = pick(p); return mix(.5 * aida(p), .5 + .85 * legs(p) + .1 * noise(p * 5.), t.x); }
    void mat(vec2 p, I i, inout S s) { vec2 t = pick(p); float l = legs(p); vec3 c = (t.y > .5 ? cC : cB) * (.75 + .4 * l) * (.88 + .24 * hash(floor(p / G))); float m = t.x * smoothstep(.0, .25, l); s.alb = mix(cA * mix(.45, 1., aida(p)), c, m); s.rough = mix(.95, .5, m); s.sheen = .35 * m; }`
  },
  // 毛线编织：一排排麦穗针，花样织在里面
  knit: {
    sets: [[[0.88, 0.02, 85], [0.46, 0.09, 165], [0.62, 0.14, 25]], [[0.4, 0.07, 255], [0.92, 0.02, 90], [0.76, 0.1, 20]], [[0.58, 0.11, 25], [0.95, 0.014, 90], [0.32, 0.05, 260]], [[0.74, 0.05, 150], [0.96, 0.012, 95], [0.6, 0.1, 350]]],
    form: { dome: 5, bevel: 6, rel: 0 },
    glsl: `const vec2 W = vec2(4.6, 3.9);
    vec4 loopAt(vec2 p) { float col = floor(p.x / W.x), x = fract(p.x / W.x) - .5, y = p.y / W.y + abs(x) * 1.75, row = floor(y); vec2 d = vec2((abs(x) - .25) / .27, (fract(y) - .5) / .56); return vec4(col, row, sqrt(max(0., 1. - dot(d, d))), y); }
    float yarn(vec2 p) { vec4 t = loopAt(p); float x = fract(p.x / W.x) - .5; return .75 + .25 * sin((fract(t.w) * 3. + abs(x) * 7.) * 6.283) ; }
    float micro(vec2 p, I i) { vec4 t = loopAt(p); return 1.7 * t.z * (.9 + .1 * yarn(p)) + .16 * noise(p * 4.); }
    void mat(vec2 p, I i, inout S s) { vec4 t = loopAt(p); I j = info((vec2(t.x, t.y - .44) + vec2(.5, .5)) * W); float m = step(-.55, max(j.sd, j.td)), band = step(6., j.edge) * step(j.edge, 9.6); vec3 c = mix(cA, cC, band * step(1.5, mod(t.x + 2. * mod(t.y, 2.), 4.))); c = mix(c, j.td > j.sd && j.kind == 1 ? cC : cB, m); s.alb = c * (.42 + .62 * t.z) * (.9 + .16 * yarn(p)) * (.93 + .14 * hash(t.xy)); s.rough = .95; s.sheen = .55; s.sss = .25; }`
  },
  // 丝绒：绒毛倒伏的方向不同，明暗跟着流转
  velvet: {
    sets: [[[0.34, 0.12, 20], [0.86, 0.04, 40], [0.86, 0.04, 40]], [[0.32, 0.09, 165], [0.88, 0.03, 150], [0.88, 0.03, 150]], [[0.32, 0.12, 285], [0.88, 0.035, 300], [0.88, 0.035, 300]], [[0.31, 0.1, 258], [0.88, 0.02, 240], [0.88, 0.02, 240]]],
    form: { dome: 4, bevel: 6, rel: 0.8 },
    glsl: `float fold(vec2 p) { vec2 q = rot(uVar * 6.) * p * vec2(.009, .017) + uSeed; return fbm(q + .6 * vec2(noise(q * 1.6), noise(q * 1.6 + 5.))); }
    float micro(vec2 p, I i) { return mix(13. * fold(p), 0., i.on) + .16 * noise(p * 5.5); }
    void mat(vec2 p, I i, inout S s) { float nap = noise(p * 6.); float f = smoothstep(.36, .62, fold(p + vec2(9., 4.))); s.alb = mix(cA * mix(.6, 1.65, f) * (.75 + .5 * nap), cB, i.on); s.sheen = mix(1.9 * smoothstep(0., 9., i.edge), .4, i.on); s.rough = mix(.95, .28, i.on); s.metal = .85 * i.on; }`
  },
  // 羊毛毡：纤维互相缠着，边缘毛茸茸
  felt: {
    sets: [[[0.78, 0.06, 165], [0.95, 0.02, 90], [0.68, 0.13, 30]], [[0.5, 0.07, 255], [0.94, 0.02, 85], [0.8, 0.1, 70]], [[0.84, 0.05, 20], [0.48, 0.09, 350], [0.5, 0.08, 160]], [[0.9, 0.025, 90], [0.52, 0.08, 145], [0.66, 0.14, 25]]],
    form: { bend: "ooze(p, .22, 1.4)", dome: 5, bevel: 7, rel: 1.05 },
    glsl: `float fibre(vec2 p) { float v = 0.; for (int k = 0; k < 5; k++) { vec2 q = rot(float(k) * 1.3 + uSeed) * p; q.y += 3. * noise(q * .09 + float(k)); v = max(v, smoothstep(.72, .95, noise(q * vec2(.16, 2.3) + float(k) * 17.))); } return v; }
    float micro(vec2 p, I i) { return .55 * fibre(p) + .5 * fbm(p * .4); }
    void mat(vec2 p, I i, inout S s) { float f = fibre(p), m = smoothstep(-.9, .9, max(i.sd, i.td) + 1.5 * (noise(p * 1.4) - .5)); vec3 c = mix(cA, i.kind == 1 ? cC : cB, m); s.alb = c * (.8 + .26 * f) * (.86 + .28 * fbm(p * .12)); s.alb = mix(s.alb, vec3(.92), .1 * f); s.rough = 1.; s.sheen = .7; s.sss = .35; }`
  },
  // 牛仔布：斜纹、磨白，粗线绣出图案
  denim: {
    sets: [[[0.38, 0.075, 258], [0.88, 0.03, 90], [0.74, 0.12, 55]], [[0.52, 0.06, 250], [0.95, 0.012, 90], [0.62, 0.14, 30]], [[0.27, 0.02, 262], [0.9, 0.02, 90], [0.7, 0.1, 190]]],
    form: { dome: 3, bevel: 4, rel: 0.85 },
    glsl: `float twill(vec2 p) { float a = (p.x + p.y * 1.25) * 1.9; return .5 + .5 * sin(a + .5 * noise(p * vec2(3., .5))); }
    float seam(float a, float e) { return max(smoothstep(.95, .4, abs(e - 7.)), smoothstep(.95, .4, abs(e - 11.))) * smoothstep(.4, .3, abs(fract(a) - .5)); }
    float line(vec2 p, I i) { return seam(atan(p.y - 100., p.x - 100.) * 16., i.edge); }
    float twist(vec2 p, I i) { vec2 g = vec2(cos(i.ang), sin(i.ang)); float a = i.td > i.sd ? dot(p, vec2(.8, .6)) * 2.2 : dot(p, g) * 1.7 + i.sd * 1.4; return sqrt(abs(sin(a * 1.6))); }
    float micro(vec2 p, I i) { return mix(.28 * twill(p) + .7 * fbm(p * .05 + uSeed), .42 * twist(p, i), i.on) + .9 * line(p, i); }
    void mat(vec2 p, I i, inout S s) { float w = smoothstep(.42, .75, fbm(p * .03 + uSeed)) * .5 + .3 * smoothstep(4., 0., i.edge), t = twill(p), l = line(p, i); vec3 c = mix(cA * .6, mix(cA, vec3(.8, .84, .88), .34 + .4 * w), t * (.55 + .5 * noise(p * vec2(4., .8)))); c = mix(c, (i.kind == 1 ? cC : cB) * (.6 + .5 * twist(p, i)), i.on); s.alb = mix(c, cC, l); s.rough = .9; s.sheen = .25; }`
  },
  // 亮片：一片压一片，每片朝向略有不同
  sequin: {
    sets: [[[0.52, 0.1, 250], [0.93, 0.012, 230], [0.8, 0.08, 200]], [[0.5, 0.12, 345], [0.95, 0.012, 20], [0.82, 0.07, 20]], [[0.5, 0.09, 175], [0.94, 0.012, 170], [0.84, 0.07, 150]], [[0.86, 0.008, 250], [0.42, 0.11, 285], [0.62, 0.12, 320]]],
    form: { dome: 9, bevel: 6, rel: 0 },
    glsl: `const float D = 4.8;
    vec4 disc(vec2 p) { vec2 q = p / D; float r0 = floor(q.y * 2.); for (int k = 2; k > -3; k--) { float r = r0 + float(k), sh = .5 * mod(r, 2.); float x = floor(q.x - sh + .5) + sh; vec2 o = q - vec2(x, r * .5 - .1); if (dot(o, o) < .31) return vec4(x, r, o); } return vec4(0.); }
    float micro(vec2 p, I i) { vec4 t = disc(p); float r = length(t.zw); return 1.1 * (t.w + .5) + .35 * smoothstep(.55, .42, r) - .7 * smoothstep(.1, .05, length(t.zw + vec2(0., .3))); }
    void mat(vec2 p, I i, inout S s) { vec4 t = disc(p); I j = info(vec2(t.x, t.y * .5 - .1) * D); vec2 h = hash2(t.xy + uSeed) - .5; float m = step(-.7, max(j.sd, j.td)); s.alb = mix(cA * (.8 + .5 * h.x), j.td > j.sd && j.kind == 1 ? cC : cB, m); s.metal = 1.; s.rough = .13; s.under = vec3(h * .5, 0.); s.film = .35 * (1. - m); s.phase = h.x + h.y; s.alb *= 1. - .75 * smoothstep(.1, .06, length(t.zw + vec2(0., .3))); }`
  },
  // 衍纸：细纸条立着卷成一个个涡卷
  quill: {
    sets: [[[0.8, 0.07, 170], [0.97, 0.01, 90], [0.76, 0.12, 25]], [[0.76, 0.08, 250], [0.97, 0.01, 90], [0.84, 0.09, 70]], [[0.84, 0.07, 15], [0.98, 0.008, 90], [0.62, 0.1, 345]], [[0.86, 0.06, 95], [0.42, 0.09, 165], [0.7, 0.12, 30]]],
    form: { dome: 1.5, bevel: 2, rim: 2.2, rimH: 2.4, rel: 1.2 },
    glsl: `vec4 coil(vec2 p) { vec4 c = cell(p * .047 + uSeed); float r = length(c.zw) / .047, a = atan(c.w, c.z) / 6.283, side = hash(c.xy) > .5 ? 1. : -1.; float w = abs(fract(r * .36 + a * side) - .5), e = edgeCell(p * .047 + uSeed) / .047; return vec4(c.xy, max(smoothstep(.2, .36, w) * step(1.2, e), smoothstep(1., .5, e)), r); }
    float edgeOn(vec2 p, I i) { return .5 + .5 * cos(max(i.sd, i.td) * 3.7); }
    float micro(vec2 p, I i) { return mix(2.5 * coil(p).z * smoothstep(-.3, -1.4, max(i.sd, i.td)), 1.2 * edgeOn(p, i), i.on); }
    void mat(vec2 p, I i, inout S s) { vec4 c = coil(p); float h = hash(c.xy + 7.); vec3 t = h < .5 ? cA : h < .75 ? mix(cA, vec3(.9), .5) : mix(cC, vec3(.9), .25); t *= mix(.3, 1.08, c.z) * (1. - .5 * exp(i.far * .3)); s.alb = mix(t, (i.kind == 1 ? cC : cB) * (.62 + .42 * edgeOn(p, i)), max(i.on, i.rim)); s.rough = .9; s.sss = .25; }`
  },
  // 湿拓纸：颜料浮在水上，被细梳划出羽纹
  marbling: {
    sets: [[[0.4, 0.1, 255], [0.96, 0.014, 90], [0.66, 0.15, 28]], [[0.38, 0.08, 175], [0.96, 0.014, 90], [0.78, 0.1, 65]], [[0.4, 0.12, 350], [0.97, 0.012, 80], [0.74, 0.07, 230]], [[0.34, 0.07, 290], [0.96, 0.014, 90], [0.7, 0.1, 185]]],
    form: { bend: "ooze(p, .06, 5.)", dome: 2, bevel: 2.4, rel: 0.9 },
    glsl: `float flow(vec2 p) { p = rot(uVar * 6.) * (p - 100.); p += 9. * vec2(noise(p * .025 + uSeed), noise(p * .025 + uSeed + 8.)); float t = p.x / 21., f = abs(fract(t) - .5) * 2.; p.y += 24. * f * f * (3. - 2. * f) * (mod(floor(t), 2.) < 1. ? 1. : .75); vec2 e = p - vec2(30. * sin(uSeed), 24. * cos(uSeed)); float r = length(e); p = e * rot(2.6 * exp(-r * r / 1500.)); return p.y * .11 + 1.8 * noise(p * .05 + uSeed); }
    ${"float micro(vec2 p, I i) { return .12 * fbm(p * .7); }"}
    void mat(vec2 p, I i, inout S s) { float v = flow(p), k = floor(v), f = fract(v), h = hash(vec2(k, 5.)); vec3 c = h < .34 ? cA : h < .56 ? cC : h < .76 ? mix(cA, vec3(.85), .55) : cA * .4; float w = fwidth(v); c = mix(c, cB, smoothstep(.1 + w, .1, min(f, 1. - f))); c *= 1. - .72 * exp(i.far * .24) * (1. - i.on); s.alb = mix(c, cB * 1.1, i.on); s.rough = .55; s.coat = .25; }`
  },
  // 和纸：长纤维、夹着细小的叶屑，透着光
  washi: {
    sets: [[[0.955, 0.012, 90], [0.52, 0.07, 165], [0.72, 0.1, 25]], [[0.92, 0.022, 210], [0.42, 0.07, 245], [0.72, 0.08, 20]], [[0.94, 0.022, 20], [0.5, 0.09, 355], [0.58, 0.07, 150]], [[0.93, 0.022, 130], [0.42, 0.06, 150], [0.7, 0.1, 50]]],
    form: { bend: "ooze(p, .2, 1.1)", dome: 1.5, bevel: 1.5, rel: 0.4 },
    glsl: `float strand(vec2 p) { float v = 0.; for (int k = 0; k < 5; k++) { vec2 q = rot(float(k) * 1.1 + uSeed) * p * .02 + float(k) * 9.; float n = noise(q + .25 * noise(q * 3.)); v += smoothstep(.011, .003, abs(n - .5)) * smoothstep(.4, .7, noise(q * 1.7 + 30.)); } return min(v, 1.); }
    float bit(vec2 p) { vec4 c = cell(p * .05 + uSeed); vec2 d = rot(hash(c.xy) * 6.) * c.zw; return smoothstep(.09, .07, length(d * vec2(1., 3.2))) * step(.7, hash(c.xy + 9.)); }
    float micro(vec2 p, I i) { return .5 * strand(p) + .5 * fbm(p * .16) + .3 * bit(p); }
    void mat(vec2 p, I i, inout S s) { float t = strand(p), b = bit(p) * (1. - i.on); s.alb = cA * 1.6 * (.8 + .32 * fbm(p * .09 + uSeed)); s.alb = mix(s.alb, vec3(1.25), .6 * t); s.alb = mix(s.alb, mix(cB, cC, step(.5, noise(p * .03))), .6 * b); vec3 ink = i.kind == 1 ? cC : cB; s.alb = mix(s.alb, ink * (1. + .5 * t) * (.82 + .4 * fbm(p * .2)), .93 * i.on); s.rough = .95; s.sss = .5; }`
  }
} satisfies Record<string, Material>;
