// Under water, in the light. The sky is the surface seen from below, a net of sunlight moves over the hills, shafts of light stand between them, and shoals go along.
import {Array, Number} from 'effect'

import {makeLook} from './look.ts'
import type {Cut} from './look.ts'
import {makeMany} from './many.ts'

import {VariantId} from '#room/contract.ts'

// Nose, back, tail and belly.
const FISH: Cut = {
	corners: [
		1, 0, 0.45, 0.36, -0.1, 0.36, -0.62, 0.07, -1, 0.42, -0.84, 0, -1, -0.42, -0.62, -0.07, -0.1, -0.36, 0.45, -0.36
	],
	triangles: [0, 1, 9, 1, 2, 9, 2, 8, 9, 2, 3, 8, 3, 7, 8, 3, 4, 5, 3, 5, 7, 5, 6, 7]
}
const SHAFT: Cut = {corners: [-1, 0, 1, 0, -1, 1, 1, 1], triangles: [0, 1, 2, 2, 1, 3]}
const BUBBLE: Cut = {
	corners: Array.flatMap(Array.range(0, 9), n => [Math.cos(n * 0.62832), Math.sin(n * 0.62832)]),
	triangles: Array.flatMap(Array.range(1, 8), n => [0, n, Number.increment(n)])
}

