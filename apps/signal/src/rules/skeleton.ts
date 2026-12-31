// The skeleton, and how a body is put together from a pelvis, a chest, a weapon and two feet. Metres; +x is the body's
// left, +z its front. Bones start at the near joint and -y runs to the far one, all unturned with hanging arms.
import {Array, Function, Number, Option, Record} from 'effect'

import {exactAcos, exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp, larger, smaller, smooth, wrap} from './math.ts'
import type {Tape} from './tape.ts'
import {FRONT, Nearest, Quat, UP, Vec} from './vector.ts'

const FOLLOWS = [0, 1, 2, 3, 4] as const
const REACHES = [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 1, 1] as const
const BASE = {
	ankle: 0.09,
	arm: 0.31,
	ball: 0.13,
	chest: 0.15,
	fore: 0.275,
	hand: 0.085,
	head: 0.09,
	heel: 0.055,
	hip: 0.095,
	hipY: -0.03,
	neck: 0.25,
	shin: 0.45,
	shoulder: 0.19,
	shoulderY: 0.2,
	thigh: 0.46,
	toe: 0.075,
	waist: 0.1
}

// In boot space the shin can lean up to 40 degrees towards the toe.
const FLEX = (40 * Math.PI) / 180
const FLEX_PLANE = new Vec(0, exactSin(FLEX), -exactCos(FLEX))

export type Weapon = {
	readonly balance: number
	// A hand of iron: it lies in line with the forearm.
	readonly claw: boolean
	readonly end: number
	readonly from: number
	readonly gap: number
	// A door: it carries the hands, and hides who holds it.
	readonly gate: boolean
	readonly mass: number
	// Held in the right hand alone: the left goes where the body wants it.
	readonly one: boolean
	// Metres round him within which a wall can be in its way.
	readonly reach: number
	readonly to: number
}

// A part of the trunk as a segment in its bone and how thick it is for touching.
export type Girth = {readonly a: Vec; readonly b: Vec; readonly radius: number}

// A bar from side to side, so far up its bone.
function bar(x: number, y: number, radius: number) {
	return {a: new Vec(x, y, 0), b: new Vec(-x, y, 0), radius} satisfies Girth
}

function trunkOf(k: number) {
	return [
		bar(0.06 * k, 0, 0.115 * k),
		bar(0.045 * k, 0.07 * k, 0.105 * k),
		bar(0.075 * k, 0.11 * k, 0.12 * k)
	] as const satisfies Build['trunk']
}

export type Place = readonly [number, number]

export type Build = typeof BASE & {
	// A cage for a chest, never into the ground: lying, he lies on it. Its middle in the chest, and half its size.
	readonly cage: Option.Option<{readonly at: Vec; readonly half: Vec}>
	readonly head0: Vec
	readonly head1: Vec
	readonly k: number
	// How uneven its steps are.
	readonly limp: number
	readonly radii: {
		readonly belly: number
		readonly fore: number
		readonly head: number
		readonly hips: number
		readonly ribs: number
		readonly shin: number
		readonly thigh: number
		readonly upper: number
	}
	// Metres others keep from its middle, and when one of the two dashes or lies.
	readonly room: {readonly stands: number; readonly tumbles: number}
	// Half the width of a flat body at hips, belly and chest: it is struck where it is drawn.
	readonly sheet: Option.Option<readonly [number, number, number]>
	// Where its feet are on guard, if not one before the other: left and right.
	readonly stand: Option.Option<readonly [Place, Place]>
	// Its feet are big enough to push aside who lies at them.
	readonly treads: boolean
	// Hips, belly and ribs.
	readonly trunk: readonly [Girth, Girth, Girth]
	readonly weapon: Weapon
	readonly weight: number
}

export const HERO: Build = {
	...BASE,
	cage: Option.none(),
	head0: new Vec(0, 0.02, 0.05),
	head1: new Vec(0, 0.11, 0.01),
	k: 1,
	limp: 0,
	radii: {belly: 0.09, fore: 0.075, head: 0.13, hips: 0.115, ribs: 0.12, shin: 0.085, thigh: 0.065, upper: 0.045},
	room: {stands: 1.15, tumbles: 0.8},
	sheet: Option.none(),
	stand: Option.none(),
	treads: false,
	trunk: trunkOf(1),
	weapon: {
		balance: 0.42,
		claw: false,
		end: -0.345,
		from: 0.1,
		gap: 0.27,
		gate: false,
		mass: 5,
		one: false,
		reach: 3.4,
		to: 1.42
	},
	weight: 82
}
export const FOE: Build = {
	...Record.map(BASE, size => size * 1.14),
	arm: 0.385,
	cage: Option.none(),
	fore: 0.335,
	head0: new Vec(0, 0.2, 0.02),
	head1: new Vec(0, 0.27, -0.01),
	k: 1.14,
	limp: 0,
	radii: {belly: 0.12, fore: 0.085, head: 0.15, hips: 0.13, ribs: 0.14, shin: 0.075, thigh: 0.08, upper: 0.095},
	room: HERO.room,
	sheet: Option.none(),
	shoulder: 0.235,
	stand: Option.none(),
	treads: false,
	trunk: trunkOf(1.14),
	weapon: {
		balance: 0.6,
		claw: false,
		end: -0.42,
		from: 0.16,
		gap: 0.46,
		gate: false,
		mass: 7,
		one: false,
		reach: 3.4,
		to: 1.5
	},
	weight: 120
}
export const CAGED: Build = {
	...FOE,
	arm: 0.42,
	ball: 0.25,
	cage: Option.some({at: new Vec(0, 0.008, 0.044), half: new Vec(0.345, 0.385, 0.335)}),
	chest: 0.165,
	fore: 0.42,
	head0: new Vec(0, 0.04, 0.1),
	head1: new Vec(0, 0.12, 0.02),
	heel: 0.13,
	hip: 0.1,
	radii: {...FOE.radii, head: 0.17, ribs: 0.32},
	shin: 0.54,
	shoulder: 0.35,
	thigh: 0.54,
	toe: 0.005,
	trunk: [FOE.trunk[0], FOE.trunk[1], {a: new Vec(0, -0.05, 0.04), b: new Vec(0, 0.06, 0.04), radius: 0.32}],
	waist: 0.11,
	weapon: {
		balance: 0.5,
		claw: false,
		end: -0.18,
		from: 0.12,
		gap: 0,
		gate: false,
		mass: 4,
		one: true,
		reach: 3.4,
		to: 1.45
	},
	weight: 96
}

