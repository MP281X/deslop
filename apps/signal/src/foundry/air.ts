// Smoke, the glow round lamps, metal that pours and the splashes under it: whatever is seen through.
import {LIGHT} from './light.ts'

const BODY = `
		float k = vK.x;
		if (k < .5) {
			float w = uTwelve / 12.;
			vec2 q = vUv + vec2(sin(w * .7 + vUv.y * 21. + vK.w), cos(w * .6 + vUv.x * 17. + vK.w)) * .0035;
			vec4 t = texture(uBreath, q);
			if (t.a < .02) discard;
			vec3 c = pow(t.rgb / max(t.a, .001) * t.a + (1. - t.a) * t.rgb, vec3(2.2));
			float s = vL.x * vL.x * .8, h = vL.y * vL.y * 1.6;
			c = c * (skyc(s) * 1.15 + WARM * h * .9) ;
			c = mix(c, vAir.rgb, vAir.a * .75);
			float a = t.a * vK.y * vK.z;
			o = vec4(seen(c) * a, a);
		} else if (k < 1.5) {
			float r = length(vUv), g = max(0., 1. - r);
			g = g * g * (.35 + .65 * g) * vK.y * flick(vK.w + floor(vP.x));
			o = vec4(vec3(1., .44, .12) * g, g * .10);
		} else if (k < 2.5) {
			float y = vUv.y * vK.z * .5, x = vUv.x;
			vec4 t = texture(uSkin, vec3(.215 + x * .17 + vK.w * .37, -y * .30 - uTwelve * .083, 2.));
			float d = (vK.z - y * 2.) , fall = 1. - .26 * smoothstep(0., 3., d) + .22 * smoothstep(5., 26., d), b = texture(uSkin, vec3(.5 + x * .06, -y * .16 - uTwelve * .055, 1.)).r - .5, edge = fall * (.84 + .34 * b), a = smoothstep(edge, edge - .07, abs(x)) * smoothstep(.02, .10, d - .34 * x * x);
			vec3 c = mix(t.rgb, vec3(1., .66, .20), smoothstep(.62, .05, abs(x) / fall + b * .5) * .55) * 1.25;
			c = mix(c, vec3(.95, .23, .03), smoothstep(edge - .26, edge - .06, abs(x)) * .75);
			if (a < .02) discard;
			o = vec4(seen(c) * a, a);
		} else {
			float n = floor(uTwelve / 2.) + vK.w * 3., side = mod(floor(n / 2.), 2.) < .5 ? 1. : -1.;
			vec2 q = vec2((mod(n, 2.) + .5 + vUv.x * side * .46) / 4., (1.02 - vUv.y * .88) / 3.);
			vec4 t = texture(uSplash, q);
			if (t.a < .02) discard;
			o = vec4(seen(pow(t.rgb, vec3(2.2)) * 1.8) * t.a, t.a * .9);
		}
		if (k < 1.5 && uDuel > .001) {
			float aft = max(distance(cameraPosition, uHero), distance(cameraPosition, uFoe)) + .82;
			o *= mix(1., .04 + .76 * smoothstep(aft, aft + 1.75, distance(cameraPosition, vP)), uDuel);
		}
	}
`

const HEAD = `
	precision highp float;
	precision highp sampler2DArray;
	in vec2 vUv, vL;
	in vec4 vK, vAir;
	in vec3 vP;
	out vec4 o;
	uniform sampler2D uBreath, uSplash;
	uniform sampler2DArray uSkin;
	uniform vec3 uHero, uFoe;
	${LIGHT}
`

export const AIR_VERTEX = `
	in vec2 aOff, aUv, aLight;
	in vec4 aKind;
	out vec2 vUv, vL;
	out vec4 vK, vAir;
	out vec3 vP;
	${LIGHT}
	void main() {
		vec3 p = position;
		float k = aKind.x, lift = 0.;
		if (k > .5) {
			vec3 e = cameraPosition - p;
			vec3 r = k < 1.5 ? vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) : normalize(vec3(e.z, 0., -e.x)), u = k < 1.5 ? vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) : vec3(0., 1., 0.);
			p += r * aOff.x + u * aOff.y;
			if (k < 1.5) lift = min(length(e) * .7, abs(aOff.x) * 1.5) / length(e);
		} else {
			float w = uTwelve / 12.;
			p.x += sin(w * .23 + aKind.w * 3.) * .5 * aUv.y;
			p.y += sin(w * .31 + aKind.w * 5. + aUv.x * 6.) * .25;
		}
		vP = p;
		vUv = aUv;
		vK = aKind;
		vL = aLight;
		vAir = air(p, cameraPosition);
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
		if (lift > 0.) {
			vec4 c = projectionMatrix * viewMatrix * vec4(mix(position, cameraPosition, lift), 1.);
			gl_Position.z = c.z / c.w * gl_Position.w;
		}
	}
`

export const AIR_FRAGMENT = `${HEAD}
	void main() {${BODY}`

// The same air as another hand paints it: it may call `smoke()` for the foundry's own colour of a point.
export function airFragment(words: string, main: string) {
	return `${HEAD}${words}
	void smoke() {${BODY}${main}`
}
