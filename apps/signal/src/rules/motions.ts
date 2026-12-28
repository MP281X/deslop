// What each move wants of a body, as the approved prototype settled it: a few poses at a few moments. Angles in degrees,
// metres from between the feet, the grip from between the shoulders. A key names only what changes from the key before.
import {motion, pose} from './motion.ts'
import type {MotionOptions} from './motion.ts'

const GUARD = {
	blade: [7, 54, 8],
	chest: [-26, 14, -2],
	grip: [-0.07, -0.4, 0.33],
	hips: [-30, 8, 0],
	look: [0, 0],
	place: [0, -0.1, 0.02],
	t: 0
} as const
const CROUCHES = [
	{
		blade: [-158, 4, 40],
		chest: [-16, 50, -2],
		grip: [-0.24, -0.36, 0.16],
		hips: [0, 34, 0],
		look: [0, 0],
		place: [0, -0.5, 0.02],
		t: 0
	},
	{
		blade: [-164, 10, 40],
		chest: [-16, 54, -2],
		grip: [-0.24, -0.38, 0.12],
		hips: [0, 36, 0],
		place: [0, -0.52, 0.02],
		t: 0.085
	}
] as const
// On a hook's rope: stretched out, the chest first and the blade behind him.
const HANGING = {
	blend: 0.09,
	dur: 9,
	free: 9,
	keys: [
		{
			blade: [-158, -24, 30],
			chest: [0, 0, 0],
			grip: [-0.27, -0.36, -0.02],
			hips: [0, 0, 0],
			look: [0, -6],
			place: [0, 0, 0],
			t: 0
		}
	],
	lock: [0, 0],
	loose: 9,
	out: 0.2,
	steer: true,
	stiff: 1.1
} as const satisfies MotionOptions
const REBOUNDING = {
	blend: 0.2,
	dur: 0.24,
	free: 0.16,
	grip: 12,
	keys: [
		{
			blade: [7, 54, 8],
			chest: [-26, 17, -2],
			grip: [-0.07, -0.4, 0.33],
			hips: [-30, 8, 0],
			look: [0, 0],
			place: [0, -0.1, 0.02],
			t: 0
		},
		{chest: [-26, 14, -2], t: 0.2}
	],
	lock: [0, 0.03],
	loose: 0.4,
	next: 0.14,
	out: 0.1,
	stiff: 1.5
} satisfies MotionOptions
const DODGING = {
	blend: 0.045,
	dash: true,
	dur: 0.34,
	free: 0.16,
	keys: [
		...CROUCHES,
		{
			blade: [-120, -10, 20],
			chest: [-26, 12, -2],
			grip: [-0.2, -0.42, 0.26],
			hips: [-18, 2, 0],
			place: [0, -0.4, -0.12],
			t: 0.165
		},
		{
			blade: [-30, 30, 10],
			chest: [-26, 15, -2],
			grip: [-0.1, -0.42, 0.33],
			hips: [-26, 2, 0],
			place: [0, -0.16, -0.12],
			t: 0.36
		}
	],
	lock: [0, 0.1],
	loose: 0.9,
	lunge: {far: 2.4, flat: true, from: 0, to: 0.16},
	next: 0.13,
	out: 0.2,
	stiff: 1.5
} satisfies MotionOptions

// On his back, his head as high as it comes to lie.
function lieBack(head: number) {
	return motion('dieback', {
		blend: 0.12,
		drops: 0.26,
		dur: 99,
		free: 99,
		grip: 9,
		hands: [
			[0.42, -0.24, 0.02],
			[0.46, -0.12, 0.02]
		],
		keys: [
			{
				blade: [-44, 44, 0],
				chest: [-6, -20, -2],
				grip: [-0.14, -0.06, 0.4],
				hips: [-8, -10, 0],
				look: [0, -16],
				place: [0, -0.14, -0.1],
				t: 0
			},
			{
				blade: [-50, 14, 0],
				chest: [-6, 6, 6],
				grip: [-0.2, -0.22, 0.4],
				hips: [-8, -22, 0],
				look: [0, 26],
				place: [0, -0.34, -0.2],
				t: 0.2
			},
			{
				blade: [-54, 2, 0],
				chest: [-6, -22, 9],
				grip: [-0.27, -0.12, 0.36],
				hips: [-8, -44, 0],
				look: [0, 34],
				place: [0, -0.74, -0.36],
				t: 0.42
			},
			{
				chest: [-6, -42, 8],
				grip: [-0.3, -0.04, 0.34],
				hips: [-8, -56, 0],
				look: [0, 22],
				place: [0, -0.84, -0.4],
				t: 0.52
			},
			{
				blade: [-34, 0, 0],
				chest: [-6, -81, 5],
				grip: [-0.36, 0.02, 0.3],
				hips: [-8, -82, 0],
				look: [0, head + 10],
				place: [0, -0.87, -0.46],
				t: 0.72
			},
			{chest: [-6, -76, 5], hips: [-8, -78, 0], look: [0, head - 6], place: [0, -0.855, -0.46], t: 0.8},
			{chest: [-6, -82, 5], hips: [-8, -84, 0], look: [0, head], place: [0, -0.865, -0.46], t: 0.98}
		],
		lay: [-62, -70],
		lob: [-1.2, 0.1, -1.6, 0.4],
		loose: 3,
		lying: true,
		next: 99,
		rest: 1.5,
		steps: [
			{at: 0.1, foot: 0, high: 0.08, strike: 0, till: 0.34, trail: 10, x: 0.2, yaw: 0.35, z: 0.3},
			{at: 0.2, foot: 1, high: 0.1, strike: 0, till: 0.5, trail: -10, x: -0.2, yaw: -0.4, z: 0.42},
			{at: 0.5, foot: 1, high: 0.03, strike: 0, till: 0.76, trail: -20, x: -0.17, yaw: -0.45, z: 0.67},
			{at: 0.56, foot: 0, high: 0.03, strike: 0, till: 0.84, trail: -20, x: 0.22, yaw: 0.55, z: 0.6}
		],
		stiff: 0.75
	})
}

