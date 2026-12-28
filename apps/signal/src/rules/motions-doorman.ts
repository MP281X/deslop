// The Doorman fights with the door he guarded. It carries his hands, not the other way round: the grip of a pose is the
// middle of the door in metres from his feet, its blade the turn of the leaf, and its palm how far his left hand has
// changed over to the top, and where along the rim the right and the left one hold.
import {Array, Record, String, Struct, pipe} from 'effect'

import {clamp, larger, lerp, smaller} from './math.ts'
import type {Vec3} from './math.ts'
import {motion, pose, wholeKeys} from './motion.ts'
import type {Gate, Motion, PoseShape, WholeKey} from './motion.ts'
import {FOE_MOTIONS} from './motions.ts'

const LOW_RIM: Vec3 = [0, 0.88, -0.88]
const ON_TOP: Vec3 = [1, 1.36, 1.36]
// The two phrases of the Doorman. Which leaf leads, how long he holds it and how far he steps tell the ten apart.
const BLOWS = {
	arm: {active: 0.38, at: 0.92, harm: 28, step: 0.8, warn: 'red', way: 'round'},
	crush: {active: 0.12, at: 0.95, harm: 38, step: 0.8, warn: 'red', way: 'down'},
	drop: {active: 0.16, at: 1.05, harm: 32, step: 0.12, warn: 'red', way: 'down'},
	jab: {active: 0.12, at: 0.8, harm: 26, step: 1.42, warn: 'white', way: 'out'},
	late: {active: 0.1, at: 1.55, harm: 39, step: 0.67, warn: 'red', way: 'down'},
	mow: {active: 0.26, at: 0.9, harm: 28, step: 0.5, warn: 'red', way: 'round'},
	shove: {active: 0.2, at: 0.8, harm: 26, step: 0.76, warn: 'white', way: 'out'},
	slam: {active: 0.1, at: 0.9, harm: 35, step: 0.45, warn: 'red', way: 'down'},
	slide: {active: 0.42, at: 0.9, harm: 35, step: 2.95, warn: 'red', way: 'out'},
	wheel: {active: 0.21, at: 1.55, harm: 31, step: 1.22, warn: 'white', way: 'round'}
} as const satisfies Record<string, Blow>
const DEGREES = 180 / Math.PI

type Whole = PoseShape & {readonly palm: Vec3}

// Where the leaf is, and how it is turned in radians: pitch, yaw and roll.
function leaf(grip: Vec3, turn: Vec3, palm = LOW_RIM) {
	return {blade: [turn[1] * DEGREES, turn[0] * DEGREES, turn[2] * DEGREES], grip, palm} satisfies Partial<Whole>
}

const ACROSS: Whole = {
	chest: [3, 4, 0],
	hips: [3, 1, 0],
	look: [0, 8],
	place: [0, -0.008, -0.055],
	...leaf([0, 1.28, 0.86], [0.06, 0.04, 1.6])
}
const SWING: Whole = {
	...ACROSS,
	chest: [-15, 2, 4],
	hips: [-6, 1, 0],
	place: [-0.04, -0.065, -0.055],
	...leaf([1.75, 1.95, 0.78], [-0.04, 0.12, 1.95], [0, 1.32, 0.3])
}
const LIFT: Whole = {
	...ACROSS,
	chest: [-14, -6, 6],
	hips: [-6, -2, 0],
	place: [-0.046, 0.006, -0.065],
	...leaf([1.62, 3.42, 0.62], [-0.1, 0.16, 2.48], [1, 1.36, 1.34])
}
const CRASH: Whole = {
	...ACROSS,
	chest: [0, 60, 0],
	hips: [0, 22, 0],
	look: [0, 17],
	place: [0, -0.25, 0.095],
	...leaf([0, 0.39, 2.86], [1.54, 0, Math.PI], ON_TOP)
}
// He first tries to lever up the near edge. The door settles back before his legs take the weight.
const PRY: Whole = {
	...CRASH,
	chest: [-9, 39, -6],
	hips: [0, 13, 0],
	place: [-0.07, -0.15, -0.01],
	...leaf([0.14, 0.79, 2.48], [1.85, 0.06, 3.1], ON_TOP)
}

