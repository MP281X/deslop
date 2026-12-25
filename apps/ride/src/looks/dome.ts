// Strokes on the sky, each a real shape with one colour. Laid once, never redrawn, so they are as sharp as the screen and stand still.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import type {Vector} from '#rig/space.ts'

// Drawn in sectors, only those one sees.
const SECTORS = 14
// Half its width in radians.
export const WIDE = 2.5
// A stroke is four hairs of its own length.
const HAIRS = Array.range(0, 3)

// Where a stroke lies: x round to the right and y up, in radians, the highest layer of 0 to 3 on top.
export type SkyPlace = {
	readonly angle: number
	readonly layer: number
	readonly long: number
	readonly wide: number
	readonly x: number
	readonly y: number
}

// `chance`, 0 to 1, is how it is torn at its ends.
export type SkyStroke = SkyPlace & {readonly chance: number; readonly colour: Vector}

export class Dome implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly sectors: readonly SkyStroke[][] = Array.makeBy(SECTORS, () => [])
	private readonly colour: string

	// In GLSL what colour a stroke has: `c.rgb` is its own, `a.y` how high it is.
	constructor(stage: Stage, colour = 'c.rgb') {
		this.gl = stage.gl
		this.stage = stage
		this.colour = colour
	}

	put(stroke: SkyStroke) {
		const sector =
			this.sectors[Math.floor(((stroke.x + WIDE) / (2 * WIDE)) * SECTORS)] ??
			this.sectors[stroke.x < 0 ? 0 : Number.decrement(SECTORS)]
		if (Predicate.isNotUndefined(sector)) sector[sector.length] = stroke
	}

	// Every sector's strokes on the chip.
	private lay() {
		const strokes = Array.flatMap(this.sectors, sector => Array.sortWith(sector, stroke => stroke.layer, Order.Number))
		const places = new Float32Array(strokes.length * 6)
		const colours = new Uint8Array(places.buffer)
		Array.forEach(strokes, (stroke, n) => {
			const [r, g, b] = stroke.colour
			places.set([stroke.x, stroke.y, stroke.angle, stroke.long, stroke.wide], n * 6)
			colours.set([r * 255, g * 255, b * 255, stroke.layer * 64 + Math.floor(stroke.chance * 63)], n * 24 + 20)
		})
		const corners = this.stage.buffer(new Float32Array(Array.flatMap(HAIRS, n => [n, 0, 0, n, 1, 0, n, 0, 1, n, 1, 1])))
		const triangles = this.stage.triangles(
			new Uint16Array(Array.flatMap(HAIRS, n => Array.map([0, 1, 2, 1, 3, 2], corner => n * 4 + corner)))
		)
		const laid = this.stage.buffer(places)
		const type = this.gl.UNSIGNED_BYTE
		return pipe(
			this.sectors,
			Array.map(sector => sector.length),
			Array.dropRight(1),
			Array.scan(0, Number.sum),
			Array.map(from =>
				this.stage.layout(
					[
						[corners, [{at: 0, size: 3}]],
						[
							laid,
							[
								{at: 1, each: true, offset: from * 24, size: 4, stride: 24},
								{at: 2, each: true, offset: from * 24 + 16, size: 1, stride: 24},
								{at: 3, each: true, isUnit: true, offset: from * 24 + 20, size: 4, stride: 24, type}
							]
						]
					],
					Option.some(triangles)
				)
			)
		)
	}

	dress(skin: Skin) {
		const layouts = this.lay()
		const program = skin.program(
			`layout(location = 0) in vec3 hair;
layout(location = 1) in vec4 a;
layout(location = 2) in float w;
layout(location = 3) in vec4 c;
out vec3 v;
void main() {
	float t = floor(c.a * 255.0 + 0.5), layer = floor(t / 64.0), r = fract(t / 64.0) * 64.0;
	float e0 = h1(r * 3.1 + hair.x), e1 = h1(r * 5.3 + hair.x + 7.0), x = hair.z > 0.5 ? 0.62 + 0.55 * e1 : -0.62 - 0.40 * e0, y = (hair.x + hair.y) / 4.0 * 2.0 - 1.0;
	x += (hair.y - 0.5) * 0.22;
	y += 0.16 * x * x * (h1(r) - 0.5);
	vec2 q = vec2(x * a.w, y * w), p = mat2(cos(a.z), sin(a.z), -sin(a.z), cos(a.z)) * q;
	float ce = cos(a.y), se = sin(a.y), ca = cos(a.x), sa = sin(a.x);
	vec3 far = vec3(sa * ce, se, -ca * ce) + vec3(ca, 0.0, sa) * p.x + vec3(-sa * se, ce, ca * se) * p.y;
	v = ${this.colour};
	vec4 g = VP * vec4(far, 0.0);
	gl_Position = g.w < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(g.xy / g.w, 0.9999 - layer * 0.00002, 1.0);
}
// no depth of its own: a later stroke always lies on an earlier one, whatever the camera does`,
			`in mediump vec3 v;
out mediump vec4 o;
void main() {
	o = vec4(v, 1.0);
}`,
			{layout: layouts[0]}
		)
		return {
			draw: (_, camera) => {
				program.use()
				Array.forEach(layouts, (layout, n) => {
					const middle = ((n + 0.5) / SECTORS) * 2 * WIDE - WIDE
					const count = this.sectors[n]?.length ?? 0
					if (count > 0 && Math.abs(middle - camera.yaw) <= camera.half + WIDE / SECTORS + 0.12) {
						this.gl.bindVertexArray(layout)
						this.gl.drawElementsInstanced(this.gl.TRIANGLES, 24, this.gl.UNSIGNED_SHORT, 0, count)
					}
				})
			},
			isClear: false
		} satisfies Drawn
	}
}
