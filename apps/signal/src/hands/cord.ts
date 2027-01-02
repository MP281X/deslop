// The rope from a hand to its hook: a black whip of ink. It is cracked out in a wave, snaps taut where it bites, and its
// tip closes round what it hit. Only looks: when it bites and where it pulls to is the hook's affair.
import {Array, Function, Number, Option, Predicate} from 'effect'

import type {Lens} from './lens.ts'

import {channels, dyesOf} from '#figure/dyes.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, ease, forRange, larger, smaller, smooth} from '#rules/math.ts'
import {UP, Vec} from '#rules/vector.ts'

const PER = 8
// Corners of all ropes together: a rope takes 372, and eight friends play.
const MOST = 3072
// How much of the grip on the hold is lost each second once he has let go.
const LOOSENS = 2.2
// The rope of who has no colour.
const BONE = [0.96, 0.9, 0.8] as const
const KNOTS = 26
// How thick each strand is, how far it winds round the middle, how often, and where on the way round it starts.
const STRANDS: readonly Strand[] = [
	{far: 0.004, half: 0.03, start: 0, turns: 1.5},
	{far: 0.034, half: 0.008, start: 2.1, turns: 5}
]
// Splinters that stand off a rope, and strands that close round its hold.
const SPARKS = Array.range(0, 1)
const CLAWS = Array.range(0, 4)

type Strand = {readonly far: number; readonly half: number; readonly start: number; readonly turns: number}

// Somebody the rope holds: the middle of him, and how far before it his skin is.
export type Held = {readonly at: Vec; readonly deep: number}

// The same number, 0 to 1, for the same line of the same drawing.
function chance(seed: number) {
	const value = Math.sin(seed * 127.1) * 43_758.547
	return value - Math.floor(value)
}

export class Cord {
	readonly end = new Vec()
	readonly hand = new Vec()
	// Where it bit and which way it went in: that stays on the stone a while after he has let go.
	readonly bite = new Vec()
	readonly into = new Vec()
	grip = 0
	// Seconds since it was thrown, and since it came to its hold, below 0 until then.
	age = 0
	held = -1
	// 1 while it is out, then down to 0.
	live = 0
	// He hangs on it.
	private hung = false
	readonly seed: number

	constructor(seed: number) {
		this.seed = seed
	}

	// `by` is how far he is shown from where his body is.
	step(body: Fighter, by: Vec, dt: number, prey: Option.Option<Held> = Option.none()) {
		const [left] = body.rig.arms
		left.hand.point(this.hand, 0, -0.07, 0.01).add(by)
		if (body.hook.taut) this.cast(body, dt, prey)
		else this.reel(dt)
	}

	// Thrown again before the last one was back, or while he still hung on it.
	private isAnother(body: Fighter) {
		return this.held >= 0 && (body.hook.flying || (this.hung && !body.hook.swings))
	}

	private cast(body: Fighter, dt: number, prey: Option.Option<Held>) {
		if (this.live < 1 || this.isAnother(body)) {
			this.age = 0
			this.held = -1
			this.grip = 0
			this.live = 1
		}
		this.hung = body.hook.swings
		this.age += dt
		const held = body.hook.vaults ? Option.none<Held>() : prey
		const at = Option.match(held, {onNone: () => body.hook.at, onSome: one => one.at})
		this.end.difference(this.hand, at)
		const far = this.end.length()
		const deep = Option.match(held, {onNone: Function.constant(0), onSome: one => smaller(one.deep, far * 0.5)})
		this.end.scale(deep / larger(far, 1e-6)).add(at)
		const flight: number = body.hook.flight
		this.end.between(this.hand, this.end, this.held < 0 ? larger(ease(this.age / flight), 0.2) : 1)
		if (this.held < 0 && (this.age < flight || body.hook.flying)) return
		if (this.held < 0) this.into.difference(this.end, this.hand).unit()
		this.held = larger(0, this.held) + dt
		this.bite.set(this.end)
		this.grip = 1
	}
	private reel(dt: number) {
		if (this.grip > 0) {
			this.held += dt
			this.grip = larger(0, this.grip - dt * LOOSENS)
		}
		if (this.live > 0) {
			this.age += dt
			this.live = larger(0, this.live - dt * 5)
			this.end.between(this.end, this.hand, smaller(1, dt * 14))
		}
	}
}

