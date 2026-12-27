// What the harbour is made with: painted faces, beams, strokes and ropes, and the lists they end up in.
import {Array, Number, Predicate, Schema} from 'effect'

import {Numbers} from './numbers.ts'
import {Dice, OUT, frame, scaled, toward} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import type {PackedSlab} from '#rules/ground.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The straight pieces a rope is made of.
const ROPE_STEPS = 10
const WHOLE: Patch = [0, 0, 1, 1]
// The four long sides of a beam, lit from above.
const SIDES = [
	[0, 1, 1.48],
	[1, 2, 0.76],
	[2, 3, 0.43],
	[3, 0, 0.98]
] as const

// What a face is, for the shader in `#harbour/pier.ts`.
export const KIND = {
	board: 0,
	cloth: 4,
	doorlight: 13,
	foam: 10,
	gilt: 6,
	glint: 12,
	ink: 5,
	lamplight: 7,
	net: 8,
	ring: 15,
	rock: 14,
	rope: 2,
	sail: 9,
	stone: 3,
	streak: 11,
	timber: 1
} as const

export type Quad = readonly [Vec3, Vec3, Vec3, Vec3]
// Left, top, right and bottom on its sheet.
export type Patch = readonly [number, number, number, number]
// How far the wind moves a face, or each of its corners.
export type Sway = number | readonly [number, number, number, number]

export type PaintOptions = {
	readonly kind?: number
	readonly patch?: Patch
	readonly shade?: number
	readonly sway?: Sway
}

export type BeamOptions = {
	readonly height?: number
	readonly kind?: number
	readonly shade?: number
	readonly taper?: number
	readonly upright?: Vec3
	readonly width: number
}

export type StrokeOptions = {
	readonly end?: number
	readonly kind?: number
	readonly radius: number
	readonly shade?: number
	readonly sides?: number
	readonly sway?: Sway
}

export type WorkerKind = typeof WorkerKind.Type
export const WorkerKind = Schema.Literals(['idle', 'smith'])

export type Worker = {readonly at: Vec3; readonly dress: number; readonly kind: WorkerKind; readonly yaw: number}

function squareAt(at: Vec3, u: Vec3, v: Vec3) {
	return [add(add(at, u, -1), v), add(add(at, u), v), add(add(at, u), v, -1), add(add(at, u, -1), v, -1)] satisfies Quad
}

function roundAt(at: Vec3, across: Vec3, over: Vec3, round: {readonly radius: number; readonly sides: number}) {
	return (side: number) => {
		const angle = (side * 2 * Math.PI) / round.sides
		return add(add(at, across, round.radius * Math.cos(angle)), over, round.radius * Math.sin(angle))
	}
}

export class Clay {
	readonly corners = new Numbers()
	readonly dice = new Dice(84_977)
	readonly drawn = new Numbers()
	readonly info = new Numbers()
	readonly places = new Numbers()
	readonly solid = new Numbers()
	// While on, a camera cannot pass what is made, and freight stands in the way of feet.
	private isSolid = true
	lamps: readonly (readonly [number, number, number, number])[] = []
	parts: readonly (readonly [number, number])[] = []
	slabs: readonly PackedSlab[] = []
	workers: readonly Worker[] = []
	private partStart = 0

	// Whatever was made since the last time becomes one mesh.
	finish() {
		if (this.drawn.length > this.partStart) {
			this.parts = [...this.parts, [this.partStart, this.drawn.length - this.partStart]]
		}
		this.partStart = this.drawn.length
	}

	setSolid(options: {readonly isSolid: boolean}) {
		this.isSolid = options.isSolid
	}

	slab(slab: PackedSlab) {
		this.slabs = [...this.slabs, slab]
	}

	lamp(at: Vec3, strength: number) {
		this.lamps = [...this.lamps, [at[0], at[1], at[2], strength]]
	}