// His guard is gone, he reels, his feet look for him, and the leg behind gives in: on one side or the other. `soon` is how
// much earlier than usual he is up again.
function reel(name: string, how: {readonly left: boolean; readonly soon: number}) {
	const s = how.left ? 1 : -1
	const hind = how.left ? 0 : 1
	return motion(name, {
		bears: 0.7,
		blend: 0.1,
		dur: 3.05 - how.soon,
		free: 2.94,
		gives: 0.36,
		grip: 4.4,
		heel: how.left ? [60, 0] : [0, 60],
		keys: [
			{
				blade: [-74, 60, 0],
				chest: [-40, -8, -6],
				grip: [-0.24, -0.06, 0.3],
				hips: [14 * s, -6, 0],
				look: [0, -14],
				place: [0, -0.1, -0.06],
				t: 0
			},
			{
				blade: [-100, 34, 0],
				chest: [-48, -6, -8],
				grip: [-0.27, -0.2, 0.26],
				hips: [18 * s, -6, 0],
				look: [0, 4],
				place: [0, -0.17, -0.06],
				t: 0.2
			},
			{
				blade: how.left ? [-30, 6, 0] : [-74, -4, 0],
				chest: [-30, 12, 3],
				grip: [how.left ? -0.08 : -0.22, -0.4, 0.34],
				hips: [18 * s, 6, 0],
				look: [0, 24],
				place: [0, -0.3, 0],
				t: 0.42
			},
			{
				blade: [how.left ? 40 : -52, -26, 0],
				chest: [14 * s, 42, 5],
				grip: [how.left ? 0.1 : -0.16, -0.5, 0.34],
				hips: [14 * s, 15, 0],
				look: [0, 36],
				place: [0, -0.46, 0],
				t: 0.7
			},
			{
				blade: [how.left ? 40 : -52, -28, 0],
				chest: [12 * s, 50, 4],
				grip: [how.left ? 0.1 : -0.16, -0.52, 0.34],
				hips: [14 * s, 18, 0],
				look: [0, 40],
				place: [0, -0.48, 0],
				t: 2.5 - how.soon
			},
			{
				blade: [-20, 4, 0],
				chest: [-16, 36, 3],
				grip: [-0.1, -0.44, 0.4],
				hips: [-20, 16, 0],
				look: [0, 12],
				place: [0, -0.24, 0.04],
				t: 2.78 - how.soon
			},
			{
				blade: [22, 50, 0],
				chest: [-14, 13, 3],
				grip: [-0.06, -0.36, 0.4],
				hips: [-20, 6, 0],
				look: [0, 0],
				place: [0, -0.06, 0.02],
				t: 3.1 - how.soon
			}
		],
		kneel: hind,
		loose: 0.34,
		next: 2.9,
		out: 0.35,
		rises: 2.5 - how.soon,
		stand: how.left
			? [
					[0.15, -0.62],
					[-0.18, 0.36]
				]
			: [
					[0.18, 0.36],
					[-0.15, -0.62]
				],
		steps: [
			{at: 0.02, foot: hind, high: 0.07, strike: 0, till: 0.2, trail: 30, x: 0.2 * s, z: -0.72},
			{at: 0.19, foot: 1 - hind, high: 0.06, strike: 0, till: 0.36, trail: 16, x: -0.18 * s, z: 0.3},
			{at: 0.33, foot: hind, high: 0.05, strike: 0, till: 0.48, trail: 40, x: 0.15 * s, z: -0.62}
		],
		stiff: 0.6,
		track: 0
	})
}

