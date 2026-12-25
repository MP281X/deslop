// Cloth: two tails of a scarf for each rider, lying along the way their neck flew or spread as wings, and the ribbons between friends. Written every frame.
import {Array, Number, Option, pipe} from 'effect'

import {Fours} from './fours.ts'
import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import type {Figure} from '#game/figure.ts'
import {TICKS} from '#game/world.ts'
import {SCARVES, dyeOf} from '#rig/colours.ts'
import {clamp, cross, length, mix, normal, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

const SEGMENTS = 18
// The numbers a corner has: place, side, how far along the cloth and across it.
const SIZE = 8
const TAILS = [0, 1]
const AXES = [0, 1, 2]
const NODES = Array.range(0, SEGMENTS)
// Two for each rider, then a ribbon for each.
const STRIPS = Array.range(0, 11)
// How far a wing reaches, in metres.
const SPAN = 3.4

// Where in its trail the neck was at this time, no earlier than `from`.
function when(figure: Figure, from: number, time: number) {
	const step = {neck: from}
	while (step.neck < figure.necks() - 2 && (figure.neck(Number.increment(step.neck))?.time ?? 0) > time) {
		step.neck += 1
	}
	return step.neck
}

function neckOf(figure: Figure, origin: number) {
	const neck = figure.neck(0) ?? figure.rider
	return [neck.x, neck.y, origin - neck.s] satisfies Vector
}

export class Scarves implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly cloth = new Fours((STRIPS.length * NODES.length * SIZE) / 2)
	private readonly corners: WebGLBuffer
	private readonly layout: WebGLVertexArrayObject
	// Where each piece of the strip at hand is, with one more at both ends, and how far it reaches to its sides.
	private readonly points = new Float64Array((NODES.length + 2) * 3)
	private readonly sides = new Float64Array((NODES.length + 2) * 3)
	private readonly way: [x: number, y: number, z: number] = [0, 0, 0]
	// By rider, then by ribbon. A ribbon has its owner's colour and never burns.
	private readonly scarves = new Float32Array(SCARVES.length * 6)
	private readonly heat = new Float32Array(SCARVES.length * 2)

	constructor(stage: Stage) {
		const triangles = Array.flatMap(STRIPS, strip =>
			pipe(
				NODES,
				Array.dropRight(1),
				Array.flatMap(node => Array.map([0, 1, 2, 1, 3, 2], corner => (strip * NODES.length + node) * 2 + corner))
			)
		)
		this.gl = stage.gl
		this.stage = stage
		this.corners = stage.slate(this.cloth.list)
		this.layout = stage.layout(
			[
				[
					this.corners,
					[
						{at: 0, size: 3, stride: SIZE * 4},
						{at: 1, offset: 12, size: 3, stride: SIZE * 4},
						{at: 2, offset: 24, size: 2, stride: SIZE * 4}
					]
				]
			],
			Option.some(stage.triangles(new Uint16Array(triangles)))
		)
	}

	// Where the cloth hangs: the neck's way through the air a moment ago, with waves in it.
	private hang(figure: Figure, tail: number, tick: number, origin: number) {
		const speed = figure.rider.speed()
		const long = (1.6 + speed * 0.062) * (tail === 1 ? 0.74 : 1)
		const lag = long / Number.max(speed, 14)
		const isNew = figure.necks() < 3
		const beat = tick * 0.95 + figure.seed + tail * 2.3
		const step = {neck: 0}
		for (const node of NODES) {
			const u = node / SEGMENTS
			const time = figure.clock - u * lag
			step.neck = when(figure, step.neck, time)
			const near = figure.neck(step.neck) ?? {s: 0, time: 0, x: 0, y: 0}
			const far = figure.neck(Number.increment(step.neck)) ?? near
			const share = near.time > far.time ? clamp((near.time - time) / (near.time - far.time), 0, 3) : 0
			const along = u * long
			const wave = Number.min(0.62, along * 0.13) * (0.55 + 14 / (speed + 14))
			const at = Number.increment(node) * 3
			this.points[at] =
				near.x +
				(far.x - near.x) * share +
				Math.sin(along * 1.35 - beat) * wave * 0.8 +
				(tail === 1 ? 0.2 : -0.12) * Number.min(1, along)
			this.points[Number.increment(at)] =
				near.y +
				(far.y - near.y) * share +
				Math.cos(along * 1.1 - beat * 0.9 + tail) * wave +
				u * 0.5 -
				(tail === 1 ? 0.35 : 0) * u
			this.points[at + 2] = origin - near.s - (far.s - near.s) * share + (isNew ? along : 0)
		}
		this.close()
		return long
	}

	// The first and the last point once more, so every one has a neighbour on both sides.
	private close() {
		this.points.copyWithin(0, 3, 6)
		this.points.copyWithin(NODES.length * 3 + 3, NODES.length * 3, NODES.length * 3 + 3)
	}

	// Which way the cloth goes at a point: from the one before it to the one after it.
	private aim(at: number) {
		const x = (this.points[at + 3] ?? 0) - (this.points[at - 3] ?? 0)
		const y = (this.points[at + 4] ?? 0) - (this.points[at - 2] ?? 0)
		const z = (this.points[at + 5] ?? 0) - (this.points[Number.decrement(at)] ?? 0)
		const one = 1 / Number.max(length(x, y, z), 1e-12)
		this.way[0] = x * one
		this.way[1] = y * one
		this.way[2] = z * one
	}

	// Two corners: one piece of cloth across, reaching to both sides of its point.
	private put(strip: number, node: number, long: number) {
		const p = Number.increment(node) * 3
		const sx = this.sides[p] ?? 0
		const sy = this.sides[Number.increment(p)] ?? 0
		const sz = this.sides[p + 2] ?? 0
		const nx = this.way[1] * sz - this.way[2] * sy
		const ny = this.way[2] * sx - this.way[0] * sz
		const nz = this.way[0] * sy - this.way[1] * sx
		const one = 1 / Number.max(length(nx, ny, nz), 1e-12)
		for (const edge of TAILS) {
			const at = ((strip * NODES.length + node) * 2 + edge) * SIZE
			const to = edge === 1 ? 1 : -1
			this.cloth.put(
				at,
				(this.points[p] ?? 0) + sx * to,
				(this.points[Number.increment(p)] ?? 0) + sy * to,
				(this.points[p + 2] ?? 0) + sz * to,
				nx * one
			)
			this.cloth.put(at + 4, ny * one, nz * one, (node / SEGMENTS) * long, edge)
		}
	}

	// Where nobody looks, a strip is a single point.
	private drop(strip: number) {
		for (const node of NODES) {
			for (const edge of TAILS) this.cloth.put(((strip * NODES.length + node) * 2 + edge) * SIZE, 0, 0, 0, 0)
		}
	}

	// A scarf's piece turns about its own length. As a wing it lies flat along the rider.
	private weave(figure: Figure, tail: number, node: number, tick: number, wing: number) {
		const u = node / SEGMENTS
		const p = Number.increment(node) * 3
		this.aim(p)
		// Level and upright, both across it.
		const fx = this.way[1] * 0.1 - this.way[2]
		const fy = this.way[2] * 0.05 - this.way[0] * 0.1
		const fz = this.way[0] - this.way[1] * 0.05
		const ux = fy * this.way[2] - fz * this.way[1]
		const uy = fz * this.way[0] - fx * this.way[2]
		const uz = fx * this.way[1] - fy * this.way[0]
		const turned = 0.35 + Math.sin(u * 4.6 - tick * 0.42 + tail * 2 + figure.seed) * 1.05
		const end = u > 0.72 ? 1 - (u - 0.72) * 2.3 : 1
		// Only people wear one.
		const wide = figure.near * figure.person * (tail === 1 ? 0.24 : 0.34) * (0.45 + 0.75 * Number.min(1, u * 3)) * end
		const share = ((1 - wing) * wide) / Number.max(length(fx, fy, fz), 1e-12)
		const c = Math.cos(turned) * share
		const s = Math.sin(turned) * share
		this.sides[p] = fx * c + ux * s + (this.sides[p] ?? 0) * wing
		this.sides[Number.increment(p)] = fy * c + uy * s + (this.sides[Number.increment(p)] ?? 0) * wing
		this.sides[p + 2] = fz * c + uz * s + (this.sides[p + 2] ?? 0) * wing
	}

	// The cape of a rider who glides: each tail is a wing from the neck outwards, held in front and blown up behind.
	private spread(figure: Figure, tail: number, tick: number, origin: number) {
		const neck = neckOf(figure, origin)
		const right = normal([figure.matrix[0], figure.matrix[1], figure.matrix[2]])
		const back = normal([figure.matrix[6], figure.matrix[7], figure.matrix[8]])
		const up = cross(back, right)
		for (const node of NODES) {
			const u = node / SEGMENTS
			const deep = figure.near * (0.95 - 0.6 * u * u)
			const beat = Math.sin(tick * 0.9 + figure.seed + tail * 2 - u * 5) * 0.13 * u
			const out = (tail === 1 ? u : -u) * SPAN * figure.near
			const high = Math.sin(u * 2.4) * 0.75 + beat
			for (const n of AXES) {
				const at = Number.increment(node) * 3 + n
				const b = back[n] ?? 0
				const v = up[n] ?? 0
				const spot = (neck[n] ?? 0) + (right[n] ?? 0) * out + v * high + b * (deep + u * u * 1.3)
				this.points[at] = mix(this.points[at] ?? 0, spot, figure.wing)
				this.sides[at] = (b + v * 0.35) * deep
			}
		}
		this.close()
	}

	// The ribbon that holds this rider, from its owner's neck: slack between two who are close, tight when it pulls. It turns its broad side to you.
	private tie(figure: Figure, strip: number, tick: number, camera: Camera) {
		const start = neckOf(figure.knot, camera.origin)
		const reach = sub(neckOf(figure, camera.origin), start)
		const long = length(reach[0], reach[1], reach[2]) * figure.hang
		const slack = clamp(1 - long / 20, 0, 1) * 1.8
		for (const node of NODES) {
			const u = node / SEGMENTS
			const loose = Math.sin(u * Math.PI)
			const p = Number.increment(node) * 3
			this.points[p] = start[0] + reach[0] * u * figure.hang + Math.sin(u * 9 - tick * 0.8) * 0.3 * loose
			this.points[Number.increment(p)] =
				start[1] + reach[1] * u * figure.hang + (Math.sin(u * 7 - tick * 0.6) * 0.35 - slack) * loose
			this.points[p + 2] = start[2] + reach[2] * u * figure.hang
		}
		this.close()
		for (const node of NODES) {
			const p = Number.increment(node) * 3
			const x = camera.eye[0] - (this.points[p] ?? 0)
			const y = camera.eye[1] - (this.points[Number.increment(p)] ?? 0)
			const z = camera.eye[2] - (this.points[p + 2] ?? 0)
			this.aim(p)
			const sx = this.way[1] * z - this.way[2] * y
			const sy = this.way[2] * x - this.way[0] * z
			const sz = this.way[0] * y - this.way[1] * x
			const away = length(x, y, z)
			const share =
				(Number.max(0.06, away * 0.0022) * clamp((away - 3) / 5, 0, 1)) / Number.max(length(sx, sy, sz), 1e-12)
			this.sides[p] = sx * share
			this.sides[Number.increment(p)] = sy * share
			this.sides[p + 2] = sz * share
			this.put(strip, node, long)
		}
	}

	private wave(figure: Figure, tail: number, tick: number, origin: number) {
		const long = this.hang(figure, tail, tick, origin)
		const wing = figure.wing > 0.01 ? figure.wing : 0
		if (wing > 0) this.spread(figure, tail, tick, origin)
		for (const node of NODES) {
			this.weave(figure, tail, node, tick, wing)
			this.put(figure.place * 2 + tail, node, long)
		}
	}

	// Says how many strips there are.
	private weaveAll(figures: readonly Figure[], tick: number, camera: Camera) {
		const drawn = {strips: 8}
		for (const figure of figures) {
			this.heat[figure.place] = figure.rider.heat
			for (const n of AXES) this.scarves[figure.place * 3 + n] = dyeOf(figure, n)
			// No cloth reaches farther from its rider than this.
			const isSeen =
				(figure.person > 0 || figure.wing > 0.01) &&
				camera.holds(figure.rider.x, figure.rider.y, camera.origin - figure.rider.s, 14)
			for (const tail of TAILS) {
				if (isSeen) this.wave(figure, tail, tick, camera.origin)
				else this.drop(figure.place * 2 + tail)
			}
			if (figure.hang > 0) {
				this.tie(figure, drawn.strips, tick, camera)
				this.scarves.copyWithin((drawn.strips - 4) * 3, figure.knot.place * 3, figure.knot.place * 3 + 3)
				drawn.strips += 1
			}
		}
		return drawn.strips
	}

	dress(skin: Skin) {
		const program = skin.program(
			`layout(location = 0) in vec3 a;
layout(location = 1) in vec3 n;
layout(location = 2) in vec2 t;
out vec3 nn, w;
out vec2 u;
out float d;
flat out int who;
void main() {
	nn = n;
	w = a;
	u = t;
	d = distance(a, eye.xyz);
	int strip = gl_VertexID / ${NODES.length * 2};
	who = strip < 8 ? strip / 2 : strip - 4;
	gl_Position = VP * vec4(a, 1.0);
}`,
			`in vec3 nn, w;
in vec2 u;
in float d;
flat in int who;
uniform vec3 pal[8];
uniform float heat[8];
out vec4 o;
void main() {
	// A ribbon is one bright line, wherever the sun stands.
	bool lit = who > 3;
	vec3 n = lit ? SUN : normalize(nn) * (gl_FrontFacing ? 1.0 : -1.0);
	o = vec4(seen(cloth(Cloth(pal[who], n, w, u.x, u.y, heat[who], d, who, lit || gl_FrontFacing)), w, d), 1.0);
}`,
			{layout: this.layout}
		)
		return {
			draw: (world, camera) => {
				const strips = this.weaveAll(world.figures, Math.floor(world.time * TICKS), camera)
				program.use()
				this.stage.rewrite(this.corners, this.cloth.list, strips * NODES.length * 2 * SIZE)
				program.threes('pal', this.scarves)
				program.ones('heat', this.heat)
				this.gl.bindVertexArray(this.layout)
				this.gl.drawElements(this.gl.TRIANGLES, strips * SEGMENTS * 6, this.gl.UNSIGNED_SHORT, 0)
			},
			isClear: false
		} satisfies Drawn
	}
}
