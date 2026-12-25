// Bodies as frames. The same lines pose the clay when it is sculpted and the figure in the game.
// Rider space: -z is where the board goes, y up. A body's own axes: x front, y up, z its right.
import {Number, Record} from 'effect'

import {add, at, cross, dot, frame, mix, normal, scale, spin, sub, times, turn} from './space.ts'
import type {Frame, Vector} from './space.ts'

// Two bones from a to b, the joint towards `pole`.
export function limb(a: Vector, b: Vector, bones: readonly [upper: number, lower: number], pole: Vector) {
	const reach = sub(b, a)
	const [upper, lower] = bones
	const long = Math.hypot(...reach)
	const most = (upper + lower) * 0.995
	const d = long > most ? scale(reach, most / long) : reach
	const length = Number.min(long, most)
	const n = normal(d)
	const c = (upper * upper + length * length - lower * lower) / (2 * length)
	const h = Math.sqrt(Number.max(0, upper * upper - c * c))
	const p = normal(sub(pole, scale(n, dot(pole, n))))
	const middle = add(add(a, n, c), p, h)
	const end = add(a, d)
	return {end, low: frame(middle, sub(end, middle), p), up: frame(a, sub(middle, a), p)}
}

export const RIDER_BONES = {
	armL: 3,
	armR: 6,
	board: 15,
	brow: 19,
	chest: 1,
	eyes: 17,
	footL: 11,
	footR: 14,
	foreL: 4,
	foreR: 7,
	handL: 5,
	handR: 8,
	head: 2,
	hips: 0,
	legL: 9,
	legR: 12,
	mouth: 18,
	shinL: 10,
	shinR: 13,
	tail: 16
} as const

// A pose is a few triples, so two poses can be mixed. Board: pitch, roll, lift. Face: mouth, brow, and how far the coat's tail lifts. Nod: nod and tilt. Turn: hips, chest, head.
export type RiderPose = {
	readonly board: Vector
	readonly face: Vector
	readonly hip: Vector
	readonly left: Vector
	readonly nod: Vector
	readonly right: Vector
	readonly spine: Vector
	readonly turn: Vector
}
export const RIDER_POSES = {
	carry: {
		board: [0, 0, 0],
		face: [1, 1, -0.2],
		hip: [-0.03, 0.62, 0.02],
		left: [0.06, 0.74, -0.2],
		nod: [0.35, 0, 0],
		right: [0.06, 0.74, 0.2],
		spine: [-0.06, 0, 0],
		turn: [0.3, 0.4, 0.9]
	},
	cheer: {
		board: [0.05, -0.1, 0],
		face: [1, 1, -0.4],
		hip: [-0.03, 0.76, 0],
		left: [0.02, 0.66, -0.34],
		nod: [0.15, 0.12, 0],
		right: [0.24, 0.5, 0.4],
		spine: [-0.1, 0, 0.1],
		turn: [0.1, -0.1, -0.35]
	},
	dive: {
		board: [0, 0, 0],
		face: [0.08, -1, 0.95],
		hip: [-0.2, 0.4, 0.06],
		left: [0.42, 0.1, -0.34],
		nod: [0.35, 0, 0],
		right: [-0.36, 0.2, 0.42],
		spine: [0.62, 0, -0.5],
		turn: [0.5, 0.95, 1.4]
	},
	fly: {
		board: [0.1, 0.1, 0],
		face: [0.9, 1, -0.5],
		hip: [-0.08, 0.72, 0],
		left: [0.1, 0.4, -0.52],
		nod: [0.12, -0.08, 0],
		right: [-0.1, 0.36, 0.56],
		spine: [-0.05, 0, 0.02],
		turn: [0.45, 0.6, 1.15]
	},
	hands: {
		board: [0.08, 0, 0],
		face: [1, 1, -0.3],
		hip: [-0.02, 0.74, 0],
		left: [0.02, 0.26, -0.68],
		nod: [0.05, 0, 0],
		right: [0.02, 0.26, 0.68],
		spine: [-0.04, 0, 0],
		turn: [1, 1.5, 1.45]
	},
	hit: {
		board: [0.55, 0, 0],
		face: [1, -1, 0.3],
		hip: [-0.1, 0.5, 0.12],
		left: [0.3, 0.34, -0.42],
		nod: [0.1, 0, 0],
		right: [-0.3, 0.5, 0.36],
		spine: [0.1, 0, 0.45],
		turn: [0.4, 0.8, 1.3]
	},
	hurt: {
		board: [0.7, 0.4, 0],
		face: [1, 1, 0.6],
		hip: [-0.14, 0.52, 0.1],
		left: [0.3, 0.5, -0.4],
		nod: [0.5, 0.3, 0],
		right: [0.34, 0.3, 0.52],
		spine: [-0.3, 0, 0.4],
		turn: [0.2, -0.2, 0.5]
	},
	land: {
		board: [0, 0, 0],
		face: [0.45, -0.6, -0.8],
		hip: [-0.12, 0.3, 0.03],
		left: [0.44, 0.02, -0.4],
		nod: [0.1, 0, 0],
		right: [0.24, 0.16, 0.52],
		spine: [0.42, 0, -0.12],
		turn: [0.35, 0.65, 1.2]
	},
	rest: {
		board: [0, 0, 0],
		face: [0.3, 0, 0],
		hip: [0, 0.8, 0],
		left: [0.25, -0.16, -0.42],
		nod: [0, 0, 0],
		right: [0.25, -0.16, 0.42],
		spine: [0, 0, 0],
		turn: [0, 0, 0]
	},
	ride: {
		board: [0, 0, 0],
		face: [0.25, 0, 0.2],
		hip: [-0.05, 0.66, 0.02],
		left: [0.36, -0.06, -0.38],
		nod: [-0.05, 0.05, 0],
		right: [0.02, 0, 0.5],
		spine: [0.18, 0, -0.1],
		turn: [0.35, 0.75, 1.25]
	},
	soar: {
		board: [0, 0, 0],
		face: [1, 1, -0.9],
		hip: [-0.02, 0.6, 0.02],
		left: [0.02, 0.24, -0.62],
		nod: [0.2, -0.05, 0],
		right: [-0.12, 0.3, 0.6],
		spine: [0.1, 0, -0.3],
		turn: [0.5, 0.7, 1.2]
	},
	stand: {
		board: [0, 0, 0],
		face: [0.8, 1, -0.4],
		hip: [-0.08, 0.6, 0],
		left: [0.1, 0.3, -0.62],
		nod: [0.05, 0, 0],
		right: [0.05, 0.34, 0.62],
		spine: [0.05, 0, 0],
		turn: [0.45, 0.7, 1.2]
	},
	throw: {
		board: [0.2, 0, 0],
		face: [1, 1, -0.2],
		hip: [-0.02, 0.78, 0],
		left: [0.12, 0.62, -0.2],
		nod: [0.45, 0, 0],
		right: [0.08, 0.64, 0.2],
		spine: [-0.18, 0, -0.02],
		turn: [0.3, 0.5, 1]
	}
} as const satisfies Record<string, RiderPose>

