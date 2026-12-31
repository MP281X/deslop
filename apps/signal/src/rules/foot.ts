// One foot: held by the ground, or thrown to where the body will need it.
import {Number, Option} from 'effect'

import {Plan} from './act.ts'
import type {Act} from './act.ts'
import type {Body} from './body.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactPow, exactSin} from './exact.ts'
import type {Feet} from './feet.ts'
import {bySpeed} from './gait.ts'
import type {Curve} from './gait.ts'
import type {Handling} from './handling.ts'
import {clamp, ease, easeLong, larger, lerp, smaller, smooth, wrap} from './math.ts'
import {leftOf} from './motion.ts'
import type {Leg} from './skeleton.ts'
import type {Tape} from './tape.ts'
import {Quat, UP, Vec} from './vector.ts'

// How far a planted foot may point inwards and outwards of its hip.
const IN = 0.45
const OUT = 0.92
const HALVINGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const
const THRICE = [0, 1, 2] as const
const SEVEN = [0, 1, 2, 3, 4, 5, 6] as const
// By speed: how high the foot goes, how far ahead it lands, and in degrees how it rolls off, strikes and trails.
const LIFT: Curve = [0.05, 0.08, 0.14, 0.21, 0.28, 0.34, 0.38]
const AHEAD: Curve = [0.42, 0.4, 0.38, 0.35, 0.31, 0.3, 0.3]
const OFF: Curve = [22, 36, 42, 48, 52, 56, 58]
const STRIKE: Curve = [-8, -15, -10, -4, 0, 4, 4]
const TRAIL: Curve = [22, 32, 40, 45, 50, 53, 56]
// Where each foot stands on guard, the left one ahead or the right one.
const GUARD_LEFT = [
	[0.2, 0.34],
	[-0.25, -0.38]
] as const
const GUARD_RIGHT = [
	[0.24, -0.36],
	[-0.2, 0.34]
] as const
const RAD = Math.PI / 180
const PITCH = 60 * RAD
// Metres a second a foot in the air can be drawn back.
const DRAWN = 12

export class Foot {
	readonly ankle = new Vec()
	// How far it is held back in the air.
	private readonly back = new Vec()
	readonly ball = new Vec()
	private readonly planted = new Vec(1e9)
	down = true
	due = false
	fresh = false
	readonly from = new Vec()
	fromTilt = 0
	fromYaw = 0
	give = 0
	goal = 0
	readonly hanging = new Vec()
	readonly hangingSpeed = new Vec()
	height = 0.1
	hung = false
	hurry = false
	knee: number
	landed = 0
	readonly leg: Leg
	readonly plan = new Plan()
	quick = 0.14
	// Seconds until it is down.
	rem = 0
	// Its share of the way through the air, and of the whole stride.
	share = 1
	readonly side: number
	since = 1
	slope = 0
	private bank = 0
	soon = false
	strike = 0
	stride = 0
	swung = 0
	swings = false
	tilt = 0
	readonly to = new Vec()
	toe = 0
	readonly toSpeed = new Vec()
	toYaw = 0
	trail = 30 * RAD
	readonly turn = new Quat()
	wide = 1
	yaw = 0

	private readonly body: Body
	private readonly gait: Feet
	private high = 0
	private readonly hip = new Vec()
	private readonly line = new Vec()
	private low = 0
	private readonly place = new Vec()
	private readonly root = new Vec()
	private readonly tried = new Vec()
	// How far it wants to be on its toe.
	private wanted = 0

	constructor(body: Body, gait: Feet, leg: Leg) {
		this.body = body
		this.gait = gait
		this.leg = leg
		this.side = leg.side
		this.knee = leg.side * 0.2
	}

	get index() {
		return this.side === 1 ? 0 : 1
	}

	// The place it stands on, or is on its way to.
	get there() {
		return this.down ? this.ball : this.to
	}

	stand(out: Vec, tilt: number) {
		return this.sole(out, this.ball, this.yaw, tilt)
	}

	private landing(out: Vec, tilt: number) {
		return this.sole(out, this.to, this.toYaw, tilt)
	}

	// The ankle over the ball of the foot, on its toe or on its heel; the whole foot lies on the slope.
	private sole(out: Vec, ball: Vec, yaw: number, tilt: number) {
		const c = exactCos(tilt)
		const n = exactSin(tilt)
		const height = this.leg.build.ankle * exactCos(this.bank)
		const across = -this.leg.build.ankle * exactSin(this.bank)
		const y = tilt >= 0 ? height * c + this.leg.build.ball * n : height * c - this.leg.build.heel * n
		const z =
			tilt >= 0
				? height * n - this.leg.build.ball * c
				: height * n + this.leg.build.heel * c - this.leg.build.ball - this.leg.build.heel
		const flat = this.slope === 0
		const sc = flat ? 1 : exactCos(this.slope)
		const sn = flat ? 0 : exactSin(this.slope)
		const along = flat ? z : z * sc + y * sn
		return out.put(
			ball.x + exactSin(yaw) * along + exactCos(yaw) * across,
			(flat ? y : y * sc - z * sn) + ball.y,
			ball.z + exactCos(yaw) * along - exactSin(yaw) * across
		)
	}

	// On the ground: sole flat, or up on the toe.
	private bend(tilt: number) {
		this.tilt = clamp(tilt + this.slope, -PITCH, PITCH) - this.slope
		this.turn.euler(this.yaw, this.tilt + this.slope, this.bank)
		this.leg.stand(this.body.rig, this)
	}

