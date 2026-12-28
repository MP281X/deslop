// Caged light: it runs, stops dead and runs on. The sword trails from its right hand, the left is free.
import {Array, Number, Record, Struct, pipe} from 'effect'

import {smaller} from './math.ts'
import type {Vec3} from './math.ts'
import {motion, pose, wholeKeys} from './motion.ts'
import type {Motion, PoseShape, WholeKey} from './motion.ts'
import {FOE_MOTIONS} from './motions.ts'

const GUARD = {
	blade: [-52, -33, 0],
	chest: [10, 38, 2],
	grip: [-0.47, -0.58, 0.02],
	hips: [8, 20, 0],
	look: [0, 0],
	palm: [0.46, -0.54, 0.13],
	place: [0, -0.1, -0.05]
} as const satisfies PoseShape & {readonly palm: Vec3}
const RUNS = {
	blade: [-163, -40, 0],
	chest: [-10, 55, 3],
	grip: [-0.4, -0.42, -0.55],
	hips: [-8, 32, 0],
	palm: [0.4, -0.25, 0.28],
	place: [0, -0.2, 0]
} as const satisfies Partial<PoseShape & {readonly palm: Vec3}>
// They end as it stands.
const BOWS = ['broken', 'fall', 'hop', 'rebound', 'rise', 'short0', 'short1', 'stagger0', 'stagger1'] as const

// A pose of the first enemy, held in one hand: the sword off to the right, the other hand on its own.
function single(key: WholeKey) {
	const [x, y, z] = key.grip
	return {
		...key,
		grip: [smaller(x - 0.16, -0.2), y, z],
		palm: [0.42, smaller(y - 0.05, -0.05), z * 0.7]
	} satisfies WholeKey
}

// Struck, it folds over what is in the cage.
function folded(key: WholeKey) {
	const [blade, pitch, roll] = key.blade
	const [chest, chestPitch, chestRoll] = key.chest
	const [hips, hipsPitch, hipsRoll] = key.hips
	const [x, , z] = key.palm ?? GUARD.palm
	return {
		...key,
		blade: [blade, pitch - 44, roll],
		chest: [chest, chestPitch + 18, chestRoll],
		hips: [hips, hipsPitch + 10, hipsRoll],
		palm: [x, -0.3, z]
	} satisfies WholeKey
}

// The first enemy's way of doing it, in this body's.
function own(of: Motion, options: {readonly bows: boolean; readonly change: (key: WholeKey) => WholeKey}) {
	const [first, ...rest] = wholeKeys(of.shape.keys)
	const last = Number.decrement(rest.length)
	// It ends as it stands: bowed, the sword low.
	const later = Array.map(rest, (key, index) =>
		options.bows && index === last ? {...GUARD, t: key.t} : options.change(key)
	)
	return motion(of.name, {...of.shape, keys: [options.change(first), ...later]})
}

const LEARNT = pipe(
	FOE_MOTIONS,
	Struct.omit(['beckon', 'hop', 'hurt', 'reap', 'slam', 'sweep']),
	Record.map((of, name) => own(of, {bows: Array.some(BOWS, bows => bows === name), change: single}))
)