// Its right arm is iron and ends in a claw, which is its weapon; the left one is only drawn and can be drawn longer.
export const HALF: Build = {
	...FOE,
	arm: 0.5,
	cage: Option.some({at: new Vec(-0.56, 0.22, -0.01), half: new Vec(0.29, 0.28, 0.37)}),
	chest: 0.195,
	fore: 0.5,
	hand: 0.14,
	head: 0.11,
	head0: new Vec(0, 0.02, 0.03),
	head1: new Vec(0, 0.24, 0.01),
	hip: 0.17,
	limp: 0.36,
	neck: 0.31,
	radii: {...FOE.radii, belly: 0.18, head: 0.15, hips: 0.19, ribs: 0.24},
	shin: 0.6,
	shoulder: 0.47,
	shoulderY: 0.25,
	stand: Option.some([
		[0.36, 0.18],
		[-0.36, -0.2]
	]),
	thigh: 0.6,
	trunk: [
		{...FOE.trunk[0], radius: 0.16},
		{...FOE.trunk[1], radius: 0.15},
		{...FOE.trunk[2], radius: 0.21}
	],
	waist: 0.125,
	weapon: {
		balance: 0.05,
		claw: true,
		end: 0,
		from: -0.5,
		gap: 0,
		gate: false,
		mass: 6,
		one: true,
		reach: 3.4,
		to: 0.46
	},
	weight: 150
}

// Torn paper: one sheet from hood to hem, and one arm with the sword.
export const TORN: Build = {
	...FOE,
	arm: 0.42,
	chest: 0.17,
	fore: 0.42,
	head: 0.11,
	hip: 0.12,
	neck: 0.3,
	radii: {...FOE.radii, belly: 0.1, hips: 0.1, ribs: 0.1, shin: 0.1, thigh: 0.1},
	sheet: Option.some([0.7, 0.62, 0.5]),
	shin: 0.52,
	shoulder: 0.34,
	thigh: 0.52,
	waist: 0.11,
	weapon: CAGED.weapon,
	weight: 90
}

// The Doorman, more than four metres high, with the door he guarded.
export const DOORMAN: Build = {
	...FOE,
	ankle: 0.2,
	arm: 0.92,
	ball: 0.3,
	cage: Option.some({at: new Vec(0, 0.26, 0), half: new Vec(0.86, 0.5, 0.42)}),
	chest: 0.38,
	fore: 0.92,
	hand: 0.28,
	head: 0.2,
	head0: new Vec(0, 0.28, 0.03),
	head1: new Vec(0, 0.79, 0.01),
	heel: 0.12,
	hip: 0.36,
	hipY: -0.065,
	k: 2.17,
	neck: 0.6,
	radii: {belly: 0.44, fore: 0.19, head: 0.35, hips: 0.43, ribs: 0.5, shin: 0.24, thigh: 0.22, upper: 0.19},
	room: {stands: 1.35, tumbles: 1.35},
	shin: 1,
	shoulder: 0.8,
	shoulderY: 0.46,
	stand: Option.some([
		[0.29, 0.1],
		[-0.3, -0.05]
	]),
	thigh: 1,
	toe: 0.17,
	treads: true,
	trunk: [bar(0.06 * 2.17, 0, 0.4), bar(0.045 * 2.17, 0.07 * 2.17, 0.41), bar(0.075 * 2.17, 0.11 * 2.17, 0.47)],
	waist: 0.25,
	weapon: {balance: 0, claw: false, end: -1.4, from: -1.4, gap: 0, gate: true, mass: 40, one: false, reach: 5, to: 1.4},
	weight: 510
}

export class Bone {
	readonly at = new Vec()
	readonly turn = new Quat()

	point(out: Vec, x: number, y: number, z: number) {
		return out.put(x, y, z).turn(this.turn).add(this.at)
	}

	keep(tape: Tape) {
		tape.vec(this.at)
		tape.quat(this.turn)
	}
}

// A solid part of the body, for touching and for blows: a segment and a radius.
export class Part {
	readonly a = new Vec()
	readonly b = new Vec()
	readonly radius: number

	constructor(radius: number) {
		this.radius = radius
	}

	set(a: Vec, b: Vec) {
		this.a.set(a)
		this.b.set(b)
	}
}

// Two bones of fixed length between two places; the joint lies on the side of the wish.
class Hinge {
	private side = 0
	private readonly across = new Vec()
	private readonly from: Vec
	private readonly joint: Vec
	// How much longer than it is it is drawn.
	long = 1
	private readonly line = new Vec()
	private readonly lower: number
	private readonly to: Vec
	private readonly upper: number

	constructor(places: {readonly from: Vec; readonly joint: Vec; readonly to: Vec}, upper: number, lower: number) {
		this.from = places.from
		this.joint = places.joint
		this.to = places.to
		this.upper = upper
		this.lower = lower
	}

