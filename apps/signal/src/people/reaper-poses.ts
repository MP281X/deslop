// What the reaper does with his body: every action bends the drawings of him into one another.
import {Array, Number, Option} from 'effect'

import {PIXELS, WHEEL} from './reaper-rig.ts'
import type {Shape} from './reaper-rig.ts'
import {
	ARMS,
	BLADE,
	CLOTH,
	CROWN,
	DRAWINGS,
	FINGER,
	HIPS,
	LEGS,
	MASK,
	NECK,
	POINT,
	LAST,
	SPINE,
	Sketch,
	TAIL,
	TRAIL,
	WRIST,
	blend
} from './reaper-sketch.ts'
import type {Footing} from './reaper-tread.ts'
import {curve, minus, mix, plus} from './vectors.ts'

import type {AttackKey, FoeAction} from '#rules/body.ts'
import {forRange, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const ELBOW = 18
// The share of a warning at which the blow itself begins.
const LAUNCH = 0.855
// The way of the sickle out of his fist and back into the open palm: time, its heel, and how the haft lies behind it.
const FLIGHT: Array.NonEmptyReadonlyArray<
	readonly [time: number, x: number, y: number, z: number, dx: number, dy: number, dz: number]
> = [
	[0, 218, 299, -32, 27, 37, -5],
	[0.231, 186, 354, -42, 17, 42, -7],
	[0.471, 106, 364, -59, -6, 44, -6],
	[0.627, 43, 342, -68, -28, 31, -5],
	[0.792, -61, 291, -55, -38, 11, -11],
	[0.914, -121, 221, -49, -38, -3, -9],
	[1, -130, 121, -34, -32, -10, -8]
]

export type Deed = {
	readonly action: FoeAction
	readonly attack: AttackKey
	readonly footing: Option.Option<Footing>
	// The sickle is out of his hand.
	readonly isDisarmed: boolean
	readonly isGuarding: boolean
	readonly progress: number
}

// Half a wave: nothing at either end.
function hump(share: number) {
	return Math.sin(Math.PI * share)
}

function whole(sketch: Sketch) {
	return {broken: 0, butt: Option.none(), drop: 0, sketch, spin: 0} satisfies Shape
}

function moveHand(sketch: Sketch, by: Vec3) {
	sketch.move(WRIST, WRIST, by)
	sketch.move(BLADE, POINT, by)
}

function liftFeet(sketch: Sketch, left: number, right: number) {
	sketch.move(LEGS[0] + 2, LEGS[0] + 3, [0, left, 0])
	sketch.move(LEGS[1] + 2, LEGS[1] + 3, [0, right, 0])
}

// Puts the feet where they stand in the world, and sinks him a little into his walk.
function walk(sketch: Sketch, footing: Option.Option<Footing>) {
	const cos = WHEEL.z[2]
	const sin = WHEEL.z[0]
	for (const steps of Option.toArray(footing)) {
		Array.forEach(steps.feet, (foot, i) => {
			const side = 1 - i * 2
			const ankle = LEGS[0] + 2 + 4 * i
			const lift = (foot[1] - 0.093) * PIXELS
			const dx = -(foot[0] - side * 0.599) * PIXELS
			const dz = (foot[2] - side * 0.339 - 0.022) * PIXELS
			const x = cos * dx - sin * dz
			const z = sin * dx + cos * dz
			sketch.move(ankle, Number.increment(ankle), [x, lift, z])
			sketch.move(Number.decrement(ankle), Number.decrement(ankle), [x * 0.54, lift * 0.757, z * 0.42])
		})
		sketch.move(HIPS, CROWN, [-11 * steps.energy, -26 * steps.energy, 0])
		sketch.move(ARMS[0], LAST, [-6 * steps.energy, -26 * steps.energy, 0])
	}
}

function sweep(deed: Deed) {
	const isRed = deed.attack === 'redLunge'
	const isStriking = deed.action === 'strike'
	const white = deed.attack === 'hookSweep' ? 0.082 : 0.076
	const contact = isRed ? 0.091 : white
	const by = isStriking
		? 0.397 + 0.603 * soft(deed.progress, -0.024, contact)
		: 0.405 * soft(deed.progress, LAUNCH, 1.013)
	const arc = hump(by)
	const sketch = blend(
		new Sketch(isRed ? DRAWINGS.red : DRAWINGS.white),
		new Sketch(isRed ? DRAWINGS.cut : DRAWINGS.sweep),
		by
	)
	moveHand(sketch, [-13 * arc, (isRed ? 76 : 101) * arc, 58 * arc])
	sketch.move(ELBOW, ELBOW, [-11 * arc, 47 * arc, 0])
	sketch.move(TAIL, TRAIL, [31 * arc, -2 * arc, 0])
	liftFeet(sketch, arc * 27, arc * 8)
	const recovered = isStriking ? soft(deed.progress, 0.368, 0.987) : 0
	if (recovered === 0) return whole(sketch)
	const back = blend(sketch, new Sketch(DRAWINGS.rest), recovered)
	const swing = hump(recovered)
	moveHand(back, [12 * swing, 34 * swing, 19 * swing])
	liftFeet(back, swing * 7, swing * 23)
	return whole(back)
}

// The parry throws the sickle out of his hand, in an arc past the raised elbow.
function lose(deed: Deed) {
	const flip = soft(deed.progress, 0, 0.66)
	const sketch = blend(
		new Sketch(deed.attack === 'redLunge' ? DRAWINGS.cut : DRAWINGS.sweep),
		new Sketch(DRAWINGS.thrown),
		flip
	)
	const flight = hump(flip)
	const angle = -0.69 * flight
	sketch.move(BLADE, POINT, [11 * flight, 52 * flight, 31 * flight])
	const heel = sketch.get(BLADE)
	for (const point of [SPINE, POINT]) {
		const at = minus(sketch.get(point), heel)
		sketch.put(
			point,
			plus(heel, [
				Math.cos(angle) * at[0] - Math.sin(angle) * at[1],
				Math.sin(angle) * at[0] + Math.cos(angle) * at[1],
				at[2]
			])
		)
	}
	const jerk = hump(deed.progress)
	sketch.move(MASK, CROWN, [11 * jerk, 16 * jerk, 0])
	return {...whole(sketch), drop: soft(deed.progress, 0.024, 0.534)} satisfies Shape
}

function stagger(deed: Deed) {
	const sway = hump(deed.progress)
	const sketch = blend(
		new Sketch(DRAWINGS.thrown),
		new Sketch(DRAWINGS.rest),
		(deed.isDisarmed ? 1 : 0.452) * soft(deed.progress, 0.394, 1)
	)
	sketch.move(HIPS, CROWN, [24 * sway, 16 * sway, -31 * sway])
	sketch.move(CLOTH, LAST, [19 * sway, 16 * sway, -25 * sway])
	sketch.move(ARMS[0], WRIST, [13 * sway, 24 * sway, -9 * sway])
	if (!deed.isDisarmed) {
		sketch.move(BLADE, POINT, minus(plus(sketch.get(WRIST), [29, 34, 4]), sketch.get(BLADE)))
		return whole(sketch)
	}
	// One arc up from the parry and down into the palm, the blade turning with it; the haft never stretches from the air to his wrist.
	const heel: Vec3 = [
		curve(deed.progress, FLIGHT, key => key[1]),
		curve(deed.progress, FLIGHT, key => key[2]),
		curve(deed.progress, FLIGHT, key => key[3])
	]
	const butt = minus(heel, [
		curve(deed.progress, FLIGHT, key => key[4]),
		curve(deed.progress, FLIGHT, key => key[5]),
		curve(deed.progress, FLIGHT, key => key[6])
	])
	sketch.move(BLADE, POINT, minus(heel, sketch.get(BLADE)))
	sketch.put(WRIST, mix(sketch.get(WRIST), butt, soft(deed.progress, 0.094, 0.512)))
	const reach = plus(mix(sketch.get(ARMS[0]), sketch.get(WRIST), 0.52), [-19, -28, -23])
	sketch.put(
		ELBOW,
		mix(sketch.get(ELBOW), reach, soft(deed.progress, 0.071, 0.451) * (1 - soft(deed.progress, 0.662, 0.98)))
	)
	return {...whole(sketch), butt: Option.some(butt), drop: 1 - soft(deed.progress, 0.384, 0.574)} satisfies Shape
}

// A killing hit may land before or after he catches the sickle; one he holds again falls out of his hand.
function fall(deed: Deed) {
	const hit = soft(deed.progress, deed.isDisarmed ? 0.108 : 0.028, 0.636)
	const sketch = blend(new Sketch(deed.isDisarmed ? DRAWINGS.thrown : DRAWINGS.rest), new Sketch(DRAWINGS.dust), hit)
	const kick = hump(hit)
	const bounce = hump(soft(deed.progress, 0.634, 0.886))
	sketch.move(MASK, CROWN, [-73 * kick, 46 * kick, 48 * kick])
	sketch.move(HIPS, TRAIL, [26 * kick, 29 * kick, -61 * kick])
	sketch.move(CLOTH, LAST, [26 * kick, 29 * kick, -61 * kick])
	sketch.move(LEGS[1], LEGS[1] + 3, [18 * kick, 124 * kick, 19 * kick])
	sketch.move(BLADE, POINT, [-21 * kick, 144 * kick, -41 * kick])
	sketch.move(MASK, CROWN, [7 * bounce, 21 * bounce, 0])
	sketch.move(BLADE, POINT, [-8 * bounce, 16 * bounce, 0])
	return {
		broken: soft(deed.progress, 0.219, 0.724),
		butt: Option.none(),
		drop: deed.isDisarmed ? 1 : soft(deed.progress, 0.036, 0.244),
		sketch,
		spin: 3.12 * hump(soft(deed.progress, 0.27, 0.914))
	} satisfies Shape
}

const POSES: Readonly<Record<FoeAction, (deed: Deed) => Shape>> = {
	deflect: deed => {
		if (!deed.isGuarding) return lose(deed)
		const by = hump(deed.progress)
		const sketch = blend(new Sketch(DRAWINGS.rest), new Sketch(DRAWINGS.reach), by * 0.481)
		moveHand(sketch, [-128 * by, 48 * by, 84 * by])
		return whole(sketch)
	},
	fall,
	idle: deed => {
		const sketch = new Sketch(DRAWINGS.rest)
		const w = deed.progress * 2 * Math.PI
		const sway = 4.4 * Math.sin(w)
		sketch.move(HIPS, CROWN, [2.4 * Math.sin(w - 0.31), sway, 0])
		sketch.move(ARMS[0], LAST, [1.3 * Math.sin(w), sway, 0])
		sketch.move(MASK, CROWN, [2 * Math.sin(w - 0.44), 2.6 * Math.sin(w + 0.58), 0])
		moveHand(sketch, [5.2 * Math.sin(w + 0.36), 3.7 * Math.sin(w - 0.29), 2.1 * Math.sin(w)])
		sketch.move(TAIL, TRAIL, [5.6 * Math.sin(w - 0.719), -0.8 * sway, -2 * Math.sin(w - 0.71)])
		walk(sketch, deed.footing)
		return whole(sketch)
	},
	stagger,
	strike: sweep,
	warn: deed => {
		if (deed.progress > LAUNCH) return sweep(deed)
		const isRed = deed.attack === 'redLunge'
		const wind = soft(deed.progress, 0, isRed ? 0.459 : 0.619)
		const sketch = blend(new Sketch(DRAWINGS.rest), new Sketch(isRed ? DRAWINGS.red : DRAWINGS.white), wind)
		const arc = hump(wind)
		moveHand(sketch, [-17 * arc, 124 * arc, -51 * arc])
		sketch.move(ELBOW, ELBOW, [-33 * arc, 58 * arc, -29 * arc])
		sketch.move(ARMS[1], ARMS[1] + 2, [12 * arc, 29 * arc, 41 * arc])
		sketch.move(FINGER, FINGER, [12 * arc, 29 * arc, 41 * arc])
		liftFeet(sketch, hump(soft(wind, 0.12, 0.76)) * (isRed ? 31 : 21), 0)
		liftFeet(sketch, 0, hump(soft(wind, 0.43, 1)) * (isRed ? 26 : 14))
		walk(sketch, deed.footing)
		return whole(sketch)
	}
}

// Tall and not wide: he carries his weight high over his feet, braces the rear foot behind his hips, and a thrown sickle goes over his shoulder.
export function poseReaper(deed: Deed) {
	const shape = POSES[deed.action](deed)
	const spread = soft(shape.sketch.get(LEGS[1] + 3)[0], 120, 226)
	shape.sketch.move(Number.increment(LEGS[1]), Number.increment(LEGS[1]), [-25 * spread, 16 * spread, -7 * spread])
	shape.sketch.move(LEGS[1] + 2, LEGS[1] + 3, [-85 * spread, 0, -12 * spread])
	shape.sketch.move(Number.increment(ARMS[1]), ARMS[1] + 2, [-18 * spread, 0, -11 * spread])
	shape.sketch.move(FINGER, FINGER, [-18 * spread, 0, -11 * spread])
	const drawn = shape.drop * soft(shape.sketch.get(BLADE)[0], 82, 181)
	const inward: Vec3 = [-98 * drawn, 29 * drawn, -19 * drawn]
	shape.sketch.move(BLADE, POINT, inward)
	if (deed.action === 'fall') {
		const gather = soft(deed.progress, 0.24, 0.91)
		shape.sketch.move(HIPS, LAST, [-32 * gather, 0, -12 * gather])
	}
	const tall = 1 + 0.088 * soft(shape.sketch.get(NECK)[1], 110, 262)
	forRange(0, Number.increment(LAST), point => {
		const at = shape.sketch.get(point)
		shape.sketch.put(point, [at[0], at[1] * tall, at[2]])
	})
	return {...shape, butt: Option.map(shape.butt, butt => plus(butt, inward))} satisfies Shape
}