	keep(tape: Tape) {
		for (const place of [
			this.ankle,
			this.back,
			this.ball,
			this.from,
			this.hanging,
			this.hangingSpeed,
			this.planted,
			this.to,
			this.toSpeed
		]) {
			tape.vec(place)
		}
		this.down = tape.flag({on: this.down})
		this.due = tape.flag({on: this.due})
		this.fresh = tape.flag({on: this.fresh})
		this.fromTilt = tape.num(this.fromTilt)
		this.fromYaw = tape.num(this.fromYaw)
		this.give = tape.num(this.give)
		this.goal = tape.num(this.goal)
		this.height = tape.num(this.height)
		this.hung = tape.flag({on: this.hung})
		this.hurry = tape.flag({on: this.hurry})
		this.knee = tape.num(this.knee)
		this.landed = tape.num(this.landed)
		this.quick = tape.num(this.quick)
		this.rem = tape.num(this.rem)
		this.share = tape.num(this.share)
		this.since = tape.num(this.since)
		this.slope = tape.num(this.slope)
		this.bank = tape.num(this.bank)
		this.soon = tape.flag({on: this.soon})
		this.strike = tape.num(this.strike)
		this.stride = tape.num(this.stride)
		this.swung = tape.num(this.swung)
		this.swings = tape.flag({on: this.swings})
		this.tilt = tape.num(this.tilt)
		this.toe = tape.num(this.toe)
		this.toYaw = tape.num(this.toYaw)
		this.trail = tape.num(this.trail)
		tape.quat(this.turn)
		this.wide = tape.num(this.wide)
		this.yaw = tape.num(this.yaw)
		this.plan.keep(tape)
	}

	// If he would plant below reach, bring the foot in onto his own tread.
	private findTread() {
		const hip = this.hipOf()
		for (const _ of SEVEN) {
			if (hip.distance(this.stand(this.place, 55 * RAD)) <= this.reach) break
			this.ball.x = lerp(this.ball.x, this.body.place.x, 0.25)
			this.ball.z = lerp(this.ball.z, this.body.place.z, 0.25)
			this.ball.y = this.body.ground.sole(this)
		}
	}

	// Where a foot stands on guard.
	stance(out: Vec) {
		const own = Option.filter(this.body.act.def.stand, () => this.body.act.t >= this.body.act.def.stands)
		const pair = Option.getOrElse(own, () =>
			Option.getOrElse(this.body.rig.build.stand, () => (this.body.lead === 1 ? GUARD_RIGHT : GUARD_LEFT))
		)
		const wide = this.body.k * (Option.isSome(own) ? 1 : this.wide)
		const s = exactSin(this.body.base)
		const c = exactCos(this.body.base)
		const x = pair[this.index][0] * wide
		const z =
			(pair[this.index][1] - (!this.body.act.on && this.index === this.body.rear ? 0.16 * this.body.tired : 0)) * wide
		out.put(x * c + z * s, 0, z * c - x * s).add(this.body.place)
		return out.put(out.x, this.body.ground.under(out.x, out.z), out.z)
	}

	splay() {
		if (this.body.act.kneels) return this.index === 1 ? -0.12 : 0.12
		if (Option.isSome(this.body.rig.build.stand)) return -0.38 * -this.side
		return this.index === 1 ? lerp(-0.85, -0.25, this.body.leadShare) : lerp(0.25, 0.8, this.body.leadShare)
	}

	level(slope: number, bank: number, dt: number) {
		// Do not bank the boot against a future tread while it is still trailing.
		const plant = this.down ? 1 : smooth(this.share, 0.48, 0.85)
		const follow = 1 - exactExp(-dt * 24)
		this.bank += (bank * plant - this.bank) * follow
		this.slope += (slope * plant - this.slope) * follow
	}

	// How much further the hips may turn that way before this foot has to.
	opens(way: number) {
		const turned = wrap(this.yaw - this.body.hipYaw) * this.side
		return Math.sign(way) * this.side > 0 ? turned + IN : OUT - turned
	}

	// Just planted at the old stance angle, it would step back to the same spot and keep the hips pinned for good.
	private get stale() {
		return (
			this.gait.mode === 'stand' &&
			this.since < 0.1 &&
			this.gait.other(this).since > 0.5 &&
			Math.abs(wrap(this.body.base + this.splay() - this.yaw)) < 0.035
		)
	}

	// The hips turn too far for it: it goes first, unless the other one is on its way.
	leads(speed: number, other: {readonly up: boolean}) {
		if (!this.down || other.up || this.opens(speed) >= 0.3 || Math.abs(speed) <= 0.5) return false
		const splay = this.splay() * (this.gait.mode === 'go' ? 0.4 : 1)
		if (Math.abs(wrap(this.body.yaw + this.body.twist + splay - this.yaw)) <= 0.25) return false
		if (this.stale) this.body.base = this.body.yaw
		this.due = true
		return true
	}
	throw(time: number) {
		this.back.put(0, 0, 0)
		this.wide = 1 + 0.22 * this.body.noise.drift(5, this.body.time * 0.45 + this.index * 0.6)
		this.quick = 0.14
		this.from.set(this.ankle)
		this.fromTilt = this.tilt
		this.fromYaw = this.yaw
		this.down = false
		this.share = 0
		this.swings = false
		this.hurry = false
		this.soon = false
		this.give = 0
		this.rem = time
		this.fresh = true
		this.due = false
	}

	launch(time: number, options: {readonly height: number; readonly trail: number}) {
		this.throw(time)
		this.height = options.height
		this.trail = options.trail
	}

	// Toes towards the shin.
	private flex() {
		const shin = this.line.unturned(this.turn, this.tried.turned(this.leg.shin.turn, UP))
		return exactAtan2(shin.z, shin.y)
	}