	bend(wish: Vec) {
		const line = this.line.difference(this.to, this.from)
		const length = larger(line.length(), 1e-5)
		const upper = this.upper * this.long
		const lower = this.lower * this.long
		const along = clamp((upper * upper - lower * lower + length * length) / (2 * length), -upper, upper)
		const height = Math.sqrt(larger(0, upper * upper - along * along))
		const share = wish.dot(line) / (length * length)
		const px = wish.x - line.x * share
		const py = wish.y - line.y * share
		const pz = wish.z - line.z * share
		const flat = exactHypot(px, py, pz)
		const safe = flat === 0 ? 1 : flat
		return this.joint.put(
			this.from.x + (line.x / length) * along + (px / safe) * height,
			this.from.y + (line.y / length) * along + (py / safe) * height,
			this.from.z + (line.z / length) * along + (pz / safe) * height
		)
	}

	// On the ground, never in it: the joint goes round to one side as far as it must, and keeps that side.
	lay(wish: Vec, low: number, normal = UP, limit = Infinity) {
		if (this.joint.dot(normal) >= low) {
			this.side = 0
			return
		}
		const line = this.line.difference(this.to, this.from).unit()
		wish.add(line, -wish.dot(line)).unit()
		const across = this.across.cross(line, wish)
		const height =
			(this.joint.x - this.from.x) * wish.x +
			(this.joint.y - this.from.y) * wish.y +
			(this.joint.z - this.from.z) * wish.z
		const a = height * wish.dot(normal)
		const y = this.joint.dot(normal) - a
		const c = height * across.dot(normal)
		const radius = exactHypot(a, c)
		const now = exactAtan2(c, a)
		const q = (low - y) / (radius === 0 ? 1 : radius)
		if (this.side === 0) this.side = now < 0 ? 1 : -1
		const angle = q >= 1 ? now : now + this.side * exactAcos(clamp(q, -1, 1))
		const turned = Math.abs(now) < 1e-6 ? 0 : angle
		// Ground clearance is mandatory. A boot on a bank can ask the knee
		// to open a little, but never reverse the bend to force a flat sole.
		const turn = limit < Infinity ? clamp(wrap(turned), -limit, limit) : turned
		wish.scale(exactCos(turn)).add(across, exactSin(turn))
		this.bend(wish)
	}

	forget() {
		this.side = 0
	}

	keep(tape: Tape) {
		this.side = tape.num(this.side)
	}
}

export class Arm {
	readonly build: Build
	readonly fist = new Vec()
	readonly fore = new Bone()
	readonly grip = new Vec()
	readonly hand = new Bone()
	readonly origin = new Vec()
	readonly hurtFore: Part
	readonly hurtUpper: Part
	readonly shoulder = new Vec()
	readonly side: number
	readonly upper = new Bone()

	private readonly axis = new Vec()
	private readonly back = new Vec()
	private readonly elbow: Hinge
	private readonly fistSpeed = new Vec()
	private holds = false
	private readonly inner = new Vec()
	private readonly line = new Vec()
	private readonly lower = new Vec()
	private readonly near = new Nearest()
	private readonly palm = new Quat()
	private readonly probe: Hinge
	private readonly probed = new Vec()
	private readonly probedMiddle = new Vec()
	// Where the elbow lies, seen from the chest, and where it lay a step before.
	private readonly out = new Vec()
	private readonly outBefore = new Vec()
	private outMost = 0
	private swing = 0
	private twist = 0
	private twistSpeed = 0
	private twists = false
	private readonly was = new Vec()
	private readonly wish = new Vec()
	private readonly wishTried = new Vec()

	constructor(build: Build, side: number) {
		this.build = build
		this.side = side
		this.hurtFore = new Part(build.radii.fore)
		this.hurtUpper = new Part(build.radii.upper)
		this.elbow = new Hinge({from: this.shoulder, joint: this.fore.at, to: this.hand.at}, build.arm, build.fore)
		this.probe = new Hinge(
			{from: this.shoulder, joint: this.probed, to: this.grip},
			build.arm,
			build.fore + build.hand * 0.6
		)
	}

	// As long as it has to be to get there.
	stretch(long: number) {
		this.elbow.long = long
		this.probe.long = long
	}

	private get claws() {
		return this.build.weapon.claw && this.side === -1
	}

	wound() {
		this.hurtUpper.set(this.upper.at, this.fore.at)
		this.hurtFore.set(this.fore.at, this.hand.at)
	}

	// The shoulder gives a little towards a far grip.
	reachOut() {
		const s = this.build
		const distance = this.grip.distance(this.origin)
		const share =
			(smooth(distance, 0.5 * (s.arm + s.fore), s.arm + s.fore + s.hand) * 0.055 * s.k) /
			(distance === 0 ? 1 : distance)
		this.shoulder.sum(this.origin, this.inner.difference(this.grip, this.origin), share)
	}

	// How far the grip is beyond what the arm can reach, or nearer than it can fold.
	strain(near: number, far: number) {
		const distance = this.line.difference(this.grip, this.shoulder).length()
		if (distance > far) return far - distance
		return distance < near ? near - distance : 0
	}

	pull(place: Vec, strain: number, share: number) {
		place.add(this.line, (strain / this.line.length()) * share)
	}

