// The sun is covered. Twilight stands all round the horizon, the black disc wears its crown, and what light is left falls through as thousands of small crescents that lie on the hills.
import {Array, Number} from 'effect'

import {Dome} from './dome.ts'
import {makeLook} from './look.ts'
import type {Stage} from './stage.ts'

import {Dice} from '#game/dice.ts'
import type {Vector} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Where the disc stands, in radians round to the right and up.
const X = 0.11
const Y = 0.64
// The crown from its root to its tips.
const COLOURS: readonly [Vector, ...Vector[]] = [
	[1, 0.97, 0.88],
	[0.95, 0.78, 0.62],
	[0.62, 0.45, 0.58],
	[0.3, 0.26, 0.48]
]

function* crown(stage: Stage) {
	const dome = new Dome(stage)
	const dice = new Dice(71)
	for (const _ of Array.range(1, 3400)) {
		const around = dice.next() * 6.2832
		const reach = Number.max(0.25, 0.6 + 0.4 * Math.sin(around * 2 + 0.7) + 0.35 * Math.sin(around * 5 + 2))
		const out = dice.next() ** 1.7
		const long = 0.008 + 0.06 * Number.min(1, out * 2.5)
		const away = 0.116 + long * 1.15 + out * 0.36 * reach
		dome.put({
			angle: around + (dice.next() - 0.5) * 0.2,
			chance: dice.next(),
			colour: COLOURS[Array.countBy([0.2, 0.45, 0.7], end => out >= end)] ?? COLOURS[0],
			layer: out < 0.45 ? 2 : 1,
			long,
			wide: 0.0022 + 0.004 * (1 - out),
			x: X + (Math.cos(around) * away) / Math.cos(Y),
			y: Y + Math.sin(around) * away
		})
	}
	yield false
	return [dome]
}

