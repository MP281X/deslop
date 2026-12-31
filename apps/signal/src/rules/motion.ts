// What a move wants of the body: a few poses at a few moments. How it gets there is the body's own affair.
import {Array, Function, Number, Option, Predicate, Record, Schema, String, Struct} from 'effect'

import {exactSin} from './exact.ts'
import type {Two, Vec3} from './math.ts'
import {clamp, larger, RAD, smaller} from './math.ts'
import {Vec} from './vector.ts'

const THROWN: Quarters = [0, 0, 0, 0]
const UNTORN: Quarters = [90, 91, 92, 93]
const UNTURNED: readonly [Vec3, Vec3] = [
	[0, 0, 0],
	[0, 0, 0]
]
const UNSTEPPED: readonly StepOptions[] = []
const LEVEL: Two = [0, 0]
// Seconds by which each part of the body is ahead of the move's own clock.
const LEADS = {blade: -0.008, chest: 0.02, grip: 0, hips: 0.045, look: 0.05, palm: -0.01, place: 0.035}
const NEVER: Two = [Infinity, Infinity]
const PARTS = Struct.keys(LEADS)

// Who says nothing of it looks straight ahead. The palm is the hand that holds nothing, from between the shoulders: who
// holds with both never moves it.
export type PoseShape = Partial<{readonly look: readonly [number, number]; readonly palm: Vec3}> & {
	readonly blade: Vec3
	readonly chest: Vec3
	readonly grip: Vec3
	readonly hips: Vec3
	readonly place: Vec3
}

// Metres for the hips' place and the hands, yaw, pitch and roll elsewhere.
export class Pose {
	readonly blade = new Vec()
	readonly chest = new Vec()
	readonly grip = new Vec()
	readonly hips = new Vec()
	readonly look = new Vec()
	readonly palm = new Vec()
	readonly place = new Vec()

	// The hand that holds nothing goes all the way, the rest by its own share.
	towards(to: Pose, share: number, free = share) {
		for (const part of PARTS) this[part].between(this[part], to[part], part === 'palm' ? free : share)
	}
}

function turned(degrees: Vec3) {
	return new Vec(degrees[0] * RAD, degrees[1] * RAD, degrees[2] * RAD)
}

export function pose(shape: PoseShape) {
	const made = new Pose()
	made.blade.set(turned(shape.blade))
	made.chest.set(turned(shape.chest))
	made.grip.put(shape.grip[0], shape.grip[1], shape.grip[2])
	made.hips.set(turned(shape.hips))
	const [x, y, z] = shape.palm ?? [0.4, -0.5, 0.1]
	const [yaw, pitch] = shape.look ?? [0, 0]
	made.palm.put(x, y, z)
	made.look.put(yaw * RAD, pitch * RAD, 0)
	made.place.put(shape.place[0], shape.place[1], shape.place[2])
	return made
}

type Knot = {readonly t: number; readonly value: Vec}

// How steeply a number passes through a key: never beyond its neighbours.
function steepness(before: number, after: number) {
	if (before * after <= 0) return 0
	const a = Math.abs(before)
	const b = Math.abs(after)
	return (Math.sign(before) * 3 * before * after) / (larger(a, b) + 2 * smaller(a, b))
}

function slopeAt(knots: readonly Knot[], index: number) {
	const knot = knots[index]
	const before = knots[Number.decrement(index)]
	const after = knots[Number.increment(index)]
	if (Predicate.isUndefined(knot) || Predicate.isUndefined(before) || Predicate.isUndefined(after)) return new Vec()
	const rise = new Vec().difference(knot.value, before.value)
	const fall = new Vec().difference(after.value, knot.value)
	const early = knot.t - before.t
	const late = after.t - knot.t
	return new Vec(
		steepness(rise.x / early, fall.x / late),
		steepness(rise.y / early, fall.y / late),
		steepness(rise.z / early, fall.z / late)
	)
}

// The smooth way from one key to the next.
class Span {
	readonly end: number
	private readonly from: Vec
	private readonly fromSlope: Vec
	private readonly start: number
	private readonly time: number
	private readonly to: Vec
	private readonly toSlope: Vec

	constructor(knots: readonly Knot[], from: Knot, to: Knot, index: number) {
		this.start = from.t
		this.end = to.t
		this.time = to.t - from.t
		this.from = from.value
		this.to = to.value
		this.fromSlope = slopeAt(knots, index).scale(this.time)
		this.toSlope = slopeAt(knots, Number.increment(index)).scale(this.time)
	}