	// To the weapon. The elbow hangs out and down, and swings forward when the hand goes over the head.
	hold(rig: Rig, along: Vec, turn: Quat, dt: number) {
		const s = this.build
		// An empty hand hangs with its back outwards.
		const blade = s.weapon.one && this.side === 1 ? this.back.put(1, 0, 0).turn(rig.chest.turn) : along
		const line = this.line.difference(this.grip, this.shoulder)
		const inner = this.inner.unturned(rig.chest.turn, line)
		const distance = inner.length()
		const x = inner.x / distance
		const y = inner.y / distance
		const z = inner.z / distance
		// The elbow's side turns along with the arm, from reaching ahead to where it points, so it never flips.
		const ox = this.side * 0.62
		const lean = ox * x + -0.78 * y
		const share = lean / larger(1 + z, 0.08)
		const wish = this.wish.put(ox - x * share, -0.78 - y * share, -lean).turn(rig.chest.turn)
		this.axis.set(line).unit()
		if (dt > 0) this.yield(rig, dt)
		wish.spin(this.axis, this.swing)
		if (dt === 0 && this.holds) {
			this.stay(rig.chest.turn)
		} else {
			this.fore.at.sum(this.shoulder, line, 0.5).add(wish, 0.2)
			this.hand.at.sum(this.grip, line, -s.hand / distance)
			this.follow(rig.chest.turn, blade)
			this.close(rig.chest.turn, blade, dt)
		}
		this.hand.at.sum(this.grip, this.lower, -s.hand)
		if (rig.lies) {
			const wristGap = larger(0.06 * s.k, s.radii.fore * 0.7) - rig.above(this.hand.at)
			if (wristGap > 0) this.hand.at.add(rig.normal, wristGap)
		}
		this.elbow.bend(wish)
		this.elbow.forget()
		if (s.weapon.one) this.comeRound(rig.chest.turn, dt)
		if (rig.lies) {
			this.elbow.lay(wish, rig.plane + larger(0.085 * s.k, s.radii.fore), rig.normal)
			if (s.weapon.one) this.recordOut(rig.chest.turn)
		}
		this.upper.at.set(this.shoulder)
		this.shape(this.claws ? this.back.put(0, 0, 1).turn(turn) : blade, dt)
	}

	private bendDirection() {
		this.line.difference(this.hand.at, this.shoulder).unit()
		const now = this.inner.difference(this.fore.at, this.shoulder)
		now.add(this.line, -now.dot(this.line))
		if (now.length() < 0.01) return false
		now.unit()
		return true
	}

	private recordOut(chest: Quat) {
		if (!this.bendDirection()) return
		const now = this.inner
		this.wish.set(now)
		this.out.unturned(chest, now)
	}

	// An elbow comes round to its other side as fast as an arm can, never from one picture to the next.
	private comeRound(chest: Quat, dt: number) {
		if (dt > 0) {
			this.outBefore.set(this.out)
			this.outMost = 24 * dt
		}
		if (!this.bendDirection()) return
		const now = this.inner
		const was = this.was.turned(chest, this.outBefore)
		was.add(this.line, -was.dot(this.line))
		if (was.length() > 0.05) {
			was.unit()
			const by = exactAtan2(this.lower.cross(was, now).dot(this.line), was.dot(now))
			if (Math.abs(by) > this.outMost) {
				now.set(was).spin(this.line, by < 0 ? -this.outMost : this.outMost)
				this.elbow.bend(now)
			}
			this.wish.set(now)
		}
		this.out.unturned(chest, now)
	}

	// The elbow gives way when the arm would go through the trunk.
	private yield(rig: Rig, dt: number) {
		const slope = this.fit(rig, this.swing + 0.15) - this.fit(rig, this.swing - 0.15)
		this.swing = clamp(this.swing + (clamp(-slope * 420, -16, 16) - this.swing * 5) * dt, -1.1, 1.1)
	}

	private fit(rig: Rig, swing: number) {
		const elbow = this.probe.bend(this.wishTried.set(this.wish).spin(this.axis, swing))
		const middle = this.probedMiddle.between(this.shoulder, elbow, 0.55)
		const deep = {sum: 0}
		for (const part of rig.core) {
			deep.sum +=
				larger(0, part.radius + 0.06 * this.build.k - this.near.between(elbow, this.grip, part.a, part.b)) +
				0.5 * larger(0, part.radius + 0.03 * this.build.k - this.near.between(middle, elbow, part.a, part.b))
		}
		return deep.sum
	}

	// A correction without time moves the elbow, not the wrist: only its speed limit and rounding are kept.
	private stay(chest: Quat) {
		const length = this.fistSpeed.length()
		const speed = length === 0 ? 1e-9 : length
		this.fistSpeed.scale(smaller(speed, 38) / speed)
		this.fist.unit()
		this.lower.turned(chest, this.fist)
	}

	// The forearm wants to stand across the blade; when both line up, the hand stays as it was.
	private follow(chest: Quat, blade: Vec) {
		if (this.holds) {
			this.was.turned(chest, this.fist)
			this.was.add(blade, -this.was.dot(blade)).unit()
		}
		for (const _ of FOLLOWS) {
			this.lower.difference(this.grip, this.fore.at)
			const along = this.lower.dot(blade)
			this.lower.add(blade, -along)
			if (this.holds) this.lower.add(this.was, 0.04 * this.build.k)
			const length = this.lower.length()
			this.lower.add(blade, clamp(along, -0.5 * length, 0.5 * length)).unit()
			if (this.claws) {
				this.line.difference(this.hand.at, this.fore.at).unit()
				this.lower.between(this.line, blade, 0.85).unit()
			}
			this.hand.at.sum(this.grip, this.lower, -this.build.hand)
			this.elbow.bend(this.wish)
		}
	}

