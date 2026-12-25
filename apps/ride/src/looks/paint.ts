// What the programs of every look share: the frame, the land, and how the light falls on it.
// eye.w: how much of the grass' reach is drawn. tm: the poses' time (twelve a second), the wind's time, how hot you are, pixels a metre one metre away.
// org.x: where the land's numbers start, org.yz: where you are. riders: x, height, s and the shadow's width. giants: x, -, s and the shadow's width.
// org.w: how fast you are, 0 to 1. last: where a heart broke and how many seconds ago. hearts: where the next two are and how they glow, -1 for none. crew: each rider's scarf, stone for the computer's, and heat.
// rim.x: where the next land begins, rim.y: how much of the sky is its, rim.z: whether the ground goes on at the sides, rim.w: how high water stands under the eye. air: the haze over the land, air.w: `level` under the eye. tone and high: the colours of the ground and of the sky, see `paint` and `sky` in land/land.ts, first of the land behind and then of the one ahead; the fourth numbers of the first three tones are how high its grass is, how much of it and how much gold.
// went: how far you ride in a sixtieth of a second. folk: how much each rider is a person, 0 for the computer's.
export const COMMON = `precision highp float;
precision highp sampler2D;
layout(std140) uniform Frame { mat4 VP; vec4 eye; vec4 tm; vec4 org; vec4 riders[4]; vec4 giants[2]; vec4 rim; vec4 air; vec4 last; vec4 hearts[2]; vec4 crew[4]; vec4 tone[22]; vec4 high[26]; vec4 went; vec4 folk; };
uniform sampler2D paint, ring, tile;
#define TURN 0.0245436926
float h1(float n) {
	return fract(sin(n * 127.1 + 311.7) * 43758.5453);
}
`

// The land's heights: `ring` in stage.ts, a row every metre and 143 columns, a metre apart near the middle and further apart outside.
// land: height, how steep it is across and along, and how much of it is bare rock. vein: how far beside the bright band, how much of it there is, and how high water stands here. whose: where the colours of this place begin in `tone`; the next land begins with a torn edge.
// level: how high the land as a whole lies so far along, whatever it has fallen or climbed before: its valleys are around that height, a gorge and the bed of a lake far below.
// lay: at what `land` said, how the light falls. Falling slopes are gold, rising ones deep green. x: light, y: how orange, z: how steep ahead, w: how steep to the right.
export const GROUND = `vec4 land(vec2 p) {
	float a = abs(p.x), k = a < 32.0 ? a : 22.0 + 10.0 * sqrt(1.0 + 0.2 * (a - 32.0)), c = clamp(71.0 + sign(p.x) * k, 0.0, 141.99), r = p.y + org.x, i = floor(c), j = floor(r);
	int x = int(i), y = int(j) & 1023, z = (int(j) + 1) & 1023;
	return mix(mix(texelFetch(ring, ivec2(x, y), 0), texelFetch(ring, ivec2(x + 1, y), 0), c - i), mix(texelFetch(ring, ivec2(x, z), 0), texelFetch(ring, ivec2(x + 1, z), 0), c - i), r - j);
}
float hh(vec2 p) {
	return land(p).x;
}
vec3 vein(vec2 p) {
	float r = p.y + org.x, j = floor(r);
	int y = int(j);
	vec3 a = texelFetch(ring, ivec2(143, y & 1023), 0).xyz, b = texelFetch(ring, ivec2(143, (y + 1) & 1023), 0).xyz;
	return vec3(p.x - mix(a.x, b.x, r - j), mix(a.y, b.y, r - j), min(a.z, b.z));
}
float level(float s) {
	float r = s + org.x, j = floor(r);
	int y = int(j);
	return mix(texelFetch(ring, ivec2(143, y & 1023), 0).w, texelFetch(ring, ivec2(143, (y + 1) & 1023), 0).w, r - j);
}
int whose(vec2 p) {
	float s = p.y;
	if (abs(s - rim.x) < 36.0) s += (textureLod(paint, p / 90.0, 2.0).b - 0.5) * 70.0;
	return s < rim.x ? 0 : 11;
}
vec4 lay(vec2 p, vec4 at) {
	float dx = at.y, ds = at.z;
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