// `share` of the way from one pose to another.
export function blend<Part extends string>(
	from: Readonly<Record<Part, Vector>>,
	to: Readonly<Record<Part, Vector>>,
	share: number
) {
	return Record.map(from, (value, part) => {
		const goal: Vector = to[part]
		return [
			mix(value[0], goal[0], share),
			mix(value[1], goal[1], share),
			mix(value[2], goal[2], share)
		] satisfies Vector
	})
}

// The way a body faces: 0 is sideways, more turns to the front.
function around(angle: number) {
	return [Math.cos(angle), 0, -Math.sin(angle)] satisfies Vector
}

// The frame moved by x and y of its own.
function moved(f: Frame, x: number, y: number) {
	return [f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], ...at(f, x, y, 0)] satisfies Frame
}

function arm(chest: Frame, side: number, hand: Vector) {
	const reach = limb(
		at(chest, 0, 0.19, side * 0.17),
		at(chest, hand[0], hand[1] + 0.12, hand[2] * 1.05),
		[0.25, 0.24],
		turn(chest, -0.55, -0.7, side * 0.35)
	)
	return [
		reach.up,
		reach.low,
		frame(reach.end, add(turn(reach.low, 0, 1, 0), turn(chest, 0, 0.25, side * 0.1)), turn(chest, 0.5, -0.8, 0))
	]
}

function leg(hips: Frame, board: Frame, side: number) {
	const foot = at(board, -side * 0.02, 0.1, side < 0 ? -0.4 : 0.42)
	const step = limb(
		at(hips, 0, -0.02, side * 0.095),
		add(foot, turn(board, 0, 0.06, 0)),
		[0.33, 0.33],
		turn(hips, 1, 0.1, side * 0.5)
	)
	return [step.up, step.low, frame(foot, turn(board, 0, 1, 0), turn(board, 1, 0, side * 0.42))]
}

