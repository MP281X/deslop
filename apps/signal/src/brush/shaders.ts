// One hand for everything drawn: cards and the strips behind a blade are one program, so the first swing needs no new one.
import type {Drawing} from '#stage/drawing.ts'

// Which of the three ways of putting ink on paper a world's fragments take.
const HANDS = {foundry: 0, garden: 2, harbour: 1}

export const VERTEX = `
in vec4 aA, aB, aC, aD, aE, aF, aG, aH, aI, aJ, aT;
in vec2 aQ;
uniform sampler2D uFrames;
uniform float uNow;
uniform vec3 uWind;
uniform bool uStrip;
out vec2 vQ;
out vec4 vA, vAb, vKey, vAmb, vTint, vHow;
out vec2 vLit;
float h1(float n) { return fract(sin(n * 91.345 + 7.13) * 47453.5453); }
void strip() {
	int f = int(aT.x + .5);
	vA = texelFetch(uFrames, ivec2(f, 0), 0);
	vAb = texelFetch(uFrames, ivec2(f, 1), 0);
	vQ = aQ;
	vKey = aF;
	vAmb = aG;
	vTint = vec4(1., 1., 1., 0.);
	vLit = vec2(0.);
	vHow = vec4(0., .8, aT.y, 0.);
	vec4 e = viewMatrix * vec4(position, 1.), c = projectionMatrix * e, k = projectionMatrix * vec4(e.xyz * (1. + aT.z / max(length(e.xyz), 1e-3)), 1.);
	gl_Position = vec4(c.xy, k.z / k.w * c.w, c.w);
}
void main() {
	if (uStrip) { strip(); return; }
	gl_Position = vec4(2., 2., 2., 1.);
	float t = uNow - aA.w, life = aB.w, round_ = 0.;
	int fl = int(aJ.w + .5), mode = int(aC.w + .5);
	if (aC.x <= 0. || t < 0.) return;
	bool loop = (fl & 2) != 0;
	if (loop) { round_ = floor(t / life); t -= round_ * life; } else if (t >= life) return;
	float seed = fract(aG.w + round_ * .6180339);
	// which drawing: the first two of a quick thing stand for 1/24 each, the rest for 1/12
	float n = aD.y, clock = (fl & 8) != 0 ? max(life - t - 1e-3, 0.) : t, f = (fl & 16) != 0 ? (clock < 1. / 12. ? floor(clock * 24.) : 1. + floor(clock * aD.z)) : floor(clock * aD.z);
	// where it is: thrown, pulled down, one bounce, then it lies still; or carried and slowed by the air
	vec3 v = aB.xyz, p = aA.xyz;
	float g = aI.w, fy = aE.w;
	bool lies = false;
	if (loop) { v *= .72 + .56 * vec3(h1(seed), h1(seed + .3), h1(seed + .6)); p.xz += (vec2(h1(seed + .1), h1(seed + .2)) - .5) * aC.x * .5; }
	vec3 way = v;
	if (g > 0.) {
		float t1 = (v.y + sqrt(max(v.y * v.y + 2. * g * max(p.y - fy, 0.), 0.))) / g;
		if (t < t1) { p += v * t; p.y -= .5 * g * t * t; way.y = v.y - g * t; }
		else {
			float up = (g * t1 - v.y) * .34, t2 = 2. * up / g, r = min(t - t1, t2);
			p.xz += v.xz * (t1 + .45 * r);
			p.y = fy + max(0., up * r - .5 * g * r * r);
			way = vec3(v.x * .45, up - g * r, v.z * .45);
			if (t - t1 >= t2) { lies = true; f = (fl & 4) != 0 ? 3. : floor((t1 + t2) * aD.z); way.y = 0.; }
		}
	} else { float drag = aJ.x; p += v * (drag > 0. ? (1. - exp(-drag * t)) / drag : t); }
	p += uWind * aJ.y * (t - (1. - exp(-2. * t)) * .5);
	if ((fl & 2144) != 0) f = (fl & 32) != 0 ? min(f, n - 1.) : mod(f, n); else if (f >= n) return;
	float kinds = abs(aD.w), which = loop ? floor(h1(seed + .8) * kinds * .9999) : 0.;
	int frame = int(aD.x + which * n + f);
	vec4 A = texelFetch(uFrames, ivec2(frame, 0), 0), Ab = texelFetch(uFrames, ivec2(frame, 1), 0);
	vec2 lo = Ab.xy, hi = Ab.zw;
	if (hi.x - lo.x < 1e-4) return;
	vec2 q = mix(lo, hi, position.xy);
	vQ = q;
	// how it stands
	vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), X, Y, ax = mode == 3 ? way : aE.xyz;
	float side = aD.w < 0. ? -1. : 1.;
	float size = aC.x * (1. + aC.y * t), boil = (h1(seed + f * .37) - .5) * ((fl & 256) != 0 ? 0. : .07);
	if (mode == 2) {
		X = normalize(vec3(ax.x, 0., ax.z) + vec3(1e-5, 0., 0.));
		float c = cos(aC.z), s = sin(aC.z);
		X = vec3(X.x * c - X.z * s, 0., X.x * s + X.z * c);
		Y = vec3(X.z, 0., -X.x) * side;
		p.y = fy + .012;
	} else if (mode == 1) {
		X = normalize(vec3(R.x, 0., R.z));
		Y = normalize(mix(U, vec3(0., 1., 0.), .65));
		float along = dot(ax, X), s = abs(along) > .12 ? sign(along) : side;
		if ((fl & 128) != 0) s = dot(aI.xyz, X) > 0. ? -1. : 1.;
		X *= s * ((fl & 128) != 0 ? 1. : .66 + .34 * min(1., abs(along) * 1.4));
		float c = cos(boil), k = sin(boil);
		vec3 x = X * c + Y * k;
		Y = Y * c - X * k;
		X = x;
		p += uWind * aJ.y * q.y * q.y * size * .22;
	} else {
		vec2 seen = vec2(dot(ax, R), dot(ax, U));
		float l = length(seen) / max(length(ax), 1e-4), a = ((fl & 512) != 0 ? 0. : l > .2 ? atan(seen.y, seen.x) : (fl & 256) != 0 ? 0. : seed * 6.283) + aC.z + boil, c = cos(a), k = sin(a), m = c < 0. ? -1. : 1., b = (fl & 512) != 0 && seen.x < 0. ? -1. : 1.;
		X = (R * c + U * k) * b * (mode == 3 ? .55 + .45 * l : 1.);
		Y = (U * c - R * k) * m;
	}
	vec3 at = p + (X * q.x + Y * q.y) * size;
	vA = A;
	vAb = Ab;
	vKey = aF;
	vAmb = vec4(aG.rgb, seed);
	vTint = vec4(aH.rgb, floor(t * 6.) / 6. * aH.w);
	vec2 l2 = vec2(dot(aI.xyz, normalize(X)), dot(aI.xyz, normalize(Y)));
	vLit = l2;
	vHow = vec4(0., .5 + .5 * dot(l2, vec2(-.62, .78)), t / life, (fl & 1024) != 0 ? 1. : 0.);
	vec4 e = viewMatrix * vec4(at, 1.), c = projectionMatrix * e, k = projectionMatrix * vec4(e.xyz * (1. - min(aJ.z, max(-e.z, 0.) * .5) / max(length(e.xyz), 1e-3)), 1.);
	gl_Position = vec4(c.xy, k.z / k.w * c.w, c.w);
}`

