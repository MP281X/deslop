// The weapon: a weight on two arms. It is led, comes late, runs on, and pulls the body.
import {Array, Option, Predicate} from 'effect'

import type {Body} from './body.ts'
import {exactAtan2, exactCos, exactExp, exactSin} from './exact.ts'
import {clamp, larger, lerp, smaller} from './math.ts'
import type {Arm, Part} from './skeleton.ts'
import type {Solid} from './solid.ts'
import {Cut, Sunk, Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Nearest, Quat, UP, Vec} from './vector.ts'

const G = 9.81
const TWICE = [0, 1] as const
const THRICE = [0, 1, 2] as const
const FOUR = [0, 1, 2, 3] as const
const FIFTHS = [0, 1, 2, 3, 4] as const
// How thick the edge and the hands are for what stands there.
const THIN = 0.008
const HANDS = 0.045
const ROUNDS = Array.range(0, 13)

function approach(value: Vec, to: Vec, share: number) {
	value.put(value.x + (to.x - value.x) * share, value.y + (to.y - value.y) * share, value.z + (to.z - value.z) * share)
}

// How struck metal swings out.
function ring(time: number) {
	return exactSin(time * 215) * exactExp(-time * 17)
}

function overlaps(u: number, v: number, low: number, high: number) {
	return smaller(u, v) - 0.06 <= high && larger(u, v) + 0.06 >= low
}

export class Blade {
	dropped = false
	// Where the hands have it, and where they had it before the step.
	readonly held = new Vec()
	protected readonly heldBefore = new Vec()
	// Seen from between the shoulders.
	readonly grip = new Vec()
	readonly gripSpeed = new Vec()
	readonly root = new Vec()
	readonly spin = new Vec()
	readonly tip = new Vec()
	readonly tipSpeed = new Vec()
	readonly turn = new Quat()
	protected readonly turnBefore = new Quat()
	// Taken over by another move from where it really is.
	led = false

	private readonly a = new Vec()
	private arm = 0
	private readonly across = new Vec()
	private readonly b = new Vec()
	protected readonly body: Body
	private readonly cut = new Cut()
	private deep = 0
	private readonly elbow = new Vec()
	private readonly fallA = new Vec()
	private readonly fallB = new Vec()
	// The hand that holds nothing, from between the shoulders, and how fast it goes.
	private readonly freeAt = new Vec()
	private readonly freeSpeed = new Vec()
	private readonly front = new Vec()
	private left = 0
	private readonly line = new Vec()
	private readonly near = new Nearest()
	private readonly normal = new Vec()
	private readonly out = new Way()
	private readonly other = new Vec()
	readonly palms: readonly [Vec, Vec] = [new Vec(), new Vec()]
	private readonly pushed = new Vec()
	private readonly step = new Quat()
	private readonly sunk = new Sunk()
	private readonly turnedBack = new Quat()
	private readonly wish = new Vec()
	private readonly wishBefore = new Vec()
	private readonly wishSpeed = new Vec()
	private readonly wishSpin = new Vec()
	private readonly wishTurn = new Quat()
	private readonly wishTurnBefore = new Quat()
	private readonly wasA = new Vec()
	private readonly wasB = new Vec()
	private readonly wrist = new Vec()
	private readonly yoke = new Vec()
	private readonly yokeBefore = new Vec()
	private readonly yokeGain = new Vec()
	private readonly yokeSpeed = new Vec()
	private readonly yokeSpeedBefore = new Vec()

	constructor(body: Body) {
		this.body = body
	}

	// Whether it knows this blow, and nothing stands in its way.
	hasRoomFor(name: string) {
		return Predicate.isNotUndefined(this.body.kind.motions[name])
	}

	remember() {
		this.heldBefore.set(this.held)
		this.turnBefore.set(this.turn)
	}

	private get size() {
		return this.body.rig.build.weapon
	}

	private point() {
		return this.line.turned(this.turn, UP)
	}

	// Its two ends, from where the hands are.
	private measure() {
		this.tip.sum(this.held, this.line, this.size.to)
		this.root.sum(this.held, this.line, this.size.from)
		this.grip.difference(this.held, this.yokeBefore)
	}

	// On the hook's rope the left hand leaves the grip.
	private grasp(dt: number) {
		this.body.hook.hand()
		this.body.rig.hold(this.held, this.turn, dt)
	}

	private hold(dt: number) {
		this.body.rig.reach(this.held, this.line)
		this.grasp(dt)
	}

	private rotate(by: Vec) {
		this.turn.product(this.step.exp(by), this.turn)
	}

