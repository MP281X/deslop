// What a look says, in GLSL. Every word is a function whose head stands here; a look writes the inside. Places are in metres: x across, y up, z towards the eye, and p is x and how far along.
import {Array, Record, String, pipe} from 'effect'

import type {Look} from './look.ts'
import {COMMON, GROUND} from './paint.ts'

// Body: anything of clay. c its colour, n which way it faces, r which way that spot faced when it was sculpted, v where on the clay, w where in the world, d how far away, size metres for one of v.
// hot: how much its heart glows, how near the heart this piece was, or 1 for a TREE that is a soft cap. part: which clay. On every giant 0 and 1 are its cloth, 2 its hands, 3 gold, 4 bone, 5 the heart, 6 and 7 ink and eyes, INSIDE where it broke open and in patches of its heart, and from 9 on its own; trunk and leaves of a TREE and from 2 on the stones that float. who: which rider or giant. A kind a look does not know looks like the rest.
// Land: l is how the light falls, see lay in paint.ts. o: where the colours of this place begin in `tone`: 0 to 5 its ground from deep shade to full light, 6 and 7 warm patches, 8 and 9 tall blades, root and tip, 10 bare rock. rock: how bare it is. vein: metres beside the bright band, how much of the band there is, and how high water stands.
// Blade: l and o as for Land, a is this corner, x across, y 0 at the root and 1 at the tip. foot where it stands, r its rank and three chances of its own, grow how much of it one sees so far away and in this land, lit how much it stands on the bright band, high how tall it may be before it is in the way, shade a rider's shadow, push how riders bend it, wind how the wind does.
// Tuft: one piece of a giant's coat. a is this corner, down the way down along the skin, r two numbers of its own, b the skin it grows on.
// Cloth: along metres from the neck, across 0 to 1, front the outer side.
// Speck: a is this corner of the stroke, at its middle, by the way it flies. made is EARTH, WIND, LINE, which lies the way it flies, or 0. The last two have their own colour.
const THINGS = `
#define RIDER 0
#define GIANT 1
#define TREE 2
#define RUBBLE 3
#define HAND 2
#define GOLD 3
#define BONE 4
#define INSIDE 8
#define EARTH 1
#define WIND 2
#define LINE 3
struct Body { vec3 c, n, r, v, w; float d, hot, size; int kind, part, who; };
struct Land { vec2 p; vec3 w, vein; vec4 l; float d, rock; int o; };
struct Blade { vec2 a, p, push; vec3 foot; vec4 l, r; float d, grow, high, shade, wind, lit; int o; };
struct Tuft { vec3 a, down; vec2 r; Body b; };
struct Cloth { vec3 c, n, w; float along, across, heat, d; int who; bool front; };
struct Speck { vec3 a, c, at, by; float wide, along, seed, d; int made; };
`

// cloth and figure: the last number is how much it shines by itself, 1 goes through the haze as it is. speck and spot: how much it covers, 0 only adds light, and the colour is already times that; what covers less than all calls haze itself.
// sky: r is the way one looks, one long, -z ahead.
// water: its colours from the deep, 0, to where the sky shines in, 3, and foam, 4.
// line: how many times as thick the line around a figure is here. stand, fly and grow: where this corner is, and tuft its colour. spot: q from -1 to 1, up metres above the ground.
const HEADS = {
	blade: 'vec3 blade(Blade b)',
	cloth: 'vec4 cloth(Cloth s)',
	edge: 'vec3 edge(Body b)',
	figure: 'vec4 figure(Body b)',
	fly: 'vec3 fly(Speck s)',
	ground: 'vec3 ground(Land g)',
	grow: 'vec3 grow(Tuft t)',
	haze: 'vec3 haze(vec3 c, vec3 w, float d)',
	line: 'float line(Body b)',
	sky: 'vec3 sky(vec3 r)',
	speck: 'vec4 speck(Speck s)',
	spot: 'vec4 spot(Land g, int who, vec2 q, float up)',
	stand: 'vec3 stand(Blade b)',
	tuft: 'vec3 tuft(Tuft t)',
	water: 'vec3 water(int n)'
}

