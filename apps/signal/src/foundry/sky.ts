// The painted vault over the foundry, far behind everything.
import {LIGHT} from './light.ts'

export const SKY_VERTEX = `
	out vec3 vD;
	void main() {
		vD = position;
		vec4 c = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.);
		gl_Position = c.xyww;
	}
`

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- GLSL source: `d` and `h` are names in a shader, not days and hours.
export const FOUNDRY_SKY = `
	void main() {
		vec3 d = normalize(vD);
		float a = atan(d.x, -d.z), h = asin(clamp(d.y, -.999, .999));
		vec3 t = texture(uVault, vec2(.5 + a * .318309886 + sin(a) * .11, .523 - h * .724)).rgb;
		t = pow(t, vec3(2.2));
		float l = dot(t, vec3(.3, .5, .2)) / .36;
		vec3 c = mix(vec3(.130, .098, .220), vec3(.225, .215, .400), smoothstep(-.05, .55, d.y)) * mix(.52, 1.12, smoothstep(.35, 1.5, l));
		o = vec4(seen(c), 1.);
	}
`

export function skyFragment(words: string, main: string) {
	return `
	precision highp float;
	in vec3 vD;
	out vec4 o;
	uniform sampler2D uVault;
	${LIGHT}
	${words}
	${main}
`
}