export const eclipse = makeLook({
	back: [0.08, 0.08, 0.2],
	grass: {tall: 0.8, wide: 0.9},
	id: VariantId.make('eclipse'),
	isClear: true,
	lines: {giant: 0.05, rider: 0.02},
	name: 'Eclipse',
	// moons: how much of a crescent lies here, `keep` how many there are. fallen: their colour and how much they cover: gold where the hill falls, where it rises only a breath lighter than the ground.
	own: `
float moons(vec2 p, float cell, float keep) {
	vec4 t = texture(tile, p / (cell * 16.0));
	return smoothstep(0.25, 0.75, t.r) * (1.0 - smoothstep(keep - 0.02, keep + 0.02, t.g / max(t.r, 0.02)));
}
vec4 fallen(vec2 p, float slope, float d) {
	float keep = clamp(0.50 - slope, 0.20, 0.95), m = max(moons(p, 2.0, keep) * (1.0 - smoothstep(50.0, 95.0, d)), moons(p + 31.0, 4.0, keep * 0.7) * smoothstep(14.0, 40.0, d) * (1.0 - smoothstep(130.0, 230.0, d)));
	vec3 c = mix(vec3(0.27, 0.20, 0.42), vec3(0.93, 0.50, 0.32), smoothstep(0.10, -0.08, slope));
	return vec4(mix(c, vec3(1.0, 0.86, 0.60), smoothstep(-0.10, -0.42, slope)), m);
}
vec3 dusk(float h) {
	vec3 c = mix(vec3(0.98, 0.60, 0.30), vec3(0.80, 0.36, 0.34), smoothstep(0.0, 0.09, h));
	c = mix(c, vec3(0.36, 0.24, 0.42), smoothstep(0.06, 0.22, h));
	return mix(c, vec3(0.065, 0.07, 0.19), smoothstep(0.18, 0.6, h));
}
`,
	sun: [Math.sin(X) * Math.cos(Y), Math.sin(Y), -Math.cos(X) * Math.cos(Y)],
	things: crown,
	// Crescents, all turned the same way as the sun above. r: is one here, g: which, times r.
	tile: `vec4 pic(vec2 u) {
	vec2 q = u * 16.0, i = floor(q);
	float m = 0.0, w = 0.0;
	for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
		vec2 j = i + vec2(a, b), k = mod(j, 16.0);
		float r = h(k + 2.4), s = 0.30 + 0.34 * fract(r * 17.0), aa = 0.016 / s;
		vec2 e = (q - j - 0.5 - (vec2(h(k + 3.3), h(k + 7.7)) - 0.5) * 0.8) / s;
		float c = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, length(e))) * smoothstep(1.0 - aa, 1.0 + aa, length(e - vec2(0.42, 0.30)));
		if (c > m) {
			m = c;
			w = r;
		}
	}
	return vec4(m, m * w, 0.0, 1.0);
}`,
	words: {
		blade: `
	float t = b.a.y, k = -b.l.z * 1.6 + (b.r.y - 0.5) * 0.6;
	vec3 c = k > 0.6 ? vec3(0.70, 0.37, 0.34) : k > 0.1 ? vec3(0.44, 0.23, 0.38) : k > -0.35 ? vec3(0.24, 0.16, 0.38) : vec3(0.15, 0.13, 0.33);
	c = tinted(tone[b.o + 3].rgb, vec3(0.369, 0.620, 0.180), c);
	vec4 m = fallen(b.p, b.l.z, b.d);
	c = mix(mix(c * 0.6, c * 1.25, t), m.rgb, m.a * mix(0.25, 1.0, t));
	c = mix(c * (1.0 - 0.7 * b.shade), vec3(1.0, 0.72, 0.42), step(0.12, b.shade) * step(b.shade, 0.6) * t);
	return mix(c, vec3(1.0, 0.8, 0.5), max(step(0.35, wave(b.foot, 75.0, 16.0)) * t, b.lit * step(0.25, b.r.z + b.lit * 0.3)));`,
		cloth: 'return vec4(burn(s, vec3(1.0, 0.58, 0.20), vec3(1.0, 0.93, 0.70)), 0.75);',
		edge: 'return dot(b.n, SUN) > 0.0 ? vec3(1.0, 0.82, 0.62) : vec3(0.05, 0.05, 0.13);',
		figure: `
	float r = bristle(b.v, b.kind == RIDER ? 1.0 : 0.42), k = dot(b.n, SUN) + r, s = dot(b.n, normalize(eye.xyz - b.w)) + r * 0.3;
	vec3 ring = mix(vec3(1.0, 0.25, 0.10), mix(vec3(1.0, 0.56, 0.16), vec3(1.0, 0.86, 0.42), crisp(0.85, s)), crisp(0.35, s));
	vec4 heart = vec4(mix(mix(vec3(0.55, 0.16, 0.17), ring, b.hot), vec3(0.05, 0.02, 0.06), crisp(1.0 - mix(0.42, -0.4, b.hot), s)), 0.85 * b.hot + 0.1);
	vec3 c = b.c, low = c * vec3(0.22, 0.20, 0.36) + vec3(0.03, 0.03, 0.09), middle = c * vec3(0.55, 0.42, 0.55) + vec3(0.04, 0.02, 0.06);
	if (b.kind == RIDER) {
		c = max(c, vec3(0.20, 0.17, 0.36));
		low = c * vec3(0.42, 0.36, 0.55) + vec3(0.04, 0.03, 0.10);
		middle = c * vec3(0.85, 0.68, 0.72) + vec3(0.05, 0.02, 0.05);
		k += 0.22;
	} else {
		low = mix(vec3(luma(low)), low, 0.6);
	}
	vec3 q = mix(mix(low, middle, crisp(-0.1, k)), mix(b.c, vec3(1.0, 0.80, 0.6), 0.5), crisp(0.6, k));
	q = burst(b, q, mix(q, vec3(0.62, 0.24, 0.36), 0.8), vec3(1.0, 0.74, 0.45));
	return isHeart(b) ? heart : vec4(q, b.kind == GIANT ? 0.55 * smoothstep(35.0, 120.0, b.d) : 0.0);`,
		ground: `
	float r = laid(g.p).x, slope = g.l.z, k = -slope * 1.6 + (r - 0.5) * 0.6;
	vec3 c = mix(vec3(0.105, 0.10, 0.26), vec3(0.15, 0.125, 0.32), crisp(-0.70, k));
	c = mix(c, vec3(0.23, 0.155, 0.36), crisp(-0.28, k));
	c = mix(c, vec3(0.42, 0.21, 0.36), crisp(0.12, k));
	c = mix(c, vec3(0.66, 0.33, 0.32), crisp(0.62, k));
	c = mix(c, mix(vec3(0.27, 0.18, 0.44), vec3(0.66, 0.31, 0.36), smoothstep(-1.5, -0.5, k)), runs(g.p, k, g.d) * 0.85);
	c = tinted(tone[g.o + 3].rgb, vec3(0.369, 0.620, 0.180), c);
	vec4 m = fallen(g.p, slope, g.d);
	c = mix(c, m.rgb, m.a * (1.0 - 0.8 * smoothstep(0.12, 0.3, slope)) * (1.0 - 0.45 * smoothstep(80.0, 260.0, g.d)));
	c = sunk(g, c * strata(g, r) * (1.0 - 0.3 * g.rock), vec3(0.40, 0.24, 0.36), r);
	vec2 v = band(g, r);
	c = mix(c, mix(vec3(1.0, 0.56, 0.28), vec3(1.0, 0.86, 0.56), v.x), v.y);
	return mix(c, vec3(1.0, 0.80, 0.50), step(0.35, wave(g.w, 75.0, 16.0) + (r - 0.5) * 0.4) * 0.85);`,
		haze: 'return mix(c, tinted(air.rgb, vec3(0.60, 0.75, 0.95), vec3(0.40, 0.25, 0.38)), (1.0 - exp(-max(0.0, d - 40.0) * 0.0040)) * 0.85);',
		sky: `
	vec2 q = vec2((atan(r.x, -r.z) - ${X}) * ${Math.cos(Y)}, asin(min(r.y, 0.9999)) - ${Y});
	float n = texture(paint, vec2(atan(r.x, -r.z) * 0.7, r.y * 2.0)).b - 0.5;
	vec3 c = mix(vec3(1.0, 0.95, 0.82), tinted(air.rgb, vec3(0.60, 0.75, 0.95), dusk(floor((r.y + n * 0.10) * 16.0 + 0.5) / 16.0)), crisp(0.235, length(q) + n * 0.05));
	return mix(vec3(0.012, 0.012, 0.04), c, crisp(0.116, disc(r, SUN)));`,
		speck:
			'return s.made == EARTH ? vec4(vec3(1.0, 0.75, 0.5) * 0.8, 0.8) : s.made == WIND ? vec4(vec3(1.0, 0.85, 0.7) * 0.35, 0.0) : vec4(s.c, 1.0);',
		// A small eclipse too, so one sees where one comes down.
		spot: `
	float r = length(q), ring = crisp(0.74, r) * (1.0 - crisp(0.83, r));
	return mix(vec4(vec3(0.05, 0.035, 0.14) * 0.68, 0.68), vec4(1.0, 0.72, 0.42, 1.0), ring);`,
		water:
			'return n == 0 ? vec3(0.05, 0.05, 0.16) : n == 1 ? vec3(0.12, 0.10, 0.29) : n == 2 ? vec3(0.42, 0.24, 0.40) : n == 3 ? vec3(0.93, 0.52, 0.34) : vec3(1.0, 0.86, 0.62);'
	}
})
