// Sheets of coloured card, one on the other. Where one ends you see how thick it is and its shadow on the next, so every edge says how the land falls. The heart of a giant is cut down to its glowing middle.
import {makeLook} from './look.ts'

import {VariantId} from '#room/contract.ts'

export const paper = makeLook({
	back: [0.2, 0.5, 0.7],
	// A leaf folded once: its two halves do not share a corner, so each has its own light.
	blade: {
		corners: [-0.01, 0, -1, 0.42, -0.01, 1, 0.01, 0, 1, 0.42, 0.01, 1],
		count: 30_000,
		triangles: [0, 1, 2, 3, 4, 5]
	},
	id: VariantId.make('paper'),
	isSmooth: true,
	lines: {giant: 0, rider: 0.024},
	name: 'Cut paper',
	// card: one of the seven sheets, in the colours of the place that begin at o. aloft: a colour of the sky, dyed as they are. fire: the rings of a heart from the outermost, 0, in.
	// cut: how a stack looks at `f`, its whole numbers the edges between two sheets, each one's low edge the one that shows. metre: how much of f is one metre, far: metres the shadow falls, thick: metres of the edge one sees. x: shadow, y: edge.
	own: `
const vec3 CARD[7] = vec3[7](vec3(0.05, 0.28, 0.40), vec3(0.05, 0.40, 0.46), vec3(0.09, 0.53, 0.45), vec3(0.33, 0.67, 0.36), vec3(0.72, 0.80, 0.30), vec3(0.97, 0.80, 0.33), vec3(0.98, 0.62, 0.28));
// What a meadow's own ground has instead of each sheet.
const vec3 GRASS[7] = vec3[7](vec3(0.10, 0.31, 0.21), vec3(0.14, 0.38, 0.20), vec3(0.21, 0.48, 0.19), vec3(0.37, 0.62, 0.18), vec3(0.62, 0.77, 0.20), vec3(0.84, 0.83, 0.27), vec3(0.96, 0.60, 0.20));
const vec3 CREAM = vec3(1.0, 0.96, 0.87);
// The card for a colour of the meadow; the further this land's own is from that, the more it is the land's.
vec3 dyed(vec3 own, vec3 meadow, vec3 c) {
	return mix(c, own, smoothstep(0.05, 0.30, distance(own, meadow)));
}
vec3 card(int o, float k) {
	int i = int(clamp(k, 0.0, 6.0));
	return dyed(tone[o + i].rgb, GRASS[i], CARD[i]);
}
vec3 aloft(int i, vec3 meadow, vec3 c) {
	return dyed(mix(high[i].rgb, high[i + 13].rgb, rim.y), meadow, c);
}
// The sheets of the sky, from the light out, and a meadow's own sky from the top down.
const vec3 HOLES[7] = vec3[7](vec3(1.0, 0.90, 0.68), vec3(0.86, 0.92, 0.84), vec3(0.58, 0.77, 0.97), vec3(0.30, 0.62, 0.80), vec3(0.28, 0.54, 0.83), vec3(0.20, 0.50, 0.72), vec3(0.16, 0.42, 0.66));
const vec3 HIGH[5] = vec3[5](vec3(0.17, 0.34, 0.74), vec3(0.25, 0.45, 0.85), vec3(0.34, 0.56, 0.94), vec3(0.56, 0.75, 0.98), vec3(0.99, 0.87, 0.74));
vec3 heaven(int n) {
	int i = clamp(5 - n, 0, 4);
	return aloft(i, HIGH[i], HOLES[n]);
}
// Banks of cloud, then two far hills, the last one nearest.
vec3 bank(int n) {
	return n == 4 ? aloft(11, vec3(0.28, 0.49, 0.50), vec3(0.32, 0.63, 0.68)) : n == 3 ? aloft(12, vec3(0.45, 0.66, 0.66), vec3(0.50, 0.77, 0.80)) : mix(aloft(7 - n, vec3(0.9), vec3(0.9)), vec3(0.93, 0.92, 0.90), 0.4);
}
// Sheet i of the ground where the light is k, whose colour changes within \`soft\`.
vec3 sheet(int o, float i, float k, float soft) {
	k += abs(mod(i, 5.0) - 2.0);
	vec3 c = card(o, k);
	if (fract(k) > 1.0 - soft) c = mix(c, card(o, k + 1.0), smoothstep(1.0 - soft, 1.0, fract(k)));
	return c * (0.92 + 0.16 * fract(h1(mod(i, 64.0)) * 7.3));
}
vec3 fire(float i, float hot) {
	vec3 lit = i < 1.0 ? vec3(0.86, 0.09, 0.12) : i < 2.0 ? vec3(0.98, 0.24, 0.12) : i < 3.0 ? vec3(1.0, 0.46, 0.16) : i < 4.0 ? vec3(1.0, 0.72, 0.28) : vec3(1.0, 0.95, 0.68);
	return mix(mod(i, 2.0) < 1.0 ? vec3(0.42, 0.07, 0.13) : vec3(0.60, 0.12, 0.15), lit, hot);
}
vec2 cut(float f, float metre, float far, float thick) {
	float a = fwidth(f), e = fract(f), s = clamp(1.0 - (1.0 - e) / clamp(far * metre, a, 0.9), 0.0, 1.0), t = min(thick * metre, 0.4);
	return vec2(s * s * (1.3 - 0.3 * s), max(1.0 - smoothstep(t, t + a, e), smoothstep(1.0 - a, 1.0, e))) * (1.0 - smoothstep(0.3, 0.8, a));
}
// The scissors never go quite straight.
float wobble(vec3 v) {
	return 0.5 * sin(v.x * 0.9 + v.z * 0.5) + 0.35 * sin(v.z * 1.3 - v.x * 0.6 + 2.0) + 0.1 * sin(v.x * 2.3 + 1.0);
}
vec3 shadowed(vec3 c, float s) {
	return mix(c, c * vec3(0.46, 0.42, 0.56), s);
}
`,
	// r and b soft clouds, g its grain.
	paint: `vec4 pic(vec2 u) {
	float b = 0.0, r = 0.0, k = 0.5;
	for (int i = 0; i < 5; i++) {
		float m = exp2(float(i) + 2.0);
		b += k * v(u * m + float(i) * 0.37, vec2(m));
		if (i < 2) r += k * v(u * m * 2.0 + float(i) * 0.71, vec2(m * 2.0));
		k *= 0.5;
	}
	float g = v(u * 90.0, vec2(90.0)) * 0.3 + v(u * 170.0 + 0.3, vec2(170.0)) * 0.3 + v(u * 256.0, vec2(256.0)) * 0.4;
	return vec4(clamp((r - 0.375) * 2.2 + 0.5, 0.0, 1.0), clamp((g - 0.5) * 2.5 + 0.5, 0.0, 1.0), b * 1.03, 1.0);
}`,
	// A scrap of paper.
	stroke: {corners: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], triangles: [0, 1, 2, 1, 3, 2]},
	sun: [0.72, 0.62, -0.31],
	words: {
		blade: `
	float light = -b.l.z * 1.25 - b.l.w * 0.35, k = light * 1.6 + 3.3;
	vec3 c = mix(card(b.o, k), card(b.o, k + (b.r.y - 0.5) * 2.0), calm(0.0));
	c = mix(c, tone[b.o + 6].rgb, step(0.965, b.r.w));
	return shadowed(c * (b.a.x > 0.0 ? 1.06 : mix(0.95, 0.80, calm(0.0))), max(0.8 * b.shade, 0.6 * smoothstep(0.35, 0.95, light - b.l.x))) + vec3(0.5, 0.4, 0.2) * b.lit;`,
		cloth: `
	vec3 c = burn(s, vec3(1.0, 0.55, 0.16), vec3(1.0, 0.84, 0.42));
	return vec4(c * mix(0.80, 1.0, crisp(0.25, abs(fract(s.along * 1.6) - 0.5))) * (dot(s.n, SUN) > 0.0 ? 1.05 : 0.85), 1.0);`,
		edge: 'return CREAM;',
		figure: `
	vec3 c = b.c;
	if (b.kind == RIDER && b.part > 11) return vec4(c, 0.0);
	float k = dot(b.n, SUN), grain = wrap(paint, b, b.kind == RIDER ? 0.8 : b.size * 0.06).g - 0.5;
	if (isHeart(b)) {
		// The rings lie round the line from the eye to its middle, so from wherever you come it is a target. The way the clay faces makes them a little uneven, as if cut by hand.
		vec3 z = b.w - (distance(hearts[0].xyz, b.w) < distance(hearts[1].xyz, b.w) ? hearts[0].xyz : hearts[1].xyz), u = b.kind == GIANT && length(z) < b.size * 0.5 ? normalize(normalize(z) + b.n * 0.3) : b.n;
		float x = abs(dot(u, normalize(eye.xyz - b.w))), f = 5.0 - 5.0 * sqrt(max(0.0, 1.0 - x * x)), e = fract(f);
		return vec4(mix(fire(floor(f) - 1.0, b.hot), fire(floor(f), b.hot) * mix(0.5, 1.0, smoothstep(0.0, 0.45, e)), smoothstep(0.0, max(fwidth(f), 0.001), e)), 0.5 * b.hot);
	}
	vec3 q = c;
	if (b.kind != RIDER) {
		float s = b.kind == TREE ? 0.85 : 0.4;
		vec3 v = b.v * b.size;
		float f = v.y * s + v.z * s * 0.25 + 0.45 * wobble(v), i = floor(f), o = mix(h1(mod(i, 64.0)), h1(mod(i + 1.0, 64.0)), smoothstep(1.0 - min(fwidth(f), 0.9), 1.0, fract(f)));
		if (b.kind == RUBBLE && b.part == INSIDE) q = mix(o > 0.7 ? mix(c, CREAM, 0.75) : o > 0.35 ? mix(c, CREAM, 0.3) : c, o > 0.6 ? vec3(1.0, 0.72, 0.28) : o > 0.3 ? vec3(1.0, 0.42, 0.14) : vec3(0.88, 0.10, 0.12), b.hot);
		q *= 0.84 + 0.32 * o;
		vec2 e = cut(f, s, 0.9, 0.14);
		q = mix(shadowed(q, 0.5), q, smoothstep(-0.35, 0.35, k));
		q = shadowed(q, 0.95 * e.x);
		q = mix(q, mix(q, CREAM, mix(0.3, 0.55, smoothstep(-0.2, 0.2, k))), e.y);
	} else {
		q = mix(shadowed(c, 0.75), c, smoothstep(-0.12, 0.16, k));
	}
	q *= 1.0 + 0.10 * grain;
	if (b.kind == RUBBLE) q += (q + 0.2) * vec3(0.8, 0.34, 0.08) * max(0.0, dot(b.n, normalize(last.xyz - b.w))) * max(0.0, 1.0 - last.w);
	return vec4(b.kind == GIANT ? warm(b, q) : q, 0.0);`,
		fly: 'return scrap(s);',
		ground: `
	vec2 p = g.p, up = vec2(g.l.w, g.l.z), to = vec2(eye.x, -eye.z) - p;
	float slope = max(length(up), 0.05), metre = slope / 4.0;
	vec2 down = -up / slope;
	float f = (g.w.y + (textureLod(paint, p / 64.0, 3.0).b - 0.5) * 3.0) / 4.0, i = floor(f), a = min(fwidth(f), 0.9);
	// An edge that looks away from the sun throws its shadow further, one that looks at you shows how thick it is.
	vec2 e = cut(f, metre, 1.15 - 0.7 * dot(down, vec2(0.918, 0.395)), 0.05 + clamp(0.16 * max(0.0, dot(down, to)) / max(eye.y - g.w.y, 0.5), 0.0, 0.7)) * calm(0.65) * (1.0 - 0.75 * smoothstep(50.0, 170.0, g.d));
	// By the slope alone: a giant's shadow moves and would change the card, so it only darkens it.
	float light = -g.l.z * 1.25 - g.l.w * 0.35, k = light * 1.5 + 2.0, soft = clamp(fwidth(k), 0.001, 0.9);
	vec3 c = sheet(g.o, i, k, soft);
	if (fract(f) > 1.0 - a) c = mix(c, sheet(g.o, i + 1.0, k, soft), smoothstep(1.0 - a, 1.0, fract(f)));
	c = mix(c, tone[g.o + 10].rgb * mix(0.85, 1.1, mix(fract(i * 0.37), fract(i * 0.37 + 0.37), smoothstep(1.0 - a, 1.0, fract(f)))), crisp(0.5, g.rock + 0.5 * (textureLod(paint, p / 16.0, 3.0).r - 0.5)));
	c = shadowed(c, 0.6 * smoothstep(0.35, 0.95, light - g.l.x));
	vec3 pale = mix(c, CREAM, 0.6) * (dot(down, vec2(0.918, 0.395)) > 0.0 ? 1.0 : 0.88);
	c = shadowed(c, 0.8 * e.x);
	c = mix(c, pale, e.y);
	// The bright band is a strip laid on, cut to a point where it ends.
	float beside = abs(g.vein.x), wide = mix(-0.4, 2.45, g.vein.y);
	c = shadowed(c, 0.7 * g.vein.y * (1.0 - smoothstep(wide, wide + 1.1, abs(g.vein.x + 0.25))));
	c = mix(c, mix(vec3(1.0, 0.80, 0.40), CREAM, max(band(g, 0.5).x, crisp(wide - 0.25, beside))), 1.0 - crisp(wide, beside));
	c *= mix(0.80, 1.12, crest(p));
	if (g.d < 45.0) c *= 1.0 + 0.12 * calm(0.0) * (textureLod(paint, p / 3.2, log2(max(1.0, 200.0 * g.d / tm.w))).g - 0.5) * (1.0 - smoothstep(10.0, 45.0, g.d));
	if (g.d < 95.0) c += (c * 0.75 + 0.10) * 0.25 * rush(p, g.d);
	return sunk(g, c, CREAM * 0.9, 0.5);`,
		haze: 'return mix(c, tinted(air.rgb, vec3(0.60, 0.75, 0.95), vec3(0.55, 0.78, 0.84)), (1.0 - exp(-max(0.0, d - 70.0) * 0.0032)) * 0.86);',
		// One sheet behind the other, each with a larger hole, down to the light; then banks of cloud and two far hills. Only those whose edge can be near are asked: `sure` and `low` lie wholly over what is behind them.
		sky: `
	vec2 m = vec2(atan(r.x, -r.z), asin(clamp(r.y, -1.0, 1.0)));
	float fine = fwidth(m.y) * 0.7;
	vec3 c = vec3(1.0, 0.93, 0.66);
	if (m.y > 0.16) {
		// Here, and where the shadow that falls here comes from.
		vec2 q = (m - vec2(0.10, 0.60)) * vec2(0.6, 1.0), z = q + vec2(0.022, 0.032), a = vec2(atan(q.y, q.x)) + vec2(0.0, (q.x * 0.032 - q.y * 0.022) / dot(q, z)), away = vec2(length(q), length(z));
		int sure = min(int(floor((away.x - 0.219) / 0.125)), 6);
		if (sure >= 0) c = heaven(sure);
		for (int n = max(sure + 1, 0); n < min(sure + 4, 7); n++) {
			float x = float(n);
			vec2 e = away - 0.13 - 0.125 * x - (0.012 + 0.005 * x) * (sin(a * 5.0 + x * 1.9) + 0.6 * sin(a * 9.0 - x * 2.7) + 0.4 * sin(a * 14.0 + x));
			if (max(e.x, e.y + 0.06) < -fine) continue;
			c = shadowed(c, 0.6 * pow(smoothstep(-0.06, 0.0, e.y), 1.5));
			if (e.x > -fine) c = mix(c, mix(heaven(n), CREAM, 0.7 * (1.0 - smoothstep(0.004 - fine, 0.004 + fine, e.x))), smoothstep(-fine, fine, e.x));
		}
	}
	int low = min(int(floor((0.163 - m.y) / 0.043)), 4);
	if (low >= 0) c = bank(low);
	for (int n = max(low + 1, 0); n < min(int(floor((0.348 - m.y) / 0.043)), 5); n++) {
		float x = float(n), e = 0.20 - 0.043 * x + 0.02 * sin(m.x * 3.0 + x * 2.0) + (n > 2 ? 0.012 * sin(m.x * 9.0 + x * 4.0) : abs(sin(m.x * (6.0 + x) + x)) * 0.05) - m.y;
		c = shadowed(c, 0.4 * smoothstep(-0.035, 0.0, e));
		if (e > -fine) c = mix(c, mix(bank(n), CREAM, 0.6 * (1.0 - smoothstep(0.004 - fine, 0.004 + fine, e))), smoothstep(-fine, fine, e));
	}
	return c * (1.0 + 0.05 * (texture(paint, m * 3.0).g - 0.5));`,
		speck:
			'return vec4((s.made == EARTH ? card(whose(vec2(s.at.x, -s.at.z)), 1.0 + s.seed * 4.99) : s.c) * (s.a.y > 0.0 ? 1.08 : 0.8), 1.0);',
		// The ground itself in the shade, and round your own shadow a ring in the colour of your scarf.
		spot: `
	float r = length(q), mine = 1.0 - step(0.01, distance(riders[who].xz, org.yz));
	g.w.y = hh(g.p);
	vec3 c = ground(g);
	if (g.vein.z - g.w.y > 0.3) c = water(1);
	c = haze(shadowed(c, 1.25 * (1.0 - smoothstep(0.68, 0.80, r))), g.w, g.d);
	return vec4(mix(c, mix(crew[who].rgb, CREAM, 0.35), mine * crisp(0.75, r) * (1.0 - crisp(0.85, r))), 1.0);`,
		stand: `
	float t = b.a.y, H = min(b.high, mix(0.14, 0.42, b.r.z * b.r.z) * b.grow);
	vec3 w = b.foot + vec3(((b.r.w - 0.5) * 1.6 + b.wind * 0.3 + b.push.x * 0.8) * t * H, t * H, ((fract(b.r.y * 7.0) - 0.5) * 1.6 - b.push.y * 0.8) * t * H);
	return w + normalize(vec3(eye.z - w.z, 0.0, w.x - eye.x)) * b.a.x * 0.10 * H / 0.4;`
	}
})
