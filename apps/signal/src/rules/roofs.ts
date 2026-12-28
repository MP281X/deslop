// Where a hook holds and where whoever hangs on it can land: tops he can stand on, and a free way there.
import {Array, Number, Tuple} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Land} from './land.ts'
import {larger, smaller} from './math.ts'
import {Cut, Way} from './solid.ts'
import type {Solid} from './solid.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

// Metres from its ends, and to any wall there.
const ROOM = 0.7
// Metres of rope at least.
const LEAST = 3
// How wide a body is on its way.
const WIDE = 0.345
// How high it is.
const TALL = 1.85
const FOUR = [0, 1, 2, 3] as const
// Metres over the edge: the first that touches nothing is taken.
const OVER = [0.75, 0.6, 0.9, 1.2, 1.7] as const
// Metres of rope at most.
export const REACH = 22
const CLOCK = Array.makeBy(6, index => (index * Math.PI) / 6)
// How much a slope that holds his feet may rise over them, .84 m apart.
const SLOPE = 0.87
// Right under a wall the way goes round the edge: how high over it and how far out.
const ROUND = Array.flatMap(Array.range(0, 5), nth => [
	{out: 0.75, up: 0.5 + nth * 0.55},
	{out: 1.5, up: 0.5 + nth * 0.55}
])

// What the hook takes: a place on the edge of a roof, or an enemy.
export type Hold = {
	readonly at: Vec
	// The way out of the edge, nothing for an enemy.
	readonly out: Vec
	// Which edge of the top.
	readonly side: number
	// Where he comes down.
	readonly to: Vec
	// The enemy's slot, -1 for a roof.
	readonly who: number
}

// Half of a top along both of its axes; a round one holds only near its middle.
export function halfOf(solid: Solid) {
	return solid.radius > 0
		? Tuple.make(solid.radius * 0.75, solid.radius * 0.75)
		: Tuple.make(solid.half.x, solid.half.z)
}

export function isSlanted(solid: Solid) {
	return solid.axes[1].y !== 1
}

// The hook bites the edge straight before the place he lands on.
export function edgeOf(solid: Solid, side: number, to: Vec) {
	const [right] = solid.axes
	const [wide, deep] = halfOf(solid)
	const turn = side % 2 === 1 ? -1 : 1
	const x = to.x - solid.centre.x
	const z = to.z - solid.centre.z
	const along = side < 2
	const u = along ? turn * wide : x * right.x + z * right.z
	const v = along ? z * right.x - x * right.z : turn * deep
	const nx = along ? turn : 0
	const nz = along ? 0 : turn
	return {
		at: new Vec(solid.centre.x + u * right.x - v * right.z, solid.y1, solid.centre.z + v * right.x + u * right.z),
		out: new Vec(nx * right.x - nz * right.z, 0, nz * right.x + nx * right.z),
		side,
		to,
		who: -1
	} satisfies Hold
}

export class Roofs {
	// The way last found free: where it starts and what bends it.
	readonly start = new Vec()
	readonly bend = new Vec()
	close: readonly Solid[] = []

	private atX = 1e9
	private atZ = 0
	private readonly cut = new Cut()
	private readonly eye = new Vec()
	private readonly land: Land
	private readonly out = new Way()
	private readonly spot = new Vec()
	private readonly tried = new Vec()

	constructor(land: Land) {
		this.land = land
	}

	gather(x: number, z: number) {
		this.atX = x
		this.atZ = z
		this.close = this.land.near(x, z, REACH)
	}

	// Good enough to stand on: one level or one even slope that holds his feet, a body's room to every wall, dry.
	isGood(place: Vec) {
		if (Math.abs(this.land.floor(place.x, place.z, place.y + 0.1) - place.y) > 0.06) return false
		if (this.land.water(place.x, place.z) > place.y - 0.2) return false
		const sides = Array.map(CLOCK, angle => {
			const x = exactSin(angle) * 0.42
			const z = exactCos(angle) * 0.42
			return Tuple.make(this.rise(place, x, z), this.rise(place, -x, -z))
		})
		const flat = Array.every(sides, side => Math.abs(side[0]) <= 0.16 && Math.abs(side[1]) <= 0.16)
		const even = Array.every(sides, side => Math.abs(side[0] + side[1]) < 0.1 && Math.abs(side[0] - side[1]) < SLOPE)
		return (
			(flat || (even && !this.land.slick(place.x, place.z, place.y))) &&
			!Array.some(
				this.close,
				solid =>
					solid.y1 >= place.y + 0.3 && solid.y0 <= place.y + 1.95 && solid.away(place.x, place.z, this.out).d < ROOM
			)
		)
	}

	private rise(place: Vec, x: number, z: number) {
		return this.land.floor(place.x + x, place.z + z, place.y + 0.1) - place.y
	}