	write(out: Vec, time: number) {
		if (this.time === 0) {
			out.set(this.from)
			return
		}
		const u = clamp((time - this.start) / this.time)
		const u2 = u * u
		const u3 = u2 * u
		const a = 1 + (2 * u3 - 3 * u2)
		const b = u3 - 2 * u2 + u
		const c = 3 * u2 - 2 * u3
		const d = u3 - u2
		out.put(
			a * this.from.x + b * this.fromSlope.x + c * this.to.x + d * this.toSlope.x,
			a * this.from.y + b * this.fromSlope.y + c * this.to.y + d * this.toSlope.y,
			a * this.from.z + b * this.fromSlope.z + c * this.to.z + d * this.toSlope.z
		)
	}
}

class Track {
	private readonly early: readonly Span[]
	private readonly last: Span

	constructor(first: Knot, rest: readonly Knot[]) {
		const knots = [first, ...rest]
		const spans = Array.map(rest, (to, index) => new Span(knots, knots[index] ?? first, to, index))
		this.early = Array.dropRight(spans, 1)
		this.last = spans[this.early.length] ?? new Span(knots, first, first, 0)
	}

	write(out: Vec, time: number) {
		for (const span of this.early) {
			if (time <= span.end) {
				span.write(out, time)
				return
			}
		}
		this.last.write(out, time)
	}
}

export type KeyShape = Partial<PoseShape> & {readonly t: number}
export type WholeKey = PoseShape & {readonly t: number}
// The first one is whole, and at the beginning if nothing is said.
export type KeyShapes = readonly [Partial<WholeKey> & PoseShape, ...KeyShape[]]
export type Key = {readonly pose: Pose; readonly t: number}

export type Keyed = readonly [Key, ...Key[]]

function tracksOf(keys: Keyed, options: {readonly even: boolean}) {
	return Array.map(PARTS, part => {
		const [first, ...rest] = Array.map(keys, key => ({t: key.t, value: key.pose[part]}))
		return {lead: options.even ? 0 : LEADS[part], part, track: new Track(first, rest)}
	})
}

// Smooth through all keys, each part of the body a little before or after the others.
export class Keys {
	readonly poses: Keyed
	private readonly tracks: ReturnType<typeof tracksOf>

	constructor(shapes: KeyShapes, options: {readonly even: boolean}) {
		const [start, ...later] = shapes
		const first: WholeKey = {t: 0, ...start}
		const [, rest] = Array.mapAccum(later, first, (before: WholeKey, shape) => {
			const whole = {...before, ...shape}
			return [whole, {pose: pose(whole), t: whole.t}]
		})
		const keys: Keyed = [{pose: pose(first), t: first.t}, ...rest]
		this.poses = keys
		this.tracks = tracksOf(keys, options)
	}

	write(out: Pose, time: number) {
		for (const one of this.tracks) one.track.write(out[one.part], time + one.lead)
	}
}

type Quarters = readonly [number, number, number, number]

// A foot thrown to a place under the end of the lunge, at a share of the way that is still to come.
export type StepOptions = {
	readonly at: number
	readonly foot: number
	readonly high: number
	readonly part?: number
	readonly strike?: number
	readonly till: number
	// Degrees its toe hangs behind, 28 if nothing is said.
	readonly trail?: number
	readonly x: number
	readonly yaw?: number
	readonly z: number
}

// How a door is swung: thrown down flat, pushed out, or round to a side.
export const Gate = Schema.Literals(['', 'down', 'out', 'round'])
// Why it is open to every blow from its first moment on: its line was cut, or it was thrown back.
const Open = Schema.Literals(['', 'cut', 'thrown'])
// The sign before it: a parry answers white, only getting away answers red.
const Warn = Schema.Literals(['', 'red', 'white'])
// How heavy a blow lands.
export type Weight = typeof Weight.Type
const Weight = Schema.Literals(['heavy', 'light', 'strong'])