	// In the air a foot goes with the body: held under or behind the hip.
	hang(
		dt: number,
		held: {
			readonly ahead: number
			readonly drop: number
			readonly side: number
			readonly tilt: number
			readonly yaw: number
		}
	) {
		const s = exactSin(held.yaw)
		const c = exactCos(held.yaw)
		const hip = this.hipOf()
		if (!this.hung) {
			this.hung = true
			this.down = false
			this.plan.drop()
			this.share = 0.5
			this.hanging.difference(this.ankle, hip)
			this.hangingSpeed.put(0, 0, 0)
		}
		const x = (held.side * c + held.ahead * s) * this.body.k
		const y = -held.drop * this.body.k
		const z = (held.ahead * c - held.side * s) * this.body.k
		this.hangingSpeed.x += (34 * 34 * (x - this.hanging.x) - 1.8 * 34 * this.hangingSpeed.x) * dt
		this.hangingSpeed.y += (34 * 34 * (y - this.hanging.y) - 1.8 * 34 * this.hangingSpeed.y) * dt
		this.hangingSpeed.z += (34 * 34 * (z - this.hanging.z) - 1.8 * 34 * this.hangingSpeed.z) * dt
		this.ankle.sum(hip, this.hanging.add(this.hangingSpeed, dt))
		this.tilt += (held.tilt * RAD - this.tilt) * (1 - exactExp(-dt * 26))
		this.yaw += wrap(this.body.yaw + this.body.twist - this.yaw) * (1 - exactExp(-dt * 20))
		this.ankle.y = larger(this.ankle.y, this.body.ground.clearance(this, this.tilt, 0, 0))
		this.slope *= exactExp(-dt * 20)
		this.bank *= exactExp(-dt * 20)
		this.toe *= exactExp(-dt * 25)
		this.knee += (0.16 * this.side - this.knee) * (1 - exactExp(-dt * 24))
		this.bend(this.tilt)
		for (const _ of THRICE) {
			const flex = this.flex()
			const over = flex - clamp(flex, -58 * RAD, 38 * RAD)
			if (Math.abs(over) < 0.004) break
			this.tilt += over * 1.1
			this.bend(this.tilt)
		}
	}

	private aim(place: Vec, yaw: number, dt: number) {
		this.body.contact.keepOff(place, 0.13 * this.body.k)
		const late = 1 - smooth(this.share, 0.72, 1)
		const share = this.fresh ? 1 : smaller(0.99, 1 - exactExp(-dt * 28)) * late
		this.fresh = false
		if (share === 1) {
			this.toSpeed.put(0, 0, 0)
			this.to.x = place.x
			this.to.z = place.z
		} else {
			this.toSpeed.x += (30 * 30 * (place.x - this.to.x) - 2 * 30 * this.toSpeed.x) * dt
			this.toSpeed.z += (30 * 30 * (place.z - this.to.z) - 2 * 30 * this.toSpeed.z) * dt
			this.to.x += this.toSpeed.x * dt * late
			this.to.z += this.toSpeed.z * dt * late
		}
		this.body.ground.tread(this, dt, {now: share === 1})
		this.toYaw += wrap(yaw - this.toYaw) * share
	}

	// Out of the air onto the ground.
	comeDown(how: {readonly dashes: boolean; readonly front: boolean}) {
		this.hung = false
		const slow = how.dashes ? 0.12 : 0.06
		this.throw(how.front ? 0.045 : slow)
		if (how.front) this.quick = 0.045
		this.height = 0.01
		this.trail = larger(0.2, this.tilt)
	}

	// How far it goes outwards to stay on its own side of the other. Far ahead or behind, both may share a line.
	private apart(place: Vec, yaw: number, other: Vec) {
		const s = exactSin(yaw)
		const c = exactCos(yaw)
		const dx = place.x - other.x
		const dz = place.z - other.z
		const side = (dx * c - dz * s) * this.side
		const fore = Math.abs(dx * s + dz * c)
		const room = lerp(0.17, 0, smooth(fore, 0.22 * this.body.k, 0.5 * this.body.k)) * this.body.k
		const by = larger(0, room - side)
		return this.tried.put(by * c * this.side, 0, -by * s * this.side)
	}

	// It lands as far before the hip as it will leave behind it, less at a run: both feet the same.
	swing(gait: {readonly pace: number; readonly speed: number}, dt: number) {
		const rem: number = this.rem
		const along = this.gait.duty * this.gait.stride * bySpeed(gait.pace, AHEAD)
		const wide = lerp(0.12, 0.065, smooth(gait.pace, 1, 4)) * this.body.k * this.side
		const yaw = this.body.yaw + this.body.twist + this.body.yawSpeed * smaller(rem, 0.15)
		const c = exactCos(yaw)
		const n = exactSin(yaw)
		const ux = gait.speed > 0.1 ? this.body.velocity.x / gait.speed : n
		const uz = gait.speed > 0.1 ? this.body.velocity.z / gait.speed : c
		const x0 = this.body.velocity.x * along + this.gait.brake.x + wide * c
		const z0 = this.body.velocity.z * along + this.gait.brake.z - wide * n
		// On guard one foot stays ahead of the other, but only across the way it goes, so that the steps stay even.
		const guard =
			(1 - smooth(gait.pace, 0.8, 2.6)) *
			(this.index === 1 ? -0.17 : 0.17) *
			(1 - 2 * this.body.leadShare) *
			this.body.k
		const ahead = this.body.local(this.line, 0, guard)
		const q = ahead.x * ux + ahead.z * uz
		const x = x0 + (ahead.x - ux * q)
		const z = z0 + (ahead.z - uz * q)
		// No further out or across than a hip opens.
		const side = clamp((x * c - z * n) * this.side, -0.24 * this.body.k, 0.42 * this.body.k) * this.side
		const fore = clamp(x * n + z * c, -0.45 * this.body.k, 0.62 * this.body.k)
		const place = this.place.put(
			this.body.place.x + (this.body.velocity.x + this.body.felt.x * rem * 0.4) * rem + side * c + fore * n,
			0,
			this.body.place.z + (this.body.velocity.z + this.body.felt.z * rem * 0.4) * rem - side * n + fore * c
		)
		// Never onto the other foot.
		const other = this.gait.other(this).there
		const dx = place.x - other.x
		const dz = place.z - other.z
		const beside = dx * ux + dz * uz
		const px = dx - ux * beside
		const pz = dz - uz * beside
		const d = exactHypot(px, pz)
		const need = 0.14 * this.body.k * (1 - smooth(Math.abs(beside), 0.12, 0.3))
		if (d < need) {
			place.x += (d > 0.02 ? px / d : c * this.side) * (need - d)
			place.z += (d > 0.02 ? pz / d : -n * this.side) * (need - d)
		}
		place.add(this.apart(place, yaw, other))
		this.aim(place, yaw + this.splay() * lerp(0.4, 0.06, smooth(gait.pace, 0.6, 2.5)), dt)
		const speed = gait.speed === 0 ? 1 : gait.speed
		const facing =
			this.body.velocity.x * ux + this.body.velocity.z * uz > 0
				? (this.body.velocity.x * n + this.body.velocity.z * c) / speed
				: 0
		this.goal = bySpeed(gait.pace, STRIKE) * RAD * smooth(facing, -0.2, 0.7)
	}

