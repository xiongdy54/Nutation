// v49.300 / D473：玻璃、冰与宝石，以及自己会发光的几种。写法见 materials.ts。
import type { Material } from "./materials";

export const GLASS = {
  // 透明玻璃：真的透，能看见后面的底色；一半种子把图案喷成磨砂
  crystal: {
    sets: [[[0.78, 0.05, 220], [0.97, 0.008, 215], [0.97, 0.008, 215]], [[0.76, 0.075, 165], [0.97, 0.014, 165], [0.97, 0.014, 165]], [[0.78, 0.075, 355], [0.98, 0.012, 350], [0.98, 0.012, 350]], [[0.74, 0.08, 285], [0.97, 0.014, 280], [0.97, 0.014, 280]]],
    form: { dome: 12, bevel: 17, rel: 1.5 },
    glsl: `float bub(vec2 p) { vec4 c = cell(p * .06 + uSeed); float r = .03 + .06 * hash(c.xy + 2.); return smoothstep(r, r - .02, length(c.zw)) * step(.8, hash(c.xy)); }
    float micro(vec2 p, I i) { return .5 * noise(p * .035 + uSeed) + (uVar > .5 ? .06 * noise(p * 4.) * i.on : 0.) - .3 * bub(p) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { float f = uVar > .5 ? i.on : 0.; s.alb = mix(cA, cB, f); s.clear = mix(.74 - .1 * i.on, .08, f); s.clear -= .3 * i.cav * (1. - f) + .5 * exp(-i.edge * .3); s.clear = max(s.clear, 0.); s.alb *= 1. - .45 * exp(-i.edge * .4) - .4 * i.cav; s.rough = mix(.012, .4, f); s.coat = 1. - f; s.sss = .5; }`
  },
  // 千花玻璃：一束束彩色玻璃棒的切面熔在一起
  murano: {
    sets: [[[0.42, 0.13, 260], [0.95, 0.02, 95], [0.66, 0.18, 28]], [[0.46, 0.1, 180], [0.96, 0.015, 95], [0.7, 0.15, 350]], [[0.4, 0.11, 15], [0.96, 0.015, 95], [0.8, 0.06, 80]], [[0.36, 0.07, 172], [0.96, 0.015, 95], [0.7, 0.11, 45]]],
    form: { dome: 15, bevel: 13, rel: 0.75 },
    glsl: `vec3 cane(vec2 p) { vec4 c = cell(p * .078 + uSeed); float r = length(c.zw) * 1.75, a = atan(c.w, c.z), h = hash(c.xy + 1.), n = 5. + floor(h * 5.); float pet = .56 + .16 * cos(a * n + h * 6.); bool alt = hash(c.xy + 4.) > .55; vec3 x = alt ? cC : cA, y = alt ? cA : cC; vec3 v = x * .75; v = mix(v, vec3(.92, .92, .86), smoothstep(pet + .03, pet - .03, r)); v = mix(v, mix(x, y, .7), smoothstep(pet - .14, pet - .2, r)); v = mix(v, vec3(.93, .9, .8), smoothstep(.24, .19, r)); v = mix(v, y * .8, smoothstep(.13, .09, r)); return v * mix(.55, 1., smoothstep(0., .07, edgeCell(p * .078 + uSeed))); }
    float micro(vec2 p, I i) { return .6 * noise(p * .06); }
    void mat(vec2 p, I i, inout S s) { s.alb = mix(cane(p), i.kind == 1 ? cC * 1.1 : cB, i.on); s.alb *= 1. - .62 * exp(i.far * .3) * (1. - i.on); s.sss = .8; s.rough = .06; s.coat = 1.; }`
  },
  // 窗上霜花：羽毛一样的冰晶一枝枝铺开
  frost: {
    sets: [[[0.6, 0.06, 240], [0.98, 0.008, 230], [0.98, 0.008, 230]], [[0.42, 0.06, 265], [0.97, 0.01, 250], [0.97, 0.01, 250]], [[0.66, 0.05, 195], [0.98, 0.008, 200], [0.98, 0.008, 200]]],
    form: { bend: "jag(p, .22, 2.2)", dome: 5, bevel: 5, rel: 1 },
    glsl: `float comb(float u, float s) { return pow(1. - abs(fract(u * s) - .5) * 2., 3.); }
    float fern(vec2 p, float k) { vec4 c = cell(p * k + uSeed); vec2 q = rot(hash(c.xy) * 6.283) * c.zw / k; q.y += 1.6 * sin(q.x * .09 + hash(c.xy + 3.) * 6.); float y = abs(q.y), spine = exp(-y * 1.5), b1 = comb(q.x - y * .75, .22) * exp(-y * .085), b2 = comb(q.x + y * 1.4, .75) * b1; return clamp(spine + b1 * .7 + b2 * .8, 0., 1.4) * smoothstep(0., .1, edgeCell(p * k + uSeed)); }
    float ice(vec2 p) { return max(fern(p, .02), .75 * fern(p + 31., .041)); }
    float micro(vec2 p, I i) { return 1.1 * ice(p) * (1. - i.on) + .1 * noise(p * 4.); }
    void mat(vec2 p, I i, inout S s) { float f = ice(p) * smoothstep(-.4, -3., max(i.sd, i.td)); s.alb = mix(cA * (.75 + .5 * fbm(p * .02)), vec3(.95, .98, 1.), clamp(f * .85 + .35 * smoothstep(9., 0., i.edge), 0., 1.)); s.alb = mix(s.alb, cB * 1.1, i.on); s.clear = .3 * (1. - i.on) * (1. - clamp(f, 0., 1.)); s.sss = .8; s.rough = .3; s.coat = .6; s.under = .3 * vec3(hash2(floor(p * 2.4)) - .5, 0.) * clamp(f, 0., 1.); }`
  },
  // 湖冰：封在里面的裂面与一串串气泡
  ice: {
    sets: [[[0.62, 0.075, 225], [0.95, 0.018, 215], [0.97, 0.01, 215]], [[0.5, 0.075, 245], [0.94, 0.02, 235], [0.97, 0.01, 230]], [[0.66, 0.065, 190], [0.96, 0.018, 190], [0.97, 0.01, 190]]],
    form: { bend: "jag(p, .1, 5.) + jag(p + 40., .27, 2.2)", dome: 9, bevel: 15, rel: 0 },
    glsl: `float rift(vec2 p) { vec2 q = p + 9. * vec2(noise(p * .04), noise(p * .04 + 7.)); float a = edgeCell(q * .021 + uSeed), b = edgeCell(q * .05 + uSeed + 3.); return exp(-a * 26.) * (.4 + .7 * noise(q * .25)) + .45 * exp(-b * 60.) + exp(-a * 190.); }
    float bub(vec2 p) { float v = 0.; for (int l = 0; l < 3; l++) { float k = .07 + .05 * float(l); vec4 c = cell(p * k + uSeed + float(l) * 5.); float r = .28 * hash(c.xy) * step(.55, hash(c.xy + 2.)), d = length(c.zw * vec2(1., 1.5)); v = max(v, smoothstep(.05, .0, abs(d - r)) * step(.05, r)); } return v; }
    float shard(vec2 p) { return hash(cell(p * .2 + uSeed + .4 * noise(p * .3)).xy); }
    float micro(vec2 p, I i) { return 1.2 * noise(p * .045 + uSeed) + .16 * noise(p * .3); }
    void mat(vec2 p, I i, inout S s) { float d = max(i.sd, i.td), k = smoothstep(-.35, .35, d), f = clamp(rift(p) * .62, 0., 1.) * (1. - k), b = bub(p) * (1. - k); vec3 deep = cA * (.6 + .7 * fbm(p * .025 + uSeed)) * (1. - .4 * exp(i.far * .2)); s.alb = mix(deep, vec3(.93, .98, 1.), clamp(f * .8 + b * .5 + .4 * exp(-i.edge * .16) + .3 * exp(min(d, 0.) * .8) * noise(p * .6) * (1. - k), 0., 1.)); float h = shard(p); s.alb = mix(s.alb, mix(cB, cA * 1.5, .5 * h * h) * (.92 + .2 * h), .95 * k); s.under = k * .34 * vec3(hash2(cell(p * .2 + uSeed + .4 * noise(p * .3)).xy) - .5, 0.); s.clear = .2 * (1. - k) * (1. - f); s.sss = 1.; s.rough = mix(.08, .22, k); s.coat = .8; }`
  },
  // 肥皂泡：一层薄膜，颜色在上面缓缓流淌
  bubble: {
    sets: [[[0.9, 0.02, 220], [0.99, 0.004, 90], [0.99, 0.004, 90]], [[0.88, 0.03, 320], [0.99, 0.004, 90], [0.99, 0.004, 90]]],
    form: { dome: 34, bevel: 8, rel: 1.1 },
    glsl: `float swirl(vec2 p) { vec2 q = rot(uVar * 6.) * p * vec2(.011, .021) + uSeed; q += .9 * vec2(fbm(q * 1.3), fbm(q * 1.3 + 6.)); return fbm(q) * 2.6 + length(p - 100.) * .008; }
    float micro(vec2 p, I i) { return .25 * swirl(p) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { float v = swirl(p) + dot(uL.xy, vec2(.5, .35)), e = smoothstep(96., 0., i.edge); vec3 c = irid(v * 1.15 + .3 * e); c = mix(c, vec3(dot(c, vec3(.33))), .46); s.alb = mix(mix(cA, c, .82) * 1.05, cB * 1.2, i.on); s.clear = mix(.74 - .55 * e * e, .02, i.on); s.clear = max(s.clear, 0.); s.rough = .02; s.coat = 1.; s.sss = .8; }`
  },
  // 欧泊：石头里闪着一片片彩虹，换个角度就换颜色
  opal: {
    sets: [[[0.9, 0.02, 220], [0.97, 0.006, 250], [0.97, 0.006, 250]], [[0.2, 0.04, 260], [0.95, 0.006, 250], [0.95, 0.006, 250]], [[0.8, 0.045, 60], [0.42, 0.05, 40], [0.97, 0.008, 60]]],
    form: { dome: 17, bevel: 13, rel: 0.85 },
    glsl: `vec4 fire(vec2 p) { vec3 v = vec3(0.); float w = 0.; for (int l = 0; l < 3; l++) { float k = .035 + .035 * float(l); vec2 q = p + 7. * vec2(noise(p * .07 + float(l)), noise(p * .07 + 9.)); vec4 c = cell(q * k + uSeed + float(l) * 13.); vec2 h = hash2(c.xy); float t = pow(.5 + .5 * cos(h.x * 6.283 + dot(uL.xy, vec2(cos(h.y * 6.), sin(h.y * 6.))) * 5.), 2.5) * smoothstep(0., .16, edgeCell(q * k + uSeed + float(l) * 13.)); t *= .7 + .3 * sin(dot(q, vec2(cos(h.x * 9.), sin(h.x * 9.))) * 1.6); v += irid(h.y * .8 + uVar + .1 * float(l)) * t; w += t; } return vec4(v / max(w, .001), min(w, 1.)); }
    float micro(vec2 p, I i) { return .3 * noise(p * .05); }
    void mat(vec2 p, I i, inout S s) { vec4 f = fire(p); f.w *= 1. - i.on; f.rgb = mix(f.rgb, vec3(dot(f.rgb, vec3(.33))), .38); s.alb = mix(cA * (.75 + .4 * fbm(p * .03 + uSeed)), f.rgb * 1.05, .58 * f.w); s.glow = pow(f.rgb, vec3(1.6)) * f.w * .2; s.alb = mix(s.alb, cB, i.on); s.metal = i.on; s.rough = mix(.05, .06, i.on); s.coat = 1. - i.on; s.sss = .7 * (1. - i.on); }`
  },
  // 星光宝石：弧面里一颗六芒星，跟着灯走
  star: {
    sets: [[[0.36, 0.15, 264], [0.95, 0.006, 250], [0.95, 0.006, 250]], [[0.38, 0.16, 12], [0.96, 0.008, 20], [0.96, 0.008, 20]], [[0.28, 0.03, 285], [0.94, 0.006, 280], [0.94, 0.006, 280]], [[0.42, 0.1, 168], [0.95, 0.008, 170], [0.95, 0.008, 170]]],
    form: { dome: 26, bevel: 16, rel: 0.7 },
    glsl: `float ray(vec2 p) { vec2 c = vec2(92. + 46. * uL.x, 84. - 46. * uL.y), d = p - c; float v = 0.; for (int k = 0; k < 3; k++) { vec2 q = rot(uVar * 2. + float(k) * 1.0472) * d; float bend = q.y + q.x * q.x * .0011 * (k == 1 ? 1. : -1.); v += exp(-abs(bend) * .34) * exp(-abs(q.x) * .021) + .4 * exp(-abs(bend) * .09) * exp(-abs(q.x) * .03); } return v + 1.1 * exp(-dot(d, d) * .008); }
    ${"float micro(vec2 p, I i) { return 0.; }"}
    void mat(vec2 p, I i, inout S s) { float v = ray(p) * (1. - i.on), silk = .75 + .5 * noise(rot(uVar * 2.) * p * vec2(.08, 2.2)); s.alb = mix(cA * (.55 + .8 * exp(-i.edge * .05) + .25 * fbm(p * .03 + uSeed)), cB, i.on); s.glow = (mix(cA * 2.2, vec3(.9, .95, 1.), clamp(v * .5, 0., 1.))) * v * .42 * silk; s.metal = i.on; s.rough = mix(.03, .08, i.on); s.coat = 1. - i.on; s.sss = .5 * (1. - i.on); }`
  },
  // 虎眼石：丝光一条带子随角度滑过
  tiger: {
    sets: [[[0.34, 0.05, 245], [0.95, 0.006, 240], [0.74, 0.06, 225]], [[0.34, 0.09, 30], [0.95, 0.008, 40], [0.7, 0.12, 42]], [[0.3, 0.04, 165], [0.95, 0.006, 170], [0.7, 0.07, 160]], [[0.34, 0.06, 325], [0.95, 0.008, 330], [0.76, 0.07, 340]]],
    form: { dome: 18, bevel: 12, rel: 0.75 },
    glsl: `vec2 silk(vec2 p) { vec2 q = rot(.4 + uVar * 2.4) * (p - 100.); q.y += 9. * noise(vec2(q.x * .03, q.y * .016) + uSeed) + 1.8 * noise(q * vec2(.12, .05)); float f = noise(vec2(q.x * .03, q.y * 2.6) + uSeed) * .6 + noise(vec2(q.x * .05, q.y * .55)) * .6; float b = .5 + .5 * cos(q.x * .042 + 1.6 * noise(vec2(q.y * .1, 3.)) + uL.x * 4. + uL.y * 3. + uSeed); return vec2(f, b * b * b); }
    ${"float micro(vec2 p, I i) { return 0.; }"}
    void mat(vec2 p, I i, inout S s) { vec2 t = silk(p); vec3 c = mix(cA * .35, cA * 1.5, smoothstep(.25, .85, t.x)); c = mix(c, cC * (.6 + .75 * t.x), t.y * smoothstep(.2, .75, t.x)); s.alb = mix(c, cB, i.on); s.glow = cC * t.y * t.x * .14 * (1. - i.on); s.metal = i.on; s.rough = mix(.05, .07, i.on); s.coat = 1. - i.on; }`
  },
  // 琥珀：流动的树脂，封着气泡
  amber: {
    sets: [[[0.6, 0.14, 52], [0.93, 0.05, 80], [0.5, 0.13, 40]], [[0.48, 0.14, 35], [0.9, 0.06, 65], [0.4, 0.12, 28]], [[0.62, 0.1, 135], [0.94, 0.04, 110], [0.5, 0.09, 135]]],
    form: { bend: "ooze(p, .05, 3.)", dome: 17, bevel: 17, rel: 1.05 },
    glsl: `float flow(vec2 p) { vec2 q = rot(uVar * 6.) * p * vec2(.013, .036) + uSeed; return fbm(q + 1.2 * fbm(q)); }
    vec2 bub(vec2 p) { vec2 v = vec2(0.); for (int l = 0; l < 2; l++) { float k = .05 + .06 * float(l); vec4 c = cell(p * k + uSeed + float(l) * 7.); float r = (.05 + .16 * hash(c.xy)) * step(.72, hash(c.xy + 5.)), d = length(c.zw); v.x = max(v.x, smoothstep(r, r * .7, d) * step(.01, r)); v.y = max(v.y, smoothstep(r * .45, .0, length(c.zw - vec2(r, r) * .38)) * step(.01, r)); } return v; }
    float micro(vec2 p, I i) { return .5 * noise(p * .04 + uSeed); }
    void mat(vec2 p, I i, inout S s) { float f = flow(p); vec2 b = bub(p) * (1. - i.on); float lit = clamp(dot(p - 100., vec2(.6, .8)) / 90., -1., 1.); s.alb = mix(cC * .55, cA * 1.5, smoothstep(.25, .75, f)) * (1. + .55 * lit); s.alb = mix(s.alb, s.alb * .45, b.x * .7); s.glow = cA * (.13 + .3 * max(lit, 0.) * exp(-i.edge * .035)) * (1. - i.on) + vec3(.9, .7, .4) * b.y * .6; s.alb = mix(s.alb, cB, .9 * i.on); s.clear = .1 * (1. - i.on); s.sss = 1.; s.rough = .06; s.coat = 1.; }`
  },
  // 玛瑙：一圈圈长出来的色带，中心是晶簇
  agate: {
    sets: [[[0.5, 0.08, 235], [0.96, 0.008, 230], [0.86, 0.03, 220]], [[0.48, 0.13, 25], [0.96, 0.01, 50], [0.86, 0.04, 45]], [[0.46, 0.09, 310], [0.96, 0.008, 300], [0.87, 0.03, 320]], [[0.48, 0.07, 175], [0.96, 0.008, 170], [0.88, 0.03, 150]]],
    form: { bend: "ooze(p, .06, 3.)", dome: 5, bevel: 5, rel: 0.9 },
    glsl: `float dist(vec2 p) { vec2 c = 100. + 34. * (hash2(vec2(uSeed, 1.)) - .5), d = (p - c) * vec2(1., .82 + .4 * uVar); return length(d) + 26. * (fbm(p * .021 + uSeed) - .5) + 5. * (noise(p * .09) - .5); }
    float druse(vec2 p) { return smoothstep(23., 20., dist(p)); }
    float micro(vec2 p, I i) { vec4 c = cell(p * .24); return druse(p) * (1. - i.on) * (1.8 * hash(c.xy) - 1.6 * length(c.zw)); }
    void mat(vec2 p, I i, inout S s) { float d = dist(p), v = d * .3, k = floor(v), h = hash(vec2(k, uSeed)), f = fract(v), w = fwidth(v); vec3 a = mix(cA * .45, mix(cA * 1.3, cC, smoothstep(.45, .8, h)), h), b = mix(cA * .45, mix(cA * 1.3, cC, smoothstep(.45, .8, hash(vec2(k + 1., uSeed)))), hash(vec2(k + 1., uSeed))); vec3 c = mix(a, b, smoothstep(.75 - w, .95 + w, f)); c *= .92 + .16 * sin(d * 4.7); float q = druse(p); vec4 g = cell(p * .24); c = mix(c, mix(cC, cA, .3 * hash(g.xy + 2.)), q); s.under = q * (1. - i.on) * vec3(hash2(g.xy) - .5, 0.) * .9; s.alb = mix(c, cB, i.on); s.metal = i.on; s.sss = .5 * (1. - i.on); s.rough = mix(.07, .08, i.on); s.coat = 1. - i.on; }`
  },
  // 霓虹：灯管亮着，光晕落在墙上
  neon: {
    sets: [[[0.24, 0.03, 275], [0.72, 0.2, 350], [0.82, 0.13, 200]], [[0.23, 0.03, 250], [0.82, 0.14, 195], [0.74, 0.19, 345]], [[0.23, 0.02, 40], [0.82, 0.13, 62], [0.72, 0.17, 28]], [[0.22, 0.025, 200], [0.86, 0.17, 155], [0.78, 0.15, 260]]],
    form: { dome: 2, bevel: 3, rel: 1.5 },
    glsl: `float wall(vec2 p) { return fbm(p * .3) * .6 + noise(p * 2.) * .3; }
    float micro(vec2 p, I i) { return 1.1 * wall(p) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { vec3 c = i.td > i.sd && i.td > -4. ? (i.kind == 2 ? cB : cC) : cB; float d = -i.far, core = smoothstep(.2, 2.6, max(i.sd, i.td)); vec3 halo = mix(cB, cC, .35 + .3 * sin(p.x * .02 + uSeed)); s.alb = mix(cA * (.7 + .5 * wall(p)), vec3(.2), i.on); s.glow = mix(halo * (.85 * exp(-max(d, 0.) * .26) + .3 * exp(-max(d, 0.) * .06)) * (.6 + .7 * wall(p)), mix(c * 1.6, c * .8 + 1.5, core), i.on); s.rough = mix(.8, .1, i.on); s.coat = i.on; }`
  },
  // 极光：夜空里的光幕，底下是远山
  aurora: {
    sets: [[[0.17, 0.035, 255], [0.92, 0.07, 160], [0.78, 0.13, 162]], [[0.18, 0.04, 245], [0.93, 0.05, 185], [0.76, 0.1, 182]], [[0.2, 0.035, 265], [0.94, 0.05, 130], [0.8, 0.12, 145]]],
    form: { bend: "ooze(p, .05, 5.)", dome: 1.5, bevel: 2, rel: 0 },
    glsl: `vec4 veil(vec2 p) { vec4 v = vec4(0.); for (int k = 0; k < 3; k++) { float f = float(k), x = p.x * .011 + uSeed + f * 3.1, base = 92. + f * 21. + 24. * sin(x * 1.7 + uVar * 6.) + 22. * (noise(vec2(x * 2.6, f)) - .5), u = base - p.y; float ray = .35 + 1.1 * noise(vec2(p.x * .5 + 7. * noise(vec2(p.x * .03, f)), f * 7.)) * noise(vec2(p.x * .13, f + 3.)); float a = (u > 0. ? exp(-u * .034) : exp(u * .35)) * ray * (.3 + .55 * noise(vec2(x * 3., f + 9.))); v += vec4(mix(cC, vec3(.22, .1, .42), smoothstep(18., 80., u)) * a, a); } return v; }
    float ridge(float x, float k) { return 150. + 13. * k - (20. - 4. * k) * fbm(vec2(x * (.021 + .006 * k) + uSeed + k * 5., 2.)) + 4. * k; }
    float beam(vec2 p) { float v = 0.; for (int k = 1; k < 10; k++) { float u = float(k) * 1.7; vec2 q = p + vec2(0., u); q += uTame * ooze(q, .05, 5.); vec4 a = texture(tA, q / 200.); v = max(v, smoothstep(-.4, .8, max(a.z, a.w)) * exp(-u * .16)); } return v * (.35 + .9 * noise(vec2(p.x * .9, 2.))); }
    float micro(vec2 p, I i) { return .1 * fbm(p * .8); }
    void mat(vec2 p, I i, inout S s) { float l1 = smoothstep(-.6, .6, p.y - ridge(p.x, 0.)), l2 = smoothstep(-.6, .6, p.y - ridge(p.x, 1.4)); vec4 v = veil(p), c = cell(p * .13 + uSeed); float st = exp(-dot(c.zw, c.zw) * 900.) * step(.5, hash(c.xy)) * hash(c.xy + 1.), sky = 1. - l1, d = max(i.sd, i.td), k = smoothstep(-.5, .9, d); vec3 night = mix(cA * .55, mix(cA * 1.3, cC * .14, .45), smoothstep(20., 165., p.y)); s.alb = vec3(.008); s.metal = 1.; s.glow = (night + v.rgb * .5 * (1. - .5 * exp(i.far * .14)) + vec3(.8, .88, 1.) * st * .8 * (1. - min(v.a, 1.))) * sky; vec3 land = mix(cA * .5 + cC * .05 * smoothstep(12., 0., p.y - ridge(p.x, 0.)), cA * .16, l2); s.glow += land * l1; s.glow += cC * beam(p) * .55 * (1. - k) + cC * .16 * exp(i.far * .3) * (1. - k); s.glow = mix(s.glow, mix(cC * .8, cB, smoothstep(-.2, 1.8, d)) * (.82 + .22 * noise(vec2(p.x * .9, p.y * .08))), k); s.rough = .9; }`
  },
  // 星云
  nebula: {
    sets: [[[0.15, 0.03, 255], [0.95, 0.03, 80], [0.62, 0.1, 48]], [[0.14, 0.03, 270], [0.95, 0.02, 230], [0.56, 0.09, 242]], [[0.15, 0.025, 220], [0.95, 0.03, 60], [0.56, 0.08, 20]]],
    form: { bend: "ooze(p, .06, 5.) + ooze(p, .2, 1.8)", dome: 1.5, bevel: 2, rel: 0 },
    glsl: `float dustAt(vec2 p) { vec2 q = rot(uVar * 6.) * p * .017 + uSeed; vec2 w = vec2(fbm(q * 1.3), fbm(q * 1.3 + 5.2)); return smoothstep(.34, .66, fbm(q * 2.4 + 1.7 * w)); }
    vec3 gas(vec2 p) { vec2 q = rot(uVar * 6.) * p * .0125 + uSeed; vec2 w = vec2(fbm(q), fbm(q + 5.2)); float a = fbm(q + 1.9 * w), b = fbm(q * 1.5 + 2.2 * w.yx + 8.); vec3 cold = vec3(.05, .16, .24); vec3 v = cC * pow(smoothstep(.3, .82, a), 2.) * .8 + cold * pow(smoothstep(.34, .8, b), 1.5) * 1.3; v += mix(cC, vec3(.95, .9, .82), .7) * pow(smoothstep(.55, .86, a), 2.) * .55; return v * mix(1., .16, dustAt(p)); }
    vec3 stars(vec2 p, float amount) { vec3 v = vec3(0.); for (int l = 0; l < 3; l++) { float k = .09 + .13 * float(l); vec4 c = cell(p * k + uSeed + float(l) * 9.); float h = hash(c.xy + 3.), d = length(c.zw) / k, r = l == 0 ? .55 : .3; v += mix(vec3(.72, .83, 1.), vec3(1., .86, .68), hash(c.xy)) * exp(-d * d / (r * r)) * step(1. - amount, h) * (.35 + .65 * hash(c.xy + 6.)); } return v; }
    float micro(vec2 p, I i) { return .08 * fbm(p * .8); }
    void mat(vec2 p, I i, inout S s) { float d = max(i.sd, i.td), wisp = fbm(p * .13 + uSeed + .8 * fbm(p * .07)), core = uTame < 1. ? smoothstep(-.3, .6, d) : smoothstep(-.6, 1.7, d + 1.1 * (wisp - .5)), halo = (uTame < 1. ? .4 : 1.) * exp(min(i.far, 0.) * (.34 - .2 * wisp)); s.alb = vec3(.008); s.metal = 1.; s.glow = cA * .5 + gas(p) * (1. - .62 * exp(i.far * .11)) + stars(p, .3); s.glow += mix(cC, cB, .3) * halo * halo * .55 * (.4 + wisp); s.glow = mix(s.glow, mix(cC * 1.2, cB, smoothstep(.1, 1., core * (.55 + .75 * wisp))) * (.72 + .5 * wisp), core); s.glow += stars(p + 50., .75) * core * .6; s.rough = .9; }`
  },
  // 熔岩：冷却的壳裂开，里面还亮着
  lava: {
    sets: [[[0.21, 0.012, 40], [0.8, 0.16, 68], [0.56, 0.2, 34]], [[0.19, 0.01, 30], [0.72, 0.17, 45], [0.46, 0.18, 28]], [[0.22, 0.014, 250], [0.84, 0.08, 225], [0.5, 0.14, 252]]],
    form: { bend: "jag(p, .115, 8.) + jag(p + 40., .3, 3.4)", dome: 6, bevel: 6, rel: 0 },
    glsl: `vec2 crack(vec2 p) { vec2 q = p + 8. * vec2(fbm(p * .05 + uSeed), fbm(p * .05 + 9.)); float a = edgeCell(q * .042 + uSeed), b = edgeCell(q * .11 + 4.); return vec2(a / .042, b / .11); }
    float rift(vec2 p, I i) { return max(i.sd, i.td) + 1.5 * (noise(p * .75) - .55) + .6 * (noise(p * 2.) - .5); }
    float plate(vec2 p, float d) { return smoothstep(.7, 1.5, edgeCell(p * .15 + uSeed + .25 * noise(p * .3)) / .15) * smoothstep(1.9, 3.4, d); }
    float micro(vec2 p, I i) { vec2 c = crack(p); float d = rift(p, i), k = smoothstep(-.5, .5, d); return (2.6 * smoothstep(0., 3.4, c.x) + .8 * smoothstep(0., 1.4, c.y) + 1.6 * fbm(p * .25) + 1.3 * exp(-pow((d + 1.7) / 1.2, 2.))) * (1. - k) + k * (-1.2 + 1.6 * plate(p, d) * (.6 + .6 * fbm(p * .3))); }
    void mat(vec2 p, I i, inout S s) { vec2 c = crack(p); float d = rift(p, i), k = smoothstep(-.4, .5, d), near = exp(i.far * .085), pl = plate(p, d); float v = exp(-c.x * 1.5) * (.1 + .75 * near) + .55 * exp(-c.y * 3.4) * near * near + .42 * exp(min(d, 0.) * .95) * (1. - k); s.alb = cA * (.65 + .8 * fbm(p * .3)); float t = mix(v, (.75 + .75 * smoothstep(0., 2.2, d) + .5 * (fbm(p * .12 + uSeed) - .5)) * (1. - .93 * pl), k); vec3 fire = mix(cC * .75, cB, smoothstep(.35, 1.15, t)); fire = mix(fire, vec3(1., .93, .74), .7 * smoothstep(1.15, 1.6, t)); s.glow = fire * t * t * 1.05; s.alb *= mix(1., mix(.25, 1., pl), k); s.rough = .8; }`
  },
  // 泳池：水面起伏，光在池底织成网
  pool: {
    sets: [[[0.7, 0.095, 215], [0.98, 0.008, 200], [0.76, 0.14, 30]], [[0.72, 0.09, 185], [0.98, 0.008, 180], [0.8, 0.11, 20]], [[0.52, 0.11, 250], [0.98, 0.008, 230], [0.84, 0.1, 85]]],
    form: { dome: 4, bevel: 8, rel: 1.1 },
    glsl: `float net(vec2 p) { vec2 q = p + 7. * vec2(noise(p * .045 + uSeed), noise(p * .045 + 6.)); float a = edgeCell(q * .042 + uSeed), b = edgeCell(q * .06 + uSeed + 7.); return pow(1. - smoothstep(0., .22, a), 4.) + .6 * pow(1. - smoothstep(0., .17, b), 4.); }
    float micro(vec2 p, I i) { return (2.6 * noise(p * .05 + uSeed) + .9 * noise(p * .13 + uSeed)) * (1. - i.on); }
    void mat(vec2 p, I i, inout S s) { float c = net(p); vec2 w = p + 3.2 * vec2(noise(p * .08 + uSeed), noise(p * .08 + 4.)), t = abs(fract(w / 15.) - .5); float grout = smoothstep(.455, .485, max(t.x, t.y)); s.alb = cA * (.78 + .2 * hash(floor(w / 15.))) * mix(1., .72, grout); s.alb = mix(s.alb, vec3(.93, 1., .98), clamp(c * .55, 0., .85)); s.alb *= 1. - .5 * exp(i.far * .2) * (1. - i.on); s.alb = mix(s.alb, i.kind == 1 ? cC : cB, i.on); s.rough = mix(.03, .22, i.on); s.coat = 1.; s.sss = .4; }`
  },
  // 晨露：叶面上大大小小的水珠
  dew: {
    sets: [[[0.46, 0.1, 145], [0.93, 0.05, 125], [0.78, 0.12, 20]], [[0.4, 0.075, 170], [0.92, 0.04, 160], [0.84, 0.08, 350]], [[0.54, 0.1, 350], [0.96, 0.02, 350], [0.5, 0.1, 150]], [[0.38, 0.06, 262], [0.92, 0.03, 240], [0.8, 0.08, 20]]],
    form: { dome: 5, bevel: 5, rel: 1.05 },
    glsl: `vec4 drop(vec2 p) { vec4 v = vec4(0.); for (int l = 0; l < 3; l++) { float k = .052 * pow(1.75, float(l)); vec4 c = cell(p * k + uSeed + float(l) * 11.); float h = hash(c.xy + 2.), r = (.16 + .26 * h) * step(.38, hash(c.xy + 6.)), d = length(c.zw); r = min(r, .44); if (d < r) { float z = sqrt(r * r - d * d) / k; if (z > v.x) v = vec4(z, c.zw / r, smoothstep(r, r * .93, d)); } } return v; }
    float vein(vec2 p) { vec2 q = rot(.5 + uVar * 5.) * (p - 100.); float y = abs(q.y); return max(smoothstep(1.3, .2, y), .75 * smoothstep(.09, .015, abs(fract((q.x - y * .85 + .004 * y * y) * .062) - .5))); }
    float micro(vec2 p, I i) { return .62 * drop(p).x - .8 * vein(p) * (1. - i.on) + .12 * noise(p * 1.8); }
    void mat(vec2 p, I i, inout S s) { vec4 d = drop(p); float w = d.w; vec3 b = mix(cA * (.75 + .5 * fbm(p * .07 + uSeed)), cA * 1.9, .6 * vein(p + d.yz * 2.)); b = mix(b, i.kind == 1 ? cC : cB, i.on); float in1 = clamp(dot(d.yz, vec2(.55, .75)) * -1. + .1, -1., 1.); s.alb = b * mix(1., .72 + .75 * max(-in1, 0.) * 1.5, w); s.alb *= 1. - .35 * w * smoothstep(.75, 1., length(d.yz)); s.glow = vec3(.95) * w * smoothstep(.2, .08, length(d.yz - vec2(.36, .4))) * .7; s.rough = mix(.5, .02, w); s.coat = mix(.25, 1., w); s.sss = .4; }`
  }
} satisfies Record<string, Material>;
