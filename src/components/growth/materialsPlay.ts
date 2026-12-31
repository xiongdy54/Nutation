// v49.300 / D473：泥土与化石、剪贴与喷绘、玩具与像素、雕塑与抽象画。写法见 materials.ts。
import type { Material } from "./materials";

export const PLAY = {
  // 化石：石灰岩里嵌着一节节的茎，旁边有螺壳的印痕
  fossil: {
    sets: [[[0.76, 0.035, 80], [0.46, 0.045, 55], [0.4, 0.04, 50]], [[0.62, 0.015, 240], [0.9, 0.018, 80], [0.86, 0.025, 75]], [[0.7, 0.05, 45], [0.38, 0.045, 30], [0.36, 0.04, 30]], [[0.5, 0.025, 130], [0.88, 0.03, 95], [0.84, 0.035, 90]]],
    form: { bend: "ooze(p, .32, 1.5)", dome: 3, bevel: 7, rel: 1.15 },
    glsl: `float bed(vec2 p) { return fbm(p * vec2(.02, .09) + uSeed + .5 * fbm(p * .03)); }
    float shell(vec2 p) { float v = 0.; for (int k = 0; k < 3; k++) { vec2 h = hash2(vec2(float(k) * 3., uSeed)); float a0 = float(k) * 2.1 + uVar * 6.; vec2 c = 100. + vec2(cos(a0), sin(a0)) * (58. + 16. * h.x), d = p - c; float r = length(d), R = 9. + 8. * h.y, a = atan(d.y, d.x) + h.x * 6.; if (r < R * 1.15) { float w = fract(log(max(r, .4)) * 1.35 - a / 6.283); v = max(v, sqrt(max(0., 4. * w * (1. - w))) * (.72 + .28 * cos(a * 26.)) * smoothstep(R * 1.12, R, r)); } } return v; }
    float ribs(vec2 p, I i) { float u = i.td > i.sd ? dot(p, vec2(.5, .86)) : dot(p, vec2(cos(i.ang), sin(i.ang))); return i.kind == 2 ? .8 : pow(.5 + .5 * cos(u * 2.5 + .35 * i.sd * i.sd), .6); }
    float grit(vec2 p) { return noise(p * 2.7) * .5 + noise(p * 6.) * .5; }
    float micro(vec2 p, I i) { vec4 c = cell(p * .12 + uSeed); return mix(1.5 * fbm(p * .09) + .35 * floor(bed(p) * 9.) + 1.5 * shell(p) * smoothstep(-2., -5., i.far) - .8 * smoothstep(.16, .05, length(c.zw)) * step(.7, hash(c.xy)), .55 * ribs(p, i), i.on) + .2 * grit(p); }
    void mat(vec2 p, I i, inout S s) { float b = bed(p), sh = shell(p) * smoothstep(-2., -5., i.far); vec3 g = cA * (.6 + .75 * b) * (.86 + .26 * grit(p)); g = mix(g, cC * 1.1, .45 * sh); g *= 1. - .3 * i.cav; s.alb = mix(g, cB * (.7 + .45 * ribs(p, i)) * (.85 + .3 * fbm(p * .3)), i.on); s.rough = mix(.92, .5, i.on); s.coat = .12 * i.on; }`
  },
  // 泥土：湿润的团粒、小石子和细根，长出来的是活的绿
  soil: {
    sets: [[[0.32, 0.045, 50], [0.8, 0.12, 128], [0.84, 0.11, 115]], [[0.38, 0.065, 38], [0.84, 0.1, 118], [0.9, 0.05, 95]], [[0.25, 0.022, 60], [0.82, 0.1, 140], [0.86, 0.08, 20]]],
    form: { bend: "ooze(p, .07, 2.6)", dome: 5, bevel: 9, rel: 1.75 },
    glsl: `float clod(vec2 p) { float v = 0.; for (int l = 0; l < 4; l++) { float k = .075 * pow(1.95, float(l)); vec2 q = p + 3. * vec2(noise(p * .13), noise(p * .13 + 8.)); vec4 c = cell(q * k + uSeed + float(l) * 7.); v += sqrt(max(0., 1. - dot(c.zw, c.zw) * 2.4)) * (.35 + .8 * hash(c.xy)) / (1. + 1.3 * float(l)); } return v; }
    vec2 stone(vec2 p) { vec4 c = cell(p * .07 + uSeed + 3.); float r = .1 + .2 * hash(c.xy), d = length(c.zw * vec2(1., 1.3)) + .05 * noise(p * .5); return vec2(smoothstep(r, r * .85, d) * sqrt(max(0., 1. - d * d / (r * r))) * step(.74, hash(c.xy + 5.)), hash(c.xy + 6.)); }
    float rootlet(vec2 p) { float v = 0.; for (int k = 0; k < 2; k++) { float n = noise(rot(float(k) * 1.4) * p * .026 + uSeed + float(k) * 5. + .1 * noise(p * .11)); v = max(v, smoothstep(.013, .004, abs(n - .5))); } return v * smoothstep(.45, .6, noise(p * .03 + 9.)); }
    float micro(vec2 p, I i) { return (3.1 * clod(p) + .8 * noise(p * 1.9) + .35 * noise(p * 4.5) + 2.6 * stone(p).x + .7 * rootlet(p)) * (1. - i.on) + .12 * noise(p * .8) * i.on; }
    void mat(vec2 p, I i, inout S s) { float c = clod(p); vec2 t = stone(p); vec3 g = cA * mix(.3, 1.5, smoothstep(.5, 1.6, c)) * (.7 + .6 * noise(p * 3.1)); g = mix(g, mix(vec3(.3, .27, .23), vec3(.6, .55, .47), t.y), smoothstep(.1, .3, t.x)); g = mix(g, vec3(.55, .45, .32), .75 * rootlet(p)); float wet = smoothstep(.5, .68, fbm(p * .03 + uSeed)); g *= 1. - .4 * wet; float v = smoothstep(0., 3., max(i.sd, i.td)); s.alb = mix(g, (i.kind == 1 ? cC : cB) * (.72 + .35 * v), i.on); s.rough = mix(mix(.95, .4, wet), .35, i.on); s.coat = .2 * i.on; s.sss = .7 * i.on; }`
  },
  // 手捏黏土：指纹、按痕，圆鼓鼓的
  plasticine: {
    sets: [[[0.76, 0.1, 210], [0.88, 0.12, 95], [0.7, 0.17, 28]], [[0.8, 0.09, 155], [0.96, 0.02, 90], [0.74, 0.15, 5]], [[0.82, 0.08, 20], [0.52, 0.12, 200], [0.62, 0.13, 145]], [[0.56, 0.12, 285], [0.92, 0.06, 90], [0.8, 0.12, 20]], [[0.9, 0.09, 95], [0.6, 0.15, 30], [0.6, 0.11, 170]]],
    form: { bend: "ooze(p, .07, 3.)", dome: 5, bevel: 13, rel: 1.75 },
    glsl: `float print(vec2 p) { vec4 c = cell(p * .032 + uSeed); vec2 d = rot(hash(c.xy) * 6.) * c.zw / .032; float r = length(d * vec2(1., .72)), w = r + 1.8 * noise(d * .14) + .6 * d.x * step(0., d.x) * .3; return (.5 + .5 * sin(w * 3.6)) * smoothstep(11., 6., r) * step(.35, hash(c.xy + 3.)); }
    float dentAt(vec2 p) { vec4 c = cell(p * .032 + uSeed); return smoothstep(.42, .0, length(c.zw)) * step(.35, hash(c.xy + 3.)); }
    float micro(vec2 p, I i) { return 2.6 * noise(p * .045 + uSeed) + .7 * noise(p * .13) - 1.2 * dentAt(p) * (1. - i.on) + .17 * print(p) + .08 * noise(p * 1.7); }
    void mat(vec2 p, I i, inout S s) { vec3 c = mix(cA, i.kind == 1 ? cC : cB, i.on); s.alb = c * (.93 + .12 * fbm(p * .05 + uSeed)) * (.97 + .06 * print(p)); s.alb = mix(s.alb, cB, .16 * smoothstep(.62, .75, fbm(p * vec2(.02, .07) + uSeed)) * (1. - i.on)); s.sss = .55; s.rough = .46; s.coat = .12; }`
  },
  // 剪纸：一张纸对折着剪，花样绕中心重复，下面衬另一色
  papercut: {
    sets: [[[0.52, 0.19, 27], [0.55, 0.19, 27], [0.96, 0.014, 85]], [[0.42, 0.09, 200], [0.45, 0.09, 200], [0.95, 0.03, 95]], [[0.96, 0.01, 90], [0.97, 0.01, 90], [0.56, 0.12, 250]], [[0.36, 0.08, 285], [0.39, 0.08, 285], [0.9, 0.05, 20]], [[0.95, 0.012, 90], [0.96, 0.01, 90], [0.6, 0.15, 25]]],
    form: { dome: 0, bevel: 0.8, rel: 0 },
    glsl: `float leaf(vec2 p, vec2 c, float a, float l, float w) { vec2 q = rot(-a) * (p - c); float t = clamp(q.x / l, 0., 1.), h = w * sin(3.1416 * pow(t, .8)); return q.x < 0. || q.x > l ? -1. : h - abs(q.y - 1.6 * sin(t * 3.1416)); }
    float hole(vec2 p, I i) { vec2 d = p - 100.; float n = 8. + 2. * floor(uVar * 4.), a = atan(d.y, d.x) + uSeed, sec = 6.2832 / n, f = abs(mod(a, sec) - sec * .5), r = 100. - i.edge * 1.; vec2 q = vec2(r, f * 86.); float v = -1.; v = max(v, leaf(q, vec2(76., 5.), .75 + .3 * uVar, 17., 2.5)); v = max(v, leaf(q, vec2(74., 17.), 2.5, 14., 2.2)); v = max(v, leaf(q, vec2(64., 1.5), .28, 13., 1.8)); v = max(v, 2.2 - length(q - vec2(91.5, 20.))); v = max(v, 1.5 - length(q - vec2(83., 28.))); v = max(v, 1.3 - abs(length(q - vec2(97., 7.)) - 5.)); v = min(v, i.edge - 3.4); float ring = -i.far; v = max(v, min(min(ring - .9, 4.2 - ring), sin((d.x * .9 + d.y * 1.1) * .16 + uSeed) * 3. + 1.4)); return min(v, i.on > .5 ? 9. : ring - .7); }
    float micro(vec2 p, I i) { return -2.1 * smoothstep(-.18, .18, hole(p, i)) + .07 * fbm(p * .7) + .5 * noise(p * .03 + uSeed); }
    void mat(vec2 p, I i, inout S s) { float h = smoothstep(-.22, .22, hole(p, i)); bool ink = i.far > -.2; s.alb = mix(cA * (.94 + .1 * noise(p * vec2(.5, 1.7))), cC * 1.05, h); s.alb = mix(s.alb, cC * 1.1, i.on); s.rough = .92; s.wide = 1.; }`
  },
  // 拼贴：撕开的旧纸、条纹纸、波点纸、字稿叠在一起
  collage: {
    sets: [[[0.88, 0.035, 85], [0.32, 0.07, 255], [0.66, 0.17, 28]], [[0.9, 0.025, 90], [0.38, 0.09, 165], [0.78, 0.12, 60]], [[0.9, 0.025, 60], [0.36, 0.1, 330], [0.64, 0.1, 220]], [[0.9, 0.02, 100], [0.26, 0.02, 270], [0.76, 0.14, 95]]],
    form: { dome: 0, bevel: 0.8, rel: 0.6 },
    glsl: `vec4 sheet(vec2 p) { vec4 r = vec4(0., 9., p); for (int k = 1; k < 8; k++) { float f = float(k); vec2 h = hash2(vec2(f * 3., uSeed)), n = vec2(cos(h.x * 6.283), sin(h.x * 6.283)); vec2 c = 100. + n * (24. + 46. * h.y); vec2 q = rot(hash(h * 9.) * 3.) * (p - c); vec2 sz = 26. + 26. * hash2(h * 5. + f); float d = min(sz.x - abs(q.x), sz.y - abs(q.y)) + 1.6 * (fbm(p * .22 + f * 9.) - .5) * 2.4 + .5 * (noise(p * 1.5) - .5); if (d > 0.) r = vec4(f, d, q); } return r; }
    vec3 print(vec4 t, vec2 p) { float h = hash(vec2(t.x, floor(uSeed) + 2.)); vec2 q = t.zw; vec3 c = cA; if (t.x < .5) return cA * (.85 + .2 * fbm(p * .1)); if (h < .17) c = mix(cC, vec3(.92, .88, .8), smoothstep(-.1, .1, sin(q.x * .95))); else if (h < .34) { vec2 f = fract(q / 7.) - .5; c = mix(cB, cA, smoothstep(.26, .22, length(f))); } else if (h < .54) { float row = floor(q.y / 2.7), w = step(.28, hash(vec2(floor(q.x * .8 + row * 3.), row))) * step(abs(fract(q.y / 2.7) - .5), .22) * step(.3, noise(vec2(q.x * 1.9, row))); c = mix(vec3(.82, .77, .66), vec3(.12), .72 * w); } else if (h < .68) c = cC * .95; else if (h < .82) c = mix(cB, cB * 1.6 + .04, fbm(p * vec2(.05, .5))); else { vec2 g = abs(fract(q / 5.5) - .5); c = mix(vec3(.88, .9, .88), mix(cB, vec3(.7), .5), smoothstep(.46, .485, max(g.x, g.y))); } return c * (.9 + .16 * fbm(p * .3)); }
    float micro(vec2 p, I i) { vec4 t = sheet(p); return .75 * t.x * .55 * (1. - i.on * .0) + .35 * smoothstep(0., .8, t.y) + .22 * fbm(p * .5) + 1.2 * noise(p * .03); }
    void mat(vec2 p, I i, inout S s) { vec4 t = sheet(p); vec3 c = print(t, p); if (t.x > .5) c = mix(vec3(.93, .91, .86), c, smoothstep(.7, 1.1, t.y + .5 * noise(p * 1.1))); float d = max(i.sd, i.td); c = mix(c, vec3(.95, .93, .88), smoothstep(-2.3, -1.9, d + .5 * (noise(p * .9) - .5))); s.alb = mix(c, (i.kind == 1 ? cC : cB) * (.88 + .2 * noise(p * vec2(.6, 2.))), i.on); s.rough = .9; }`
  },
  // 像素世界：一格一格的天空、云和草地
  pixel: {
    sets: [[[0.74, 0.11, 235], [0.98, 0.01, 90], [0.7, 0.2, 25]], [[0.3, 0.09, 280], [0.94, 0.08, 95], [0.74, 0.16, 350]], [[0.8, 0.09, 45], [0.36, 0.1, 300], [0.62, 0.18, 10]], [[0.68, 0.09, 185], [0.98, 0.01, 90], [0.8, 0.14, 80]]],
    form: { dome: 1.5, bevel: 2, rel: 0 },
    glsl: `const float P = 3.2;
    vec4 at(vec2 p) { vec2 g = floor(p / P), c = (g + .5) * P; I j = info(c); float m = max(j.sd, j.td); float on = m > -.45 ? (j.td > j.sd && j.kind == 1 ? 3. : 2.) : 0.; if (on < 1.) for (int n = 0; n < 4; n++) { I k = info(c + P * vec2(n < 2 ? float(n * 2 - 1) : 0., n < 2 ? 0. : float(n * 2 - 5))); if (max(k.sd, k.td) > -.45) on = 1.; } return vec4(g, on, j.edge); }
    vec3 world(vec2 g) { float bayer = mod(g.x + g.y * 2., 4.) / 4., y = g.y / 62.; vec3 c = mix(cA * .72, mix(cA, vec3(.95, .9, .82), .6), clamp(floor((y * 1.5) * 6. + bayer) / 6., 0., 1.)); vec2 q = vec2(g.x * .11 + uSeed, g.y * .2); float cl = noise(q) + .35 * noise(q * 2.3); c = mix(c, vec3(.97), step(.92, cl + .25 * (1. - y)) * .85); float far_ = 39. - floor(9. * noise(vec2(g.x * .07 + uSeed, 1.))), top = 47. - floor(6. * noise(vec2(g.x * .1 + uSeed, 7.))); if (g.y > far_) c = mix(cA, vec3(.1, .3, .2), .45); if (g.y > top) { c = vec3(.13, .42, .12); if (g.y > top + 2.) c = vec3(.34, .19, .09) * (.8 + .4 * step(.6, hash(g))); else if (hash(g) > .7) c *= 1.5; } return c; }
    float micro(vec2 p, I i) { vec4 t = at(p); vec2 f = abs(fract(p / P) - .5); float b = smoothstep(.5, .4, max(f.x, f.y)); return .45 * b + (t.z > 1.5 ? 1.5 * smoothstep(.5, .36, max(f.x, f.y)) : 0.); }
    void mat(vec2 p, I i, inout S s) { vec4 t = at(p); vec3 c = world(t.xy); if (t.w < 5.) c = vec3(.05); else if (t.w < 8.) c = mix(cA, vec3(.95), .5); c = t.z > 2.5 ? cC : t.z > 1.5 ? cB : t.z > .5 ? c * .3 : c; s.alb = c; s.rough = .4; s.coat = .3; if (t.z > 1.5) s.glow = c * .06; }`
  },
  // 积木：带凸点的小砖拼出来的
  brick: {
    sets: [[[0.6, 0.15, 250], [0.98, 0.006, 90], [0.64, 0.21, 28]], [[0.88, 0.15, 95], [0.5, 0.17, 258], [0.62, 0.21, 28]], [[0.62, 0.15, 150], [0.98, 0.006, 90], [0.86, 0.15, 92]], [[0.64, 0.2, 28], [0.98, 0.006, 90], [0.88, 0.14, 95]]],
    form: { dome: 1, bevel: 3, rel: 0 },
    glsl: `const float B = 5.3;
    vec4 stud(vec2 p) { vec2 g = floor(p / B), c = (g + .5) * B; I j = info(c); float best = max(j.sd, j.td), kd = j.td > j.sd && j.kind == 1 ? 2. : 1.; for (int k = 0; k < 4; k++) { I m = info(c + 1.3 * vec2(k % 2 == 0 ? 1. : -1., k < 2 ? 1. : -1.)); if (max(m.sd, m.td) > best) { best = max(m.sd, m.td); kd = m.td > m.sd && m.kind == 1 ? 2. : 1.; } } return vec4(g, best > .1 ? kd : 0., j.edge); }
    float micro(vec2 p, I i) { vec4 t = stud(p); vec2 f = (fract(p / B) - .5) * B; float r = length(f), split = step(.5, hash(floor(t.xy / vec2(2., 1.)) + 2.)); vec2 e = abs(f); if (split > .5) e.x = mod(t.x, 2.) < 1. ? -f.x : f.x; return 1.1 * smoothstep(2.65, 2.4, max(e.x, e.y)) + 1.25 * smoothstep(1.62, 1.35, r) + (t.z > .5 ? 2.2 : 0.); }
    void mat(vec2 p, I i, inout S s) { vec4 t = stud(p); vec3 c = cA * (.93 + .14 * hash(floor(t.xy / vec2(2., 1.)) + 4.)); if (t.z < .5 && hash(floor(t.xy / vec2(2., 1.)) + 9.) > .94) c = mix(cA, cC, .6); if (t.z > 1.5) c = cC; else if (t.z > .5) c = cB; s.alb = c; s.sss = .3; s.rough = .16; s.coat = .8; }`
  },
  // 果冻徽章：像游戏里刚领到的奖励，糖一样透亮
  candy: {
    sets: [[[0.66, 0.2, 355], [0.99, 0.01, 90], [0.93, 0.11, 100]], [[0.7, 0.14, 225], [0.99, 0.01, 90], [0.92, 0.11, 100]], [[0.78, 0.17, 140], [0.99, 0.01, 90], [0.96, 0.09, 105]], [[0.62, 0.19, 295], [0.99, 0.01, 90], [0.9, 0.09, 200]], [[0.78, 0.16, 55], [0.99, 0.01, 90], [0.97, 0.08, 100]]],
    form: { dome: 13, bevel: 17, rim: 6, rimH: 2.2, rel: 1.55 },
    glsl: `float rays(vec2 p) { float a = atan(p.y - 112., p.x - 100.); return smoothstep(-.12, .12, sin(a * (10. + 2. * floor(uVar * 4.)) + uSeed)); }
    vec3 spark(vec2 p) { vec4 c = cell(p * .05 + uSeed); vec2 d = c.zw / .05; float r = 1.4 + 2.4 * hash(c.xy + 1.), star = r - pow(pow(abs(d.x), .55) + pow(abs(d.y), .55), 1.82); return vec3(smoothstep(-.2, .5, star) * step(.62, hash(c.xy))); }
    float micro(vec2 p, I i) { return .3 * noise(p * .05); }
    void mat(vec2 p, I i, inout S s) { float y = p.y / 200., r = rays(p) * smoothstep(8., 40., length(p - vec2(100., 112.))); vec3 c = mix(cA * 1.25 + .03, cA * .72, smoothstep(.1, .9, y)); c *= 1. + .16 * (r - .5) * 2. * .8; c = mix(c, vec3(1.), .85 * spark(p).x * (1. - i.rim)); c = mix(c, mix(cA, vec3(1.), .62), i.rim); c *= 1. - .3 * i.cav; s.alb = mix(c, i.kind == 1 ? cC : cB, i.on); s.glow = cA * .16 * smoothstep(.35, 1., y) * (1. - i.on); s.sss = 1.; s.rough = .06; s.coat = 1.; }`
  },
  // 雕塑：整块白石里凿出的衣褶，图案高高浮起
  statue: {
    sets: [[[0.92, 0.008, 85], [0.97, 0.004, 90], [0.7, 0.012, 250]], [[0.86, 0.02, 60], [0.94, 0.014, 70], [0.66, 0.03, 50]], [[0.46, 0.012, 200], [0.93, 0.006, 120], [0.66, 0.012, 190]]],
    form: { bend: "ooze(p, .05, 2.)", dome: 5, bevel: 6, rel: 2.9 },
    glsl: `float drape(vec2 p) { vec2 c = vec2(100. + 120. * cos(uVar * 6.283), -20.), d = p - c; float a = atan(d.y, d.x), r = length(d); float w = a * 7.5 + 1.9 * noise(vec2(a * 3., r * .017) + uSeed) * 2. + .9 * sin(r * .021 + uSeed), f = abs(fract(w) - .5) * 2.; float amp = .45 + .75 * noise(vec2(floor(w), r * .02 + uSeed)); float sag = .5 + .5 * sin(r * .1 + 3. * f + 2. * noise(p * .03)); return amp * (pow(f, 1.5) * 1.9 + .3 * sag * f); }
    float vein(vec2 p) { vec2 q = p * .014 + uSeed; q += .8 * vec2(fbm(q * 2.), fbm(q * 2. + 4.)); return pow(1. - smoothstep(0., .06, abs(fbm(q * 1.4) - .5)), 2.); }
    float micro(vec2 p, I i) { return 5.2 * drape(p) * smoothstep(-1.5, -17., i.far) * (1. - i.on) + .05 * noise(p * 1.4) + .03 * noise(p * 4.); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on) * (.97 + .06 * fbm(p * .06)); s.alb = mix(s.alb, cC, .3 * vein(p)); s.alb *= 1. - .22 * smoothstep(.75, .1, drape(p)) * (1. - i.on); s.alb *= 1. - .42 * exp(i.far * .22) * (1. - i.on); s.sss = .4; s.rough = .34; s.coat = .18; }`
  },
  // 抽象：圆、弧、线与透明色块彼此平衡
  abstract: {
    sets: [[[0.95, 0.018, 90], [0.24, 0.03, 265], [0.64, 0.18, 28]], [[0.93, 0.025, 95], [0.28, 0.07, 255], [0.76, 0.14, 75]], [[0.3, 0.045, 262], [0.96, 0.015, 90], [0.76, 0.12, 25]], [[0.92, 0.022, 160], [0.27, 0.05, 170], [0.72, 0.13, 350]]],
    form: { dome: 1, bevel: 1.2, rel: 0.45 },
    glsl: `vec3 hueAt(float h) { return h < .28 ? cC : h < .5 ? mix(cB, vec3(.32, .42, .5), .55) : h < .7 ? mix(cC, vec3(.8, .62, .38), .75) : h < .86 ? mix(cC, vec3(.85, .7, .4), .6) : mix(cB, cA, .4); }
    float micro(vec2 p, I i) { return .14 * fbm(vec2(p.x * 1.1, p.y * 1.1)) + .1 * noise(p * vec2(2.6, .6)) + .1 * noise(p * vec2(.6, 2.6)); }
    void mat(vec2 p, I i, inout S s) { vec3 c = cA * (.93 + .1 * fbm(p * .04 + uSeed)); for (int k = 0; k < 8; k++) { float f = float(k); vec2 h = hash2(vec2(f * 5., uSeed)), g = hash2(vec2(f * 9. + 2., uSeed)); vec2 o = 100. + 128. * (h - .5), d = p - o; float r = length(d), R = 9. + 25. * g.x * g.x + (k == 0 ? 20. : 0.), m = 0., a = atan(d.y, d.x); if (g.y < .42) m = smoothstep(.4, -.4, r - R); else if (g.y < .62) m = smoothstep(.4, -.4, abs(r - R) - .7 - 1.8 * h.x); else if (g.y < .8) m = smoothstep(.4, -.4, r - R) * smoothstep(-.02, .02, sin(a * .5 + g.x * 6.)) ; else { vec2 q = rot(h.x * 6.) * d; q.y += .008 * q.x * q.x * (h.y - .5) * 3.; m = smoothstep(.3, -.3, abs(q.y) - .5 - g.x) * smoothstep(46., 44., abs(q.x)); } float grain = .8 + .2 * smoothstep(.25, .6, noise(p * 1.3 + f)); vec3 t = hueAt(hash(h * 7.)); c = mix(c, k % 2 == 0 ? c * mix(vec3(1.), t, .85) + t * .12 : t, m * .82 * grain); }
      c = mix(c, cA, .62 * exp(i.far * .3) * (1. - i.on)); s.alb = mix(c, i.kind == 1 ? cC * .9 : cB, i.on); s.rough = .8; }`
  },
  // 色域：几块边缘模糊的大色块，安静地浮着（罗斯科）
  field: {
    sets: [[[0.42, 0.13, 25], [0.96, 0.025, 85], [0.68, 0.17, 45]], [[0.36, 0.08, 255], [0.95, 0.025, 90], [0.56, 0.1, 200]], [[0.84, 0.1, 85], [0.4, 0.13, 20], [0.78, 0.14, 55]], [[0.3, 0.035, 40], [0.95, 0.03, 70], [0.56, 0.12, 32]], [[0.72, 0.05, 160], [0.3, 0.05, 190], [0.86, 0.05, 110]]],
    form: { bend: "ooze(p, .16, 1.8)", dome: 0.6, bevel: 1.2, rel: 0.5 },
    glsl: `float slab(vec2 p, float a, float b, float k) { float n = 7. * (fbm(p * .05 + k + uSeed) - .5) + 3. * (noise(p * vec2(.6, .2) + k) - .5); return smoothstep(-5., 4., min(min(p.y - a + n, b - p.y + n), min(p.x - 23. + n, 177. - p.x + n))); }
    float brush(vec2 p) { return fbm(p * vec2(.06, .02) + uSeed) * .6 + .4 * noise(p * vec2(.5, .09)); }
    float micro(vec2 p, I i) { return .12 * noise(p * vec2(2.6, .7)) + .12 * noise(p * vec2(.7, 2.6)) + .2 * brush(p); }
    void mat(vec2 p, I i, inout S s) { float m = 74. + 50. * uVar, b = brush(p); vec3 c = cA * (.75 + .4 * b); float a1 = slab(p, 22., m - 5., 3.), a2 = slab(p, m + 5., 178., 8.); vec3 u = uVar > .5 ? cC : mix(cA, cC, .45) * 1.15, v = uVar > .5 ? mix(cA, cC, .4) * .6 : cC; c = mix(c, u * (.72 + .5 * b), a1 * .92); c = mix(c, v * (.72 + .5 * b), a2 * .92); s.alb = mix(c, cB * (.92 + .12 * b), i.on); s.rough = .88; }`
  },
  // 等高线：图案周围的地形一圈圈抬高，每五条一条粗线
  topo: {
    sets: [[[0.94, 0.03, 110], [0.42, 0.09, 45], [0.62, 0.16, 28]], [[0.93, 0.025, 200], [0.36, 0.09, 245], [0.66, 0.16, 30]], [[0.27, 0.035, 230], [0.82, 0.05, 200], [0.78, 0.14, 40]], [[0.95, 0.018, 70], [0.42, 0.08, 160], [0.64, 0.15, 350]]],
    form: { dome: 1, bevel: 1.4, rel: 0.8 },
    glsl: `float land(vec2 p) { vec2 q = p + 10. * vec2(noise(p * .02 + 4.), noise(p * .02 + 9.)); return 2.3 * noise(q * .017 + uSeed) + .75 * noise(q * .04 + uSeed) + .1 * noise(p * .11); }
    float micro(vec2 p, I i) { return 5.5 * land(p) * (1. - i.on) + .08 * noise(p * 1.5); }
    void mat(vec2 p, I i, inout S s) { float h = land(p) * 9., f = abs(fract(h) - .5), w = fwidth(h), t = smoothstep(9., 23., h); float major = mod(floor(h + .5), 5.) < .5 ? 1. : 0., l = smoothstep(w * (.8 + 1.1 * major) + .03, w * .3, .5 - f); vec3 c = mix(mix(cA, cB, .1), mix(cA, cC, .36), t); vec2 g = abs(fract((p - 100.) / 34. + .5) - .5); c = mix(c, cB, .2 * smoothstep(.492, .497, max(g.x, g.y))); float halo = smoothstep(-3.4, -2.2, i.far); c = mix(c, cB, l * mix(.42, .85, major) * (1. - halo)); s.alb = mix(c, i.kind == 1 ? cB : cC, i.on); s.rough = .72; s.coat = .12; }`
  },
  // 喷绘：漏字板加喷漆，边上是飞散的漆点和往下淌的漆
  spray: {
    sets: [[[0.78, 0.008, 90], [0.6, 0.23, 5], [0.7, 0.14, 220]], [[0.42, 0.01, 260], [0.9, 0.19, 118], [0.7, 0.22, 350]], [[0.68, 0.07, 45], [0.98, 0.006, 90], [0.48, 0.12, 235]], [[0.86, 0.02, 200], [0.42, 0.2, 285], [0.74, 0.19, 50]]],
    form: { dome: 1, bevel: 2.4, rel: 0 },
    glsl: `float wall(vec2 p) { vec2 q = p / vec2(26., 11.); q.x += .5 * mod(floor(q.y), 2.); vec2 f = abs(fract(q) - .5) * vec2(26., 11.); return uVar > .5 ? smoothstep(0., .8, min(13. - f.x, 5.5 - f.y) - .35 - .5 * noise(p * .5)) : 1.; }
    float mist(vec2 p, float d, float r) { float v = exp(-max(d, 0.) / r); return smoothstep(1. - v, 1.25 - v, hash(floor(p * 2.3)) * .5 + noise(p * 1.9) * .6); }
    float drip(vec2 p) { float x = floor(p.x / 3.1), v = 0.; if (hash(vec2(x, uSeed)) > .55) { float cx = (x + .5) * 3.1, w = .75 * smoothstep(1.3, .3, abs(p.x - cx)); for (int k = 1; k < 9; k++) { float up = float(k) * 1.9, len = 4. + 13. * hash(vec2(x, 7.)); if (up > len) break; vec4 a = texture(tA, vec2(cx, p.y - up) / 200.); if (a.z > .6) v = max(v, w * 1.4); } } return clamp(v, 0., 1.); }
    float micro(vec2 p, I i) { return 1.1 * wall(p) + .7 * fbm(p * .35) + .25 * noise(p * 2.2) + .3 * max(drip(p), i.on); }
    void mat(vec2 p, I i, inout S s) { vec3 c = cA * (.78 + .36 * fbm(p * .04 + uSeed)) * mix(.72, 1., wall(p)); for (int k = 0; k < 3; k++) { vec2 h = hash2(vec2(float(k), uSeed)); vec2 o = 100. + 110. * (h - .5); float r = 20. + 22. * hash(h), d = length(p - o); c = mix(c, k == 1 ? mix(cB, cA, .25) : cC, .85 * mist(p + float(k) * 40., d - r * .55, r * .3)); } c = mix(c, cA, .5 * exp(i.far * .35)); c = mix(c, cB, .75 * mist(p, -i.far, 2.1)); float m = max(smoothstep(-.5, .4, max(i.sd, i.td)), drip(p)); s.alb = mix(c, (i.kind == 1 && i.td > i.sd ? cC * .8 : cB) * (.95 + .1 * noise(p * .4)), m); s.rough = mix(.92, .4, m); s.coat = .3 * m; }`
  },
  // 海滩：手指在湿沙上划出来的，浪刚退到脚边
  beach: {
    sets: [[[0.82, 0.05, 75], [0.62, 0.055, 65], [0.72, 0.07, 200]], [[0.88, 0.03, 60], [0.68, 0.04, 50], [0.7, 0.08, 185]], [[0.38, 0.012, 260], [0.26, 0.012, 260], [0.6, 0.06, 225]]],
    form: { bend: "ooze(p, .16, 1.5)", dome: 1, bevel: 5, rel: -1.7 },
    glsl: `float shore(vec2 p) { return p.y - (163. + 9. * sin(p.x * .035 + uSeed) + 7. * (noise(p * .05 + uSeed) - .5) * 2.); }
    float foam(vec2 p) { float d = shore(p); vec2 q = p + 4. * vec2(noise(p * .1), noise(p * .1 + 4.)); float e = edgeCell(q * .14 + uSeed), b = edgeCell(q * .3 + 5.); float lace = max(smoothstep(.16, .04, e), .7 * smoothstep(.14, .03, b)); return clamp(smoothstep(-1.2, .8, d) * smoothstep(7., 2., d) + lace * smoothstep(-.5, 2., d) * smoothstep(34., 6., d), 0., 1.); }
    vec2 bit(vec2 p) { vec4 c = cell(p * .06 + uSeed); vec2 d = rot(hash(c.xy) * 6.) * c.zw / .06; float r = 1.2 + 2. * hash(c.xy + 1.), k = length(d * vec2(1., 1.35)); return vec2(sqrt(max(0., 1. - k * k / (r * r))) * step(.8, hash(c.xy + 4.)), .5 + .5 * sin(atan(d.y, d.x + r) * 22.)); }
    float micro(vec2 p, I i) { float d = max(i.sd, i.td), lip = exp(-pow((d + 1.3) / 1.05, 2.)); vec2 b = bit(p) * (1. - i.on); return 1.3 * lip * (.7 + .6 * noise(p * .7)) + .36 * noise(p * 4.4) + .3 * noise(p * 2.) + .9 * noise(p * .05 + uSeed) * 2. + 1.8 * b.x * (.85 + .15 * b.y) + .9 * foam(p) * step(0., shore(p) + 1.); }
    void mat(vec2 p, I i, inout S s) { float wet = smoothstep(-26., -4., shore(p)), sea = smoothstep(0., 9., shore(p)); vec2 b = bit(p) * (1. - i.on); float g = hash(floor(p * 4.6)); vec3 c = mix(cA, cB, max(.75 * wet, .55 * i.on)) * (.8 + .34 * g); c = mix(c, vec3(.1), .5 * step(.985, g)); c = mix(c, mix(vec3(.93, .82, .74), vec3(.97), b.y), smoothstep(.05, .25, b.x)); c = mix(c, cC, .72 * sea); c = mix(c, vec3(.98), .92 * foam(p)); s.alb = c; s.rough = mix(.95, .16, max(wet * .8, sea)); s.coat = .7 * max(wet * .7, sea); }`
  },
  // 蜡染：蜡裂开的地方渗进染料，留下冰纹
  batik: {
    sets: [[[0.34, 0.1, 262], [0.95, 0.018, 90], [0.76, 0.06, 235]], [[0.38, 0.09, 30], [0.94, 0.035, 85], [0.74, 0.1, 55]], [[0.36, 0.07, 175], [0.95, 0.022, 95], [0.74, 0.08, 150]]],
    form: { bend: "ooze(p, .12, 1.8)", dome: 1.6, bevel: 2, rel: 0 },
    glsl: `float ice(vec2 p) { vec2 q = p + 6. * vec2(noise(p * .07), noise(p * .07 + 6.)) + 1.2 * noise(p * .5); float a = edgeCell(q * .036 + uSeed), b = edgeCell(q * .09 + uSeed + 5.); return max(smoothstep(.045, .0, a) * (.4 + .6 * noise(p * .2)), .7 * smoothstep(.06, .0, b) * smoothstep(.35, .7, noise(p * .05 + 3.))); }
    float cloth(vec2 p) { return .5 + .25 * sin(p.x * 3.4) + .25 * sin(p.y * 3.4); }
    float motif(vec2 p, I i) { vec2 d = p - 100.; float n = 14. + 2. * floor(uVar * 5.), a = atan(d.y, d.x) + uSeed, t = abs(fract(a * n / 6.2832) - .5) * 2., v = 0.; v = max(v, smoothstep(.5, -.3, abs(i.edge - 12.5 - 3.6 * cos(t * 3.1416)) - .7)); v = max(v, smoothstep(.4, -.4, length(vec2((t - 1.) * 88. * 3.1416 / n, i.edge - 8.)) - 1.7)); v = max(v, smoothstep(.4, -.4, abs(i.edge - 4.) - .7)); vec4 c = cell(p * .085 + uSeed); float r = length(c.zw) / .085; return max(v, smoothstep(.3, -.3, abs(r - 1.7) - .38) * step(.62, hash(c.xy)) * smoothstep(20., 23., i.edge) * smoothstep(-4., -6., i.far)); }
    float micro(vec2 p, I i) { return .24 * cloth(p) + 1.4 * noise(p * .03 + uSeed); }
    void mat(vec2 p, I i, inout S s) { float d = max(i.sd, i.td) + .45 * (noise(p * .8) - .5), w = max(smoothstep(-.4, .5, d), motif(p, i)), k = ice(p); vec3 dye = cA * (.78 + .45 * fbm(p * .035 + uSeed)); s.alb = mix(dye, mix(cC, cB, smoothstep(0., 1.2, d + 1.2 * step(i.far, -4.))), w); s.alb = mix(s.alb, dye, .7 * k * w); s.alb = mix(s.alb, cC, .28 * k * (1. - w)); s.alb *= .88 + .16 * cloth(p); s.rough = .95; }`
  },
  // 手工花砖：一块块切好的釉砖拼成星形花纹
  zellige: {
    sets: [[[0.42, 0.1, 250], [0.95, 0.015, 95], [0.6, 0.09, 190]], [[0.46, 0.09, 170], [0.95, 0.015, 95], [0.8, 0.1, 85]], [[0.5, 0.13, 30], [0.96, 0.015, 90], [0.4, 0.07, 240]]],
    form: { dome: 2, bevel: 3, rel: 1 },
    glsl: `vec3 tile(vec2 p) { vec2 q = (rot(.785 * floor(uVar * 2.)) * (p - 100.)) / 30. + .5; vec2 g = floor(q), f = abs(fract(q) - .5) * 30.; if (f.y > f.x) f = f.yx; vec2 e = vec2(f.x + f.y, f.x - f.y) * .7071; float star = max(f.x, e.x) ; float d1 = min(max(f.x, f.y), e.x) - 6.4, d2 = f.x + f.y * .42 - 12.8; float id = d1 < 0. ? 0. : d2 < 0. ? (e.y > 5.2 ? 1. : 2.) : 3.; float gap = min(abs(d1), abs(d2)); if (id > .5 && id < 2.5) gap = min(gap, abs(e.y - 5.2)); return vec3(id, gap, hash(g + id * 3. + floor(atan(fract(q.y) - .5, fract(q.x) - .5) * 1.273 + 9.) * 7.)); }
    float micro(vec2 p, I i) { vec3 t = tile(p); return (1.1 * smoothstep(.1, .8, t.y) + .5 * noise(p * .16 + t.z * 40.)) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { vec3 t = tile(p); vec3 c = t.x < .5 ? cC : t.x < 1.5 ? cA : t.x < 2.5 ? cA * .5 : mix(cB, cC, .6) * .8; c *= .68 + .55 * t.z; float j = smoothstep(.1, .45, t.y); c = mix(vec3(.6, .57, .5), c, j) * (1. - .6 * exp(i.far * .28)); s.alb = mix(c, cB, i.on); j = max(j, i.on); s.under = vec3(hash2(vec2(t.z, 2.)) - .5, 0.) * .16 * (1. - i.on); s.rough = mix(.9, .09, j); s.coat = j; }`
  }
} satisfies Record<string, Material>;
