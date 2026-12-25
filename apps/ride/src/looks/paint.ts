// What the programs of every look share: the frame, the land, and how the light falls on it.
import {Array} from 'effect'

import {SEAM} from '#land/ground.ts'
import {LAND} from '#land/list.ts'

// tm: the poses' time (twelve a second), the wind's time, how hot you are, pixels a metre one metre away.
// org.x: where the land's numbers start, org.yz: where you are. riders: x, height, s and the shadow's width. giants: x, -, s and the shadow's width. fx: which shapes of land are on along up to four stretches of the way, more.yzw: where the second, third and fourth begin.
// org.w: how fast you are, 0 to 1. last: where a heart broke and how many seconds ago. hearts: where the next two are and how they glow, -1 for none. crew: the colour of each person's scarf, black for the computer's riders, and their heat. went: how far you ride in a sixtieth of a second.
export const COMMON = `precision highp float;
precision highp sampler2D;
layout(std140) uniform Frame { mat4 VP; vec4 eye; vec4 tm; vec4 org; vec4 riders[4]; vec4 giants[2]; vec4 fx; vec4 more; vec4 last; vec4 hearts[2]; vec4 crew[4]; vec4 went; };
uniform sampler2D paint, prof, tile;
#define TURN 0.0245436926
float h1(float n) {
	return fract(sin(n * 127.1 + 311.7) * 43758.5453);
}
`

// A shape's own function. `profile` reads its row of the ring in stage.ts.
const SHAPES = Array.map(
	LAND,
	(shape, n) => `#define profile(u) row(u, ${n})
float land${n}(vec2 p, float under) {${shape.glsl}
}
#undef profile`
)

// The shapes that are on, one over the other.
const LAID = Array.map(LAND, (_, n) => `if ((on & ${2 ** n}) != 0) y = land${n}(p, y);`)

// With one shape there is nothing to ask.
const HEIGHT =
	LAND.length === 1
		? `float hh(vec2 p) {
	return land0(p, 0.0);
}`
		: `float over(vec2 p, int on) {
	float y = 0.0;
	${Array.join(LAID, '\n\t')}
	return y;
}
float hh(vec2 p) {
	float y = over(p, int(fx.x));
	for (int i = 1; i < 4; i++) if (p.y > more[i]) y = mix(y, over(p, int(fx[i])), smoothstep(more[i], more[i] + ${SEAM}.0, p.y));
	return y;
}`

// lay: how the light falls. Falling slopes are gold, rising ones deep green. x: light, y: how orange, z: how steep ahead, w: how steep to the right.
export const GROUND = `float row(float u, int k) {
	float i = (u + org.x) * 2.0, f = floor(i);
	int a = int(f);
	return mix(texelFetch(prof, ivec2(a & 2047, k), 0).r, texelFetch(prof, ivec2((a + 1) & 2047, k), 0).r, i - f);
}
${Array.join(SHAPES, '\n')}
${HEIGHT}
vec4 lay(vec2 p) {
	float e = 0.6, y = hh(p), dx = (hh(p + vec2(e, 0)) - hh(p - vec2(e, 0))) / (2.0 * e), ds = (hh(p + vec2(0, e)) - hh(p - vec2(0, e))) / (2.0 * e);
	float n = textureLod(paint, p / 128.0, 2.0).b - 0.5, k = -ds * 1.25 - dx * 0.35 - 0.02 + n * 1.15;
	float g = 1e3;
	for (int i = 0; i < 2; i++) {
		vec2 q = (p - giants[i].xz + vec2(9.0, -3.0)) * vec2(1.0, 0.62);
		g = min(g, length(q) - giants[i].w);
	}
	k -= 0.9 * (1.0 - smoothstep(-2.0, 5.0, g + n * 8.0));
	return vec4(k, smoothstep(0.0, 0.35, -ds + n * 1.6 - 0.05), ds, dx);
}
`