// One frame a bone, in the order of RIDER_BONES' numbers.
export function riderFrames(pose: RiderPose): readonly Frame[] {
	const [sx, , sz] = pose.spine
	const [mouth, brow, tail] = pose.face
	const board = times([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, pose.board[2], 0], spin(0, pose.board[0], pose.board[1]))
	const hips = frame(pose.hip, [sx * 0.35, 1, sz * 0.35], around(pose.turn[0]))
	const chest = frame(
		add(at(hips, 0, 0.12, 0), normal([sx, 1, sz]), 0.14),
		[sx * 1.25, 1, sz * 1.25],
		around(pose.turn[1])
	)
	const head = times(
		frame(at(chest, 0, 0.27, 0), [sx * 0.4, 1, sz * 0.4], around(pose.turn[2])),
		spin(0, pose.nod[1], pose.nod[0])
	)
	const lips = moved(head, 0.13, 0.015)
	const open = 0.35 + mouth * 1.1
	return [
		hips,
		chest,
		head,
		...arm(chest, -1, pose.left),
		...arm(chest, 1, pose.right),
		...leg(hips, board, -1),
		...leg(hips, board, 1),
		board,
		times(hips, spin(0, 0, tail * 0.7)),
		head,
		[
			lips[0],
			lips[1],
			lips[2],
			lips[3] * open,
			lips[4] * open,
			lips[5] * open,
			lips[6],
			lips[7],
			lips[8],
			lips[9],
			lips[10],
			lips[11]
		],
		moved(head, 0, brow * 0.012)
	]
}

// The giant with the antlers: feet at 0, about 2.4 high, facing +z, towards whoever comes.
export const GIANT_BONES = {
	armL: 3,
	armR: 6,
	body: 0,
	chest: 1,
	foreL: 4,
	foreR: 7,
	handL: 5,
	handR: 8,
	head: 2,
	heart: 11,
	left: 9,
	right: 10
} as const

// Drape: how far the cloak lifts, and how large the heart is. Head: yaw, nod, tilt. Sway: to the side, lean, bow.
export type GiantPose = {
	readonly drape: Vector
	readonly head: Vector
	readonly left: Vector
	readonly right: Vector
	readonly sway: Vector
}
export const GIANT_POSES = {
	flinch: {
		drape: [0.25, 1.25, 0],
		head: [0.2, -0.3, 0.2],
		left: [-1.05, 1.5, 0.05],
		right: [1, 1.35, 0.1],
		sway: [0.05, -0.06, -0.2]
	},
	idle: {
		drape: [0, 1, 0],
		head: [0, 0.1, 0.05],
		left: [-0.92, 0.55, 0.4],
		right: [0.98, 1.95, 0.3],
		sway: [0.02, 0, 0.05]
	},
	reach: {
		drape: [0.1, 1.06, 0],
		head: [0, 0.28, -0.06],
		left: [-0.86, 1.02, 0.78],
		right: [0.9, 1.75, 0.62],
		sway: [-0.03, 0, 0.16]
	},
	rest: {drape: [0, 1, 0], head: [0, 0, 0], left: [-1, 0.72, 0.35], right: [1, 0.72, 0.35], sway: [0, 0, 0]}
} as const satisfies Record<string, GiantPose>

function giantArm(chest: Frame, side: number, hand: Vector) {
	const reach = limb(at(chest, side * 0.46, 0.28, 0), hand, [0.5, 0.5], [side * 0.8, -0.5, -0.4])
	const along = turn(reach.low, 0, 1, 0)
	return [reach.up, reach.low, frame(reach.end, add(along, [0, 0.15, 0.25]), cross(along, [-1, 0, 0]))]
}

export function giantFrames(pose: GiantPose): readonly Frame[] {
	const [sway, lean, bow] = pose.sway
	const [drape, beat] = pose.drape
	const body = frame([sway * 0.3, 0, 0], [sway * 0.4, 1, 0], [1, 0, 0])
	const chest = times(frame([sway, 1, 0], [sway * 0.8, 1, bow], [1, 0, 0]), spin(lean, 0, 0))
	return [
		body,
		chest,
		times(frame(at(chest, 0, 0.52, 0.12), turn(chest, 0, 1, 0), turn(chest, 1, 0, 0)), spin(...pose.head)),
		...giantArm(chest, -1, pose.left),
		...giantArm(chest, 1, pose.right),
		times(body, spin(0, drape * 0.3, -drape * 0.12)),
		times(body, spin(0, drape * 0.3, drape * 0.12)),
		times(chest, [beat, 0, 0, 0, beat, 0, 0, 0, beat, 0, -0.02, 0.4])
	]
}
