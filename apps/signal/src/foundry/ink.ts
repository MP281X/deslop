// The page eaten by ink: paper, black brush, and colour only where fire and the knights are.
import {SHARED} from './hand.ts'
import type {StyleTexts} from './hand.ts'
import {FOUNDRY_HAND} from './stone.ts'

const WORDS = `${SHARED}
	const vec3 PAPER = vec3(.957, .929, .871), SOOT = vec3(.075, .062, .080);
`

export const INK = {
	air: `
	void main() {
		smoke();
		float k = vK.x;
		if (k < .5) {
			if (o.a > .004) {
				vec4 t = texture(uBreath, vUv);
				float g = lum(t.rgb), a = o.a, e = max(fwidth(g), .01);
				vec3 c = mix(SOOT * 1.8, vec3(.70, .67, .66), smoothstep(.30 - e, .30 + e, g));
				c = mix(c, PAPER, smoothstep(.52 - e, .52 + e, g));
				o = vec4(c * a, a) * .8;
			}
		} else if (k < 1.5) o *= .30;
	}
`,
	others: {
		blow: {
			body: `
			if (c.a > .01) {
				vec3 q = c.rgb / c.a;
				float l = lum(q), warm = q.r - q.b;
				q = l < .5 && warm < .30 ? SOOT : warm > .30 ? mix(vec3(.78, .11, .06), vec3(1., .72, .32), smoothstep(.42, .8, l)) : PAPER;
				c.rgb = q * c.a;
			}
		`,
			words: WORDS
		},
		hero: {
			body: `
			float l = lum(c.rgb);
			c.rgb = mix(c.rgb, SOOT, 1. - smoothstep(.10, .17, l));
			c.rgb = mix(vec3(lum(c.rgb)), c.rgb, 1.18);
		`,
			words: WORDS
		},
		heroLine: {
			body: `
			c.rgb = mix(c.rgb, SOOT, .5);
		`,
			words: WORDS
		},
		people: {
			body: `
			vec3 alive = c.rgb;
			float l = lum(c.rgb), warm = c.r - c.b;
			float e = max(fwidth(l), .02);
			vec3 q = mix(SOOT, vec3(.52, .49, .50), smoothstep(.20 - e, .20 + e, l));
			q = mix(q, PAPER, smoothstep(.40 - e, .40 + e, l));
			if (c.r > .55 && c.r > c.g * 2.) q = vec3(.86, .13, .07);
			else if (warm > .42 && l > .45) q = c.rgb;
			if (uniformStyle < 3.5) q = mix(q, alive, step(distance(wp, uHero) + (l - .3) * 1.5, 5.2));
			c.rgb = q;
		`,
			words: `${WORDS}uniform vec3 uHero;\n`
		},
		peopleLine: {
			body: `
			if (lum(c.rgb) < .3) c.rgb = SOOT * .7;
		`,
			words: WORDS
		}
	},
	shadow: `gl_FragColor = vec4(.075, .062, .080, .74 * smoothstep(.12, .42, a));`,
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: `d` and `h` are names in a shader, not days and hours.
	sky: `
	uniform sampler2D uSweep;
	void main() {
		vec3 d = normalize(vD);
		float a = atan(d.x, -d.z), h = asin(clamp(d.y, -.999, .999));
		// one painted sweep of ink ahead, one behind, both high over the city
		vec2 q = vec2(a * .4774648 + .5, .80 - h * .86);
		float l = texture(uSweep, q).r, bare = smoothstep(.0, .05, q.y);
		l = mix(.93, l, bare);
		vec3 c = mix(SOOT, PAPER, smoothstep(.10, .92, l));
		o = vec4(c, 1.);
	}
`,
	stone: {
		...FOUNDRY_HAND,
		end: `
	vec3 alive = seen(c);
	vec2 at2 = abs(vN.y) > .6 ? vP.xz : vec2(vP.x + vP.z * .83, vP.y * .55);
	float big = torn(at2 * .055 + .13, 1.), fine = gBrush + .5, tone = gTone;
	if (own) tone = smoothstep(.03, .22, y) * 1.1 + smoothstep(.04, .2, t.r - t.b);
	tone = min(tone, mix(.05, 2., gShade));
	if (kind == 2.) tone = tone * .55 + smoothstep(.10, .62, l) * .75;
	float away = smoothstep(14., 95., dist), dry = big * .62 + fine * .38, k = .90 - tone * .78 + (dry - .5) * 1.7 - away * .62 - (vN.y > .6 ? .34 : 0.) + (vN.y < -.6 ? .35 : 0.) + (1. - gShade) * .55 + .16 * dot(n, normalize(vec3(.6, -.5, -.6))), e = max(fwidth(k), .02), wash = smoothstep(.42 - e, .42 + e * 2., k), black = smoothstep(.78 - e, .78 + e, k);
	vec3 q = mix(PAPER * mix(.965, 1., fine), mix(mix(vec3(.40, .36, .40), vec3(.76, .72, .69), smoothstep(.22, .78, fine * .55 + big * .45 + (.62 - k) * .9)), vec3(.80, .77, .74), away), wash);
	q = mix(q, mix(SOOT * (1. + fine * .8), vec3(.36, .33, .37), away), black);
	q = mix(q, mix(SOOT, vec3(.33, .30, .34), smoothstep(30., 130., dist)), gInk * mix(1., .8, away));
	q = mix(q, black > .5 ? PAPER * .62 : q, gInk * black * .35);
	// where the fire reaches, and round the one who carries the colour, the painting is still alive; its edge is torn by the brush
	float near = distance(vP * vec3(1., .8, 1.), uHero * vec3(1., .8, 1.)), live = max(max((own ? smoothstep(.10, .6, gFire) * smoothstep(.1, .5, gWarm) * 1.1 : smoothstep(.10, .60, gWarm) * 1.2), gHot * 1.7), 1.42 - near * .185) + (dry - .5) * 1.25 - away * .45, w2 = max(fwidth(live), .02);
	q = mix(q, alive, smoothstep(.50 - w2, .50 + w2, live));
	q = mix(q, SOOT, (smoothstep(.36 - w2, .40, live) - smoothstep(.47, .50 + w2, live)) * .85 * smoothstep(.45, .62, fine));
	if (kind == 2.) {
		vec3 p = pow(max(t, 0.), vec3(.4545));
		if (p.r > p.b * 1.75 && p.r > p.g * 2.) q = mix(q, vec3(.80, .13, .09) * mix(.55, 1.1, l), .92 * (1. - away * .5));
	}
	o = vec4(q, 1.);
`,
		isNoting: true,
		pen: '.0052, .0190',
		press: '1.5 * ',
		words: `${WORDS}
	float torn(vec2 q, float layer) {
		return texture(uSkin, vec3(q, layer)).r * .62 + texture(uSkin, vec3(q.yx * 2.7 + .31, layer)).r * .38;
	}
`
	},
	words: WORDS
} satisfies StyleTexts