// What most looks leave as it is.
export const USUAL = {
	edge: 'return vec3(0.0);',
	// Three hairs, as a brush leaves them.
	fly: `
	float r = s.seed * 31.0, x = s.a.z > 0.5 ? 0.45 + 0.55 * h1(r + s.a.x) - 0.22 * s.a.y : -0.35 - 0.65 * h1(r + s.a.x + 9.0) + 0.3 * s.a.y, y = (s.a.x + s.a.y) / 3.0 * 2.0 - 1.0;
	y *= s.a.z > 0.5 ? 1.0 : 0.45;
	y += x * x * 0.5 * (h1(r + 3.0) - 0.5);
	vec3 t = normalize(s.by), side = normalize(cross(t, eye.xyz - s.at));
	return s.at + t * x * s.along + side * y * max(s.wide, s.d * 1.1 / tm.w) * (1.0 - 0.45 * abs(x));`,
	grow: 'return t.b.w;',
	line: 'return clamp(b.d * 0.12, 0.7, 3.0);',
	sky: 'return vec3(0.0);',
	stand: `
	float t = b.a.y, s2 = b.r.z, s3 = b.r.w, H = min(mix(0.42, 1.15, s2 * s2) * (s3 > 0.95 ? 1.45 : 1.0) * b.grow * TALL, b.high), wv = b.wind * SWAY;
	vec3 w = vec3(b.p.x + ((s3 - 0.5) * 0.8 + wv * 0.55 + b.push.x * 0.8) * t * t * H, b.foot.y - 0.05 + t * H * (1.0 - 0.35 * min(1.0, length(b.push))), -b.p.y - ((s2 - 0.4) * 0.7 - b.push.y * 0.8 + 0.25 + LEAN) * t * t * H);
	float wide = max(mix(0.030, 0.060, s2) * WIDE, b.d * 1.15 / tm.w) * (1.0 + step(0.95, s3) * 0.5);
	return w + normalize(vec3(eye.z - w.z, 0.0, w.x - eye.x)) * b.a.x * wide;`,
	tuft: 'return t.b.c;',
	water:
		'return n == 0 ? vec3(0.07, 0.25, 0.45) : n == 1 ? vec3(0.11, 0.40, 0.62) : n == 2 ? vec3(0.27, 0.62, 0.80) : n == 3 ? vec3(0.62, 0.86, 0.92) : vec3(1.0, 0.97, 0.88);'
}

// The words a look writes; what it leaves out is as usual.
export type WordsOptions = {
	readonly blade: string
	readonly cloth: string
	readonly edge?: string
	readonly figure: string
	readonly fly?: string
	readonly ground: string
	readonly grow?: string
	readonly haze: string
	readonly line?: string
	readonly sky?: string
	readonly speck: string
	readonly spot: string
	readonly stand?: string
	readonly tuft?: string
	readonly water?: string
}

export type Words = WordsOptions & Readonly<typeof USUAL>

