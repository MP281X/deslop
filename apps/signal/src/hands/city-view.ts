// Camera scenery bridge over the procedural multi-biome world.
import {Function, Number, Option} from 'effect'

import type {Land} from '#rules/land.ts'
import {f64, larger, smaller} from '#rules/math.ts'
import {Solid} from '#rules/solid.ts'
import type {Cut} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'

export type Scenery = {readonly ground: Land['ground']; readonly near: Land['near']; readonly start: Land['start']}

function point(row: Float64Array, at: number) {
	return new Vec(f64(row, at), f64(row, Number.increment(at)), f64(row, at + 2))
}

// Retained for room.ts/sight.ts panel type checks.
export class Panel extends Solid {
	readonly group: Solid
	readonly large: boolean
	readonly sheet: boolean
	private readonly planes: Float64Array
	constructor(row: Float64Array, name: string, planes: Float64Array, group: Option.Option<Solid>) {
		super(
			{
				axes: [point(row, 11), point(row, 14), point(row, 17)],
				centre: point(row, 5),
				half: point(row, 8),
				moves: false,
				name,
				prop: false,
				radius: f64(row, 4),
				stand: false
			},
			Option.some({
				x0: f64(row, 20),
				x1: f64(row, 21),
				y0: f64(row, 22),
				y1: f64(row, 23),
				z0: f64(row, 24),
				z1: f64(row, 25)
			})
		)
		this.large = f64(row, 1) > 0
		this.group = Option.getOrElse(group, () => this)
		this.planes = planes
		this.sheet = planes.byteLength > 0
	}
	private offset(i: number, p: Vec) {
		return (
			f64(this.planes, i) * p.x +
			f64(this.planes, Number.increment(i)) * p.y +
			f64(this.planes, i + 2) * p.z -
			f64(this.planes, i + 3)
		)
	}
	distance(at: Vec) {
		const ends = larger(this.offset(0, at), this.offset(4, at))
		const sides = larger(this.offset(8, at), this.offset(12, at))
		return larger(larger(ends, sides), this.offset(16, at))
	}
	crosses(cut: Cut, a: Vec, b: Vec, r: number) {
		const span: Cut = cut
		span.from = 0
		span.to = 1
		for (const i of [0, 4, 8, 12, 16]) {
			const p = this.offset(i, a) - r
			const q = this.offset(i, b) - r
			if (p >= 0 && q >= 0) return false
			if (p > 0) span.from = larger(span.from, p / (p - q))
			else if (q > 0) span.to = smaller(span.to, p / (p - q))
			if (span.from >= span.to) return false
		}
		return true
	}
}

export class WorldView implements Scenery {
	private readonly land: Land
	constructor(land: Land) {
		this.land = land
	}
	readonly sync = Function.constVoid
	get start() {
		return this.land.start
	}
	ground(x: number, z: number) {
		return this.land.ground(x, z)
	}
	near(x: number, z: number, r: number) {
		return this.land.near(x, z, r)
	}
}