	// How fast the place between the shoulders goes, and how fast that changes.
	private carry(dt: number) {
		this.body.rig.chest.point(this.yoke, 0, this.body.rig.build.shoulderY, 0)
		if (this.body.first) this.yokeBefore.set(this.yoke)
		this.yokeSpeed.difference(this.yoke, this.yokeBefore).scale(1 / dt)
		this.yokeBefore.set(this.yoke)
		this.yokeGain.difference(this.yokeSpeed, this.yokeSpeedBefore).scale(1 / dt)
		if (this.body.first) this.yokeGain.put(0, 0, 0)
		this.yokeSpeedBefore.set(this.yokeSpeed)
		const gain = this.yokeGain.length()
		if (gain > 60) this.yokeGain.scale(60 / gain)
	}

	private wishFor() {
		this.wish
			.put(
				this.body.bearing.now.grip.x * this.body.k,
				this.body.bearing.now.grip.y * this.body.k,
				this.body.bearing.now.grip.z * this.body.k
			)
			.turn(this.body.bearing.sway)
			.turn(this.body.bearing.heading)
		this.wishTurn.product(this.body.bearing.sway, this.body.bearing.bladeTurn)
		this.wishTurn.product(this.body.bearing.heading, this.wishTurn)
		if (this.body.first) {
			this.grip.set(this.wish)
			this.wishBefore.set(this.wish)
			this.turn.set(this.wishTurn)
			this.wishTurnBefore.set(this.wishTurn)
		}
		if (this.led) {
			this.led = false
			this.wishBefore.set(this.wish)
			this.wishSpeed.set(this.gripSpeed)
			this.wishTurnBefore.set(this.wishTurn)
			this.wishSpin.set(this.spin)
		}
	}

	private get stiffness() {
		if (!this.body.act.on) return lerp(0.78, 0.56, clamp(this.body.bearing.carry))
		return this.body.act.t > this.body.act.def.slow ? this.body.act.def.late : this.body.act.def.stiff
	}

	private follow(dt: number) {
		const loose = this.body.act.on ? 0.5 : lerp(0.6, 1, clamp(this.body.bearing.carry))
		const late = 1 - exactExp(-dt * 83)
		const om = 27 * this.stiffness
		const ow = 24 * this.stiffness
		this.a.put(
			(this.wish.x - this.wishBefore.x) / dt,
			(this.wish.y - this.wishBefore.y) / dt,
			(this.wish.z - this.wishBefore.z) / dt
		)
		approach(this.wishSpeed, this.a, late)
		this.gripSpeed.put(
			this.gripSpeed.x +
				(om * om * (this.wish.x - this.grip.x) +
					2 * 0.85 * om * (this.wishSpeed.x * 0.9 - this.gripSpeed.x) -
					this.yokeGain.x * 0.42 * loose) *
					dt,
			this.gripSpeed.y +
				(om * om * (this.wish.y - this.grip.y) +
					2 * 0.85 * om * (this.wishSpeed.y * 0.9 - this.gripSpeed.y) -
					this.yokeGain.y * 0.42 * loose) *
					dt,
			this.gripSpeed.z +
				(om * om * (this.wish.z - this.grip.z) +
					2 * 0.85 * om * (this.wishSpeed.z * 0.9 - this.gripSpeed.z) -
					this.yokeGain.z * 0.42 * loose) *
					dt
		)
		this.grip.add(this.gripSpeed, dt)
		this.wishBefore.set(this.wish)
		this.a.log(this.step.product(this.wishTurn, this.turnedBack.inverse(this.wishTurnBefore)))
		this.wishTurnBefore.set(this.wishTurn)
		this.a.put(this.a.x / dt, this.a.y / dt, this.a.z / dt)
		approach(this.wishSpin, this.a, late)
		this.a.log(this.step.product(this.wishTurn, this.turnedBack.inverse(this.turn)))
		this.point()
		this.spin.put(
			this.spin.x + (ow * ow * this.a.x + 2 * 0.74 * ow * (this.wishSpin.x * 0.9 - this.spin.x)) * dt,
			this.spin.y + (ow * ow * this.a.y + 2 * 0.74 * ow * (this.wishSpin.y * 0.9 - this.spin.y)) * dt,
			this.spin.z + (ow * ow * this.a.z + 2 * 0.74 * ow * (this.wishSpin.z * 0.9 - this.spin.z)) * dt
		)
		this.a.scaled(this.spin, dt)
		if (this.body.act.ring !== 0) {
			const by = (ring(this.body.act.t) - ring(larger(0, this.body.act.t - dt))) * 0.15 * this.body.act.ring
			this.a.add(this.across.put(this.line.z, 0, -this.line.x).unit(), by)
		}
		this.rotate(this.a)
		this.turn.unit()
	}