	// The steps the move asks of it, each once.
	obey(act: Act) {
		for (const step of act.steps) {
			if (step.plan.foot === this.index && step.due(act.t)) {
				step.done = true
				const lasts = step.plan.till - step.plan.at
				if (this.down) {
					this.launch(lasts, {height: step.plan.high * this.body.k, trail: step.plan.trail * RAD})
				} else {
					this.rem = larger(this.rem, (step.plan.till - act.t) * 0.9)
				}
				this.plan.set(step)
			}
		}
	}

	// A shortened stride at a ledge must not be retried until the body
	// moves or turns. The ideal guard position may be over empty space.
	private get rests() {
		return (
			this.gait.mode === 'stand' &&
			!this.due &&
			Math.abs(wrap(this.body.base - this.planted.y)) < 0.25 &&
			exactHypot(this.body.place.x - this.planted.x, this.body.place.z - this.planted.z) < 0.12
		)
	}

	// How badly a standing foot wants to go where the body has gone.
	strain(act: Act) {
		if (this.rests || this.since <= 0.05) return 0
		this.stance(this.place)
		const x = this.place.x + this.body.velocity.x * 0.28 - this.ball.x
		const z = this.place.z + this.body.velocity.z * 0.28 - this.ball.z
		return (
			exactHypot(x, z) / this.body.k +
			larger(0, Math.abs(wrap(this.body.base + this.splay() - this.yaw)) - 0.45) *
				(this.body.whirl > 0 || act.loads ? 2 : 0.35) +
			(this.due ? 1 : 0)
		)
	}

	// To where the lunge will end.
	private aimAhead(act: Act, speed: number) {
		const angle = this.body.yaw + act.dir
		const go = leftOf(act.def, act.reach, act.t)
		this.body.local(this.place, this.plan.x * this.body.k, this.plan.z * this.body.k)
		// Who goes down on his knee is met where the body will have come to rest.
		const slide = act.kneels ? speed / (2 * act.def.grip) : 0
		this.place.put(
			this.body.place.x + this.place.x + exactSin(angle) * go * this.plan.part + this.body.velocity.x * slide,
			0,
			this.body.place.z + this.place.z + exactCos(angle) * go * this.plan.part + this.body.velocity.z * slide
		)
	}

	// Under the body, where that will be.
	private aimUnder(speed: number) {
		this.stance(this.place)
		const time = smaller(this.rem + 0.1, 0.32)
		const brakes = speed > 1.2 ? 0.6 : 0
		this.place.put(
			this.place.x + this.body.velocity.x * time + this.gait.brake.x * brakes,
			0,
			this.place.z + this.body.velocity.z * time + this.gait.brake.z * brakes
		)
	}

	private aimAlong(act: Act) {
		const angle = this.body.yaw + act.dir
		this.stance(this.place)
		const go = leftOf(act.def, act.reach, act.t)
		const time = go > 0.02 ? 0 : smaller(this.rem, 0.1)
		this.place.put(
			this.place.x + exactSin(angle) * go + this.body.velocity.x * time,
			0,
			this.place.z + exactCos(angle) * go + this.body.velocity.z * time
		)
	}

	// Through the air: to where the lunge will end, or back under the body.
	carry(act: Act, state: {readonly speed: number; readonly still: boolean}, dt: number) {
		this.rem = larger(0, this.rem - dt)
		const planned = this.plan.on && act.on
		if (planned) this.aimAhead(act, state.speed)
		else if (state.still) this.aimUnder(state.speed)
		else this.aimAlong(act)
		if (!this.plan.on) this.keepOff(act)
		const turn = this.plan.splays ? this.splay() : this.plan.yaw
		this.aim(this.place, planned ? this.body.yaw + turn : this.body.base + this.splay(), dt)
		this.goal = this.plan.on ? this.plan.strike * RAD : 0
	}

	private keepOff(act: Act) {
		this.place.add(this.apart(this.place, this.body.hipYaw, this.gait.other(this).there))
		if (this.body.dead && act.def.lying) this.reachIn()
	}

