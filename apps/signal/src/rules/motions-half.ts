// Half drawn: the right arm is iron and ends in a claw, the left is only drawn and can be drawn longer.
import {Array, Record, Struct, pipe} from 'effect'

import {exactAsin, exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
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

// How it holds itself while nothing happens.
const GUARD: PoseShape & {readonly palm: Vec3} = {
	blade: [-50, -76, 0],
	chest: [0, 4, 2],
	grip: [-0.575, -0.868, 0.137],
	hips: [0, 2, 0],
	look: [0, 0],
	palm: [0.58, -0.8, 0.08],
	place: [0, 0.02, 0]
}

// From between its shoulders to the one the claw hangs from, for a body of the hero's size.
const SHOULDER = 0.47 / 1.14
const RAD = Math.PI / 180

// A pose of the first enemy in this body: where its hand was, the arm now points.
function pointed(key: WholeKey) {
	const turn = key.chest[0] * RAD
	const [x, y, z] = [
		smaller(key.grip[0] * 1.2 - 0.3, -0.46) + SHOULDER * exactCos(turn),
		key.grip[1] * 1.2 - 0.2,
		key.grip[2] - SHOULDER * exactSin(turn)
	]
	const far = exactHypot(x, y, z)
	const share = smaller(far, 0.9) / far
	const to = exactAtan2(x, z)
	const grip = [x * share - SHOULDER * exactCos(turn), y * share, z * share + SHOULDER * exactSin(turn)] as const
	return {
		...key,
		blade: [(to > 2 ? to - 2 * Math.PI : to) / RAD, exactAsin(y / far) / RAD, 0],
		grip,
		palm: [0.6, smaller(grip[1] + 0.1, -0.1), grip[2] * 0.7]
	} satisfies WholeKey
}

function own(of: Motion, options: {readonly stands: boolean}) {
	const [first, ...rest] = wholeKeys(of.shape.keys)
	const later = Array.map(rest, pointed)
	const end = Array.reduce(rest, 0, (_, key) => key.t)
	const keys = options.stands ? [...Array.dropRight(later, 1), {...GUARD, t: end}] : later
	return motion(of.name, {...of.shape, keys: [pointed(first), ...keys]})
}

const LEARNT = pipe(
	FOE_MOTIONS,
	Struct.omit(['beckon', 'reap', 'slam', 'sweep']),
	Record.map((of, name) => own(of, {stands: Array.contains(STANDS, name)}))
)

// The claw is lifted a little and falls, and the drawn arm points at the ground before it.
const BECKON = motion('beckon', {
	blend: 0.3,
	dur: 1.7,
	free: 0.3,
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-44, -48, 0],
			chest: [-16, 6, -6],
			grip: [-0.805, -0.611, 0.31],
			hips: [-10, 2, 0],
			look: [0, -12],
			palm: [0.5, -0.2, 0.6],
			t: 0.4
		},
		{
			blade: [-44, -72, 0],
			chest: [-10, 16, 8],
			grip: [-0.595, -0.894, 0.124],
			palm: [0.4, -0.6, 0.7],
			place: [0, -0.08, 0],
			t: 0.62
		},
		{chest: [-10, 14, 4], grip: [-0.595, -0.866, 0.124], look: [0, -24], t: 1.2},
		{...GUARD, t: 1.7}
	],
	loose: 0.7,
	next: 0.3,
	out: 0.4,
	stiff: 0.9,
	touch: 0.62,
	track: 9,
	turn: 4
})
// A rake round its whole red side, from far behind to a little past its front, as high as his belt. A dash goes under
// none of it, only out of it.
const CLAW = motion('claw', {
	armour: [0.25, 0.92],
	bite: [0.69, 0.92],
	blend: 0.26,
	dur: 1.98,
	free: 1.72,
	harm: 33,
	heel: [16, 0],
	iron: true,
	keys: [
		{
			blade: [-90, -58, 0],
			chest: [-14, 4, 2],
			grip: [-0.866, -0.761, -0.1],
			hips: [-10, 2, 0],
			look: [0, 0],
			palm: [0.58, -0.8, 0.08],
			place: [0, 0.02, 0],
			t: 0
		},
		{
			blade: [-142, -30, 0],
			chest: [-58, 2, 0],
			grip: [-0.698, -0.45, -0.964],
			hips: [-28, 5, 0],
			palm: [0.5, -0.45, 0.45],
			place: [0, -0.06, -0.06],
			t: 0.36
		},
		{
			blade: [-152, -24, 0],
			chest: [-66, 2, -2],
			grip: [-0.562, -0.36, -1.119],
			hips: [-34, 6, 0],
			place: [0, -0.09, -0.08],
			t: 0.64
		},
		{
			blade: [-116, -18, 0],
			chest: [-36, 6, 0],
			grip: [-1.12, -0.284, -0.626],
			hips: [-8, 6, 0],
			place: [0, -0.09, 0.04],
			t: 0.72
		},
		{
			blade: [-64, -14, 0],
			chest: [4, 10, 0],
			grip: [-1.214, -0.223, 0.42],
			hips: [14, 6, 0],
			palm: [0.62, -0.4, 0.1],
			place: [0, -0.1, 0.12],
			t: 0.78
		},
		{blade: [-10, -15, 0], chest: [34, 11, -2], grip: [-0.496, -0.224, 1.106], hips: [28, 6, 0], t: 0.84},
		{
			blade: [26, -20, 0],
			chest: [50, 14, -3],
			grip: [0.11, -0.29, 1.084],
			hips: [34, 6, 0],
			palm: [0.62, -0.5, -0.2],
			t: 0.9
		},
		{blade: [36, -40, 0], chest: [54, 20, 2], grip: [0.163, -0.593, 0.891], place: [0, -0.1, 0.08], t: 1.08},
		{
			blade: [4, -64, 0],
			chest: [30, 26, 10],
			grip: [-0.33, -0.881, 0.6],
			hips: [22, 6, 0],
			place: [0, -0.14, 0.04],
			t: 1.42
		},
		{
			blade: [-30, -72, 0],
			chest: [6, 12, 7],
			grip: [-0.546, -0.887, 0.279],
			hips: [4, 6, 0],
			place: [0, -0.06, 0.04],
			t: 1.76
		},
		{...GUARD, t: 1.98}
	],
	loose: 9,
	low: true,
	lunge: {far: 1, flat: false, from: 0.5, to: 0.9},
	next: 1.68,
	out: 0.45,
	power: 5.4,
	side: 1,
	stand: [
		[0.34, -0.32],
		[-0.32, 0.36]
	],
	steps: [
		{at: 0.5, foot: 1, high: 0.2, strike: -6, till: 0.77, trail: 28, x: -0.32, yaw: -0.2, z: 0.36},
		{at: 0.8, foot: 0, high: 0.08, strike: 0, till: 1.02, trail: 28, x: 0.34, yaw: 0.5, z: -0.32}
	],
	stiff: 1.35,
	stop: 0.12,
	tells: 0.53,
	touch: 0.8,
	track: 0.62,
	turn: 6,
	warn: 'red',
	wear: 60
})
// The line is cut: the drawn arm drops, and it stands open.
const LIMP = motion('limp', {
	blend: 0.14,
	dur: 1.12,
	free: 1,
	grip: 7,
	keys: [
		{
			blade: [-100, -52, 0],
			chest: [14, 16, -14],
			grip: [-0.934, -0.594, 0.006],
			hips: [-6, 2, 0],
			look: [0, 14],
			palm: [0.6, -0.5, 0.5],
			place: [0, -0.1, -0.06],
			t: 0
		},
		{
			blade: [-84, -58, 0],
			chest: [20, 26, -12],
			grip: [-0.851, -0.661, 0.19],
			look: [0, 26],
			palm: [0.6, -0.8, 0.2],
			place: [0, -0.17, -0.06],
			t: 0.3
		},
		{blade: [-70, -64, 0], chest: [12, 22, -8], grip: [-0.766, -0.734, 0.218], place: [0, -0.15, -0.06], t: 0.75},
		{...GUARD, t: 1.1}
	],
	loose: 0.3,
	next: 0.98,
	out: 0.35,
	stiff: 0.75
})
// The drawn arm is lifted, then drawn on and on, out to him.
const REACH = motion('reach', {
	blend: 0.24,
	brake: 14,
	dur: 2.12,
	free: 1.9,
	grabs: {far: 3.3, from: 0.7, speed: 2.5, till: 1.75, turn: 1.9},
	keys: [
		{...GUARD, t: 0},
		{
			blade: [-120, -68, 0],
			chest: [-24, 4, -3],
			grip: [-0.662, -0.794, -0.333],
			hips: [-16, 2, 0],
			palm: [0.5, -0.25, 0.6],
			t: 0.36
		},
		{
			blade: [-140, -62, 0],
			chest: [-32, 5, -4],
			grip: [-0.615, -0.748, -0.535],
			hips: [-20, 2, 0],
			palm: [0.42, -0.06, 0.82],
			place: [0, 0.02, -0.03],
			t: 0.7
		},
		{blade: [-145, -60, 0], chest: [-32, 8, -4], grip: [-0.602, -0.733, -0.579], place: [0, 0.02, 0.02], t: 1.75},
		{...GUARD, t: 2.1}
	],
	loose: 0.7,
	next: 1.9,
	out: 0.4,
	roams: [0.6, 1.75],
	stiff: 0.8,
	track: 1.75,
	turn: 3
})

export const HALF_CARRY = motion('', {
	even: true,
	keys: [
		{...GUARD, t: 0},
		{blade: [-140, -70, 0], chest: [0, 9, 2], grip: [-0.606, -0.841, -0.231], hips: [0, 4, 0], t: 1}
	]
})
// No balance left: the red half gets too heavy, the shoulders tip, the claw scrapes along behind.
export const HALF_SPENT = pose({
	blade: [-125, -62, 0],
	chest: [8, 14, 20],
	grip: [-0.762, -0.953, -0.19],
	hips: [0, 5, 6],
	look: [0, 8],
	palm: [0.62, -0.6, 0.14],
	place: [-0.07, -0.12, 0]
})
export const HALF_MOTIONS = {...LEARNT, beckon: BECKON, claw: CLAW, limp: LIMP, reach: REACH}