	private lift() {
		if (this.body.rig.lies) this.held.y = larger(this.held.y, 0.1 * this.body.k + this.body.rig.low(this.held))
	}

	wield(dt: number) {
		this.carry(dt)
		this.wishFor()
		this.follow(dt)
		// Placed away from the own body and off the ground, within reach.
		this.held.sum(this.yoke, this.grip)
		this.body.feet.stand(dt)
		this.body.rig.lies = this.body.act.def.lying
		if (this.size.one) this.balanceHand(dt)
		this.lift()
		this.clear(dt)
		this.lift()
		if (!(this.body.act.def.power > 0 && this.body.act.t >= this.body.act.def.bite[0] && this.tipSpeed.length() > 6)) {
			this.fence()
		}
		this.point()
		this.hold(dt)
		if (!this.body.first) {
			for (const _ of THRICE) {
				if (!this.inside(dt)) break
				this.hold(0)
			}
		}
		if (this.size.claw) this.clawUp()
		this.grip.difference(this.held, this.yokeBefore)
		this.pull(dt)
	}

	// A claw lies as the hand does, and stays above the ground with it.
	private clawUp() {
		const margin = 0.025 / this.body.rig.normal.y
		for (const _ of THRICE) {
			const tip = this.body.rig.weapon.point(this.a, 0, this.size.to, 0)
			const low = this.body.rig.lies ? this.body.rig.low(tip) : this.body.ground.under(tip.x, tip.z)
			if (low + margin <= tip.y) return
			this.held.y += low + margin - tip.y
			this.hold(0)
		}
	}

	// The hand that holds nothing: a light weight on the arm, led like the grip, kept out of the trunk and off the ground.
	private balanceHand(dt: number) {
		const rig = this.body.rig
		const palm: Vec = rig.palm
		const [left] = rig.arms
		palm.scaled(this.body.bearing.now.palm, this.body.k).turn(this.body.bearing.sway).turn(this.body.bearing.heading)
		if (this.body.first) {
			this.freeAt.set(palm)
			this.freeSpeed.put(0, 0, 0)
		}
		const stiff = this.body.act.on ? 20 : 13
		this.freeSpeed.put(
			this.freeSpeed.x +
				(stiff * stiff * (palm.x - this.freeAt.x) - 1.5 * stiff * this.freeSpeed.x - this.yokeSpeed.x * 1.2) * dt,
			this.freeSpeed.y +
				(stiff * stiff * (palm.y - this.freeAt.y) - 1.5 * stiff * this.freeSpeed.y - this.yokeSpeed.y * 1.2) * dt,
			this.freeSpeed.z +
				(stiff * stiff * (palm.z - this.freeAt.z) - 1.5 * stiff * this.freeSpeed.z - this.yokeSpeed.z * 1.2) * dt
		)
		this.freeAt.add(this.freeSpeed, dt)
		palm.sum(this.yoke, this.freeAt)
		rig.chest.point(this.a, rig.build.shoulder, rig.build.shoulderY, 0)
		const far = (rig.build.arm + rig.build.fore) * 0.95 + rig.build.hand * 0.7
		const distance = palm.distance(this.a)
		if (distance > far) palm.between(this.a, palm, far / distance)
		this.body.leadHand(palm, this.a, dt)
		rig.solid()
		for (const part of rig.upper) if (part !== rig.core[3]) this.palmOff(palm, part)
		const low = rig.lies
			? rig.low(palm) + 0.09 * this.body.k
			: this.body.ground.under(palm.x, palm.z) + 0.08 * this.body.k
		palm.y = larger(palm.y, low)
		left.grip.set(palm)
		left.stretch(larger(1, palm.distance(this.a) / far))
		this.b.difference(palm, this.yoke)
		if (this.body.leads) {
			this.freeSpeed.put(
				clamp((this.b.x - this.freeAt.x) / dt + this.freeSpeed.x, -4, 4),
				clamp((this.b.y - this.freeAt.y) / dt + this.freeSpeed.y, -4, 4),
				clamp((this.b.z - this.freeAt.z) / dt + this.freeSpeed.z, -4, 4)
			)
		}
		this.freeAt.set(this.b)
	}

	private palmOff(palm: Vec, part: Part) {
		const margin = part.radius + 0.07 * this.body.k
		for (const _ of TWICE) {
			this.b.put(palm.x, palm.y + 0.001, palm.z)
			const distance = this.near.between(palm, this.b, part.a, part.b)
			if (distance >= margin) return
			this.normal.difference(palm, this.other.between(part.a, part.b, this.near.other))
			this.normal.y *= 0.4
			palm.add(this.normal.unit(), margin - distance)
		}
	}

