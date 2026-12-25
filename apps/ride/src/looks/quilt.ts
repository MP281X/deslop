// Printed cloth sewn over the hills and puffed between its seams, so every fold of the land bends the squares. The giants are patchwork with a stitched heart.
import {makeLook} from './look.ts'

import {VariantId} from '#room/contract.ts'

// A square of the ground is 6.4 metres wide, one of a giant 4.2, one of a tree 1.1.
export const quilt = makeLook({
	back: [0.38, 0.62, 0.78],
	// A leaf of felt.
	blade: {corners: [-0.4, 0, 0.4, 0, -1, 0.55, 1, 0.55, 0, 1], count: 30_000, triangles: [0, 1, 2, 2, 1, 3, 2, 3, 4]},
	id: VariantId.make('quilt'),
	isSmooth: true,
	lines: {giant: 0, rider: 0.021},
	name: 'Quilt',
	// piece: one of the seven cloths, in the colours of the place that begin at o. over: a colour of the sky. dye: the cloth for so much light k. dyed: the same without borders, for where squares are too small to see. prints: how much of a print lies here, `which` picks dots, stripes, checks or none. stitch: a dashed thread, `off` from it and `run` along it. bend: the rows wander as the bends in land/hills.ts do.
	own: `
const vec3 CLOTH[7] = vec3[7](vec3(0.10, 0.26, 0.33), vec3(0.16, 0.42, 0.42), vec3(0.28, 0.55, 0.38), vec3(0.53, 0.69, 0.35), vec3(0.86, 0.80, 0.42), vec3(0.95, 0.64, 0.36), vec3(0.90, 0.42, 0.34));
// What a meadow's own ground has instead of each cloth, and where that stands in \`tone\`.
const vec3 GRASS[7] = vec3[7](vec3(0.10, 0.31, 0.21), vec3(0.14, 0.38, 0.20), vec3(0.21, 0.48, 0.19), vec3(0.37, 0.62, 0.18), vec3(0.84, 0.83, 0.27), vec3(0.96, 0.60, 0.20), vec3(0.96, 0.60, 0.20));
const int TONE[7] = int[7](0, 1, 2, 3, 5, 6, 6);
const vec3 CREAM = vec3(1.0, 0.95, 0.84);
vec3 piece(int o, int i) {
	return tinted(tone[o + TONE[i]].rgb, GRASS[i], CLOTH[i]);
}
vec3 over(int i, vec3 meadow, vec3 c) {
	return tinted(mix(high[i].rgb, high[i + 13].rgb, rim.y), meadow, c);
}
vec3 dye(int o, float k) {
	return piece(o, int(clamp(k * 1.45 + 2.8, 0.0, 6.0)));
}
vec3 dyed(int o, float k) {
	float x = clamp(k * 1.45 + 2.3, 0.0, 5.999), i = floor(x);
	return mix(piece(o, int(i)), piece(o, int(i) + 1), x - i);
}
float prints(vec4 t, float which) {
	return which < 0.3 ? t.r : which < 0.58 ? t.g : which < 0.78 ? t.b : 0.0;
}
float stitch(float off, float run, float wide) {
	return step(0.5, fract(run)) * (1.0 - crisp(wide, abs(off)));
}
float bend(vec2 p) {
	float y = p.y * TURN * 3.0;
	return 5.0 * (sin(p.x * 0.055 + y) - sin(y));
}
`,
	// Felt: r and b soft clouds, g the weave, a hairs.
	paint: `vec4 pic(vec2 u) {
	float b = 0.0, r = 0.0, k = 0.5;
	for (int i = 0; i < 5; i++) {
		float m = exp2(float(i) + 2.0);
		b += k * v(u * m + float(i) * 0.37, vec2(m));
		r += k * v(u * m * 2.0 + float(i) * 0.71, vec2(m * 2.0));
		k *= 0.5;
	}
	vec2 w = u * 6.2832 * 48.0;
	return vec4(clamp((r - 0.5) * 2.2 + 0.5, 0.0, 1.0), 0.5 + 0.5 * sin(w.x) * sin(w.y), b * 1.03, v(u * 256.0, vec2(256.0)));
}`,
	// A scrap of cloth.
	stroke: {corners: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], triangles: [0, 1, 2, 1, 3, 2]},
	sun: [0.72, 0.62, -0.31],
	// Two by two squares, each with its prints in another size: dots, stripes, checks, and what is sewn: 0 in the seam, 1 on a thread.
	tile: `float dash(float run, float off, float wide) {
	return step(0.5, fract(run)) * (1.0 - smoothstep(wide - 0.003, wide + 0.003, abs(off)));
}
vec4 pic(vec2 u) {
	vec2 q = u * 2.0, i = floor(q), f = fract(q), m = min(f, 1.0 - f), x = vec2(f.x + f.y, f.x - f.y) * 2.5, y = abs(fract(x) - 0.5);
	float n = 8.0 + 2.0 * i.x + 4.0 * i.y, e = min(m.x, m.y), a = min(y.x, y.y), inner = smoothstep(0.05, 0.09, e);
	vec2 c = smoothstep(0.20, 0.30, abs(fract(f * n) - 0.5));
	float sewn = 0.5 * smoothstep(0.0, 0.10, e) - 0.10 * inner * (1.0 - smoothstep(0.0, 0.09, a));
	sewn = mix(sewn, 0.8, inner * dash((y.x < y.y ? x.y : x.x) * 4.0, a, 0.022));
	sewn = mix(sewn, 1.0, dash((m.x < m.y ? f.y : f.x) * 14.0 + 0.25, e - 0.042, 0.011));
	return vec4(1.0 - smoothstep(0.22, 0.28, length(fract(f * n) - 0.5)), c.x, (c.x + c.y) * 0.5, sewn);
}`,
	words: {
		blade:
			'return dyed(b.o, b.l.x + 0.2 + (b.r.y - 0.5) * 0.8) * mix(0.6, 1.15, b.a.y) * mix(1.0, 0.55, b.shade) + vec3(0.55, 0.40, 0.20) * b.lit;',
		cloth: `
	vec3 c = burn(s, vec3(1.0, 0.55, 0.16), vec3(1.0, 0.84, 0.42));
	float hem = min(s.across, 1.0 - s.across);
	if (s.who < 4) c = mix(c, CREAM, 0.85 * step(0.5, fract(s.along * 5.0)) * (1.0 - smoothstep(0.02, 0.035, abs(hem - 0.09))));
	return vec4(dot(s.n, SUN) > 0.0 ? c : c * vec3(0.94, 0.76, 0.66), 1.0);`,
		edge: 'return vec3(0.075, 0.06, 0.115);',
		figure: `
	vec3 c = b.c;
	if (b.kind == RIDER && b.part > 11) return vec4(c, 0.0);
	vec4 felt = wrap(paint, b, b.kind == RIDER ? 1.6 : b.size * 0.05);
	if (isHeart(b)) {
		vec2 z = b.v.xy * b.size * 0.2, y = abs(fract(vec2(z.x + z.y, z.x - z.y)) - 0.5);
		float a = min(y.x, y.y);
		vec3 lit = mix(mix(vec3(0.80, 0.04, 0.10), vec3(1.0, 0.38, 0.14), smoothstep(0.0, 0.26, a)), vec3(1.0, 0.88, 0.45), max(stitch(a, (y.x < y.y ? z.x - z.y : z.x + z.y) * 5.0, 0.016), 1.0 - crisp(0.06, length(y))));
		return vec4(mix(mix(vec3(0.36, 0.05, 0.12), vec3(0.56, 0.10, 0.16), smoothstep(0.0, 0.22, a)), lit, b.hot), 0.5 * b.hot);
	}
	bool isTree = b.kind == TREE;
	if (b.kind == GIANT || b.kind == RUBBLE) {
		c = c.g > c.r ? c.grb : c;
		c = clamp(mix(vec3(luma(c)), c, 1.15) * mix(1.55, 1.0, luma(c)), 0.0, 1.0);
	}
	if (b.kind != RIDER && (isTree ? (b.part & 1) == 1 : b.part < 2 || b.part == INSIDE)) {
		vec2 g = side(b.v * b.size * (isTree ? 0.9 : 0.24), b.r), m = min(fract(g), 1.0 - fract(g));
		vec4 t = wrap(tile, b, b.size * (isTree ? 0.45 : 0.12));
		vec3 a = abs(b.r);
		float which = h2(floor(g) + 40.0) * (b.kind == RUBBLE ? 0.84 : 1.0), top = max(a.x, max(a.y, a.z)), join = 2.0 * top - a.x - a.y - a.z + min(a.x, min(a.y, a.z)), sewn = t.a * 2.0;
		if (!isTree) c = which > 0.93 ? vec3(0.97, 0.87, 0.68) : which > 0.85 ? vec3(0.90, 0.68, 0.38) : which > 0.34 ? c * 1.2 : c * 0.85;
		c = mix(c, CREAM, prints(t, fract(which * 7.0)) * 0.3);
		c *= mix(0.45, 1.0, min(1.0, min(sewn, smoothstep(0.0, 0.12, join))));
		c = mix(c, CREAM, smoothstep(1.1, 1.6, sewn) * step(min(m.x, m.y), 0.075) * step(0.1, join));
	}
	float k = dot(b.n, SUN) + (felt.r - 0.5) * 0.3;
	vec3 q = mix(dim(c) * 0.95, c, smoothstep(-0.4, 0.4, k));
	q = mix(q, mix(c, CREAM, 0.3), smoothstep(0.6, 1.0, k)) * (0.93 + 0.14 * felt.g);
	if (b.kind == GIANT) q = warm(b, q);
	if (b.kind == RUBBLE) q += (q + 0.2) * vec3(0.8, 0.34, 0.08) * max(b.part == INSIDE ? b.hot : 0.0, max(0.0, dot(b.n, normalize(last.xyz - b.w))) * max(0.0, 1.0 - last.w));
	return vec4(q, 0.0);`,
		// Scraps turn over as they fly, wind is a straight thread, a line is a stitch.
		fly: `
	vec3 e = normalize(eye.xyz - s.at), t = normalize(s.by), y = normalize(cross(t, e));
	float turn = s.seed * 6.28 + tm.y * (3.0 + 5.0 * s.seed), over = cos(s.seed * 40.0 + tm.y * (4.0 + 4.0 * s.seed)), wide = max(s.wide * 1.4, s.d * 1.1 / tm.w);
	vec2 lies = s.a.xy * vec2(s.along, wide) * (s.made == LINE ? vec2(0.9, 0.5) : vec2(0.5, 0.7));
	if (s.made >= WIND) return s.at + t * lies.x + y * lies.y;
	return s.at + (t * cos(turn) + y * sin(turn)) * s.a.x * min(s.along * 0.5, wide * 1.2) + ((y * cos(turn) - t * sin(turn)) * mix(0.25, 1.0, abs(over)) + e * 0.6 * over) * s.a.y * wide;`,
		// The camera's own blur along the way, `org.w`, keeps rows of stitches from strobing at top speed.
		ground: `
	vec2 p = g.p, q = vec2(p.x, p.y + bend(p)) / 6.4, i = floor(q), m = min(fract(q), 1.0 - fract(q)), fw = fwidth(q), mid = (i + 0.5) * 6.4, u = q * 0.5;
	mid.y -= bend(vec2(mid.x, mid.y - bend(mid)));
	float r = h2(mod(i, 40.0)), wide = max(fw.x, fw.y), near = 1.0 - smoothstep(0.12, 0.45, wide);
	vec2 y = dFdy(u);
	vec4 t = textureGrad(tile, u, dFdx(u), y + vec2(0.0, (y.y < 0.0 ? -0.02 : 0.02) * org.w));
	vec3 c = dyed(g.o, g.l.x);
	if (near > 0.0) {
		// By the slope alone, weighed as in lay: a giant's shadow moves and would change the cloth.
		vec4 l = lay(mid, land(mid));
		vec3 cloth = wave(vec3(mid.x, g.w.y, -mid.y), 130.0, 22.0) > 0.3 ? vec3(1.0, 0.78, 0.36) : dye(g.o, (r - 0.5) * 2.0 - l.z * 1.25 - l.w * 0.35);
		c = mix(c, cloth * mix(0.55, 1.0, smoothstep(-0.8, -0.3, g.l.x + g.l.z * 1.25 + g.l.w * 0.35)), near);
	}
	c = mix(c, r > 0.5 ? CREAM : c * 0.55, prints(t, fract(r * 57.3)) * 0.42 * near);
	float sewn = min(t.a * 2.0, mix(1.0, smoothstep(0.0, 1.0, min(m.x / fw.x, m.y / fw.y)), near));
	c = mix(mix(c, vec3(0.06, 0.15, 0.17), 0.5 * (1.0 - min(sewn, 1.0))), CREAM, max(0.0, sewn - 1.0));
	// The bright band is a ribbon sewn on, bare rock is one plain cloth.
	c = mix(c, tone[g.o + 10].rgb * mix(0.8, 1.15, r), smoothstep(0.4, 0.6, g.rock) * 0.8) * strata(g, r);
	c = mix(c, mix(vec3(0.97, 0.66, 0.30), CREAM, max(band(g, 0.5).x, stitch(abs(g.vein.x) - 2.35, p.y / 1.6, 0.07))), band(g, 0.5).y);
	c *= (0.82 + 0.30 * dot(facing(g.l), SUN)) * (0.9 + 0.2 * texture(paint, p / 1.6).a);
	return sunk(g, c + (c * 0.75 + 0.10) * 0.6 * rush(p, g.d), CREAM * 0.9, r);`,
		haze: 'return mix(c, tinted(air.rgb, vec3(0.60, 0.75, 0.95), vec3(0.58, 0.77, 0.83)), (1.0 - exp(-max(0.0, d - 70.0) * 0.0032)) * 0.86);',
		// Three sheets of dotted cloth, felt clouds sewn on, and two far hills.
		sky: `
	vec2 m = vec2(atan(r.x, -r.z), asin(clamp(r.y, -1.0, 1.0)));
	vec4 felt = texture(paint, m * 2.0);
	float fine = fwidth(m.y), low = m.y - 0.20 - 0.03 * sin(m.x * 3.0 + 1.0), high = m.y - 0.52 - 0.04 * sin(m.x * 2.3);
	vec3 c = mix(mix(over(3, vec3(0.56, 0.75, 0.98), vec3(0.70, 0.85, 0.87)), over(2, vec3(0.34, 0.56, 0.94), vec3(0.47, 0.71, 0.83)), crisp(0.0, low)), over(0, vec3(0.17, 0.34, 0.74), vec3(0.31, 0.55, 0.75)), crisp(0.0, high));
	c = mix(c, vec3(0.94, 0.97, 0.95), 0.26 * (1.0 - crisp(0.13, length(fract(m * 24.0) - 0.5))));
	c = mix(c, vec3(0.92, 0.96, 0.94), 0.8 * max(stitch(low - 0.012, m.x * 40.0, 0.0018), stitch(high - 0.012, m.x * 40.0, 0.0018)));
	vec2 g = vec2(m.x / 0.86 + 0.5 * floor(m.y / 0.33), m.y / 0.33), i = floor(g), q = (g - i - vec2(0.5, 0.26)) * vec2(0.86, 0.33);
	float k = h2(i + 20.0), big = 0.7 + 0.3 * fract(k * 7.0), d = 9.0, lit = 9.0, run = 0.0;
	q = (q - vec2((fract(k * 31.0) - 0.5) * 0.2, (fract(k * 53.0) - 0.5) * 0.03)) / big;
	for (int n = 0; n < 5; n++) {
		float x = float(n) - 2.0, e = 0.055 + 0.05 * h1(k * 90.0 + x) - 0.012 * abs(x);
		vec2 z = q - vec2(x * 0.075, e * 0.7 + 0.022 * (2.0 - abs(x)));
		float at = length(z) - e;
		if (at < d) run = atan(z.y, z.x) * e;
		d = min(d, at);
		lit = min(lit, length(z - vec2(0.012, 0.026)) - e * 0.96);
	}
	if (k > 0.24) {
		// Not crisp: from one cloud to the next these numbers jump.
		float a = fine * 0.7;
		c *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.035, d)) * (1.0 - smoothstep(-0.02, 0.12, q.y));
		vec3 cloud = mix(vec3(0.80, 0.74, 0.86), vec3(1.0, 0.97, 0.92), smoothstep(-a, a, -lit));
		c = mix(c, mix(cloud, vec3(0.55, 0.42, 0.58), step(0.5, fract(run * 36.0)) * (1.0 - smoothstep(0.0016 - a, 0.0016 + a, abs(d + 0.010)))), 1.0 - smoothstep(-a, a, d));
	}
	float far = m.y - 0.075 - 0.028 * sin(m.x * 3.7) - 0.012 * sin(m.x * 9.1), near = m.y - 0.035 - 0.022 * sin(m.x * 4.9 + 2.0) - 0.010 * sin(m.x * 11.0);
	c = mix(mix(over(12, vec3(0.45, 0.66, 0.66), vec3(0.55, 0.76, 0.77)), CREAM, 0.7 * stitch(far + 0.009, m.x * 60.0, 0.0014)), c, crisp(0.0, far));
	c = mix(mix(over(11, vec3(0.28, 0.49, 0.50), vec3(0.47, 0.69, 0.68)), CREAM, 0.7 * stitch(near + 0.009, m.x * 60.0, 0.0014)), c, crisp(0.0, near));
	return c * (0.95 + 0.10 * felt.a);`,
		speck:
			'return vec4((s.made == EARTH ? piece(whose(vec2(s.at.x, -s.at.z)), 1 + int(s.seed * 4.99)) : s.c) * (s.a.y > 0.0 ? 1.08 : 0.8), 1.0);',
		// A round patch, its thread in the colour of the rider above.
		spot: `
	float r = length(q);
	return vec4(mix(g.vein.z - hh(g.p) > 0.3 ? water(0) * 0.8 : dyed(g.o, g.l.x) * vec3(0.26, 0.30, 0.38), mix(crew[who].rgb, CREAM, 0.45), stitch(r - 0.72, atan(q.y, q.x) * 2.2282, 0.045)), 1.0);`,
		stand: `
	float t = b.a.y, H = min(b.high, mix(0.12, 0.36, b.r.z * b.r.z) * b.grow * smoothstep(0.42, 0.56, textureLod(paint, b.p / 64.0, 1.0).r));
	vec3 w = b.foot + vec3(((b.r.w - 0.5) * 1.6 + b.wind * 0.3 + b.push.x * 0.8) * t * H, t * H, ((fract(b.r.y * 7.0) - 0.5) * 1.6 - b.push.y * 0.8) * t * H);
	return w + normalize(vec3(eye.z - w.z, 0.0, w.x - eye.x)) * b.a.x * 0.045 * min(1.0, H * 8.0);`
	}
})