export function fragmentOf(hand: Drawing['hand']) {
	return `
precision highp sampler2DArray;
in vec2 vQ;
in vec4 vA, vAb, vKey, vAmb, vTint, vHow;
in vec2 vLit;
out vec4 outColor;
uniform sampler2DArray uArt;
uniform sampler2D uPal, uGrain;
uniform float uSheet;
const int hand = ${HANDS[hand]};
vec3 tone(float i) {
	vec4 P = texelFetch(uPal, ivec2(int(vKey.w + .5) * 6 + int(i), 0), 0);
	float k = i < 1.5 ? .10 : i < 2.5 ? .50 : 1.12;
	k *= .72 + .28 * vHow.y;
	return mix(P.rgb * vTint.rgb * (vAmb.rgb + vKey.rgb * k), P.rgb * (i > 3.5 && P.a < .9 ? vKey.rgb * 1.5 + .25 : vec3(1.)), P.a);
}
void main() {
	vec2 w2 = fwidth(vQ);
	vec4 g = texture(uGrain, vQ * .6 + vAmb.w * 7.);
	vec4 o = vA, b = vAb;
	vec2 q = vQ;
	if (hand == 1) q += (g.gb - .5) * .035; else if (hand == 2) q += (g.gb - .5) * .07 * (.4 + vHow.z);
	if (any(lessThan(q, b.xy)) || any(greaterThan(q, b.zw))) discard;
	float px = max(w2.x, w2.y) * o.z, lod = clamp(log2(max(px, 1e-3)), 0., 2.5), sharp = clamp(px / 12., .03, .5);
	vec2 uv = vec2(o.x + q.x * o.z, o.y - q.y * o.z) / uSheet;
	float shape = textureLod(uArt, vec3(uv, 0.), lod).r, n = textureLod(uArt, vec3(uv, 2.), lod).r * 5., line = textureLod(uArt, vec3(uv, 1.), lod).r, streak = texture(uGrain, vec2(vQ.x * .22 + vAmb.w, vQ.y * 1.9)).a, aa = min(sharp, max(.03, fwidth(shape) * .8)), al = min(sharp, max(.03, fwidth(line) * .8));
	// a dry brush lets the paper through
	if (hand == 1) shape -= .26 * smoothstep(.52, .95, streak);
	float a = smoothstep(.5 - aa, .5 + aa, shape);
	if (a < .02) discard;
	// hot things cool down through the tones
	if (n > 3.4) n = max(n - vTint.w, 1.);
	// the edge that faces the real light
	else if (n < (vKey.w < .5 ? 3.9 : 2.9) && dot(vLit, vLit) > .05) {
		float far = textureLod(uArt, vec3(uv + vec2(vLit.x, -vLit.y) * 9. / uSheet, 0.), 2.).r;
		n = min(vKey.w < .5 ? 4. : 3., n + (1. - smoothstep(.36, .60, far)));
	}
	float i = floor(n), te = clamp(fwidth(n), .04, .5);
	vec3 c = mix(tone(i), tone(min(i + 1., 5.)), smoothstep(.5 - te, .5 + te, n - i));
	c = mix(c, tone(0.), smoothstep(.5 - al, .5 + al, line));
	if (hand == 0) c *= .93 + .14 * streak;
	else if (hand == 2) {
		float rim = 1. - smoothstep(.52, .80, shape);
		c = mix(c, c * vec3(.55, .42, .55), rim * .75) * (.92 + .16 * g.r);
		a *= .80 + .20 * max(rim, line);
	}
	// what lies on the floor lets the floor through
	if (vHow.w > .5) a *= .82;
	outColor = vec4(c * a, a);
}`
}