	// The fist follows on the grip like a joint with a weight, never faster than a wrist.
	private close(chest: Quat, blade: Vec, dt: number) {
		this.line.difference(this.hand.at, this.fore.at).unit()
		const bent = exactAcos(clamp(this.line.dot(this.lower), -1, 1))
		if (bent > 1.25) this.lower.between(this.lower, this.line, smaller(1, (bent - 1.25) / bent)).unit()
		this.inner.unturned(chest, this.lower)
		if (this.holds) {
			this.line.cross(this.fist, this.inner)
			const length = this.line.length()
			const angle = exactAtan2(length, this.fist.dot(this.inner))
			if (angle > 2.5) {
				this.line.unturned(chest, blade)
				if (this.line.dot(this.fistSpeed) < 0) this.line.scale(-1)
			} else {
				this.line.scale(1 / (length === 0 ? 1 : length))
			}
			this.fistSpeed.put(
				this.fistSpeed.x + (62 * 62 * angle * this.line.x - 2 * 62 * this.fistSpeed.x) * dt,
				this.fistSpeed.y + (62 * 62 * angle * this.line.y - 2 * 62 * this.fistSpeed.y) * dt,
				this.fistSpeed.z + (62 * 62 * angle * this.line.z - 2 * 62 * this.fistSpeed.z) * dt
			)
			const wanted = this.fistSpeed.length()
			const safe = wanted === 0 ? 1e-9 : wanted
			const speed = smaller(safe, 38)
			this.fistSpeed.scale(speed / safe)
			this.line.put(this.fistSpeed.x / speed, this.fistSpeed.y / speed, this.fistSpeed.z / speed)
			this.fist.spin(this.line, speed * dt).unit()
		} else {
			this.fist.set(this.inner)
			this.fistSpeed.put(0, 0, 0)
			this.holds = true
		}
		this.lower.turned(chest, this.fist)
	}

	// The elbow's hinge lifts the hand forward; the hand turns about its own length after the grip.
	private shape(blade: Vec, dt: number) {
		const wrist = this.hand.at
		this.lower.difference(wrist, this.shoulder)
		this.lower.cross(this.wish, this.lower).unit()
		this.line.difference(this.shoulder, this.fore.at).unit()
		this.inner.difference(this.fore.at, wrist).unit()
		this.upper.turn.limb(this.line, this.lower)
		this.fore.turn.limb(this.inner, this.lower)
		this.line.difference(wrist, this.grip).unit()
		this.lower.cross(this.inner, this.line)
		this.palm.put(this.lower.x, this.lower.y, this.lower.z, larger(1 + this.inner.dot(this.line), 0.02)).unit()
		this.wish.turned(this.palm.product(this.palm, this.fore.turn), FRONT)
		this.lower.sum(blade, this.line, -blade.dot(this.line))
		const length = this.lower.length()
		if (length > 1e-3) this.wring(length, dt)
		this.hand.turn.frame(this.line, this.wish)
	}

	private wring(length: number, dt: number) {
		this.inner.cross(this.wish, this.lower)
		const to = exactAtan2(this.inner.dot(this.line), this.wish.dot(this.lower))
		if (this.twists) {
			const stiff = 60 * length * length
			this.twistSpeed = clamp(
				this.twistSpeed + (stiff * stiff * wrap(to - this.twist) - 2 * stiff * this.twistSpeed) * dt,
				-34,
				34
			)
			this.twist += this.twistSpeed * dt
		} else {
			this.twist = to
			this.twists = true
		}
		this.wish.spin(this.line, this.twist)
	}

	keep(tape: Tape) {
		this.upper.keep(tape)
		this.fore.keep(tape)
		this.hand.keep(tape)
		tape.vec(this.shoulder)
		tape.vec(this.origin)
		tape.vec(this.grip)
		tape.vec(this.fist)
		tape.vec(this.fistSpeed)
		tape.vec(this.out)
		tape.vec(this.outBefore)
		this.outMost = tape.num(this.outMost)
		this.holds = tape.flag({on: this.holds})
		this.swing = tape.num(this.swing)
		this.twist = tape.num(this.twist)
		this.twistSpeed = tape.num(this.twistSpeed)
		this.twists = tape.flag({on: this.twists})
	}
}

export class Leg {
	readonly foot = new Bone()
	readonly hurtShin: Part
	readonly hurtThigh: Part
	readonly shin = new Bone()
	readonly side: number
	readonly solidShin: Part
	readonly solidThigh: Part
	readonly thigh = new Bone()
	readonly toe = new Bone()

	private readonly across = new Vec()
	private readonly bend = new Quat()
	readonly build: Build
	private readonly cross = new Vec()
	private readonly knee: Hinge
	private readonly line = new Vec()
	private readonly second = new Vec()
	private readonly wish = new Vec()

	constructor(build: Build, side: number) {
		this.build = build
		this.side = side
		this.hurtShin = new Part(build.radii.shin)
		this.hurtThigh = new Part(build.radii.thigh)
		this.solidShin = new Part(0.055 * build.k)
		this.solidThigh = new Part(0.07 * build.k)
		this.knee = new Hinge({from: this.thigh.at, joint: this.shin.at, to: this.foot.at}, build.thigh, build.shin)
	}

	touch() {
		this.solidThigh.a.between(this.thigh.at, this.shin.at, 0.2)
		this.solidThigh.b.set(this.shin.at)
		this.solidShin.set(this.shin.at, this.foot.at)
	}

	wound() {
		this.hurtThigh.set(this.thigh.at, this.shin.at)
		this.hurtShin.set(this.shin.at, this.foot.at)
	}

