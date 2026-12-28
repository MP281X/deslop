// Where a hook holds and where whoever hangs on it can land: tops he can stand on, and a free way there.
import {Array, Number, Tuple, Option, Predicate} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Land} from './land.ts'
import {clamp, larger, smaller} from './math.ts'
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
// Allow for a step between seeing the sign and sending the throw.
const ROPE = REACH + 1.5
const CLOCK = Array.makeBy(6, index => (index * Math.PI) / 6)
// Right under a wall the way goes round the edge: how high over it and how far out.
const ROUND = Array.flatMap(Array.range(0, 5), nth => [
	{out: 0.75, up: 0.5 + nth * 0.55},
	{out: 1.5, up: 0.5 + nth * 0.55}
])

// What the hook takes: a place on the edge of a roof, or an enemy.
const TRIES = Array.range(0, OVER.length + Number.increment(ROUND.length))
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
export function bare(solid: Solid) {
	return solid.name === 'stem' || solid.name === 'crown' || isSlanted(solid)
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
	work = 0
	private bar = Option.none<Solid>()
	private readonly points = Array.empty<Vec>()
	private readonly tried = new Vec()

	constructor(land: Land) {
		this.land = land
	}

	gather(x: number, z: number) {
		this.atX = x
		this.atZ = z
		this.close = this.land.holds(x, z, ROPE)
	}

	// Good enough to stand on: one level or one even slope that holds his feet, a body's room to every wall, dry.
	isGood(place: Vec, close: readonly Solid[] = this.close, lip = Option.none<Hold>()) {
		if (!this.land.returns(place)) return false
		const edge = Option.getOrUndefined(lip)
		if (Math.abs(this.land.floor(place.x, place.z, place.y + 0.1) - place.y) > 0.06) return false
		if (this.land.water(place.x, place.z) > place.y - 0.2) return false
		const depth = Predicate.isUndefined(edge)
			? 9
			: (edge.at.x - place.x) * edge.out.x + (edge.at.z - place.z) * edge.out.z
		const sides = Array.map(CLOCK, angle => {
			const x = exactSin(angle) * 0.42
			const z = exactCos(angle) * 0.42
			// By the lip only the inward foot needs ground beneath it.
			const out = x * (edge?.out.x ?? 0) + z * (edge?.out.z ?? 0)
			if (Math.abs(out) > depth - 0.03) {
				const sign = out > 0 ? -1 : 1
				const rise = Math.abs(this.rise(place, x * sign, z * sign))
				return {even: rise <= 0.435, flat: rise <= 0.16}
			}
			const a = this.rise(place, x, z)
			const b = this.rise(place, -x, -z)
			return {even: Math.abs(a + b) < 0.1 && Math.abs(a - b) < 0.87, flat: Math.abs(a) <= 0.16 && Math.abs(b) <= 0.16}
		})
		const flat = Array.every(sides, side => side.flat)
		const even = Array.every(sides, side => side.even)
		return (
			(flat || (even && !this.land.slick(place.x, place.z, place.y))) &&
			!Array.some(
				close,
				solid =>
					solid.y1 >= place.y + 0.3 &&
					solid.y0 <= place.y + 1.95 &&
					(isSlanted(solid)
						? solid.gap(place.x, Number.increment(place.y), place.z, this.out)
						: solid.away(place.x, place.z, this.out)
					).d < ROOM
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
			Number.between(this.spot.distance(this.eye), {maximum: ROPE, minimum: LEAST}) &&
			!Array.some(this.close, solid => this.cut.through(solid, this.eye, this.spot, 0.02))
		)
	}

	// The way there: one curve, straight at first, close over the edge and down behind it.
	plan(from: Vec, hold: Hold, options: {readonly over: boolean}) {
		return Array.some(TRIES, n => this.way(n, from, hold) === 1 && (!options.over || this.clears(hold)))
	}

	// A lip between the shoulder and the hook is fine if the rope clears it
	// at the bend of this particular flight.
	clears(hold: Hold) {
		this.spot.sum(hold.at, hold.out, 0.08).y += 0.06
		return !Array.some(this.close, solid => this.cut.through(solid, this.bend, this.spot, 0.02))
	}

	inReach(from: Vec, at: Vec, route: {readonly over: boolean}) {
		this.eye.put(from.x, from.y + 1.45, from.z)
		return Number.between(this.eye.distance(at), {maximum: ROPE, minimum: route.over ? LEAST : 0})
	}

	// One try at the curve. A phone may budget the tries over multiple pictures;
	// when the hook is thrown the simulation always finds the first free one.
	way(n: number, from: Vec, hold: Hold) {
		const a = (from.x - hold.at.x) * hold.out.x + (from.z - hold.at.z) * hold.out.z
		const b = (hold.at.x - hold.to.x) * hold.out.x + (hold.at.z - hold.to.z) * hold.out.z
		if (a < 0.05 || b < 0.05) {
			if (n > 3) return -1
			return this.arc(from, hold.to, 0.3, n) ? 1 : 0
		}
		const up = OVER[n]
		if (Predicate.isUndefined(up)) {
			return this.steep(n - OVER.length, from, hold)
		}
		const share = a / (a + b)
		const level = from.y + (hold.to.y - from.y) * share + 0.25
		this.spot.x = from.x + (hold.to.x - from.x) * share
		this.spot.z = from.z + (hold.to.z - from.z) * share
		this.spot.y = larger(hold.at.y + up, level)
		const high = this.through(from, hold.to) - hold.at.y - up
		if (high > 0.15 && from.y < hold.at.y) {
			this.spot.y = larger(this.spot.y - high + 0.1, hold.at.y + 0.5)
			this.through(from, hold.to)
		}
		return this.free(from, hold.to) ? 1 : 0
	}

	private steep(index: number, from: Vec, hold: Hold) {
		const round = ROUND[index]
		if (Predicate.isUndefined(round)) {
			const extra = index - ROUND.length
			if (extra > 1) return -1
			this.tried.between(from, hold.to, 0.12).y = larger(from.y, hold.to.y) + (extra === 1 ? 5 : 2.5)
			return this.free(from, hold.to) ? 1 : 0
		}
		return this.roundEdge(from, hold, round) ? 1 : 0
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
		return Array.some(FOUR, n => this.arc(from, to, up, n))
	}

	private arc(from: Vec, to: Vec, up: number, nth: number) {
		this.tried.put((from.x + to.x) / 2, larger(from.y, to.y) + up + nth * 0.8, (from.z + to.z) / 2)
		return this.free(from, to)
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
		const steps = smaller(400, Math.ceil((bend.distance(from) + to.distance(bend)) / 0.3))
		const line = Array.makeBy(steps, index => {
			const t = Number.increment(index) / steps
			const u = 1 - t
			const point = this.points[index] ?? new Vec()
			this.points[index] = point
			return point.put(
				u * u * from.x + 2 * u * t * bend.x + t * t * to.x,
				u * u * from.y + 2 * u * t * bend.y + t * t * to.y,
				u * u * from.z + 2 * u * t * bend.z + t * t * to.z
			)
		})
		// Give him the first metre to leave a wall already touching him.
		const inWay = (solid: Solid, points: readonly Vec[]) => {
			const skip = points[0] === line[0] && this.hits(solid, from) ? 3 : 0
			return Array.some(points, (p, i) => i >= skip && this.hits(solid, p))
		}
		this.bar = Option.filter(this.bar, solid => Array.some(near, one => one === solid))
		if (Option.exists(this.bar, solid => inWay(solid, line))) {
			this.work -= 1.5
			return false
		}
		this.work -= 2 + near.length * 0.1
		for (const part of Array.chunksOf(line, 8)) {
			for (const wall of near) {
				if (inWay(wall, part)) {
					this.bar = Option.some(wall)
					return false
				}
			}
		}
		for (const p of line) {
			this.work -= 1.3
			if (this.land.floor(p.x, p.z, p.y + 0.35) > p.y + 0.3) return false
		}
		this.start.set(from)
		this.bend.set(bend)
		return true
	}

	private hits(solid: Solid, p: Vec) {
		if (solid.y1 < p.y + 0.02 || solid.y0 > p.y + TALL || !solid.beside(p.x, p.z, 0.35)) return false
		return (
			(isSlanted(solid)
				? solid.gap(p.x, clamp(solid.centre.y, p.y + 0.3, p.y + 1.6), p.z, this.out)
				: solid.away(p.x, p.z, this.out)
			).d < WIDE
		)
	}

	keep(tape: Tape) {
		const x = tape.num(this.atX)
		const z = tape.num(this.atZ)
		if (tape.loads && x < 1e9) this.gather(x, z)
	}
}
