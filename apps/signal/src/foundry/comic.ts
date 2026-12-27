// Bold flat colour, black lines and printed dots.
import {SHARED} from './hand.ts'
import type {StyleTexts} from './hand.ts'
import {FOUNDRY_HAND} from './stone.ts'

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: `d` and `h` are names in a shader, not days and hours.
const WORDS = `${SHARED}
	const vec3 BLACK = vec3(.035, .015, .06);
	float dots(float f, float turn) {
		// f 0: none of the lighter ink, 1: all of it. Round dots on a slanted net, fixed to the page
		float s = sin(turn), k = cos(turn);
		vec2 q = mat2(k, -s, s, k) * gl_FragCoord.xy / uDot, d = fract(q) - .5;
		float r = length(d), w = .9 / uDot;
		f = clamp(f, 0., 1.);
		return f < .5 ? 1. - smoothstep(-w, w, r - f * .98) : smoothstep(-w, w, length(fract(q + .5) - .5) - (1. - f) * .98);
	}
	vec3 print(vec3 dark, vec3 mid, vec3 light, float v) {
		// v 0 dark, 1 middle, 2 light; flat for the most part, dots only where one turns into the next
		return mix(mix(dark, mid, dots(smoothstep(.25, .85, v), .46)), light, dots(smoothstep(1.2, 1.75, v), .46));
	}
	vec3 loud(vec3 c) {
		// any painted colour as a poster ink: few steps of light, full colour
		float v = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), sat = v > .001 ? (v - lo) / v : 0.;
		vec3 h = v > .001 ? c / v : vec3(1.);
		h = mix(vec3(1.), h, sat < .16 ? .35 : 1.);
		h = mix(vec3(lum(h)), h, 1.45);
		vec3 full = clamp(h, 0., 1.), deep = mix(vec3(.16, .05, .34), full * vec3(.42, .34, .60), .7);
		return v < .17 ? BLACK : print(deep, full * .80 + .02, min(full * 1.05 + .12, 1.), v * 2.9 - .45);
	}
`

