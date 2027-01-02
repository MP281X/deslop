// A free way through the air from one place to another, and whether anything stands before a rope.
import {Array, Number, Option} from 'effect'

import {exactHypot} from './exact.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land} from './land.ts'
import {clamp, larger, smaller} from './math.ts'
import type {Flat} from './math.ts'
import {Cut, Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'

// How wide and how high a body is on its way.
const WIDE = 0.345
const TALL = 1.85
// How near a rope may pass by something.
const GROWN = 0.02
// How far a rope gets, in metres: to a friend, a hold of the land and an enemy, and what it may lose until it bites.
export const ROPE = {friend: 30, hold: 27, least: 3, prey: 12, slack: 1.5} as const

// What bends the way, one after the other: at which share of it, from its lower end, how far over its upper one, and how
// far aside for every metre of it. A low arch, a little round what stands before him, or steeply up first and over the
// edge.
export const LOW_BEND = 0.3
const BENDS = [
	{aside: 0, share: 0.5, up: LOW_BEND},
	{aside: 0.18, share: 0.5, up: 0.3},
	{aside: -0.18, share: 0.5, up: 0.3},
	{aside: 0.42, share: 0.5, up: 0.3},
	{aside: -0.42, share: 0.5, up: 0.3},
	{aside: 0, share: 0.35, up: 1.2},
	{aside: 0, share: 0.2, up: 3},
	{aside: 0, share: 0.5, up: 4},
	{aside: 0, share: 0.35, up: 5.5}
] as const

// Most things lie nowhere near a line.
function isBetween(solid: Solid, from: Vec, to: Vec, wide = GROWN) {
	return (
		solid.x0 <= larger(from.x, to.x) + wide &&
		solid.x1 >= smaller(from.x, to.x) - wide &&
		solid.z0 <= larger(from.z, to.z) + wide &&
		solid.z1 >= smaller(from.z, to.z) - wide &&
		solid.y0 <= larger(from.y, to.y) + wide &&
		solid.y1 >= smaller(from.y, to.y) - wide
	)
}

export function shoulderOf(place: Vec, out: Vec) {
	return out.put(place.x, place.y + 1.45, place.z)
}

export class Passage {
	readonly from = new Vec()
	readonly bend = new Vec()
	private readonly tried = new Vec()
	private readonly eye = new Vec()
	private readonly low = new Vec()
	private readonly past = new Vec()
	private readonly land: Land
	private readonly cut = new Cut()
	private readonly out = new Way()
	private close: readonly Solid[] = []
	// What stood before the last one that was hidden: mostly it hides the next one too.
	private before = Option.none<Solid>()

	constructor(land: Land) {
		this.land = land
	}

	gather(at: Vec, to = at) {
		// All bends lie within 0.6 lengths of the midpoint. Include the
		// landing offset without sweeping an entire 280 m square per aim.
		this.around({x: (at.x + to.x) / 2, z: (at.z + to.z) / 2}, 0.6 * at.distance(to) + 6)
	}

	// For many ropes from one place.
	around(at: Flat, radius: number) {
		this.close = this.land.near(at.x, at.z, radius)
		this.before = Option.none()
	}

	// Nothing stands between his shoulder and what he throws at.
	sees(from: Vec, at: Vec) {
		shoulderOf(from, this.eye)
		return this.clear(this.eye, at)
	}

	// What a rope thrown that way meets first, a little before it. What reaches into the last `own` of its way does not
	// count: that is what it holds on to.
	meets(from: Vec, to: Vec, own = 0) {
		const first = {share: 1}
		const normal = new Vec()
		for (const solid of this.close) {
			if (
				isBetween(solid, from, to) &&
				this.cut.through(solid, from, to) &&
				this.cut.from > 0 &&
				this.cut.to <= 1 - own &&
				this.cut.from < first.share
			) {
				first.share = this.cut.from
				normal.set(this.cut.normal)
			}
		}
		return first.share < 1 ? Option.some(new Vec().between(from, to, first.share).add(normal, 0.03)) : Option.none()
	}

	// Nothing stands so near to that line. What he leans on already or is drawn to only bars it if the line itself runs into
	// it.
	clear(from: Vec, at: Vec, wide = GROWN) {
		if (Option.exists(this.before, solid => this.bars(solid, from, at, wide))) return false
		this.before = Array.findFirst(this.close, solid => this.bars(solid, from, at, wide))
		return Option.isNone(this.before) && !Option.exists(this.land.country, country => !country.map.clears(from, at, 0))
	}

	private bars(solid: Solid, from: Vec, at: Vec, wide: number) {
		if (!isBetween(solid, from, at, wide) || !this.cut.through(solid, from, at, wide)) return false
		return (
			wide === GROWN ||
			(this.cut.from > 0 && solid.gap(at.x, at.y, at.z, this.out).d >= BODY_RADIUS) ||
			this.cut.through(solid, from, at, GROWN)
		)
	}

	// Whether he who goes that way swings under a hold and up again behind it, so high over the floor he leaves.
	swings(from: Vec, at: Vec, way: Flat & {readonly floor: number}) {
		const ahead = (at.x - from.x) * way.x + (at.z - from.z) * way.z
		const deep = smaller(at.distance(from), larger(3, at.y - way.floor - 1.9))
		this.low.put(from.x + way.x * ahead, at.y - deep, from.z + way.z * ahead)
		this.past
			.put(way.x, 0, way.z)
			.scale(deep * 0.5)
			.add(this.low)
		this.past.y += deep * 0.14
		return this.clear(from, this.low, BODY_RADIUS) && this.clear(this.low, this.past, BODY_RADIUS)
	}

	// The first bend that gets a body there.
	leads(from: Vec, to: Vec) {
		const low = from.y < to.y ? from : to
		const high = low === from ? to : from
		return Array.some(BENDS, by => {
			const x = high.x - low.x
			const z = high.z - low.z
			this.tried.put(
				low.x + x * by.share + z * by.aside,
				high.y + by.up + larger(0, exactHypot(x, z) - 40) * 0.09,
				low.z + z * by.share - x * by.aside
			)
			return this.free(from, to)
		})
	}

	// End in mid-air on a rising tangent. A bend above the destination
	// would double back on itself when the throw starts below the hold.
	rises(from: Vec, to: Vec) {
		this.tried.between(from, to, 0.5)
		this.tried.y += smaller(0.65, larger(0, to.y - from.y) * 0.28)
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
				solid.y0 <= larger(bend.y, larger(from.y, to.y)) + TALL &&
				solid.y1 >= smaller(from.y, to.y)
		)
		// Bound spacing even at the fast end of an asymmetric curve.
		const steps = Math.ceil((2 * larger(bend.distance(from), to.distance(bend))) / 0.16)
		const line = Array.makeBy(steps, index => {
			const t = Number.increment(index) / steps
			const u = 1 - t
			return new Vec(
				u * u * from.x + 2 * u * t * bend.x + t * t * to.x,
				u * u * from.y + 2 * u * t * bend.y + t * t * to.y,
				u * u * from.z + 2 * u * t * bend.z + t * t * to.z
			)
		})
		if (
			Array.some(near, solid => {
				// Allow departure from contact, never a free first metre through the wall.
				const touching = this.hits(solid, from)
				return Array.some(line, (p, i) => this.hits(solid, p) && !(touching && i === 0))
			}) ||
			Array.some(line, p => this.land.floor(p.x, p.z, p.y + 0.35) > p.y + 0.3)
		) {
			return false
		}
		this.from.set(from)
		this.bend.set(bend)
		return true
	}

	private hits(solid: Solid, p: Vec) {
		if (solid.y1 < p.y + 0.02 || solid.y0 > p.y + TALL || !solid.beside(p.x, p.z, WIDE)) return false
		return (
			(solid.axes[1].y === 1
				? solid.away(p.x, p.z, this.out)
				: solid.gap(p.x, clamp(solid.centre.y, p.y + 0.3, p.y + 1.6), p.z, this.out)
			).d < WIDE
		)
	}

	// Nothing solid where his body would be.
	fits(at: Vec) {
		return !Array.some(this.close, solid => this.hits(solid, at)) && this.land.floor(at.x, at.z, at.y + 0.9) < at.y
	}

	// Room for somebody to stand, level with who stands beside it but for the slope of a street, and dry.
	stands(at: Vec) {
		const y = this.land.floor(at.x, at.z, at.y + 0.65)
		if (!(Math.abs(y - at.y) <= 1) || this.land.water(at.x, at.z) > y - 0.2) {
			return Option.none<number>()
		}
		return Array.some(
			this.close,
			solid =>
				solid.y1 > y + 0.35 &&
				solid.y0 < y + TALL &&
				solid.beside(at.x, at.z, 0.45) &&
				solid.gap(at.x, clamp(solid.centre.y, y + 0.4, y + 1.6), at.z, this.out).d < 0.45
		)
			? Option.none<number>()
			: Option.some(y)
	}
}
