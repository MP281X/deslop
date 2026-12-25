// Grass: every blade has its place. A small one is only seen from near, and grows and shrinks with the distance instead of popping.
import {Array, Function, Option} from 'effect'

import {COMMON, GROUND} from './paint.ts'
import type {Program, Stage} from './stage.ts'

import {Dice} from '#game/dice.ts'

const BLADES = 72_000

export class Grass {
	private readonly gl: WebGL2RenderingContext
	private readonly program: Program
	private readonly layout: WebGLVertexArrayObject

	public constructor(stage: Stage) {
		const dice = new Dice(77)
		const blades = new Uint16Array(BLADES * 4)
		for (const n of Array.makeBy(BLADES, Function.identity)) {
			blades.set([dice.next() * 65_535, dice.next() * 65_535, (n / BLADES) * 65_535, dice.next() * 65_535], n * 4)
		}
		this.gl = stage.gl
		this.layout = stage.layout(
			[
				[stage.buffer(new Float32Array([-1, 0, 1, 0, -0.72, 0.5, 0.72, 0.5, 0, 1])), [{at: 0, size: 2}]],
				[stage.buffer(blades), [{at: 1, each: true, isUnit: true, size: 4, type: stage.gl.UNSIGNED_SHORT}]]
			],
			Option.some(stage.triangles(new Uint16Array([0, 1, 2, 2, 1, 3, 2, 3, 4])))
		)
		this.program = stage.program(
			`${COMMON}${GROUND}
layout(location = 0) in vec2 a;
layout(location = 1) in vec4 b;
out vec3 c;
void main() {
	float s2 = fract(b.w * 7.31), s3 = fract(b.w * 53.7), far = mix(64.0, 17.0, pow(b.z, 0.45)), x = (b.x - 0.5) * mix(66.0, 28.0, b.z), s = b.y * 64.0;
	s += 64.0 * floor((-eye.z - 6.0 - s) / 64.0 + 1.0);
	vec2 p = vec2(x, s);
	float d = distance(vec2(p.x, -p.y), eye.xz);
	float grow = (1.0 - smoothstep(far * 0.66, far, d));
	if (grow <= 0.0) {
		gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
		return;
	}
	float y = hh(p);
	vec3 l = lay(p);
	float H = mix(0.42, 1.15, s2 * s2) * (s3 > 0.95 ? 1.45 : 1.0) * grow, see = max(0.0, eye.y - y);
	// grass grows as high as the line of sight allows: under the eye, and between the eye and your board
	H = min(H, mix(max(0.0, see - 0.6), 9.0, smoothstep(1.2, 3.2, d)));
	{
		vec2 e = vec2(eye.x, -eye.z), m = org.yz - e, q = p - e;
		float u = clamp(dot(q, m) / dot(m, m), 0.0, 1.25);
		H = min(H, mix(max(0.26, (1.0 - u) * see * 0.55), 9.0, smoothstep(1.4, 3.4, length(q - m * u))));
	}
	float t = a.y, wv = sin(p.x * 0.35 + p.y * TURN * 10.0 + tm.y * 2.6) * 0.45 + sin(tm.y * 4.3 + b.w * 40.0) * 0.16;
	vec2 push = vec2(0.0);
	float sh = 0.0;
	for (int i = 0; i < 4; i++) {
		vec2 q = p - riders[i].xz;
		float r = length(q);
		float up = riders[i].y;
		if (up < 1.6) push += q / max(r, 0.2) * (1.0 - smoothstep(0.3, 2.2, r)) * (1.6 - up);
		sh = max(sh, 1.0 - smoothstep(riders[i].w * 0.8, riders[i].w, length(q * vec2(1.0, 0.7))));
	}
	vec3 w = vec3(p.x + ((s3 - 0.5) * 0.8 + wv * 0.55 + push.x * 0.8) * t * t * H, y - 0.05 + t * H * (1.0 - 0.35 * min(1.0, length(push))), -p.y - ((s2 - 0.4) * 0.7 - push.y * 0.8 + 0.25) * t * t * H);
	float wide = max(mix(0.030, 0.060, s2), d * 1.15 / tm.w) * (1.0 + step(0.95, s3) * 0.5);
	vec3 side = normalize(vec3(eye.z - w.z, 0.0, w.x - eye.x));
	w += side * a.x * wide;
	c = turf(l, fract(b.w * 13.7), 0.08) * mix(vec3(0.50, 0.60, 0.62), vec3(1.12), smoothstep(-0.1, 0.85, t));
	if (s3 > 0.86 && l.y + s2 * 0.6 > 0.62) c = mix(vec3(0.72, 0.34, 0.13), vec3(1.0, 0.72, 0.28), smoothstep(-0.1, 0.8, t));
	c = mix(c, c * vec3(0.46, 0.55, 0.66), sh);
	c = haze(c, d);
	gl_Position = VP * vec4(w, 1.0);
}`,
			`precision mediump float;
in vec3 c;
out vec4 o;
void main() {
	o = vec4(c, 1.0);
}`
		)
	}

	public draw() {
		this.program.use()
		this.gl.bindVertexArray(this.layout)
		this.gl.drawElementsInstanced(this.gl.TRIANGLES, 9, this.gl.UNSIGNED_SHORT, 0, BLADES)
	}
}