	// Nothing stands between his shoulder and the hook, a little off the edge.
	sees(from: Vec, hold: Hold) {
		this.eye.put(from.x, from.y + 1.45, from.z)
		this.spot.put(hold.at.x + hold.out.x * 0.08, hold.at.y + (hold.who < 0 ? 0.06 : 0), hold.at.z + hold.out.z * 0.08)
		return (
			Number.between(this.spot.distance(this.eye), {maximum: REACH, minimum: LEAST}) &&
			!Array.some(this.close, solid => this.cut.through(solid, this.eye, this.spot, 0.02))
		)
	}

	// The way there: one curve, straight at first, close over the edge and down behind it.
	plan(from: Vec, hold: Hold) {
		const a = (from.x - hold.at.x) * hold.out.x + (from.z - hold.at.z) * hold.out.z
		const b = (hold.at.x - hold.to.x) * hold.out.x + (hold.at.z - hold.to.z) * hold.out.z
		if (a < 0.05 || b < 0.05) return this.straight(from, hold.to, 0.3)
		const share = a / (a + b)
		const level = from.y + (hold.to.y - from.y) * share + 0.25
		this.spot.x = from.x + (hold.to.x - from.x) * share
		this.spot.z = from.z + (hold.to.z - from.z) * share
		return (
			Array.some(OVER, up => {
				this.spot.y = larger(hold.at.y + up, level)
				const high = this.through(from, hold.to) - hold.at.y - up
				if (high > 0.15 && from.y < hold.at.y) {
					this.spot.y = larger(this.spot.y - high + 0.1, hold.at.y + 0.5)
					this.through(from, hold.to)
				}
				return this.free(from, hold.to)
			}) || Array.some(ROUND, round => this.roundEdge(from, hold, round))
		)
	}

	private roundEdge(from: Vec, hold: Hold, round: {readonly out: number; readonly up: number}) {
		this.tried.put(
			hold.at.x + hold.out.x * round.out,
			larger(hold.to.y + round.up, from.y + 0.7),
			hold.at.z + hold.out.z * round.out
		)
		return this.free(from, hold.to)
	}

	// Bent so that it goes through a spot; how high it comes, if it goes over both of its ends.
	private through(from: Vec, to: Vec) {
		const before = exactHypot(this.spot.x - from.x, this.spot.y - from.y, this.spot.z - from.z)
		const t = before / (before + exactHypot(to.x - this.spot.x, to.y - this.spot.y, to.z - this.spot.z))
		const u = 1 - t
		const share = 1 / (2 * t * u)
		this.tried.put(
			(this.spot.x - u * u * from.x - t * t * to.x) * share,
			(this.spot.y - u * u * from.y - t * t * to.y) * share,
			(this.spot.z - u * u * from.z - t * t * to.z) * share
		)
		const y: number = this.tried.y
		return y > larger(from.y, to.y) ? (from.y * to.y - y * y) / (from.y + to.y - 2 * y) : -Infinity
	}

	// With nothing to go over, an arch.
	straight(from: Vec, to: Vec, up: number) {
		return Array.some(FOUR, nth => {
			this.tried.put((from.x + to.x) / 2, larger(from.y, to.y) + up + nth * 0.8, (from.z + to.z) / 2)
			return this.free(from, to)
		})
	}

	// Whether that bend gets him there too.
	bends(from: Vec, bend: Vec, to: Vec) {
		this.tried.set(bend)
		return this.free(from, to)
	}

	private free(from: Vec, to: Vec) {
		const bend = this.tried
		const near = Array.filter(
			this.close,
			solid =>
				solid.x0 <= larger(larger(from.x, bend.x), to.x) + 0.4 &&
				solid.x1 >= smaller(smaller(from.x, bend.x), to.x) - 0.4 &&
				solid.z0 <= larger(larger(from.z, bend.z), to.z) + 0.4 &&
				solid.z1 >= smaller(smaller(from.z, bend.z), to.z) - 0.4 &&
				solid.y0 <= larger(from.y, bend.y) + 1.9 &&
				solid.y1 >= smaller(from.y, to.y)
		)
		const steps = Math.ceil((bend.distance(from) + to.distance(bend)) / 0.3)
		for (const nth of Array.range(1, steps)) {
			const t = nth / steps
			const u = 1 - t
			const x = u * u * from.x + 2 * u * t * bend.x + t * t * to.x
			const y = u * u * from.y + 2 * u * t * bend.y + t * t * to.y
			const z = u * u * from.z + 2 * u * t * bend.z + t * t * to.z
			if (this.land.floor(x, z, y + 0.35) > y + 0.3 || this.hits(near, x, y, z)) return false
		}
		this.start.set(from)
		this.bend.set(bend)
		return true
	}

	private hits(near: readonly Solid[], x: number, y: number, z: number) {
		return Array.some(
			near,
			solid => solid.y1 >= y + 0.02 && solid.y0 <= y + TALL && solid.away(x, z, this.out).d < WIDE
		)
	}

	keep(tape: Tape) {
		const x = tape.num(this.atX)
		const z = tape.num(this.atZ)
		if (tape.loads && x < 1e9) this.gather(x, z)
	}
}
