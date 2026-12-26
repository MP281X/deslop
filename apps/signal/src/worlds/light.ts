// How the worlds light whatever moves in them. The text is one; a world brings its sun, its air and its two tones.
import {Array} from 'effect'

import {Matrix4, Vector3, Vector4} from 'three'
import type {IUniform} from 'three'

import type {Light, Uniforms} from '#stage/drawing.ts'

// So many lamps reach the floor at once; the shaders count on it.
const LAMPS = 5

export type Tones = {
	// Shader text of `vec4 air(vec3 p, vec3 eye)`: the haze between the eye and a point, and how thick it is.
	readonly air: string
	readonly lit: string
	readonly shaded: string
}

// A picture that is not there yet. three.js reads it as clear black, and the strokes as no picture at all.
export function awaited(): IUniform {
	// oxlint-disable-next-line unicorn/no-null -- three.js knows an absent texture only as null.
	return {value: null}
}

export function newUniforms(sun: Vector3) {
	return {
		uBody: awaited(),
		uBodyM: {value: new Matrix4()},
		uBright: {value: 1.06},
		uDuel: {value: 0},
		uFoe: {value: new Vector3()},
		uHero: {value: new Vector3()},
		uLamp: {value: Array.makeBy(LAMPS, () => new Vector4(0, -99, 0, 0))},
		uPix: {value: 0.001},
		uProbe: awaited(),
		uProbeAt: {value: new Vector4()},
		uSun: {value: sun},
		uTwelve: {value: 0}
	} satisfies Uniforms
}

export type WorldUniforms = ReturnType<typeof newUniforms>

// The colours and the strength of a world's light, for a shader of its own too.
export function lightText(air: string) {
	return `
	uniform vec3 uSun; uniform float uTwelve, uBright, uPix, uDuel;
	const vec3 INK = vec3(.0013, .0003, .0030);
	const vec3 SUNC = vec3(1., .77, .52) * 3.1, WARM = vec3(1., .33, .065) * 4.6;
	vec3 skyc(float s) { return mix(vec3(.98, .90, 1.34), vec3(.82, .95, 1.28), smoothstep(.10, .50, s)) * s * 3.3; }
	float flick(float k) { return .90 + .10 * sin(uTwelve * 2.399 * (1. + k * .37) + k * 5.) * sin(uTwelve * 1.13 + k); }
	${air}
	vec3 seen(vec3 c) {
		c *= uBright;
		float y = dot(c, vec3(.3, .5, .2));
		c = max(mix(vec3(y), c, 1.16), 0.);
		c = c * (1. + c * .08) / (1. + c * .26);
		c = min(pow(c, vec3(.4545)), 1.);
		return mix(c, c * c * (3. - 2. * c), .72);
	}
`
}

export function lightOf(tones: Tones, uniforms: WorldUniforms) {
	return {
		finish: 'c=lit(world,n,c);',
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- `vec4 h` is a name in a shader, not hours.
		prelude: `${lightText(tones.air)}
	uniform sampler2D uProbe; uniform vec4 uProbeAt;
	vec3 lit(vec3 p, vec3 n, vec3 c) {
		c = pow(max(c, 0.), vec3(2.2));
		vec4 h = air(p, cameraPosition);
		vec4 l = texture2D(uProbe, (p.xz - uProbeAt.xy) * uProbeAt.zw);
		float sky = l.g * l.g * .8, warm = l.b * l.b * 1.6, ndl = dot(n, uSun), up = .5 + .5 * n.y;
		float key = smoothstep(.10, .30, dot(n, normalize(vec3(-.72, .59, .317)))), rise = .62 + .5 * smoothstep(.02, .30, sky) + .9 * warm / (1. + warm);
		vec3 a = c * (mix(${tones.shaded}, ${tones.lit}, key) * rise + SUNC * .55 * smoothstep(.35, .6, l.r) * smoothstep(-.02, .2, ndl) * max(ndl, .35) + WARM * .45 * warm / (1. + warm) * key * flick(1.));
		return seen(mix(a, h.rgb, h.a));
	}
`,
		uniforms: {
			uBright: uniforms.uBright,
			uDuel: uniforms.uDuel,
			uPix: uniforms.uPix,
			uProbe: uniforms.uProbe,
			uProbeAt: uniforms.uProbeAt,
			uSun: uniforms.uSun,
			uTwelve: uniforms.uTwelve
		}
	} satisfies Light
}
