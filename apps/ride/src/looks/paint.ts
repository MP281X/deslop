// What the painted look's programs share: the frame, the land, and how paint falls. Strokes are places on things, never on the screen, so nothing swims when the camera moves.
import {Array} from 'effect'

import {SEAM} from '#land/ground.ts'
import {LAND} from '#land/list.ts'

// tm: the poses' time (twelve a second), the wind's time, how hot you are, pixels a metre one metre away.
// org.x: where the land's numbers start, org.yz: where you are, org.w: how high. riders: x, height, s and the shadow's width. giants: x, -, s and the shadow's width. fx: which shapes of land are on along up to four stretches of the way, more.yzw: where the second, third and fourth begin.
export const COMMON = `precision highp float;
precision highp sampler2D;
layout(std140) uniform Frame { mat4 VP; vec4 eye; vec4 tm; vec4 org; vec4 riders[4]; vec4 giants[2]; vec4 fx; vec4 more; };
uniform sampler2D paint, prof;
#define SUN vec3(0.72, 0.62, -0.31)
#define TURN 0.0245436926
float h1(float n) {
	return fract(sin(n * 127.1 + 311.7) * 43758.5453);
}
vec3 haze(vec3 c, float d) {
	return mix(c, vec3(0.60, 0.75, 0.95), (1.0 - exp(-max(0.0, d - 70.0) * 0.0032)) * 0.86);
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

// lay: how the light falls. Falling slopes are gold, rising ones deep green. x: light, y: how orange, z: slope.
export const GROUND = `float row(float u, int k) {
	float i = (u + org.x) * 2.0, f = floor(i);
	int a = int(f);
	return mix(texelFetch(prof, ivec2(a & 2047, k), 0).r, texelFetch(prof, ivec2((a + 1) & 2047, k), 0).r, i - f);
}
${Array.join(SHAPES, '\n')}
${HEIGHT}
vec3 lay(vec2 p) {
	float e = 0.6, y = hh(p), dx = (hh(p + vec2(e, 0)) - hh(p - vec2(e, 0))) / (2.0 * e), ds = (hh(p + vec2(0, e)) - hh(p - vec2(0, e))) / (2.0 * e);
	float n = textureLod(paint, p / 128.0, 2.0).b - 0.5, k = -ds * 1.25 - dx * 0.35 - 0.02 + n * 1.15;
	float g = 1e3;
	for (int i = 0; i < 2; i++) {
		vec2 q = (p - giants[i].xz + vec2(9.0, -3.0)) * vec2(1.0, 0.62);
		g = min(g, length(q) - giants[i].w);
	}
	k -= 0.9 * (1.0 - smoothstep(-2.0, 5.0, g + n * 8.0));
	return vec3(k, smoothstep(0.0, 0.35, -ds + n * 1.6 - 0.05), ds);
}
vec3 turf(vec3 l, float r, float aa) {
	float k = l.x + (r - 0.5) * 0.74;
	vec3 c = mix(vec3(0.10, 0.31, 0.21), vec3(0.14, 0.385, 0.205), smoothstep(-0.86 - aa, -0.86 + aa, k));
	c = mix(c, vec3(0.21, 0.48, 0.19), smoothstep(-0.44 - aa, -0.44 + aa, k));
	c = mix(c, vec3(0.37, 0.62, 0.18), smoothstep(-0.10 - aa, -0.10 + aa, k));
	c = mix(c, vec3(0.62, 0.77, 0.20), smoothstep(0.24 - aa, 0.24 + aa, k));
	c = mix(c, vec3(0.84, 0.83, 0.27), smoothstep(0.76 - aa, 0.76 + aa, k));
	return c;
}
`

// Flat tones with a ragged border: light, the colour itself, shade, deep shade.
export const TONES = `vec3 tones(vec3 b, float k) {
	float a = clamp(fwidth(k) * 0.7, 0.004, 0.25);
	vec3 hi = mix(b, vec3(1.0, 0.94, 0.76), 0.45), sh = b * vec3(0.50, 0.47, 0.72) + vec3(0.02, 0.03, 0.10), dp = b * vec3(0.27, 0.25, 0.47) + vec3(0.012, 0.016, 0.07);
	vec3 c = mix(dp, sh, smoothstep(-0.60 - a, -0.60 + a, k));
	c = mix(c, b, smoothstep(0.12 - a, 0.12 + a, k));
	return mix(c, hi, smoothstep(0.84 - a, 0.84 + a, k));
}
float bristle(vec3 p, float s) {
	vec4 t = texture(paint, vec2(p.x + p.z * 0.83, p.y * 0.62 + (p.x - p.z) * 0.21) * s);
	return (t.r - 0.5) * 0.40 + (t.g - 0.5) * 0.16;
}
`
