// The strokes in the air (game/strokes.ts) in paint: three hairs each.
import {Array, Number, Option} from 'effect'

import {COMMON} from './paint.ts'
import type {Program, Stage} from './stage.ts'

import {STROKES} from '#game/strokes.ts'
import type {Stroke} from '#game/strokes.ts'
import {clamp} from '#rig/space.ts'

const HAIRS = Array.range(0, 2)

export class Air {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly program: Program
	private readonly list = new Float32Array(STROKES * 12)
	private readonly places: WebGLBuffer
	private readonly layout: WebGLVertexArrayObject

	public constructor(stage: Stage) {
		this.gl = stage.gl
		this.stage = stage
		this.places = stage.slate(this.list)
		this.layout = stage.layout(
			[
				[
					stage.buffer(new Float32Array(Array.flatMap(HAIRS, n => [n, 0, 0, n, 1, 0, n, 0, 1, n, 1, 1]))),
					[{at: 0, size: 3}]
				],
				[
					this.places,
					[
						{at: 1, each: true, size: 4, stride: 48},
						{at: 2, each: true, offset: 16, size: 4, stride: 48},
						{at: 3, each: true, offset: 32, size: 4, stride: 48}
					]
				]
			],
			Option.some(
				stage.triangles(
					new Uint16Array(Array.flatMap(HAIRS, n => Array.map([0, 1, 2, 1, 3, 2], corner => n * 4 + corner)))
				)
			)
		)
		this.program = stage.program(
			`${COMMON}
layout(location = 0) in vec3 hair;
layout(location = 1) in vec4 a;
layout(location = 2) in vec4 fly;
layout(location = 3) in vec4 c;
out vec3 v;
void main() {
	float r = c.a * 31.0, x = hair.z > 0.5 ? 0.45 + 0.55 * h1(r + hair.x) - 0.22 * hair.y : -0.35 - 0.65 * h1(r + hair.x + 9.0) + 0.3 * hair.y, y = (hair.x + hair.y) / 3.0 * 2.0 - 1.0;
	y *= hair.z > 0.5 ? 1.0 : 0.45;
	y += x * x * 0.5 * (h1(r + 3.0) - 0.5);
	vec3 t = normalize(fly.xyz), s = normalize(cross(t, eye.xyz - a.xyz));
	float dd = distance(a.xyz, eye.xyz);
	v = haze(c.rgb, dd);
	gl_Position = VP * vec4(a.xyz + t * x * fly.w + s * y * max(a.w, dd * 1.1 / tm.w) * (1.0 - 0.45 * abs(x)), 1.0);
}`,
			`precision mediump float;
in vec3 v;
out vec4 o;
void main() {
	o = vec4(v, 1.0);
}`
		)
	}

	public draw(strokes: readonly Stroke[], origin: number) {
		const drawn = {count: 0}
		for (const stroke of strokes) {
			const share = stroke.age / stroke.life
			if (share < 1) {
				const size = clamp((1 - share) * 3, 0, Number.min(1, share * 14 + 0.25))
				const [r, g, b] = stroke.colour
				this.list.set(
					[
						stroke.x,
						stroke.y,
						origin - stroke.s,
						stroke.wide * size,
						stroke.vx + 0.001,
						stroke.vy,
						-stroke.vs - 0.01,
						stroke.long * size,
						r,
						g,
						b,
						stroke.seed
					],
					drawn.count * 12
				)
				drawn.count += 1
			}
		}
		if (drawn.count === 0) return
		this.program.use()
		this.stage.rewrite(this.places, this.list, drawn.count * 12)
		this.gl.bindVertexArray(this.layout)
		this.gl.drawElementsInstanced(this.gl.TRIANGLES, 18, this.gl.UNSIGNED_SHORT, 0, drawn.count)
	}
}