// What a move is when nothing is said: seconds, metres a second and, for what never comes, infinity.
const STILL = {
	// Between these moments a light blow does not throw it out of the move.
	armour: NEVER,
	bears: 0,
	// When the edge cuts.
	bite: NEVER,
	blend: 0.22,
	// How hard its feet stop it once its legs no longer run.
	brake: 0,
	// Which cut of the row it is, from 1 on.
	chain: 0,
	dash: false,
	// Dead hands open.
	drops: Infinity,
	dur: 0,
	// When a body that dies in it meets the ground.
	ends: Infinity,
	even: false,
	falls: 0,
	// When the legs may leave.
	free: 0,
	gives: Infinity,
	// Between these moments its drawn arm looks for him: metres it can be long, metres and radians a second.
	grabs: {far: 0, from: Infinity, speed: 0, till: Infinity, turn: 0},
	grip: 0,
	hands: UNTURNED,
	// He is on a rope.
	hangs: false,
	harm: 0,
	heel: LEVEL,
	hold: 0,
	// A great slow weight: once on its way it cuts at any speed, also legs in the air, and stands a fully loaded blow.
	iron: false,
	// The knee it goes down on.
	kneel: -1,
	late: 0,
	lay: LEVEL,
	lob: THROWN,
	// Between these moments nothing breaks it off.
	lock: NEVER,
	loose: 0.5,
	// So close to the ground that a dash does not save from it, only a leap.
	low: false,
	lunge: {far: 0, flat: false, from: 0, to: 0},
	lying: false,
	// When another cut may follow.
	next: 0,
	out: 0.36,
	pin: false,
	power: 0,
	quake: false,
	rest: Infinity,
	// When the picture inside a sheet begins to tear, is open, begins to close and is whole again.
	rips: UNTORN,
	rises: Infinity,
	// Between these moments the legs run by themselves, whatever the trunk does.
	roams: NEVER,
	side: 0,
	// Between these moments its point follows what lies under it, so far above.
	skim: {from: Infinity, high: 0, to: Infinity},
	slow: Infinity,
	snap: false,
	// A sheet in the air: from when it is over him, when it lies flat, and until when.
	soars: {lands: Infinity, over: Infinity, up: Infinity},
	// Once round itself.
	spin: {by: 0, from: Infinity, to: Infinity},
	// How far the wind draws a sheet out, and between which moments.
	spreads: {by: 1, when: UNTORN},
	steer: false,
	steps: UNSTEPPED,
	stiff: 1,
	stop: 0,
	// Between these moments it waits, as long as it likes.
	stretch: NEVER,
	// Seconds before it lands that its warning is given.
	tells: 0.42,
	// When its edge arrives, for the sign before it.
	touch: 0,
	track: Infinity,
	// He is only on his way, not in a fight.
	travels: false,
	turn: 9,
	up: 0,
	ward: NEVER,
	wear: 0
}
export type Traits = Readonly<typeof STILL> & {
	// It leaves him no hand for a friend. Every blow and every dash does, if nothing is said.
	readonly busy: boolean
	readonly gate: typeof Gate.Type
	readonly open: typeof Open.Type
	readonly warn: typeof Warn.Type
	// If nothing is said a loaded blow is heavy, and one that is announced or shakes the ground is strong.
	readonly weight: Weight
}

// Fits a pose to a body that has learnt another's move, without duplicating its curves.
export type Fit = (out: Pose, move: Motion, time: number) => void

export type Motion = Traits & {
	// A light cut: one of the row, or the one out of a jump.
	readonly cuts: boolean
	readonly fit: Fit
	// A blow that is wound up and held.
	readonly heavy: boolean
	readonly keys: Keys
	readonly name: string
	// Where the feet stand once the first of them has gone.
	readonly stand: Option.Option<readonly [Two, Two]>
	readonly stands: number
}

// A move as it is written: its poses, and whatever of it is unlike a move of which nothing is said.
export type MoveOptions = Partial<Traits> & {
	readonly fit?: Fit
	readonly keys: KeyShapes
	readonly stand?: readonly [Two, Two]
}

function motion(name: string, options: MoveOptions) {
	const move = {...STILL, gate: '', open: '', warn: '', ...options} as const
	const heavy = move.hold > 0 && move.power > 0
	const unheld = move.quake || String.isNonEmpty(move.warn) ? 'strong' : 'light'
	return {
		busy: move.power > 0 || move.dash,
		weight: heavy ? 'heavy' : unheld,
		...move,
		cuts: move.chain > 0 || move.falls > 0,
		fit: move.fit ?? Function.constVoid,
		heavy,
		keys: new Keys(move.keys, {even: move.even}),
		name,
		stand: Option.fromUndefinedOr(move.stand),
		stands: move.steps[0]?.at ?? -Infinity
	} satisfies Motion
}

// All a body can do. A move goes by the name it has here, and there is no other way to make one.
export function moves<Name extends string>(written: Readonly<Record<Name, MoveOptions>>) {
	return Record.map(written, (move, name) => motion(name, move))
}

// Of a body that does nothing.
export const NOTHING = motion('', {
	even: true,
	keys: [
		{blade: [0, 0, 0], chest: [0, 0, 0], grip: [0, 0, 0], hips: [0, 0, 0], look: [0, 0], place: [0, 0, 0], t: 0},
		{t: 1}
	]
})

// How much of a lunge is still to come.
export function leftOf(motionNow: Motion, reach: number, time: number) {
	if (motionNow.lunge.to === 0) return 0
	const u = clamp((time - motionNow.lunge.from) / (motionNow.lunge.to - motionNow.lunge.from))
	const s = 1 - u
	const soft = s < 0.47 ? s * s + 0.06 * s : s - 0.221
	return (
		motionNow.lunge.far * reach * (motionNow.lunge.flat ? soft / 0.755 : s + exactSin(2 * Math.PI * u) / (2 * Math.PI))
	)
}