// Bands of ink that always face the eye.
export class CordStrokes {
	count = 0
	readonly data = new Float32Array(PER * MOST)
	private readonly eye = new Vec()
	private readonly across = new Vec()
	private readonly along = new Vec()
	private readonly edge = new Vec()
	private readonly way = new Vec()
	private readonly side = new Vec()
	private readonly over = new Vec()
	private readonly spine: readonly Vec[] = Array.makeBy(KNOTS, () => new Vec())
	private readonly line: readonly Vec[] = Array.makeBy(KNOTS, () => new Vec())
	private grain = 0
	private lit: readonly number[] = BONE
	private still = false

	begin(lens: Lens, eye: Vec, options: {readonly still: boolean}) {
		this.count = 0
		this.grain = lens.grain
		this.eye.set(eye)
		this.still = options.still
	}

	add(cord: Cord, colour: number) {
		this.lit = Option.match(dyesOf(colour), {onNone: Function.constant(BONE), onSome: dyes => channels(dyes.main)})
		if (cord.grip > 0) {
			this.frame(this.way.set(cord.into))
			for (const nth of CLAWS) this.claw(cord, nth)
		}
		const far = this.way.difference(cord.end, cord.hand).length()
		if (cord.live > 0 && far >= 0.05) this.rope(cord, far)
	}

	private rope(cord: Cord, far: number) {
		this.frame(this.way.scale(1 / far))
		this.whip(cord, far)
		for (const strand of STRANDS) this.strand(cord, strand, far)
		if (!this.still) for (const nth of SPARKS) this.spark(cord, nth)
	}

	// What lies across a line of ink.
	private frame(way: Vec) {
		this.side.cross(way, UP)
		// Straight up nothing lies across: any side will do.
		if (this.side.length() < 0.05) this.side.put(1, 0, 0)
		this.side.unit()
		this.over.cross(this.side, way)
	}

	// The middle of the rope. A wide swing runs down it and dies away, then small waves go back to the hand, always moving.
	private whip(cord: Cord, far: number) {
		const time = this.still ? 0 : cord.age
		const loose = this.still ? 0 : (1 - smooth(cord.age, 0, 0.45)) * smaller(1.2, far * 0.13) + (1 - cord.live) * 0.5
		// Taut once it has bitten: then it only hums.
		const slack = 1 - 0.86 * smooth(cord.held, 0, 0.16)
		const writhe = smaller(0.26, 0.09 + far * 0.014) * slack
		const hand = cord.seed % 2 === 0 ? 1 : -1
		Array.forEach(this.spine, (knot, nth) => {
			const share = nth / Number.decrement(KNOTS)
			// Held at both ends.
			const free = Math.sin(Math.PI * share)
			const swing = loose * free * Math.sin(share * 7.5 - time * 34 + 1.2)
			const phase = share * larger(6, far * 1.5) + time * 21 + cord.seed
			const x = hand * swing + writhe * free * Math.sin(phase)
			const y = loose * free * 0.85 * Math.cos(share * 5 - time * 27) + writhe * free * Math.cos(phase * 0.83 + 1.1)
			knot.between(cord.hand, cord.end, share).add(this.side, x).add(this.over, y)
		})
	}

	private strand(cord: Cord, strand: Strand, far: number) {
		const time = this.still ? 0 : cord.age
		const turns = strand.turns * clamp(far / 9, 0.5, 2) * 2 * Math.PI
		Array.forEach(this.line, (knot, nth) => {
			const share = nth / Number.decrement(KNOTS)
			const angle = strand.start + share * turns - time * 15
			const out =
				strand.far * smooth(Math.sin(Math.PI * share), 0, 0.45) * (1 + 0.35 * Math.sin(share * 23 + time * 31))
			const from = this.spine[nth] ?? cord.end
			knot.sum(from, this.side, Math.cos(angle) * out).add(this.over, Math.sin(angle) * out)
		})
		this.band(this.line, {
			// A whip: thick at the hand, drawn out to its tip, uneven like a loaded brush.
			half: share => strand.half * (1.15 - 0.75 * share) * (1 + 0.16 * Math.sin(share * 19 + strand.start)),
			worn: share => 0.25 + 0.5 * share
		})
	}

