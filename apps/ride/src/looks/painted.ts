// Today's look: everything is brush strokes that lie on the things themselves.
import {makeLook} from './look.ts'
import {painting} from './sky.ts'

import {VariantId} from '#room/contract.ts'

export const painted = makeLook({
	id: VariantId.make('painted'),
	lines: {giant: 0.024, rider: 0.026},
	name: 'Painted',
	// turf: flat tones of the ground from deep shade to full light. heaven: a colour of the sky; under the next land every stroke changes once, the ones at the horizon first. tones: the same for any colour, with a ragged border.
	own: `
vec3 turf(int o, vec4 l, float rock, float r, float aa) {
	float k = l.x + (r - 0.5) * 0.74;
	vec3 c = mix(tone[o].rgb, tone[o + 1].rgb, smoothstep(-0.86 - aa, -0.86 + aa, k));
	c = mix(c, tone[o + 2].rgb, smoothstep(-0.44 - aa, -0.44 + aa, k));
	c = mix(c, tone[o + 3].rgb, smoothstep(-0.10 - aa, -0.10 + aa, k));
	c = mix(c, tone[o + 4].rgb, smoothstep(0.24 - aa, 0.24 + aa, k));
	c = mix(c, tone[o + 5].rgb, smoothstep(0.76 - aa, 0.76 + aa, k));
	vec3 bare = mix(tone[o + 10].rgb * vec3(0.55, 0.50, 0.66), tone[o + 10].rgb, smoothstep(-0.3 - aa, -0.3 + aa, k));
	return mix(c, bare, smoothstep(0.45, 0.55, rock + (r - 0.5) * 0.5));
}
vec3 heaven(int i, float r, float y) {
	return high[rim.y * 1.7 > r * 0.55 + clamp(y, 0.0, 1.5) * 0.75 ? i + 13 : i].rgb;
}
vec3 tones(vec3 b, float k) {
	float a = clamp(fwidth(k) * 0.7, 0.004, 0.25);
	vec3 hi = mix(b, vec3(1.0, 0.94, 0.76), 0.45), sh = b * vec3(0.50, 0.47, 0.72) + vec3(0.02, 0.03, 0.10), dp = b * vec3(0.27, 0.25, 0.47) + vec3(0.012, 0.016, 0.07);
	vec3 c = mix(dp, sh, smoothstep(-0.60 - a, -0.60 + a, k));
	c = mix(c, b, smoothstep(0.12 - a, 0.12 + a, k));
	return mix(c, hi, smoothstep(0.84 - a, 0.84 + a, k));
}
float fine(int kind) {
	return kind == RIDER ? 1.0 : kind == GIANT ? 0.42 : 0.62;
}
`,
	sun: [0.72, 0.62, -0.31],
	things: painting,
	words: {
		blade: `
	float t = b.a.y;
	vec3 c = turf(b.o, b.l, 0.0, b.r.y, 0.08) * mix(vec3(0.50, 0.60, 0.62), vec3(1.12), smoothstep(-0.1, 0.85, t));
	if (b.r.w > 1.0 - 0.14 * tone[b.o + 2].w && b.l.y + b.r.z * 0.6 > 0.62) c = mix(tone[b.o + 8].rgb, tone[b.o + 9].rgb, smoothstep(-0.1, 0.8, t));
	c = mix(c, mix(tone[b.o + 7].rgb, vec3(1.0, 0.95, 0.76), step(0.45, b.r.w)), b.lit * step(0.25, b.r.z + b.lit * 0.3));
	return mix(c, c * vec3(0.46, 0.55, 0.66), b.shade);`,
		cloth: `
	vec4 t = texture(paint, vec2(s.across * 0.30, s.along * 0.13 + float(s.who) * 0.3));
	float k = dot(s.n, SUN) + (t.r - 0.5) * 0.34;
	float a = clamp(fwidth(k) * 0.7, 0.004, 0.2), h = s.heat, f = s.along * 0.17 + (t.r - 0.5) * 0.42;
	vec3 c = s.c;
	c = mix(c, vec3(1.0, 0.55, 0.16), h * step(0.34, f));
	c = mix(c, vec3(1.0, 0.82, 0.36), h * step(0.66, f));
	c = mix(c, vec3(1.0, 0.96, 0.80), h * step(0.94, f));
	vec3 inner = mix(c * vec3(0.66, 0.36, 0.42), c * vec3(0.93, 0.70, 0.55), h * step(0.34, f));
	k -= s.front ? 0.0 : 0.45;
	return vec4(mix(inner, c, smoothstep(0.05 - a, 0.05 + a, k)), 1.0);`,
		edge: 'return vec3(0.075, 0.06, 0.115);',
		figure: `
	float r = bristle(b.v, fine(b.kind));
	vec3 q = tones(b.c, dot(b.n, SUN) + r);
	if (b.kind == GIANT && b.hot > 0.0 && isHeart(b)) {
		float s = dot(b.n, SUN) * 0.8 + bristle(b.v, 1.9) * 2.0;
		q = mix(q, mix(mix(mix(vec3(0.80, 0.13, 0.13), vec3(1.0, 0.30, 0.16), step(-0.10, s)), vec3(1.0, 0.55, 0.22), step(0.34, s)), vec3(1.0, 0.86, 0.50), step(0.66, s)), b.hot);
	}
	if (b.kind == RUBBLE && b.part == INSIDE) {
		q = tones(mix(b.c, vec3(0.72, 0.17, 0.18), b.hot), dot(b.n, SUN) * 0.7 + 0.2 + r);
		float e = r + b.hot * 0.09;
		q = mix(q, vec3(1.0, 0.38, 0.16), smoothstep(0.125, 0.14, e));
		q = mix(q, vec3(1.0, 0.82, 0.42), smoothstep(0.20, 0.215, e));
	}
	return vec4(q, 0.0);`,
		ground: `
	vec2 p = g.p;
	vec4 a = texture(paint, vec2(2.0 * p.y - p.x, 2.0 * p.x + p.y) / 64.0), b = texture(paint, vec2(2.0 * p.y + p.x, 2.0 * p.x - p.y).yx / 256.0);
	float r = a.r * 0.55 + b.r * 0.45;
	// Without grass the strokes are finer.
	r = mix(r, texture(paint, vec2(2.0 * p.y + p.x * 0.6, 2.0 * p.x - p.y * 0.6) / 17.0).r, 0.5 * (1.0 - tone[g.o + 1].w) * (1.0 - smoothstep(8.0, 46.0, g.d)));
	vec3 c = turf(g.o, g.l, g.rock, r, clamp(fwidth(g.l.x + r * 0.74) * 0.7, 0.004, 0.2));
	float t = a.g + g.l.y * 0.34;
	c = mix(c, mix(tone[g.o + 6].rgb, tone[g.o + 7].rgb, b.g), smoothstep(1.10, 1.13, t) * step(0.2, tone[g.o + 2].w));
	c *= (1.0 - 0.16 * smoothstep(0.93, 0.95, b.g) * tone[g.o + 1].w) * strata(g, r);
	c = sunk(g, c, tone[g.o + 5].rgb, r) * mix(vec3(0.62, 0.70, 0.72), vec3(1.0), 1.0 - tone[g.o].w * (1.0 - smoothstep(4.0, 30.0, g.d)));
	vec2 v = band(g, r);
	return mix(c, mix(tone[g.o + 7].rgb, vec3(1.0, 0.95, 0.76), v.x), v.y);`,
		haze: 'return mix(c, air.rgb, (1.0 - exp(-max(0.0, d - 70.0) * 0.0032)) * 0.86);',
		line: `
	vec2 u = b.v.xy * 2.3 + b.v.z * 1.7;
	return smoothstep(0.36, 0.62, textureLod(paint, u * 0.21 * fine(b.kind), 3.0).b) * clamp(b.d * 0.12, 0.7, b.kind == RIDER ? 2.4 : 20.0);`,
		speck: 'return vec4(s.c, 1.0);',
		spot: `
	vec4 a = texture(paint, vec2(2.0 * g.p.y - g.p.x, 2.0 * g.p.x + g.p.y) / 64.0);
	vec3 c = turf(g.o, g.l - vec4(0.35, 0.0, 0.0, 0.0), g.rock, a.r, 0.02) * vec3(0.46, 0.55, 0.66);
	return vec4(g.vein.z - hh(g.p) > 0.3 ? water(0) * mix(0.65, 0.92, step(0.5, a.r)) : c, 1.0);`
	}
})