type Blow = {
	readonly active: number
	// Seconds until it arrives.
	readonly at: number
	readonly harm: number
	readonly step: number
	readonly warn: Motion['warn']
	readonly way: Exclude<typeof Gate.Type, ''>
}

function down(name: string, blow: Blow) {
	const end = blow.at + blow.active
	const short = name === 'drop'
	const inset = short ? 0.34 : 0
	return [
		{
			...ACROSS,
			chest: [3, 14, 0],
			hips: [3, 9, 0],
			place: [0, -0.105, -0.055],
			...leaf([0.18, 1.18, 0.98], [0.12, 0.02, 1.6]),
			t: 0.16
		},
		{...SWING, t: 0.4},
		{...LIFT, grip: [1.78, 3.03, 0.62], palm: [0.66, 1.36, 1.34], t: 0.58},
		{...LIFT, t: 0.67},
		...(blow.at > 1.3
			? [
					{
						...LIFT,
						chest: [-14, -10, 6],
						grip: [1.66, 3.5, 0.62],
						place: [-0.046, -0.04, -0.065],
						t: blow.at - 0.23
					} satisfies WholeKey
				]
			: []),
		...(short
			? [
					{
						...LIFT,
						blade: [0.16 * DEGREES, -0.1 * DEGREES, 2.7 * DEGREES],
						chest: [-14, -11, 6],
						grip: [1.95, 3.75, 0.62],
						hips: [-6, -7, 0],
						t: blow.at - 0.22
					} satisfies WholeKey
				]
			: []),
		{
			...LIFT,
			chest: [-14, 25, 6],
			hips: [-6, 13, 0],
			place: [-0.046, -0.15, 0.1],
			...leaf([1.71, 2.88, 1.73], [0.54, 0.06, 2.73], ON_TOP),
			t: blow.at - 0.09
		},
		{...CRASH, grip: [0, 0.39, short ? 2.34 : 2.86], t: end},
		{...CRASH, chest: [0, 65, 0], grip: [0, 0.39, short ? 2.34 : 2.8], place: [0, -0.28, 0.095], t: end + 0.12},
		{
			...CRASH,
			chest: [0, 48, -6],
			grip: [0, 0.39, 2.69 - inset],
			hips: [0, 14, 0],
			place: [0, -0.185, 0.02],
			t: end + 0.29
		},
		{...PRY, grip: [0.14, 0.79, 2.48 - inset], t: end + 0.43},
		{
			...PRY,
			chest: [3, 61, 4],
			hips: [0, 23, 0],
			place: [-0.07, -0.26, 0.065],
			...leaf([0.14, 0.61, 2.4 - inset], [1.7, 0.06, 3.1], ON_TOP),
			t: end + 0.58
		},
		{
			...PRY,
			chest: [-9, 58, 3],
			hips: [0, 20, 0],
			place: [0.025, -0.29, -0.01],
			...leaf([0.14, 0.415, 2.41 - inset], [1.56, 0.06, 3.1], ON_TOP),
			t: end + 0.71
		},
		{
			...PRY,
			chest: [-16, 35, -6],
			hips: [0, 8, 0],
			place: [-0.09, -0.12, -0.04],
			...leaf([0.29, 0.64, 2.25 - inset], [1.67, 0.11, 3.03], ON_TOP),
			t: end + 0.89
		},
		{
			...PRY,
			chest: [-18, 8, 5],
			hips: [0, -3, 0],
			look: [0, 14],
			place: [-0.07, -0.035, -0.09],
			...leaf([0.94, 1.5, 1.64], [0.99, 0.18, 2.75], [0.97, 1.35, 1.31]),
			t: end + 1.1
		},
		{...SWING, chest: [-15, 11, 4], grip: [1.08, 1.67, 1.14], t: end + 1.32},
		{...ACROSS, chest: [3, 16, 0], grip: [0.1, 1.18, 1.01], hips: [3, 7, 0], place: [0, -0.085, -0.055], t: end + 1.54}
	] satisfies readonly WholeKey[]
}