	// What the weight does to who holds it.
	private pull(dt: number) {
		if (this.size.claw) this.line.turned(this.body.rig.weapon.turn, UP)
		this.a.sum(this.held, this.line, this.size.to)
		if (this.body.first) this.tip.set(this.a)
		this.b.difference(this.a, this.tip).scale(1 / dt)
		const gain = this.normal
			.difference(this.b, this.tipSpeed)
			.scale(this.body.first ? 0 : (1 - exactExp(-dt * 96)) / dt)
		const length = gain.length()
		if (length > 260) gain.scale(260 / length)
		this.tipSpeed.set(this.b)
		this.tip.set(this.a)
		this.root.sum(this.held, this.line, this.size.from)
		const share = -this.size.mass / this.body.rig.build.weight
		const c = exactCos(this.body.yaw)
		const s = exactSin(this.body.yaw)
		const x = (gain.x * c - gain.z * s) * share
		const z = (gain.x * s + gain.z * c) * share
		this.body.bearing.kicks.place.x += x * dt
		this.body.bearing.kicks.place.z += z * dt
		this.body.bearing.kicks.place.y += gain.y * share * dt * 0.6
		this.b.difference(this.held, this.yokeBefore)
		const twist = (this.b.z * gain.x - this.b.x * gain.z) * share
		this.body.bearing.kicks.chest.x += twist * dt * 2.2
		this.body.bearing.kicks.hips.x += twist * dt * 0.7
		this.body.bearing.kicks.chest.y += z * dt * 1.2
		this.body.bearing.kicks.chest.z -= x * dt * 1.2
		this.body.bearing.balance(this.body.rig.centre())
	}

	// The blade stands as deep as it bit when the picture stops; the move goes on from there.
	private back(share: number) {
		this.held.between(this.heldBefore, this.held, share)
		this.turn.blend(this.turnBefore, this.turn, share)
		this.settle()
	}

	protected settle() {
		this.point()
		this.hold(0)
		this.measure()
	}

	bite(share: number, dt: number) {
		if (share >= 1) return
		this.back(share)
		if (this.body.act.on) this.body.act.t -= (1 - share) * dt
	}

	// It met something hard on its way: it stands there, and springs back.
	halt(share: number, name: string) {
		this.back(share)
		const side: number = this.spin.y
		const power = smaller(1, this.spin.length() / 45)
		const ahead =
			(this.body.velocity.x * exactSin(this.body.yaw) + this.body.velocity.z * exactCos(this.body.yaw)) * 0.1
		this.spin.scale(-0.05)
		this.gripSpeed.scale(0)
		this.tipSpeed.put(0, 0, 0)
		this.body.bearing.still()
		this.body.start(name, {from: this.body.act.name})
		this.body.act.ring = power
		// Blade and hands stand; the weight behind them still comes on, into the arms.
		this.body.bearing.kicks.chest.y += 1.5 * power
		this.body.bearing.kicks.place.z += clamp(ahead, 0, 0.5)
		this.body.bearing.kicks.chest.x += clamp(side * 0.03, -1.2, 1.2)
		this.body.bearing.kicks.head.y += 1.4 * power
		this.body.velocity.scale(0.06)
		this.body.gain.put(0, 0, 0)
	}

	private lay() {
		this.point()
		this.body.rig.weapon.at.set(this.held)
		this.body.rig.weapon.turn.set(this.turn)
		this.tip.sum(this.held, this.line, this.size.to)
		this.root.sum(this.held, this.line, this.size.from)
	}

	private letGo() {
		this.dropped = true
		this.body.rig.arms[0].stretch(1)
		for (const arm of this.body.rig.arms) this.palms[arm.side === 1 ? 0 : 1].set(arm.grip)
		const c = exactCos(this.body.yaw)
		const s = exactSin(this.body.yaw)
		this.normal.cross(this.spin, this.line)
		this.fallA.put(
			clamp(this.body.velocity.x + this.normal.x * this.size.end, -2, 2) +
				(this.body.act.def.lob[0] * c + this.body.act.def.lob[1] * s),
			clamp(this.body.velocity.y + this.normal.y * this.size.end, -2, 2),
			clamp(this.body.velocity.z + this.normal.z * this.size.end, -2, 2) +
				(this.body.act.def.lob[1] * c - this.body.act.def.lob[0] * s)
		)
		this.fallB.put(
			clamp(this.body.velocity.x + this.normal.x * this.size.to, -3, 3) +
				(this.body.act.def.lob[2] * c + this.body.act.def.lob[3] * s),
			clamp(this.body.velocity.y + this.normal.y * this.size.to, -3, 3),
			clamp(this.body.velocity.z + this.normal.z * this.size.to, -3, 3) +
				(this.body.act.def.lob[3] * c - this.body.act.def.lob[2] * s)
		)
	}

