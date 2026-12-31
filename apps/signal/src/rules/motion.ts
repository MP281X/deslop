// What a move wants of the body: a few poses at a few moments. How it gets there is the body's own affair.
import {Array, Function, Number, Option, Predicate, Record, Schema} from 'effect'

import {exactSin} from './exact.ts'
import type {Vec3} from './math.ts'
import {clamp, larger, smaller} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const RAD = Math.PI / 180

// Who says nothing of it looks straight ahead. The palm is the hand that holds nothing, from between the shoulders: who
// holds with both never moves it.
export type PoseShape = Partial<{readonly look: readonly [number, number]; readonly palm: Vec3}> & {
	readonly blade: Vec3
	readonly chest: Vec3
	readonly grip: Vec3
	readonly hips: Vec3
	readonly place: Vec3
}

// Seven parts of the body, each on its own clock: metres for the hips' place and the hands, yaw, pitch and roll elsewhere.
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
		this.palm.between(this.palm, to.palm, free)
		this.blade.between(this.blade, to.blade, share)
		this.chest.between(this.chest, to.chest, share)
		this.grip.between(this.grip, to.grip, share)
		this.hips.between(this.hips, to.hips, share)
		this.look.between(this.look, to.look, share)
		this.place.between(this.place, to.place, share)
	}

	keep(tape: Tape) {
		tape.keep(this, 'blade', 'chest', 'grip', 'hips', 'look', 'palm', 'place')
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

type Moment = {readonly t: number}
export type KeyShape = Moment & Partial<PoseShape>
export type WholeKey = Moment & PoseShape
// The first one is whole, and at the beginning if nothing is said.
export type KeyShapes = readonly [Partial<Moment> & PoseShape, ...KeyShape[]]
export type Key = {readonly pose: Pose; readonly t: number}

export type Keyed = readonly [Key, ...Key[]]

function trackOf(keys: Keyed, read: (key: Key) => Vec) {
	const [first, ...rest] = Array.map(keys, key => ({t: key.t, value: read(key)}))
	return new Track(first, rest)
}

// Smooth through all keys, each part of the body a little before or after the others.
export class Keys {
	readonly poses: Keyed
	private readonly blade: Track
	private readonly chest: Track
	private readonly even: boolean
	private readonly grip: Track
	private readonly hips: Track
	private readonly look: Track
	private readonly palm: Track
	private readonly place: Track

	constructor(shapes: KeyShapes, options: {readonly even: boolean}) {
		const [start, ...later] = shapes
		const first: WholeKey = {t: 0, ...start}
		const [, rest] = Array.mapAccum(later, first, (before: WholeKey, shape) => {
			const whole = {...before, ...shape}
			return [whole, {pose: pose(whole), t: whole.t}]
		})
		const keys: Keyed = [{pose: pose(first), t: first.t}, ...rest]
		this.even = options.even
		this.poses = keys
		this.blade = trackOf(keys, key => key.pose.blade)
		this.chest = trackOf(keys, key => key.pose.chest)
		this.grip = trackOf(keys, key => key.pose.grip)
		this.hips = trackOf(keys, key => key.pose.hips)
		this.look = trackOf(keys, key => key.pose.look)
		this.palm = trackOf(keys, key => key.pose.palm)
		this.place = trackOf(keys, key => key.pose.place)
	}

	write(out: Pose, time: number) {
		const lead = this.even ? 0 : 1
		this.place.write(out.place, time + 0.035 * lead)
		this.hips.write(out.hips, time + 0.045 * lead)
		this.chest.write(out.chest, time + 0.02 * lead)
		this.grip.write(out.grip, time)
		this.blade.write(out.blade, time - 0.008 * lead)
		this.look.write(out.look, time + 0.05 * lead)
		this.palm.write(out.palm, time - 0.01 * lead)
	}
}

export type Pair = readonly [number, number]
export type Quarters = readonly [number, number, number, number]

// A foot thrown to a place under the end of the lunge, at a share of the way that is still to come.
export type StepOptions = {
	readonly at: number
	readonly foot: number
	readonly high: number
	readonly part?: number
	readonly strike: number
	readonly till: number
	readonly trail: number
	readonly x: number
	readonly yaw?: number
	readonly z: number
}

// How a door is swung: thrown down flat, pushed out, or round to a side.
export const Gate = Schema.Literals(['', 'down', 'out', 'round'])

export type Traits = {
	readonly armour: Pair
	readonly bears: number
	readonly bite: Pair
	readonly blend: number
	// How hard its feet stop it once its legs no longer run.
	readonly brake: number
	readonly dash: boolean
	readonly drops: number
	readonly dur: number
	readonly even: boolean
	readonly falls: number
	readonly free: number
	readonly gate: typeof Gate.Type
	readonly gives: number
	// Between these moments its drawn arm looks for him: metres it can be long, metres and radians a second.
	readonly grabs: {
		readonly far: number
		readonly from: number
		readonly speed: number
		readonly till: number
		readonly turn: number
	}
	readonly grip: number
	readonly hands: readonly [Vec3, Vec3]
	readonly harm: number
	readonly heel: Pair
	readonly hold: number
	// A great slow weight: once on its way it cuts at any speed, also legs in the air, and stands a fully loaded blow.
	readonly iron: boolean
	readonly kneel: number
	readonly late: number
	readonly lay: Pair
	readonly lob: readonly [number, number, number, number]
	readonly lock: Pair
	readonly loose: number
	// So close to the ground that a dash does not save from it, only a leap.
	readonly low: boolean
	readonly lunge: {readonly far: number; readonly flat: boolean; readonly from: number; readonly to: number}
	readonly lying: boolean
	readonly next: number
	readonly out: number
	readonly pin: boolean
	readonly power: number
	readonly quake: boolean
	readonly rest: number
	// When the picture inside a sheet begins to tear, is open, begins to close and is whole again.
	readonly rips: Quarters
	readonly rises: number
	// Between these moments the legs run by themselves, whatever the trunk does.
	readonly roams: Pair
	readonly side: number
	// Between these moments its point follows what lies under it, so far above.
	readonly skim: {readonly from: number; readonly high: number; readonly to: number}
	readonly slow: number
	readonly snap: boolean
	// A sheet in the air: from when it is over him, when it lies flat, and until when.
	readonly soars: {readonly lands: number; readonly over: number; readonly up: number}
	// Once round itself.
	readonly spin: {readonly by: number; readonly from: number; readonly to: number}
	// How far the wind draws a sheet out, and between which moments.
	readonly spreads: {readonly by: number; readonly when: Quarters}
	readonly steer: boolean
	readonly steps: readonly StepOptions[]
	readonly stiff: number
	readonly stop: number
	// Between these moments it waits, as long as it likes.
	readonly stretch: Pair
	// Seconds before it lands that its warning is given.
	readonly tells: number
	readonly touch: number
	readonly track: number
	readonly turn: number
	readonly up: number
	readonly ward: Pair
	readonly warn: string
	readonly wear: number
}

// What a move is when nothing is said: seconds, metres a second and, for what never comes, infinity.
const STILL: Traits = {
	// Between these moments a light blow does not throw it out of the move.
	armour: [Infinity, Infinity],
	bears: 0,
	// When the edge cuts.
	bite: [Infinity, Infinity],
	blend: 0.22,
	brake: 0,
	dash: false,
	// Dead hands open.
	drops: Infinity,
	dur: 0,
	even: false,
	falls: 0,
	// When the legs may leave.
	free: 0,
	gate: '',
	gives: Infinity,
	grabs: {far: 0, from: Infinity, speed: 0, till: Infinity, turn: 0},
	grip: 0,
	hands: [
		[0, 0, 0],
		[0, 0, 0]
	],
	harm: 0,
	heel: [0, 0],
	hold: 0,
	iron: false,
	// The knee it goes down on.
	kneel: -1,
	late: 0,
	lay: [0, 0],
	lob: [0, 0, 0, 0],
	// Between these moments nothing breaks it off.
	lock: [Infinity, Infinity],
	loose: 0.5,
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
	rips: [90, 91, 92, 93],
	rises: Infinity,
	roams: [Infinity, Infinity],
	side: 0,
	skim: {from: Infinity, high: 0, to: Infinity},
	slow: Infinity,
	snap: false,
	soars: {lands: Infinity, over: Infinity, up: Infinity},
	spin: {by: 0, from: Infinity, to: Infinity},
	spreads: {by: 1, when: [90, 91, 92, 93]},
	steer: false,
	steps: [],
	stiff: 1,
	stop: 0,
	stretch: [Infinity, Infinity],
	tells: 0.42,
	// When its edge arrives, for the sign before it.
	touch: 0,
	track: Infinity,
	turn: 9,
	up: 0,
	ward: [Infinity, Infinity],
	warn: '',
	wear: 0
}

// Fits a pose to a body that has learnt another's move, without duplicating its curves.
export type Fit = (out: Pose, move: Motion, time: number) => void

export type Motion = Traits & {
	readonly fit: Fit
	readonly keys: Keys
	readonly name: string
	// Where the feet stand once the first of them has gone.
	readonly stand: Option.Option<readonly [Pair, Pair]>
	readonly stands: number
}

// A move as it is written: its poses, and whatever of it is unlike a move of which nothing is said.
export type MoveOptions = Partial<Traits> & {
	readonly fit?: Fit
	readonly keys: KeyShapes
	readonly stand?: readonly [Pair, Pair]
}

function motion(name: string, move: MoveOptions) {
	return {
		...STILL,
		...move,
		fit: move.fit ?? Function.constVoid,
		keys: new Keys(move.keys, {even: move.even ?? false}),
		name,
		stand: Option.fromUndefinedOr(move.stand),
		stands: move.steps?.[0]?.at ?? -Infinity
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
