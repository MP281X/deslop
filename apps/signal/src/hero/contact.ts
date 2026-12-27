// The last word on a pose before it is drawn: boots stand on what is there, and steel, fists and cloak stay out of the walls.
import {Array, Number, Option, Tuple, pipe} from 'effect'

import {UP, add, cross, dot, long, placeAt, scale, sub, unit} from './frames.ts'
import {ARM, BLADE, BOOT, LEG, jointOf} from './limbs.ts'
import type {Arm, Frame, Leg, Pose} from './pose.ts'

import type {Body} from '#rules/body.ts'
import type {Slab} from '#rules/ground.ts'
import {between, clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'
import type {Sight} from '#stage/sight.ts'

// The furthest the steel turns along a wall, in radians a second: of the two ways along it, it keeps the one it took.
const SLIDES = 25
// How far apart both fists are on the handle.
const HOLD = 0.195
const TRIES = [0, 1, 2] as const

export type Ground = (x: number, z: number) => number
type Steel = {readonly hand: Vec3; readonly isMet: boolean; readonly way: Vec3}

// How far a boot has to go from the wall on the body's own side: the whole turned sole, not only its middle.
function clearOf(slab: Slab, body: Body, boot: Frame, at: Vec3) {
	const x = body.x - slab.x
	const z = body.z - slab.z
	const u = x * slab.cos - z * slab.sin
	const v = x * slab.sin + z * slab.cos
	const nearest = clamp(v, -slab.v, slab.v)
	const top = slab.y + slab.grade * nearest
	if (top <= body.y + 0.04 || top - slab.thick >= body.y + 0.53) return at
	const aside = u - clamp(u, -slab.u, slab.u)
	const ahead = v - nearest
	const far = Math.hypot(aside, ahead)
	if (!Number.between(far, {maximum: 1.44, minimum: 0.0001})) return at
	const nx = (aside * slab.cos + ahead * slab.sin) / far
	const nz = (ahead * slab.cos - aside * slab.sin) / far
	const toe = nx * boot[2][0] + nz * boot[2][2]
	// The toes keep back from the open bay under a handrail.
	const shift =
		0.085 * Math.abs(nx * boot[0][0] + nz * boot[0][2]) +
		0.137 * Math.abs(nx * boot[1][0] + nz * boot[1][2]) +
		Number.max(0.124 * toe, -0.18 * toe) +
		(slab.kind === 'rim' ? 0.228 : 0.015) -
		far -
		(at[0] - body.x) * nx -
		(at[2] - body.z) * nz
	return shift > 0 ? ([at[0] + shift * nx, at[1], at[2] + shift * nz] satisfies Vec3) : at
}

function standOn(leg: Leg, body: Body, walls: readonly Slab[], ground: Ground) {
	const up = leg.boot[1]
	const ahead = leg.boot[2]
	const at = Array.reduce(walls, leg.ankle, (from: Vec3, slab) => clearOf(slab, body, leg.boot, from))
	function lift(along: number) {
		return (
			ground(at[0] - BOOT.high * up[0] + along * ahead[0], at[2] - BOOT.high * up[2] + along * ahead[2]) -
			at[1] +
			BOOT.high * up[1] -
			along * ahead[1]
		)
	}
	// A sole may span two treads: it stands on the higher one.
	const high = Number.max(lift(-BOOT.heel), lift(BOOT.toe))
	const ankle =
		high > 0.001 || (high > -0.221 && leg.isPlanted && high < -0.001)
			? ([at[0], at[1] + Number.min(high, 0.31), at[2]] satisfies Vec3)
			: at
	if (ankle === leg.ankle) return leg
	return {
		...leg,
		ankle,
		boot: placeAt(ankle, leg.boot),
		knee: jointOf(leg.hip, ankle, sub(leg.knee, leg.hip), LEG)
	} satisfies Leg
}

function moveArm(arm: Arm, hand: Vec3) {
	return {elbow: jointOf(arm.root, hand, sub(arm.elbow, arm.root), ARM), hand, root: arm.root} satisfies Arm
}

// Both arms and grips after the steel was turned.
function hold(pose: Pose, steel: Steel, old: Vec3) {
	const axis = cross(old, steel.way)
	const inverse = 1 / Number.max(0.0001, 1 + dot(old, steel.way))
	function turned(way: Vec3) {
		const side = cross(axis, way)
		return add(add(way, side), cross(axis, side), inverse)
	}
	function gripped(grip: Frame, at: Vec3) {
		return [turned(grip[0]), turned(grip[1]), turned(grip[2]), at] satisfies Frame
	}
	const other = pose.arms[1]
	const wish = add(steel.hand, steel.way, -HOLD)
	const second = pose.two === 0 ? other.hand : add(other.hand, sub(wish, other.hand), pose.two)
	return {
		...pose,
		arms: [moveArm(pose.arms[0], steel.hand), pose.two === 0 ? other : moveArm(other, second)],
		grips: [gripped(pose.grips[0], steel.hand), pose.two === 0 ? pose.grips[1] : gripped(pose.grips[1], second)],
		tip: add(steel.hand, steel.way, BLADE)
	} satisfies Pose
}

export class Contact {
	private isSliding = false
	private readonly place: Place
	private readonly sight: Sight
	private was = Option.none<Vec3>()

	constructor(place: Place, sight: Sight) {
		this.place = place
		this.sight = sight
	}

	private legs(pose: Pose, body: Body, ground: Ground) {
		if (Option.isNone(body.deck)) return pose.legs
		const walls = Array.filter(
			this.place.ground.near(body.x, body.z),
			slab =>
				slab.kind === 'rim' ||
				slab.kind === 'guard' ||
				slab.kind === 'wall' ||
				(slab.kind === 'rail' && !this.place.isRoad)
		)
		return Tuple.make(standOn(pose.legs[0], body, walls, ground), standOn(pose.legs[1], body, walls, ground))
	}

	private isFree(from: Vec3, to: Vec3) {
		return this.sight.test(from, to) === 1
	}

	// Turns the blade along the wall it runs into, keeping its length and both grips.
	private slide(steel: Steel) {
		const free = this.sight.test(steel.hand, add(steel.hand, steel.way, BLADE))
		if (free === 1) return steel
		return Option.match(this.sight.face, {
			onNone: () => steel,
			onSome: face => {
				const side = unit(cross(face[1], face[2]))
				const wall = dot(steel.way, side) > 0 ? scale(side, -1) : side
				const into = dot(wall, steel.way)
				const along = unit(add(add(steel.way, wall, -into), UP, 0.055 * (1 - Math.abs(wall[1]))))
				const out = Number.max(0, -free * into - 0.065)
				return {
					hand: steel.hand,
					isMet: true,
					way: unit(add(scale(along, Math.sqrt(1 - out * out)), wall, -out))
				} satisfies Steel
			}
		})
	}

	// In a tight corner the blade folds towards the shoulder.
	private fold(steel: Steel, chest: Frame) {
		if (this.isFree(steel.hand, add(steel.hand, steel.way, BLADE))) return steel
		const hand = between(chest[3], steel.hand, 0.5)
		const ways = [UP, chest[0], chest[2], [0, -1, 0]] as const
		const way = pipe(
			ways,
			Array.findFirst(one => this.isFree(hand, add(hand, one, BLADE))),
			Option.getOrElse(() => ways[3])
		)
		return {...steel, hand, way} satisfies Steel
	}

	// Head on there are two ways along a wall. The blade turns to the new one step by step, on the free side, instead of flipping through.
	private sweep(steel: Steel, chest: Frame, dt: number) {
		return this.was.pipe(
			Option.filter(() => steel.isMet || this.isSliding),
			Option.match({onNone: () => steel, onSome: was => this.sweepFrom(was, steel, chest, SLIDES * dt)})
		)
	}

	private sweepFrom(was: Vec3, steel: Steel, chest: Frame, amount: number) {
		if (dot(was, steel.way) >= Math.cos(amount)) return steel
		const turn = cross(was, steel.way)
		const axis = unit(long(turn) < 0.00001 ? cross(was, chest[0]) : turn)
		const side = unit(cross(axis, was))
		const ways = [
			add(scale(was, Math.cos(amount)), side, Math.sin(amount)),
			was,
			add(scale(was, Math.cos(amount)), side, -Math.sin(amount))
		]
		return pipe(
			TRIES,
			Array.flatMap(step => {
				const hand = step === 0 ? steel.hand : add(steel.hand, sub(chest[3], steel.hand), step * 0.39)
				return Array.map(ways, way => ({hand, isMet: true, way}) satisfies Steel)
			}),
			Array.findFirst(one => this.isFree(one.hand, add(one.hand, one.way, BLADE))),
			Option.getOrElse(() => steel)
		)
	}

	private blade(pose: Pose, dt: number) {
		const from = pose.arms[0].hand
		const old = scale(sub(pose.tip, from), 1 / BLADE)
		// A buttress can catch the forearm before it catches the blade.
		const reach = this.sight.test(pose.chest[3], from)
		const slid = Array.reduce(
			TRIES,
			{
				hand: reach < 1 ? add(pose.chest[3], sub(from, pose.chest[3]), Number.max(0.15, reach - 0.146)) : from,
				isMet: reach < 1,
				way: old
			},
			(steel: Steel) => this.slide(steel)
		)
		const steel = this.sweep(this.fold(slid, pose.chest), pose.chest, dt)
		this.was = Option.some(steel.way)
		this.isSliding = steel.isMet
		return steel.isMet ? hold(pose, steel, old) : pose
	}

	// The pommel reaches back past the leading fist: when the other glove meets a wall both come in, on the same grip.
	private wrists(pose: Pose) {
		const neck = pose.chest[3]
		const left = pose.arms[1].hand
		const free = this.sight.test(neck, left)
		if (free === 1) return pose
		const shift = sub(add(neck, sub(left, neck), Number.max(0.04, free - 0.083)), left)
		const second = moveArm(pose.arms[1], add(left, shift))
		const grip = placeAt(second.hand, pose.grips[1])
		if (pose.two <= 0.5) {
			return {...pose, arms: [pose.arms[0], second], grips: [pose.grips[0], grip]} satisfies Pose
		}
		const hand = add(pose.arms[0].hand, shift)
		const tip = add(pose.tip, shift)
		if (!this.isFree(neck, hand) || !this.isFree(hand, tip)) return pose
		return {
			...pose,
			arms: [moveArm(pose.arms[0], hand), second],
			grips: [placeAt(hand, pose.grips[0]), grip],
			tip
		} satisfies Pose
	}

	fit(pose: Pose, step: {readonly body: Body; readonly dt: number; readonly ground: Ground}) {
		if (step.body.act.kind === 'lost') return pose
		const standing = {...pose, legs: this.legs(pose, step.body, step.ground)} satisfies Pose
		const isDown = pose.mode === 'ko' || pose.mode === 'rise'
		if (step.body.isJumped || isDown) {
			this.was = Option.none()
			this.isSliding = false
		}
		return isDown ? standing : this.wrists(this.blade(standing, step.dt))
	}
}