	private low(place: Vec) {
		return this.body.rig.low(place) + (0.035 * this.body.k) / this.body.rig.normal.y
	}

	// Dead hands open: the weapon falls beside him, on its own two ends, and the arms go to the ground.
	drop(dt: number) {
		this.body.rig.chest.point(this.yoke, 0, this.body.rig.build.shoulderY, 0)
		this.yokeBefore.set(this.yoke)
		if (!this.size.claw) this.dropWeapon(dt)
		else if (!this.dropped) this.letGo()
		this.gripSpeed.put(0, 0, 0)
		this.spin.put(0, 0, 0)
		this.body.feet.stand(dt)
		this.openHands(dt)
	}

	private dropWeapon(dt: number) {
		this.point()
		if (!this.dropped) this.letGo()
		this.a.sum(this.held, this.line, this.size.end)
		this.b.sum(this.held, this.line, this.size.to)
		this.fallA.y -= G * dt
		this.fallB.y -= G * dt
		this.wasA.set(this.a)
		this.wasB.set(this.b)
		this.a.add(this.fallA, dt)
		this.b.add(this.fallB, dt)
		this.body.rig.solid()
		for (const _ of FOUR) this.restOn()
		this.land(this.a, this.wasA, this.fallA, dt)
		this.land(this.b, this.wasB, this.fallB, dt)
		this.roll(dt)
		this.held.sum(this.a, this.line, -this.size.end)
	}

	// Off the body, as long as it is, and not under the ground.
	private restOn() {
		for (const part of this.body.rig.solids) {
			const margin = part.radius + 0.05
			const distance = this.near.between(this.a, this.b, part.a, part.b)
			if (distance < margin) this.pushOff(part, margin - distance)
		}
		this.line.difference(this.b, this.a)
		const length = this.line.length()
		const by = (length - (this.size.to - this.size.end)) / length / 2
		this.a.add(this.line, by)
		this.b.add(this.line, -by)
		this.a.y = larger(this.a.y, this.low(this.a))
		this.b.y = larger(this.b.y, this.low(this.b))
	}

	private pushOff(part: Part, deep: number) {
		this.normal.between(this.a, this.b, this.near.along)
		this.other.between(part.a, part.b, this.near.other)
		this.normal.difference(this.normal, this.other)
		this.normal.y *= 0.3
		this.normal.unit()
		this.a.add(this.normal, deep * (1.2 - this.near.along))
		this.b.add(this.normal, deep * (0.2 + this.near.along))
	}

	private land(end: Vec, was: Vec, speed: Vec, dt: number) {
		const before: number = speed.y
		speed.put((end.x - was.x) / dt, (end.y - was.y) / dt, (end.z - was.z) / dt)
		if (end.y > this.low(end) + 1e-4) return
		const share = exactExp(-dt * 13)
		speed.put(speed.x * share, before < -1.2 ? -before * 0.16 : speed.y, speed.z * share)
	}

	// It turns with its line, and rolls over onto its flat side.
	private roll(dt: number) {
		this.line.difference(this.b, this.a).unit()
		this.normal.turned(this.turn, UP)
		this.across.cross(this.normal, this.line)
		const s = this.across.length()
		if (s > 1e-6) this.rotate(this.across.scale(exactAtan2(s, this.normal.dot(this.line)) / s))
		if (this.a.y < 0.2 + this.body.rig.low(this.a) || this.b.y < 0.2 + this.body.rig.low(this.b)) {
			this.normal.put(1, 0, 0).turn(this.turn)
			const sign = this.normal.dot(this.body.rig.normal) < 0 ? -1 : 1
			this.across.scaled(this.body.rig.normal, sign)
			this.across.add(this.line, -this.across.dot(this.line)).unit()
			this.normal.cross(this.normal, this.across)
			this.rotate(this.across.scaled(this.line, this.normal.dot(this.line) * (1 - exactExp(-dt * 9))))
		}
		this.turn.unit()
	}

