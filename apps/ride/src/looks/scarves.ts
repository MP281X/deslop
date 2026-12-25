// Scarves: two tails of cloth for each rider, lying along the way their neck flew. Written every frame.
import {Array, Number, Option, pipe} from 'effect'

import type {Drawn, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Stage} from './stage.ts'

import type {Figure} from '#game/figure.ts'
import {TICKS} from '#game/world.ts'
import {CLOTHES} from '#rig/colours.ts'
import {clamp, cross, normal, sub} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'

const SEGMENTS = 18
// The numbers a corner has: place, side, how far along the cloth and across it.
const SIZE = 8
const TAILS = [0, 1]
const NODES = Array.range(0, SEGMENTS)
// Two for each rider.
const STRIPS = Array.range(0, 7)

// Where in its trail the neck was at this time, no earlier than `from`.
function when(figure: Figure, from: number, time: number) {
	const step = {neck: from}
	while (step.neck < figure.necks() - 2 && (figure.neck(Number.increment(step.neck))?.time ?? 0) > time) {
		step.neck += 1
	}
	return step.neck
}

export class Scarves implements Thing {
	private readonly gl: WebGL2RenderingContext
	private readonly stage: Stage
	private readonly cloth = new Float32Array(CLOTHES.length * 2 * NODES.length * 2 * SIZE)
	private readonly corners: WebGLBuffer
	private readonly layout: WebGLVertexArrayObject
	private readonly points: Vector[] = Array.map(NODES, () => [0, 0, 0] satisfies Vector)
	private readonly scarves = new Float32Array(CLOTHES.length * 3)
	private readonly heat = new Float32Array(CLOTHES.length)

	constructor(stage: Stage) {
		const triangles = Array.flatMap(STRIPS, strip =>
			pipe(
				NODES,
				Array.dropRight(1),
				Array.flatMap(node => Array.map([0, 1, 2, 1, 3, 2], corner => (strip * NODES.length + node) * 2 + corner))
			)
		)
		Array.forEach(CLOTHES, (clothes, n) => {
			this.scarves.set(clothes.subarray(33, 36), n * 3)
		})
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

	// One piece of cloth across, turning about its own length.
	private weave(figure: Figure, tail: number, node: number, tick: number, long: number) {
		const u = node / SEGMENTS
		const [x, y, z] = this.point(node)
		const along = normal(sub(this.point(Number.increment(node)), this.point(Number.decrement(node))))
		const turned = 0.35 + Math.sin(u * 4.6 - tick * 0.42 + tail * 2 + figure.seed) * 1.05
		const flat = normal(cross(along, [0.05, 1, 0.1]))
		const up = cross(flat, along)
		const c = Math.cos(turned)
		const s = Math.sin(turned)
		const side = normal([flat[0] * c + up[0] * s, flat[1] * c + up[1] * s, flat[2] * c + up[2] * s])
		const [nx, ny, nz] = cross(along, side)
		const end = u > 0.72 ? 1 - (u - 0.72) * 2.3 : 1
		const wide = figure.near * (tail === 1 ? 0.24 : 0.34) * (0.45 + 0.75 * Number.min(1, u * 3)) * end
		const at = ((figure.place * 2 + tail) * NODES.length + node) * 2 * SIZE
		for (const edge of TAILS) {
			const w = edge === 1 ? wide : -wide
			this.cloth.set([x + side[0] * w, y + side[1] * w, z + side[2] * w, nx, ny, nz, u * long, edge], at + edge * SIZE)
		}
	}

	private weaveAll(figures: readonly Figure[], tick: number, origin: number) {
		for (const figure of figures) {
			this.heat[figure.place] = figure.rider.heat
			for (const tail of TAILS) {
				const long = this.hang(figure, tail, tick, origin)
				for (const node of NODES) this.weave(figure, tail, node, tick, long)
			}
		}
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
	who = gl_VertexID / ${NODES.length * 4};
	gl_Position = VP * vec4(a, 1.0);
}`,
			`in vec3 nn, w;
in vec2 u;
in float d;
flat in int who;
uniform vec3 pal[4];
uniform float heat[4];
out vec4 o;
void main() {
	o = vec4(seen(cloth(Cloth(pal[who], normalize(nn) * (gl_FrontFacing ? 1.0 : -1.0), w, u.x, u.y, heat[who], d, who, gl_FrontFacing)), w, d), 1.0);
}`,
			{layout: this.layout}
		)
		return {
			draw: (world, camera) => {
				this.weaveAll(world.figures, Math.floor(world.time * TICKS), camera.origin)
				program.use()
				this.stage.rewrite(this.corners, this.cloth, this.cloth.length)
				program.threes('pal', this.scarves)
				program.ones('heat', this.heat)
				this.gl.bindVertexArray(this.layout)
				this.gl.drawElements(this.gl.TRIANGLES, world.figures.length * 2 * SEGMENTS * 6, this.gl.UNSIGNED_SHORT, 0)
			},
			isClear: false
		} satisfies Drawn
	}
}