	// Keep a landing target within leg reach along a slope so a dead foot plants and stays down.
	private reachIn() {
		const hip = this.hipOf()
		const dx = this.place.x - hip.x
		const dz = this.place.z - hip.z
		const far = exactHypot(dx, dz)
		if (far <= 1e-4) return
		const grade = (dx * this.body.rig.slope.x + dz * this.body.rig.slope.z) / far
		const limit = (this.reach * 0.9) / exactHypot(1, grade)
		if (far <= limit) return
		this.place.x = hip.x + (dx * limit) / far
		this.place.z = hip.z + (dz * limit) / far
	}

	// As far as its hip lets it turn. In a fast turn the hips carry it round: it never swaps from one end to the other.
	private within(yaw: number, was: number, dt: number) {
		const to = clamp(wrap(yaw - this.body.hipYaw) * this.side, -IN, OUT)
		const from = wrap(was - this.body.hipYaw) * this.side
		return this.body.hipYaw + clamp(from + clamp(to - from, -24 * dt, 24 * dt), -IN, OUT) * this.side
	}

	arrive(dt: number) {
		this.since += dt
		this.strike += (this.goal - this.strike) * (this.share < 0.02 ? 1 : 1 - exactExp(-dt * 22))
		if (this.down) return
		this.share += smaller((1 - this.share) * smaller(1, dt / larger(this.rem + dt, 1e-6)), dt / this.quick)
		if (this.share < 0.9999) return
		this.down = true
		this.planted.put(this.body.place.x, this.body.base, this.body.place.z)
		this.ball.set(this.to)
		// The reach may have pulled it over another step.
		this.ball.y = this.body.ground.sole(this)
		if (this.gait.mode === 'stand') this.findTread()
		this.yaw = this.within(this.toYaw, this.yaw, dt)
		this.landed = this.tilt
		this.since = 0
		this.plan.drop()
		// Who glides treads on nothing.
		if (this.body.kind.glides) return
		// Who limps comes down hard on his right foot, and hardly at all on the left.
		const limps = this.body.rig.build.limp > 0
		const heavy = limps && this.index === 1
		this.body.bearing.liftSpeed -= clamp(this.gait.pace * 0.035, 0, 0.2) + (heavy ? 0.22 : 0)
		const power = (this.gait.pace / 4.5) * (limps ? 0.4 : 1)
		this.body.tell('step', this.ball, heavy ? larger(0.7, this.gait.pace / 2.5) : power)
	}

	// In the air the pose of the legs belongs to the body.
	float(dt: number) {
		if (this.body.act.def.dash) this.floatOff(dt)
		else this.floatOn(dt)
	}

	// Its feet leave each other as it dashes.
	private floatOff(dt: number) {
		if (this.body.act.first < 0) {
			const turn = Math.abs(this.body.act.dir)
			this.body.act.first = turn < 0.6 || (turn <= 2.5 && this.body.act.dir > 0) ? 0 : 1
		}
		const front = this.index === this.body.act.first
		this.hang(dt, {
			ahead: front ? 0.46 : -0.66,
			drop: front ? 0.6 : 0.5,
			side: this.side * 0.07,
			tilt: front ? -6 : 66,
			yaw: this.body.yaw + this.body.act.dir
		})
	}

	private floatOn(dt: number) {
		const up = clamp(this.body.vy / this.body.feel.jump.rise, -1, 1)
		const low = 1 - smooth(this.body.alt, 0.1, 0.5) * (up > 0 ? 1 : 0.8)
		const falls = up < 0 ? low : 0
		const hind = this.body.lead === 1 ? this.index === 0 : this.index === 1
		this.hang(dt, {
			ahead: hind ? lerp(-0.42, -0.2, low) : lerp(0.3, 0.2, low),
			drop: lerp(hind ? 0.62 : 0.46, 0.84, falls),
			side: this.side * 0.09,
			tilt: hind ? lerp(45, 20, falls) : 8,
			yaw: this.body.yaw + this.body.twist
		})
	}

	put(dt: number) {
		const was = this.yaw
		const hip = this.hipOf()
		this.pivot(dt)
		if (this.down) this.press(hip, dt)
		else this.fly(hip, dt)
		if (!this.down && !this.body.act.def.lying) {
			this.yaw = this.within(this.yaw, was, dt)
			const apart = this.apart(this.ankle, this.body.hipYaw, this.gait.other(this).ankle)
			this.ankle.add(apart)
			this.to.add(apart, smooth(this.share, 0.4, 0.85))
		}
		this.bend(this.tilt)
		if (!this.down) this.yield(dt)
	}

	// A foot turns with its hip: past what the leg allows it pivots on the ball.
	private pivot(dt: number) {
		const size = this.body.rig.build
		this.body.hipYaw = exactAtan2(
			2 *
				(this.body.rig.pelvis.turn.x * this.body.rig.pelvis.turn.z +
					this.body.rig.pelvis.turn.w * this.body.rig.pelvis.turn.y),
			1 -
				2 *
					(this.body.rig.pelvis.turn.x * this.body.rig.pelvis.turn.x +
						this.body.rig.pelvis.turn.y * this.body.rig.pelvis.turn.y)
		)
		const from = wrap(this.yaw - this.body.hipYaw) * this.side
		const to = clamp(from, -IN, OUT)
		if (from !== to) {
			const by = (to - from) * this.side * (1 - exactExp(-dt * 26))
			if (this.down && this.tilt < -0.001) {
				const length = size.ball + size.heel
				this.ball.x += (exactSin(this.yaw + by) - exactSin(this.yaw)) * length
				this.ball.z += (exactCos(this.yaw + by) - exactCos(this.yaw)) * length
			}
			this.yaw += by
		}
		const out = wrap(this.yaw - this.body.hipYaw) * this.side * 0.7 + (this.body.act.on ? 0.16 : 0.26)
		this.knee += (clamp(out, -0.15, 0.85) * this.side - this.knee) * (1 - exactExp(-dt * 24))
	}