	private openHands(dt: number) {
		const size = this.body.rig.build
		this.body.rig.lies = true
		this.body.rig.root()
		const far = (size.arm + size.fore) * 0.96 + size.hand * 0.7
		const clearance = (0.13 * this.body.k) / this.body.rig.normal.y
		for (const arm of this.body.rig.arms) {
			const palm = this.palms[arm.side === 1 ? 0 : 1]
			const [x, y, z] = this.body.act.def.hands[arm.side === 1 ? 0 : 1]
			this.body.rig.chest.point(this.a, arm.side * x * this.body.k, y * this.body.k, z * this.body.k)
			this.a.y = smaller(this.a.y, clearance + this.body.rig.low(this.a))
			palm.between(palm, this.a, 1 - exactExp(-dt * 9))
			const distance = palm.distance(arm.origin)
			if (distance > far) palm.between(arm.origin, palm, far / distance)
			palm.y = larger(palm.y, clearance + this.body.rig.low(palm))
			arm.grip.set(palm)
			arm.reachOut()
		}
		if (this.size.claw) this.held.set(this.body.rig.arms[1].grip)
		this.grasp(dt)
		if (this.size.claw) {
			this.turn.set(this.body.rig.weapon.turn)
			this.clawUp()
			this.turn.set(this.body.rig.weapon.turn)
		}
		this.grip.difference(this.held, this.yokeBefore)
		this.lay()
		this.tipSpeed.put(0, 0, 0)
	}

	// An arm still in the trunk takes the grip out with it, in the same picture.
	private inside(dt: number) {
		const met = {any: false}
		for (const arm of this.body.rig.holders) {
			for (const part of this.body.rig.core) if (this.armOut(arm, part, dt)) met.any = true
		}
		return met.any
	}

	private armOut(arm: Arm, part: Part, dt: number) {
		const trunk = part !== this.body.rig.core[3]
		const inCage = part === this.body.rig.core[2] && Option.isSome(this.body.rig.build.cage) && !this.size.claw
		const wide = part.radius * 0.95
		const fore = this.outOf(part, arm.fore.at, arm.hand.at, {dt, margin: wide + 0.035 * this.body.k, trunk})
		if (!trunk || inCage) return fore
		return this.outOf(part, arm.upper.at, arm.fore.at, {dt, margin: wide + 0.04 * this.body.k, trunk}) || fore
	}

	private outOf(
		part: Part,
		from: Vec,
		to: Vec,
		how: {readonly dt: number; readonly margin: number; readonly trunk: boolean}
	) {
		const distance = this.near.between(from, to, part.a, part.b)
		if (distance >= how.margin) return false
		this.normal.between(from, to, this.near.along)
		this.other.between(part.a, part.b, this.near.other)
		this.normal.difference(this.normal, this.other)
		if (how.trunk) {
			this.normal.y *= 0.4
			const front = this.ahead()
			const least = 0.3 * this.normal.length()
			const along = this.normal.dot(front)
			if (along < least) this.normal.add(front, least - along)
		}
		this.normal.unit()
		this.held.add(this.normal, smaller(how.margin - distance, 3 * how.dt))
		return true
	}

	private ahead() {
		return this.front.put(exactSin(this.body.yaw), 0, exactCos(this.body.yaw))
	}

	// Neither hands nor blade go into what stands there: they are led round it, like the ground leads the point.
	fence() {
		if (Array.isReadonlyArrayEmpty(this.body.contact.close)) return false
		this.point()
		for (const round of ROUNDS) if (!this.leadOut(round)) return round > 0
		return true
	}

	private leadOut(round: number) {
		const led = {any: false}
		for (const solid of this.body.contact.close) {
			if (!solid.prop && this.reaches(solid) && this.leadRound(solid, round)) led.any = true
		}
		return led.any
	}

	private reaches(solid: Solid) {
		const long = this.size.to + 0.015
		return (
			overlaps(this.held.x + this.line.x * this.size.end, this.held.x + this.line.x * long, solid.x0, solid.x1) &&
			overlaps(this.held.y + this.line.y * this.size.end, this.held.y + this.line.y * long, solid.y0, solid.y1) &&
			overlaps(this.held.z + this.line.z * this.size.end, this.held.z + this.line.z * long, solid.z0, solid.z1)
		)
	}

	private leadRound(solid: Solid, round: number) {
		const hands = this.handsOut(solid, round)
		this.a.sum(this.held, this.line, this.size.end)
		this.b.sum(this.held, this.line, this.size.to + 0.015)
		if (!this.cut.through(solid, this.a, this.b, THIN)) return hands
		const length = this.size.to + 0.015 - this.size.end
		// A corner lets it out neither way: the point is drawn back along the blade.
		if (round > 8 && this.cut.from > 0.3) this.held.add(this.line, -smaller(0.08, (1 - this.cut.from) * length + 0.01))
		else this.edgeOut(solid, round, length)
		return true
	}

	private handsOut(solid: Solid, round: number) {
		const led = {any: false}
		for (const nth of THRICE) if (this.handOut(solid, nth, round)) led.any = true
		return led.any
	}

