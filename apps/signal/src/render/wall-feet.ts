// Where an upright side goes into the ground, or into anything below it.
import {Array, MutableRef, Number, Option, Struct, pipe} from 'effect'

import {Shape} from './solids.ts'
import type {Face, Solid, SolidGrid} from './solids.ts'
import {apart, dot, minus, unit} from './triple.ts'

import {atNum, forRange, larger, leastOf, mostOf, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Earth, grass, sand and the like, in which something grows at the foot of a wall.
const SOILS: readonly number[] = [2, 7, 23, 29, 38, 40, 43, 47]

export type Foot = {
	readonly from: Vec3
	readonly high: number
	readonly isFirst: boolean
	readonly isLast: boolean
	readonly isSoil: boolean
	readonly nth: number
	readonly out: Vec3
	readonly to: Vec3
}

// An upright side: a point of it `out` metres before it at some height, and how high it is there.
type Side = {
	readonly high: number
	readonly low: number
	readonly normal: Vec3
	readonly place: (along: number, height: number, out: number) => Vec3
	readonly start: number
	readonly topAt: (along: number) => number
}

type Contact = {readonly height: number; readonly isSoil: boolean}

// A flat side seen from before it.
class Outline {
	private readonly along: readonly number[]
	private readonly corners: readonly Vec3[]

	constructor(corners: readonly Vec3[], along: readonly number[]) {
		this.corners = corners
		this.along = along
	}

	// Its highest point at some place along it.
	topAt(x: number) {
		const best = MutableRef.make(-1e9)
		forRange(0, this.corners.length, one => {
			forRange(Number.increment(one), this.corners.length, two => {
				const a = atNum(this.along, one)
				const b = atNum(this.along, two)
				const y = this.corners[one]?.[1] ?? 0
				const other = this.corners[two]?.[1] ?? 0
				if (Math.abs(a - b) < 1e-4) {
					if (Math.abs(a - x) < 0.01) best.current = larger(best.current, larger(y, other))
					return
				}
				const share = (x - a) / (b - a)
				if (Number.between(share, {maximum: 1.001, minimum: -0.001})) {
					best.current = larger(best.current, y + (other - y) * share)
				}
			})
		})
		return best.current
	}
}

// The feet of one body.
export class WallFeet {
	private readonly grid: SolidGrid
	private readonly solid: Solid

	constructor(grid: SolidGrid, solid: Solid) {
		this.grid = grid
		this.solid = solid
	}

	private isFree(point: Vec3) {
		return Option.isNone(this.grid.bodyAt(point, this.solid))
	}

	private roundSide(nth: number) {
		const half = Math.hypot(...this.solid.axes[1]) / 2
		const a = (nth * Math.PI) / 5
		const b = a + Math.PI / 5
		const normal = this.solid.turn([Math.sin((a + b) / 2), 0, Math.cos((a + b) / 2)])
		const from = this.solid.place([Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5])
		const to = this.solid.place([Math.sin(b) * 0.5, 0, Math.cos(b) * 0.5])
		const way = unit(minus(to, from))
		return {
			high: apart(from, to),
			low: from[1] - half,
			normal,
			place: (along, height, out) => [
				from[0] + way[0] * along + normal[0] * out,
				height,
				from[2] + way[2] * along + normal[2] * out
			],
			start: 0,
			topAt: () => from[1] + half
		} satisfies Side
	}

	private flatSide(face: Face) {
		const normal = this.solid.turn(face.normal)
		const corners = Array.map(face.corners, corner => this.solid.place(corner))
		const way = unit([normal[2], 0, -normal[0]])
		const along = Array.map(corners, corner => dot(corner, way))
		const base = corners[0] ?? this.solid.at
		const outline = new Outline(corners, along)
		const zero = dot(base, way)
		const level = Math.hypot(normal[0], normal[2])
		return {
			high: mostOf(along),
			low: leastOf(Array.map(corners, corner => corner[1])),
			normal,
			place: (t, height, out) => {
				const off = out + (-(height - base[1]) * normal[1]) / level
				return [
					base[0] + way[0] * (t - zero) + (normal[0] / level) * off,
					height,
					base[2] + way[2] * (t - zero) + (normal[2] / level) * off
				]
			},
			start: leastOf(along),
			topAt: x => outline.topAt(x)
		} satisfies Side
	}

	private sides() {
		if (this.solid.mesh !== Shape.Drum) {
			return pipe(
				this.solid.hull.faces,
				Array.map(face => this.flatSide(face)),
				Array.filter(side => Math.abs(side.normal[1]) <= 0.35 && side.high - side.start >= 0.12)
			)
		}
		return Math.abs(unit(this.solid.axes[1])[1]) < 0.98 ? [] : Array.makeBy(10, nth => this.roundSide(nth))
	}

	// Between a free height and one that is not.
	private meet(side: Side, along: number, high: number, low: number) {
		const free = MutableRef.make(high)
		const full = MutableRef.make(low)
		forRange(0, 6, () => {
			const middle = (free.current + full.current) / 2
			const part = this.isFree(side.place(along, middle, 0.035)) ? free : full
			part.current = middle
		})
		return {
			height: (free.current + full.current) / 2,
			isSoil: Option.exists(this.grid.bodyAt(side.place(along, full.current - 0.02, 0.035), this.solid), ground =>
				Array.contains(SOILS, ground.material)
			)
		} satisfies Contact
	}

	// From the top of a side down to what is below it.
	private contact(side: Side, along: number) {
		const y = MutableRef.make(side.topAt(along) - 0.03)
		if (y.current <= side.low || !this.isFree(side.place(along, y.current, 0.035))) return Option.none()
		while (y.current > side.low - 0.06) {
			const next = larger(side.low - 0.07, y.current - 0.2)
			if (!this.isFree(side.place(along, next, 0.035))) return Option.some(this.meet(side, along, y.current, next))
			y.current = next
		}
		return Option.none()
	}

	private feet(side: Side) {
		const wide = side.high - side.start
		const count = larger(1, smaller(24, Number.round(wide / 0.7, 0)))
		const contacts = Array.map(Array.range(0, count), nth =>
			this.contact(side, side.start + wide * smaller(0.995, larger(0.005, nth / count)))
		)
		const isSoil = Option.exists(Array.head(Array.getSomes(contacts)), Struct.get('isSoil'))
		function isOpen(nth: number) {
			return Option.isNone(Option.flatten(Array.get(contacts, nth)))
		}
		return pipe(
			Array.zip(contacts, Array.drop(contacts, 1)),
			Array.map((ends, nth) =>
				pipe(
					Option.all(ends),
					Option.filter(pair => Math.abs(pair[0].height - pair[1].height) <= (0.5 * wide) / count + 0.05),
					Option.map(pair => {
						const from = side.start + (wide * nth) / count
						const to = side.start + (wide * Number.increment(nth)) / count
						return {
							from: side.place(from, pair[0].height, 0.004),
							high: side.topAt((from + to) / 2) - (pair[0].height + pair[1].height) / 2,
							isFirst: isOpen(Number.decrement(nth)),
							isLast: isOpen(nth + 2),
							isSoil,
							nth: this.solid.nth,
							out: side.normal,
							to: side.place(to, pair[1].height, 0.004)
						} satisfies Foot
					})
				)
			),
			Array.getSomes
		)
	}

	all() {
		const isPaving = this.solid.material === 8 || this.solid.material === 24
		return this.solid.thin < 0.1 || mostOf(this.solid.sizes) < 0.3 || isPaving
			? []
			: Array.flatMap(this.sides(), side => this.feet(side))
	}
}