	// The foot is given, the knee points where foot and pelvis agree.
	stand(
		rig: Rig,
		stance: {
			readonly ankle: Vec
			readonly down: boolean
			readonly knee: number
			readonly toe: number
			readonly turn: Quat
		}
	) {
		const s = this.build
		const hip = rig.pelvis.point(this.thigh.at, this.side * s.hip, s.hipY, 0)
		this.foot.at.set(stance.ankle)
		this.line.difference(stance.ankle, hip)
		const distance = this.line.length()
		const most = (s.thigh + s.shin) * 0.9985
		if (distance > most) this.foot.at.sum(hip, this.line, most / distance)
		// The knee's side turns along with the leg, by the smallest turn from hanging to where the leg points.
		this.second.unturned(rig.pelvis.turn, this.line).unit()
		const vx = -this.second.z
		const share = 1 / larger(1 - this.second.y, 0.05)
		this.wish.put(exactSin(stance.knee), 0, exactCos(stance.knee))
		this.cross.put(-this.second.x * this.wish.y, this.second.x * this.wish.x - vx * this.wish.z, vx * this.wish.y)
		this.across.put(-this.second.x * this.cross.y, this.second.x * this.cross.x - vx * this.cross.z, vx * this.cross.y)
		this.wish.add(this.cross).add(this.across, share).turn(rig.pelvis.turn)
		// In a deep crouch on a bank, lift the knee along with the high foot.
		if (!rig.lies) this.wish.y += 0.6 * smooth((this.foot.at.y - hip.y) / s.k, -0.42, 0)
		this.knee.bend(this.wish)
		this.knee.lay(this.wish, rig.plane + (rig.lies ? 0.07 : 0.055) * s.k, rig.normal)
		// Only a planted sole constrains the knee. In swing the boot follows
		// the shin, or heel lift acts like a cliff and twists the knee sideways.
		if (stance.down && !rig.lies && this.line.turned(stance.turn, UP).y < 0.86) {
			const limit = this.across.turned(stance.turn, FLEX_PLANE)
			this.knee.lay(this.wish, this.foot.at.dot(limit), limit, 0.42)
		}
		this.second.difference(this.foot.at, hip)
		this.cross.cross(this.wish, this.second).unit()
		this.line.difference(hip, this.shin.at).unit()
		this.second.difference(this.shin.at, this.foot.at).unit()
		this.thigh.turn.limb(this.line, this.cross)
		this.shin.turn.limb(this.second, this.cross)
		// Allow heel lift about X without spending the same range on twist
		// about the shin or roll across the cuff. Quaternions use half angles.
		const ankle = this.bend.product(this.bend.inverse(this.shin.turn), stance.turn)
		const side = ankle.y * ankle.y + ankle.z * ankle.z
		if (!rig.lies && (side > 0.18 ** 2 || Math.abs(ankle.x) > 0.45)) {
			const k = side > 0.18 ** 2 ? 0.18 / Math.sqrt(side) : 1
			const x = clamp(ankle.x, -0.45, 0.45)
			const w = Math.sqrt(1 - x * x - side * k * k)
			ankle.put(x, ankle.y * k, ankle.z * k, ankle.w < 0 ? -w : w)
			this.foot.turn.product(this.shin.turn, ankle)
		} else {
			this.foot.turn.set(stance.turn)
		}
		this.foot.point(this.toe.at, 0, -s.ankle, s.ball)
		this.toe.turn.product(this.foot.turn, this.bend.exp(this.line.put(-stance.toe, 0, 0)))
	}

	keep(tape: Tape) {
		this.thigh.keep(tape)
		this.shin.keep(tape)
		this.foot.keep(tape)
		this.toe.keep(tape)
		this.knee.keep(tape)
	}
}

type Weight = {readonly bone: Bone; readonly share: number; readonly y: number; readonly z: number}

type TrunkPart = {readonly bone: Bone; readonly girth: Girth; readonly hurt: Part; readonly solid: Part}

export class Rig {
	readonly armHurts: readonly Part[]
	readonly arms: readonly [Arm, Arm]
	readonly belly = new Bone()
	// In the order the look binds them.
	readonly bones: readonly Bone[]
	readonly build: Build
	readonly chest = new Bone()
	readonly core: readonly Part[]
	ground = 0
	readonly head = new Bone()
	readonly hurts: readonly Part[]
	readonly legs: readonly [Leg, Leg]
	lies = false
	readonly neck = new Bone()
	readonly normal = new Vec(0, 1, 0)
	readonly pelvis = new Bone()
	// Where the hand is that holds nothing, and the arms that do hold the weapon.
	readonly palm = new Vec()
	plane = 0
	readonly holders: readonly Arm[]
	// How much the ground rises along x and z, from where.
	readonly slope = {atX: 0, atZ: 0, x: 0, z: 0}
	readonly solids: readonly Part[]
	// Every bone but the legs'.
	readonly upperBones: readonly Bone[]
	// The solids without the shins.
	readonly upper: readonly Part[]
	readonly weapon = new Bone()

	private readonly centred = new Vec()
	private readonly headHurt: Part
	private readonly headSolid: Part
	private readonly line = new Vec()
	private readonly localNormal = new Vec()
	private readonly mass: number
	private readonly trunkParts: readonly TrunkPart[]
	readonly trunkSolids: readonly Part[]
	private readonly weights: readonly Weight[]
	// Half round: a hand's fingers hang down, a weapon stands up.
	private readonly over = new Quat().put(1, 0, 0, 0)