	private handOut(solid: Solid, nth: number, round: number) {
		const at = nth === 0 ? this.size.end : (nth - 1.5) * this.size.gap
		const x = this.held.x + this.line.x * at
		const z = this.held.z + this.line.z * at
		if (solid.gap(x, this.held.y + this.line.y * at, z, this.out).d >= HANDS) return false
		if (round > 5) solid.exit(x, z, this.body.place, this.out)
		const by = HANDS - this.out.d + 0.002
		this.held.x += this.out.x * by
		this.held.y += this.out.y * by
		this.held.z += this.out.z * by
		return true
	}

	// The deepest place of the part that is inside, and its shortest way out.
	private edgeOut(solid: Solid, round: number, length: number) {
		if (round < 6) {
			this.sunk.measure(solid, this.a, this.b)
			this.deepen(larger(0, this.sunk.depth + 0.012), this.size.end + this.sunk.share * length)
			this.normal.set(this.sunk.normal)
		} else {
			this.probe(solid, length)
		}
		const deep = this.deep === 0 ? 0.003 : this.deep
		const far = Math.abs(this.arm)
		const share = round < 8 ? clamp(0.95 - far / 1.1, 0.1, 1) : 0.6
		this.held.x += this.normal.x * deep * share
		this.held.y += this.normal.y * deep * share
		this.held.z += this.normal.z * deep * share
		if (far > 0.2 && round < 12) this.swingOut(deep, share)
	}

	private deepen(deep: number, arm: number) {
		this.deep = deep
		this.arm = arm
	}

	private probe(solid: Solid, length: number) {
		this.deepen(0, 0)
		this.normal.put(0, 0, 0)
		for (const nth of FIFTHS) {
			const share = this.cut.from + ((this.cut.to - this.cut.from) * nth) / 4
			solid.exit(
				this.a.x + (this.b.x - this.a.x) * share,
				this.a.z + (this.b.z - this.a.z) * share,
				this.body.place,
				this.out
			)
			if (0.012 - this.out.d > this.deep) {
				this.deepen(0.012 - this.out.d, this.size.end + share * length)
				this.normal.put(this.out.x, this.out.y, this.out.z)
			}
		}
	}

	private swingOut(deep: number, share: number) {
		this.across.cross(this.line, this.normal)
		const s = this.across.length()
		if (s <= 0.05) return
		this.across.scale(1 / s)
		const side = Math.sign(this.arm)
		const by = smaller(0.4, (deep * (1 - share * 0.8)) / Math.abs(this.arm) / larger(s, 0.35)) * side
		const into = this.spin.dot(this.across) * side
		if (into < 0) this.spin.add(this.across, -into * side)
		this.rotate(this.across.scale(by))
		this.turn.unit()
		this.point()
	}

	// The last word of a step: nothing of the weapon is left in a wall.
	free() {
		if (this.dropped) {
			this.fence()
			this.lay()
			return
		}
		if (!this.fence()) return
		if (this.fence()) this.fence()
		this.point()
		this.body.rig.grasp(this.held, this.line)
		this.grasp(0)
		this.measure()
	}

	// Where along it the weapon begins that must not go through its own body.
	private get sharp() {
		return this.size.claw ? 0.1 : this.size.from
	}

	// Kept off the own body: a push that grows with nearness, then a wall.
	private clear(dt: number) {
		this.body.rig.solid()
		this.point()
		this.a.sum(this.held, this.line, this.sharp)
		this.b.sum(this.held, this.line, this.size.to)
		for (const part of this.body.rig.solids) this.shy(part, dt)
		this.a.sum(this.held, this.line, this.size.end)
		this.b.sum(this.held, this.line, this.size.from)
		for (const part of this.body.rig.trunkSolids) this.fistsOff(part, dt)
		if (!this.body.first) this.foresOff(dt)
		this.left = 0.13
		for (const _ of FOUR) {
			if (this.left <= 0) return
			if (!this.wallOff(dt)) return
		}
	}

	private shy(part: Part, dt: number) {
		const [, far] = this.body.rig.legs
		const near = part === far.solidShin || part === far.solidThigh ? 0.28 : 0.16
		const soft = this.size.claw ? 0.05 : near
		const margin = part.radius + 0.05 + soft
		const distance = this.from(part)
		if (distance >= margin) return
		this.normal.add(this.line, -this.normal.dot(this.line)).unit()
		const push = (margin - distance) / soft
		this.across.cross(this.line, this.normal)
		this.spin.add(this.across, push * push * 420 * dt)
		this.gripSpeed.add(this.normal, push * push * 14 * dt)
		const into = this.spin.dot(this.across)
		if (into < 0) this.spin.add(this.across, -into * smaller(1, push * 22 * dt))
	}