export const deep = makeLook({
	back: [0.02, 0.2, 0.32],
	grass: {far: 0.85, lean: 0.2, sway: 2.4, tall: 0.8, wide: 1.25},
	id: VariantId.make('deep'),
	isClear: true,
	lines: {giant: 0, rider: 0},
	name: 'Under water',
	// The ground, the leaves and the water have a meadow's colours, and every other land changes them. turned: such a colour c, more by the land's own hue than `tinted`. here: a colour of the ground, by its place in `tone`. under: c no brighter than `most`, so the net still shows on snow. dark: one of the water, by the land and its sky. lit: one of the light, by its air. wash: from the one to the other the brighter it is.
	// open: a meadow's water that way. top: how high the ground is, or the lake on it. net: the light that waves gather, 1 on its threads, `drift` moves it. thread: only those.
	own: `
const vec3 GROUND[6] = vec3[6](vec3(0.035, 0.27, 0.42), vec3(0.04, 0.33, 0.46), vec3(0.07, 0.44, 0.50), vec3(0.20, 0.58, 0.50), vec3(0.64, 0.77, 0.47), vec3(0.97, 0.88, 0.56));
const vec3 LEAF[4] = vec3[4](vec3(0.05, 0.32, 0.42), vec3(0.10, 0.48, 0.40), vec3(0.42, 0.66, 0.30), vec3(0.76, 0.80, 0.34));
const vec3 MEADOW[6] = vec3[6](vec3(0.102, 0.310, 0.212), vec3(0.141, 0.384, 0.204), vec3(0.212, 0.478, 0.188), vec3(0.369, 0.620, 0.180), vec3(0.620, 0.769, 0.200), vec3(0.839, 0.831, 0.271));
vec3 turned(vec3 own, vec3 meadow, vec3 c) {
	vec3 k = own / luma(own);
	return mix(c, k * luma(c), min(0.9, 2.5 * distance(k, meadow / luma(meadow)))) * clamp(luma(own) / luma(meadow), 0.85, 1.7);
}
vec3 under(vec3 c, float most) {
	return c * min(1.0, most / max(c.r, max(c.g, c.b)));
}
vec3 here(int o, int i, vec3 c) {
	return under(turned(tone[o + i].rgb, MEADOW[i], c), max(0.5, 0.32 + 0.13 * float(i)));
}
vec3 dark(vec3 c) {
	return turned(mix(high[1].rgb + tone[2].rgb * 0.25, high[14].rgb + tone[13].rgb * 0.25, rim.y), vec3(0.304, 0.571, 0.898), c);
}
vec3 lit(vec3 c) {
	return turned(air.rgb, vec3(0.60, 0.75, 0.95), c);
}
vec3 wash(vec3 c) {
	return mix(dark(c), lit(c), smoothstep(0.35, 0.8, luma(c)));
}
float top(vec2 p) {
	return max(hh(p), vein(p).z);
}
vec3 open(vec3 r) {
	vec3 c = mix(vec3(0.015, 0.20, 0.36), vec3(0.06, 0.47, 0.58), smoothstep(-0.16, 0.03, r.y));
	c = mix(c, vec3(0.04, 0.42, 0.55), smoothstep(0.03, 0.22, r.y));
	c = mix(c, vec3(0.10, 0.58, 0.62), smoothstep(0.1, 0.55, r.y));
	return mix(c, vec3(0.55, 0.88, 0.76), smoothstep(0.55, 1.0, r.y));
}
vec2 drift(vec2 p) {
	return (textureLod(tile, p * 0.5 + vec2(0.013, -0.009) * tm.y, 3.0).gb - 0.5) * 0.3;
}
float net(vec2 p) {
	return texture(tile, p + drift(p)).r;
}
// 1 for a person, 0 for stone, whose grey is always the same.
float person(int who) {
	vec3 c = crew[who].rgb;
	return smoothstep(0.02, 0.07, distance(c / max(max(c.r, c.g), c.b), vec3(0.943, 0.971, 1.0)));
}
// The long strokes, bluer the steeper it rises.
vec3 streak(float k) {
	return dark(mix(vec3(0.07, 0.43, 0.54), vec3(0.30, 0.70, 0.62), smoothstep(-1.5, -0.5, k)));
}
float thread(float v) {
	float a = clamp(fwidth(v), 0.03, 0.5);
	return smoothstep(0.84 - a, 0.84 + a, v);
}
`,
	sun: [0.1, 0.78, -0.62],
	// oxlint-disable-next-line require-yield -- nothing to wait for
	*things(stage) {
		return [
			// Six shoals, three on either side.
			makeMany(stage, {
				corner: `
	float i = float(n), g = float(n / 28), m = mod(g, 2.0) * 2.0 - 1.0, t = tm.y * 0.5 + g * 2.0, s = 0.55 + 0.4 * h1(i + 0.8);
	vec2 off = vec2(h1(i), h1(i + 0.3)) - 0.5, p = vec2(m * (25.0 + 4.0 * sin(t * 0.4 + g)) + off.x * 9.0 + sin(t * 1.3 + i) * 0.7, mod(g * 47.0 + off.y * 15.0 + tm.y * 20.0, 128.0));
	p.y += 128.0 * floor((-eye.z - 4.0 - p.y) / 128.0 + 1.0);
	vec3 w = vec3(p.x, top(p) + 7.0 + 5.0 * h1(g) + (h1(i + 0.6) - 0.5) * 5.0, -p.y), f = normalize(vec3(-m * 0.35 + sin(t + i) * 0.12, 0.08 * sin(t * 1.7 + i), -1.0));
	// It grows out of the blue and makes room for the eye.
	s *= (1.0 - smoothstep(100.0, 125.0, p.y + eye.z)) * smoothstep(8.0, 20.0, distance(w, eye.xyz));
	w += f * a.x * s * 1.5 + vec3(sin(a.x * 2.5 - tm.y * 9.0 + i) * 0.12, a.y, 0.0) * s;
	c = haze(h1(i + 0.5) > 0.6 ? vec3(0.95, 0.90, 0.62) : vec3(1.0, 0.62, 0.30), w, distance(w, eye.xyz));
	gl_Position = VP * vec4(w, 1.0);`,
				count: 168,
				cut: FISH,
				dot: 'o = vec4(a.y < -0.12 ? c * 0.72 : c, 1.0);',
				isClear: false
			}),
			// Each shaft stands in its own place, leaning towards the sun.
			makeMany(stage, {
				corner: `
	float i = float(n);
	vec2 p = vec2((h1(i + 0.4) - 0.5) * 110.0, h1(i) * 256.0);
	p.y += 256.0 * floor((-eye.z - 40.0 - p.y) / 256.0 + 1.0);
	vec3 foot = vec3(p.x, hh(p) - 1.0, -p.y), up = normalize(vec3(0.22, 1.0, -0.30));
	float d = distance(foot.xz, eye.xz);
	c = lit(vec3(0.35, 0.80, 0.70)) * 0.14 * smoothstep(18.0, 45.0, d) * (1.0 - smoothstep(120.0, 185.0, d)) * (0.4 + 0.6 * h1(i + 0.9));
	gl_Position = VP * vec4(foot + up * a.y * 70.0 + normalize(cross(up, eye.xyz - foot)) * a.x * (1.6 + 4.8 * h1(i + 0.2)), 1.0);`,
				count: 32,
				cut: SHAFT,
				dot: 'o = vec4(c * (0.5 + 0.5 * step(abs(a.x), 0.55)) * smoothstep(0.0, 0.2, a.y) * (1.0 - smoothstep(0.6, 1.0, a.y)), 0.0);',
				isClear: true
			}),
			// Over a person far away stands their breath, twelve bubbles in the colour of their scarf.
			makeMany(stage, {
				corner: `
	float i = float(n);
	vec4 r = riders[n / 12];
	float up = fract(float(n % 12) / 12.0 + tm.y * 0.12), side = sin(up * 14.0 + i * 2.4);
	vec3 w = vec3(r.x + side * (0.3 + up), top(r.xz) + r.y + 2.6 + up * 14.0, -r.z + up * 3.0);
	float d = distance(w, eye.xyz), size = max(0.16 + 0.2 * h1(i), d * 2.2 / tm.w) * smoothstep(0.0, 0.1, up) * (1.0 - up * up) * smoothstep(30.0, 60.0, d);
	c = mix(crew[n / 12].rgb, vec3(0.9, 1.0, 0.9), 0.35);
	size *= person(n / 12);
	vec3 right = normalize(cross(eye.xyz - w, vec3(0.0, 1.0, 0.0)));
	gl_Position = VP * vec4(w + (right * a.x + normalize(cross(right, eye.xyz - w)) * a.y) * size, 1.0);`,
				count: 48,
				cut: BUBBLE,
				dot: 'o = vec4(c, 1.0) * mix(0.35, 1.0, smoothstep(0.5, 0.8, length(a)));',
				isClear: true
			})
		]
	},
	// r: 1 on the threads of the net, g and b: slow waves that move them.
	tile: `vec4 pic(vec2 u) {
	vec2 q = u * 8.0 + (vec2(v(u * 16.0, vec2(16.0)), v(u * 16.0 + 5.0, vec2(16.0))) - 0.5) * 0.7, i = floor(q);
	float near = 9.0, next = 9.0;
	for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
		vec2 j = i + vec2(a, b), k = mod(j, 8.0);
		float e = length(j + vec2(h(k + 3.3), h(k + 7.7)) - q);
		next = min(next, max(near, e));
		near = min(near, e);
	}
	return vec4(1.0 - (next - near), v(u * 4.0, vec2(4.0)), v(u * 4.0 + 2.0, vec2(4.0)), 1.0);
}`,
	words: {
		blade: `
	float k = -b.l.z * 1.3 + (b.r.y - 0.5) * 0.7;
	int i = k > 0.55 ? 3 : k > 0.15 ? 2 : k > -0.3 ? 1 : 0;
	vec3 c = here(b.o, i + 1, LEAF[i]);
	if (b.r.w > 0.94) c = k > 0.0 ? turned(tone[b.o + 9].rgb, vec3(1.0, 0.722, 0.278), vec3(0.95, 0.50, 0.36)) : dark(vec3(0.20, 0.34, 0.54));
	c = mix(c, streak(k), runs(b.p, k, b.d));
	c += vec3(0.32, 0.36, 0.20) * smoothstep(0.78, 0.92, net(b.p / 32.0)) * mix(0.35, 1.0, smoothstep(-0.6, 0.4, k));
	c = mix(c, mix(tone[b.o + 7].rgb, vec3(1.0, 1.0, 0.86), step(0.45, b.r.w)), b.lit * step(0.25, b.r.z + b.lit * 0.3));
	c = mix(c, vec3(0.95, 1.0, 0.62), smoothstep(0.35, 0.6, wave(b.foot, 75.0, 16.0) + (b.r.y - 0.5) * 0.6) * 0.8);
	c *= mix(0.4, 1.15, b.a.y);
	return c * mix(vec3(1.0), vec3(0.28, 0.40, 0.50), b.shade);`,
		cloth: 'return vec4(burn(s, vec3(1.0, 0.58, 0.20), vec3(1.0, 0.93, 0.70)), 1.0);',
		figure: `
	float r = bristle(b.v, b.kind == RIDER ? 1.0 : 0.42), k = dot(b.n, SUN) + r, s = dot(b.n, normalize(eye.xyz - b.w)) + r;
	vec4 heart = vec4(mix(mix(vec3(0.62, 0.10, 0.26), vec3(0.94, 0.26, 0.32), crisp(0.72, s)), mix(vec3(1.0, 0.35, 0.25), vec3(1.0, 0.90, 0.60), crisp(0.72, s)), b.hot), 0.5 * b.hot + 0.45);
	vec3 c = b.c;
	if (b.kind == TREE && b.part == 1) c = turned(b.c, vec3(0.361, 0.612, 0.200), vec3(0.86, 0.34, 0.42));
	vec3 low = c * vec3(0.25, 0.45, 0.58) + vec3(0.0, 0.05, 0.09), middle = c * vec3(0.75, 0.92, 0.90);
	if (b.kind == RIDER) k += 0.28;
	if (b.kind == GIANT) low *= mix(1.0, 0.45, smoothstep(20.0, 90.0, b.d));
	vec3 q = mix(mix(low, middle, crisp(0.02, k)), mix(c, vec3(0.85, 1.0, 0.85), 0.4), crisp(0.6, k));
	// Not on riders: it would race over them.
	q += vec3(0.21, 0.30, 0.21) * thread(net((b.w.xz + b.w.y * 0.4) / 32.0)) * smoothstep(0.1, 0.5, b.n.y) * (b.kind == RIDER ? 0.0 : 1.0);
	q = burst(b, q, mix(q, vec3(0.08, 0.52, 0.62), 0.75), vec3(1.0, 0.80, 0.46));
	if (isHeart(b)) return heart;
	if (b.kind == RIDER) return vec4(mix(q, mix(crew[b.who].rgb, vec3(1.0, 0.95, 0.80), 0.3), 0.7 * person(b.who) * smoothstep(25.0, 80.0, b.d)), 0.85 * smoothstep(10.0, 60.0, b.d));
	return vec4(q, b.kind == GIANT ? 0.65 * smoothstep(30.0, 110.0, b.d) : 0.0);`,
		ground: `
	vec2 o = drift(g.p / 32.0);
	float r = laid(g.p).x - 0.5, k = -g.l.z * 1.5 + r * 0.6, low = crisp(-0.42, k), x = min(crisp(-0.80, k) + low + crisp(-0.05, k) + crisp(0.38, k) + crisp(0.85, k), 4.999);
	int i = int(x);
	vec3 c = mix(here(g.o, i, GROUND[i]), here(g.o, i + 1, GROUND[i + 1]), fract(x));
	c = mix(c, streak(k), runs(g.p, k, g.d) * 0.8 * (1.0 - low));
	c = mix(c, tone[g.o + 10].rgb * mix(vec3(0.30, 0.50, 0.62), vec3(0.80, 0.95, 0.92), crisp(-0.3, g.l.x + r)), crisp(0.5, g.rock + r * 0.5)) * strata(g, r + 0.5);
	c = sunk(g, c, vec3(0.95, 0.90, 0.66), r + 0.5);
	// The light on a crest is stronger than the water before it, so every hill keeps its line.
	float wet = smoothstep(0.0, 1.0, g.vein.z - g.w.y), threads = mix(thread(texture(tile, g.p / 32.0 + o).r), thread(texture(tile, g.p / 128.0 + o * 0.25).r), smoothstep(45.0, 90.0, g.d)) * mix(0.15, 1.0, smoothstep(-0.6, 0.4, k)) * (1.0 - 0.6 * wet), line = (1.0 - smoothstep(0.06, 0.34, dot(facing(g.l), normalize(eye.xyz - g.w)) + r * 0.4)) * smoothstep(25.0, 95.0, g.d) * 0.5 * (1.0 - wet);
	c = c * (1.0 - line) + lit(vec3(0.33, 0.45, 0.27) * threads * (1.0 - line) + vec3(0.75, 1.9, 1.5) * line);
	vec2 v = band(g, r + 0.5);
	c = mix(c, mix(tone[g.o + 7].rgb, vec3(1.0, 1.0, 0.86), v.x), v.y);
	return mix(c, vec3(0.95, 1.0, 0.62), smoothstep(0.35, 0.6, wave(g.w, 75.0, 16.0) + r * 0.6) * 0.8);`,
		haze: 'return mix(c * mix(vec3(1.0), lit(vec3(0.55, 0.95, 0.95)), clamp(d * 0.012, 0.0, 1.0)), wash(open((w - eye.xyz) / max(d, 0.1))), (1.0 - exp(-max(0.0, d - 10.0) * 0.0045)) * 0.96);',
		// A round window of light about the sun, a dark mirror all round it, and waves run through both.
		sky: `
	vec2 q = r.xz / max(r.y, 0.06);
	float e = net(q * 0.3), a = distance(r, SUN), wavy = sin(q.x * 3.1 + q.y * 1.7 + tm.y * 0.5) * 0.035 + sin(q.y * 5.3 - q.x * 2.2 - tm.y * 0.7) * 0.022;
	float m = 1.5 - a - wavy - (texture(paint, vec2(q.x * 0.5 + q.y * 0.2, q.y * 0.3)).r - 0.5) * 0.05;
	vec3 c = open(r), s = mix(c, vec3(0.08, 0.52, 0.60), crisp(0.78, m) * 0.8);
	s = mix(s, vec3(0.32, 0.78, 0.74), crisp(1.02, m + (e - 0.6) * 0.2));
	s = mix(s, vec3(0.72, 0.97, 0.84), crisp(1.16, m + (e - 0.6) * 0.25));
	s = mix(s, vec3(0.32, 0.78, 0.74), crisp(0.88, e) * smoothstep(0.12, 0.4, r.y) * step(0.80, a) * 0.6);
	return mix(vec3(1.0, 1.0, 0.90), under(wash(mix(c, s, smoothstep(0.06, 0.12, r.y))), 0.97), crisp(0.115, disc(r, SUN) + wavy * 0.1));`,
		speck: 'return s.made == WIND ? vec4(vec3(0.75, 1.0, 0.95) * 0.5, 0.35) : vec4(s.c, 1.0);',
		// The higher one is, the lighter its rim: that is where one comes down.
		spot: `
	float ring = crisp(0.78, length(q)) * (1.0 - crisp(0.86, length(q)));
	return mix(vec4(haze(vec3(0.01, 0.12, 0.22), g.w, g.d) * 0.8, 0.8), vec4(haze(lit(vec3(0.45, 0.90, 0.78)), g.w, g.d), 1.0), ring * smoothstep(0.5, 5.0, up));`,
		// A lake down here is heavy water that lies in the hollows, as brine does.
		water:
			'return n == 0 ? vec3(0.13, 0.08, 0.27) : n == 1 ? vec3(0.26, 0.17, 0.44) : n == 2 ? vec3(0.44, 0.29, 0.56) : n == 3 ? vec3(0.96, 0.68, 0.70) : vec3(1.0, 0.95, 0.85);'
	}
})
