// Strokes on the sky, each a real shape with one colour. Laid once, never redrawn, so they are as sharp as the screen and stand still.
import {Array, Number, Option, Order, Predicate} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {InputOptions, Stage} from './stage.ts'

import {add, clamp, length, scale, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

// Drawn in tiles, only those one sees: so many round the horizon and up.
const ROUND = 20
const UP = 8
// Half its width in radians, and where its strokes begin and end.
export const WIDE = 2.5
export const LOW = -0.12
export const HIGH = 1.5
// A stroke is four hairs of its own length.
const HAIRS = Array.range(0, 3)

// Where a stroke lies: x round to the right and y up, in radians, the highest layer of 0 to 5 on top.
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

// Where on the ball of the sky a stroke lies.
function spot(stroke: SkyPlace) {
	const flat = Math.cos(stroke.y)
	return [Math.sin(stroke.x) * flat, Math.sin(stroke.y), -Math.cos(stroke.x) * flat] satisfies Vector
}

export class Dome implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly tiles: readonly SkyStroke[][] = Array.makeBy(ROUND * UP, () => [])
	private readonly colour: string

	// In GLSL what colour a stroke has: `c.rgb` is its own, `a.y` how high it is.
	constructor(stage: Stage, colour = 'c.rgb') {
		this.gl = stage.gl
		this.stage = stage
		this.colour = colour
	}

	put(stroke: SkyStroke) {
		const round = clamp(Math.floor(((stroke.x + WIDE) / (2 * WIDE)) * ROUND), 0, Number.decrement(ROUND))
		const up = clamp(Math.floor(((stroke.y - LOW) / (HIGH - LOW)) * UP), 0, Number.decrement(UP))
		const tile = this.tiles[round * UP + up]
		if (Predicate.isNotUndefined(tile)) tile[tile.length] = stroke
	}

	// Every tile's strokes on the chip, and how a program reads them.
	private lay() {
		const strokes = Array.flatMap(this.tiles, tile => Array.sortWith(tile, stroke => stroke.layer, Order.Number))
		const places = new Float32Array(strokes.length * 7)
		const colours = new Uint8Array(places.buffer)
		Array.forEach(strokes, (stroke, n) => {
			const [r, g, b] = stroke.colour
			places.set([stroke.x, stroke.y, stroke.angle, stroke.long, stroke.wide, stroke.layer], n * 7)
			colours.set([r * 255, g * 255, b * 255, Math.floor(stroke.chance * 63)], n * 28 + 24)
		})
		const corners = this.stage.buffer(new Float32Array(Array.flatMap(HAIRS, n => [n, 0, 0, n, 1, 0, n, 0, 1, n, 1, 1])))
		const triangles = this.stage.triangles(
			new Uint16Array(Array.flatMap(HAIRS, n => Array.map([0, 1, 2, 1, 3, 2], corner => n * 4 + corner)))
		)
		const buffer = this.stage.buffer(places)
		const inputs: readonly InputOptions[] = [
			{at: 1, each: true, size: 4, stride: 28},
			{at: 2, each: true, offset: 16, size: 2, stride: 28},
			{at: 3, each: true, isUnit: true, offset: 24, size: 4, stride: 28, type: this.gl.UNSIGNED_BYTE}
		]
		const layout = this.stage.layout(
			[
				[corners, [{at: 0, size: 3}]],
				[buffer, inputs]
			],
			Option.some(triangles)
		)
		const none: Vector = [0, 0, 0]
		const [, tiles] = Array.mapAccum(this.tiles, 0, (from, tile) => {
			const sum = Array.reduce(tile, none, (all, stroke) => add(all, spot(stroke)))
			const middle = scale(sum, 1 / Number.max(1, tile.length))
			// The ball around them.
			const reach = Array.reduce(tile, 0, (most, stroke) =>
				Number.max(most, length(...sub(spot(stroke), middle)) + stroke.long * 1.2 + stroke.wide * 1.5)
			)
			return [from + tile.length, {count: tile.length, from, middle, reach}]
		})
		return {inputs, layout, places: buffer, tiles: Array.filter(tiles, tile => tile.count > 0)}
	}

	dress(skin: Skin) {
		const laid = this.lay()
		const program = skin.program(
			`layout(location = 0) in vec3 hair;
layout(location = 1) in vec4 a;
layout(location = 2) in vec2 b;
layout(location = 3) in vec4 c;
out vec3 v;
void main() {
	float r = floor(c.a * 255.0 + 0.5);
	float e0 = h1(r * 3.1 + hair.x), e1 = h1(r * 5.3 + hair.x + 7.0), x = hair.z > 0.5 ? 0.62 + 0.55 * e1 : -0.62 - 0.40 * e0, y = (hair.x + hair.y) / 4.0 * 2.0 - 1.0;
	x += (hair.y - 0.5) * 0.22;
	y += 0.16 * x * x * (h1(r) - 0.5);
	vec2 q = vec2(x * a.w, y * b.x), p = mat2(cos(a.z), sin(a.z), -sin(a.z), cos(a.z)) * q;
	float ce = cos(a.y), se = sin(a.y), ca = cos(a.x), sa = sin(a.x);
	vec3 far = vec3(sa * ce, se, -ca * ce) + vec3(ca, 0.0, sa) * p.x + vec3(-sa * se, ce, ca * se) * p.y;
	v = ${this.colour};
	vec4 g = VP * vec4(far, 0.0);
	gl_Position = g.w < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(g.xy / g.w, 0.9999 - b.y * 0.00002, 1.0);
}
// no depth of its own: a later stroke always lies on an earlier one, whatever the camera does`,
			`in mediump vec3 v;
out mediump vec4 o;
void main() {
	o = vec4(v, 1.0);
}`,
			{layout: laid.layout}
		)
		return {
			draw: (_, camera) => {
				program.use()
				this.gl.bindVertexArray(laid.layout)
				for (const tile of laid.tiles) {
					if (camera.looks(tile.middle[0], tile.middle[1], tile.middle[2], tile.reach)) {
						this.stage.skip(laid.places, laid.inputs, tile.from)
						this.gl.drawElementsInstanced(this.gl.TRIANGLES, 24, this.gl.UNSIGNED_SHORT, 0, tile.count)
					}
				}
			},
			isClear: false
		} satisfies Drawn
	}
}