	// How far the line between `a` and `b` is from a part; `normal` leads from the part to it.
	private from(part: Part) {
		const distance = this.near.between(this.a, this.b, part.a, part.b)
		this.normal.between(this.a, this.b, this.near.along)
		this.normal.difference(this.normal, this.other.between(part.a, part.b, this.near.other))
		return distance
	}

	// The fists stay clear of the trunk.
	private fistsOff(part: Part, dt: number) {
		const by = part.radius + 0.125 - this.from(part)
		if (by <= 0) return
		this.normal.y *= 0.3
		this.normal.unit()
		this.held.add(this.normal, by * 0.5)
		this.gripSpeed.add(this.normal, by * 160 * dt)
	}

	// Nor do the forearms pass through it, seen where they will be.
	private foresOff(dt: number) {
		this.pushed.put(0, 0, 0)
		for (const _ of TWICE) {
			for (const arm of this.body.rig.holders) {
				for (const part of this.body.rig.core) {
					this.elbow.sum(arm.fore.at, this.yokeSpeedBefore, dt).add(this.pushed, 0.5)
					this.wrist.sum(arm.hand.at, this.yokeSpeedBefore, dt).add(this.pushed)
					this.foreOff(part, dt)
				}
			}
		}
	}

	private foreOff(part: Part, dt: number) {
		const margin = part.radius + 0.055 * this.body.k
		const distance = this.near.between(this.elbow, this.wrist, part.a, part.b)
		if (distance >= margin) return
		this.normal.between(this.elbow, this.wrist, this.near.along)
		this.normal.difference(this.normal, this.other.between(part.a, part.b, this.near.other))
		if (part !== this.body.rig.core[3]) {
			this.normal.y *= 0.4
			const front = this.ahead()
			const along = this.normal.dot(front)
			if (along < 0) this.normal.add(front, -along + 0.02)
		}
		this.normal.unit()
		const by = smaller(margin - distance, 4 * dt)
		this.held.add(this.normal, by)
		this.pushed.add(this.normal, by)
		const into = this.gripSpeed.dot(this.normal)
		if (into < 0) this.gripSpeed.add(this.normal, -into * 0.8)
	}

	private wallOff(dt: number) {
		this.point()
		this.a.sum(this.held, this.line, this.sharp)
		this.b.sum(this.held, this.line, this.size.to)
		const met = {any: false}
		for (const part of this.body.rig.solids) if (this.partOff(part, dt)) met.any = true
		this.point()
		const x = this.held.x + this.line.x * this.size.to
		const z = this.held.z + this.line.z * this.size.to
		const low = this.body.act.def.skim.high > 0 ? this.body.ground.beneath(x, z) : this.body.ground.under(x, z)
		const y = this.held.y + this.line.y * this.size.to - low
		if (y >= 0.035) return met.any
		const need = (0.035 - y) / this.size.to
		this.across.cross(this.line, UP)
		const length = larger(0.2, this.across.dot(this.across))
		this.spin.add(this.across, (need / length / dt) * 0.5)
		this.rotate(this.across.scale(need / length))
		return true
	}

	private partOff(part: Part, dt: number) {
		const margin = part.radius + 0.03
		const distance = this.from(part)
		if (distance >= margin) return false
		const arm = larger(0.35, this.size.from + this.near.along * (this.size.to - this.size.from))
		this.normal.add(this.line, -this.normal.dot(this.line)).unit()
		const push = smaller(this.left, ((margin - distance) / arm) * 0.7)
		this.left -= push
		this.across.cross(this.line, this.normal)
		this.spin.add(this.across, (push / dt) * 0.5)
		this.rotate(this.across.scale(push))
		this.held.add(this.normal, (margin - distance) * clamp(1.05 - arm / 0.9, 0.15, 0.7))
		return true
	}

	shove(by: Vec) {
		this.tip.add(by)
		this.root.add(by)
		this.yokeBefore.add(by)
		this.held.add(by)
		this.body.rig.palm.add(by)
	}

	places() {
		return [this.tip, this.root, this.yokeBefore, this.held, this.body.rig.palm]
	}

	keep(tape: Tape) {
		this.dropped = tape.flag({on: this.dropped})
		this.led = tape.flag({on: this.led})
		for (const place of [
			this.held,
			this.heldBefore,
			this.freeAt,
			this.freeSpeed,
			this.grip,
			this.gripSpeed,
			this.root,
			this.spin,
			this.tip,
			this.tipSpeed,
			this.fallA,
			this.fallB,
			this.wishBefore,
			this.wishSpeed,
			this.wishSpin,
			this.yokeBefore,
			this.yokeSpeedBefore,
			...this.palms
		]) {
			tape.vec(place)
		}
		tape.quat(this.turn)
		tape.quat(this.turnBefore)
		tape.quat(this.wishTurnBefore)
	}
}
