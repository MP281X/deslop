// The skeleton, and how a body is put together from a pelvis, a chest, a weapon and two feet. Metres; +x is the body's
// left, +z its front. Bones start at the near joint and -y runs to the far one, all unturned with hanging arms.
import {Array, Function, Number, Option} from 'effect'

import type {Build, Girth} from './builds.ts'
import {exactAcos, exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp, larger, smaller, smooth, wrap} from './math.ts'
import type {Tape} from './tape.ts'
import {FRONT, Nearest, Quat, UP, Vec} from './vector.ts'

const FOLLOWS = [0, 1, 2, 3, 4] as const
const REACHES = [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 1, 1] as const
const ARM_WEIGHTS = [
	{bone: 'upper', share: 0.028, y: -0.13, z: 0},
	{bone: 'fore', share: 0.016, y: -0.12, z: 0},
	{bone: 'hand', share: 0.006, y: -0.08, z: 0}
] as const
const LEG_WEIGHTS = [
	{bone: 'thigh', share: 0.1, y: -0.2, z: 0},
	{bone: 'shin', share: 0.0465, y: -0.19, z: 0},
	{bone: 'foot', share: 0.0145, y: -0.05, z: 0.05}
] as const

// In boot space the shin can lean up to 40 degrees towards the toe.
const FLEX = (40 * Math.PI) / 180
const FLEX_PLANE = new Vec(0, exactSin(FLEX), -exactCos(FLEX))

export class Bone {
	readonly at = new Vec()
	readonly turn = new Quat()

	point(out: Vec, x: number, y: number, z: number) {
		return out.put(x, y, z).turn(this.turn).add(this.at)
	}

	// A place of its own, in the world.
	lead(out: Vec, place: Vec) {
		return out.turned(this.turn, place).add(this.at)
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

	// To the weapon. Without time the elbow is only corrected, and the wrist stays as it was.
	hold(rig: Rig, along: Vec, turn: Quat, dt: number) {
		const chest: Quat = rig.chest.turn
		// An empty hand hangs with its back outwards.
		const blade = this.build.weapon.one && this.side === 1 ? this.back.put(1, 0, 0).turn(chest) : along
		const line = this.line.difference(this.grip, this.shoulder)
		const distance = this.aim(chest, line)
		this.axis.set(line).unit()
		if (dt > 0) this.yield(rig, dt)
		this.wish.spin(this.axis, this.swing)
		if (dt === 0 && this.holds) {
			this.stay(chest)
		} else {
			this.fore.at.sum(this.shoulder, line, 0.5).add(this.wish, 0.2)
			this.hand.at.sum(this.grip, line, -this.build.hand / distance)
			this.follow(chest, blade)
			this.close(chest, blade, dt)
		}
		this.hand.at.sum(this.grip, this.lower, -this.build.hand)
		this.fold(rig, dt)
		this.upper.at.set(this.shoulder)
		this.shape(this.claws ? this.back.put(0, 0, 1).turn(turn) : blade, dt)
	}

	// The elbow hangs out and down, and swings forward when the hand goes over the head. Its side turns along with the arm,
	// from reaching ahead to where it points, so it never flips.
	private aim(chest: Quat, line: Vec) {
		const inner = this.inner.unturned(chest, line)
		const distance = inner.length()
		const x = inner.x / distance
		const y = inner.y / distance
		const ox = this.side * 0.62
		const lean = ox * x + -0.78 * y
		const share = lean / larger(1 + inner.z / distance, 0.08)
		this.wish.put(ox - x * share, -0.78 - y * share, -lean).turn(chest)
		return distance
	}

	// The elbow goes to its side of the line from shoulder to hand, and neither of them into the ground he lies on.
	private fold(rig: Rig, dt: number) {
		const s = this.build
		if (rig.lies) {
			const lacks = larger(0.06 * s.k, s.radii.fore * 0.7) - rig.above(this.hand.at)
			if (lacks > 0) this.hand.at.add(rig.normal, lacks)
		}
		this.elbow.bend(this.wish)
		this.elbow.forget()
		if (s.weapon.one) this.comeRound(rig.chest.turn, dt)
		if (!rig.lies) return
		this.elbow.lay(this.wish, rig.plane + larger(0.085 * s.k, s.radii.fore), rig.normal)
		if (!s.weapon.one || !this.bendDirection()) return
		this.wish.set(this.inner)
		this.out.unturned(rig.chest.turn, this.inner)
	}

	private bendDirection() {
		this.line.difference(this.hand.at, this.shoulder).unit()
		const now = this.inner.difference(this.fore.at, this.shoulder)
		now.add(this.line, -now.dot(this.line))
		if (now.length() < 0.01) return false
		now.unit()
		return true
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
		this.slowFist()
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
			this.turnFist(chest, blade, dt)
		} else {
			this.fist.set(this.inner)
			this.fistSpeed.put(0, 0, 0)
			this.holds = true
		}
		this.lower.turned(chest, this.fist)
	}

