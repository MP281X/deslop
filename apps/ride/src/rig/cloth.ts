// Stiff cloth round a body: columns that hang from a rail, each pushed out at once by whatever stands inside it.
import {Array, Number, Predicate, pipe} from 'effect'

import {across, add, clamp, cross, damp, dot, len, lerp, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Frame} from '#shape/pile.ts'

const NONE: Vec3 = [0, 0, 0]
const SPOTS = [0.17, 0.5, 0.83] as const
const ROUNDS = [0, 1, 2] as const

export type Knob = readonly [at: Vec3, wide: number]

type Hem = {readonly off: Vec3; readonly twist: number; readonly twistV: number; readonly v: Vec3}

export type Pull = {
	readonly down: Vec3
	readonly dt: number
	readonly floor: number
	readonly inside: readonly Knob[]
	readonly push: Vec3
	readonly rail: Frame
	readonly turn: number
}

const HANGS: Hem = {off: NONE, twist: 0, twistV: 0, v: NONE}

// How far a ray from `from` along the unit vector `way` has to go to be out of a ball.
function out(from: Vec3, way: Vec3, knob: Knob) {
	const q = sub(knob[0], from)
	const b = dot(q, way)
	const e = b * b - dot(q, q) + knob[1] * knob[1]
	return e > 0 ? b + Math.sqrt(e) : 0
}

// The corners round a pushed one come along, so that no plate cuts across.
function eased(rows: readonly (readonly number[])[]) {
	return Array.map(rows, (row, i) =>
		i === 0
			? row
			: Array.map(row, (l, j) =>
					Number.max(l, 0.9 * Number.max(row[Number.decrement(j)] ?? 0, row[Number.increment(j)] ?? 0))
				)
	)
}

function pressOne(rows: Vec3[][], i: number, j: number, way: Vec3, knob: Knob) {
	const spots = [
		[i, j],
		[i, Number.increment(j)],
		[Number.increment(i), Number.increment(j)],
		[Number.increment(i), j]
	] as const
	function corner(k: number) {
		return rows[spots[k]?.[0] ?? 0]?.[spots[k]?.[1] ?? 0] ?? NONE
	}
	const middle = mul(add(corner(0), corner(2)), 0.5)
	if (len(sub(knob[0], middle)) > knob[1] + 0.32) return
	for (const u of SPOTS) {
		for (const w of SPOTS) {
			const share = [(1 - u) * (1 - w), u * (1 - w), u * w, (1 - u) * w]
			const at = Array.reduce(share, NONE, (sum, part, k) => add(sum, corner(k), part))
			const deep = knob[1] - len(sub(at, knob[0]))
			if (deep > 0) {
				const size = Number.sumAll(Array.map(share, part => part * part))
				Array.forEach(spots, (spot, k) => {
					const row = rows[spot[0]]
					if (Predicate.isNotUndefined(row) && spot[0] > 0) {
						row[spot[1]] = add(corner(k), way, ((deep * (share[k] ?? 0)) / size) * 0.9)
					}
				})
			}
		}
	}
}

// Plate by plate: what still stands in one pushes its corners away.
function press(rows: Vec3[][], ways: readonly (readonly {readonly way: Vec3}[])[], inside: readonly Knob[]) {
	for (const _ of ROUNDS) {
		pipe(
			rows,
			Array.drop(1),
			Array.forEach((row, i) => {
				pipe(
					row,
					Array.drop(1),
					Array.forEach((_corner, j) => {
						for (const knob of inside) pressOne(rows, i, j, ways[i]?.[j]?.way ?? NONE, [knob[0], knob[1] - 0.055])
					})
				)
			})
		)
	}
}

export class Cloth {
	private readonly depths: readonly number[]
	private readonly columns: number
	// Where a column hangs, across and ahead, at a depth from 0 to 1.
	private readonly rest: (deep: number, column: number) => readonly [number, number]
	private hems: readonly Hem[]
	private wide: readonly (readonly number[])[] = []

	constructor(
		depths: readonly number[],
		columns: number,
		rest: (deep: number, column: number) => readonly [number, number]
	) {
		this.depths = depths
		this.columns = columns
		this.rest = rest
		this.hems = Array.map(depths, () => HANGS)
	}

