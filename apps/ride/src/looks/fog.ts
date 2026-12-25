// A sea of cloud before sunrise. The valleys are full of it and the hills stand out as islands; whoever dives in finds it thin around them, and what burns glows through.
import {makeLook} from './look.ts'

import {VariantId} from '#room/contract.ts'

export const fog = makeLook({
	back: [0.86, 0.86, 0.74],
	grass: {tall: 0.75},
	id: VariantId.make('fog'),
	isClear: true,
	lines: {giant: 0, rider: 0.018},
	name: 'Sea of fog',
	// TOP: so many metres above the land's level the cloud ends. dyed: a colour of the meadow in the hue of another land. aloft: a colour of the sky, or of the cloud, in this land's hue. under: how much of the way from a to b, two heights above the level, lies in the cloud.
	// shine: how near the way r, d metres long, passes a heart. halo: the light of the next two on that way, k of it.
	own: `
const float TOP = 13.0;
vec3 dyed(vec3 own, vec3 meadow, vec3 c) {
	float a = luma(own), b = luma(meadow);
	own /= a;
	return mix(c, own * luma(c), min(0.9, distance(own, meadow / b) * 1.5)) * clamp(a / b, 0.8, 1.35);
}
vec3 aloft(int i, vec3 meadow, vec3 c) {
	return dyed(mix(high[i].rgb, high[i + 13].rgb, rim.y), meadow, c);
}
float filled(float h) {
	float x = TOP - h;
	return -0.5 * (x + sqrt(x * x + 5.0));
}
float under(float a, float b) {
	float e = abs(a - b) < 0.1 ? 0.1 : a - b;
	return clamp((filled(b + e) - filled(b)) / e, 0.0, 1.0);
}
float shine(vec4 heart, vec3 r, float d) {
	vec3 to = heart.xyz - eye.xyz, q = to - r * clamp(dot(to, r) / (d * d), 0.0, 1.0);
	float l = length(to), far = 1.0 + dot(q, q) * 0.005;
	return heart.w < 0.0 ? 0.0 : (0.35 + 0.65 * heart.w) * smoothstep(25.0, 90.0, l) * (1.0 - smoothstep(480.0, 560.0, l)) / (far * far);
}
vec3 halo(vec3 c, vec3 r, float d, float k) {
	return mix(c, vec3(1.0, 0.52, 0.26), min((shine(hearts[0], r, d) + shine(hearts[1], r, d)) * k, 0.8));
}
const vec3 TONES[4] = vec3[4](vec3(0.065, 0.225, 0.30), vec3(0.11, 0.34, 0.37), vec3(0.33, 0.52, 0.43), vec3(0.86, 0.80, 0.58));
const vec3 GRASS[4] = vec3[4](vec3(0.14, 0.38, 0.20), vec3(0.21, 0.48, 0.19), vec3(0.37, 0.62, 0.18), vec3(0.84, 0.83, 0.27));
vec3 soil(int o, int i) {
	return dyed(tone[i == 3 ? o + 5 : o + 1 + i].rgb, GRASS[i], TONES[i]);
}
`,
	sun: [0.299, 0.427, -0.853],
	words: {
		blade: `
	float quiet = calm(0.35), k = -b.l.z * 1.7 + (b.r.y - 0.5) * 0.7 * quiet;
	vec3 c = soil(b.o, k > 0.85 || b.r.w > 1.23 - 0.31 * quiet && k > 0.1 ? 3 : k > 0.32 ? 2 : k > -0.1 ? 1 : 0) * mix(0.85 - 0.35 * quiet, 1.15, b.a.y);
	return mix(c * (1.0 - 0.6 * b.shade), vec3(1.0, 0.90, 0.68), max(b.lit * step(0.25, b.r.z + b.lit * 0.3), step(0.35, wave(b.foot, 75.0, 16.0)) * b.a.y));`,
		cloth: 'return vec4(burn(s, vec3(1.0, 0.58, 0.20), vec3(1.0, 0.93, 0.70)), 0.7);',
		edge: 'return vec3(0.03, 0.10, 0.16);',
		figure: `
	float r = bristle(b.v, b.kind == RIDER ? 1.0 : 0.42), k = dot(b.n, normalize(vec3(0.3, 1.0, -0.2))) + r, e = dot(b.n, SUN) + r * 0.6;
	float s = dot(b.n, normalize(eye.xyz - b.w)) + r;
	vec4 heart = vec4(mix(mix(vec3(0.38, 0.06, 0.15), vec3(0.78, 0.30, 0.16), crisp(0.85, s)), mix(vec3(1.0, 0.36, 0.16), vec3(1.0, 0.88, 0.62), crisp(0.7, s)), b.hot), 0.6 + 0.35 * b.hot);
	if (b.kind == RIDER) {
		vec3 q = mix(b.c * vec3(0.38, 0.42, 0.50) + vec3(0.01, 0.04, 0.08), mix(b.c, vec3(0.88, 0.95, 0.86), 0.4), crisp(0.10, k));
		return vec4(mix(q, mix(b.c, vec3(1.0, 0.86, 0.62), 0.7), crisp(0.55, e)), 0.3);
	}
	// What is soft to land on keeps its colour.
	float soft = b.kind == TREE ? b.hot : 0.0;
	vec3 q = mix(vec3(luma(b.c)), b.c, 0.25 + 0.65 * soft), c = mix(q * mix(vec3(0.12, 0.20, 0.28), vec3(0.55, 0.45, 0.50), soft) + vec3(0.01, 0.05, 0.09), mix(q, vec3(0.75, 0.88, 0.80), 0.35 - 0.3 * soft) * (0.62 + 0.38 * soft), crisp(0.30, k));
	if (b.kind == GIANT) c = mix(c, vec3(0.98, 0.70, 0.46), crisp(0.34, e));
	return isHeart(b) ? heart : vec4(burst(b, c, mix(c, vec3(0.52, 0.68, 0.62), 0.75), vec3(1.0, 0.87, 0.68)), b.kind == GIANT ? 0.4 * smoothstep(40.0, 120.0, b.d) : 0.4 * soft);`,
		ground: `
	float r = laid(g.p).x, k = -g.l.z * 1.7 + (r - 0.5) * 0.7;
	vec3 dark = soil(g.o, 0), light = soil(g.o, 2), c = dark * mix(0.85, 1.0, crisp(-0.75, k));
	c = mix(c, mix(dark * 1.7, light, smoothstep(-1.5, -0.5, k)), runs(g.p, k, g.d) * 0.6 * calm(0.7));
	c = mix(c, dark * 1.45, crisp(-0.15, k));
	c = mix(c, light, crisp(0.36, k));
	float gold = crisp(0.92, k);
	if (gold > 0.0) c = mix(c, soil(g.o, 3), gold);
	c = sunk(g, c * strata(g, r), vec3(0.42, 0.60, 0.52), r);
	vec2 v = band(g, r);
	c = mix(c, mix(vec3(0.95, 0.66, 0.40), vec3(1.0, 0.93, 0.72), v.x), v.y);
	return mix(c, vec3(1.0, 0.90, 0.68), step(0.35, wave(g.w, 75.0, 16.0) + (r - 0.5) * 0.4) * 0.8);`,
		// First the air, which makes far islands pale, then the cloud before and around them. Its steps and the soft lines in it follow the ground's height, only its waves bend them, so a slope shows also where the cloud is thick.
		haze: `
	if (eye.y < rim.w) return mix(c, water(1), 1.0 - exp(-d * 0.012));
	if (d < 20.0) return c;
	float a = eye.y - air.w, b = w.y - level(-w.z), above = smoothstep(0.0, 18.0, a - TOP), near = 1.0 - smoothstep(130.0, 260.0, d), start = smoothstep(20.0, 95.0, d);
	vec3 r = w - eye.xyz, q = r * clamp((a - TOP) / max(a - b, 0.1), 0.0, 1.0), p = eye.xyz + q;
	vec2 at = vec2(p.x + tm.y * 0.7, org.x - p.z) / 128.0;
	float lod = log2(max(1.0, dot(q, q) * 4.0 / (max(a - TOP, 4.0) * tm.w))), n = textureLod(paint, at, lod).b, sun = n - textureLod(paint, at + vec2(0.012, 0.035), lod).b;
	n = (0.5 - n) * above;
	float line = smoothstep(0.15, 0.85, abs(fract((b + n * 7.0) / 8.0) - 0.5) * 2.0) * near;
	b += n * 9.0;
	float z = b / 2.5;
	b = mix(b, (floor(z) + smoothstep(0.3, 0.7, fract(z))) * 2.5, 0.7 * near);
	float k = 1.0 - exp(-d * under(a, b) * mix(0.006, 0.11, above) * start), away = 0.8 - 0.8 * exp(-max(0.0, d - 60.0) * 0.0030);
	k *= mix(0.7, 0.86, above);
	// A heart that broke blows the cloud away round it, for a moment.
	if (last.w < 3.0) k *= 1.0 - 0.75 * smoothstep(0.0, 1.0, (last.w * 46.0 - distance(w, last.xyz)) / 12.0) * (1.0 - smoothstep(1.6, 3.0, last.w));
	vec3 pale = aloft(4, vec3(0.99, 0.87, 0.74), vec3(0.97, 0.88, 0.72)), cool = aloft(3, vec3(0.56, 0.75, 0.98), vec3(0.50, 0.70, 0.68));
	vec3 cloud = mix(mix(cool, pale, 0.6), mix(cool, vec3(1.0, 0.97, 0.88), 0.75), mix(0.4, smoothstep(-0.02, 0.05, sun), above));
	cloud = mix(mix(cloud, pale, away * (1.0 - near)), cool, 0.45 * line);
	c = mix(mix(c, mix(cool, pale, away), away), cloud, k);
	return halo(c, r, d, (0.25 + max(k, 0.65 - 0.65 * near)) * start);`,
		sky: `
	float n = texture(paint, vec2(atan(r.x, -r.z) * 0.6, r.y * 1.6)).b - 0.5, h = r.y + n * 0.16, l = disc(r, normalize(vec3(0.172, 0.203, -1.0)));
	vec3 low = vec3(0.99, 0.87, 0.74), c = aloft(4, low, vec3(0.99, 0.88, 0.70));
	c = mix(c, aloft(4, low, vec3(0.93, 0.76, 0.60)), crisp(0.05, h));
	c = mix(c, aloft(3, vec3(0.56, 0.75, 0.98), vec3(0.68, 0.80, 0.70)), crisp(0.12, h));
	c = mix(c, aloft(2, vec3(0.34, 0.56, 0.94), vec3(0.45, 0.65, 0.65)), crisp(0.24, h));
	c = mix(c, aloft(1, vec3(0.25, 0.45, 0.85), vec3(0.26, 0.49, 0.55)), crisp(0.42, h));
	c = mix(c, aloft(0, vec3(0.17, 0.34, 0.74), vec3(0.13, 0.34, 0.43)), crisp(0.66, h));
	c = mix(mix(c, vec3(1.0, 0.90, 0.70), 0.45 * (1.0 - crisp(0.19, l + n * 0.03))), vec3(1.0, 0.96, 0.82), (1.0 - crisp(0.118, l)) * mix(0.35, 1.0, crisp(0.125, r.y + n * 0.05)));
	c = mix(c, aloft(4, low, vec3(0.97, 0.88, 0.72)), 1.0 - exp(-max(TOP + air.w - eye.y, 0.0) * 0.010 / max(r.y, 0.08)));
	return halo(c, r * 600.0, 600.0, 0.9);`,
		speck:
			'return s.made == WIND ? vec4(vec3(0.8, 0.95, 0.9) * 0.35, 0.0) : s.made == EARTH ? vec4(vec3(0.75, 0.88, 0.8) * 0.5, 0.6) : vec4(s.c, 1.0);',
		spot: `
	float r = length(q), ring = crisp(0.76, r) * (1.0 - crisp(0.85, r));
	return mix(vec4(vec3(0.01, 0.05, 0.09) * 0.8, 0.8), vec4(mix(crew[who].rgb, vec3(1.0, 0.93, 0.74), 0.4), 1.0), ring);`,
		water:
			'return n == 0 ? vec3(0.06, 0.22, 0.30) : n == 1 ? vec3(0.12, 0.34, 0.40) : n == 2 ? vec3(0.36, 0.58, 0.57) : n == 3 ? vec3(0.80, 0.83, 0.70) : vec3(1.0, 0.96, 0.84);'
	}
})
