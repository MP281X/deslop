// A long exposure. The night stands open: stars have drawn their circles, lines of light run over the hills, and every person leaves the way they came burning in the air.
import {makeLook} from './look.ts'
import {Ribbons} from './ribbons.ts'

import {VariantId} from '#room/contract.ts'

export const trails = makeLook({
	back: [0.05, 0.05, 0.15],
	grass: {tall: 0.9, wide: 0.9},
	id: VariantId.make('trails'),
	isClear: true,
	lines: {giant: 0.07, rider: 0.02},
	name: 'Long exposure',
	// light: a colour c of the meadow's night, in another land that land's own hue burning as bright. way: a line's colour, by how steep the land is there: on a meadow it burns gold where one falls and cools to blue where one climbs. over: a colour of the sky.
	// lines: how much of a line of light lies here, how much of its glow, and which line it is.
	// drift: how far what a dot shows runs on over a face in one picture, because you ride. drawn: a line w thick, f from its middle, blurred by a: at full speed lines that sweep past melt into one light instead of flickering.
	// lamps: what the riders' own lights throw on the land.
	// road: the bright band, lights that run ahead of you in lanes.
	// stars: arcs of one length round the pole, a ring each, n rings a radian.
	own: `
const vec3 POLE = vec3(0.225, 0.581, -0.782), EAST = vec3(0.961, 0.0, 0.277), NORTH = vec3(-0.161, 0.814, 0.558);
vec3 light(vec3 own, vec3 meadow, vec3 c) {
	vec3 k = own / max(max(own.r, own.g), own.b);
	return mix(c, k * k * k * 0.95 + 0.05, smoothstep(0.02, 0.25, distance(own / luma(own), meadow / luma(meadow))));
}
vec3 way(int o, float slope) {
	vec3 fall = vec3(0.0), up = vec3(0.0);
	if (slope < 0.0) fall = light(tone[o + 7].rgb, vec3(0.99, 0.76, 0.31), vec3(1.0, 0.50, 0.12)) + vec3(0.0, 0.32, 0.26) * smoothstep(0.12, 0.6, -slope);
	if (slope <= -0.10) return fall;
	if (slope > 0.18) up = light(high[(o > 0 ? 13 : 0) + 1].rgb, vec3(0.25, 0.45, 0.85), vec3(0.12, 0.50, 1.0));
	if (slope >= 0.55) return up;
	up = mix(mix(light(tone[o + 6].rgb, vec3(0.96, 0.60, 0.20), vec3(1.0, 0.16, 0.42)), light(tone[o + 2].rgb, vec3(0.21, 0.48, 0.19), vec3(0.62, 0.20, 1.0)), smoothstep(-0.02, 0.22, slope)), up, smoothstep(0.18, 0.55, slope));
	return mix(up, fall, smoothstep(0.0, 0.10, -slope));
}
vec3 over(int i, vec3 meadow, vec3 c) {
	return tinted(mix(high[i].rgb, high[i + 13].rgb, rim.y), meadow, c);
}
vec3 drift(vec3 w, vec3 n) {
	vec3 r = normalize(w - eye.xyz);
	return went.xyz - r * dot(n, went.xyz) / min(dot(n, r), -0.05);
}
float drawn(float f, float w, float a) {
	a = max(a, 0.01);
	return mix(1.0 - smoothstep(w - a * 0.5, w + a * 0.5, f), min(w * 2.0, 1.0), smoothstep(0.15, 0.6, a));
}
vec3 lines(vec2 p, float d, float a) {
	float g = (p.x + sin(p.y * TURN * 2.0) * 2.4) / 1.6, i = floor(g), r = h1(i), f = abs(fract(g) - 0.5 + (r - 0.5) * 0.5), w = 0.04 + 0.07 * r * r + d * 0.0007;
	float on = step(0.16, h1(i + 0.5)), k = drawn(f, w, max(fwidth(g), a));
	return vec3(k * on, on * (0.35 + 0.65 * r) * exp(-f * 5.0), r);
}
vec3 lamps(vec2 p) {
	vec3 c = vec3(0.0);
	for (int i = 0; i < 4; i++) {
		vec2 q = p - riders[i].xz;
		q.y *= q.y < 0.0 ? 0.25 : 0.8;
		c += crew[i].rgb * folk[i] * exp(-length(q) * 0.42 - max(riders[i].y, 0.0) * 0.10);
	}
	return c;
}
vec3 road(Land g, vec3 c, vec3 m) {
	float b = abs(g.vein.x) + (1.0 - g.vein.y) * 4.0, x = g.vein.x * 1.4, i = floor(x), a = fwidth(x);
	if (g.vein.y <= 0.0 || b >= 2.9) return c;
	float t = fract((g.p.y - tm.y * (15.0 + 8.0 * h1(i + 9.0))) / 32.0 + h1(i)), l = drawn(abs(fract(x) - 0.5), 0.17, max(a, min(abs(vein(g.p + vec2(m.x, -m.z)).x - g.vein.x) * 1.4, 0.35)));
	return mix(c, vec3(0.20, 0.05, 0.05) + vec3(1.0, 0.62, 0.22) * l * (0.6 + t * t * (1.0 - smoothstep(0.94, 1.0, t))), 1.0 - smoothstep(2.2, 2.9, b));
}
vec3 stars(float away, float round, float n, float seed) {
	float g = away * n, i = floor(g), r = h1(i + seed), part = floor(2.0 + r * 3.0), u = round * part + h1(i + seed + 0.3) * 7.0, s = h1(i * 3.0 + floor(mod(u, part)) + seed + 0.7), a = n / tm.w;
	float w = 0.03 + 0.10 * s * s * s, arc = 0.13 * part, t = fract(u) / arc;
	float k = (1.0 - smoothstep(w, w + a, abs(fract(g) - 0.5 + (r - 0.5) * 0.4))) * step(t, 1.0) * smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
	vec3 c = s > 0.8 ? vec3(1.0, 0.62, 0.36) : s > 0.55 ? vec3(0.55, 0.75, 1.0) : s > 0.3 ? vec3(1.0, 0.93, 0.78) : vec3(0.55, 0.95, 0.90);
	return c * k * step(0.25, s) * (0.25 + 0.75 * s * s);
}
`,
	sun: [-0.287, 0.575, -0.766],
	*things(stage) {
		yield false
		return [
			new Ribbons(stage, {
				dot: `float a = (1.0 - u) * smoothstep(0.003, 0.02, u) * smoothstep(2.0, 10.0, d), g = x * 3.5, e = max(fwidth(x), 0.02);
	vec3 c = mix(crew[who].rgb, vec3(1.0, 0.72, 0.30), crew[who].w * 0.45);
	c *= 0.22 + smoothstep(0.22, 0.38, abs(fract(g) - 0.5)) * (0.6 + 0.6 * h1(floor(g) + float(who) * 7.0));
	o = vec4((c + vec3(0.8, 0.76, 0.68) * (1.0 - smoothstep(0.1, 0.1 + e, abs(x)))) * a, 0.0);`,
				wide: 0.42
			})
		]
	},
	words: {
		blade: `
	float t = b.a.y;
	vec3 k = lines(b.p, b.d, 0.1), c = way(b.o, max(b.l.z, -0.35)), lamp = lamps(b.p);
	c = mix(c * vec3(0.52, 0.22, 0.70) + vec3(0.02, 0.0, 0.05), c, max(b.r.w > 0.7 ? 0.36 * calm(0.3) : 0.0, k.x)) + lamp * 0.5;
	c = mix(vec3(0.05, 0.04, 0.14), c, max(t * t, k.x * 0.8 + k.y * 0.15));
	c = mix(c, lamp * 1.5 + 0.12, step(0.12, b.shade) * step(b.shade, 0.6) * t);
	return c + vec3(1.0, 0.45, 0.14) * wave(b.foot, 75.0, 16.0) * t * 0.7 + vec3(0.9, 0.6, 0.3) * b.lit * t;`,
		cloth: `
	vec3 c = burn(s, vec3(1.0, 0.8, 0.4), vec3(1.0, 0.97, 0.85));
	return vec4(mix(c * 0.78, c * 1.12, step(0.18, abs(fract(s.across * 4.0) - 0.5))), 0.8);`,
		edge: 'return b.kind == RIDER ? crew[b.who].rgb * 1.1 + vec3(0.15, 0.16, 0.24) : mix(vec3(1.0, 0.26, 0.50), vec3(1.0, 0.60, 0.26), b.hot);',
		figure: `
	float r = bristle(b.v, b.kind == RIDER ? 1.0 : 0.42), k = dot(b.n, SUN) + r, s = dot(b.n, normalize(eye.xyz - b.w)) + r;
	vec4 heart = vec4(mix(vec3(0.88, 0.10, 0.18), mix(vec3(1.0, 0.25, 0.15), vec3(1.0, 0.9, 0.6), crisp(0.6, s)), b.hot), 0.45 * b.hot + 0.5);
	if (b.kind == RIDER) {
		vec3 q = mix(b.c * 0.68 + vec3(0.03, 0.02, 0.09), b.c, crisp(-0.05, k));
		return vec4(mix(q, mix(b.c, max(crew[b.who].rgb, b.c * 0.8), 0.35) + 0.12, crisp(0.55, k)), 0.0);
	}
	// What throws you up grows like a tree, but is orange.
	bool isCap = b.kind == TREE && b.c.r > 0.94;
	vec3 v = b.v * b.size;
	float y = v.y * 0.55 + sin(v.x * 0.9 + v.z * 0.6) * 0.25, a = max(fwidth(y), abs(drift(b.w, b.n).y) * 0.55), f = abs(fract(y) - 0.5), pale = smoothstep(0.55, 0.75, luma(b.c)), l = drawn(f, 0.09, a);
	vec3 q = mix(vec3(0.06, 0.06, 0.17), b.c * 0.42 + vec3(0.03, 0.03, 0.14), crisp(-0.05, k));
	float near = min(distance(hearts[0].xyz, b.w), distance(hearts[1].xyz, b.w));
	vec3 c = mix(vec3(0.70, 0.24, 1.0), vec3(0.20, 0.50, 1.0), h1(floor(y)));
	if (b.kind == GIANT) c = mix(vec3(1.0, 0.48, 0.16), vec3(0.95, 0.20, 0.62), smoothstep(4.0, 14.0, near + sin(floor(y) * 2.4)));
	if (b.kind == RUBBLE) c = mix(vec3(1.0, 0.48, 0.16), vec3(0.95, 0.20, 0.62), h1(floor(y)));
	if (b.kind == TREE && b.part == 1) c = isCap ? b.c : vec3(0.16, 0.78, 0.60);
	q = mix(q, mix(vec3(0.22, 0.24, 0.62), vec3(0.76, 0.80, 1.0), crisp(0.0, k)), pale);
	q = mix(q + c * exp(-f * 7.0) * 0.16 * (1.0 - smoothstep(0.3, 0.9, a)), mix(c * (0.6 + 0.4 * crisp(0.0, k)), vec3(0.50, 0.56, 1.0), pale), l * (1.0 - 0.6 * pale));
	q = burst(b, warm(b, q), vec3(0.34, 0.10, 0.46), vec3(1.0, 0.40, 0.50));
	if (b.kind == TREE && !isCap) q *= smoothstep(-6.0, 14.0, b.d);
	return isHeart(b) ? heart : vec4(q, b.kind == GIANT ? 0.6 * smoothstep(35.0, 120.0, b.d) : 0.0);`,
		ground: `
	vec3 m = drift(g.w, facing(g.l)), k, c, night = tinted(tone[g.o + 1].rgb, vec3(0.14, 0.38, 0.20), vec3(0.044, 0.048, 0.14));
	float a = abs(m.x - m.z * 4.8 * TURN * cos(g.p.y * TURN * 2.0)) / 1.6;
	k = lines(g.p, g.d, a);
	c = way(g.o, g.l.z + (k.z - 0.5) * 0.16);
	night += c * k.y * 0.22 + (g.d < 70.0 ? lamps(g.p) * 0.35 : vec3(0.0));
	c = mix(night, c * (0.55 + 0.6 * k.z), k.x * smoothstep(1.0, 12.0, g.d));
	c = sunk(g, c, vec3(1.0, 0.85, 0.6), 0.5);
	c = road(g, c, m);
	return mix(c, vec3(1.0, 0.7, 0.35), min(wave(g.w, 75.0, 14.0) * (0.35 + k.x), 1.0));`,
		haze: 'return mix(c, tinted(air.rgb, vec3(0.60, 0.75, 0.95), vec3(0.10, 0.08, 0.26)), 1.0 - exp(-max(0.0, d - 60.0) * 0.0030));',
		sky: `
	float away = acos(clamp(dot(r, POLE), -1.0, 1.0)), round = atan(dot(r, NORTH), dot(r, EAST)) / 6.2832 + 0.5;
	vec3 c = mix(over(2, vec3(0.34, 0.56, 0.94), vec3(0.17, 0.10, 0.34)), over(0, vec3(0.17, 0.34, 0.74), vec3(0.045, 0.042, 0.14)), smoothstep(0.0, 0.5, r.y));
	return c + stars(away, round, 30.0, 1.0) * 0.85 + stars(away, round, 53.0, 5.0) * 0.4;`,
		speck: `
	vec3 c = s.made == EARTH ? mix(vec3(1.0, 0.30, 0.45), vec3(1.0, 0.75, 0.30), s.seed) : s.made == WIND ? vec3(0.45, 0.55, 0.75) : s.c;
	return vec4(c, s.made == 0 ? 0.6 : 0.0);`,
		spot: `
	float r = length(q);
	return vec4(max(crew[who].rgb, 0.34) * (0.16 + 0.8 * crisp(0.74, r) * (1.0 - crisp(0.86, r))), 0.25);`,
		water:
			'return n == 0 ? vec3(0.02, 0.05, 0.14) : n == 1 ? vec3(0.03, 0.11, 0.24) : n == 2 ? vec3(0.04, 0.19, 0.34) : n == 3 ? vec3(0.09, 0.36, 0.50) : vec3(1.0, 0.88, 0.66);'
	}
})