	private turnFist(chest: Quat, blade: Vec, dt: number) {
		this.line.cross(this.fist, this.inner)
		const length = this.line.length()
		const angle = exactAtan2(length, this.fist.dot(this.inner))
		if (angle <= 2.5) this.line.scale(1 / (length === 0 ? 1 : length))
		else if (this.line.unturned(chest, blade).dot(this.fistSpeed) < 0) this.line.scale(-1)
		this.fistSpeed.put(
			this.fistSpeed.x + (62 * 62 * angle * this.line.x - 2 * 62 * this.fistSpeed.x) * dt,
			this.fistSpeed.y + (62 * 62 * angle * this.line.y - 2 * 62 * this.fistSpeed.y) * dt,
			this.fistSpeed.z + (62 * 62 * angle * this.line.z - 2 * 62 * this.fistSpeed.z) * dt
		)
		const speed = this.slowFist()
		this.line.put(this.fistSpeed.x / speed, this.fistSpeed.y / speed, this.fistSpeed.z / speed)
		this.fist.spin(this.line, speed * dt).unit()
	}

	private slowFist() {
		const length = this.fistSpeed.length()
		const wanted = length === 0 ? 1e-9 : length
		const speed = smaller(wanted, 38)
		this.fistSpeed.scale(speed / wanted)
		return speed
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
		for (const bone of [this.upper, this.fore, this.hand]) bone.keep(tape)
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

// How a foot stands, and which way its knee points.
export type Stance = {
	readonly ankle: Vec
	readonly down: boolean
	readonly knee: number
	readonly toe: number
	readonly turn: Quat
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
	stand(rig: Rig, stance: Stance) {
		const s = this.build
		const hip = rig.pelvis.point(this.thigh.at, this.side * s.hip, s.hipY, 0)
		this.foot.at.set(stance.ankle)
		this.line.difference(stance.ankle, hip)
		const distance = this.line.length()
		const most = (s.thigh + s.shin) * 0.9985
		if (distance > most) this.foot.at.sum(hip, this.line, most / distance)
		this.point(rig.pelvis.turn, stance.knee)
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
		if (rig.lies) this.foot.turn.set(stance.turn)
		else this.turnFoot(stance.turn)
		this.foot.point(this.toe.at, 0, -s.ankle, s.ball)
		this.toe.turn.product(this.foot.turn, this.bend.exp(this.line.put(-stance.toe, 0, 0)))
	}

	// The knee's side turns along with the leg, by the smallest turn from hanging to where the leg points.
	private point(pelvis: Quat, knee: number) {
		this.second.unturned(pelvis, this.line).unit()
		const vx = -this.second.z
		const share = 1 / larger(1 - this.second.y, 0.05)
		this.wish.put(exactSin(knee), 0, exactCos(knee))
		this.cross.put(-this.second.x * this.wish.y, this.second.x * this.wish.x - vx * this.wish.z, vx * this.wish.y)
		this.across.put(-this.second.x * this.cross.y, this.second.x * this.cross.x - vx * this.cross.z, vx * this.cross.y)
		this.wish.add(this.cross).add(this.across, share).turn(pelvis)
	}

	// As the sole wants it, as far as an ankle goes. Allow heel lift about X without spending the same range on twist
	// about the shin or roll across the cuff. Quaternions use half angles.
	private turnFoot(sole: Quat) {
		const ankle = this.bend.product(this.bend.inverse(this.shin.turn), sole)
		const side = ankle.y * ankle.y + ankle.z * ankle.z
		if (side <= 0.18 ** 2 && Math.abs(ankle.x) <= 0.45) {
			this.foot.turn.set(sole)
			return
		}
		const k = side > 0.18 ** 2 ? 0.18 / Math.sqrt(side) : 1
		const x = clamp(ankle.x, -0.45, 0.45)
		const w = Math.sqrt(1 - x * x - side * k * k)
		ankle.put(x, ankle.y * k, ankle.z * k, ankle.w < 0 ? -w : w)
		this.foot.turn.product(this.shin.turn, ankle)
	}

	keep(tape: Tape) {
		for (const bone of [this.thigh, this.shin, this.foot, this.toe]) bone.keep(tape)
		this.knee.keep(tape)
	}
}

type Weight = {readonly bone: Bone; readonly share: number; readonly y: number; readonly z: number}

type CorePart = {readonly bone: Bone; readonly girth: Girth; readonly hurt: Part; readonly solid: Part}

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
	private readonly headPart: CorePart
	private readonly coreParts: readonly CorePart[]
	private readonly line = new Vec()
	private readonly localNormal = new Vec()
	private readonly mass: number
	private readonly trunkParts: readonly CorePart[]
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
			...Array.flatMap(['thigh', 'shin', 'foot', 'toe'] as const, bone => [near[bone], far[bone]]),
			this.weapon
		]
		const [hips, belly, ribs] = build.trunk
		const skull = {a: new Vec(0, 0.07 * build.k, 0.01 * build.k), b: new Vec(0, 0.14 * build.k, 0.01 * build.k)}
		this.trunkParts = [
			{bone: this.pelvis, girth: hips, hurt: new Part(build.radii.hips), solid: new Part(hips.radius)},
			{bone: this.belly, girth: belly, hurt: new Part(build.radii.belly), solid: new Part(belly.radius)},
			{bone: this.chest, girth: ribs, hurt: new Part(build.radii.ribs), solid: new Part(ribs.radius)}
		]
		this.headPart = {
			bone: this.head,
			girth: {...skull, radius: 0.115 * build.k},
			hurt: new Part(build.radii.head),
			solid: new Part(0.115 * build.k)
		}
		this.coreParts = [...this.trunkParts, this.headPart]
		this.trunkSolids = Array.map(this.trunkParts, part => part.solid)
		this.core = Array.map(this.coreParts, part => part.solid)
		this.upper = [...this.core, near.solidThigh, far.solidThigh]
		this.solids = [...this.upper, near.solidShin, far.solidShin]
		this.armHurts = [left.hurtUpper, right.hurtUpper, left.hurtFore, right.hurtFore]
		this.hurts = [
			...Array.map(this.coreParts, part => part.hurt),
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
			...Array.flatMap(ARM_WEIGHTS, one => Array.map(this.arms, arm => ({...one, bone: arm[one.bone]}))),
			...Array.flatMap(LEG_WEIGHTS, one => Array.map(this.legs, leg => ({...one, bone: leg[one.bone]})))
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
				const at = this.chest.lead(this.line, cage.at)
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
		for (const part of this.coreParts) {
			for (const end of [part.girth.a, part.girth.b]) {
				best.pen = larger(best.pen, part.girth.radius - this.above(part.bone.lead(this.line, end)))
			}
		}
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
		for (const part of this.coreParts) {
			part.bone.lead(part.solid.a, part.girth.a)
			part.bone.lead(part.solid.b, part.girth.b)
		}
		for (const leg of this.legs) leg.touch()
		return this.solids
	}

	// Where a blow finds it: as thick as what is drawn there, never the coat. Its solid parts are known by then.
	hurt() {
		for (const part of this.trunkParts) part.hurt.set(part.solid.a, part.solid.b)
		this.head.lead(this.headPart.hurt.a, this.build.head0)
		this.head.lead(this.headPart.hurt.b, this.build.head1)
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
