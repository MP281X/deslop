// Puts a figure together from one row of numbers: spine, boots on the ground, and both fists on one handle.
import {Array, Number, Option, Schema, Struct, pipe} from 'effect'

import {Foot} from './foot.ts'
import {add, cross, dot, join, long, placeAt, pointIn, scale, sub, turnX, turnY, turnZ, unit, wayIn} from './frames.ts'
import {ARM, BLADE, gripsOf, jointOf, turnPlane} from './limbs.ts'
import type {Arm, Frame, Mode, Pose} from './pose.ts'
import {PART} from './row.ts'
import type {Row} from './row.ts'

import {between, clamp, lerp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Hips, loins, belly, ribs, shoulders: from each up to the next.
const SPINE = [0.119, 0.14, 0.135, 0.14, 0.081]
// From the leading fist to the other one along the handle.
const HOLD = 0.195
const SHOULDER = {ahead: 0.057, aside: 0.27, up: -0.049}
const RESTS: Vec3 = [-0.249, 0.121, -0.028]

export type Stance = {
	readonly base: Vec3
	// How much the edge has to go through `target`.
	readonly contact: number
	readonly dt: number
	readonly ground: (x: number, z: number) => number
	readonly isFighting: boolean
	readonly mode: Mode
	readonly row: Row
	// Seconds into the move.
	readonly since: number
	readonly target: Option.Option<Vec3>
	readonly time: number
	readonly velocity: Vec3
	readonly yaw: number
}

// The right arm is 0, the left one 1.
type Side = typeof Side.Type
const Side = Schema.Literals([0, 1])

type Torso = {
	readonly chest: Frame
	readonly head: Frame
	readonly spine: Array.NonEmptyReadonlyArray<Frame>
	readonly turn: Frame
}
type Hands = {readonly blade: Vec3; readonly free: Vec3; readonly hand: Vec3; readonly offset: Vec3}

function turnOf(turns: Vec3) {
	return join(turnZ(turns[2]), join(turnX(turns[1]), turnY(turns[0])))
}

// In these the free arm swings wide of the body.
function isOpen(mode: Mode) {
	return mode === 'air' || mode === 'stop' || mode === 'dodge'
}

// Where the free hand hangs: never through the ribs or the cloak.
function freeHand(stance: Stance, torso: Torso) {
	const free = add(torso.chest[3], wayIn(torso.turn, stance.row.vec(PART.free)))
	const loose = 1 - clamp(stance.row.read(PART.two))
	if (loose <= 0) return free
	const from = sub(free, torso.chest[3])
	const lift = isOpen(stance.mode) ? soft(stance.since, 0, 0.086) : 0
	const aside = Number.max(0, 0.285 + 0.145 * lift - dot(from, torso.chest[0])) * loose
	const ahead = Number.max(0, -0.077 + 0.196 * lift - dot(from, torso.chest[2])) * loose
	return add(add(free, torso.chest[0], aside), torso.chest[2], ahead)
}

// How far the leading fist goes along with a blow, so that the edge passes through what it meets.
function meet(stance: Stance, torso: Torso, hands: {readonly blade: Vec3; readonly hand: Vec3}, target: Vec3) {
	if (stance.mode === 'parry') {
		return add(target, hands.blade, -clamp(dot(sub(target, hands.hand), hands.blade), 0.16, 1.08))
	}
	const ahead = dot(sub(target, stance.base), torso.turn[2])
	return add(hands.hand, torso.turn[2], clamp(ahead - 0.51, 0.452, 0.74) - 0.679)
}

function handsOf(stance: Stance, torso: Torso, roots: readonly [Vec3, Vec3]) {
	const blade = wayIn(torso.turn, unit(stance.row.vec(PART.blade)))
	const two = clamp(stance.row.read(PART.two))
	const carry = clamp(stance.row.read(PART.carry))
	const solid = 1 - stance.row.read(PART.empty)
	const wish = add(stance.base, wayIn(torso.turn, stance.row.vec(PART.hand)))
	const hold = Option.getOrElse(stance.row.hold, () => stance.row.read(PART.hand))
	const stowed = carry > 0 ? between(wish, add(pointIn(torso.chest, RESTS), blade, -hold), carry) : wish
	const target = Option.filter(stance.target, () => stance.contact > 0)
	const hand = Option.match(target, {
		onNone: () => stowed,
		onSome: at => between(stowed, meet(stance, torso, {blade, hand: stowed}, at), stance.contact)
	})
	const offset = scale(blade, HOLD)
	// Both fists keep their distance on the one handle, so what one arm cannot reach moves them both.
	const left = add(roots[1], offset)
	const reached = Array.reduce([roots[0], left, roots[0], left, roots[0], left], hand, (at: Vec3, root, index) => {
		const way = sub(at, root)
		const far = long(way)
		if (far <= 0.69) return at
		return add(at, way, Number.decrement(0.69 / far) * (index % 2 === 1 ? two * solid : solid))
	})
	const free = freeHand(stance, torso)
	return Option.match(target, {
		onNone: () => ({blade, free, hand: reached, offset}) satisfies Hands,
		onSome: at => {
			const wanted =
				stance.mode === 'parry' || Math.abs(Number.decrement(dot(blade, torso.turn[2]))) < 1e-8
					? unit(sub(at, reached))
					: unit(add(blade, sub(hand, reached), 1 / Number.max(0.16, long(sub(at, hand)))))
			const aimed = unit(between(blade, wanted, stance.contact))
			return {blade: aimed, free, hand: reached, offset: scale(aimed, HOLD)} satisfies Hands
		}
	})
}

// The tip never goes under the floor somebody stands on.
function aboveFloor(blade: Vec3, hand: Vec3, floor: number) {
	if (hand[1] + BLADE * blade[1] >= floor) return blade
	const down = clamp((floor - hand[1]) / BLADE, -0.999, 0.999)
	const flat = Math.sqrt(1 - down * down) / Number.max(0.000001, Math.hypot(blade[0], blade[2]))
	return [blade[0] * flat, down, blade[2] * flat] satisfies Vec3
}

// Where an elbow points: out and back from the body, or wherever it was recorded.
function poleOf(stance: Stance, torso: Torso, side: Side, root: Vec3) {
	const two = clamp(stance.row.read(PART.two))
	const sign = Number.decrement(side * 2)
	const elbow = add(torso.chest[3], wayIn(torso.turn, stance.row.vec(PART.elbows + side * 3)))
	const raw = sub(elbow, root)
	const own = side === 1 ? 1 : 1 - clamp(stance.row.read(PART.carry)) * 0.67
	const pole = add(
		scale(raw, own * 0.69),
		wayIn(torso.chest, [sign * (0.147 + two * 0.144), -0.174 - 0.127 * two, -0.115])
	)
	if (side === 0 || two >= 1 || !isOpen(stance.mode)) return pole
	const share = (1 - two) * soft(-dot(raw, torso.chest[2]), 0.025, 0.217) * soft(stance.since, 0, 0.086)
	return between(pole, wayIn(torso.chest, [0.59, -0.615, 0.18]), share)
}

export class Figure {
	private readonly feet = [new Foot(0), new Foot(1)] as const
	// Where elbows and knuckles pointed a step ago.
	private grips: readonly [Option.Option<Vec3>, Option.Option<Vec3>] = [Option.none(), Option.none()]
	private isDrawn = false
	private poles: readonly [Option.Option<Vec3>, Option.Option<Vec3>] = [Option.none(), Option.none()]

	reset() {
		this.isDrawn = false
		this.feet[0].reset()
		this.feet[1].reset()
		this.poles = [Option.none(), Option.none()]
		this.grips = [Option.none(), Option.none()]
	}

	private arm(stance: Stance, torso: Torso, hands: Hands, side: Side) {
		const from = pointIn(torso.chest, [Number.decrement(side * 2) * SHOULDER.aside, SHOULDER.up, SHOULDER.ahead])
		const two = clamp(stance.row.read(PART.two))
		const wish = side === 1 ? between(hands.free, sub(hands.hand, hands.offset), two) : hands.hand
		const span = sub(wish, from)
		const far = long(span)
		const hand = side === 1 && two === 0 && far > 0.66 ? add(from, span, 0.66 / far) : wish
		// The collarbone follows a long reach.
		const root = add(from, span, clamp((far - 0.643) / far, 0, 0.073))
		const pole = poleOf(stance, torso, side, root)
		const bend = turnPlane(pole, unit(sub(hand, root)), this.poles[side], stance.dt * 16)
		return {arm: {elbow: jointOf(root, hand, bend, ARM), hand, root} satisfies Arm, bend}
	}

	private grip(frame: Frame, side: Side, dt: number) {
		const x = turnPlane(frame[0], frame[1], this.grips[side], dt * 17)
		return [x, frame[1], cross(x, frame[1]), frame[3]] satisfies Frame
	}

	step(stance: Stance) {
		const turn = turnY(stance.yaw)
		// From the pelvis up to the neck, turned a little more at every joint.
		const low = stance.row.vec(PART.pelvis)
		const high = stance.row.vec(PART.chest)
		const spine = pipe(
			SPINE,
			Array.scan(
				{
					frame: placeAt(
						add(stance.base, wayIn(turn, stance.row.vec(PART.hips))),
						join(turn, turnOf(low))
					) satisfies Frame,
					up: 0
				},
				(below, bone) => {
					const up = Number.increment(below.up)
					const share = up / 5
					const eased = soft(share)
					const own = join(
						turn,
						turnOf([
							lerp(low[0], high[0], eased),
							lerp(low[1], high[1], share) + 0.21 * stance.row.read(PART.waist) * Math.sin(share * Math.PI),
							lerp(low[2], high[2], eased)
						])
					)
					return {frame: placeAt(add(below.frame[3], unit(add(own[1], below.frame[1])), bone), own), up}
				}
			),
			Array.map(Struct.get('frame'))
		)
		const chest = Array.lastNonEmpty(spine)
		const neck = add(chest[3], turn[2], stance.row.read(PART.lead))
		const torso = {
			chest,
			head: placeAt(neck, join(turn, turnOf(stance.row.vec(PART.head)))),
			spine,
			turn
		} satisfies Torso
		const pelvis = torso.spine[0]
		const footing = {
			base: stance.base,
			dt: stance.dt,
			ground: stance.ground,
			mode: stance.mode,
			pelvis,
			row: stance.row,
			yaw: stance.yaw
		}
		const right = this.feet[0].step(footing)
		const left = this.feet[1].step(footing)
		const hands = handsOf(stance, torso, [
			pointIn(torso.chest, [-SHOULDER.aside, SHOULDER.up, SHOULDER.ahead]),
			pointIn(torso.chest, [SHOULDER.aside, SHOULDER.up, SHOULDER.ahead])
		])
		const lead = this.arm(stance, torso, hands, 0)
		const other = this.arm(stance, torso, hands, 1)
		this.poles = [Option.some(lead.bend), Option.some(other.bend)]
		const blade =
			stance.mode === 'ko' || stance.mode === 'rise'
				? hands.blade
				: aboveFloor(hands.blade, hands.hand, stance.base[1] - 0.005)
		const two = clamp(stance.row.read(PART.two))
		const arms = [
			lead.arm,
			two === 1 && blade !== hands.blade ? {...other.arm, hand: add(hands.hand, blade, -HOLD)} : other.arm
		] as const
		const tip = add(hands.hand, blade, BLADE)
		const grips = gripsOf(arms, tip, stance.row.read(PART.edge))
		const held = [this.grip(grips[0], 0, stance.dt), this.grip(grips[1], 1, stance.dt)] as const
		this.grips = [Option.some(held[0][0]), Option.some(held[1][0])]
		const treads = this.isDrawn ? Array.getSomes([right.tread, left.tread]) : []
		this.isDrawn = true
		return {
			pose: {
				arms,
				chest: torso.chest,
				empty: stance.row.read(PART.empty),
				grips: held,
				head: torso.head,
				isFighting: stance.isFighting,
				legs: [right.leg, left.leg],
				mode: stance.mode,
				pelvis,
				since: stance.since,
				spine: torso.spine,
				time: stance.time,
				tip,
				two,
				velocity: stance.velocity,
				yaw: stance.yaw
			} satisfies Pose,
			treads
		}
	}
}