	private get reach() {
		return (this.body.rig.build.thigh + this.body.rig.build.shin) * 0.992
	}

	private roll() {
		if (this.gait.mode === 'go') {
			return bySpeed(this.gait.pace, OFF) * RAD * 0.5 * ease((this.stride / this.gait.duty - 0.55) / 0.45)
		}
		if (this.body.act.t < this.body.act.def.stands) return 0
		return this.body.act.def.heel[this.index] * RAD * ease(this.since / 0.15)
	}

	// How far a standing foot is on its toe: rolling off, asked for by the move, or as far as the leg needs.
	private press(hip: Vec, dt: number) {
		const lands = 1 - ease(this.since / (this.landed < 0 ? 0.09 : 0.07))
		this.wanted = this.landed * lands + this.roll()
		if (this.body.act.def.lay[0] !== 0 && this.body.act.t > 0.62) this.slide(hip, dt)
		if (this.body.dead && this.body.act.def.lying) this.body.ground.align(this, dt)
		this.comeUp(dt)
		if (hip.distance(this.stand(this.place, this.wanted)) > this.reach) this.stretch(hip)
		if (this.down) this.loosen(hip)
		if (this.down) this.settleOn(dt)
	}

	// Pushed or turned, a standing foot comes up onto the next step.
	private comeUp(dt: number) {
		const lies = this.body.ground.along > 0.2
		const sole = this.body.ground.sole(this)
		const up = (lies ? larger(this.body.rig.low(this.ball), sole) : sole) - this.ball.y
		if (lies || up > 0.03) this.ball.y += up * (1 - exactExp(-dt * (up > 0.03 ? 70 : 25)))
	}

	// It leaves the ground if the leg is bent too far or the body has gone on.
	private loosen(hip: Vec) {
		const act: Act = this.body.act
		if (this.gait.mode === 'go') {
			if (this.gait.pace > 1.7 || this.gait.other(this).down) this.lag(hip)
		} else if (this.gait.mode === 'stand' && !this.rests && this.flex() < -60 * RAD) {
			this.launch(0.2, {height: 0.06 * this.body.k, trail: larger(0.4, this.wanted)})
			this.plan.drop()
		} else if (act.on && this.since > 0.1 && !act.sinks) {
			this.stumble(hip)
		}
	}

	// On his back the legs give in: the heels slide out until the knees are down, toes up.
	private slide(hip: Vec, dt: number) {
		const u = ease((this.body.act.t - 0.62) / 0.35)
		const angle = this.body.yaw + this.side * 0.2
		const sx = exactSin(angle)
		const sz = exactCos(angle)
		const grade = sx * this.body.rig.slope.x + sz * this.body.rig.slope.z
		const length =
			(this.reach * (this.index === 1 ? 0.96 : 0.98) +
				this.body.rig.build.ball +
				this.body.rig.build.heel +
				this.body.rig.build.ankle * 0.7) /
			exactHypot(1, grade)
		const share = u * (1 - exactExp(-dt * 11))
		this.wanted += this.body.act.def.lay[this.index] * RAD * u
		this.ball.x += (hip.x + sx * length - this.ball.x) * share
		this.ball.z += (hip.z + sz * length - this.ball.z) * share
	}

	// Up on its toe as far as the leg needs; out of reach it leaves the ground now.
	private beyondReach(hip: Vec) {
		const goes = this.gait.mode === 'go'
		if (this.body.dead && this.body.act.def.lying && this.body.act.t > 0.45) {
			this.dragIn(hip)
			return
		}
		if (this.rests) {
			this.wanted = this.high
			return
		}
		this.launch(goes ? larger(0.1, (1 - this.stride) * this.gait.stride) : 0.22, {
			height: (goes ? bySpeed(this.gait.pace, LIFT) : 0.07) * this.body.k,
			trail: larger(this.tilt, 0.5)
		})
		this.plan.drop()
	}

	private stretch(hip: Vec) {
		this.low = larger(this.wanted, 0)
		this.high = this.body.act.on ? 68 * RAD : PITCH - this.slope
		if (hip.distance(this.stand(this.place, this.high)) > this.reach) {
			this.beyondReach(hip)
			return
		}
		for (const _ of HALVINGS) {
			const middle = (this.low + this.high) / 2
			if (hip.distance(this.stand(this.place, middle)) > this.reach) this.low = middle
			else this.high = middle
		}
		this.wanted = this.high
	}

	// Slide a dead planted foot inward along the ground rather than hopping in the air.
	private dragIn(hip: Vec) {
		for (const _ of SEVEN) {
			const far = hip.distance(this.stand(this.place, this.wanted))
			if (far <= this.reach * 0.99) break
			const pull = clamp((far - this.reach * 0.98) / larger(far, 1e-4), 0.02, 0.25)
			this.ball.x = lerp(this.ball.x, hip.x, pull)
			this.ball.z = lerp(this.ball.z, hip.z, pull)
			this.ball.y = larger(this.body.rig.low(this.ball), this.body.ground.sole(this))
		}
	}

	private outwards(hip: Vec) {
		const size = this.body.rig.build
		const root = this.body.rig.pelvis.point(this.root, 0, size.hipY, 0)
		return ((this.ankle.x - hip.x) * (hip.x - root.x) + (this.ankle.z - hip.z) * (hip.z - root.z)) / size.hip
	}

	private stumble(hip: Vec) {
		const hipHigh = this.body.rig.above(hip)
		if (this.body.dead && this.body.act.def.lying && (this.body.act.t > 0.45 || hipHigh < 0.45 * this.body.k)) return
		const distance = hip.distance(this.ankle)
		const out = this.outwards(hip) / distance
		const folded = this.body.act.def.lying && distance < 0.56 * this.body.k && hipHigh > 0.4 * this.body.k
		if (out === clamp(out, -0.42, 0.7) && !folded) return
		this.launch(0.17, {height: 0.05 * this.body.k, trail: larger(0.5, this.wanted)})
		this.plan.drop()
	}