type Swung = {readonly lead: number; readonly low: boolean; readonly side: Whole}

function winds(name: string, blow: Blow, swung: Swung) {
	// He turns the long edge away; the head stays on who he fights. He loads the hind hip, then leads with the pelvis
	// before the far leaf can come round.
	if (name === 'mow') {
		return [
			{
				...ACROSS,
				chest: [16, 17, 5],
				hips: [3, 9, 0],
				place: [0.025, -0.09, -0.055],
				...leaf([0.59, 1.12, 1.04], [0.05, 0.54, 1.49]),
				t: 0.18
			},
			{
				...swung.side,
				chest: [62, 23, 12],
				hips: [33, 12, 0],
				look: [-8, 8],
				place: [0.09, -0.11, -0.055],
				...leaf([1.75, 1.4, 0.13], [0.04, 1.46, 1.33]),
				t: 0.39
			},
			{
				...swung.side,
				chest: [75, 19, 15],
				hips: [46, 14, 0],
				look: [-10, 1],
				place: [-0.08, -0.17, -0.14],
				...leaf([1.45, 1.69, -1.23], [-0.14, 2.12, 1.17]),
				t: 0.61
			},
			{
				...swung.side,
				chest: [70, 27, 8],
				hips: [29, 19, 0],
				look: [-8, 1],
				place: [-0.12, -0.21, -0.12],
				...leaf([1.47, 1.38, -1.43], [-0.14, 2.23, 1.3]),
				t: 0.735
			}
		] satisfies readonly WholeKey[]
	}
	return [
		{...swung.side, chest: [36 * swung.lead, 13, 0], grip: [1.08 * swung.lead, 1.45, 0.42], t: 0.35},
		...(blow.at > 1.3 ? [{...swung.side, t: 0.62}] : []),
		{
			...swung.side,
			chest: [52 * swung.lead, 13, 7 * swung.lead],
			grip: [1.47 * swung.lead, swung.low ? 1.19 : 1.63, 0.42],
			t: blow.at - 0.18
		}
	] satisfies readonly WholeKey[]
}

function round(name: string, blow: Blow) {
	const end = blow.at + blow.active
	const low = name === 'arm'
	const lead = low ? -1 : 1
	const high = name === 'wheel' ? 1.68 : 1.22
	const level = low ? 0.63 : high
	const yaw = 1.12 * lead * DEGREES
	const pitch = 0.14 * DEGREES
	const roll = 1.57 * DEGREES
	const side: Whole = {
		...ACROSS,
		blade: [yaw, pitch, roll],
		chest: [52 * lead, 13, 0],
		grip: [1.47 * lead, 1.45, 0.42],
		hips: [28 * lead, 8, 0],
		place: [0, -0.11, -0.055]
	}
	return [
		...winds(name, blow, {lead, low, side}),
		{
			...side,
			blade: [0.85 * lead * DEGREES, pitch, roll],
			chest: [24 * lead, 25, 0],
			grip: [1.47 * lead, level, name === 'mow' ? 1.27 : 1.29],
			hips: [3 * lead, 8, 0],
			t: blow.at
		},
		{
			...ACROSS,
			chest: [-13 * lead, 32, 0],
			hips: [-20 * lead, 14, 0],
			place: [0, -0.14, -0.055],
			...leaf([0.02, level, 2.04], [0.2, 0, 1.57]),
			t: blow.at + blow.active * 0.5
		},
		{
			...side,
			blade: [-1.31 * lead * DEGREES, pitch, roll],
			chest: [-56 * lead, 13, 0],
			grip: [-1.6 * lead, level, 1],
			hips: [-28 * lead, 8, 0],
			t: end
		},
		{
			...side,
			blade: [-1.44 * lead * DEGREES, pitch, roll],
			chest: [-64 * lead, 13, 0],
			grip: [-1.52 * lead, 1.48, 0.42],
			hips: [-36 * lead, 8, 0],
			t: end + 0.25
		},
		{...ACROSS, chest: [-24 * lead, 4, 0], grip: [-0.64 * lead, 1.15, 0.86], hips: [3, 8, 0], t: end + 0.84}
	] satisfies readonly WholeKey[]
}

