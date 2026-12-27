// Everything that stands still in the foundry, in one paint. Light is worked out beforehand by the builder; here it is
// only laid on. The hand that paints it can be another one: see styles.ts.
import {FRACTURE} from './fracture.ts'
import {LIGHT} from './light.ts'

const NOTES = {
	globals: 'float gInk = 0., gTone = 0., gHot = 0., gWarm = 0., gFire = 0., gBrush = 0., gShade = 1.;',
	lit: `
	gInk = max(ink, line * mix(.92, .75, off));
	gTone = clamp(sky * deep * 2.4 + smoothstep(.2, 1., sun * 1.6) * 1.3 + warm * deep * 1.5, 0., 2.) * mix(.55, 1.15, smoothstep(.12, .7, l));
	gHot = hot;
	gWarm = warm;
	gBrush = b;
	gShade = max(smoothstep(.38, .56, s), .3 * (1. - vLit.x));
`,
	painted: `
	gInk = line;
	gHot = smoothstep(.16, .5, t.r - t.b * 2.1) * smoothstep(.2, .5, t.r);
	gTone = smoothstep(.035, .30, y) * 2.;
	gWarm = smoothstep(.02, .3, t.r - t.b * 1.2);
	gFire = vLit.z * vLit.z;
	gBrush = b;
	gShade = max(smoothstep(.40, .54, s + b * .2), .0);
`
}
const NO_NOTES = {globals: '', lit: '', painted: ''}

// What a hand does its own way: how it paints whatever flows and the last colour, how dark and how
// bright a lit window is, and how wide its pen is in light and shade and how hard it presses.
export type Hand = {
	readonly end: string
	// Whether it wants to know what the stone found out about a point: gInk and the like.
	readonly isNoting: boolean
	readonly liquid: string
	readonly pane: string
	readonly pen: string
	readonly press: string
	readonly shine: string
	readonly words: string
}

export const FOUNDRY_HAND: Hand = {
	end: 'o = vec4(seen(c), 1.);',
	isNoting: false,
	liquid: `
	if (kind > 2.5) {
		// the river, and metal that falls or stands
		bool metal = kind > 3.5, falls = abs(vN.y) < .6;
		c = textureGrad(uSkin, vec3(vUv + (metal ? vec2(0., falls ? -uTwelve * .073 : 0.) : vec2(uTwelve * .0013, 0.)), sheet - 4.), dx, dy).rgb;
		c = !metal ? c * vec3(1.05, .72, .6) : falls ? mix(c, vec3(1., .62, .17), .45) * 1.35 : c * vec3(.95, .62, .40);
		o = vec4(seen(mix(c * flick(floor(vP.x * .4) + floor(vP.y * .3)), vAir.rgb, vAir.a * (metal ? .35 : .55))), 1.);
		return;
	}
`,
	pane: 'vec3(.95, .26, .030)',
	pen: '.0058, .0167',
	press: '',
	shine: '',
	words: ''
}

// How much of the light my own knight's shadow leaves.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: `d` and `h` are names in a shader, not days and hours.
const WALKER_SHADE = `
	const float STROKES = 1.;
	float body(vec3 p) {
		vec3 s = (uBodyM * vec4(p, 1.)).xyz;
		if (any(greaterThan(abs(s - .5), vec3(.49)))) return 1.;
		const vec3 o = vec3(1.25, .5, -1.25) / 640.;
		vec2 t = textureLod(uBody, s.xy + o.xy, 0.).rg + textureLod(uBody, s.xy + o.yz, 0.).rg + textureLod(uBody, s.xy - o.xy, 0.).rg + textureLod(uBody, s.xy - o.yz, 0.).rg;
		return 1. - smoothstep(1., 3., t.r) * step(t.g + .009 * t.r, s.z * t.r);
	}
`

