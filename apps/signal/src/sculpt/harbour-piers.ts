// The ways over the water: boards on a line, square decks, and what stands on them.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

import {KIND} from './harbour-clay.ts'
import type {Clay, Quad} from './harbour-clay.ts'
import {frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import type {Line} from '#rules/line.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Where the planks of the painted sheet begin and end, in its pixels.
const PLANKS = [0, 152, 302, 450, 579, 720, 864, 996, 1124, 1254]
const SHEET = 1254

export type Road = {
	readonly halfWidth: number
	readonly line: Line
	readonly post: (along: number) => number
	// How high an unseen wall at the edge reaches over the boards, and how high a post stands `along` the way.
	readonly rim: number
	readonly start: number
}

function board(clay: Clay, face: Quad) {
	const plank = clay.dice.pick(9)
	const patch = [
		clay.dice.within(0.001, 0.12),
		((PLANKS[plank] ?? 0) + 2) / SHEET,
		clay.dice.within(0.88, 0.999),
		Number.decrement(PLANKS[Number.increment(plank)] ?? 0) / SHEET
	] as const
	clay.quad(face, {kind: KIND.board, patch, shade: clay.dice.within(0.89, 1.18)})
	for (const side of [
		[0, 1],
		[1, 2],
		[2, 3],
		[3, 0]
	] as const) {
		const from = face[side[0]]
		const to = face[side[1]]
		clay.quad([from, to, add(to, UP, -0.153), add(from, UP, -0.153)], {patch: [0.13, 0, 0.96, 0.17], shade: 0.78})
	}
}

class RoadBuilder {
	private readonly clay: Clay
	private readonly tied = MutableHashMap.empty<number, Vec3>()
	private readonly way: Road

	constructor(clay: Clay, way: Road) {
		this.clay = clay
		this.way = way
	}

	build() {
		const line = this.way.line
		const long = line.long - this.way.start
		const count = Number.round(long / 0.33, 0)
		forRange(0, count, index => {
			const from = this.way.start + (long * index) / count
			const to = this.way.start + (long * Number.increment(index)) / count
			this.lay(index, from, to)
			const start = line.place(from)
			const end = line.place(to)
			const middle = between(start, end, 0.5)
			this.clay.slab([
				...middle,
				this.way.halfWidth * 2 + 0.14,
				to - from + 0.54,
				0.47,
				line.angle((from + to) / 2, 0.18, 0.18),
				(start[1] - end[1]) / (to - from),
				'bridge'
			])
			for (const side of [-1, 1]) {
				this.clay.guard(this.edge(from, side), this.edge(to, side), 'rim', this.way.rim)
				this.fray(index, from, to, side)
				if (index % 4 === 0) this.shore(from, from + (4 * long) / count + 0.03, side)
				if (index % 9 === 0 && index !== 0 && index < Number.decrement(count)) this.post(from, side)
			}
		})
	}

	// A point beside the line: `off` past the edge and `lift` over it.
	private edge(along: number, side: number, off = 0, lift = 0) {
		const angle = this.way.line.angle(along, 1.12, 1.12)
		const wide = side * (this.way.halfWidth + off)
		return add(this.way.line.place(along), [Math.cos(angle) * wide, lift, -Math.sin(angle) * wide])
	}

	// One board; some are broken short.
	private lay(index: number, from: number, to: number) {
		const lift = this.clay.dice.within(-0.008, 0.012)
		const left = index % 13 === 5 ? -0.23 : this.clay.dice.within(0.01, 0.28)
		const right = index % 16 === 7 ? -0.27 : this.clay.dice.within(0.005, 0.31)
		board(this.clay, [
			this.edge(from, -1, left, lift),
			this.edge(from, 1, right, lift),
			this.edge(to, 1, right, lift),
			this.edge(to, -1, left, lift)
		])
	}

	// Splinters and ink along the edge.
	private fray(index: number, from: number, to: number, side: number) {
		const clay = this.clay
		const near = this.edge(from, side, 0.06, 0.008)
		const far = this.edge(to, side, 0.07, 0.015)
		const splinter = this.edge(from - 0.12, side, clay.dice.within(0.09, 0.44), clay.dice.within(-0.12, -0.009))
		clay.quad([near, far, splinter, add(near, UP, -0.09)], {shade: 0.59})
		clay.smear(this.edge(from, side, 0.19, 0.015), this.edge(to + 0.15, side, 0.208, 0.016), 0.11)
		if (index % 4 === 0) {
			clay.stroke(add(near, UP, -0.055), this.edge(to + 0.42, side, 0.316, -0.24), {end: 0.005, radius: 0.03, sides: 3})
		}
		if (index % 3 === 0) {
			clay.stroke(add(near, UP, -0.048), this.edge(to, side, 0.223, -clay.dice.within(0.47, 1.5)), {
				end: 0.003,
				radius: 0.044,
				sides: 3
			})
		}
	}

	// The long beam under the boards.
	private shore(from: number, to: number, side: number) {
		const near = this.edge(from, side, -0.12, -0.312)
		const far = this.edge(Number.min(this.way.line.long, to), side, -0.12, -0.341)
		this.clay.beam(near, far, {height: 0.383, shade: 0.74, width: 0.34})
		this.clay.smear(add(near, UP, 0.146), add(far, UP, 0.125), 0.43)
		const end = from + this.clay.dice.within(0.95, 1.81)
		this.clay.smear(this.edge(from, side, 0.19, 0.021), this.edge(end, side, 0.18, 0.019), 0.14)
	}

	private post(along: number, side: number) {
		const foot = this.edge(along, side, 0.073)
		const high = this.way.post(along)
		const knot = this.clay.pile(foot, high * (along < 9 ? 0.77 : 1), 0.266)
		this.clay.smear(add(knot, [0.06, 0, 0.03]), add(foot, [0.16, -2.16, 0.19]), 0.56)
		const last = pipe(
			this.tied,
			MutableHashMap.get(side),
			Option.filter(one => high > 0.3 && one[1] > foot[1] + 0.2)
		)
		for (const one of Array.fromOption(last)) this.clay.cord(one, knot, 0.032, 0.17)
		this.clay.beam(add(foot, UP, -1.89), this.edge(along - 1.42, side, -0.09, -0.217), {
			height: 0.22,
			shade: 1.14,
			width: 0.18
		})
		MutableHashMap.set(this.tied, side, knot)
	}
}

export function road(clay: Clay, way: Road) {
	new RoadBuilder(clay, way).build()
}

export function deck(clay: Clay, at: Vec3, wide: number, deep: number) {
	const rows = Number.round(deep / 0.34, 0)
	const columns = Math.ceil(wide / 4.6)
	const spot = frame(at)
	forRange(0, rows, row => {
		const near = deep * (row / rows - 0.5)
		const far = deep * (Number.increment(row) / rows - 0.5)
		const lift = clay.dice.within(-0.009, 0.008)
		forRange(0, columns, column => {
			const left = wide * (column / columns - 0.5)
			const right = left + wide / columns
			board(clay, [spot(left, lift, near), spot(right, lift, near), spot(right, lift, far), spot(left, lift, far)])
		})
	})
	clay.slab([...at, wide, deep, 0.38, 0, 0, 'bridge'])
	for (const side of [-1, 1]) {
		const x = (side * wide) / 2
		const z = (side * deep) / 2
		clay.beam(spot(x, -0.25, -deep / 2), spot(x, -0.25, deep / 2), {height: 0.32, width: 0.23})
		clay.beam(spot(-wide / 2, -0.21, z), spot(wide / 2, -0.21, z), {height: 0.28, width: 0.27})
		forRange(0, 5, leg => {
			const along = wide * (leg / 4 - 0.5)
			const aside = side * deep * 0.47
			clay.beam(spot(along, -5, aside), spot(along, -0.11, aside), {height: 0.31, width: 0.24})
		})
	}
}

export function lantern(clay: Clay, at: Vec3, size: number) {
	clay.lamp(at, 1.4)
	const spot = frame(at)
	clay.stroke(spot(0, -size * 1.35), spot(0, size * 1.35), {kind: KIND.lamplight, radius: size, sides: 7})
	for (const end of [-1, 1]) {
		clay.stroke(spot(0, end * size * 1.25), spot(0, end * size * 1.63), {
			end: size * 0.48,
			kind: KIND.timber,
			radius: size * 1.36,
			shade: 1.1,
			sides: 7
		})
		clay.stroke(spot(0, end * size * 0.83), spot(0, end * size * 0.9), {radius: size * 1.07, sides: 7})
	}
	forRange(0, 4, bar => {
		const way = (bar * Math.PI) / 2
		const out = [Math.cos(way) * size, 0, Math.sin(way) * size] satisfies Vec3
		clay.stroke(add(spot(0, -size * 1.3), out), add(spot(0, size * 1.3), out), {radius: 0.012})
	})
}

// A lamp post. The bracket points over the water, and the pole stands outside the edge planks: it is solid, not a rope a step can jump through.
export function lampPost(clay: Clay, at: Vec3, high: number) {
	// Along the far edges of the decks it leans over the water behind, else to the nearer side.
	const isNear = at[2] < -40 && at[2] > -41 && at[0] < 10
	const isBehind = isNear || at[2] < -65
	const side = at[0] < 0 ? -1 : 1
	const behind = isNear ? -0.56 : -0.26
	const foot = add(at, isBehind ? [0, 0, behind] : [side * 0.47, 0, 0])
	const sideways = side < 0 ? Math.PI : 0
	const spot = frame(foot, isBehind ? Math.PI * 0.5 : sideways)
	const top = spot(high * 0.065, high, 0)
	const base = spot(high * 0.034, 0, 0)
	clay.slab([base[0], foot[1] + high, base[2], 0.37, 0.37, Number.increment(high), 0, 0, 'post'])
	clay.beam(spot(0, -5), top, {height: 0.32, shade: 1.24, taper: 0.67, width: 0.275})
	clay.beam(spot(0.71, high * 0.86), spot(-0.21, high * 0.89), {height: 0.18, shade: 1.14, taper: 0.66, width: 0.13})
	clay.cord(top, spot(0.71, high * 0.86), 0.026, 0.03)
	clay.stroke(spot(0.57, high * 0.86), spot(0.57, high * 0.86 - 0.54), {radius: 0.026})
	lantern(clay, spot(0.57, high * 0.86 - 0.74), 0.17)
	return top
}

// A bench with five bobbins on it.
export function shelf(clay: Clay, at: Vec3, angle: number, wide: number) {
	const depth = 0.68
	const spot = frame(at, angle)
	for (const x of [-1, 1]) {
		for (const side of [-1, 1]) {
			clay.beam(spot(x * wide * 0.43, 0.02, side * depth * 0.35), spot(x * wide * 0.45, 0.8, side * depth * 0.4), {
				height: 0.1,
				width: 0.071
			})
		}
	}
	clay.beam(spot(-wide / 2, 0.84), spot(wide / 2, 0.84), {height: 0.12, shade: 1.55, width: depth})
	forRange(0, 5, () => {
		const x = clay.dice.within(-0.38, 0.38) * wide
		const z = clay.dice.within(-0.12, 0.12)
		clay.stroke(spot(x, 0.94, z), spot(x + 0.19, 0.94, z - 0.085), {
			end: 0.053,
			kind: KIND.stone,
			radius: 0.036,
			sides: 5
		})
	})
	clay.slab([at[0], at[1] + 0.92, at[2], wide, depth, 0.97, angle, 0, 'freight'])
}

// A coil of rope on the boards.
export function coil(clay: Clay, at: Vec3, size: number) {
	const spot = frame(at)
	function loop(index: number) {
		return spot(
			Math.cos(index * 0.6) * size * (0.19 + index * 0.014),
			0.018 + 0.015 * Math.sin(index * 0.334),
			Math.sin(index * 0.6) * size * (0.24 + index * 0.014)
		)
	}
	forRange(0, 52, index => {
		clay.stroke(loop(index), loop(Number.increment(index)), {kind: KIND.rope, radius: 0.027, shade: 1.13})
	})
}

// Fences along one side of a deck, with gaps where the ways leave it.
export function connect(clay: Clay, z: number, level: number, spans: readonly (readonly [number, number])[]) {
	for (const span of spans) clay.fence([span[0], level, z], [span[1], level, z], 0.84, 2.13)
}