	private lag(hip: Vec) {
		const distance = hip.distance(this.ankle)
		const out = this.outwards(hip) / distance
		const back =
			((this.ankle.x - hip.x) * exactSin(this.body.yaw) + (this.ankle.z - hip.z) * exactCos(this.body.yaw)) / distance
		const wide = out !== clamp(out, -0.38, 0.66)
		if (!wide && !(this.stride > 0.1 && (back < -0.64 || this.flex() < -58 * RAD))) return
		this.launch(clamp((1 - this.stride) * this.gait.stride, 0.12, 0.45), {
			height: bySpeed(this.gait.pace, LIFT) * this.body.k * (wide ? 0.4 : 1),
			trail: larger(larger(0.5, this.wanted), bySpeed(this.gait.pace, TRAIL) * RAD)
		})
	}

	private settleOn(dt: number) {
		const limit = PITCH - this.slope
		this.wanted = clamp(larger(this.wanted, this.tilt - 9 * dt), -PITCH - this.slope, limit)
		const most = smaller(limit, larger(this.wanted, this.tilt + (this.body.act.def.lying ? 20 : 13) * dt))
		this.toe = 0
		this.stand(this.ankle, this.wanted)
		for (const _ of SEVEN) {
			this.bend(this.wanted)
			const over = this.flex() - 36 * RAD
			if (over <= 0 || this.wanted >= most) break
			this.wanted = smaller(most, this.wanted + over * 0.8)
			this.stand(this.ankle, this.wanted)
		}
		this.tilt = this.wanted
		this.toe = clamp(this.wanted, 0, 55 * RAD)
		if (this.body.dead && this.body.act.def.lying) {
			const minAnkle = larger(this.leg.build.ankle * 0.45, 0.055 * this.body.k)
			const lift = larger(minAnkle - this.body.rig.above(this.ankle), -this.body.rig.above(this.leg.toe.at))
			if (lift > 0) this.ankle.add(this.body.rig.normal, lift)
		}
	}

	private fly(hip: Vec, dt: number) {
		const u: number = this.share
		const rest = 1 - u
		const h = ease(u) * 0.6 + easeLong(u) * 0.4
		this.landing(this.place, this.strike + this.give * smooth(u, 0.4, 0.9))
		if (u > 0.5) this.shorten(hip, dt)
		this.ankle.between(this.from, this.place, h)
		const arc =
			this.trail > 0.8
				? (exactPow(u, 1.35) * exactPow(rest, 1.55)) / 0.1349
				: (exactPow(u, 1.3) * exactPow(rest, 1.7)) / 0.1253
		const water: Handling['water'] = this.body.feel.water
		const deep: number = this.body.waterDepth
		const wades = deep > 0.04 ? 1 + water.steps * smooth(deep, 0.04, 0.65) * this.body.envBlend : 1
		this.ankle.y += (this.height * wades + 0.7 * larger(0, this.to.y - this.ball.y)) * arc
		const ceiling = hip.y - lerp(0.49, 0.46, smooth(this.gait.pace, 3.5, 6)) * this.body.k
		if (this.ankle.y > ceiling) this.ankle.y = ceiling + 0.1 * (1 - exactExp((ceiling - this.ankle.y) / 0.1))
		this.clearHip(hip)
		this.follow(hip, dt)
		const left = wrap(this.toYaw - this.fromYaw)
		this.swung = !this.swings || this.share < 0.02 ? left : this.swung + wrap(this.toYaw - this.fromYaw - this.swung)
		this.swings = true
		this.yaw = this.fromYaw + this.swung * h
		// The heel goes up behind, then the toes come up for the landing.
		const peak = larger(this.trail, this.fromTilt)
		const middle = -10 * RAD * smooth(this.height, 0.02, 0.12) + this.strike * 0.5
		if (u < 0.28) this.tilt = lerp(this.fromTilt, peak, ease(u / 0.28))
		else if (u < 0.8) this.tilt = lerp(peak, middle, ease((u - 0.28) / 0.52))
		else this.tilt = lerp(middle, this.strike, ease((u - 0.8) / 0.2))
		const lowest =
			larger(
				exactSin(this.tilt) *
					(this.body.rig.build.ball + this.body.rig.build.toe * (1 - clamp(this.toe / larger(this.tilt, 0.02)))),
				-exactSin(this.tilt) * this.body.rig.build.heel
			) +
			this.body.rig.build.ankle * exactCos(this.tilt)
		const over = this.body.ground.clearance(this, this.tilt, this.to.x - this.ankle.x, this.to.z - this.ankle.z)
		this.ankle.y = larger(this.ankle.y, lerp(lowest, lowest + 0.012, exactSin(Math.PI * u)) + (over - lowest))
		this.toe *= exactExp(-dt * 25)
	}

	// Braking or on a slope, the foot in the air stays behind the hips until they have passed the other one:
	// with both ahead he would sit back on nothing. It is drawn back and let go, never set there.
	private follow(hip: Vec, dt: number) {
		const other = this.gait.other(this)
		const speed = exactHypot(this.gait.flow.x, this.gait.flow.z)
		const wish = this.tried.put(0, 0, 0)
		if (this.gait.mode === 'go' && speed > 0.3 && (other.down || other.share > this.share)) {
			const x = this.gait.flow.x / speed
			const z = this.gait.flow.z / speed
			const stands = ((other.ankle.x - hip.x) * x + (other.ankle.z - hip.z) * z) / this.body.k
			const most = (stands > 0 ? -0.5 : -6) * stands * this.body.k
			const over = larger(0, (this.ankle.x - hip.x) * x + (this.ankle.z - hip.z) * z - most)
			wish.put(x * over, 0, z * over)
		}
		const far = wish.distance(this.back)
		this.back.between(this.back, wish, smaller(1, (DRAWN * dt) / larger(far, 1e-6)))
		// Coming down, the place it goes to has taken the rest of the way back.
		this.ankle.add(this.back, -1 + smooth(this.share, 0.75, 1))
		this.to.add(this.back, -smooth(this.share, 0.3, 0.6) * (1 - exactExp(-dt * 30)))
	}

