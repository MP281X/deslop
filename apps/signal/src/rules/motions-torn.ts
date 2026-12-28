// Torn paper: one sheet, taller than he and as thin as nothing. Seen from its edge it is a line, and no cut meets it.
import {Array, Record, Struct, pipe} from 'effect'

import {smaller} from './math.ts'
import type {Vec3} from './math.ts'
import {motion, pose, wholeKeys} from './motion.ts'
import type {Motion, PoseShape, WholeKey} from './motion.ts'
import {FOE_MOTIONS} from './motions.ts'

// They end as it stands.
const STANDS: readonly string[] = [
	'broken',
	'fall',
	'hop',
	'hurt',
	'rebound',
	'rise',
	'short0',
	'short1',
	'stagger0',
	'stagger1'
]
const GUARD: PoseShape & {readonly palm: Vec3} = {
	blade: [-78, -58, 0],
	chest: [0, 4, 0],
	grip: [-0.64, -0.56, 0.073],
	hips: [0, 2, 0],
	look: [0, 4],
	palm: [0.36, -0.6, 0.06],
	place: [0, 0.02, 0]
}

// A pose of the first enemy in this body: held in one hand, and hardly wrung, for it stays one plane.
function flat(key: WholeKey) {
	const [x, y, z] = key.grip
	return {
		...key,
		chest: [key.chest[0] * 0.35, key.chest[1], key.chest[2]],
		grip: [smaller(x - 0.16, -0.2), y, z],
		hips: [key.hips[0] * 0.3, key.hips[1], key.hips[2]],
		palm: [0.42, smaller(y - 0.05, -0.05), z * 0.7]
	} satisfies WholeKey
}

function own(of: Motion, options: {readonly stands: boolean}) {
	const [first, ...rest] = wholeKeys(of.shape.keys)
	const later = Array.map(rest, flat)
	const end = Array.reduce(rest, 0, (_, key) => key.t)
	const keys = options.stands ? [...Array.dropRight(later, 1), {...GUARD, t: end}] : later
	return motion(of.name, {...of.shape, keys: [flat(first), ...keys]})
}

const LEARNT = pipe(
	FOE_MOTIONS,
	Struct.omit(['beckon', 'reap', 'slam', 'sweep']),
	Record.map((of, name) => own(of, {stands: Array.contains(STANDS, name)}))
)

