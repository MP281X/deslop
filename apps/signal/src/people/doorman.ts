// The same performances as the knight, retimed for the mass of the gate. Pose the iron first:
// both hands follow its two handles. The slack goes into the chains, never through the door.
import {Function, Number, Option, Tuple} from 'effect'

import {Tread} from './reaper-tread.ts'
import {BACK, HALVES, HEAD, HEM, KNOT, PELVIS, Skeleton, TOOL} from './skeleton.ts'
import {X, angles, basis, bent, fraction, minus, mix, plus, within} from './vectors.ts'
import type {Frame} from './vectors.ts'

import {PART} from '#hero/row.ts'
import type {Clip, Motion} from '#hero/row.ts'
import type {AttackKey, FoeView} from '#rules/body.ts'
import {clamp, forRange, lerp, soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {ATTACKS} from '#rules/timings.ts'

const HIGH: Swing = {clip: 'heavy', land: [0.1, 1.31, 1.19], lift: [-0.25, 3.54, 1.19], roll: -0.23, turn: 0}
const FLAT: Swing = {clip: 'cut1', land: [0.68, 0.94, 1.21], lift: [-0.68, 1.15, 1.19], roll: 1.55, turn: 1.58}
const PRESS: Swing = {clip: 'counter', land: [0.03, 1.51, 1.46], lift: [-0.19, 1.73, 1.12], roll: 0.16, turn: 0}
const SCORES: Readonly<Record<AttackKey, Swing>> = {
	arm: {...FLAT, clip: 'cut0'},
	crush: {...HIGH, lift: [0.6, 3.79, 1.14], roll: 0.82},
	drop: {...HIGH, clip: 'jump', lift: [0, 2.4, 1.18], roll: 0},
	hook: {...PRESS, clip: 'cut1'},
	hookSweep: FLAT,
	jab: PRESS,
	late: {...HIGH, roll: -0.72},
	overhead: HIGH,
	redLunge: PRESS,
	shove: PRESS,
	slam: HIGH,
	slide: {...PRESS, clip: 'forward', land: [0, 1.34, 2.13], lift: [0.36, 1.51, 1.12]},
	sweep: FLAT
}

type Swing = {
	readonly clip: Clip
	readonly land: Vec3
	readonly lift: Vec3
	readonly roll: number
	readonly turn: number
}
function scoreOf(foe: FoeView) {
	const swing = SCORES[foe.attack]
	const p = Option.getOrElse(foe.progress, Function.constant(0))
	const isWarn = foe.action === 'warn'
	const isStrike = foe.action === 'strike'
	const delayed = foe.attack === 'late' || foe.attack === 'hook'
	const full = isStrike ? 1 : 0
	const warn = isWarn ? p : full
	const wind = soft(warn, 0, delayed ? 0.49 : 0.81)
	const recovery = isStrike ? soft(p, 0.35, 1) : 0
	const contact = ATTACKS[foe.attack].active
	const hit = isStrike ? soft(p, 0, (0.46 * contact) / (contact + 0.54)) : 0
	const cast = soft(warn, delayed ? 0.91 : 0.84, 1) * 0.52 + hit * 0.48
	const progress = 0.42 * wind + 0.32 * cast + recovery * 0.26
	const open = foe.action === 'stagger' || foe.action === 'deflect' ? 1 : 0
	return {cast, fall: foe.action === 'fall' ? p : 0, open, progress, swing, wind: wind * (1 - recovery)}
}

function doorOf(foe: FoeView, body: Frame, score: ReturnType<typeof scoreOf>) {
	const second = soft(foe.second, 0.28, 0.84)
	const loose = Number.max(score.open, score.fall)
	const arm: boolean = foe.attack === 'jab' || foe.attack === 'hook' || foe.attack === 'arm'
	const active = arm ? 0 : score.wind
	const hinged = arm ? second : second * (1 - score.wind)
	const rest: Vec3 = [-0.17 - hinged * 0.83, 1.59 + 0.24 * (body.p[1] - 1.71), 1.162]
	const drawn = mix(rest, mix(score.swing.lift, score.swing.land, score.cast), active)
	const roll = lerp(-0.041 - 0.045 * second, lerp(score.swing.roll, score.swing.turn, score.cast), active)
	const dropped = lerp(roll, -1.57, loose)
	const at = mix(drawn, [-0.55, 0.978, 1.19], loose)
	const level = 0.884 * Math.abs(Math.sin(dropped)) + 1.271 * Math.abs(Math.cos(dropped))
	return angles([at[0], Number.max(at[1], level + 0.024), at[2]], 0, 0, dropped)
}

function bridge(rig: Skeleton, bone: number, from: Vec3, to: Vec3, hint: Vec3 = X) {
	const way = minus(to, from)
	const frame = basis(from, way, hint)
	rig.put(bone, {...frame, y: way})
}

function armOf(rig: Skeleton, side: number, bone: number, shoulder: Vec3, fist: Frame) {
	const elbow = bent(shoulder, fist.p, [side, -0.93, -0.7], [0.692, 0.737])
	bridge(rig, bone, shoulder, elbow)
	const wrist = mix(elbow, fist.p, Number.min(1, 0.74 / Number.max(0.01, Math.hypot(...minus(fist.p, elbow)))))
	bridge(rig, Number.increment(bone), elbow, wrist)
	rig.put(bone + 2, fist)
	const first = side === 1 ? 18 : 22
	function point(k: number) {
		return plus(mix(wrist, fist.p, k / 4), [0, -0.041 * k * (4 - k), 0])
	}
	forRange(0, 4, i => {
		bridge(rig, first + i, point(i), point(Number.increment(i)))
	})
}

function handOf(foe: FoeView, door: Frame, side: number, front: number, score: ReturnType<typeof scoreOf>) {
	const grip = within(door, side * 0.46, 0, -0.346)
	const curl = foe.attack === 'hook' ? 1 : 0
	const sweep = foe.attack === 'arm' ? 1 : 0
	const drawn: Vec3 = [1.14 + 0.81 * curl + sweep * 0.85, 1.94 - sweep * 0.99, 0.28]
	const thrust: Vec3 = [0.37, 1.42 - 0.77 * sweep, 1.84 + 0.32 * sweep]
	const swing = mix(drawn, thrust, score.cast)
	const bow = Math.sin(Math.PI * score.cast) * (curl + sweep)
	const free = mix([0.965, 1.43, 0.524], plus(swing, [0.58, 0, 0.6], bow), score.wind)
	const strike = foe.attack === 'jab' || foe.attack === 'arm' || foe.attack === 'hook'
	const release = strike ? front : front * (1 - score.wind)
	const share = side === 1 ? Number.max(release, Number.max(score.open, score.fall)) : 0
	const hand = mix(grip, free, share)
	return [hand[0], hand[1], strike && hand[0] > 0.25 ? hand[2] : Number.min(hand[2], door.p[2] - 0.35)] satisfies Vec3
}

export class Doorman {
	readonly size = 1
	private readonly tread = new Tread(0.78)
	private plant: number[] = []
	private readonly rig = new Skeleton()

	reset() {
		this.tread.reset()
		this.plant = []
	}

	pose(clock: number, foe: FoeView, _age: number, motion: Motion) {
		const score = scoreOf(foe)

		const base = motion.sample('idle', fraction(clock / 3.8))
		if (score.wind > 0) base.blend(motion.sample(score.swing.clip, score.progress), clamp(score.wind * 1.6))
		if (score.open > 0) base.blend(motion.sample('hurt', 0.66), 0.83)
		if (score.fall > 0) base.blend(motion.sample('kneel', score.fall), soft(score.fall, 0, 0.17))
		const hips = base.vec(PART.hips)
		const chest = base.vec(PART.chest)
		const head = base.vec(PART.head)
		const leap = foe.attack === 'drop' ? score.wind * (1 - score.cast) * 1.12 : 0
		const low = 0.31 * score.open + 0.42 * score.fall
		const pivot: Vec3 = [
			hips[0] * 1.49 - 0.06,
			1.69 + Number.decrement(hips[1]) * 1.31 + leap - low,
			clamp(hips[2], -0.17, 0.078) - 0.104
		]
		const trunk = angles(pivot, chest[0] * 0.78, clamp(chest[1] * 0.54 + low, -0.27, 0.385), chest[2] * 0.59)
		const rig: Skeleton = this.rig
		rig.put(PELVIS, angles(pivot, ...base.vec(PART.pelvis)))
		rig.put(BACK, trunk)
		rig.put(HEM, angles(plus(pivot, [0, score.fall * 0.31, 0]), 0.52 * chest[0], 0.18 + low, -0.21 * chest[2]))
		const neck = within(trunk, 0, 1.498, 0.031)
		const front = soft(foe.second, 0.27, 0.87)
		rig.put(HEAD, angles(plus(neck, [0, 0.24, -0.58], front), head[0], head[1] - front * 1.57, head[2]))
		rig.put(KNOT, angles(plus(neck, [0, -0.116, 0.104]), head[0], head[1] + low, head[2]))
		rig.stretch(KNOT, front, front, front)
		const door = doorOf(foe, trunk, score)
		rig.put(TOOL, door)
		const stance = this.tread.step(clock, {x: foe.at[0], yaw: foe.yaw, z: foe.at[2]}, 'idle', 0, {keepPlanted: true})
		for (const half of HALVES) {
			const side = half.side
			const foot = Option.match(stance, {
				onNone: () => Tuple.make(-side * 0.599, 0.093, -side * 0.339 + 0.022),
				onSome: one => one.feet[side === 1 ? 1 : 0]
			})
			const sole: Vec3 = [-foot[0] * 0.78, Number.max(0, foot[1] - 0.093) + leap, foot[2] * 0.78]
			const ankle = plus(sole, [0, 0.208, 0])
			const hip = plus(pivot, [side * 0.273, 0, 0])
			const knee = bent(hip, ankle, [side * 0.43, 0, 1], [0.849, 0.813])
			const root: number = half.limbs
			bridge(rig, root, hip, knee)
			bridge(rig, Number.increment(root), knee, ankle)
			const index = side === 1 ? 0 : 1
			const facing = foe.yaw + side * 0.21
			const was = this.plant[index] ?? facing
			const turn = was + wrap(facing - was) * soft(sole[1], 0.001, 0.065)
			this.plant[index] = turn
			rig.put(root + 2, angles(sole, turn - foe.yaw))
			const shoulder = within(trunk, side * 0.691, 0.846, 0)
			const fist = handOf(foe, door, side, front, score)
			armOf(rig, side, root + 3, shoulder, {...door, p: fist})
		}
		return rig.rows
	}
}