	// Beyond the leg's reach the place it goes to comes nearer.
	private shorten(hip: Vec, dt: number) {
		const reach = this.reach * 0.985
		const drop = hip.y - this.place.y
		const most = Math.sqrt(larger(0.01, reach * reach - drop * drop))
		const away =
			0.06 * smooth(-((this.place.x - hip.x) * this.gait.flow.x + (this.place.z - hip.z) * this.gait.flow.z), 0, 0.5)
		const dx = this.place.x - hip.x - this.gait.flow.x * away
		const dz = this.place.z - hip.z - this.gait.flow.z * away
		const d = exactHypot(dx, dz)
		if (d <= most) return
		const share = Number.decrement(most / d) * smooth(this.share, 0.5, 0.9) * (1 - exactExp(-dt * 110))
		this.to.x += dx * share
		this.to.z += dz * share
		this.landing(this.place, this.strike + this.give * smooth(this.share, 0.4, 0.9))
	}

	// On its way through the foot stays on its side of the hip, and does not fold tighter than a leg can.
	private clearHip(hip: Vec) {
		const root = this.body.rig.pelvis.point(this.root, 0, this.body.rig.build.hipY, 0)
		const nx = (hip.x - root.x) / this.body.rig.build.hip
		const nz = (hip.z - root.z) / this.body.rig.build.hip
		const out = (this.ankle.x - hip.x) * nx + (this.ankle.z - hip.z) * nz
		const length = 0.8 * this.body.k
		const by = (clamp(out, -0.34 * length, 0.66 * length) - out) * smooth(this.share, 0, 0.35)
		this.ankle.x += nx * by
		this.ankle.z += nz * by
		const line = this.line.difference(hip, this.ankle)
		const distance = line.length()
		const behind = -(line.x * -exactSin(this.body.yaw) + line.z * -exactCos(this.body.yaw))
		const least = lerp(0.52, 0.4, smooth(behind, -0.05, 0.3) * smooth(this.gait.pace, 3, 5)) * this.body.k
		if (distance < least) this.ankle.y -= least - distance
	}

	// An ankle bends only so far: what it cannot take, the whole foot turns.
	private yield(dt: number) {
		const flex = this.flex()
		this.give += (flex - clamp(flex, -54 * RAD, 34 * RAD) - this.give) * (1 - exactExp(-dt * 60))
		const rest = flex - this.give
		this.give += rest - clamp(rest, -60 * RAD, 40 * RAD)
		if (Math.abs(this.give) > 0.001) {
			this.tilt += this.give
			this.bend(this.tilt)
		}
		for (const _ of THRICE) {
			const now = this.flex()
			const over = now - clamp(now, -60 * RAD, 40 * RAD)
			if (Math.abs(over) < 0.004) break
			this.tilt += over * 1.15
			this.give = clamp(this.give + over * 1.15, -45 * RAD, 45 * RAD)
			this.bend(this.tilt)
		}
		// What the ankle gave in must not push toe or heel into an edge.
		const up = this.body.ground.clearance(this, this.tilt + this.slope, 0, 0) - this.ankle.y
		if (up > 0.001) {
			this.ankle.y += up
			this.leg.stand(this.body.rig, this)
		}
	}

	private hipOf() {
		return this.body.rig.pelvis.point(this.hip, this.side * this.body.rig.build.hip, this.body.rig.build.hipY, 0)
	}

	// On the ground until the stride is over, or the other one has come down; then through the air for the rest of it.
	private leaves(slows: {readonly on: boolean}) {
		return this.stride >= this.gait.duty && this.stride < 0.94 && (!slows.on || this.gait.other(this).down)
	}

	// Out of standing the gait begins with this foot.
	private starts() {
		if (!this.due || !this.gait.other(this).down) return false
		this.launch(0.16, {height: 0.06 * this.body.k, trail: 14 * RAD})
		this.stride = 0
		this.gait.phase = (this.gait.duty + 0.02 + this.index * 0.5) % 1
		return true
	}

	stepOut(gait: {readonly pace: number; readonly slows: boolean; readonly speed: number}, dt: number) {
		const was: number = this.stride
		this.stride = (this.gait.phase + this.index * 0.5) % 1
		const lift = bySpeed(gait.pace, LIFT) * this.body.k
		const trail = bySpeed(gait.pace, TRAIL) * RAD
		if (this.down) {
			if (this.starts() || !this.leaves({on: gait.slows})) return
			const drags = this.index === this.body.rear ? 1 - 0.85 * this.body.tired : 1
			this.launch((1 - this.stride) * this.gait.stride, {height: lift * drags, trail})
		}
		if (this.stride < was && this.share > 0) this.hurry = true
		const latest = this.soon ? 0.045 : 0.04
		this.rem = this.hurry ? larger(0, smaller(this.rem - dt, latest)) : (1 - this.stride) * this.gait.stride
		this.height += (smaller(this.height, lift) - this.height) * (1 - exactExp(-dt * 12))
		this.trail += (smaller(this.trail, trail) - this.trail) * (1 - exactExp(-dt * 12))
		this.swing(gait, dt)
	}
}
