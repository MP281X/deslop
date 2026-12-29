// Torn paper: one sheet, taller than he and as thin as nothing. Seen from its edge it is a line, and no cut meets it.
import {learnt, single} from './learnt.ts'
import type {Vec3} from './math.ts'
import {motion, pose} from './motion.ts'
import type {PoseShape} from './motion.ts'

const GUARD: PoseShape & {readonly palm: Vec3} = {
	blade: [-78, -58, 0],
	chest: [0, 4, 0],
	grip: [-0.64, -0.56, 0.073],
	hips: [0, 2, 0],
	look: [0, 4],
	palm: [0.36, -0.6, 0.06],
	place: [0, 0.02, 0]
}

// It turns its edge to him and waits, bowed over to the side where it will open, the more the longer; then it unfolds
// round him behind the sword, and comes round by a quarter.
function line(side: number) {
	// The sword stays in the right hand, so only the hips mirror exactly.
	function arc(right: Vec3, left: Vec3) {
		return side > 0 ? right : left
	}
	return motion(side > 0 ? 'line0' : 'line1', {
		bite: [0.76, 0.97],
		blend: 0.16,
		brake: 16,
		dur: 2.05,
		free: 1.94,
		harm: 33,
		keys: [
			{...GUARD, t: 0},
			{
				blade: arc([-92, -52, 0], [74, -62, 0]),
				chest: [0, 25, 0],
				grip: arc([-0.704, -0.52, -0.014], [-0.073, -0.441, 0.065]),
				hips: [0, 15, 0],
				look: [0, 8],
				place: [0, 0.02, 0.06],
				t: 0.3
			},
			{
				blade: arc([-96, -46, 0], [84, -54, 0]),
				chest: [0, 42, 0],
				grip: arc([-0.754, -0.475, -0.048], [-0.006, -0.405, 0.031]),
				hips: [0, 25, 0],
				look: [0, 20],
				place: [0, -0.03, 0.12],
				t: 0.5
			},
			{
				blade: arc([-112, -22, 0], [104, -24, 0]),
				chest: [-14 * side, 42, 0],
				grip: arc([-0.857, -0.247, -0.301], [0.154, -0.203, -0.038]),
				hips: [-6 * side, 25, 0],
				t: 0.66
			},
			{
				blade: arc([-66, -10, 0], [62, -10, 0]),
				chest: arc([-4, 16, 0], [6, 16, 0]),
				grip: arc([-0.891, -0.115, 0.244], [0.208, -0.101, 0.299]),
				hips: [0, 8, 0],
				look: [0, 0],
				place: [0, -0.03, 0.05],
				t: 0.8
			},
			{
				blade: arc([-4, -9, 0], [6, -9, 0]),
				chest: arc([14, 12, 0], [-12, 12, 0]),
				grip: arc([-0.335, -0.103, 0.722], [-0.224, -0.103, 0.586]),
				hips: [8 * side, 8, 0],
				palm: [0.5, -0.3, -0.1],
				place: [0, -0.03, 0.1],
				t: 0.9
			},
			{
				blade: arc([10, -34, 0], [-8, -34, 0]),
				chest: arc([14, 18, 0], [-13, 18, 0]),
				grip: arc([-0.2, -0.347, 0.578], [-0.362, -0.347, 0.442]),
				hips: [9 * side, 8, 0],
				t: 0.97
			},
			{
				blade: arc([8, -58, 0], [-16, -58, 0]),
				chest: [12 * side, 22, 0],
				grip: arc([-0.247, -0.509, 0.377], [-0.379, -0.509, 0.244]),
				hips: [8 * side, 8, 0],
				t: 1.16
			},
			{
				blade: arc([-34, -62, 0], [-74, -56, 0]),
				chest: arc([6, 14, 0], [-8, 10, 0]),
				grip: arc([-0.47, -0.583, 0.288], [-0.65, -0.547, 0.06]),
				hips: [4 * side, 8, 0],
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
		side,
		spin: {by: side * 1.570796, from: 0.64, to: 0.92},
		stiff: 1.5,
		stop: 0.09,
		stretch: [0.3, 0.5],
		tells: 0.56,
		touch: 0.9,
		track: 0.64,
		turn: 22,
		warn: 'white',
		wear: 42
	})
}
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
export const TORN_MOTIONS = {
	...learnt(sample => {
		const out = sample
		single(out)
		// The sheet hardly twists.
		out.chest.x *= 0.35
		out.hips.x *= 0.3
	}),
	line0: line(1),
	line1: line(-1),
	sheet: SHEET
}
