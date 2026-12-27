// The foundry's haze, and with it the colours of its light, shared by stone, air, people and knights; its builder works with
// the same numbers.
import {lightText} from '#worlds/light.ts'

export const AIR = `
	vec4 air(vec3 p, vec3 eye) {
		float d = distance(p, eye), h = smoothstep(-17., -3., p.y), k = 1. - exp(-(max(d - 38., 0.) * .017 + max(d - 10., 0.) * mix(.030, .0010, h))), up = smoothstep(4., 34., p.y - (p.z + 42.) * .16);
		return vec4(mix(vec3(.42, .085, .022), mix(vec3(.050, .034, .088), vec3(.120, .108, .220), up), h), min(k, mix(.86, .80, h)));
	}
`

export const LIGHT = lightText(AIR)