export const STONE_VERTEX = `
	in vec4 aHow, aRim;
	in vec2 aUv, aNet;
	uniform float uSlot[24];
	uniform vec2 uNet;
	out vec3 vP;
	out vec2 vUv, vNet;
	out vec4 vRim;
	out vec4 vHow, vTint;
	out vec3 vN;
	${LIGHT}
	void main() {
		vec4 w = modelMatrix * vec4(position, 1.);
		vP = w.xyz;
		vN = normalize(mat3(modelMatrix) * normal);
		vUv = aUv;
		vNet = aNet * uNet;
		vHow = floor(aHow * 255. + .5);
		float m = vHow.z;
		vTint = vHow.y == 2. ? vec4(1.35, 1.35, 1.35, uSlot[int(vHow.x)]) : m < .5 ? vec4(.218, .176, .206, 1.2) : m < 1.5 ? vec4(.210, .184, .224, 1.2) : m < 2.5 ? vec4(.080, .068, .088, .76) : m < 3.5 ? vec4(.132, .120, .176, 1.6) : m < 4.5 ? vec4(.300, .264, .300, 1.) : m < 5.5 ? vec4(.148, .100, .092, .65) : vec4(.60, .100, .064, .65);
		vRim = aRim * 160.;
		gl_Position = projectionMatrix * viewMatrix * w;
	}
`