// It bows, and the point of the sword draws half a round on the ground.
const BECKON = motion('beckon', {
	blend: 0.35,
	dur: 1.9,
	free: 0.3,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-80, -22, 0],
			chest: [-34, 62, 2],
			grip: [-0.5, -0.42, 0.1],
			hips: [-10, 36, 0],
			look: [0, -30],
			palm: [0.56, -0.2, -0.1],
			place: [0, -0.34, -0.05],
			t: 0.5
		},
		{blade: [-4, -22, 0], chest: [20, 62, 2], grip: [-0.2, -0.42, 0.4], palm: [0.6, -0.16, -0.3], t: 1.1},
		{chest: [20, 48, 2], look: [0, -40], place: [0, -0.24, -0.05], t: 1.5},
		{...GUARD, t: 1.9}
	],
	loose: 0.6,
	next: 0.3,
	out: 0.4,
	stiff: 0.8,
	touch: 0.5,
	track: 9,
	turn: 5
})
// It sinks down, and the sword goes once right round, a hand over the ground.
const CIRCLE = motion('circle', {
	bite: [0.82, 1.4],
	blend: 0.26,
	brake: 20,
	dur: 2.22,
	free: 2,
	harm: 40,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-140, -18, 80],
			chest: [-52, 52, 6],
			grip: [-0.46, -0.42, -0.24],
			hips: [-24, 32, 0],
			palm: [0.3, -0.5, 0.5],
			place: [0, -0.38, -0.06],
			t: 0.36
		},
		{
			blade: [-152, -18, 80],
			chest: [-62, 52, 6],
			grip: [-0.46, -0.42, -0.3],
			hips: [-30, 32, 0],
			place: [0, -0.42, -0.06],
			t: 0.76
		},
		{
			blade: [-92, -20, 90],
			chest: [-20, 48, 6],
			grip: [-0.56, -0.44, 0.1],
			hips: [-10, 32, 0],
			palm: [0.46, -0.3, 0.2],
			t: 0.86
		},
		{
			blade: [-66, -20, 90],
			chest: [6, 48, 6],
			grip: [-0.56, -0.44, 0.26],
			hips: [2, 32, 0],
			palm: [0.56, -0.2, -0.1],
			t: 0.98
		},
		{blade: [-60, -20, 90], chest: [10, 48, 6], t: 1.32},
		{blade: [-8, -18, 70], chest: [34, 44, -4], grip: [-0.3, -0.44, 0.42], hips: [14, 32, 0], t: 1.5},
		{
			blade: [-30, -26, 20],
			chest: [14, 50, -4],
			grip: [-0.4, -0.5, 0.3],
			hips: [8, 32, 0],
			palm: [0.46, -0.5, 0.2],
			place: [0, -0.34, -0.06],
			t: 1.9
		},
		{...GUARD, t: 2.2}
	],
	loose: 9,
	low: true,
	next: 1.96,
	out: 0.4,
	power: 5.3,
	roams: [0, 1],
	side: 1,
	skim: {from: 0.74, high: 0.26, to: 1.5},
	spin: {by: 2 * Math.PI, from: 0.78, to: 1.38},
	stand: [
		[0.24, 0.3],
		[-0.26, -0.34]
	],
	steps: [
		{at: 0.8, foot: 0, high: 0.08, strike: 0, till: 1.06, trail: 28, x: 0.24, yaw: 0.3, z: 0.3},
		{at: 1.08, foot: 1, high: 0.08, strike: 0, till: 1.34, trail: 28, x: -0.26, yaw: -0.4, z: -0.34}
	],
	stiff: 1.6,
	stop: 0.1,
	// Whoever stands at its side is met sooner.
	tells: 0.55,
	touch: 0.95,
	track: 0.78,
	turn: 9,
	up: 0.4,
	warn: 'red',
	wear: 60
})
// One long run past him: it crouches, goes, and as it comes by the sword is swung up off the ground on that side.
const PASS = motion('pass', {
	bite: [0.97, 1.2],
	blend: 0.2,
	brake: 17,
	dur: 2.42,
	free: 2.14,
	harm: 36,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-156, -20, 0],
			chest: [-26, 56, 2],
			grip: [-0.42, -0.4, -0.5],
			hips: [-14, 34, 0],
			palm: [0.3, -0.52, 0.5],
			place: [0, -0.36, -0.1],
			t: 0.28
		},
		{place: [0, -0.38, -0.12], t: 0.42},
		{...RUNS, t: 0.56},
		{chest: [-22, 56, 3], t: 0.9},
		{
			blade: [-128, -20, 0],
			chest: [-36, 56, 3],
			grip: [-0.5, -0.46, -0.32],
			hips: [-16, 32, 0],
			palm: [0.36, -0.2, 0.4],
			t: 0.97
		},
		{
			blade: [-84, -2, -30],
			chest: [-8, 48, -4],
			grip: [-0.55, -0.36, 0.08],
			hips: [-2, 32, 0],
			palm: [0.36, -0.3, 0.2],
			t: 1.03
		},
		{
			blade: [-40, 34, -50],
			chest: [20, 34, -8],
			grip: [-0.42, -0.1, 0.42],
			hips: [10, 32, 0],
			palm: [0.5, -0.36, -0.1],
			t: 1.09
		},
		{
			blade: [6, 84, -60],
			chest: [36, 20, -10],
			grip: [-0.24, 0.16, 0.4],
			hips: [16, 32, 0],
			palm: [0.54, -0.4, -0.3],
			t: 1.17
		},
		{
			blade: [20, 118, -60],
			chest: [30, 6, -10],
			grip: [-0.28, 0.2, 0.28],
			hips: [10, 6, 0],
			palm: [0.6, -0.24, -0.1],
			place: [0, -0.26, -0.1],
			t: 1.36
		},
		{
			blade: [-40, 10, 0],
			chest: [4, 34, -10],
			grip: [-0.44, -0.3, 0.3],
			hips: [6, 16, 0],
			palm: [0.5, -0.5, 0.1],
			place: [0, -0.22, -0.04],
			t: 1.7
		},
		{...GUARD, chest: [10, 46, 2], place: [0, -0.16, -0.05], t: 2.1},
		{...GUARD, t: 2.4}
	],
	loose: 9,
	next: 2.1,
	out: 0.4,
	power: 3.8,
	roams: [0.4, 1.18],
	side: 1,
	stiff: 1.5,
	stop: 0.08,
	tells: 0.49,
	touch: 1.04,
	track: 0.96,
	turn: 16,
	up: 1,
	warn: 'white',
	wear: 40
})

export const CAGED_CARRY = motion('', {
	even: true,
	keys: [
		{...GUARD, t: 0},
		{blade: [-104, -30, 0], chest: [10, 44, 2], grip: [-0.52, -0.5, -0.1], hips: [8, 26, 0], t: 0.4},
		{...RUNS, t: 1}
	]
})
// No balance left: it props itself on the sword, the free hand at its ribs.
export const CAGED_SPENT = pose({
	blade: [-14, -66, 0],
	chest: [-8, 50, -8],
	grip: [-0.36, -0.42, 0.4],
	hips: [8, 26, -4],
	look: [0, 18],
	palm: [0.2, -0.3, 0.36],
	place: [-0.03, -0.18, 0.03]
})
export const CAGED_MOTIONS = {
	...LEARNT,
	beckon: BECKON,
	circle: CIRCLE,
	hop: own(motion('hop', {...FOE_MOTIONS.hop.shape, blend: 0.1}), {bows: true, change: single}),
	hurt: own(FOE_MOTIONS.hurt, {bows: true, change: key => folded(single(key))}),
	pass: PASS
}