	constructor(build: Build) {
		this.build = build
		const left = new Arm(build, 1)
		const right = new Arm(build, -1)
		const near = new Leg(build, 1)
		const far = new Leg(build, -1)
		this.arms = [left, right]
		this.holders = build.weapon.one ? [right] : [left, right]
		this.legs = [near, far]
		const upright = [
			this.pelvis,
			this.belly,
			this.chest,
			this.neck,
			this.head,
			left.upper,
			right.upper,
			left.fore,
			right.fore,
			left.hand,
			right.hand
		]
		this.upperBones = [...upright, this.weapon]
		this.bones = [
			...upright,
			near.thigh,
			far.thigh,
			near.shin,
			far.shin,
			near.foot,
			far.foot,
			near.toe,
			far.toe,
			this.weapon
		]
		const [hips, belly, ribs] = build.trunk
		this.trunkParts = [
			{bone: this.pelvis, girth: hips, hurt: new Part(build.radii.hips), solid: new Part(hips.radius)},
			{bone: this.belly, girth: belly, hurt: new Part(build.radii.belly), solid: new Part(belly.radius)},
			{bone: this.chest, girth: ribs, hurt: new Part(build.radii.ribs), solid: new Part(ribs.radius)}
		]
		this.headSolid = new Part(0.115 * build.k)
		this.headHurt = new Part(build.radii.head)
		this.trunkSolids = Array.map(this.trunkParts, part => part.solid)
		this.core = [...this.trunkSolids, this.headSolid]
		this.upper = [...this.core, near.solidThigh, far.solidThigh]
		this.solids = [...this.upper, near.solidShin, far.solidShin]
		this.armHurts = [left.hurtUpper, right.hurtUpper, left.hurtFore, right.hurtFore]
		this.hurts = [
			...Array.map(this.trunkParts, part => part.hurt),
			this.headHurt,
			near.hurtThigh,
			far.hurtThigh,
			near.hurtShin,
			far.hurtShin,
			...this.armHurts
		]
		// Share of the body's mass and where its centre lies along the bone, after Winter's table.
		this.weights = [
			{bone: this.pelvis, share: 0.142, y: 0, z: 0},
			{bone: this.belly, share: 0.139, y: 0.08, z: 0},
			{bone: this.chest, share: 0.216, y: 0.14, z: 0},
			{bone: this.head, share: 0.081, y: 0.11, z: 0},
			{bone: left.upper, share: 0.028, y: -0.13, z: 0},
			{bone: right.upper, share: 0.028, y: -0.13, z: 0},
			{bone: left.fore, share: 0.016, y: -0.12, z: 0},
			{bone: right.fore, share: 0.016, y: -0.12, z: 0},
			{bone: left.hand, share: 0.006, y: -0.08, z: 0},
			{bone: right.hand, share: 0.006, y: -0.08, z: 0},
			{bone: near.thigh, share: 0.1, y: -0.2, z: 0},
			{bone: far.thigh, share: 0.1, y: -0.2, z: 0},
			{bone: near.shin, share: 0.0465, y: -0.19, z: 0},
			{bone: far.shin, share: 0.0465, y: -0.19, z: 0},
			{bone: near.foot, share: 0.0145, y: -0.05, z: 0.05},
			{bone: far.foot, share: 0.0145, y: -0.05, z: 0.05}
		]
		this.mass = Number.sumAll(Array.map(this.weights, weight => weight.share)) + build.weapon.mass / build.weight
	}

	// Pelvis place and turn, chest and head turns, all in the world.
	trunk(place: Vec, pelvis: Quat, chest: Quat, head: Quat) {
		const s = this.build
		this.pelvis.at.set(place)
		this.pelvis.turn.set(pelvis)
		this.chest.turn.set(chest)
		this.belly.turn.blend(pelvis, chest, 0.5)
		this.pelvis.point(this.belly.at, 0, s.waist, -0.012 * s.k)
		this.belly.point(this.chest.at, 0, s.chest, 0)
		this.chest.point(this.neck.at, 0, s.neck, 0)
		this.neck.turn.blend(chest, head, 0.5)
		this.neck.point(this.head.at, 0, s.head, 0.015 * s.k)
		this.head.turn.set(head)
	}

	// How far the chest cage, or any lying trunk/head solid, penetrates the slope plane (vertical lift).
	get buried() {
		const cagePen = Option.match(this.build.cage, {
			onNone: Function.constant(0),
			onSome: cage => {
				const at = this.chest.point(this.line, cage.at.x, cage.at.y, cage.at.z)
				const ln = this.localNormal.unturned(this.chest.turn, this.normal)
				const reach = cage.half.y * Math.abs(ln.y) + exactHypot(cage.half.x * ln.x, cage.half.z * ln.z)
				return larger(0, reach - this.above(at))
			}
		})
		const pen = this.lies ? larger(cagePen, this.trunkBuried()) : cagePen
		return pen > 0 ? pen / this.normal.y : 0
	}

	private trunkBuried() {
		const best = {pen: 0}
		for (const part of this.trunkParts) {
			part.bone.point(this.line, part.girth.a.x, part.girth.a.y, part.girth.a.z)
			best.pen = larger(best.pen, part.girth.radius - this.above(this.line))
			part.bone.point(this.line, part.girth.b.x, part.girth.b.y, part.girth.b.z)
			best.pen = larger(best.pen, part.girth.radius - this.above(this.line))
		}
		this.head.point(this.line, 0, 0.07 * this.build.k, 0.01 * this.build.k)
		best.pen = larger(best.pen, this.headSolid.radius - this.above(this.line))
		this.head.point(this.line, 0, 0.14 * this.build.k, 0.01 * this.build.k)
		best.pen = larger(best.pen, this.headSolid.radius - this.above(this.line))
		return best.pen
	}

	setGround(ground: number, sx: number, sz: number, atX: number, atZ: number) {
		this.ground = ground
		this.slope.x = sx
		this.slope.z = sz
		this.slope.atX = atX
		this.slope.atZ = atZ
		this.updatePlane()
	}