// What more than one look says the same way. None of it moves on the screen: strokes are places on things.
const SHARED = `
float h2(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
// A thing's colour through the air: what shines by itself comes through.
vec3 seen(vec4 q, vec3 w, float d) {
	return q.a >= 1.0 ? q.rgb : mix(haze(q.rgb, w, d), q.rgb, q.a);
}
float luma(vec3 c) {
	return dot(c, vec3(0.3, 0.59, 0.11));
}
// A look's own colour c of a green meadow, the nearer to this land's hue the less that is the meadow's.
vec3 tinted(vec3 own, vec3 meadow, vec3 c) {
	vec3 k = own / luma(own);
	return mix(c, k * luma(c), min(0.72, distance(k, meadow / luma(meadow)))) * clamp(luma(own) / luma(meadow), 0.85, 1.35);
}
// The same for a colour of the sky.
vec3 over(int i, vec3 meadow, vec3 c) {
	return tinted(mix(high[i].rgb, high[i + 13].rgb, rim.y), meadow, c);
}
// A border as sharp as the screen can show.
float crisp(float e, float v) {
	float a = clamp(fwidth(v) * 0.7, 0.0004, 0.3);
	return smoothstep(e - a, e + a, v);
}
// The heart of a giant, whatever the giant.
bool isHeart(Body b) {
	return (b.kind == GIANT || b.kind == RUBBLE) && b.c.r > 0.98 && b.c.g < 0.6;
}
// How strokes lie on a body, s how fine, and on the ground: x which stroke, y a finer layer.
float bristle(vec3 p, float s) {
	vec4 t = texture(paint, vec2(p.x + p.z * 0.83, p.y * 0.62 + (p.x - p.z) * 0.21) * s);
	return (t.r - 0.5) * 0.40 + (t.g - 0.5) * 0.16;
}
vec2 laid(vec2 p) {
	vec4 a = texture(paint, vec2(2.0 * p.y - p.x, 2.0 * p.x + p.y) / 64.0), b = texture(paint, vec2(2.0 * p.y + p.x, 2.0 * p.x - p.y).yx / 256.0);
	return vec2(a.r * 0.55 + b.r * 0.45, a.g);
}
// Long strokes that run down a hill, k how much light falls on it: they say how steep it is. Most dots have none, so it asks first and says no early.
float runs(vec2 p, float k, float d) {
	const vec2 SIZE = vec2(4.0, 32.0);
	vec2 x = dFdx(p), z = dFdy(p);
	float g = p.x / 2.0, a = max(fwidth(g), 0.01);
	if (k >= -0.25 || d >= 190.0) return 0.0;
	float i = mod(floor(g), 128.0), y = p.y / 16.0 + h1(i) * 7.0, r = h2(vec2(i, mod(floor(y), 16.0))), e = abs(fract(y) - 0.5) * 2.0;
	if (r > 0.68) return 0.0;
	float w = (0.07 + 0.13 * r) * (1.0 - e * e) * (0.4 + 1.2 * textureGrad(paint, p / SIZE, x / SIZE, z / SIZE).r), f = abs(fract(g) - 0.5 + (r - 0.5) * 0.5);
	return (1.0 - smoothstep(w - a, w + a, f)) * smoothstep(-0.25, -0.55, k) * (1.0 - smoothstep(90.0, 190.0, d));
}
// The light that runs out over the land from a heart that broke: 1 in the middle of the ring.
float wave(vec3 w, float fast, float wide) {
	return last.w > 2.0 ? 0.0 : max(0.0, 1.0 - abs(distance(w, last.xyz) - last.w * fast) / wide) * (1.0 - last.w * 0.5);
}
// What that light does to the pieces: q their own colour, far and near the light's, and what was inside glows.
vec3 burst(Body b, vec3 q, vec3 far, vec3 near) {
	if (b.kind != RUBBLE) return q;
	float g = bristle(b.v, 0.62);
	if (b.part == INSIDE) {
		q = mix(q, vec3(1.0, 0.36, 0.14), smoothstep(0.125, 0.14, g + b.hot * 0.09));
		q = mix(q, vec3(1.0, 0.84, 0.46), smoothstep(0.20, 0.215, g + b.hot * 0.09));
	}
	vec3 z = last.xyz - b.w;
	float l = length(z), e = last.w > 1.6 ? -1.0 : dot(b.n, z / l) * (1.0 - l / 45.0) * (1.0 - last.w / 1.6) + g * 0.7 + 0.3 * smoothstep(0.25, 0.0, last.w);
	return mix(mix(q, far, crisp(0.34, e)), near, crisp(0.62, e));
}
// The heart that glows throws its light on the giant round it.
vec3 warm(Body b, vec3 q) {
	vec4 fire = distance(hearts[0].xyz, b.w) < distance(hearts[1].xyz, b.w) ? hearts[0] : hearts[1];
	return q + (q * 2.2 + vec3(0.16, 0.05, 0.01)) * vec3(1.0, 0.40, 0.12) * max(fire.w, 0.0) * exp(-max(0.0, distance(fire.xyz, b.w) - 3.6) * 0.42);
}
// A colour in the shade: cold for cold ones, red brown for yellow ones, never olive.
vec3 dim(vec3 c) {
	return c * mix(vec3(0.50, 0.47, 0.72), vec3(0.68, 0.43, 0.31), clamp((min(c.r, c.g) - c.b) * 2.0, 0.0, 1.0));
}
// A place on the clay as seen from the side its spot r faces, and a tile laid round a body that way, s how fine. It moves with the clay.
vec2 side(vec3 v, vec3 r) {
	vec3 a = abs(r);
	return a.y > a.x && a.y > a.z ? v.xz : a.x > a.z ? v.zy : v.xy;
}
vec4 wrap(sampler2D t, Body b, float s) {
	vec3 v = b.v * s;
	return textureGrad(t, side(v, b.r), side(dFdx(v), b.r), side(dFdy(v), b.r));
}
// Which way the ground faces.
vec3 facing(vec4 l) {
	return normalize(vec3(-l.w, 1.0, l.z));
}
// 0 at the foot of a hill, 1 on its crest.
float crest(vec2 p) {
	return smoothstep(-6.0, 5.0, hh(p) - 0.5 * (hh(p + vec2(0.0, 14.0)) + hh(p - vec2(0.0, 14.0))));
}
// Bare rock lies in layers: how much darker or lighter it is here. Little of the land is rock.
float strata(Land g, float r) {
	vec2 p = vec2(2.0 * g.p.x - g.p.y, 2.0 * g.p.y + g.p.x) / 256.0, x = dFdx(p), z = dFdy(p);
	if (g.rock + (r - 0.5) * 0.5 <= 0.45 || g.d >= 200.0) return 1.0;
	vec4 b = textureGrad(paint, p, x, z);
	float m = smoothstep(0.45, 0.55, g.rock + (r - 0.5) * 0.5) * (1.0 - smoothstep(90.0, 200.0, g.d)), f = fract((g.w.y + (b.r - 0.5) * 3.6 + (b.b - 0.5) * 9.0) / 5.2);
	return 1.0 + m * (0.34 * step(0.55, f) * step(f, 0.86) - 0.10 * step(0.86, f) - 0.05);
}
// Under water: the shore, then the deep.
vec3 sunk(Land g, vec3 c, vec3 shore, float r) {
	float deep = g.vein.z - g.w.y;
	if (deep <= 0.0) return c;
	c = mix(shore, c, smoothstep(0.8, 1.6, deep + r));
	c = mix(c, water(1) * (0.8 + 0.45 * step(0.0, g.l.x + (r - 0.5) * 0.8)), clamp(0.35 + deep * 0.05, 0.0, 0.9));
	return eye.y < g.vein.z ? mix(c, water(1) * 0.9, 1.0 - exp(-g.d * 0.016)) : c;
}
// The bright band, strokes that run ahead of you. x: how bright, y: how much it covers.
vec2 band(Land g, float r) {
	float beside = abs(g.vein.x) + (r - 0.5) * 2.6 + (1.0 - g.vein.y) * 4.0;
	if (g.vein.y <= 0.0 || beside >= 2.9) return vec2(0.0);
	float run = textureLod(paint, vec2((g.p.y - tm.y * 16.0) / 52.0, g.vein.x / 11.0), log2(max(1.0, 47.0 * g.d / tm.w))).r;
	return vec2(step(0.42, run + (1.6 - beside) * 0.22), (1.0 - smoothstep(2.4, 2.7, beside)) * step(0.12, run + (2.2 - beside) * 0.3));
}
// Rows of small things soften the faster you are, or they would seem to jump: 1 when slow, the least when fast.
float calm(float least) {
	return mix(1.0, least, smoothstep(0.1, 0.75, org.w));
}
// Long pale marks down the hill, there only when you are fast.
float rush(vec2 p, float d) {
	vec2 g = vec2(p.x / 0.8, p.y / 25.6);
	float c = floor(g.x), o = h1(mod(c, 97.0) + 7.0), z = g.y + o * 9.0, r = h1(mod(c * 7.0 + mod(floor(z), 10.0) * 13.0, 97.0) + 31.0), a = max(fwidth(g.x), 0.02);
	return step(0.72, r) * sin(3.1416 * fract(z)) * (1.0 - smoothstep(0.16, 0.16 + a * 1.5, abs(fract(g.x) - 0.5))) * (1.0 - smoothstep(0.25, 0.6, a)) * smoothstep(0.25, 0.8, org.w) * smoothstep(4.0, 9.0, d) * (1.0 - smoothstep(55.0, 95.0, d));
}
// A scarf that burns: its own colour, then a flame of that colour, then nearly white, so it always says whose it is.
vec3 burn(Cloth s, vec3 flame, vec3 tip) {
	float r = texture(paint, vec2(s.across * 0.30, s.along * 0.13 + float(s.who) * 0.3)).r, f = s.along * 0.17 + (r - 0.5) * 0.42;
	vec3 own = mix(s.c, s.c * 0.62, crisp(0.6, r)), hot = mix(max(own, vec3(0.12)), flame, 0.45);
	hot /= max(max(hot.r, hot.g), hot.b);
	return mix(mix(own, hot, s.heat * step(0.34, f)), mix(hot, tip, 0.72), s.heat * step(0.68, f));
}
// Where the corner of a flat scrap is: it turns over as it flies, wind is a straight thread and a line lies the way it flies.
vec3 scrap(Speck s) {
	vec3 e = normalize(eye.xyz - s.at), t = normalize(s.by), y = normalize(cross(t, e));
	float turn = s.seed * 6.28 + tm.y * (3.0 + 5.0 * s.seed), over = cos(s.seed * 40.0 + tm.y * (4.0 + 4.0 * s.seed)), wide = max(s.wide * 1.4, s.d * 1.1 / tm.w);
	vec2 lies = s.a.xy * vec2(s.along, wide) * (s.made == LINE ? vec2(0.9, 0.5) : vec2(0.5, 0.7));
	if (s.made >= WIND) return s.at + t * lies.x + y * lies.y;
	return s.at + (t * cos(turn) + y * sin(turn)) * s.a.x * min(s.along * 0.5, wide * 1.2) + ((y * cos(turn) - t * sin(turn)) * mix(0.25, 1.0, abs(over)) + e * 0.6 * over) * s.a.y * wide;
}
// How far one way of looking is from another on the screen: what is round stays round at its edge too.
float disc(vec3 r, vec3 to) {
	vec3 f = vec3(VP[0].w, VP[1].w, VP[2].w);
	return dot(f, to) <= 0.0 ? 9.0 : distance(r / dot(f, r), to / dot(f, to));
}
`

// Everything a look's programs begin with. What a program does not use the browser leaves out.
export function speech(look: Look) {
	return Array.join(
		[
			COMMON,
			`#define SUN vec3(${pipe(
				look.sun,
				Array.map(value => value.toFixed(5)),
				Array.join(', ')
			)})`,
			...Array.map(
				Record.toEntries(look.grass),
				pair => `#define ${String.toUpperCase(pair[0])} ${pair[1].toFixed(4)}`
			),
			GROUND,
			THINGS,
			...Array.map(Record.values(HEADS), head => `${head};`),
			SHARED,
			look.own,
			...Array.map(Record.toEntries(HEADS), pair => `${pair[1]} {${look.words[pair[0]]}\n}`)
		],
		'\n'
	)
}
