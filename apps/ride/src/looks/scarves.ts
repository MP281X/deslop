// Cloth: two tails of a scarf for each rider, lying along the way their neck flew or spread as wings, and the ribbons between friends. Written every frame.
import {Array, Number, Option, pipe} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import type {Figure} from '#game/figure.ts'
import {TICKS} from '#game/world.ts'
import {SCARVES, STONE_SCARVES} from '#rig/colours.ts'
import {add, clamp, cross, normal, scale, sub} from '#rig/space.ts'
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

function mixed(from: Vector, to: Vector, share: number) {
	return add(scale(from, 1 - share), to, share)
}

export class Scarves implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly cloth = new Float32Array(STRIPS.length * NODES.length * 2 * SIZE)
	private readonly corners: WebGLBuffer
	private readonly layout: WebGLVertexArrayObject
	private readonly sides: Vector[] = []
	private readonly points: Vector[] = Array.map(NODES, () => [0, 0, 0] satisfies Vector)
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
		this.corners = stage.slate(this.cloth)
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
			this.points[node] = [
				near.x +
					(far.x - near.x) * share +
					Math.sin(along * 1.35 - beat) * wave * 0.8 +
					(tail === 1 ? 0.2 : -0.12) * Number.min(1, along),
				near.y +
					(far.y - near.y) * share +
					Math.cos(along * 1.1 - beat * 0.9 + tail) * wave +
					u * 0.5 -
					(tail === 1 ? 0.35 : 0) * u,
				origin - near.s - (far.s - near.s) * share + (isNew ? along : 0)
			]
		}
		return long
	}

	private point(node: number) {
		return this.points[clamp(node, 0, SEGMENTS)] ?? [0, 0, 0]
	}

	private along(node: number) {
		return normal(sub(this.point(Number.increment(node)), this.point(Number.decrement(node))))
	}

	// Two corners: one piece of cloth across, reaching `side` to both sides of its point.
	private put(strip: number, node: number, along: Vector, side: Vector, long: number) {
		const point = this.point(node)
		const face = normal(cross(along, side))
		for (const edge of TAILS) {
			const at = ((strip * NODES.length + node) * 2 + edge) * SIZE
			for (const n of AXES) {
				this.cloth[at + n] = (point[n] ?? 0) + (side[n] ?? 0) * (edge === 1 ? 1 : -1)
				this.cloth[at + 3 + n] = face[n] ?? 0
			}
			this.cloth[at + 6] = (node / SEGMENTS) * long
			this.cloth[at + 7] = edge
		}
	}

	// A scarf's piece turns about its own length. As a wing it lies flat along the rider.
	private weave(figure: Figure, tail: number, node: number, tick: number, along: Vector) {
		const u = node / SEGMENTS
		const turned = 0.35 + Math.sin(u * 4.6 - tick * 0.42 + tail * 2 + figure.seed) * 1.05
		const flat = normal(cross(along, [0.05, 1, 0.1]))
		const up = cross(flat, along)
		const end = u > 0.72 ? 1 - (u - 0.72) * 2.3 : 1
		// Only people wear one.
		const wide = figure.near * figure.person * (tail === 1 ? 0.24 : 0.34) * (0.45 + 0.75 * Number.min(1, u * 3)) * end
		const c = Math.cos(turned) * wide
		const s = Math.sin(turned) * wide
		const side = [flat[0] * c + up[0] * s, flat[1] * c + up[1] * s, flat[2] * c + up[2] * s] satisfies Vector
		return figure.wing > 0.01 ? mixed(side, this.sides[node] ?? side, figure.wing) : side
	}

	// The cape of a rider who glides: each tail is a wing from the neck outwards, held in front and blown up behind.
	private spread(figure: Figure, tail: number, tick: number, origin: number) {
		const neck = neckOf(figure, origin)
		const right = normal([figure.matrix[0], figure.matrix[1], figure.matrix[2]])
		const back = normal([figure.matrix[6], figure.matrix[7], figure.matrix[8]])
		const up = cross(back, right)
		const lying = add(back, up, 0.35)
		for (const node of NODES) {
			const u = node / SEGMENTS
			const deep = figure.near * (0.95 - 0.6 * u * u)
			const beat = Math.sin(tick * 0.9 + figure.seed + tail * 2 - u * 5) * 0.13 * u
			const out = (tail === 1 ? u : -u) * SPAN * figure.near
			const at = add(add(neck, right, out), up, Math.sin(u * 2.4) * 0.75 + beat)
			this.points[node] = mixed(this.point(node), add(at, back, deep + u * u * 1.3), figure.wing)
			this.sides[node] = scale(lying, deep)
		}
	}

	// The ribbon that holds this rider, from its owner's neck: slack between two who are close, tight when it pulls. It turns its broad side to you.
	private tie(figure: Figure, strip: number, tick: number, camera: Camera) {
		const start = neckOf(figure.knot, camera.origin)
		const reach = sub(neckOf(figure, camera.origin), start)
		const long = Math.hypot(...reach) * figure.hang
		const slack = clamp(1 - long / 20, 0, 1) * 1.8
		for (const node of NODES) {
			const u = node / SEGMENTS
			const loose = Math.sin(u * Math.PI)
			this.points[node] = [
				start[0] + reach[0] * u * figure.hang + Math.sin(u * 9 - tick * 0.8) * 0.3 * loose,
				start[1] + reach[1] * u * figure.hang + (Math.sin(u * 7 - tick * 0.6) * 0.35 - slack) * loose,
				start[2] + reach[2] * u * figure.hang
			]
		}
		for (const node of NODES) {
			const seen = sub(camera.eye, this.point(node))
			const away = Math.hypot(...seen)
			const along = this.along(node)
			const wide = Number.max(0.06, away * 0.0022) * clamp((away - 3) / 5, 0, 1)
			this.put(strip, node, along, scale(normal(cross(along, seen)), wide), long)
		}
	}

	// Says how many strips there are.
	private weaveAll(figures: readonly Figure[], tick: number, camera: Camera) {
		const drawn = {strips: 8}
		for (const figure of figures) {
			this.heat[figure.place] = figure.rider.heat
			// Wings and ribbons of the computer's riders are stone too.
			const colour = mixed(STONE_SCARVES[figure.place] ?? [1, 1, 1], SCARVES[figure.place] ?? [1, 1, 1], figure.person)
			this.scarves.set(colour, figure.place * 3)
			for (const tail of TAILS) {
				const long = this.hang(figure, tail, tick, camera.origin)
				if (figure.wing > 0.01) this.spread(figure, tail, tick, camera.origin)
				for (const node of NODES) {
					const along = this.along(node)
					this.put(figure.place * 2 + tail, node, along, this.weave(figure, tail, node, tick, along), long)
				}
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
				this.stage.rewrite(this.corners, this.cloth, strips * NODES.length * 2 * SIZE)
				program.threes('pal', this.scarves)
				program.ones('heat', this.heat)
				this.gl.bindVertexArray(this.layout)
				this.gl.drawElements(this.gl.TRIANGLES, strips * SEGMENTS * 6, this.gl.UNSIGNED_SHORT, 0)
			},
			isClear: false
		} satisfies Drawn
	}
}