export function stoneFragment(hand: Hand) {
	const notes = hand.isNoting ? NOTES : NO_NOTES
	return `
	precision highp float;
	precision highp sampler2DArray;
	in vec3 vP;
	in vec2 vUv, vNet;
	in vec4 vRim;
	in vec4 vHow, vTint;
	in vec3 vN;
	out vec4 o;
	uniform sampler2DArray uPaint, uSheet, uSkin, uPlate;
	uniform sampler2D uBody, uGlow;
	uniform vec3 uFoe;
	uniform mat4 uBodyM;
	uniform vec3 uHero;
	uniform float uInk;
	uniform vec4 uLamp[5];
	${LIGHT}
	${hand.words}
	${WALKER_SHADE}
	${notes.globals}
 ${FRACTURE}
	void main() {
		vec4 how = floor(vHow + .5), vAir = air(vP, cameraPosition), vLit = textureLod(uGlow, vNet, 0.);
		float kind = how.y, sheet = how.x, m = how.z, dist = distance(vP, cameraPosition), off = smoothstep(11., 34., dist);
		bool own = kind < .5, plate = kind == 2.;
		vec3 c, n = dot(vN, cameraPosition - vP) < 0. ? -vN : vN;
		vec2 dx = dFdx(vUv), dy = dFdy(vUv);
		if (kind > 4.5) {
			// a lit window: a flat pane, bars and a dark frame
			vec2 q = abs(vUv);
			float w = max(fwidth(vUv.x), .02), k = (1. - smoothstep(.80 - w, .80 + w, max(q.x, q.y))) * smoothstep(.05, .05 + w * 1.5, min(q.x, abs(vUv.y + .18)) + smoothstep(.10, .5, w));
			c = mix(INK, ${hand.shine}mix(${hand.pane}, vec3(1.55, .74, .13), smoothstep(-.2, 1., sheet * .11 - vUv.y)) * flick(sheet * 1.7) * (.72 + .07 * sheet), k);
			o = vec4(seen(mix(c, vAir.rgb, vAir.a * .38)), 1.);
			return;
		}
		${hand.liquid}
		// one brush, one sheet, one test for painted ink, one look at the hero's shadow, whatever the surface
		vec2 at = own ? vP.xz * .62 + vP.y * .4 : plate ? vP.xy * .3 + vP.z * .21 : vUv * vTint.a;
		float b = textureGrad(uSkin, vec3(at, STROKES), own ? dFdx(at) : dx * 1.5, own ? dFdy(at) : dy * 1.5).r - .5, blur = .72, s = body(vP + (own ? vec3(0.) : n * .03));
		vec3 spot = vec3(vUv, plate ? vTint.a : sheet), t;
		vec2 gx = dx * blur, gy = dy * blur;
		if (own) t = textureGrad(uPaint, spot, gx, gy).rgb;
		else if (plate) t = textureGrad(uPlate, spot, gx, gy).rgb;
		else if (sheet > 3.5) t = textureGrad(uSkin, vec3(vUv, sheet - 4.), gx, gy).rgb;
		else t = textureGrad(uSheet, spot, gx, gy).rgb;
		float y = dot(t, vec3(.3, .5, .2)), l = sqrt(y), sharp = max(fwidth(l) * .8, .006), edge = own ? .118 : plate ? .13 : .30, line = (1. - smoothstep(edge - sharp, edge + sharp, l)) * (own ? 1. - smoothstep(.45, 1., length(dx) * 1536.) : 1. - smoothstep(3., 9., length(dx) * (plate ? 1024. : 2048.)));
		if (own) {
			// a painting made for this very spot: its light is in it
			float clear = 1. - vAir.a;
			c = t * mix(vec3(1.12, 1.02, 1.12), vec3(1.10, .94, .60), smoothstep(.02, .24, t.r - t.b * .9)) * (1. + b * .45 * clear * clear * clear) * mix(1., flick(floor(vP.x * .7)) * 1.12, smoothstep(.10, .40, t.r - t.b * 2.2));
			if (vN.y > .6) {
				// the lamps nearest him, thrown back by the road in long dry strokes
				float s1 = texture(uSkin, vec3(vP.z * .46 + vP.x * .07, vP.x * .15, STROKES)).r - .40, s2 = texture(uSkin, vec3(vP.z * 1.5 + vP.x * .2, vP.x * .31, STROKES)).r - .40, g = 0.;
				vec3 R = reflect(normalize(vP - cameraPosition), normalize(vec3(b * .26, 1., s1 * .34)));
				for (int i = 0; i < 5; i++) {
					vec3 l = uLamp[i].xyz - vP;
					float k = max(dot(l, R), 0.), r = .85 + .13 * k;
					l -= R * k;
					l.y *= .42;
					g += uLamp[i].w * exp(-dot(l, l) / (r * r)) / (1. + .05 * k);
				}
				g *= mix(.55, 1., smoothstep(.02, .30, vLit.z)) * mix(.34, 1.12, smoothstep(.30, .44, texture(uSkin, vec3(vP.z * .15 + vP.x * .03 + .37, vP.x * .125 + .2, STROKES)).r));
				float q = s1 * 1.5 + s2 * 1.1, e = g - .335 + q, w = max(.07, fwidth(e) * 1.2), keep = (1. - line) * (.62 + 2.6 * y);
				c = mix(c, vec3(.74, .185, .024) * keep, smoothstep(-w * .5, w * .5, e) * .72);
				c = mix(c, vec3(1.12, .39, .060) * keep * flick(2.), smoothstep(-w * .75, w * .75, g - .85 + q * 1.5) * .82);
			} else if (vN.y < .5) c *= 1. + vec3(2.1, 1.15, .35) * smoothstep(.01, .16, t.r - t.b * 1.35);
			// the gate glows where its lanterns reach
			float q = s + b * .26, w = max(.07, fwidth(q) * .8);
			c *= mix(vec3(.030, .016, .055), vec3(1.), max(smoothstep(.47 - w, .47 + w, q), .05 * (1. - vLit.x))) * mix(.42, 1., smoothstep(.06, .62, length((vP - uHero) * vec3(1., .8, 1.))));
			c = mix(c, INK, line);
			${notes.painted}
		} else {
			bool cloth = plate && (sheet == 20. || sheet == 21.), huge = !plate && how.w > .5;
			float hot = 0.;
			if (plate) {
				bool melt = sheet == 5. || sheet == 6. || sheet == 16.;
				hot = melt ? smoothstep(.10, .42, t.r - t.b * 1.7) * smoothstep(60., 25., dist) : smoothstep(.50, .72, t.r) * smoothstep(.10, .19, t.g) * smoothstep(.0, .12, t.r - t.b * 2.4) * how.w;
				if (melt) line = 0.;
				if (m < .5 && !cloth && sheet != 9.) t = mix(t, vec3(1.02, .94, 1.12) * y, .62 * (1. - hot));
			}
			// light in groups; the brush, not the pixel, decides where one group ends
			float sky = vLit.y * vLit.y * (m == 4. ? .44 : .8), warm = vLit.z * vLit.z * 1.6 / (1. + vLit.z * vLit.z * 1.1), ndl = dot(n, uSun), deep = 1. - smoothstep(.08, .70, vLit.w + b * .16) * .85, group = mix(mix(.55, 1., smoothstep(.10, .17, sky + b * .10)), 1., smoothstep(-38., -80., vP.z)), sun = smoothstep(.40, .60, vLit.x + b * .34) * smoothstep(.02, .22, ndl + b * .16) * max(ndl, .3) * (1. - .78 * off);
			vec3 S = skyc(sky);
			c = t * vTint.rgb * (1. + b * .24) * (vec3(.40, .30, .48) * (1. + .55 * off) * mix(.55, 1., deep) + S * deep * group + SUNC * sun * (m < .5 ? vec3(1.95, 1.34, .34) : vec3(1.)) + WARM * warm * deep * flick(floor(vP.z * .3)));
			// ink along every sharp edge: thick and thin, heavier in shade, gone far away; the same rule of width as people/pen.js, a little heavier because stone is bigger. Beside it a worn stroke where light catches
			float e = min(min(vRim.x, vRim.y), min(vRim.z, vRim.w)), px = dist * uPix, shade = clamp(1. - sun - warm * .9 - sky * .9, 0., 1.), thick = vRim.w > 150. && vRim.x + vRim.y + vRim.z < 150. ? (vRim.x + vRim.y + vRim.z) * .8 : min(vRim.x + vRim.z, vRim.y + vRim.w), near = smoothstep(4., 13., thick / px) * mix(1., .72, smoothstep(30., 120., dist)), wi = ${hand.press}max(mix(${hand.pen}, shade) * (1. + 1.1 * smoothstep(-.28, .30, b)) * mix(.42, 1., smoothstep(.21, 3.8, dist)), px * .95);
			if (cloth) wi = min(wi, max(.007, px));
			if (m < .5 && !plate) wi *= 1.7;
			if (huge) {
				wi *= 7.;
				near = 1.;
			}
			float ink = (1. - smoothstep(wi - px * .75, wi + px * .75, e)) * near * smoothstep(-.32, -.20, b + shade * .5), w = .016 + .034 * smoothstep(-.3, .4, b);
			c += smoothstep(w, w * .45, abs(e - wi - w * .5)) * smoothstep(-.12, .12, b + .10 * n.y) * (1. - vAir.a) * (S * .10 + WARM * warm * .13 + SUNC * sun * .16) * deep * (plate ? .4 : 1.) * (1. - .8 * off);
			${notes.lit}
			c = mix(c, INK, max(ink, line * mix(.92, .75, off)) * uInk);
			c = mix(c, t * vec3(1.9, 1.5, 1.2) * flick(floor(vP.x * .3)), hot) * mix(vec3(.12, .09, .18), vec3(1.), max(smoothstep(.38, .56, s), .3 * (1. - vLit.x)));
			// far away: a few flat tones
			y = dot(c, vec3(.3, .5, .2));
			float z = sqrt(max(y, 1e-5)) * 9.;
			z = (floor(z) + smoothstep(.35, .65, fract(z))) / 9.;
			c = mix(c, c * z * z / max(y, 1e-5), smoothstep(20., 50., dist) * .4 * step(y, .5));
		}
		c = mix(c, vAir.rgb, vAir.a * (!own && !plate && how.w > .5 ? .84 : 1.));
		float f = uDuel * smoothstep(5., 13., distance(vP, uHero)), cool = c.r - c.b;
		c = mix(c, dot(c, vec3(.3, .5, .2)) * vec3(.62, .66, .92), f * .55 * (1. - smoothstep(.02, .14, cool))) * (1. - .45 * f * (1. - smoothstep(.02, .20, cool)));
		if (uDuel > .001) {
			// steam of the forge behind the two who fight
			float plane = max(distance(cameraPosition, uHero), distance(cameraPosition, uFoe)) + .96;
			vec3 q = cameraPosition + (vP - cameraPosition) * (plane / max(.2, dist));
			float curl = textureLod(uSkin, vec3(q.x * .071 + q.z * .067 - uTwelve * .00083, -q.y * .158 + uTwelve * .0014, STROKES), 1.).r, k = uDuel * smoothstep(plane, plane + 2.6, dist) * (1. - smoothstep(1.6, 3.8, abs(q.y - uHero.y - 1.09) + curl * .46)) * mix(.09, .29, smoothstep(.22, .58, curl)) * smoothstep(.004, .045, dot(c, vec3(.30, .5, .20)));
			c = mix(c, max(c, mix(vec3(.158, .138, .214), vec3(.298, .146, .094), smoothstep(0., 5., uHero.x - q.x))), k);
		}
		if(vP.z < -53. && vP.y<=1.17 && vP.y>-.36)c=ironRoad(c,b);
  ${hand.end}
	}
`
}