// A corner of it lifts and falls, twice, then the hood goes back.
const BECKON = motion('beckon', {
	blend: 0.3,
	dur: 1.7,
	free: 0.3,
	keys: [
		{...GUARD, t: 0},
		{blade: [-40, -20, 0], chest: [-16, 18, 0], grip: [-0.685, -0.226, 0.393], hips: [0, 8, 0], t: 0.4},
		{blade: [-44, -58, 0], chest: [-10, 14, 0], grip: [-0.537, -0.56, 0.2], t: 0.62},
		{blade: [-40, -24, 0], chest: [-14, 14, 0], grip: [-0.677, -0.268, 0.39], t: 0.86},
		{blade: [-50, -62, 0], chest: [0, -8, 0], grip: [-0.536, -0.583, 0.199], look: [0, -24], t: 1.1},
		{...GUARD, t: 1.7}
	],
	loose: 9,
	next: 0.3,
	out: 0.4,
	stiff: 0.9,
	touch: 0.62,
	track: 9,
	turn: 5
})
// It turns its edge to him and waits, bowed over to the side where it will open, the more the longer; then it unfolds
// round him behind the sword, and comes round by a quarter.
const LINE0 = motion('line0', {
	bite: [0.76, 0.97],
	blend: 0.16,
	brake: 16,
	dur: 2.05,
	free: 1.94,
	harm: 33,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-92, -52, 0],
			chest: [0, 25, 0],
			grip: [-0.704, -0.52, -0.014],
			hips: [0, 15, 0],
			look: [0, 8],
			place: [0, 0.02, 0.06],
			t: 0.3
		},
		{
			blade: [-96, -46, 0],
			chest: [0, 42, 0],
			grip: [-0.754, -0.475, -0.048],
			hips: [0, 25, 0],
			look: [0, 20],
			place: [0, -0.03, 0.12],
			t: 0.5
		},
		{blade: [-112, -22, 0], chest: [-14, 42, 0], grip: [-0.857, -0.247, -0.301], hips: [-6, 25, 0], t: 0.66},
		{
			blade: [-66, -10, 0],
			chest: [-4, 16, 0],
			grip: [-0.891, -0.115, 0.244],
			hips: [0, 8, 0],
			look: [0, 0],
			place: [0, -0.03, 0.05],
			t: 0.8
		},
		{
			blade: [-4, -9, 0],
			chest: [14, 12, 0],
			grip: [-0.335, -0.103, 0.722],
			hips: [8, 8, 0],
			palm: [0.5, -0.3, -0.1],
			place: [0, -0.03, 0.1],
			t: 0.9
		},
		{blade: [10, -34, 0], chest: [14, 18, 0], grip: [-0.2, -0.347, 0.578], hips: [9, 8, 0], t: 0.97},
		{blade: [8, -58, 0], chest: [12, 22, 0], grip: [-0.247, -0.509, 0.377], hips: [8, 8, 0], t: 1.16},
		{
			blade: [-34, -62, 0],
			chest: [6, 14, 0],
			grip: [-0.47, -0.583, 0.288],
			hips: [4, 8, 0],
			place: [0, -0.03, 0],
			t: 1.6
		},
		{...GUARD, t: 2.05}
	],
	loose: 9,
	next: 1.9,
	out: 0.4,
	power: 4.2,
	rips: [0.05, 0.76, 0.97, 1.5],
	roams: [0, 0.9],
	side: 1,
	spin: {by: 1.570796, from: 0.64, to: 0.92},
	stiff: 1.5,
	stop: 0.09,
	stretch: [0.3, 0.5],
	touch: 0.9,
	track: 0.64,
	turn: 22,
	warn: 'white',
	wear: 42
})
const LINE1 = motion('line1', {
	bite: [0.76, 0.97],
	blend: 0.16,
	brake: 16,
	dur: 2.05,
	free: 1.94,
	harm: 33,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [74, -62, 0],
			chest: [0, 25, 0],
			grip: [-0.073, -0.441, 0.065],
			hips: [0, 15, 0],
			look: [0, 8],
			place: [0, 0.02, 0.06],
			t: 0.3
		},
		{
			blade: [84, -54, 0],
			chest: [0, 42, 0],
			grip: [-0.006, -0.405, 0.031],
			hips: [0, 25, 0],
			look: [0, 20],
			place: [0, -0.03, 0.12],
			t: 0.5
		},
		{blade: [104, -24, 0], chest: [14, 42, 0], grip: [0.154, -0.203, -0.038], hips: [6, 25, 0], t: 0.66},
		{
			blade: [62, -10, 0],
			chest: [6, 16, 0],
			grip: [0.208, -0.101, 0.299],
			hips: [0, 8, 0],
			look: [0, 0],
			place: [0, -0.03, 0.05],
			t: 0.8
		},
		{
			blade: [6, -9, 0],
			chest: [-12, 12, 0],
			grip: [-0.224, -0.103, 0.586],
			hips: [-8, 8, 0],
			palm: [0.5, -0.3, -0.1],
			place: [0, -0.03, 0.1],
			t: 0.9
		},
		{blade: [-8, -34, 0], chest: [-13, 18, 0], grip: [-0.362, -0.347, 0.442], hips: [-9, 8, 0], t: 0.97},
		{blade: [-16, -58, 0], chest: [-12, 22, 0], grip: [-0.379, -0.509, 0.244], hips: [-8, 8, 0], t: 1.16},
		{
			blade: [-74, -56, 0],
			chest: [-8, 10, 0],
			grip: [-0.65, -0.547, 0.06],
			hips: [-4, 8, 0],
			place: [0, -0.03, 0],
			t: 1.6
		},
		{...GUARD, t: 2.05}
	],
	loose: 9,
	next: 1.9,
	out: 0.4,
	power: 4.2,
	rips: [0.05, 0.76, 0.97, 1.5],
	roams: [0, 0.9],
	side: -1,
	spin: {by: -1.570796, from: 0.64, to: 0.92},
	stiff: 1.5,
	stop: 0.09,
	stretch: [0.3, 0.5],
	touch: 0.9,
	track: 0.64,
	turn: 22,
	warn: 'white',
	wear: 42
})
// The wind lifts it, draws it out, and it drops flat. Nothing of the sword cuts in it.
const SHEET = motion('sheet', {
	bite: [1.29, 1.32],
	blend: 0.2,
	brake: 40,
	dur: 2.58,
	free: 2.5,
	harm: 38,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-90, -30, 0],
			chest: [0, -16, 0],
			grip: [-0.87, -0.33, 0],
			hips: [0, -14, 0],
			look: [0, -10],
			palm: [0.5, -0.2, -0.2],
			place: [0, -0.12, 0],
			t: 0.24
		},
		{
			blade: [-90, 0, 0],
			chest: [0, 26, 0],
			grip: [-0.958, 0, 0],
			hips: [0, 22, 0],
			palm: [0.7, 0.1, 0],
			place: [0, 0.8, 0],
			t: 0.56
		},
		{chest: [0, 76, 0], hips: [0, 72, 0], place: [0, 1.62, 0], t: 0.86},
		{chest: [0, 86, 0], hips: [0, 84, 0], place: [0, 1.66, 0], t: 1.04},
		{chest: [0, 87, 0], look: [0, 0], place: [0, -0.84, 0], t: 1.22},
		{place: [0, -0.87, 0], t: 1.4},
		{t: 2.2},
		{
			blade: [-84, -40, 0],
			chest: [0, 46, 0],
			grip: [-0.801, -0.424, 0.053],
			hips: [0, 26, 0],
			look: [0, 20],
			palm: [0.4, -0.5, 0.1],
			place: [0, -0.42, 0],
			t: 2.36
		},
		{...GUARD, t: 2.58}
	],
	loose: 9,
	low: true,
	next: 2.45,
	out: 0.4,
	power: 5.4,
	rips: [0.1, 1.1, 1.3, 1.8],
	roams: [0.3, 1.24],
	side: 0,
	soars: {lands: 1.3, over: 1.1, up: 2.2},
	spreads: {by: 1.6, when: [0.3, 1, 2.2, 2.45]},
	stiff: 1.4,
	stop: 0.1,
	touch: 1.3,
	track: 0.8,
	turn: 9,
	up: -1,
	warn: 'red',
	wear: 60
})

export const TORN_CARRY = motion('', {
	even: true,
	keys: [
		{...GUARD, t: 0},
		{blade: [-110, -56, 0], chest: [0, 12, 0], grip: [-0.645, -0.547, -0.126], hips: [0, 6, 0], t: 1}
	]
})
// No balance left: the paper goes limp, the hood hangs over.
export const TORN_SPENT = pose({
	blade: [-40, -70, 0],
	chest: [0, 44, 9],
	grip: [-0.443, -0.62, 0.173],
	hips: [0, 14, 0],
	look: [0, 34],
	palm: [0.3, -0.7, 0.2],
	place: [0, -0.16, 0]
})
export const TORN_MOTIONS = {...LEARNT, beckon: BECKON, line0: LINE0, line1: LINE1, sheet: SHEET}