function out(name: string, blow: Blow) {
	const end = blow.at + blow.active
	const jabs = name === 'jab'
	const thrust: Whole = {
		...ACROSS,
		chest: [12, 33, 0],
		hips: [7, 17, 0],
		place: [0, -0.16, 0.13],
		...leaf([0, jabs ? 1.6 : 1.23, 1.98], [0.16, 0.03, 1.6])
	}
	return [
		{...ACROSS, chest: [-19, 22, 0], grip: [0, 1.14, 1.13], hips: [-8, 9, 0], place: [0, -0.12, -0.055], t: 0.32},
		{
			...ACROSS,
			chest: [-24, -6, 0],
			hips: [-13, -8, 0],
			place: [0, -0.1, -0.1],
			...leaf([-0.22, jabs ? 1.7 : 1.36, 0.71], [-0.06, -0.22, 1.51]),
			t: blow.at - 0.16
		},
		{...thrust, t: blow.at + 0.035},
		{...thrust, chest: [12, 38, 0], grip: [0, 1.14, 2.08], t: end},
		{
			...thrust,
			blade: [0.03 * DEGREES, 0.16 * DEGREES, 1.45 * DEGREES],
			chest: [12, 40, 0],
			grip: [0, jabs ? 1.6 : 1.23, 1.83],
			hips: [12, 17, 0],
			place: [0, -0.22, 0.13],
			t: end + 0.25
		},
		{...ACROSS, chest: [3, 21, 0], grip: [0, 1.21, 1.28], hips: [3, 10, 0], place: [0, -0.1, -0.055], t: end + 0.76}
	] satisfies readonly WholeKey[]
}

const WAYS = {
	down: {keys: down, rests: 1.67, touch: -0.02, up: -1, wear: 64},
	out: {keys: out, rests: 1.28, touch: -0.055, up: 0, wear: 44},
	round: {keys: round, rests: 1.28, touch: 0.02, up: 0, wear: 44}
} as const

function strike(name: string, blow: Blow) {
	const way = WAYS[blow.way]
	const end = blow.at + blow.active
	const dur = end + way.rests
	const slides = name === 'slide'
	const turns = name === 'arm' ? -1 : 1
	return motion(name, {
		bite: [blow.at - 0.08, end],
		blend: 0.22,
		brake: 20,
		dur,
		free: dur - 0.12,
		gate: blow.way,
		harm: blow.harm,
		keys: [{...ACROSS, t: 0}, ...way.keys(name, blow), {...ACROSS, t: dur}] satisfies readonly [
			WholeKey,
			...WholeKey[]
		],
		lunge: {far: blow.step, flat: false, from: blow.at - (slides ? 0.12 : 0.23), to: end},
		next: dur - 0.14,
		out: 0.25,
		power: blow.warn === 'red' ? 5.4 : 4,
		side: blow.way === 'round' ? turns : 0,
		steps: [
			{at: blow.at - 0.31, foot: 0, high: 0.12, strike: 0, till: blow.at + 0.02, trail: 28, x: 0.3, z: 0.23},
			{at: end + 0.35, foot: 1, high: 0.12, strike: 0, till: end + 0.69, trail: 28, x: -0.3, z: -0.12}
		],
		stiff: 1.3,
		stop: 0.09,
		// Whoever stands nearer than the one he pushes at is met first.
		tells: slides ? 0.63 : 0.42,
		touch: blow.at + (slides ? 0.13 : way.touch),
		track: blow.at - 0.32,
		turn: 5,
		up: way.up,
		warn: blow.warn,
		wear: way.wear
	})
}