	// A crooked splinter of ink that stands off the rope for one drawing.
	private spark(cord: Cord, nth: number) {
		// Drawn anew fourteen times a second.
		const seed = Math.floor(cord.age * 14) * 7 + nth * 3.7 + cord.seed
		const from = this.spine[2 + Math.floor(chance(seed) * (KNOTS - 5))]
		if (Predicate.isUndefined(from)) return
		const angle = chance(seed + 1.7) * 2 * Math.PI
		const long = 0.14 + 0.3 * chance(seed + 2)
		const line = Array.makeBy(4, step => {
			const bent = angle + (step % 2 === 0 ? 0.5 : -0.5)
			return new Vec()
				.sum(from, this.way, (step / 3) * long * 0.9)
				.add(this.side, Math.cos(bent) * long * (step / 3))
				.add(this.over, Math.sin(bent) * long * (step / 3))
		})
		this.band(line, {half: share => 0.009 * (1 - share * 0.85), worn: share => share})
	}

	// Where it bites the strands burst apart, then close round the hold and stay there.
	private claw(cord: Cord, nth: number) {
		const seed = cord.seed + nth * 5.3
		const opens = this.still ? 1 : ease(cord.held / 0.07)
		const shuts = this.still ? 1 : smooth(cord.held, 0.1, 0.3)
		const angle = ((nth + 0.6 * chance(seed)) / CLAWS.length) * 2 * Math.PI
		const wide = (0.34 + 0.16 * chance(seed + 1.7)) * opens * (1 + 1.7 * (1 - shuts))
		const deep = (0.4 + 0.35 * chance(seed + 2)) * shuts - 0.5 * (1 - shuts) * opens
		const curl = (this.still ? 0 : Math.sin(cord.held * 9 + seed) * 0.16) + 1.3 * shuts
		const line = Array.makeBy(7, step => {
			const share = step / 6
			const turn = angle + curl * share
			const out = wide * Math.sin(smaller(1, share * 1.7) * Math.PI * 0.5)
			return new Vec()
				.sum(cord.bite, cord.into, deep * share * share - 0.02)
				.add(this.side, Math.cos(turn) * out)
				.add(this.over, Math.sin(turn) * out)
		})
		// Its ink dries up as the grip loosens.
		const thick = 0.03 * ease(cord.grip)
		this.band(line, {half: share => thick * (1 - share * 0.82), worn: share => share * 0.8 + 0.6 * (1 - cord.grip)})
	}

	private band(
		points: readonly Vec[],
		look: {readonly half: (share: number) => number; readonly worn: (share: number) => number}
	) {
		if (this.count + points.length * 2 + 2 > MOST) return
		const joins = this.count > 0
		if (joins) this.repeat()
		const last = Number.decrement(points.length)
		forRange(0, points.length, nth => {
			const at = points[nth]
			const before = points[larger(0, Number.decrement(nth))]
			const after = points[smaller(last, Number.increment(nth))]
			if (Predicate.isUndefined(at) || Predicate.isUndefined(before) || Predicate.isUndefined(after)) return
			const share = nth / last
			this.along.difference(this.eye, at)
			const wide = larger(look.half(share), this.along.length() * this.grain * 0.7)
			this.across.cross(this.across.difference(after, before), this.along).unit().scale(wide)
			const worn = look.worn(share)
			this.corner(at, -1, worn)
			if (nth === 0 && joins) this.corner(at, -1, worn)
			this.corner(at, 1, worn)
		})
	}

	private corner(at: Vec, side: number, worn: number) {
		this.edge.sum(at, this.across, side)
		this.data.set([this.edge.x, this.edge.y, this.edge.z, side, ...this.lit, worn], this.count * PER)
		this.count = Number.increment(this.count)
	}

	// Two bands in one strip.
	private repeat() {
		this.data.copyWithin(this.count * PER, Number.decrement(this.count) * PER, this.count * PER)
		this.count = Number.increment(this.count)
	}
}