	employ(...workers: readonly Worker[]) {
		this.workers = [...this.workers, ...workers]
	}

	// A corner nobody sees, for walls that only a camera meets.
	hidden(at: Vec3) {
		const index = this.corners.length / 3
		this.corners.add(...at)
		this.places.add(0, 0)
		this.info.add(0, 0, 0, 0)
		return index
	}

	quad(face: Quad, paint: PaintOptions = {}) {
		const kind = paint.kind ?? KIND.timber
		const shade = paint.shade ?? 1
		const sway = paint.sway ?? 0
		const patch = paint.patch ?? WHOLE
		const first = this.corners.length / 3
		forRange(0, 4, index => {
			this.corners.add(...(face[index] ?? face[0]))
			this.info.add(kind, shade, Predicate.isNumber(sway) ? sway : (sway[index] ?? 0), index)
		})
		this.places.add(patch[0], patch[1], patch[2], patch[1], patch[2], patch[3], patch[0], patch[3])
		const triangles = [first, Number.increment(first), first + 2, first, first + 2, first + 3]
		this.drawn.add(...triangles)
		if (this.isSolid && kind < KIND.net) this.solid.add(...triangles)
	}

	beam(from: Vec3, to: Vec3, beam: BeamOptions) {
		const kind = beam.kind ?? KIND.timber
		const shade = beam.shade ?? 1
		const upright = beam.upright ?? UP
		const along = toward(from, to)
		const across = unit(cross(along, Math.abs(along[1]) > 0.98 && upright === UP ? OUT : upright))
		const u = scaled(across, beam.width / 2)
		const v = scaled(unit(cross(across, along)), (beam.height ?? beam.width) / 2)
		const taper = beam.taper ?? 1
		const near = squareAt(from, u, v)
		const far = squareAt(to, scaled(u, taper), scaled(v, taper))
		const left = this.dice.within(0.02, 0.22)
		const top = this.dice.pick(6) / 6
		const patch = [left, top + 0.009, 0.98, top + 0.16] as const
		for (const side of SIDES) {
			const a = side[0]
			const b = side[1]
			this.quad([near[a], far[a], far[b], near[b]], {kind, patch, shade: shade * side[2]})
		}
		this.quad(near, {kind, shade: 0.76 * shade})
		this.quad(far, {kind, shade})
	}

	// Round, and thin enough to need few sides.
	stroke(from: Vec3, to: Vec3, stroke: StrokeOptions) {
		const kind = stroke.kind ?? KIND.ink
		const sides = stroke.sides ?? 4
		const along = toward(from, to)
		const across = unit(cross(along, Math.abs(along[1]) > 0.95 ? OUT : UP))
		const over = cross(along, across)
		const near = roundAt(from, across, over, {radius: stroke.radius, sides})
		const far = roundAt(to, across, over, {radius: stroke.end ?? stroke.radius, sides})
		forRange(0, sides, side => {
			this.quad([near(side), far(side), far(Number.increment(side)), near(Number.increment(side))], {
				kind,
				patch: [0, 0.01, 1, kind === KIND.rope ? 0.1 : 0.17],
				shade: (stroke.shade ?? 1) * (0.73 + 0.33 * Math.cos((2 * Math.PI * side) / sides)),
				sway: stroke.sway ?? 0
			})
		})
	}

	// A rope that hangs between two points and moves most in its middle.
	cord(from: Vec3, to: Vec3, radius = 0.028, dip = 0.33) {
		Array.reduce(Array.range(1, ROPE_STEPS), from, (last, step) => {
			const share = step / ROPE_STEPS
			const next = add(between(from, to, share), UP, -4 * dip * share * (1 - share))
			const near = Math.sin((Number.decrement(step) * Math.PI) / ROPE_STEPS)
			const far = Math.sin(share * Math.PI)
			this.stroke(last, next, {kind: KIND.rope, radius, shade: 0.76, sides: 3, sway: [near, far, far, near]})
			return next
		})
	}

