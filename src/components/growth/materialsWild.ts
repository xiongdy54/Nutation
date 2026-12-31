// v49.300 / D473：漆艺、珐琅、金工、自然纹理与现代绘画。写法见 materials.ts。
import type { Material } from "./materials";
const flat = "float micro(vec2 p, I i) { return 0.; }";

export const WILD = {
  // 犀皮漆：几十层色漆磨平后露出的流纹
  xipi: {
    sets: [[[0.4, 0.14, 28], [0.95, 0.012, 90], [0.7, 0.13, 60]], [[0.36, 0.07, 170], [0.95, 0.012, 90], [0.72, 0.1, 120]], [[0.34, 0.09, 262], [0.95, 0.012, 90], [0.7, 0.1, 215]]],
    form: { bend: "ooze(p, .05, 4.)", dome: 11, bevel: 9, rel: 0.5 },
    glsl: `float lay(vec2 p) { vec2 q = p * vec2(.02, .028) + uSeed; return fbm(q + .7 * vec2(noise(q * 2.), noise(q * 2. + 4.))) * 17. + .4 * noise(p * .3); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { float v = lay(p), k = floor(v), f = fract(v), w = min(fwidth(v), .5), h = mod(k, 4.); vec3 a = h < 1. ? cA : h < 2. ? cC : h < 3. ? cA * .55 : vec3(.012), b = h < 1. ? cC : h < 2. ? cA * .55 : h < 3. ? vec3(.012) : cA; s.alb = mix(mix(a, b, smoothstep(1. - w - .08, 1., f)), cB, i.on); s.rough = .08; s.coat = 1.; }`
  },
  // 掐丝珐琅：银丝围出一格一格，填进釉料
  cloisonne: {
    sets: [[[0.46, 0.1, 235], [0.94, 0.02, 95], [0.6, 0.17, 25]], [[0.46, 0.08, 195], [0.95, 0.02, 95], [0.7, 0.1, 45]], [[0.34, 0.08, 262], [0.95, 0.02, 95], [0.74, 0.08, 70]], [[0.86, 0.03, 95], [0.42, 0.1, 235], [0.58, 0.16, 25]]],
    form: { dome: 9, bevel: 4, rim: 4.4, rimH: 1.2, rel: 0.35 },
    glsl: `vec4 wire(vec2 p) { vec4 c = cell(p * .04 + uSeed); float r = length(c.zw) / .04, a = atan(c.w, c.z), e = edgeCell(p * .04 + uSeed) / .04, sd = hash(c.xy) > .5 ? 1. : -1.; float sp = abs(fract(r * .17 + sd * a / 6.283) - .5) / .17, on = smoothstep(.62, .3, abs(sp - 0.)) * step(1.2, r) * step(r, 8.6) * step(1.3, e); return vec4(c.xy, max(on, smoothstep(.75, .4, e)) * smoothstep(-1.6, -2.2, i_sd) * smoothstep(-1.6, -2.2, i_td), r); }
    float line(vec2 p, I i) { return max(max(wire(p).z, smoothstep(1., .55, abs(i.far + .4))), i.rim); }
    float micro(vec2 p, I i) { return .5 * line(p, i) + .06 * noise(p * .4); }
    void mat(vec2 p, I i, inout S s) { vec4 c = wire(p); float l = line(p, i), h = hash(c.xy + 5.), g = .85 + .3 * noise(p * 1.9); vec3 t = h < .6 ? cA : h < .82 ? mix(cA, vec3(.75, .85, .8), .5) : cC; t = mix(t * .7, t * 1.2, smoothstep(0., 10., c.w)); t = mix(t, i.kind == 1 ? cC : cB, i.on) * g; s.alb = mix(t, vec3(.86, .87, .88), l); s.metal = l; s.rough = mix(.16, .16, l); s.coat = .8 * (1. - l); s.sss = .2 * (1. - l); }`
  },
  // 曜变：黑釉里浮着带蓝晕的星斑
  yohen: {
    sets: [[[0.16, 0.03, 265], [0.92, 0.012, 230], [0.62, 0.15, 250]], [[0.17, 0.035, 200], [0.92, 0.012, 200], [0.68, 0.12, 190]], [[0.18, 0.045, 320], [0.93, 0.012, 320], [0.62, 0.15, 310]]],
    form: { bend: "ooze(p, .1, 2.4)", dome: 12, bevel: 9, rel: 0.8 },
    glsl: `vec3 spot(vec2 p) { vec3 v = vec3(0.); for (int l = 0; l < 3; l++) { float k = .042 * pow(1.7, float(l)); vec4 c = cell(p * k + uSeed + float(l) * 7.); float r = (.1 + .2 * hash(c.xy)) * step(.35, hash(c.xy + 4.)) + 1e-4, d = length(c.zw) * (1. + .3 * (noise(p * .3) - .5)); float body = smoothstep(r, r * .8, d), halo = exp(-max(d - r, 0.) * 13.) * step(.01, r); v.x = max(v.x, body); v.y = max(v.y, halo); v.z += hash(c.xy + 2.) * body; } return v; }
    float micro(vec2 p, I i) { return .3 * noise(p * .06) + .25 * spot(p).x * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { vec3 t = spot(p) * (1. - i.on); vec3 ir = irid(.55 * t.y + .3 * dot(uL.xy, vec2(1., .6)) + .5 * fbm(p * .02 + uSeed) + uVar); vec3 halo = cC * mix(vec3(.7), ir * 1.5, .45); s.alb = mix(cA * .6, halo * .8, t.y * .75); s.glow = halo * t.y * t.y * .16 * (1. - t.x); s.alb = mix(s.alb, mix(vec3(.05, .06, .09), vec3(.62, .66, .66), .35 + .5 * noise(p * .9)) , t.x * .8); s.alb = mix(s.alb, cB, i.on); s.rough = .05; s.coat = 1.; s.sss = .3 * i.on; }`
  },
  // 水磨石：彩色石子嵌在灰浆里磨平
  terrazzo: {
    sets: [[[0.94, 0.012, 90], [0.42, 0.07, 170], [0.7, 0.12, 30]], [[0.9, 0.02, 20], [0.4, 0.09, 350], [0.6, 0.07, 170]], [[0.34, 0.02, 250], [0.95, 0.01, 90], [0.74, 0.09, 30]], [[0.86, 0.03, 165], [0.98, 0.006, 90], [0.52, 0.08, 220]]],
    form: { dome: 3, bevel: 4, rel: 0.75 },
    glsl: `vec3 chip(vec2 p) { vec3 r = vec3(0.); for (int l = 0; l < 3; l++) { float k = .058 * pow(1.8, float(l)); vec2 q = p * k + uSeed + float(l) * 5. + .3 * noise(p * .1); vec4 c = cell(q); float h = hash(c.xy + 8.); if (h > .35 && r.x < .5) { float e = edgeCell(q), w = fwidth(p.x) * k; r = vec3(smoothstep(.07 - w, .07 + w, e - .1 * hash(c.xy)), hash(c.xy + 1.), h); } } return r; }
    ${flat}
    void mat(vec2 p, I i, inout S s) { vec3 c = chip(p); vec3 t = c.y < .3 ? cC : c.y < .5 ? mix(cA, vec3(.02), .7) : c.y < .7 ? mix(cC, vec3(.9), .55) : c.y < .85 ? mix(cC * .5, cA, .15) : mix(cA, vec3(.45), .5); t *= .85 + .3 * fbm(p * .35); s.alb = mix(cA * (.94 + .1 * noise(p * 2.5)), t, c.x); s.alb = mix(s.alb, cB, i.on); s.rough = .28; s.coat = .2; }`
  },
  // 苔藓：一团团绒绒的绿，石头做的图案嵌在里面
  moss: {
    sets: [[[0.5, 0.11, 130], [0.93, 0.01, 90], [0.7, 0.14, 118]], [[0.42, 0.085, 150], [0.92, 0.012, 85], [0.66, 0.12, 135]], [[0.5, 0.09, 122], [0.95, 0.01, 85], [0.72, 0.11, 115]]],
    form: { bend: "ooze(p, .32, 2.2)", dome: 3, bevel: 7, rel: 1.55 },
    glsl: `float tuft(vec2 p) { float v = 0.; for (int l = 0; l < 3; l++) { float k = .06 * pow(2.1, float(l)); vec4 c = cell(p * k + uSeed + float(l) * 3.); v += max(0., 1. - length(c.zw) * 1.35) * (.6 + .6 * hash(c.xy)) * (l == 0 ? 1. : l == 1 ? .55 : .32); } return v; }
    float micro(vec2 p, I i) { return mix(3.6 * tuft(p) + .9 * noise(p * 2.3), .25 * fbm(p * .3), i.on); }
    void mat(vec2 p, I i, inout S s) { float t = tuft(p), n = noise(p * 2.7); vec3 g = mix(cA * .25, cA, smoothstep(.35, 1.05, t)); g = mix(g, cC, smoothstep(.85, 1.5, t + .4 * n)); g = mix(g, cC * vec3(1.35, 1.1, .8), step(.93, hash(floor(p * 1.3))) * smoothstep(.8, 1.2, t)); s.alb = mix(g, cB * (.8 + .3 * fbm(p * .15)), i.on); s.rough = .9; s.sss = .45 * (1. - i.on); s.sheen = .6 * (1. - i.on); }`
  },
  // 白桦：横向皮孔，图案是烙进去的
  birch: {
    sets: [[[0.93, 0.012, 80], [0.34, 0.045, 45], [0.36, 0.03, 50]], [[0.88, 0.025, 60], [0.3, 0.05, 35], [0.36, 0.04, 40]], [[0.9, 0.012, 200], [0.32, 0.03, 220], [0.38, 0.015, 230]]],
    form: { bend: "ooze(p, .3, 1.1)", dome: 6, bevel: 5, rel: -0.8 },
    glsl: `float slit(vec2 p) { float v = 0.; for (int l = 0; l < 2; l++) { vec2 k = vec2(.034, .13) * (1. + .9 * float(l)); vec4 c = cell(p * k + uSeed + float(l) * 9.); vec2 d = c.zw / vec2(.16 + .3 * hash(c.xy), .13); v = max(v, smoothstep(1., .5, length(d) + .35 * (noise(p * vec2(.4, 1.6)) - .5)) * step(.42, hash(c.xy + 2.))); } return v; }
    float peel(vec2 p) { return smoothstep(.02, .0, abs(noise(p * vec2(.016, .07) + uSeed + 4.) - .5)); }
    float micro(vec2 p, I i) { return .5 * slit(p) + .7 * step(.5, noise(p * vec2(.016, .07) + uSeed + 4.)) + .3 * fbm(p * vec2(.1, .8)); }
    void mat(vec2 p, I i, inout S s) { float l = slit(p), n = step(.5, noise(p * vec2(.016, .07) + uSeed + 4.)); s.alb = mix(cA * vec3(.86, .78, .68), cA, n) * (.84 + .24 * fbm(p * vec2(.06, .6))); s.alb = mix(s.alb, cC * .8, .85 * l); s.alb *= 1. - .4 * peel(p); float char_ = exp(-max(-max(i.sd, i.td), 0.) * .9) * (1. - i.on); s.alb = mix(s.alb, vec3(.24, .12, .05), .5 * char_); s.alb = mix(s.alb, cB * (.6 + .6 * fbm(p * .3)), i.on); s.rough = .8; }`
  },
  // 闪蝶翅：细密鳞片的结构色，暗脉穿行其间
  morpho: {
    sets: [[[0.56, 0.16, 250], [0.96, 0.01, 220], [0.8, 0.11, 205]], [[0.58, 0.12, 195], [0.96, 0.01, 180], [0.84, 0.12, 165]], [[0.5, 0.16, 295], [0.96, 0.01, 300], [0.74, 0.13, 330]]],
    form: { dome: 8, bevel: 5, rel: 0.95 },
    glsl: `vec4 scale(vec2 p) { vec2 q = rot(uVar * 3.) * p / vec2(1.7, 2.4); float r = floor(q.y); q.x += .5 * mod(r, 2.); return vec4(floor(q.x), r, fract(q.x) - .5, fract(q.y)); }
    float vein(vec2 p) { vec2 c = vec2(100. + 150. * cos(uVar * 6.283), 100. + 150. * sin(uVar * 6.283)), d = p - c; float a = atan(d.y, d.x) + .05 * noise(p * .03), r = length(d); return smoothstep(1.5, .5, abs(fract(a * 7.) - .5) / 7. * r) + .8 * smoothstep(1.1, .4, abs(r - 135. - 14. * cos(a * 44.))); }
    float micro(vec2 p, I i) { vec4 t = scale(p); return (.35 * t.w + .3 * (1. - 4. * t.z * t.z) + .8 * vein(p)) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { vec4 t = scale(p); float h = hash(t.xy), v = clamp(vein(p), 0., 1.), a = .5 + .5 * sin(dot(p - 100., vec2(.6, -.8)) * .03 + uL.x * 3. - uL.y * 3. + uSeed), rim = smoothstep(13., 3., i.edge + 5. * noise(p * .1)); vec3 c = mix(cA * .7, cC, a * a) * (.75 + .5 * h) * (.75 + .3 * t.w); c = mix(c, vec3(.015), max(v * .85, rim)); s.alb = mix(c, cB, i.on); s.metal = .72 * (1. - i.on) * (1. - rim); s.rough = mix(.34, .4, i.on); s.under = .22 * vec3(hash2(t.xy) - .5, 0.) * (1. - i.on); s.sss = .4 * i.on; }`
  },
  // 脑珊瑚：回环的沟脊
  coral: {
    sets: [[[0.76, 0.11, 25], [0.97, 0.012, 80], [0.5, 0.12, 18]], [[0.8, 0.07, 185], [0.98, 0.01, 90], [0.46, 0.08, 195]], [[0.84, 0.06, 95], [0.44, 0.09, 330], [0.56, 0.08, 70]], [[0.7, 0.09, 310], [0.97, 0.01, 90], [0.42, 0.1, 300]]],
    form: { bend: "ooze(p, .17, 3.)", dome: 7, bevel: 7, rel: 1.35 },
    glsl: `float maze(vec2 p) { float v = 0.; vec2 q = p + 5. * vec2(noise(p * .05 + uSeed), noise(p * .05 + 5.)); for (int k = 0; k < 7; k++) { float a = float(k) * .8976 + uSeed; v += cos(dot(q, vec2(cos(a), sin(a))) * .62 + hash(vec2(float(k), uSeed)) * 6.283); } return smoothstep(-1.5, 1.5, v); }
    float micro(vec2 p, I i) { float m = maze(p); return (2.6 * smoothstep(.05, .85, m) + .22 * noise(p * 3.)) * smoothstep(-1.2, -5., i.far) + i.on * (.9 * smoothstep(.12, .4, length(cell(p * .5).zw)) + .2 * noise(p * 3.)); }
    void mat(vec2 p, I i, inout S s) { float m = smoothstep(.1, .85, maze(p)); s.alb = mix(mix(cC, cA, m) * (.86 + .24 * noise(p * 2.4)) * (1. - .5 * exp(i.far * .25)), cB, i.on); s.sss = .5; s.rough = .72; }`
  },
  // 点彩：近看是一颗颗纯色小点，远看成形（修拉）
  seurat: {
    sets: [[[0.76, 0.07, 215], [0.36, 0.1, 262], [0.8, 0.13, 55]], [[0.8, 0.08, 130], [0.38, 0.09, 330], [0.78, 0.13, 65]], [[0.86, 0.06, 70], [0.38, 0.09, 200], [0.68, 0.15, 25]], [[0.42, 0.09, 270], [0.93, 0.06, 90], [0.74, 0.12, 350]]],
    form: { dome: 0, bevel: 1.5, rel: 0 },
    glsl: `vec4 dots(vec2 p) { vec4 r = vec4(-1.); for (int l = 0; l < 4; l++) { float k = .4; vec2 q = rot(float(l) * .7) * p * k + float(l) * 17.; vec2 g = floor(q), h = hash2(g + uSeed), o = g + .5 + .5 * (h - .5); float d = length(q - o); if (d < .47) r = vec4(inverse(rot(float(l) * .7)) * ((o - float(l) * 17.) / k), hash(g + 3. + float(l)), 1. - d / .47); } return r; }
    float micro(vec2 p, I i) { return .75 * sqrt(max(dots(p).w, 0.)) + .1 * noise(p * 3.); }
    void mat(vec2 p, I i, inout S s) { vec4 d = dots(p); vec2 c = d.w > 0. ? d.xy : p; I j = info(c); float h = d.z, g = smoothstep(30., 170., c.y + 26. * (fbm(c * .03 + uSeed) - .5)); vec3 t = mix(mix(cA, vec3(.92), .35), cA * .75, g); t = mix(t, cC, step(1. - .5 * exp(-pow((c.y - 80. - 50. * uVar) / 28., 2.)), h)); t = h < .14 ? t.zxy : h < .24 ? mix(t, vec3(.95), .6) : t; if (max(j.sd, j.td) > -.4) { t = j.td > j.sd && j.kind == 1 ? cC : cB; t = h < .16 ? t * 1.7 + .03 : h < .3 ? mix(t, t.yzx, .5) : t; } else if (max(j.sd, j.td) > -4. && h > .55) t = mix(t, vec3(.95, .93, .85), .55); s.alb = d.w > 0. ? t : cA * 1.1; s.rough = .6; s.coat = .1; }`
  },
  // 流体丙烯：颜料互相推开，留下一圈圈细胞
  pour: {
    sets: [[[0.4, 0.1, 235], [0.98, 0.006, 90], [0.74, 0.11, 195]], [[0.3, 0.06, 255], [0.98, 0.008, 90], [0.72, 0.09, 45]], [[0.36, 0.08, 180], [0.98, 0.006, 90], [0.78, 0.1, 150]], [[0.36, 0.09, 25], [0.98, 0.006, 90], [0.82, 0.05, 70]]],
    form: { bend: "ooze(p, .045, 6.) + ooze(p, .14, 2.)", dome: 6, bevel: 9, rel: 0.95 },
    glsl: `vec3 run(vec2 p) { vec2 q = rot(uVar * 6.) * p * .0085 + uSeed; vec2 a = vec2(fbm(q), fbm(q + 5.2)), b = vec2(fbm(q + 3. * a + 1.7), fbm(q + 3. * a + 8.3)); float v = fbm(q + 3.2 * b); vec2 z = p * .07 + 2.6 * b + uSeed; return vec3(v, length(b), edgeCell(z)); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { vec3 r = run(p); float v = r.x * 9. + r.y * 2., f = fract(v), w = min(fwidth(v), .5); float k = mod(floor(v), 4.); vec3 a = k < 1. ? cA : k < 2. ? cC : k < 3. ? cA * .35 : vec3(.88), b = k < 1. ? cC : k < 2. ? cA * .35 : k < 3. ? vec3(.88) : cA; vec3 c = mix(a, b, smoothstep(.8 - w, 1., f)); float cells = smoothstep(.46, .56, fbm(p * .02 + uSeed + 9.)); c = mix(c, mix(cC, vec3(.94), .5), cells * smoothstep(.09, .03, r.z)); c *= 1. - .75 * exp(i.far * .18) * (1. - i.on); s.alb = mix(c, cB * 1.08, i.on); s.rough = .32; s.coat = .28; }`
  },
  // 磁流体：黑亮的液体立起一圈圈尖峰
  ferro: {
    sets: [[[0.16, 0.012, 265], [0.95, 0.005, 250], [0.95, 0.005, 250]], [[0.2, 0.05, 262], [0.95, 0.006, 250], [0.95, 0.006, 250]], [[0.2, 0.06, 350], [0.95, 0.008, 0], [0.95, 0.008, 0]]],
    form: { dome: 9, bevel: 12, rel: 1.3 },
    glsl: `float spike(vec2 p) { vec2 q = rot(uVar * 1.) * (p - 100.) / (8.4 + 2. * uVar); vec2 a = vec2(q.x + q.y * .5774, q.y * 1.1547), g = floor(a + .5); float d = 9.; for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) { vec2 c = g + vec2(x, y); vec2 w = vec2(c.x - c.y * .5, c.y * .866); d = min(d, length(q - w)); } return exp(-d * 4.6) * 1.35 + .3 * max(0., 1. - d * 1.6); }
    float micro(vec2 p, I i) { float m = max(i.sd, i.td); return 5. * spike(p) * smoothstep(-1., -7., i.far) * smoothstep(4., 24., i.edge) * (1. - i.on) + .3 * noise(p * .04); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on); s.metal = i.on; s.rough = mix(.04, .05, i.on); s.coat = 1. - i.on; }`
  },
  // 碳纤维：丝束二上二下，光随着走向明灭
  carbon: {
    sets: [[[0.34, 0.006, 250], [0.95, 0.004, 250], [0.95, 0.004, 250]], [[0.36, 0.05, 258], [0.95, 0.006, 250], [0.95, 0.006, 250]], [[0.34, 0.06, 18], [0.95, 0.006, 20], [0.95, 0.006, 20]]],
    form: { dome: 10, bevel: 7, rel: 1 },
    glsl: `vec3 tow(vec2 p) { vec2 q = rot(.785 * step(.5, uVar)) * p / 6.2, g = floor(q), f = fract(q) - .5; float up = mod(g.x + g.y, 4.) < 2. ? 1. : 0.; return vec3(up, up > .5 ? f.x : f.y, up > .5 ? q.x : q.y); }
    ${flat}
    void mat(vec2 p, I i, inout S s) { vec3 t = tow(p); float fine = .7 + .5 * noise(vec2(t.z * 26., 1.)); vec2 d = t.x > .5 ? vec2(0., 1.) : vec2(1., 0.); d = d * rot(-.785 * step(.5, uVar)); float m = 1. - i.on; float sweep = .5 + .5 * sin(dot(p - 100., d) * .028 + uL.x * 3. + (t.x > .5 ? 0. : 2.4)); s.alb = mix(cA * fine * (.22 + 1.5 * sweep * sweep) * (1. - 1.7 * t.y * t.y), cB, i.on); s.metal = 1.; s.rough = mix(.34, .04, i.on); s.ani = d * .45 * m; s.coat = m; s.under = m * .35 * vec3(t.x > .5 ? t.y : 0., t.x > .5 ? 0. : -t.y, 0.); }`
  },
  // 纯色颜料：一整块未加胶的色粉，吸光而浓烈（克莱因）
  klein: {
    sets: [[[0.4, 0.22, 264], [0.62, 0.17, 262], [0.62, 0.17, 262]], [[0.62, 0.18, 35], [0.72, 0.15, 38], [0.72, 0.15, 38]], [[0.52, 0.12, 165], [0.63, 0.12, 163], [0.63, 0.12, 163]], [[0.46, 0.15, 27], [0.55, 0.15, 28], [0.55, 0.15, 28]]],
    form: { bend: "ooze(p, .2, 1.2)", dome: 3, bevel: 7, rel: 1.6 },
    glsl: `float micro(vec2 p, I i) { return 1.5 * fbm(p * .16 + uSeed) + .4 * noise(p * 2.2) + .22 * noise(p * 5.); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cA, cB, i.on) * (.88 + .3 * noise(p * 3.4)); s.rough = 1.; s.sheen = .5; s.sss = .3; }`
  },
  // 墨流：墨与水一圈圈推开，几乎只有线
  sumi: {
    sets: [[[0.965, 0.006, 90], [0.3, 0.02, 260], [0.56, 0.12, 25]], [[0.955, 0.008, 90], [0.36, 0.08, 250], [0.6, 0.1, 350]], [[0.96, 0.008, 90], [0.36, 0.05, 170], [0.62, 0.11, 35]]],
    form: { bend: "ooze(p, .05, 3.6)", dome: 1, bevel: 1, rel: 0 },
    glsl: `float ring(vec2 p) { vec2 q = p + 34. * (vec2(fbm(p * .013 + uSeed), fbm(p * .013 + uSeed + 7.)) - .5) + 7. * (vec2(noise(p * .05), noise(p * .05 + 3.)) - .5); vec2 a = 100. + 80. * (hash2(vec2(uSeed, 1.)) - .5), b = 100. + 110. * (hash2(vec2(uSeed, 6.)) - .5); return min(length(q - a), length(q - b) + 12.); }
    float micro(vec2 p, I i) { return .22 * fbm(p * .7); }
    void mat(vec2 p, I i, inout S s) { float d = ring(p), v = d * .23, f = fract(v), w = min(fwidth(v), .4), dens = .12 + .75 * pow(noise(vec2(d * .035, 3.) + p * .008 + uSeed), 1.6), gap = smoothstep(0., 7., -i.far); float l = smoothstep(.16 + .3 * hash(vec2(floor(v), 2.)) + w, .06, min(f, 1. - f) ) * dens + .16 * smoothstep(1., 0., f) * dens; float m = smoothstep(-.4, .5, max(i.sd, i.td) + .3 * (noise(p * .9) - .5)); s.alb = cA * 2.2; s.alb = mix(s.alb, cB, clamp(l * gap, 0., 1.)); vec3 ink = i.kind == 1 ? cC : cB; s.alb = mix(s.alb, mix(ink, cA, .04 + .2 * fbm(p * .13 + uSeed)), m); s.rough = .95; }`
  },
  // 锤纹银：一锤一锤敲出来的小凹面
  hammered: {
    sets: [[[0.88, 0.006, 250], [0.95, 0.004, 250], [0.95, 0.004, 250]], [[0.74, 0.07, 40], [0.95, 0.008, 40], [0.95, 0.008, 40]], [[0.6, 0.02, 262], [0.94, 0.006, 260], [0.95, 0.004, 250]]],
    form: { dome: 9, bevel: 6, rel: 1.3 },
    glsl: `float dent(vec2 p) { float k = .1 + .05 * uVar; vec2 q = p * k + uSeed, i = floor(q), f = fract(q); float s = 0.; for (int y = -2; y < 3; y++) for (int x = -2; x < 3; x++) { vec2 g = vec2(x, y), r = g + .5 + .7 * (hash2(i + g) - .5) - f; s += exp(-9. * dot(r, r)); } return -log(s) / 9. / (k * k); }
    float micro(vec2 p, I i) { return .015 * dent(p) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { s.metal = 1.; s.alb = mix(cA, cB, i.on); s.alb *= 1. - .72 * exp(i.far * .3) * (1. - i.on); s.rough = mix(.1, .03, i.on); }`
  },
  // 花丝：细银丝拧成麻花，盘成卷草，底下是熏黑的银
  filigree: {
    sets: [[[0.24, 0.01, 260], [0.95, 0.004, 250], [0.88, 0.006, 250]], [[0.26, 0.05, 262], [0.95, 0.006, 250], [0.88, 0.01, 250]], [[0.27, 0.055, 170], [0.95, 0.006, 200], [0.88, 0.01, 180]]],
    form: { dome: 9, bevel: 3, rim: 4, rimH: 1.8, rel: 1.3 },
    glsl: `vec2 wire(vec2 p) { vec4 c = cell(p * .054 + uSeed); float r = length(c.zw) / .054, a = atan(c.w, c.z), e = edgeCell(p * .054 + uSeed) / .054, sd = hash(c.xy) > .5 ? 1. : -1., t = abs(fract(r * .27 + sd * a / 6.283) - .5) / .27; float w = max(bump(.95 - t, .95) * step(1.4, e) * step(.9, r), bump(1.1 - e, 1.1)); w = max(w, bump(1.5 - r, 1.5) * 1.2); return vec2(w, r * a * 1.6 + r); }
    float micro(vec2 p, I i) { vec2 w = wire(p); return (1.5 * w.x + .2 * w.x * sin((p.x + p.y) * 4.2)) * smoothstep(-2.2, -3.6, i.far) * (1. - i.rim); }
    void mat(vec2 p, I i, inout S s) { float w = smoothstep(.12, .5, wire(p).x) * smoothstep(-2.2, -3.6, i.far), m = max(max(i.on, i.rim), w); s.metal = mix(.3, 1., m); s.alb = mix(cA, mix(cC, cB, max(i.on, i.rim)), m); s.rough = mix(.6, mix(.16, .04, i.on), m); }`
  },
  // 木目金：几种金属叠锻后磨出的木纹
  mokume: {
    sets: [[[0.6, 0.09, 40], [0.94, 0.005, 250], [0.82, 0.008, 250]], [[0.42, 0.03, 300], [0.94, 0.006, 300], [0.74, 0.05, 35]], [[0.5, 0.05, 235], [0.94, 0.005, 240], [0.84, 0.008, 240]]],
    form: { dome: 9, bevel: 5, rel: 1.15 },
    glsl: `float grain(vec2 p) { vec2 q = rot(uVar * 3.) * p * vec2(.011, .027) + uSeed; vec4 c = cell(q * 1.5); return (fbm(q + .4 * noise(q * 3.)) * 11. + 3.4 * exp(-dot(c.zw, c.zw) * 7.)) ; }
    float micro(vec2 p, I i) { return .1 * smoothstep(.2, .8, abs(fract(grain(p)) - .5) * 2.) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { float v = grain(p), f = fract(v), w = min(fwidth(v), .4), k = mod(floor(v), 3.); vec3 a = k < 1. ? cA : k < 2. ? cC : cA * .4, b = k < 1. ? cC : k < 2. ? cA * .4 : cA; s.metal = 1.; s.alb = mix(mix(a, b, smoothstep(.85 - w, 1., f)) * (1. - .7 * exp(i.far * .24)), cB, i.on); s.rough = mix(.24, .04, i.on); }`
  },
  // 沙丘：风吹出的细浪，斜阳压得很低
  dune: {
    sets: [[[0.84, 0.055, 65], [0.96, 0.014, 85], [0.5, 0.07, 40]], [[0.8, 0.04, 30], [0.96, 0.012, 60], [0.46, 0.07, 10]], [[0.9, 0.012, 230], [0.44, 0.06, 245], [0.56, 0.05, 240]]],
    form: { bend: "vec2(ooze(p, .06, 3.6).x, 0.)", dome: 3, bevel: 3, rel: 1.3 },
    glsl: `float wave(vec2 p) { vec2 q = rot(uVar * 1.2 - .6) * p; float a = q.y * .3 + 3.2 * fbm(q * vec2(.02, .012) + uSeed) * 2. + .5 * noise(q * .07), f = fract(a); return f < .72 ? f / .72 : (1. - f) / .28; }
    float micro(vec2 p, I i) { float amp = .35 + .9 * smoothstep(.3, .7, fbm(p * .018 + uSeed + 6.)); return (1.15 * amp * smoothstep(0., 1., wave(p)) + 8. * fbm(p * .013 + uSeed)) * (1. - .72 * i.on) + .12 * noise(p * 5.); }
    void mat(vec2 p, I i, inout S s) { float w = wave(p); s.alb = mix(mix(cC, cA, .55 + .45 * w), cB, i.on) * (.88 + .22 * hash(floor(p * 4.))); s.rough = .95; s.sss = .2; }`
  },
  // 云海：柔软的云一层层堆上来
  cloud: {
    sets: [[[0.74, 0.08, 240], [0.98, 0.006, 90], [0.93, 0.035, 50]], [[0.8, 0.07, 25], [0.99, 0.006, 90], [0.94, 0.04, 70]], [[0.46, 0.08, 275], [0.98, 0.012, 80], [0.84, 0.06, 330]]],
    form: { bend: "ooze(p, .06, 3.)", dome: 4, bevel: 5, rel: 1.15 },
    glsl: `vec2 puff(vec2 p) { float h = 0., tone = 0.; for (int l = 0; l < 5; l++) { float f = float(l), base = 78. + f * 24. + 12. * sin(p.x * .03 + f * 2.1 + uSeed); for (int x = -2; x < 3; x++) { float g = floor(p.x / 17. + f * .37) + float(x); vec2 r = hash2(vec2(g, f * 7. + floor(uSeed))); vec2 c = vec2((g + .5 - f * .37 + .5 * (r.x - .5)) * 17., base + 9. * r.y); float R = 10. + 9. * r.y, d = R - length(p - c); if (d > 0.) { h = max(h, f * 1.6 + 2.6 * bump(d, R)); tone = f + 1.; } } if (p.y > base + 9.) { h = max(h, f * 1.6 + 1.6); tone = f + 1.; } } return vec2(h, tone); }
    float micro(vec2 p, I i) { return puff(p).x * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { vec2 c = puff(p); float t = c.y / 5.; vec3 sky = mix(cA, cC, smoothstep(20., 110., p.y) * .75), cl = mix(mix(cA, cC, .6), vec3(.97), .25 + .7 * t); s.alb = mix(sky, cl, step(.5, c.y)); s.alb *= 1. - .3 * exp(i.far * .3) * (1. - i.on); s.alb = mix(s.alb, mix(cA * .32, cA * .5, .5), i.on); s.sss = .8; s.rough = .9; s.coat = i.on * .3; }`
  }
} satisfies Record<string, Material>;
