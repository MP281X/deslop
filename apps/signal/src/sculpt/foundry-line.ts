// The middle of the road from end to end: how far along it something lies, and how far beside it.
import {Array, Number, Option, pipe} from 'effect'

import type {Cut} from './foundry-decks.ts'

import {clamp, forRange, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The lane's own cross sections end here.
const LANE = 39
// The bridge has a width of its own from here on.
const BRIDGE = 45

type Flat = readonly [number, number]

export class Line {
	// How far along the road each of its points lies.
	readonly along: readonly number[]
	readonly points: readonly Vec3[]
	private readonly widths: readonly number[]

	constructor(points: readonly Vec3[], lane: readonly Cut[]) {
		this.points = points
		this.widths = Array.map(points, (_point, index) => {
			if (index < LANE) return lane[index]?.width ?? 0
			return index < BRIDGE ? 3.29 : 2.79 + 1.01 * soft((index - BRIDGE) / 10)
		})
		this.along = pipe(
			points,
			Array.zip(Array.drop(points, 1)),
			Array.scan(0, (sum, one) => sum + Math.hypot(one[1][0] - one[0][0], one[1][2] - one[0][2]))
		)
	}

	get end() {
		return this.reach(Number.decrement(this.points.length))
	}

	private reach(index: number) {
		return this.along[index] ?? 0
	}

	private point(index: number) {
		return this.points[index] ?? [0, 0, 0]
	}

	// The piece of road that lies so far along it.
	private pieceAt(far: number) {
		const found = Array.findFirstIndex(this.along, (reach, index) => index > 0 && reach >= far)
		const last = this.points.length - 2
		return Option.match(found, {onNone: () => last, onSome: index => Number.min(last, Number.decrement(index))})
	}

	// The same piece with both of its ends.
	private endsAt(far: number) {
		const index = this.pieceAt(far)
		return {from: this.point(index), index, to: this.point(Number.increment(index))}
	}

	private way(index: number) {
		const from = this.point(index)
		const to = this.point(Number.increment(index))
		const long = this.reach(Number.increment(index)) - this.reach(index)
		return [(to[0] - from[0]) / long, (to[2] - from[2]) / long] satisfies Flat
	}

	width(far: number) {
		const index = this.pieceAt(far)
		const from = this.widths[index] ?? 0
		return (
			from +
			(((this.widths[Number.increment(index)] ?? 0) - from) * (far - this.reach(index))) /
				(this.reach(Number.increment(index)) - this.reach(index))
		)
	}

	// How far along it a place lies, how far from its middle, and how high the road is there. `beyond` runs on past both
	// ends, by so many times their last piece.
	near(x: number, z: number, beyond = 0) {
		const best = {away: 9e9, far: 0, height: 0}
		const last = this.points.length - 2
		forRange(0, Number.increment(last), index => {
			const from = this.point(index)
			const to = this.point(Number.increment(index))
			const wide = to[0] - from[0]
			const deep = to[2] - from[2]
			const square = wide * wide + deep * deep
			const share = clamp(
				((x - from[0]) * wide + (z - from[2]) * deep) / square,
				index === 0 ? -beyond : 0,
				index === last && beyond > 1 ? beyond : 1
			)
			const u = x - from[0] - wide * share
			const v = z - from[2] - deep * share
			const away = u * u + v * v
			if (away >= best.away) return
			best.away = away
			best.far = this.reach(index) + share * Math.sqrt(square)
			best.height = from[1] + (to[1] - from[1]) * share
		})
		return {away: Math.sqrt(best.away), far: best.far, height: best.height}
	}

	// A place so far along the road and so far beside it.
	spot(far: number, aside: number) {
		const piece = this.endsAt(far)
		const long = Math.hypot(piece.to[0] - piece.from[0], piece.to[2] - piece.from[2])
		const x = (piece.to[0] - piece.from[0]) / long
		const z = (piece.to[2] - piece.from[2]) / long
		const rest = far - this.reach(piece.index)
		return [
			piece.from[0] + x * rest - z * aside,
			piece.from[1] + ((piece.to[1] - piece.from[1]) * rest) / long,
			piece.from[2] + z * rest + x * aside
		] satisfies Vec3
	}

	// The same without a corner where two pieces of road meet: the paintings of the road were made on this grid.
	bent(far: number, aside: number) {
		const piece = this.endsAt(far)
		const way = this.way(piece.index)
		const back = this.way(Number.max(0, Number.decrement(piece.index)))
		const next = this.way(Number.min(this.points.length - 2, Number.increment(piece.index)))
		const long = this.reach(Number.increment(piece.index)) - this.reach(piece.index)
		const share = (far - this.reach(piece.index)) / long
		const turn = clamp(share)
		const x = (1 - turn) * ((back[0] + way[0]) / 2) + ((way[0] + next[0]) / 2) * turn
		const z = (1 - turn) * ((back[1] + way[1]) / 2) + ((way[1] + next[1]) / 2) * turn
		const size = 1 / Math.hypot(x, z)
		return {
			at: [
				piece.from[0] + way[0] * long * share - z * size * aside,
				piece.from[1] + (piece.to[1] - piece.from[1]) * share,
				piece.from[2] + way[1] * long * share + x * size * aside
			] satisfies Vec3,
			way: [x * size, z * size] satisfies Flat
		}
	}

	// The other way round: where on that grid a place lies.
	unrolled(x: number, z: number) {
		const spot = {aside: 0, far: this.near(x, z, 9).far, isDone: false}
		forRange(0, 12, () => {
			if (spot.isDone) return
			const bent = this.bent(spot.far, spot.aside)
			const u = x - bent.at[0]
			const v = z - bent.at[2]
			const along = u * bent.way[0] + v * bent.way[1]
			const across = v * bent.way[0] - u * bent.way[1]
			spot.far += along * 0.8
			spot.aside += across * 0.9
			spot.isDone = Math.abs(along) + Math.abs(across) < 0.002
		})
		return {aside: spot.aside, far: spot.far, height: this.bent(spot.far, spot.aside).at[1]}
	}
}