	// A dry brush drawn along an edge.
	smear(from: Vec3, to: Vec3, width: number, kind: number = KIND.streak) {
		const a = add(from, UP, width * 0.33)
		const b = add(to, UP, width * 0.33)
		this.quad([a, b, add(b, UP, -width), add(a, UP, -width)], {kind, patch: [0.01, 0.01, 0.98, 0.98]})
	}

	// Stands in the sea and ends over the deck: gives back where a rope is tied to it.
	pile(at: Vec3, height = 0.8, width = 0.22) {
		const top = [
			at[0] + this.dice.within(-0.12, 0.12),
			at[1] + height,
			at[2] + this.dice.within(-0.17, 0.17)
		] satisfies Vec3
		this.beam([at[0], -3.6, at[2]], top, {height: width, shade: 1.04, taper: 0.83, width})
		forRange(0, 3, turn => {
			this.stroke(add(top, UP, -0.12 - turn * 0.049), add(top, UP, -0.17 - turn * 0.049), {
				kind: KIND.rope,
				radius: width * 0.61,
				shade: 0.97,
				sides: 7
			})
		})
		return add(top, UP, -0.18)
	}

	// An unseen wall between two points, as high as `height` over them.
	guard(from: Vec3, to: Vec3, kind = 'gate', height = 4, width = 0.08) {
		const x = to[0] - from[0]
		const z = to[2] - from[2]
		this.slab([
			(from[0] + to[0]) / 2,
			(from[1] + to[1]) / 2 + height,
			(from[2] + to[2]) / 2,
			width,
			Math.hypot(x, z) + 0.05,
			height + 1.3,
			Math.atan2(x, z),
			0,
			kind
		])
	}

	fence(from: Vec3, to: Vec3, height = 0.71, gap = 2.7) {
		const count = Math.ceil(Math.hypot(...add(to, from, -1)) / gap)
		Array.reduce(Array.range(0, count), from, (last, index) => {
			const knot = this.pile(between(from, to, index / count), height + this.dice.within(-0.07, 0.15))
			if (index > 0) this.cord(last, knot, 0.038, 0.15)
			return knot
		})
		this.guard(from, to, 'rim', height)
	}

	crate(at: Vec3, size: number, angle = 0) {
		if (this.isSolid) {
			this.slab([at[0], at[1] + size, at[2], size + 0.085, size + 0.08, size + 0.06, angle, 0, 'freight'])
		}
		const spot = frame(at, angle)
		const half = 0.5 * size
		this.beam(spot(-half, half), spot(half, half), {shade: 1.4, width: size})
		for (const side of [-1, 1]) {
			const x = side * size
			for (const end of [-0.493, 0.493]) {
				this.beam(spot(0.44 * x, -0.01, end * size), spot(0.44 * x, size + 0.014, end * size), {
					height: 0.119,
					shade: 1.6,
					width: 0.082
				})
			}
			for (const y of [0.05, size - 0.05]) {
				this.beam(spot(-half, y, 0.5 * x), spot(half, y, 0.5 * x), {height: 0.08, shade: 1.87, width: 0.06})
			}
			this.beam(spot(-0.41 * size, 0.08, 0.51 * x), spot(0.41 * size, size - 0.08, 0.51 * x), {
				height: 0.078,
				shade: 1.57,
				width: 0.039
			})
			for (const end of [-0.46, 0.46]) {
				this.beam(spot(0.503 * x, 0.05, end * size), spot(0.503 * x, size - 0.05, end * size), {
					height: 0.07,
					kind: KIND.rope,
					shade: 0.57,
					width: 0.083
				})
			}
			this.beam(spot(0.334 * x, size + 0.012, -half), spot(0.334 * x, size + 0.012, half), {
				height: 0.03,
				kind: KIND.rope,
				shade: 1.22,
				width: 0.041
			})
		}
	}
}
