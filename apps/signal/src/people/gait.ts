// How a worker holds every bone at a share of its round: a recording bent into the blow of a hammer, the push of a cart, a run or a rest.
import {Array, Function, Number, Schema} from 'effect'

import {movingFoot, standingFoot} from './gait-feet.ts'
import {AXLES, BACK, CART, HALVES, HEAD, HEM, KNOT, PELVIS, Skeleton, TOOL} from './skeleton.ts'
import type {Half} from './skeleton.ts'
import {recorded} from './takes.ts'
import type {Landmark} from './takes.ts'
import {HERE, TAU, angles, at, basis, bent, curve, minus, mix, plus, times, unit, within} from './vectors.ts'
import type {Frame} from './vectors.ts'

import {soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The recorded blow, slowed and hurried: time, share of the recording.
const HAMMERING: Array.NonEmptyReadonlyArray<readonly [time: number, share: number]> = [
	[0, 0.013],
	[0.245, 0.258],
	[0.551, 0.712],
	[0.636, 0.758],
	[0.772, 0.923],
	[1, 1.012]
]
// The way of the sledge: time, x, y, z, its pitch and how far he leans. He takes the weight, breathes at the top, then drops it.
const BLOW: Array.NonEmptyReadonlyArray<
	readonly [time: number, x: number, y: number, z: number, pitch: number, lean: number]
> = [
	[0, 0, 1.076, 0.544, 1.499, 0.809],
	[0.11, -0.046, 1.187, 0.597, 1.037, 0.551],
	[0.267, -0.078, 1.472, 0.574, 0.568, 0.317],
	[0.466, -0.077, 1.841, 0.371, -0.104, 0.094],
	[0.549, -0.054, 1.901, 0.188, -0.377, -0.037],
	[0.599, -0.025, 1.901, 0.201, -0.386, -0.042],
	[0.681, 0.003, 1.748, 0.509, 0.189, 0.167],
	[0.747, 0.008, 1.343, 0.639, 1.157, 0.634],
	[0.772, 0, 1.117, 0.529, 1.570796, 0.807],
	[0.789, 0, 1.117, 0.529, 1.570796, 0.833],
	[0.854, 0.004, 1.215, 0.549, 1.254, 0.748],
	[0.932, -0.003, 1.09, 0.533, 1.548, 0.793],
	[1, 0, 1.076, 0.544, 1.499, 0.809]
]

export type Gait = typeof Gait.Type
export const Gait = Schema.Literals(['braced', 'flee', 'idle', 'push', 'smith', 'startled'])

// One moment of a round.
type Beat = {
	readonly gait: Gait
	// Somebody who bends over plants instead of standing about.
	readonly isTending: boolean
	readonly landmark: Landmark
	readonly share: number
	// The share as an angle.
	readonly w: number
}

type Trunk = {readonly back: Frame; readonly root: Vec3}
type Reach = {readonly bend: Vec3; readonly hand: Vec3}

// What sets one way of moving apart from the others.
type Manner = {
	// How far aside the shoulders carry the arms.
	readonly arms: number
	readonly girth: number
	readonly glance: (beat: Beat) => number
	readonly hem: (beat: Beat) => number
	readonly lean: (beat: Beat) => number
	readonly limbs: readonly [wide: number, deep: number]
	readonly pitch: (beat: Beat, lean: number) => number
	readonly reach: (beat: Beat, trunk: Trunk, side: number) => Reach
	readonly root: (beat: Beat, lean: number) => Vec3
	readonly tails: number
	readonly turn: (across: number) => number
}

function glance(beat: Beat) {
	return 0.081 * Math.sin(beat.w - 0.374)
}

function staffAt(beat: Beat) {
	const hands = mix(beat.landmark(9), beat.landmark(14), 0.5)
	const release = 1 - soft(beat.share, 0.694, 0.761) + soft(beat.share, 0.904, 0.987)
	return angles(
		[
			curve(beat.share, BLOW, key => key[1]) + hands[0] * 0.239 * release,
			curve(beat.share, BLOW, key => key[2]),
			curve(beat.share, BLOW, key => key[3])
		],
		-0.049 * release,
		curve(beat.share, BLOW, key => key[4])
	)
}

const SMITH: Manner = {
	arms: 0.215,
	girth: 1,
	glance,
	hem: Function.constant(0.22),
	lean: beat => curve(beat.share, BLOW, key => key[5]) * 0.878,
	limbs: [1, 1],
	pitch: (_beat, lean) => 0.405 + 0.34 * lean,
	// The fingers wrap two neighbouring points of one stiff haft.
	reach: (beat, _trunk, side) => ({
		bend: [side * 0.853, -0.574, 0.198 + beat.landmark(side > 0 ? 8 : 13)[2] * 0.52],
		hand: within(staffAt(beat), 0, 0.066 * side)
	}),
	root: (beat, lean) => {
		const hip = beat.landmark(0)
		return [hip[0] * 1.063, 0.899 - lean * 0.117 + hip[1] * 0.993, hip[2] * 0.497 - 0.113]
	},
	tails: 0.957,
	turn: across => across * 0.372
}

const PUSH: Manner = {
	arms: 0.247,
	girth: 1.173,
	glance,
	hem: Function.constant(0.102),
	lean: beat => 0.681 + (beat.landmark(1)[2] - 0.284) * 1.44,
	limbs: [1.103, 1.067],
	pitch: Function.constant(0.265),
	reach: (_beat, _trunk, side) => ({bend: [side * 0.568, -0.699, -0.591], hand: [side * 0.302, 0.939, 0.724]}),
	root: beat => {
		const hip = beat.landmark(0)
		const high = beat.gait === 'braced' ? 0.889 + 0.006 * Math.sin(beat.w) : 0.827
		return [hip[0] * 1.063, high + hip[1] * 0.993, hip[2] * 0.283]
	},
	tails: 1.128,
	turn: across => across * 1.158
}

const FLEE: Manner = {
	arms: 0.252,
	girth: 1.129,
	glance: beat => 0.182 * Math.sin(beat.w - 0.374),
	hem: Function.constant(-0.473),
	lean: beat => 0.881 + 1.91 * beat.landmark(1)[2] + 0.061 * Math.sin(beat.w * 2 + 0.413),
	limbs: [1.103, 1.067],
	pitch: beat => 0.351 + 0.071 * Math.sin(2 * beat.w + 0.321),
	// He reaches for daylight and does not box: the elbow leads the sweep, and at the passing beat each hand flies out to its side.
	reach: (beat, trunk, side) => {
		const elbow = beat.landmark(side > 0 ? 8 : 13)
		const drive = 0.692 * side * Math.cos(beat.w + 0.29) + (0.308 * (elbow[2] + 0.064)) / 0.143
		const fan = 1 - Math.abs(drive)
		return {
			bend: [0.688 * side, 0.507, -0.715],
			hand: plus(within(trunk.back, side * 0.252, 0.384, 0.016), [
				side * (0.164 + 0.24 * fan),
				-0.217 - 0.138 * drive - 0.226 * fan,
				0.584 * drive
			])
		}
	},
	root: beat => {
		const hip = beat.landmark(0)
		return [hip[0] * 1.063, 0.882 + hip[1] * 0.993, hip[2] * 0.43 - 0.104]
	},
	tails: 0.96,
	turn: across => across * 1.168 + 0.104
}

function restingHand(beat: Beat, side: number) {
	if (!beat.isTending) return [side * 0.386, -0.128, 0.128 + side * 0.056 + 0.032 * Math.sin(beat.w)] satisfies Vec3
	if (beat.gait === 'startled') return [side * 0.32, 0.15, 0.28] satisfies Vec3
	return [
		side * (0.226 + 0.12 * Math.cos(beat.w)) + 0.053 * Math.sin(beat.w),
		0.215 + 0.119 * Math.sin(beat.w * side + 0.65),
		0.495 + 0.082 * Math.cos(beat.w * side)
	] satisfies Vec3
}

const REST: Manner = {
	arms: 0.278,
	girth: 1.235,
	glance: beat => (beat.gait === 'startled' ? 0.691 : glance(beat)),
	hem: beat => 0.091 * Math.abs(Math.sin(beat.w)),
	lean: beat => 0.086 + 0.016 * Math.sin(beat.w),
	limbs: [1.103, 1.067],
	pitch: beat => (beat.isTending && beat.gait === 'idle' ? 0.42 + 0.071 * Math.cos(beat.w) : 0.108),
	reach: (beat, trunk, side) => ({bend: [side * 0.36, -0.336, -1], hand: plus(trunk.root, restingHand(beat, side))}),
	root: beat => {
		const hip = beat.landmark(0)
		return [hip[0] * 0.369 + 0.021 * Math.sin(beat.w), 0.906 + hip[1] * 0.14, 0]
	},
	tails: 1.315,
	turn: across => across * 1.158
}

const MANNERS: Readonly<Record<Gait, Manner>> = {
	braced: PUSH,
	flee: FLEE,
	idle: REST,
	push: PUSH,
	smith: SMITH,
	startled: REST
}

function landmarksOf(gait: Gait, share: number) {
	if (gait === 'smith') {
		return recorded(
			'smith',
			curve(share, HAMMERING, key => key[1])
		)
	}
	if (gait === 'braced') return recorded('push', 0.428)
	return gait === 'push' || gait === 'flee' ? recorded(gait, share) : recorded('walk', 0.264)
}

function footOf(beat: Beat, side: number) {
	if (beat.gait === 'push' || beat.gait === 'flee') return movingFoot(beat.gait, beat.share, side, beat.landmark)
	return beat.gait === 'smith' ? standingFoot(side, 0.241, 0.146) : standingFoot(side, 0.159, 0.06)
}

function bendLeg(skeleton: Skeleton, beat: Beat, waist: Frame, half: Half) {
	const foot = footOf(beat, half.side)
	const hip = within(waist, 0.112 * half.side)
	const pole = beat.landmark(half.side > 0 ? 7 : 12)
	const knee = bent(hip, foot.at, [half.side * 0.207 + pole[0] * 0.514, 0, 1], [0.439, 0.42])
	skeleton.put(half.limbs, basis(hip, minus(knee, hip), waist.x))
	skeleton.put(Number.increment(half.limbs), basis(knee, minus(foot.at, knee), angles(HERE, foot.yaw).x))
	skeleton.put(half.limbs + 2, angles(foot.at, foot.yaw, foot.angle))
}

function bendArm(skeleton: Skeleton, beat: Beat, trunk: Trunk, half: Half) {
	const manner = MANNERS[beat.gait]
	const isHolding = beat.gait === 'smith' || beat.gait === 'push' || beat.gait === 'braced'
	const shoulder = within(trunk.back, half.side * manner.arms, 0.384, 0.016)
	const reach = manner.reach(beat, trunk, half.side)
	const way = minus(reach.hand, shoulder)
	const isFar = Math.hypot(way[0], way[1], way[2]) > 0.664
	const arm = isFar && isHolding ? plus(reach.hand, unit(way), -0.664) : shoulder
	const hand = isFar && !isHolding ? plus(shoulder, unit(way), 0.664) : reach.hand
	const elbow = bent(arm, hand, reach.bend, [0.332, 0.339])
	skeleton.put(half.limbs + 3, basis(arm, minus(elbow, arm), trunk.back.x))
	skeleton.put(half.limbs + 4, basis(elbow, minus(hand, elbow), trunk.back.x))
	if (beat.gait === 'smith') {
		const staff = staffAt(beat)
		skeleton.put(half.limbs + 5, angles(hand, -0.047, Math.atan2(staff.y[2], staff.y[1])))
		return
	}
	const grip = isHolding ? at(hand) : basis(hand, minus(hand, elbow), trunk.back.x)
	skeleton.put(half.limbs + 5, grip)
	if (beat.gait === 'flee') skeleton.put(half.fingers, grip)
}

// The volume of a coat sits in the bones, not in every corner: apron and shirt follow the same broad trunk.
function dress(skeleton: Skeleton, manner: Manner) {
	for (const bone of [PELVIS, BACK, HEM]) {
		skeleton.stretch(bone, manner.girth, 1, manner.girth === 1 ? 1 : manner.girth * 1.043)
	}
	for (const half of HALVES) {
		for (const part of [0, 1, 3, 4]) skeleton.stretch(half.limbs + part, manner.limbs[0], 1, manner.limbs[1])
		// The apron hangs down, though it is sewn the other way round.
		const leg = skeleton.get(half.limbs)
		skeleton.put(half.tail, {p: leg.p, x: leg.x, y: times(leg.y, -manner.tails), z: times(leg.z, -1)})
	}
}

export function poseWorker(gait: Gait, share: number, options: {readonly isTending: boolean}) {
	const beat: Beat = {gait, isTending: options.isTending, landmark: landmarksOf(gait, share), share, w: share * TAU}
	const manner = MANNERS[gait]
	const isStill = gait === 'idle' || gait === 'startled'
	const across = beat.landmark(3)
	const pelvis = beat.landmark(4)
	const lean = manner.lean(beat)
	const turn = manner.turn(Math.atan2(-across[2], across[0]))
	const shift = Math.atan2(-pelvis[2], pelvis[0])
	const skeleton = new Skeleton()
	// The hips come down, so that a boot that stands is never stretched to reach the ground.
	const waist = Array.reduce(
		HALVES,
		angles(manner.root(beat, lean), shift * 0.883, lean * 0.302, isStill ? 0.025 : 0.051 * Math.cos(beat.w)),
		(frame: Frame, half) => {
			const foot = footOf(beat, half.side)
			const hip = within(frame, half.side * 0.112)
			const aside = foot.at[0] - hip[0]
			const ahead = foot.at[2] - hip[2]
			const long = Math.sqrt(Number.max(0.16, 0.856 * 0.856 - aside * aside - ahead * ahead))
			const high = foot.at[1] - (hip[1] - frame.p[1]) + long
			return {...frame, p: [frame.p[0], Number.min(frame.p[1], high), frame.p[2]]} satisfies Frame
		}
	)
	const back = angles(within(waist, 0, 0.086), turn, lean, -0.118 * beat.landmark(1)[0] + 0.273 * across[1])
	const head = angles(
		within(back, beat.landmark(2)[0] * 0.363, 0.478, 0.052),
		turn * 0.527 + manner.glance(beat),
		manner.pitch(beat, lean),
		-0.077 * across[1]
	)
	skeleton.put(PELVIS, waist)
	skeleton.put(BACK, back)
	skeleton.put(HEAD, head)
	skeleton.put(KNOT, head)
	skeleton.put(HEM, angles(within(waist, 0, 0.089), shift * 0.743, -0.226 - manner.hem(beat), 0.016 * Math.sin(beat.w)))
	if (gait === 'smith') skeleton.put(TOOL, staffAt(beat))
	if (gait === 'push' || gait === 'braced') {
		skeleton.put(CART, at([0, 0, 1.663]))
		Array.forEach(AXLES, (axle, i) => {
			skeleton.put(axle, at([0, 0.2645, 1.663 + (i - 0.5) * 0.903]))
		})
	}
	for (const half of HALVES) {
		bendLeg(skeleton, beat, waist, half)
		bendArm(skeleton, beat, {back, root: waist.p}, half)
	}
	dress(skeleton, manner)
	return skeleton
}