const BOWED = leaf([-0.3, 1.12, 1.35], [0.17, -0.18, 1.49])
const FALLEN = leaf([0, 1.15, -1.47], [-Math.PI / 2, 0, 1.6])
const DEAD = leaf([-1.3, 0.34, 1.58], [Math.PI / 2, -0.32, 1.6])

function between(from: Vec3, to: Vec3, share: number) {
	return [lerp(from[0], to[0], share), lerp(from[1], to[1], share), lerp(from[2], to[2], share)] satisfies Vec3
}

// What he does as the first enemy does, with the door in his hands: bent, it sinks with him; on his back it covers him;
// dead, it lies beside him.
function takes(of: Motion, key: WholeKey) {
	const share = of.lying
		? smaller(1, key.t / 0.58) * clamp((of.dur - key.t) / 0.76)
		: smaller(1, larger(0, -key.place[1] - 0.12) * 2.2)
	const lying = String.startsWith(of.name, 'die') ? DEAD : FALLEN
	const to = of.lying ? lying : BOWED
	return {
		...key,
		blade: between(ACROSS.blade, to.blade, share),
		chest: [key.chest[0] * 0.55, key.chest[1], key.chest[2]],
		grip: between(ACROSS.grip, to.grip, share),
		hips: [key.hips[0] * 0.45, key.hips[1], key.hips[2]],
		palm: ACROSS.palm,
		t: key.t
	} satisfies WholeKey
}

// After a parry he stays open long enough for a loaded blow.
function slower(time: number) {
	return time <= 0.2 ? time : 0.2 + ((time - 0.2) * 1.76) / 0.85
}

const LEARNT = pipe(
	FOE_MOTIONS,
	Struct.omit(['reap', 'slam', 'sweep']),
	Record.map(of => {
		const [first, ...rest] = wholeKeys(of.shape.keys)
		const shape = Struct.omit(of.shape, ['drops'])
		const later = Array.map(rest, key => takes(of, key))
		return of.name === 'broken'
			? motion(of.name, {
					...shape,
					dur: slower(of.dur),
					keys: [takes(of, first), ...Array.map(later, key => ({...key, t: slower(key.t)}))]
				})
			: motion(of.name, {...shape, keys: [takes(of, first), ...later]})
	})
)

export const DOORMAN_CARRY = motion('', {
	even: true,
	keys: [
		{...ACROSS, t: 0},
		{
			...ACROSS,
			chest: [3, 13, 0],
			hips: [3, 4, 0],
			place: [0, -0.06, -0.055],
			...leaf([-0.14, 1.41, 1.06], [0.08, -0.13, 1.49]),
			t: 1
		}
	]
})
export const DOORMAN_SPENT = pose({
	...ACROSS,
	chest: [3, 30, -7],
	hips: [3, 14, 0],
	look: [0, 21],
	place: [0, -0.15, -0.055],
	...leaf([-0.26, 1.1, 1.43], [0.2, -0.28, 1.46])
})
export const DOORMAN_MOTIONS = {
	...LEARNT,
	arm: strike('arm', BLOWS.arm),
	crush: strike('crush', BLOWS.crush),
	drop: strike('drop', BLOWS.drop),
	jab: strike('jab', BLOWS.jab),
	late: strike('late', BLOWS.late),
	shove: strike('shove', BLOWS.shove),
	slam: strike('slam', BLOWS.slam),
	slide: strike('slide', BLOWS.slide),
	mow: strike('mow', BLOWS.mow),
	wheel: strike('wheel', BLOWS.wheel)
}