const CUT1 = motion('cut1', {
	bite: [0.105467, 0.222963],
	blend: 0.07,
	dur: 0.72,
	free: 0.36,
	harm: 9,
	heel: [24, 0],
	keys: [
		{
			blade: [-28, 118, 20],
			chest: [-56, 2, -5],
			grip: [-0.2, -0.06, 0.1],
			hips: [-36, 4, 0],
			look: [0, 0],
			place: [0, -0.1, -0.05],
			t: 0
		},
		{
			blade: [-46, 134, 22],
			chest: [-68, -3, -8],
			grip: [-0.24, 0, 0.04],
			hips: [-42, 4, 0],
			place: [0, -0.13, -0.09],
			t: 0.07
		},
		{
			blade: [-46, 98, 28],
			chest: [-30, 8, -2],
			grip: [-0.19, 0.02, 0.26],
			hips: [-8, 4, 0],
			place: [0, -0.15, 0.06],
			t: 0.108
		},
		{
			blade: [-22, 34, 34],
			chest: [8, 21, 4],
			grip: [-0.06, -0.18, 0.5],
			hips: [12, 12, 0],
			place: [0, -0.19, 0.16],
			t: 0.142
		},
		{
			blade: [34, -16, 42],
			chest: [38, 29, 8],
			grip: [0.15, -0.42, 0.38],
			hips: [24, 12, 0],
			place: [0, -0.21, 0.19],
			t: 0.182
		},
		{
			blade: [92, -24, 52],
			chest: [54, 30, 9],
			grip: [0.25, -0.43, 0.24],
			hips: [28, 12, 0],
			place: [0, -0.2, 0.17],
			t: 0.34
		},
		{
			blade: [80, -6, 40],
			chest: [40, 22, 5],
			grip: [0.2, -0.42, 0.27],
			hips: [20, 12, 0],
			place: [0, -0.15, 0.1],
			t: 0.56
		}
	],
	late: 0.8,
	lock: [0.09, 0.19],
	lunge: {far: 1, flat: false, from: 0.025, to: 0.145},
	next: 0.3,
	out: 0.4,
	power: 3.2,
	side: 1,
	slow: 0.15,
	snap: true,
	stand: [
		[0.17, -0.36],
		[-0.13, 0.42]
	],
	steps: [{at: 0.028824, foot: 1, high: 0.13, strike: 0, till: 0.152, trail: 28, x: -0.13, yaw: -0.12, z: 0.42}],
	stiff: 2.4,
	stop: 0.05,
	track: 0.11,
	turn: 40,
	up: -0.5,
	wear: 12
})
const CUT2 = motion('cut2', {
	bite: [0.092, 0.254923],
	blend: 0.07,
	dur: 0.68,
	free: 0.36,
	harm: 9,
	heel: [0, 30],
	keys: [
		{
			blade: [118, -16, -62],
			chest: [58, 24, 9],
			grip: [0.33, -0.38, 0.2],
			hips: [34, 12, 0],
			look: [0, 0],
			place: [0, -0.16, 0],
			t: 0
		},
		{
			blade: [134, -20, -92],
			chest: [72, 26, 12],
			grip: [0.35, -0.38, 0.15],
			hips: [40, 14, 0],
			place: [0, -0.2, -0.06],
			t: 0.062
		},
		{
			blade: [86, -14, -118],
			chest: [38, 20, 5],
			grip: [0.3, -0.34, 0.38],
			hips: [10, 10, 0],
			place: [0, -0.19, 0.08],
			t: 0.102
		},
		{
			blade: [14, 16, -132],
			chest: [-2, 11, -4],
			grip: [0, -0.16, 0.53],
			hips: [-14, 5, 0],
			place: [0, -0.14, 0.15],
			t: 0.14
		},
		{
			blade: [-42, 52, -128],
			chest: [-36, 1, -10],
			grip: [-0.2, 0.06, 0.42],
			hips: [-28, 0, 0],
			place: [0, -0.08, 0.15],
			t: 0.182
		},
		{
			blade: [-80, 78, -112],
			chest: [-58, -6, -12],
			grip: [-0.31, 0.1, 0.27],
			hips: [-36, -2, 0],
			place: [0, -0.045, 0.11],
			t: 0.34
		},
		{
			blade: [-62, 74, -60],
			chest: [-46, 3, -6],
			grip: [-0.27, -0.06, 0.29],
			hips: [-30, 3, 0],
			place: [0, -0.09, 0.05],
			t: 0.54
		}
	],
	late: 0.8,
	lock: [0.09, 0.19],
	lunge: {far: 1, flat: false, from: 0.015, to: 0.14},
	next: 0.3,
	out: 0.4,
	power: 3.4,
	side: -1,
	slow: 0.15,
	snap: true,
	stand: [
		[0.14, 0.42],
		[-0.17, -0.36]
	],
	steps: [{at: 0.0155, foot: 0, high: 0.12, strike: 0, till: 0.1575, trail: 28, x: 0.14, yaw: 0.12, z: 0.42}],
	stiff: 2.4,
	stop: 0.05,
	track: 0.11,
	turn: 40,
	up: 1,
	wear: 12
})
const CUT3 = motion('cut3', {
	bite: [0.132667, 0.235742],
	blend: 0.07,
	dur: 0.88,
	free: 0.5,
	harm: 13,
	heel: [20, 0],
	keys: [
		{
			blade: [-34, 96, -30],
			chest: [-34, -2, -4],
			grip: [-0.12, 0.12, 0.34],
			hips: [-20, 0, 0],
			look: [0, 0],
			place: [0, -0.06, -0.03],
			t: 0
		},
		{
			blade: [-10, 122, 0],
			chest: [-14, -13, 0],
			grip: [-0.03, 0.28, 0.29],
			hips: [-10, -5, 0],
			place: [0, 0, -0.06],
			t: 0.1
		},
		{blade: [-3, 98, 0], chest: [-6, 4, 0], grip: [0, 0.24, 0.4], hips: [-3, 6, 0], place: [0, -0.06, 0.08], t: 0.142},
		{blade: [0, 34, 0], chest: [3, 28, 0], grip: [0, -0.12, 0.56], hips: [4, 18, 0], place: [0, -0.2, 0.19], t: 0.176},
		{
			blade: [1, -20, 0],
			chest: [6, 42, 0],
			grip: [0.01, -0.44, 0.46],
			hips: [6, 24, 0],
			place: [0, -0.3, 0.22],
			t: 0.216
		},
		{
			blade: [2, -22, 0],
			chest: [6, 45, 0],
			grip: [0.01, -0.47, 0.4],
			hips: [6, 25, 0],
			place: [0, -0.33, 0.22],
			t: 0.42
		},
		{blade: [4, 4, 4], chest: [0, 28, 0], grip: [0, -0.42, 0.36], hips: [6, 15, 0], place: [0, -0.2, 0.12], t: 0.7}
	],
	late: 0.8,
	lock: [0.12, 0.23],
	lunge: {far: 1, flat: false, from: 0.04, to: 0.18},
	next: 0.66,
	out: 0.45,
	power: 4.6,
	quake: true,
	side: 0,
	slow: 0.17,
	snap: true,
	stand: [
		[0.17, -0.34],
		[-0.15, 0.44]
	],
	steps: [
		{at: 0.05, foot: 1, high: 0.22, strike: -6, till: 0.197818, trail: 28, x: -0.15, yaw: -0.15, z: 0.44},
		{at: 0.1, foot: 0, high: 0.09, strike: 0, till: 0.212364, trail: 28, x: 0.17, yaw: 0.3, z: -0.34}
	],
	stiff: 2.4,
	stop: 0.07,
	track: 0.14,
	turn: 40,
	up: -1,
	wear: 12
})
const DIE = motion('die', {
	blend: 0.12,
	drops: 0.2,
	dur: 99,
	free: 99,
	grip: 14,
	hands: [
		[0.3, 0.52, 0.06],
		[0.36, 0.2, 0.1]
	],
	heel: [62, 62],
	keys: [
		{
			blade: [-40, 40, 0],
			chest: [-10, -10, 3],
			grip: [-0.1, -0.2, 0.38],
			hips: [-14, -4, 0],
			look: [0, -14],
			place: [0, -0.14, -0.05],
			t: 0
		},
		{
			blade: [-46, -8, 0],
			chest: [-10, 18, 3],
			grip: [-0.1, -0.38, 0.36],
			hips: [-14, 4, 0],
			look: [0, 30],
			place: [0, -0.5, 0],
			t: 0.24
		},
		{
			blade: [-46, -20, 0],
			chest: [-10, 4, 7],
			grip: [-0.1, -0.46, 0.32],
			hips: [-14, -2, 0],
			look: [0, -6],
			place: [0, -0.53, -0.02],
			t: 0.34
		},
		{
			blade: [-46, -17, 0],
			chest: [-10, 26, 11],
			grip: [-0.1, -0.5, 0.33],
			hips: [-14, 12, 0],
			look: [0, 44],
			place: [0, -0.54, 0.06],
			t: 0.5
		},
		{
			blade: [-30, 0, 0],
			chest: [4, 70, 14],
			grip: [-0.12, -0.12, 0.56],
			hips: [-4, 58, 0],
			look: [0, 30],
			place: [0, -0.7, 0.36],
			t: 0.8
		},
		{
			blade: [-30, 2, 0],
			chest: [4, 82, 16],
			grip: [-0.12, 0.06, 0.56],
			hips: [-4, 78, 0],
			look: [0, 10],
			place: [0, -0.84, 0.56],
			t: 0.92
		},
		{chest: [4, 81, 16], hips: [-4, 77, 0], place: [0, -0.835, 0.56], t: 1.1}
	],
	lob: [-1.1, 0.5, -1.5, 0.9],
	loose: 3,
	lying: true,
	next: 99,
	rest: 1.5,
	stand: [
		[0.2, -0.4],
		[-0.2, -0.46]
	],
	steps: [
		{at: 0.06, foot: 1, high: 0.05, strike: 0, till: 0.216, trail: 50, x: -0.2, yaw: -0.1, z: -0.46},
		{at: 0.144, foot: 0, high: 0.05, strike: 0, till: 0.273333, trail: 50, x: 0.2, yaw: 0.1, z: -0.4}
	],
	stiff: 0.7,
	track: 0
})
const DIEBACK = lieBack(-14)
const DODGE = motion('dodge', DODGING)
const FALL = motion('fall', {
	blend: 0.13,
	dur: 1.84,
	free: 1.6,
	grip: 6,
	keys: [
		{
			blade: [-40, 40, 0],
			chest: [-6, -24, -2],
			grip: [-0.12, 0.02, 0.38],
			hips: [-8, -16, 0],
			look: [0, -10],
			place: [0, -0.2, -0.12],
			t: 0
		},
		{
			blade: [-64, 34, 0],
			chest: [-6, -54, -2],
			grip: [-0.16, 0.22, 0.32],
			hips: [-8, -48, 0],
			look: [0, 20],
			place: [0, -0.5, -0.3],
			t: 0.17
		},
		{
			blade: [-84, 8, 0],
			chest: [-6, -74, -2],
			grip: [-0.2, 0.32, 0.1],
			hips: [-8, -76, 0],
			look: [0, 42],
			place: [0, -0.86, -0.46],
			t: 0.33
		},
		{
			blade: [-84, 2, 0],
			chest: [-6, -64, -2],
			grip: [-0.2, 0.3, 0.1],
			hips: [-8, -70, 0],
			look: [0, 46],
			place: [0, -0.83, -0.46],
			t: 0.44
		},
		{
			blade: [-84, 0, 0],
			chest: [-6, -76, -2],
			grip: [-0.2, 0.29, 0.1],
			hips: [-8, -78, 0],
			look: [0, 36],
			place: [0, -0.87, -0.46],
			t: 0.78
		},
		{
			blade: [-50, 0, 0],
			chest: [-20, 4, -2],
			grip: [-0.2, -0.04, 0.42],
			hips: [-14, -30, 0],
			look: [0, 10],
			place: [0, -0.78, -0.27],
			t: 1
		},
		{
			blade: [-18, -30, 0],
			chest: [-16, 42, 4],
			grip: [-0.1, -0.12, 0.48],
			hips: [-18, -8, 0],
			look: [0, 0],
			place: [0, -0.6, 0.04],
			t: 1.2
		},
		{
			blade: [-12, -22, 0],
			chest: [-18, 44, 4],
			grip: [-0.1, -0.22, 0.46],
			hips: [-24, 10, 0],
			place: [0, -0.42, 0.1],
			t: 1.36
		},
		{
			blade: [-10, -6, 0],
			chest: [-22, 38, 4],
			grip: [-0.1, -0.3, 0.42],
			hips: [-26, 18, 0],
			place: [0, -0.32, 0.05],
			t: 1.55
		},
		{
			blade: [7, 54, 8],
			chest: [-26, 14, -2],
			grip: [-0.07, -0.4, 0.33],
			hips: [-30, 8, 0],
			place: [0, -0.1, 0.02],
			t: 1.8
		}
	],
	lock: [0, 1.4],
	loose: 3,
	lying: true,
	next: 1.5,
	out: 0.25,
	stand: [
		[0.2, 0.46],
		[-0.2, 0.36]
	],
	steps: [
		{at: 0.04, foot: 0, high: 0.34, strike: 0, till: 0.32, trail: -20, x: 0.2, yaw: 0.2, z: 0.46},
		{at: 0.08, foot: 1, high: 0.28, strike: 0, till: 0.37, trail: -14, x: -0.2, yaw: -0.3, z: 0.36},
		{at: 1.24, foot: 1, high: 0.07, strike: 0, till: 1.48, trail: 28, x: -0.24, yaw: -0.5, z: -0.3},
		{at: 1.5, foot: 0, high: 0.06, strike: 0, till: 1.7, trail: 28, x: 0.17, z: 0.3}
	],
	stiff: 0.9
})
const FALLCUT = motion('fallcut', {
	blend: 0.07,
	dur: 0.86,
	falls: 0.09,
	free: 0.5,
	harm: 16,
	heel: [14, 0],
	keys: [
		{
			blade: [-14, 124, 0],
			chest: [-14, -10, -2],
			grip: [-0.05, 0.24, 0.28],
			hips: [-8, -4, 0],
			look: [0, 0],
			place: [0, 0, -0.04],
			t: 0
		},
		{blade: [-8, 146, 0], chest: [-10, -20, -2], grip: [-0.02, 0.32, 0.2], hips: [-6, -8, 0], look: [0, 24], t: 0.1},
		{t: 0.13},
		{
			blade: [0, 74, 0],
			chest: [0, 14, -2],
			grip: [0, 0.16, 0.46],
			hips: [0, 10, 0],
			look: [0, 10],
			place: [0, -0.1, 0.1],
			t: 0.17
		},
		{
			blade: [1, -18, 0],
			chest: [3, 42, -2],
			grip: [0.01, -0.44, 0.48],
			hips: [4, 26, 0],
			look: [0, 0],
			place: [0, -0.36, 0.2],
			t: 0.215
		},
		{
			blade: [1, -20, 0],
			chest: [3, 46, -2],
			grip: [0.01, -0.47, 0.42],
			hips: [4, 27, 0],
			place: [0, -0.4, 0.2],
			t: 0.42
		},
		{
			blade: [5, 16, 0],
			chest: [-8, 24, -2],
			grip: [-0.04, -0.4, 0.38],
			hips: [-10, 12, 0],
			place: [0, -0.18, 0.06],
			t: 0.72
		}
	],
	late: 0.8,
	lock: [0.13, 0.24],
	loose: 1.4,
	next: 0.44,
	out: 0.3,
	power: 5,
	quake: true,
	side: 0,
	slow: 0.24,
	stand: [
		[0.2, -0.24],
		[-0.18, 0.4]
	],
	stiff: 2.4,
	stop: 0.1,
	track: 0.16,
	turn: 16,
	up: -1,
	wear: 35
})
const HEAVY = motion('heavy', {
	bite: [0.316111, 0.445],
	blend: 0.24,
	dur: 1.02,
	free: 0.62,
	harm: 22,
	heel: [10, 0],
	hold: 0.28,
	keys: [
		{
			blade: [-118, 2, 60],
			chest: [-52, 14, 3],
			grip: [-0.27, -0.36, 0.12],
			hips: [-34, 8, 0],
			look: [0, 0],
			place: [0, -0.17, -0.08],
			t: 0
		},
		{
			blade: [-146, -6, 78],
			chest: [-70, 17, 6],
			grip: [-0.28, -0.34, 0],
			hips: [-46, 10, 0],
			place: [0, -0.25, -0.13],
			t: 0.285
		},
		{
			blade: [-108, -3, 84],
			chest: [-46, 16, 3],
			grip: [-0.29, -0.28, 0.24],
			hips: [-8, 10, 0],
			place: [0, -0.25, 0.04],
			t: 0.32
		},
		{
			blade: [-10, 3, 90],
			chest: [4, 18, -3],
			grip: [-0.03, -0.22, 0.56],
			hips: [26, 10, 0],
			place: [0, -0.22, 0.17],
			t: 0.355
		},
		{
			blade: [66, 12, 88],
			chest: [48, 14, -7],
			grip: [0.22, -0.18, 0.42],
			hips: [42, 10, 0],
			place: [0, -0.18, 0.18],
			t: 0.4
		},
		{
			blade: [126, 24, 76],
			chest: [76, 7, -9],
			grip: [0.3, -0.12, 0.16],
			hips: [52, 10, 0],
			place: [0, -0.13, 0.12],
			t: 0.58
		},
		{
			blade: [98, 6, 40],
			chest: [52, 14, -3],
			grip: [0.24, -0.3, 0.24],
			hips: [34, 10, 0],
			place: [0, -0.14, 0.06],
			t: 0.88
		}
	],
	late: 0.75,
	lock: [0.3, 0.4],
	lunge: {far: 1, flat: false, from: 0.28, to: 0.365},
	next: 0.56,
	out: 0.46,
	power: 5.6,
	side: 1,
	slow: 0.42,
	snap: true,
	stand: [
		[0.18, -0.34],
		[-0.16, 0.44]
	],
	steps: [
		{at: 0.285, foot: 1, high: 0.15, strike: 0, till: 0.372308, trail: 28, x: -0.16, yaw: 0.05, z: 0.44},
		{at: 0.386154, foot: 0, high: 0.06, strike: 0, till: 0.6175, trail: 28, x: 0.2, yaw: 0.7, z: -0.36}
	],
	stiff: 2.4,
	stop: 0.1,
	track: 0.296667,
	turn: 11,
	wear: 28
})
const HURT = motion('hurt', {
	blend: 0.12,
	dur: 0.44,
	free: 0.3,
	grip: 7,
	keys: [
		{
			blade: [-34, 38, 14],
			chest: [-8, 2, -2],
			grip: [-0.1, -0.3, 0.38],
			hips: [-14, 8, 0],
			look: [0, 8],
			place: [0, -0.12, -0.05],
			t: 0
		},
		{
			blade: [-46, 20, 14],
			chest: [-8, 13, -2],
			grip: [-0.1, -0.34, 0.4],
			look: [0, 16],
			place: [0, -0.2, -0.05],
			t: 0.16
		},
		{blade: [-14, 34, 14], chest: [-18, 15, -2], hips: [-24, 8, 0], place: [0, -0.14, -0.05], t: 0.42}
	],
	lock: [0, 0.2],
	loose: 0.2,
	next: 0.3,
	out: 0.34,
	stiff: 0.7
})
const LEAP = motion('leap', {
	blend: 0.1,
	dur: 9,
	free: 9,
	keys: [
		{
			blade: [-80, 20, 20],
			chest: [-30, 4, -2],
			grip: [-0.2, -0.34, 0.28],
			hips: [-14, 2, 0],
			look: [0, 0],
			place: [0, -0.04, 0],
			t: 0
		},
		{
			blade: [-124, 14, 30],
			chest: [-34, 16, -2],
			grip: [-0.24, -0.36, 0.18],
			hips: [-14, 12, 0],
			place: [0, -0.02, 0],
			t: 0.16
		},
		{
			blade: [-90, 6, 20],
			chest: [-30, 22, -2],
			grip: [-0.2, -0.4, 0.28],
			hips: [-14, 10, 0],
			look: [0, 14],
			place: [0, -0.06, 0],
			t: 0.4
		},
		{
			blade: [-50, 24, 20],
			chest: [-30, 16, -2],
			grip: [-0.2, -0.4, 0.33],
			hips: [-14, 4, 0],
			look: [0, 8],
			place: [0, -0.12, 0],
			t: 0.6
		}
	],
	lock: [0, 0],
	loose: 9,
	next: 0,
	out: 0.2,
	steer: true,
	stiff: 1
})
const PARRY = motion('parry', {
	blend: 0.075,
	dur: 0.5,
	free: 0.32,
	hold: 0.14,
	keys: [
		{
			blade: [72, 30, -70],
			chest: [-8, 6, -2],
			grip: [-0.06, -0.13, 0.43],
			hips: [-14, 4, 0],
			look: [0, 0],
			place: [0, -0.12, 0.03],
			t: 0
		},
		{blade: [78, 26, -70], chest: [-2, 9, -2], grip: [-0.06, -0.1, 0.46], place: [0, -0.15, 0.06], t: 0.12},
		{
			blade: [60, 36, -40],
			chest: [-14, 9, -2],
			grip: [-0.06, -0.2, 0.4],
			hips: [-20, 4, 0],
			place: [0, -0.12, 0.02],
			t: 0.36
		}
	],
	lock: [0, 0],
	loose: 0.3,
	next: 0.24,
	out: 0.3,
	pin: true,
	stiff: 1.6,
	turn: 14,
	ward: [0.015, 0.3]
})
const REBOUND = motion('rebound', REBOUNDING)
const RISE = motion('rise', {
	blend: 0.4,
	dur: 1.06,
	free: 0.82,
	grip: 6,
	keys: [
		{
			blade: [-84, 0, 0],
			chest: [-6, -76, -2],
			grip: [-0.2, 0.29, 0.1],
			hips: [-8, -78, 0],
			look: [0, 36],
			place: [0, -0.87, -0.46],
			t: 0
		},
		{
			blade: [-50, 0, 0],
			chest: [-20, 4, -2],
			grip: [-0.2, -0.04, 0.42],
			hips: [-14, -30, 0],
			look: [0, 10],
			place: [0, -0.78, -0.27],
			t: 0.22
		},
		{
			blade: [-18, -30, 0],
			chest: [-16, 42, 4],
			grip: [-0.1, -0.12, 0.48],
			hips: [-18, -8, 0],
			look: [0, 0],
			place: [0, -0.6, 0.04],
			t: 0.42
		},
		{
			blade: [-12, -22, 0],
			chest: [-18, 44, 4],
			grip: [-0.1, -0.22, 0.46],
			hips: [-24, 10, 0],
			place: [0, -0.42, 0.1],
			t: 0.58
		},
		{
			blade: [-10, -6, 0],
			chest: [-22, 38, 4],
			grip: [-0.1, -0.3, 0.42],
			hips: [-26, 18, 0],
			place: [0, -0.32, 0.05],
			t: 0.77
		},
		{
			blade: [7, 54, 8],
			chest: [-26, 14, -2],
			grip: [-0.07, -0.4, 0.33],
			hips: [-30, 8, 0],
			place: [0, -0.1, 0.02],
			t: 1.02
		}
	],
	lock: [0, 0.62],
	loose: 3,
	lying: true,
	next: 0.72,
	out: 0.25,
	stand: [
		[0.2, 0.46],
		[-0.2, 0.36]
	],
	steps: [
		{at: 0.46, foot: 1, high: 0.07, strike: 0, till: 0.7, trail: 28, x: -0.24, yaw: -0.5, z: -0.3},
		{at: 0.72, foot: 0, high: 0.06, strike: 0, till: 0.92, trail: 28, x: 0.17, z: 0.3}
	],
	stiff: 0.9
})
const SLIP = motion('slip', {
	blend: 0.045,
	dash: true,
	dur: 0.52,
	free: 0.36,
	keys: [
		...CROUCHES,
		{
			blade: [-140, -4, 26],
			chest: [-22, 40, -2],
			grip: [-0.22, -0.42, 0.2],
			hips: [-14, 24, 0],
			place: [0, -0.5, -0.06],
			t: 0.17
		},
		{
			blade: [-90, 4, 16],
			chest: [-26, 34, -2],
			grip: [-0.18, -0.42, 0.28],
			hips: [-22, 18, 0],
			place: [0, -0.42, -0.06],
			t: 0.3
		},
		{
			blade: [-30, 30, 10],
			chest: [-26, 15, -2],
			grip: [-0.1, -0.42, 0.33],
			hips: [-26, 8, 0],
			place: [0, -0.16, 0],
			t: 0.52
		}
	],
	lock: [0, 0.34],
	loose: 0.9,
	lunge: {far: 1.2, flat: true, from: 0, to: 0.16},
	next: 0.34,
	out: 0.2,
	stiff: 1.5
})
const THUD = motion('thud', {
	blend: 0.05,
	dur: 0.44,
	free: 0.24,
	keys: [
		{
			blade: [-110, 4, 26],
			chest: [-18, 26, -2],
			grip: [-0.24, -0.36, 0.2],
			hips: [-14, 16, 0],
			look: [0, 0],
			place: [0, -0.3, 0.02],
			t: 0
		},
		{
			blade: [-124, 4, 26],
			chest: [-18, 48, -2],
			grip: [-0.24, -0.38, 0.16],
			hips: [-14, 32, 0],
			place: [0, -0.54, 0.02],
			t: 0.07
		},
		{chest: [-18, 44, -2], hips: [-14, 28, 0], place: [0, -0.5, 0.02], t: 0.18},
		{
			blade: [-40, 26, 10],
			chest: [-24, 14, -2],
			grip: [-0.14, -0.38, 0.32],
			hips: [-20, 8, 0],
			place: [0, -0.14, 0],
			t: 0.42
		}
	],
	lock: [0, 0.2],
	loose: 0.9,
	next: 0.22,
	out: 0.24,
	stiff: 1.4
})
const WARD = motion('ward', {
	blend: 0.07,
	dur: 0.48,
	free: 0.2,
	grip: 9,
	keys: [
		{
			blade: [20, 74, -20],
			chest: [-34, -4, -2],
			grip: [-0.16, -0.04, 0.32],
			hips: [-26, 0, 0],
			look: [0, 0],
			place: [0, -0.15, -0.07],
			t: 0
		},
		{
			blade: [-18, 96, 0],
			chest: [-46, -2, -2],
			grip: [-0.21, 0, 0.24],
			hips: [-32, 0, 0],
			place: [0, -0.17, -0.09],
			t: 0.13
		},
		{blade: [4, 60, 8], chest: [-30, 8, -2], grip: [-0.1, -0.34, 0.34], hips: [-26, 0, 0], place: [0, -0.12, 0], t: 0.4}
	],
	lock: [0, 0.06],
	loose: 0.2,
	next: 0.1,
	out: 0.3,
	stiff: 1.1
})
const BROKEN = motion('broken', {
	blend: 0.12,
	dur: 1.05,
	free: 0.96,
	grip: 6,
	keys: [
		{
			blade: [-70, 74, 0],
			chest: [-46, -18, -6],
			grip: [-0.24, -0.02, 0.3],
			hips: [-20, -8, 0],
			look: [0, -12],
			place: [0, -0.1, -0.14],
			t: 0
		},
		{
			blade: [-104, 50, 0],
			chest: [-58, -10, -9],
			grip: [-0.27, -0.12, 0.24],
			hips: [-30, -8, 0],
			look: [0, 10],
			place: [0, -0.2, -0.16],
			t: 0.2
		},
		{
			blade: [-60, -26, 0],
			chest: [-34, 32, 6],
			grip: [-0.18, -0.46, 0.36],
			hips: [-20, 14, 0],
			look: [0, 34],
			place: [0, -0.36, -0.02],
			t: 0.5
		},
		{
			blade: [-54, -20, 0],
			chest: [-30, 20, 0],
			grip: [-0.18, -0.44, 0.36],
			hips: [-24, 8, 0],
			look: [0, 14],
			place: [0, -0.28, -0.05],
			t: 0.8
		},
		{
			blade: [-44, -20, 0],
			chest: [-22, 30, -4],
			grip: [-0.18, -0.45, 0.36],
			hips: [-22, 12, 0],
			look: [0, 20],
			place: [0, -0.31, 0],
			t: 1.1
		},
		{
			blade: [22, 50, 0],
			chest: [-14, 13, 3],
			grip: [-0.06, -0.36, 0.4],
			hips: [-20, 6, 0],
			look: [0, 0],
			place: [0, -0.06, 0.02],
			t: 1.4
		}
	],
	loose: 0.2,
	next: 0.92,
	out: 0.35,
	stiff: 0.75
})
const FOE_DIEBACK = lieBack(-34)
const CLAMBER = motion('clamber', {
	blend: 0.14,
	dur: 1.9,
	free: 1.9,
	keys: [
		{
			blade: [-60, 0, 0],
			chest: [-10, 20, -2],
			grip: [-0.1, -0.42, 0.3],
			hips: [0, 12, 0],
			look: [0, 0],
			place: [0, -0.16, 0.02],
			t: 0
		},
		{
			blade: [-70, -4, 0],
			chest: [-6, 44, -2],
			grip: [-0.08, -0.5, 0.3],
			hips: [0, 30, 0],
			look: [0, 0],
			place: [0, -0.44, -0.04],
			t: 0.17
		},
		{
			blade: [-86, 6, 0],
			chest: [0, -14, -2],
			grip: [0, 0.3, 0.4],
			hips: [0, -8, 0],
			look: [0, -20],
			place: [0, 0, 0],
			t: 0.34
		},
		{
			blade: [-90, 0, 0],
			chest: [0, -4, -2],
			grip: [0, 0.26, 0.44],
			hips: [0, 4, 0],
			look: [0, -20],
			place: [0, 0, 0],
			t: 0.56
		},
		{
			blade: [-88, 0, 0],
			chest: [0, 44, -2],
			grip: [0, -0.34, 0.42],
			hips: [0, 26, 0],
			look: [0, 4],
			place: [0, 0, 0],
			t: 0.84
		},
		{
			blade: [-70, 8, 0],
			chest: [0, 40, -2],
			grip: [-0.14, -0.42, 0.32],
			hips: [0, 24, 0],
			look: [0, 4],
			place: [0, -0.3, 0],
			t: 1.06
		},
		{
			blade: [-30, 30, 0],
			chest: [-20, 16, -2],
			grip: [-0.14, -0.42, 0.32],
			hips: [-20, 8, 0],
			look: [0, 4],
			place: [0, -0.1, 0],
			t: 1.4
		}
	],
	lock: [0, 1.9],
	loose: 9,
	next: 1.9,
	out: 0.24,
	steer: true,
	stiff: 1.1
})
const BECKON = motion('beckon', {
	blend: 0.3,
	dur: 1.7,
	free: 0.3,
	keys: [
		GUARD,
		{
			blade: [-16, -8, 8],
			chest: [-8, 20, -2],
			grip: [-0.2, -0.3, 0.4],
			hips: [-10, 12, 0],
			look: [0, -10],
			place: [0, -0.16, 0.02],
			t: 0.3
		},
		{
			blade: [-16, -34, 8],
			chest: [-8, 28, -2],
			grip: [-0.2, -0.5, 0.4],
			hips: [-10, 12, 0],
			look: [0, -10],
			place: [0, -0.16, 0.02],
			t: 0.46
		},
		{
			blade: [-16, -14, 8],
			chest: [-8, 22, -2],
			grip: [-0.2, -0.36, 0.4],
			hips: [-10, 12, 0],
			look: [0, -10],
			place: [0, -0.16, 0.02],
			t: 0.62
		},
		{
			blade: [-16, -34, 8],
			chest: [-8, 30, -2],
			grip: [-0.2, -0.5, 0.4],
			hips: [-10, 12, 0],
			look: [0, -10],
			place: [0, -0.16, 0.02],
			t: 0.78
		},
		{
			blade: [-34, -20, 8],
			chest: [-24, 2, -2],
			grip: [-0.22, -0.44, 0.3],
			hips: [-20, 4, 0],
			look: [0, -26],
			place: [0, -0.1, 0.02],
			t: 1.05
		},
		{
			blade: [-34, -20, 8],
			chest: [-24, 2, -2],
			grip: [-0.22, -0.44, 0.3],
			hips: [-20, 4, 0],
			look: [0, -20],
			place: [0, -0.1, 0.02],
			t: 1.4
		},
		{
			blade: [7, 54, 8],
			chest: [-26, 14, -2],
			grip: [-0.07, -0.4, 0.33],
			hips: [-30, 8, 0],
			look: [0, 0],
			place: [0, -0.1, 0.02],
			t: 1.7
		}
	],
	loose: 0.7,
	next: 0.3,
	out: 0.4,
	stiff: 0.9,
	touch: 0.46,
	track: 9,
	turn: 5
})
const HOP = motion('hop', {
	...DODGING,
	blend: 0.12,
	dur: 0.5,
	free: 0.34,
	lunge: {far: 2.2, flat: true, from: 0, to: 0.2},
	next: 0.34
})
const FOE_HURT = motion('hurt', {
	blend: 0.13,
	dur: 0.54,
	free: 0.44,
	grip: 6,
	keys: [
		{
			blade: [-44, 56, 0],
			chest: [0, 0, -2],
			grip: [-0.12, -0.26, 0.46],
			hips: [-10, 8, 0],
			look: [0, 6],
			place: [0, -0.1, -0.06],
			t: 0
		},
		{
			blade: [-56, 36, 0],
			chest: [0, 14, -2],
			grip: [-0.12, -0.3, 0.48],
			look: [0, 18],
			place: [0, -0.2, -0.06],
			t: 0.18
		},
		{blade: [-40, 48, 0], chest: [-18, 14, -2], hips: [-24, 8, 0], place: [0, -0.12, -0.06], t: 0.44}
	],
	loose: 0.2,
	next: 0.44,
	out: 0.42,
	stiff: 0.65
})
const REAP = motion('reap', {
	armour: [0.4, 0.9],
	bite: [0.73, 0.92],
	blend: 0.32,
	dur: 1.65,
	free: 1.45,
	harm: 35,
	heel: [20, 0],
	keys: [
		{
			blade: [-90, 0, 80],
			chest: [-40, 26, 3],
			grip: [-0.24, -0.44, 0.24],
			hips: [-30, 10, 0],
			look: [0, 0],
			place: [0, -0.2, -0.05],
			t: 0
		},
		{
			blade: [-132, -8, 88],
			chest: [-60, 42, 6],
			grip: [-0.3, -0.5, 0.12],
			hips: [-46, 18, 0],
			place: [0, -0.42, -0.12],
			t: 0.36
		},
		{
			blade: [-140, -9, 88],
			chest: [-66, 44, 7],
			grip: [-0.3, -0.5, 0.08],
			hips: [-50, 19, 0],
			place: [0, -0.45, -0.14],
			t: 0.66
		},
		{
			blade: [-98, -10, 90],
			chest: [-40, 43, 2],
			grip: [-0.27, -0.52, 0.3],
			hips: [-6, 19, 0],
			place: [0, -0.45, 0.05],
			t: 0.75
		},
		{
			blade: [-6, -10, 90],
			chest: [4, 42, -3],
			grip: [-0.02, -0.52, 0.5],
			hips: [24, 19, 0],
			place: [0, -0.44, 0.16],
			t: 0.82
		},
		{
			blade: [64, -8, 90],
			chest: [44, 38, -6],
			grip: [0.2, -0.5, 0.4],
			hips: [36, 19, 0],
			place: [0, -0.4, 0.16],
			t: 0.89
		},
		{
			blade: [112, 4, 74],
			chest: [62, 30, -6],
			grip: [0.27, -0.44, 0.24],
			hips: [44, 19, 0],
			place: [0, -0.32, 0.1],
			t: 1.06
		},
		{
			blade: [66, 20, 30],
			chest: [30, 20, 0],
			grip: [0.16, -0.36, 0.32],
			hips: [20, 8, 0],
			place: [0, -0.14, 0.03],
			t: 1.5
		}
	],
	lunge: {far: 1.2, flat: false, from: 0.6, to: 0.86},
	next: 1.4,
	out: 0.5,
	power: 5.3,
	side: 1,
	stand: [
		[0.2, -0.34],
		[-0.19, 0.44]
	],
	steps: [{at: 0.6, foot: 1, high: 0.1, strike: 0, till: 0.81, trail: 28, x: -0.19, yaw: 0, z: 0.44}],
	stiff: 1.2,
	stop: 0.1,
	touch: 0.8,
	track: 0.7,
	turn: 6,
	up: 0.4,
	warn: 'red',
	wear: 60
})
const FOE_REBOUND = motion('rebound', {...REBOUNDING, blend: 0.22, dur: 0.62, free: 0.5, next: 0.5})
const SHORT0 = reel('short0', {left: true, soon: 0.5})
const SHORT1 = reel('short1', {left: false, soon: 0.5})
const SLAM = motion('slam', {
	armour: [0.4, 0.95],
	bite: [0.77, 0.94],
	blend: 0.34,
	dur: 1.85,
	free: 1.65,
	harm: 42,
	heel: [18, 0],
	keys: [
		{
			blade: [-8, 88, 0],
			chest: [-20, 2, 3],
			grip: [-0.1, 0.02, 0.34],
			hips: [-16, 6, 0],
			look: [0, 0],
			place: [0, -0.06, -0.04],
			t: 0
		},
		{
			blade: [-6, 128, 0],
			chest: [-16, -14, 3],
			grip: [-0.03, 0.33, 0.2],
			hips: [-14, -5, 0],
			place: [0, 0.01, -0.09],
			t: 0.4
		},
		{
			blade: [-6, 136, 0],
			chest: [-16, -18, 3],
			grip: [-0.03, 0.36, 0.17],
			hips: [-14, -7, 0],
			place: [0, 0.02, -0.11],
			t: 0.7
		},
		{blade: [-2, 98, 0], chest: [-6, 4, 3], grip: [0, 0.3, 0.38], hips: [-4, 7, 0], place: [0, -0.06, 0.08], t: 0.79},
		{blade: [0, 30, 0], chest: [3, 28, 3], grip: [0, -0.1, 0.56], hips: [4, 18, 0], place: [0, -0.2, 0.19], t: 0.86},
		{blade: [1, -16, 0], chest: [6, 40, 3], grip: [0, -0.42, 0.48], hips: [6, 24, 0], place: [0, -0.28, 0.22], t: 0.92},
		{blade: [1, -18, 0], chest: [6, 43, 3], grip: [0, -0.45, 0.44], place: [0, -0.31, 0.22], t: 1.2},
		{blade: [8, 14, 0], chest: [-6, 26, 3], grip: [0, -0.4, 0.42], hips: [-8, 14, 0], place: [0, -0.18, 0.1], t: 1.65}
	],
	lunge: {far: 1.5, flat: false, from: 0.6, to: 0.92},
	next: 1.6,
	out: 0.5,
	power: 5.4,
	quake: true,
	side: 0,
	stand: [
		[0.19, -0.34],
		[-0.18, 0.42]
	],
	steps: [{at: 0.6, foot: 1, high: 0.2, strike: -6, till: 0.85, trail: 28, x: -0.18, yaw: -0.15, z: 0.42}],
	stiff: 1.3,
	stop: 0.12,
	touch: 0.88,
	track: 0.74,
	turn: 6,
	up: -1,
	warn: 'red',
	wear: 60
})
const STAGGER0 = reel('stagger0', {left: true, soon: 0})
const STAGGER1 = reel('stagger1', {left: false, soon: 0})
const SWEEP = motion('sweep', {
	bite: [0.63, 0.82],
	blend: 0.3,
	dur: 1.55,
	free: 1.35,
	harm: 27,
	heel: [16, 0],
	keys: [
		{
			blade: [-84, 14, 70],
			chest: [-46, 12, 3],
			grip: [-0.24, -0.3, 0.22],
			hips: [-30, 6, 0],
			look: [0, 0],
			place: [0, -0.1, -0.05],
			t: 0
		},
		{
			blade: [-128, 10, 84],
			chest: [-66, 16, 6],
			grip: [-0.28, -0.28, 0.1],
			hips: [-44, 6, 0],
			place: [0, -0.2, -0.12],
			t: 0.34
		},
		{
			blade: [-136, 8, 84],
			chest: [-72, 18, 7],
			grip: [-0.28, -0.28, 0.06],
			hips: [-48, 6, 0],
			place: [0, -0.23, -0.14],
			t: 0.56
		},
		{
			blade: [-96, 4, 88],
			chest: [-44, 16, 2],
			grip: [-0.27, -0.26, 0.28],
			hips: [-6, 6, 0],
			place: [0, -0.22, 0.05],
			t: 0.65
		},
		{
			blade: [-6, 0, 90],
			chest: [4, 17, -3],
			grip: [-0.02, -0.24, 0.54],
			hips: [24, 6, 0],
			place: [0, -0.2, 0.16],
			t: 0.72
		},
		{
			blade: [64, 6, 88],
			chest: [44, 14, -6],
			grip: [0.2, -0.22, 0.4],
			hips: [36, 6, 0],
			place: [0, -0.17, 0.16],
			t: 0.79
		},
		{
			blade: [112, 14, 70],
			chest: [66, 10, -6],
			grip: [0.27, -0.2, 0.2],
			hips: [44, 6, 0],
			place: [0, -0.13, 0.1],
			t: 0.96
		},
		{
			blade: [66, 20, 30],
			chest: [30, 16, 0],
			grip: [0.16, -0.34, 0.32],
			hips: [20, 6, 0],
			place: [0, -0.1, 0.03],
			t: 1.4
		}
	],
	lunge: {far: 1.3, flat: false, from: 0.5, to: 0.76},
	next: 1.3,
	out: 0.5,
	power: 4.2,
	side: 1,
	stand: [
		[0.18, -0.32],
		[-0.17, 0.42]
	],
	steps: [{at: 0.5, foot: 1, high: 0.13, strike: 0, till: 0.71, trail: 28, x: -0.17, yaw: 0, z: 0.42}],
	stiff: 1.2,
	stop: 0.09,
	touch: 0.7,
	track: 0.6,
	turn: 6,
	warn: 'white',
	wear: 40
})
export const HERO_CARRY = motion('', {
	even: true,
	keys: [
		GUARD,
		{blade: [-72, 32, 20], chest: [-26, 7, -2], grip: [-0.25, -0.34, 0.28], hips: [-14, 8, 0], t: 0.4},
		{
			blade: [-143, -9, 30],
			chest: [-28, 5, -2],
			grip: [-0.265, -0.44, 0.2],
			hips: [-8, 8, 0],
			place: [0, -0.01, 0.02],
			t: 0.8
		},
		{
			blade: [-160, -34, 30],
			chest: [-34, 8, -2],
			grip: [-0.265, -0.42, 0.14],
			look: [0, -8],
			place: [0, -0.03, 0.02],
			t: 1
		}
	]
})
export const FOE_CARRY = motion('', {
	even: true,
	keys: [
		{
			blade: [22, 50, 0],
			chest: [-14, 13, 3],
			grip: [-0.06, -0.36, 0.4],
			hips: [-20, 6, 0],
			look: [0, 0],
			place: [0, -0.06, 0.02],
			t: 0
		},
		{blade: [-20, 24, 0], chest: [-14, 18, 3], grip: [-0.06, -0.42, 0.4], t: 0.5},
		{blade: [-40, 14, 0], chest: [-14, 22, 3], grip: [-0.06, -0.44, 0.4], t: 1}
	]
})
const HAUL = motion('haul', HANGING)
const TOW = motion('tow', HANGING)
// He draws somebody to him: the left shoulder goes to the rope, then all his weight goes back from it.
const TUG = motion('tug', {
	blend: 0.07,
	dur: 0.62,
	free: 0.3,
	grip: 14,
	keys: [
		{
			blade: [-150, -18, 30],
			chest: [30, 8, 0],
			grip: [-0.27, -0.38, 0.02],
			hips: [14, 4, 0],
			look: [0, 0],
			place: [0, -0.08, 0.05],
			t: 0
		},
		{chest: [-6, -10, 4], hips: [-8, -6, 0], place: [0, -0.2, -0.1], t: 0.16},
		{chest: [-10, -12, 4], hips: [-10, -6, 0], place: [0, -0.22, -0.12], t: 0.34},
		{chest: [0, 4, 0], hips: [0, 2, 0], place: [0, -0.08, 0], t: 0.6}
	],
	lock: [0, 0.08],
	next: 0.3,
	out: 0.24,
	stiff: 1.2
})
// Hardly any balance left, told from the body alone: the weapon hangs to the ground, one foot stays behind.
export const SPENT = pose({
	blade: [-14, -36, 24],
	chest: [-8, 34, 9],
	grip: [-0.16, -0.6, 0.2],
	hips: [-34, 12, 5],
	look: [0, 20],
	place: [0.03, -0.17, 0.05]
})
export const HERO_MOTIONS = {
	cut1: CUT1,
	cut2: CUT2,
	cut3: CUT3,
	die: DIE,
	dieback: DIEBACK,
	dodge: DODGE,
	fall: FALL,
	fallcut: FALLCUT,
	haul: HAUL,
	heavy: HEAVY,
	hurt: HURT,
	leap: LEAP,
	parry: PARRY,
	rebound: REBOUND,
	rise: RISE,
	slip: SLIP,
	thud: THUD,
	tow: TOW,
	tug: TUG,
	ward: WARD
}
export const FOE_MOTIONS = {
	beckon: BECKON,
	broken: BROKEN,
	clamber: CLAMBER,
	die: DIE,
	dieback: FOE_DIEBACK,
	fall: FALL,
	hop: HOP,
	hurt: FOE_HURT,
	leap: LEAP,
	reap: REAP,
	rebound: FOE_REBOUND,
	rise: RISE,
	short0: SHORT0,
	short1: SHORT1,
	slam: SLAM,
	stagger0: STAGGER0,
	stagger1: STAGGER1,
	sweep: SWEEP,
	thud: THUD,
	tow: TOW
}