	reset() {
		this.hems = Array.map(this.depths, () => HANGS)
		this.wide = []
	}

	private deep(row: number) {
		return (this.depths[row] ?? 0) / (this.depths[Number.decrement(this.depths.length)] ?? 1)
	}

	// Each row is pulled after the one above it.
	private swing(pull: Pull, dt: number) {
		const steps = pipe(
			this.hems,
			Array.drop(1),
			Array.scan({hem: HANGS, row: 0}, (above, hem) => {
				const row = Number.increment(above.row)
				const u = this.deep(row)
				const more = u ** 1.4 - this.deep(above.row) ** 1.4
				const want = add(above.hem.off, pull.push, more)
				const v = add(hem.v, sub(mul(sub(want, hem.off), lerp(210, 62, u)), mul(hem.v, lerp(19, 7.5, u))), dt)
				const moved = add(hem.off, v, dt)
				const most = 0.6 * (this.depths[row] ?? 0)
				const twistV =
					hem.twistV +
					((above.hem.twist - hem.twist) * lerp(300, 95, u) - hem.twistV * lerp(20, 8, u) - pull.turn * 42 * u) * dt
				return {
					hem: {
						off: len(moved) > most ? mul(unit(moved), most) : moved,
						twist: clamp(hem.twist + twistV * dt, -0.6, 0.6),
						twistV,
						v
					},
					row
				}
			})
		)
		this.hems = Array.map(steps, step => step.hem)
	}

	private middles(pull: Pull) {
		return Array.map(this.hems, (hem, row) => {
			const d = this.depths[row] ?? 0
			const l = len(hem.off)
			const sag = Number.min(d * 0.4, ((l * l) / Number.max(d, 0.2)) * 0.5)
			return add(add(pull.rail.at, pull.down, d - sag), hem.off)
		})
	}

	private ways(pull: Pull) {
		const flat = unit(across(pull.rail.z, pull.down))
		const side = unit(cross(flat, pull.down))
		const x = dot(side, pull.rail.x) < 0 ? mul(side, -1) : side
		return Array.map(this.hems, (hem, row) =>
			Array.makeBy(this.columns, column => {
				const at = this.rest(this.deep(row), column)
				const l = Math.hypot(at[0], at[1])
				const c = Math.cos(hem.twist)
				const s = Math.sin(hem.twist)
				const way = add(mul(x, (at[0] * c - at[1] * s) / l), flat, (at[0] * s + at[1] * c) / l)
				return {l: l + Math.abs(pull.turn) * 0.018 * this.deep(row), way}
			})
		)
	}

	step(pull: Pull) {
		if (Array.isReadonlyArrayNonEmpty(this.wide) && pull.dt > 0) {
			// Small steps, or the cloth shakes itself apart.
			const n = Number.max(1, Math.ceil(pull.dt / 0.012))
			for (const _ of Array.range(1, n)) this.swing(pull, pull.dt / n)
		}
		const middles = this.middles(pull)
		const ways = this.ways(pull)
		const pushed = Array.map(ways, (row, i) =>
			Array.map(row, at =>
				Array.reduce(pull.inside, 0, (most: number, knob) => Number.max(most, out(middles[i] ?? NONE, at.way, knob)))
			)
		)
		const want = eased(
			eased(Array.map(ways, (row, i) => Array.map(row, (at, j) => Number.max(at.l, pushed[i]?.[j] ?? 0))))
		)
		this.wide = Array.map(want, (row, i) =>
			Array.map(row, (l, j) => {
				const was = this.wide[i]?.[j] ?? l
				// Out at once, back slowly.
				const rate = l > was ? 80 : 8
				return i === 0 ? l : Number.max(damp(was, l, rate, pull.dt), pushed[i]?.[j] ?? 0)
			})
		)
		const rows: Vec3[][] = Array.map(this.wide, (row, i) =>
			Array.map(row, (l, j) => {
				const p = add(middles[i] ?? NONE, ways[i]?.[j]?.way ?? NONE, l)
				return [p[0], Number.max(pull.floor, p[1]), p[2]] satisfies Vec3
			})
		)
		press(rows, ways, pull.inside)
		return rows
	}
}
