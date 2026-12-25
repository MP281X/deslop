// A huge painted sky: some thirty thousand strokes on a dome, each a real shape with one colour. Laid once, never redrawn, so it is as sharp as the screen and stands still.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import {COMMON} from './paint.ts'
import type {Stage} from './stage.ts'

import {Dice} from '#game/dice.ts'
import {mix, smooth} from '#rig/space.ts'

// The clouds are laid three times: size of a stroke, and how near a cloud's edge it must be.
const LAYERS: readonly Layer[] = [
	{edge: 9, layer: 0, size: 0.06},
	{edge: 0.2, layer: 1, size: 0.034},
	{edge: 0.09, layer: 2, size: 0.0175}
]
// The dome in radians: half its width, and its lowest stroke; the highest is at 1.5. It is drawn in sectors, only those one sees.
const WIDE = 2.5
const LOW = -0.12
const SECTORS = 14
// The middle of the great swirl.
const SWIRL_X = 0.1
const SWIRL_Y = 0.52
const OCTAVES = [0.5, 0.25, 0.125, 0.0625, 0.03125]
const COLOURS = [
	[0.17, 0.34, 0.74],
	[0.25, 0.45, 0.85],
	[0.34, 0.56, 0.94],
	[0.56, 0.75, 0.98],
	[0.99, 0.87, 0.74],
	[1, 0.95, 0.84],
	[1, 0.81, 0.68],
	[0.8, 0.72, 0.87],
	[0.58, 0.58, 0.81],
	[0.41, 0.45, 0.71],
	[0.36, 0.58, 0.62],
	[0.28, 0.49, 0.5],
	[0.45, 0.66, 0.66]
]
type Layer = {readonly edge: number; readonly layer: number; readonly size: number}

export type Stroke = {
	readonly angle: number
	readonly chance: number
	readonly colour: number
	readonly layer: number
	readonly long: number
	readonly wide: number
	readonly x: number
	readonly y: number
}

function part(n: number) {
	return n - Math.floor(n)
}

function grain(x: number, y: number) {
	const a = part(x * 0.1031)
	const b = part(y * 0.1031)
	const d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33)
	return part((a + b + d * 2) * (a + d))
}

function cloudy(x: number, y: number) {
	const i = Math.floor(x)
	const j = Math.floor(y)
	const f = smooth(0, 1, x - i)
	const g = smooth(0, 1, y - j)
	const a = grain(i, j)
	const b = grain(Number.increment(i), j)
	const c = grain(i, Number.increment(j))
	const d = grain(Number.increment(i), Number.increment(j))
	return a + (b - a) * f + (c - a) * g + (a - b - c + d) * f * g
}

function clouds(x: number, y: number) {
	const at = {sum: 0, x, y}
	for (const weight of OCTAVES) {
		at.sum += weight * cloudy(at.x, at.y)
		const next = 1.6 * at.x + 1.2 * at.y + 7.1
		at.y = -1.2 * at.x + 1.6 * at.y + 7.1
		at.x = next
	}
	return at.sum
}

function ragged(x: number, y: number) {
	return 1 - 2 * Math.abs(cloudy(x, y) - 0.5)
}

// Above 0 there is a cloud.
function cloud(x: number, y: number) {
	const dx = x - SWIRL_X
	const dy = (y - SWIRL_Y) * 1.25
	const away = Math.hypot(dx, dy)
	const angle = Math.atan2(dy, dx)
	const turned = angle + 3.1 * Math.exp(-away * 1.5)
	const u = Math.cos(turned) * away
	const v = Math.sin(turned) * away
	const wx = clouds(u * 3 + 3, v * 3 + 3) - 0.5
	const wy = clouds(u * 3 + 20, v * 3 + 20) - 0.5
	return (
		clouds(u * 3.4 + wx * 1.5 + 11, v * 3.8 + wy * 1.5 + 11) +
		Math.sin(away * 17 - angle + wx * 5) * 0.085 +
		ragged(u * 11 + wx * 5, v * 11 + wy * 5) * 0.085 +
		ragged(u * 25 + wx * 7, v * 25 + wy * 7) * 0.04 +
		smooth(0.34, 0.02, y) * 0.13 -
		0.6 -
		smooth(0.28, 0.06, away) * 0.16
	)
}

function colourOf(x: number, y: number, inside: number, chance: number) {
	const high = y + (chance - 0.5) * 0.09
	if (inside < 0) return Array.countBy([0.56, 0.36, 0.2, 0.09], step => high <= step)
	const light = (inside - cloud(x + 0.03, y + 0.024)) * 7 + (chance - 0.5) * 0.2 - inside * 1.1
	return 5 + Array.countBy([0.34, 0.1, -0.16, -0.45], step => light <= step)
}

// The far mountains' edge.
function ridge(x: number) {
	return 0.035 + 0.05 * clouds(x * 3 + 40, 1) + 0.03 * cloudy(x * 9, 4)
}

class Laying {
	private readonly dice = new Dice(4242)
	private readonly sectors: readonly Stroke[][] = Array.makeBy(SECTORS, () => [])

	private put(stroke: Omit<Stroke, 'chance'>) {
		const sector =
			this.sectors[Math.floor(((stroke.x + WIDE) / (2 * WIDE)) * SECTORS)] ??
			this.sectors[stroke.x < 0 ? 0 : Number.decrement(SECTORS)]
		if (Predicate.isNotUndefined(sector)) sector[sector.length] = {...stroke, chance: this.dice.next()}
	}

	private keeps(inside: number, step: Layer) {
		if (Math.abs(inside) <= step.edge) return true
		if (step.layer === 1 && this.dice.next() < 0.2) return true
		return inside > 0 && this.dice.next() < 0.55
	}