	private updatePlane() {
		const inv = 1 / exactHypot(this.slope.x, 1, this.slope.z)
		this.normal.put(-this.slope.x * inv, inv, -this.slope.z * inv)
		this.plane = (this.ground - this.slope.x * this.slope.atX - this.slope.z * this.slope.atZ) * inv
	}

	// Exact signed perpendicular height above the ground slope plane.
	above(place: Vec) {
		return place.dot(this.normal) - this.plane
	}

	root() {
		for (const arm of this.arms) {
			this.chest.point(arm.origin, arm.side * this.build.shoulder, this.build.shoulderY, -0.01 * this.build.k)
		}
	}

	// Both hands on the weapon, or the right one alone.
	grasp(place: Vec, blade: Vec) {
		const [left, right] = this.arms
		if (this.build.weapon.one) left.grip.set(this.palm)
		else left.grip.sum(place, blade, -this.build.weapon.gap / 2)
		right.grip.sum(place, blade, this.build.weapon.gap / 2)
	}

	private take(place: Vec, blade: Vec) {
		const [left, right] = this.arms
		this.grasp(place, blade)
		left.reachOut()
		right.reachOut()
	}

	// Pulls the grip to where both arms can hold it, softly near the end of the reach.
	reach(place: Vec, blade: Vec) {
		const far = (this.build.arm + this.build.fore) * 0.965 + this.build.hand * 0.72
		const near = (this.build.arm + this.build.fore) * 0.42
		this.root()
		for (const share of REACHES) {
			this.take(place, blade)
			const moved = {most: 0}
			for (const arm of this.holders) {
				const strain = arm.strain(near, far)
				if (strain !== 0) arm.pull(place, strain, share)
				moved.most = larger(moved.most, Math.abs(strain))
			}
			if (moved.most === 0) return
			if (moved.most < 1e-4) break
		}
		this.take(place, blade)
	}

	hold(place: Vec, turn: Quat, dt: number) {
		this.weapon.at.set(place)
		this.weapon.turn.set(turn)
		const blade = this.line.turned(turn, UP)
		for (const arm of this.arms) arm.hold(this, blade, turn, dt)
		// A claw lies as the hand does.
		if (this.build.weapon.claw) this.weapon.turn.product(this.arms[1].hand.turn, this.over)
	}

	// The ground under a place, along the slope he lies on.
	low(place: Vec) {
		return this.ground + this.slope.x * (place.x - this.slope.atX) + this.slope.z * (place.z - this.slope.atZ)
	}

	centre() {
		this.centred.put(0, 0, 0)
		for (const part of this.weights) {
			this.centred.add(part.bone.point(this.line, 0, part.y * this.build.k, part.z * this.build.k), part.share)
		}
		this.centred.add(
			this.weapon.point(this.line, 0, this.build.weapon.balance, 0),
			this.build.weapon.mass / this.build.weight
		)
		return this.centred.scale(1 / this.mass)
	}

	// The solid parts, for touching.
	solid() {
		for (const part of this.trunkParts) {
			part.bone.point(part.solid.a, part.girth.a.x, part.girth.a.y, part.girth.a.z)
			part.bone.point(part.solid.b, part.girth.b.x, part.girth.b.y, part.girth.b.z)
		}
		this.head.point(this.headSolid.a, 0, 0.07 * this.build.k, 0.01 * this.build.k)
		this.head.point(this.headSolid.b, 0, 0.14 * this.build.k, 0.01 * this.build.k)
		for (const leg of this.legs) leg.touch()
		return this.solids
	}

	// Where a blow finds it: as thick as what is drawn there, never the coat.
	hurt() {
		this.solid()
		for (const part of this.trunkParts) part.hurt.set(part.solid.a, part.solid.b)
		this.head.point(this.headHurt.a, this.build.head0.x, this.build.head0.y, this.build.head0.z)
		this.head.point(this.headHurt.b, this.build.head1.x, this.build.head1.y, this.build.head1.z)
		for (const leg of this.legs) leg.wound()
		for (const arm of this.arms) arm.wound()
		Option.map(this.build.sheet, widths => {
			this.unfold(widths)
		})
		return this.hurts
	}

	// It is struck where the sheet is, not where the legs would be.
	private unfold(widths: readonly [number, number, number]) {
		Array.forEach(this.trunkParts, (part, nth) => {
			const wide = widths[nth] ?? 0
			part.bone.point(part.hurt.a, wide, 0.05, 0)
			part.bone.point(part.hurt.b, -wide, 0.05, 0)
		})
		for (const leg of this.legs) {
			this.hem(leg.hurtThigh, leg.side * 0.35)
			this.hem(leg.hurtShin, leg.side * 0.78)
		}
	}

	private hem(part: Part, wide: number) {
		this.pelvis.point(part.a, wide, -0.25, 0)
		this.pelvis.point(part.b, wide * 1.3, -1.02, 0)
	}

	keep(tape: Tape) {
		for (const bone of [this.pelvis, this.belly, this.chest, this.neck, this.head, this.weapon]) bone.keep(tape)
		for (const limb of [...this.arms, ...this.legs]) limb.keep(tape)
		tape.vec(this.palm)
		this.ground = tape.num(this.ground)
		this.lies = tape.flag({on: this.lies})
		this.slope.x = tape.num(this.slope.x)
		this.slope.z = tape.num(this.slope.z)
		this.slope.atX = tape.num(this.slope.atX)
		this.slope.atZ = tape.num(this.slope.atZ)
		if (tape.loads) this.updatePlane()
	}
}