export const COMIC = {
	air: `
	void main() {
		float k = vK.x;
		if (k < .5) {
			float w = uTwelve / 12.;
			vec2 q = vUv + vec2(sin(w * .7 + vUv.y * 21. + vK.w), cos(w * .6 + vUv.x * 17. + vK.w)) * .0035;
			vec4 t = texture(uBreath, q);
			float a = t.a * vK.y * vK.z, e = max(fwidth(a), .01);
			if (a < .12) discard;
			float in1 = smoothstep(.20 - e, .20 + e, a), g = lum(t.rgb);
			vec3 c = mix(vec3(1., .55, .62), vec3(1., .97, .90), dots(smoothstep(.25, .6, g), .46));
			c = mix(vec3(.55, .16, .55), c, in1);
			float up = smoothstep(.10, .2, a) * .94;
			o = vec4(c * up, up);
			if (uDuel > .001) o *= 1. - uDuel * .6;
		} else if (k < 1.5) {
			float r = length(vUv), g = max(0., 1. - r) * vK.y * 1.6;
			float a = dots(min(g, .5) * .36, .9) * step(.04, g) * smoothstep(.0, .35, r) * .85;
			o = vec4(vec3(1., .85, .20) * a, a);
		} else if (k < 2.5) {
			float y = vUv.y * vK.z * .5, x = vUv.x;
			vec4 t = texture(uSkin, vec3(.215 + x * .17 + vK.w * .37, -y * .30 - uTwelve * .083, 2.));
			float d = vK.z - y * 2., fall = 1. - .26 * smoothstep(0., 3., d) + .22 * smoothstep(5., 26., d), b = texture(uSkin, vec3(.5 + x * .06, -y * .16 - uTwelve * .055, 1.)).r - .5, edge = fall * (.88 + .3 * b), e = max(fwidth(x), .01) * 1.2, a = smoothstep(edge + e, edge - e, abs(x)) * step(.02, d - .34 * x * x);
			if (a < .02) discard;
			float q = abs(x) / edge;
			vec3 c = q > .90 ? BLACK : q > .66 ? vec3(1., .30, .05) : lum(t.rgb) + (.6 - q) * .4 > .62 ? vec3(1., .97, .55) : vec3(1., .72, .04);
			o = vec4(c * a, a);
		} else {
			smoke();
			if (o.a > .02) o = vec4(loud(o.rgb / o.a) * o.a, o.a);
		}
	}
`,
	others: {
		blow: {
			body: `
			if (c.a > .01) {
				vec3 q = c.rgb / c.a;
				float l = lum(q);
				c.rgb = (l < .16 ? BLACK : l > .72 ? vec3(1.) : loud(q)) * smoothstep(.2, .5, c.a);
				c.a = smoothstep(.2, .5, c.a);
			}
		`,
			words: WORDS
		},
		hero: {
			body: `
			c.rgb = loud(c.rgb * 1.12);
		`,
			words: WORDS
		},
		heroLine: {
			body: `
			c.rgb = loud(c.rgb);
		`,
			words: WORDS
		},
		people: {
			body: `
			c.rgb = loud(c.rgb);
		`,
			words: WORDS
		},
		peopleLine: {
			body: `
			if (lum(c.rgb) < .3) c.rgb = BLACK;
		`,
			words: WORDS
		}
	},
	shadow: `float w0 = fwidth(r) * 1.2;
		a = 1. - smoothstep(.34 - w0, .34 + w0, r);
		gl_FragColor = vec4(.10, .05, .32, .72 * a);`,
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: `d` and `h` are names in a shader, not days and hours.
	sky: `
	void main() {
		vec3 d = normalize(vD);
		float a = atan(d.x, -d.z), h = asin(clamp(d.y, -.999, .999));
		vec3 t = texture(uVault, vec2(.5 + a * .318309886 + sin(a) * .11, .523 - h * .724)).rgb;
		float l = lum(t), cut = .66;
		vec3 c = mix(vec3(1., .90, .42), vec3(.10, .72, .98), dots(smoothstep(-.02, .42, h), .46));
		c = mix(c, vec3(.04, .42, .90), dots(smoothstep(.45, 1.2, h), .46));
		float w = max(fwidth(l), .004) * 1.5;
		c = mix(c, vec3(.70, .93, 1.), smoothstep(cut - .09 - w, cut - .09 + w, l) * dots(.62, .46));
		c = mix(c, vec3(1., .99, .95), smoothstep(cut - w, cut + w, l));
		o = vec4(c, 1.);
	}
`,
	stone: {
		...FOUNDRY_HAND,
		end: `
	vec3 dark, mid, light;
	float v = gTone * 1.25 + .52 + .16 * n.y + .22 * dot(n, normalize(vec3(-.6, .3, .75))) - .5 * (1. - gShade);
	if (kind == 2.) {
		vec3 p = pow(max(t, 0.), vec3(.4545));
		bool cl = sheet == 20. || sheet == 21.;
		float pv = sqrt(lum(t));
		bool red = p.r > p.b * 1.7 && p.r > p.g * 1.9;
		dark = red ? vec3(.50, .01, .16) : vec3(.30, .09, .50);
		mid = red ? vec3(1., .10, .20) : vec3(.96, .36, .50);
		light = red ? vec3(1., .48, .34) : vec3(1., .86, .62);
		v = clamp(pv * 3.4 - .62, 0., 1.9) * .72 + v * .38;
	} else if (m < .5) {
		dark = vec3(.24, .15, .58);
		mid = vec3(.52, .46, .97);
		light = vec3(1., .93, .62);
	} else if (m == 3.) {
		dark = vec3(.02, .26, .50);
		mid = vec3(.05, .60, .72);
		light = vec3(.66, .95, .80);
	} else if (m == 2.) {
		dark = vec3(.07, .06, .30);
		mid = vec3(.20, .24, .74);
		light = vec3(.62, .78, 1.);
	} else if (m == 5.) {
		dark = vec3(.36, .09, .10);
		mid = vec3(.88, .36, .10);
		light = vec3(1., .76, .26);
	} else if (m == 9.) {
		dark = vec3(.50, .01, .16);
		mid = vec3(1., .10, .20);
		light = vec3(1., .48, .34);
	} else {
		dark = vec3(.36, .10, .46);
		mid = vec3(.98, .40, .48);
		light = vec3(1., .88, .62);
	}
	if (own) {
		v = 1.02 * smoothstep(.012, .062, y) + smoothstep(.04, .13, t.r - t.b * 1.02) * 1.05;
		if (vN.y < .5) {
			dark = vec3(.36, .10, .46);
			mid = vec3(.98, .40, .48);
			light = vec3(1., .88, .62);
		}
	}
	v = min(v, mix(.12, 2., gShade));
	vec3 q = print(dark, mid, light, v);
	q = mix(q, vec3(1., .66, .16), dots(smoothstep(.25, .9, gWarm) * .55, 1.2) * (1. - step(1.2, v)));
	q = mix(q, y > .33 ? vec3(1., .93, .20) : vec3(1., .42, .02), step(.42, gHot));
	float away = floor(smoothstep(24., 120., dist) * 4. + .5) / 4.;
	q = mix(q, mix(vec3(.30, .80, .98), vec3(.62, .90, 1.), step(9., vP.y)), away * .62);
	q = mix(q, mix(BLACK, vec3(.05, .16, .50), away), smoothstep(.35, .6, gInk));
	o = vec4(q, 1.);
`,
		isNoting: true,
		liquid: `
	if (kind > 2.5) {
		bool metal = kind > 3.5, falls = abs(vN.y) < .6;
		vec3 t0 = textureGrad(uSkin, vec3(vUv + (metal ? vec2(0., falls ? -uTwelve * .073 : 0.) : vec2(uTwelve * .0013, 0.)), sheet - 4.), dx, dy).rgb;
		float g0 = lum(t0);
		vec3 q = g0 > .42 ? vec3(1., .95, .36) : g0 > .16 ? vec3(1., .66, .04) : vec3(.98, .26, .06);
		if (!metal) q = mix(q, vec3(.55, .90, 1.), smoothstep(40., 120., dist) * .5);
		o = vec4(q, 1.);
		return;
	}
`,
		pane: 'vec3(1., .42, .02)',
		pen: '.0074, .0140',
		press: '1.7 * ',
		shine: '1.6 * ',
		words: WORDS
	},
	words: WORDS
} satisfies StyleTexts