	private sky(step: Layer, x: number, y: number) {
		if (this.dice.next() > Math.cos(Number.max(0, y)) + 0.06) return
		const px = x + (this.dice.next() - 0.5) * step.size * 1.6
		const py = y + (this.dice.next() - 0.5) * step.size * 0.8
		const inside = cloud(px, py)
		if (!this.keeps(inside, step)) return
		const round = Math.atan2(py - SWIRL_Y, px - SWIRL_X) + 1.57 + (cloudy(px * 5 + 9, py * 5) - 0.5) * 1.5
		const angle = mix(round, (this.dice.next() - 0.5) * 0.3, smooth(0.3, 0.05, py))
		const long = step.size * (0.8 + this.dice.next() * 0.5)
		this.put({
			angle,
			colour: colourOf(px, py, inside, this.dice.next()),
			layer: step.layer,
			long,
			wide: step.size * 0.36,
			x: px,
			y: py
		})
	}

	private hillColour(high: number) {
		if (high > -0.012 && this.dice.next() < 0.5) return 12
		return this.dice.next() < 0.55 ? 10 : 11
	}

	private hill(x: number) {
		const top = ridge(x)
		const steep = (ridge(x + 0.02) - top) / 0.02
		const down = {y: top}
		while (down.y > LOW) {
			const px = x + (this.dice.next() - 0.5) * 0.02
			const py = down.y + (this.dice.next() - 0.5) * 0.008
			const angle = steep + (this.dice.next() - 0.5) * 0.35
			const long = 0.026 + this.dice.next() * 0.016
			this.put({angle, colour: this.hillColour(down.y - top), layer: 3, long, wide: 0.0085, x: px, y: py})
			down.y -= 0.017
		}
	}

	// Hands back after every row.
	public *lay() {
		for (const step of LAYERS) {
			const at = {x: -WIDE, y: LOW}
			while (at.y < 1.5) {
				at.x = -WIDE
				while (at.x < WIDE) {
					this.sky(step, at.x, at.y)
					at.x += step.size * 1.15
				}
				at.y += step.size * 0.52
				yield
			}
		}
		const at = {x: -WIDE}
		while (at.x < WIDE) {
			this.hill(at.x)
			at.x += 0.008
		}
		return this.sectors
	}
}

export class Sky {
	private readonly gl: WebGL2RenderingContext
	private readonly program
	private readonly layouts: readonly WebGLVertexArrayObject[]
	private readonly counts: readonly number[]

	public constructor(stage: Stage, sectors: readonly (readonly Stroke[])[]) {
		const strokes = Array.flatMap(sectors, sector => Array.sortWith(sector, stroke => stroke.layer, Order.Number))
		const places = new Float32Array(strokes.length * 6)
		const colours = new Uint8Array(places.buffer)
		Array.forEach(strokes, (stroke, n) => {
			const [r = 0, g = 0, b = 0] = COLOURS[stroke.colour] ?? []
			places.set([stroke.x, stroke.y, stroke.angle, stroke.long, stroke.wide], n * 6)
			colours.set([r * 255, g * 255, b * 255, stroke.layer * 64 + Math.floor(stroke.chance * 63)], n * 24 + 20)
		})
		// A stroke is four hairs of its own length.
		const hairs = Array.range(0, 3)
		const corners = stage.buffer(new Float32Array(Array.flatMap(hairs, n => [n, 0, 0, n, 1, 0, n, 0, 1, n, 1, 1])))
		const triangles = stage.triangles(
			new Uint16Array(Array.flatMap(hairs, n => Array.map([0, 1, 2, 1, 3, 2], corner => n * 4 + corner)))
		)
		const laid = stage.buffer(places)
		this.gl = stage.gl
		this.counts = Array.map(sectors, sector => sector.length)
		this.layouts = pipe(
			this.counts,
			Array.dropRight(1),
			Array.scan(0, Number.sum),
			Array.map(from =>
				stage.layout(
					[
						[corners, [{at: 0, size: 3}]],
						[
							laid,
							[
								{at: 1, each: true, offset: from * 24, size: 4, stride: 24},
								{at: 2, each: true, offset: from * 24 + 16, size: 1, stride: 24},
								{
									at: 3,
									each: true,
									isUnit: true,
									offset: from * 24 + 20,
									size: 4,
									stride: 24,
									type: stage.gl.UNSIGNED_BYTE
								}
							]
						]
					],
					Option.some(triangles)
				)
			)
		)
		this.program = stage.program(
			`${COMMON}
layout(location = 0) in vec3 hair;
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
	v = c.rgb;
	vec4 g = VP * vec4(far, 0.0);
	gl_Position = g.w < 0.05 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(g.xy / g.w, 0.9999 - layer * 0.00002, 1.0);
}
// no depth of its own: a later stroke always lies on an earlier one, whatever the camera does`,
			`precision mediump float;
in vec3 v;
out vec4 o;
void main() {
	o = vec4(v, 1.0);
}`
		)
	}

	public draw(yaw: number, half: number) {
		this.program.use()
		Array.forEach(this.layouts, (layout, n) => {
			const middle = ((n + 0.5) / SECTORS) * 2 * WIDE - WIDE
			if (Math.abs(middle - yaw) <= half + WIDE / SECTORS + 0.12) {
				this.gl.bindVertexArray(layout)
				this.gl.drawElementsInstanced(this.gl.TRIANGLES, 24, this.gl.UNSIGNED_SHORT, 0, this.counts[n] ?? 0)
			}
		})
	}
}

export function* makeSky(stage: Stage) {
	const sectors = yield* new Laying().lay()
	return new Sky(stage, sectors)
}
