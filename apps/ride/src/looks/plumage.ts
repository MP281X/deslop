// The hills are the back of a bird, the feathers on them with their tips down the hill, ahead or back. The giants wear a coat of them, and the sky is one great wing.
import {Array} from 'effect'

import {makeLook} from './look.ts'

import {VariantId} from '#room/contract.ts'

// Half a feather: across, and from its root to its tip.
const HALF = [
	[0, 0],
	[0.3, 0],
	[1, 0.42],
	[0.8, 0.78],
	[0, 1]
] as const

export const plumage = makeLook({
	ahead: 5,
	blade: {
		corners: [-0.25, 0, 0.25, 0, -0.95, 0.4, 0.95, 0.4, -0.86, 0.75, 0.86, 0.75, 0, 1],
		count: 42_000,
		triangles: [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6]
	},
	coat: {
		corners: Array.flatMap([-1, 1], side => Array.flatMap(HALF, corner => [corner[0] * side, corner[1], side])),
		count: 8000,
		triangles: [0, 1, 2, 0, 2, 3, 0, 3, 4, 5, 6, 7, 5, 7, 8, 5, 8, 9]
	},
	// Further off the feathers painted on the ground do: standing ones would only speckle it.
	grass: {far: 0.3},
	id: VariantId.make('plumage'),
	isSmooth: true,
	lines: {giant: 0, rider: 0.03},
	name: 'Plumage',
	own: `
const vec3 EYE = vec3(0.1, 0.44, -0.8924);
const vec3 QUILL[7] = vec3[7](vec3(0.04, 0.13, 0.26), vec3(0.03, 0.25, 0.37), vec3(0.03, 0.42, 0.44), vec3(0.12, 0.58, 0.42), vec3(0.47, 0.72, 0.30), vec3(0.88, 0.80, 0.28), vec3(0.99, 0.68, 0.26));
// What a meadow's own ground has in their place.
const vec3 MEADOW[7] = vec3[7](vec3(0.10, 0.31, 0.21), vec3(0.14, 0.38, 0.20), vec3(0.21, 0.48, 0.19), vec3(0.37, 0.62, 0.18), vec3(0.62, 0.77, 0.20), vec3(0.84, 0.83, 0.27), vec3(0.93, 0.79, 0.29));
// The sky's from above down to its clouds.
const vec3 DOWN[6] = vec3[6](vec3(0.38, 0.66, 0.84), vec3(0.48, 0.74, 0.88), vec3(0.62, 0.83, 0.90), vec3(0.85, 0.85, 0.91), vec3(0.95, 0.89, 0.87), vec3(0.98, 0.95, 0.90));
const vec3 NOON[6] = vec3[6](vec3(0.25, 0.45, 0.85), vec3(0.34, 0.56, 0.94), vec3(0.56, 0.75, 0.98), vec3(0.80, 0.72, 0.87), vec3(1.0, 0.81, 0.68), vec3(1.0, 0.95, 0.84));
// The feathers' colour from deep shade to warm light in the place that begins at o: QUILL on a green meadow, and the land's own the less it is one.
vec3 quill(int o, float h) {
	int i = int(clamp(h, 0.0, 6.0));
	vec3 own = i < 6 ? tone[o + i].rgb : mix(tone[o + 5].rgb, tone[o + 7].rgb, 0.6);
	return mix(QUILL[i], mix(vec3(luma(own)), own, 1.25), min(0.92, 3.0 * distance(own, MEADOW[i])));
}
// The land's own sky has its lightest clouds first.
vec3 plume(int i) {
	return over(i < 3 ? i + 1 : 10 - i, NOON[i], DOWN[i]);
}
vec3 mist(vec3 c) {
	return tinted(air.rgb, vec3(0.60, 0.75, 0.95), c);
}
// Any giant's colour as a bird would have it: deep ones glow, yellow ones are ivory, so nothing on it is as warm as its heart.
vec3 dyed(vec3 c) {
	float l = luma(c);
	return mix(clamp(mix(vec3(l), c, 1.9) * 1.2, 0.02, 1.0), vec3(1.0, 0.93, 0.80) * (0.25 + l), smoothstep(0.02, 0.2, c.g - c.b));
}
// Just after a giant broke its pieces are pale behind you, so you stand out from them.
vec3 parted(Body b, vec3 c) {
	return mix(burst(b, c, c * 1.3, c * 1.5 + vec3(0.30, 0.10, 0.04)), mix(air.rgb, vec3(1.0), 0.5), b.kind == RUBBLE ? 0.5 * smoothstep(10.0, 40.0, b.d) * smoothstep(2.0, 0.5, last.w) : 0.0);
}
`,
	// Overlapping feathers, tips along +y. r: which one, g: how far to its tip, b: slow clouds, a: how far from its shaft.
	paint: `vec4 pic(vec2 u) {
	vec2 g = vec2(9.0, 14.0), q = u * g;
	float top = 99.0;
	vec3 best = vec3(0.5, 0.3, 0.5);
	for (int b = -2; b <= 1; b++) for (int a = -1; a <= 1; a++) {
		vec2 i = floor(q) + vec2(a, b), j = mod(i, g);
		float r = h(j + 3.0), r2 = h(j + 17.0);
		vec2 z = q - i - vec2(0.25 + 0.5 * mod(i.y, 2.0) + (r - 0.5) * 0.35, (r2 - 0.5) * 0.5);
		float t = z.y / 2.3;
		if (t >= 0.0 && t <= 1.0 && i.y < top && abs(z.x) < 0.66 * pow(max(0.0, sin(3.1416 * pow(t * 0.97 + 0.015, 1.35))), 0.55)) {
			top = i.y;
			best = vec3(r, t, abs(z.x));
		}
	}
	return vec4(best.rg, v(u * 3.0, vec2(3.0)), best.b);
}`,
	sun: [0.72, 0.62, -0.31],
	words: {
		blade: `
	float r = max(b.l.x * 2.0 + 3.1, 1.0) + (b.r.y - 0.5) * 1.2 * calm(0.4);
	return mix(mix(quill(b.o, r) * 0.55, quill(b.o, r + 0.6) * 1.05 + vec3(0.45, 0.36, 0.20) * b.lit, smoothstep(0.05, 0.7, b.a.y)), vec3(0.05, 0.07, 0.20), smoothstep(0.1, 0.5, b.shade));`,
		cloth: 'return vec4(burn(s, vec3(1.0, 0.55, 0.16), vec3(1.0, 0.96, 0.80)), 1.0);',
		edge: 'return vec3(0.07, 0.05, 0.13);',
		figure: `
	vec4 t = wrap(paint, b, b.kind == RIDER ? 0.9 : 0.6);
	float k = dot(b.n, SUN) + (t.r - 0.5) * 0.5;
	vec3 c = b.kind == GIANT || b.kind == RUBBLE ? dyed(b.c) : b.kind == TREE && (b.part & 1) == 1 && b.c.g > b.c.r ? tinted(b.c, vec3(0.36, 0.61, 0.20), vec3(0.20, 0.61, 0.30)) : b.c, q = mix(dim(c) * 0.62, dim(c) * 1.15, crisp(-0.45, k));
	q = mix(mix(q, c, crisp(0.08, k)), mix(c, vec3(1.0, 0.95, 0.8), 0.42), crisp(0.8, k)) * mix(0.72, 1.08, smoothstep(0.1, 0.7, t.g));
	if (isHeart(b)) q = mix(vec3(0.42, 0.05, 0.12), vec3(0.95, 0.22, 0.12), b.hot);
	return vec4(b.kind == GIANT ? warm(b, q) : parted(b, q), 0.0);`,
		ground: `
	float rest = mix(1.0, 0.45, smoothstep(45.0, 150.0, g.d));
	vec2 u = g.p * vec2(12.0, 6.0) / 256.0, f = vec2(1.0, g.l.z > 0.0 ? -1.0 : 1.0);
	vec4 t = textureGrad(paint, u * f, dFdx(u) * f, dFdy(u) * f);
	float r = max(g.l.x * 2.0 + 3.2, 1.0) + (t.r - 0.5) * 1.7 + (texture(paint, g.p / 128.0).b - 0.5) * 2.4;
	vec3 c = mix(quill(g.o, r), quill(g.o, r + 1.0), smoothstep(0.72, 0.8, t.g) * calm(0.4) * rest) * mix(0.80, mix(0.42, 1.1, smoothstep(0.05, 0.75, t.g)), calm(0.4) * rest);
	c = mix(c, c * 1.25 + 0.03, 1.0 - smoothstep(0.03, 0.12, t.a)) * (0.82 + 0.3 * dot(facing(g.l), SUN)) * mix(0.88, 1.28, crest(g.p));
	c = mix(c, tone[g.o + 10].rgb * mix(0.8, 1.15, t.r), smoothstep(0.4, 0.6, g.rock) * 0.8) * strata(g, t.r);
	vec2 v = band(g, t.r);
	c = mix(c, mix(quill(g.o, 5.0), vec3(1.0, 0.95, 0.80), v.x) * mix(0.8, 1.05, t.g), v.y);
	return sunk(g, c + (c * 0.3 + 0.03) * rush(g.p, g.d), quill(g.o, 5.0), t.r);`,
		// On the cloak, what is dark, the mane and the heart. Hands, face, horns and what only this giant has are bare, and round the heart there is room, so one sees it. Close to the eye they are short, or one would hide you.
		grow: `
	Body b = t.b;
	bool heart = isHeart(b), whole = b.kind == GIANT;
	vec3 to = b.w - (distance(b.w, hearts[0].xyz) < distance(b.w, hearts[1].xyz) ? hearts[0] : hearts[1]).xyz;
	if (b.part == HAND || b.part == BONE || b.part > 5 && b.part != INSIDE || b.part == GOLD && (t.r.x > 0.8 || whole && to.y > 0.8 * b.size) || whole && heart != length(to) < 0.36 * b.size) return b.w;
	float l = b.size * (heart ? 0.067 : b.part == GOLD ? 0.11 : 0.133) * mix(0.7, 1.3, t.r.x) * (b.kind == RUBBLE ? 0.9 : 1.0) * smoothstep(3.0, 12.0, b.d);
	return b.w + t.down * t.a.y * l + normalize(cross(b.n, t.down)) * t.a.x * l * 0.21 + b.n * (0.002 * b.size + t.a.y * (1.25 - t.a.y * 0.7) * l * 0.26);`,
		haze: 'return mix(c, mist(vec3(0.58, 0.80, 0.86)), (1.0 - exp(-max(0.0, d - 70.0) * 0.0034)) * 0.86);',
		// Feathers in a spiral round one point: a turn round it is three tiles each way, so it closes.
		sky: `
	vec3 up = normalize(vec3(-0.12, 0.90, 0.42)), side = cross(up, EYE);
	float c = dot(r, EYE);
	vec2 q = vec2(atan(dot(r, side), dot(r, up)), 0.5 * log((1.0 + c) / max(1.0 - c, 1e-4))) / 6.2832, u = vec2(3.0 * q.x - 6.0 * q.y, 3.0 * q.x + 1.5 * q.y), x = dFdx(u), y = dFdy(u);
	vec4 t = textureGrad(paint, u, x - round(x), y - round(y));
	float a = textureLod(paint, vec2(q.x + q.y * 2.0, q.y * 2.0 - q.x), 3.0).b, k = (a - 0.5) * 8.0 + (t.r - 0.5) * 1.6 + 1.0 - 2.4 * r.y;
	vec3 m = plume(k > 2.9 ? 5 : k > 2.1 ? 4 : k > 1.4 ? 3 : k > 0.4 ? 2 : k > -0.8 ? 1 : 0);
	m = mix(m * mix(0.91, 1.02, smoothstep(0.0, 0.7, t.g)), mist(vec3(0.66, 0.86, 0.89)), smoothstep(0.30, 0.02, r.y) * 0.8);
	m = mix(m, plume(5) * 1.02, smoothstep(0.955, 0.992, c));
	float z = atan(r.x, -r.z), h = 0.035 + 0.09 * texture(paint, vec2(z * 0.35, 0.3)).b;
	vec4 f = texture(paint, vec2(z * 2.0, 4.0 * r.y));
	return mix(m, over(12, vec3(0.45, 0.66, 0.66), mix(vec3(0.42, 0.70, 0.72), vec3(0.52, 0.78, 0.76), f.r)) * mix(0.9, 1.05, f.g), crisp(0.0, h + (f.r - 0.5) * 0.03 - r.y));`,
		speck: 'return vec4(s.made == EARTH ? quill(whose(vec2(s.at.x, -s.at.z)), 2.0 + s.seed * 4.0) : s.c, 1.0);',
		// Only yours has a pale ring.
		spot: `
	float r = length(q);
	return vec4(mix(vec3(0.05, 0.07, 0.20), vec3(1.0, 0.95, 0.82), distance(riders[who].xz, org.yz) < 0.01 ? crisp(0.84, r) * (1.0 - crisp(0.93, r)) : 0.0), 1.0);`,
		stand: `
	float h = mix(0.55, 1.15, b.r.z) * b.grow, lift = min(clamp(0.30 + 0.25 * b.r.y + b.wind * 0.10 + length(b.push) * 0.35, 0.12, 0.9), b.high / max(h, 0.01));
	vec3 t = normalize(vec3((b.r.w - 0.5) * 0.8 + b.push.x * 0.4 - clamp(b.l.w * 3.0, -0.8, 0.8), 0.0, clamp(b.l.z * 8.0, -1.0, 1.0))), w = b.foot + t * b.a.y * h;
	w.y = hh(vec2(w.x, -w.z)) + 0.03 + lift * h * b.a.y * (1.4 - 0.6 * b.a.y);
	return w + vec3(-t.z, 0.0, t.x) * b.a.x * h * mix(0.15, 0.22, b.r.y);`,
		tuft: `
	Body b = t.b;
	float k = dot(normalize(b.n - t.down * 0.33), SUN) + (t.r.y - 0.5) * 0.5;
	vec3 c = dyed(b.c);
	if (isHeart(b) || b.kind == RUBBLE && b.part == INSIDE && b.hot > 0.35) return mix(mix(vec3(0.45, 0.06, 0.14), vec3(0.66, 0.14, 0.18), t.r.y), t.r.y > 0.7 ? vec3(1.0, 0.78, 0.34) : vec3(1.0, 0.25, 0.14), b.hot) * mix(mix(0.42, 0.86, b.hot), 1.08, smoothstep(-0.45, 0.55, k)) * mix(0.8, 1.1, t.a.y);
	c *= mix(vec3(0.44, 0.38, 0.58), vec3(1.08), smoothstep(-0.45, 0.55, k)) * mix(0.55, 1.1, t.a.y) * (t.a.z > 0.0 ? 1.07 : 0.88);
	return b.kind == GIANT ? warm(b, c) : parted(b, c);`
	}
})
