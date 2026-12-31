// The feet together: whether he stands, goes or follows a move, and the time of the gait.
import {Array} from 'effect'

import type {Act} from './act.ts'
import type {Body} from './body.ts'
import {exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import {Foot} from './foot.ts'
import {bySpeed} from './gait.ts'
import type {Curve} from './gait.ts'
import type {Handling} from './handling.ts'
import {clamp, larger, lerp, smaller, smooth, wrap} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const G = 9.81
// Seconds a stride, and the share of it on the ground, by speed.
const STRIDE: Curve = [0.95, 0.78, 0.64, 0.58, 0.53, 0.47, 0.44]
const DUTY: Curve = [0.64, 0.58, 0.46, 0.36, 0.29, 0.24, 0.19]
const MODES = ['stand', 'go', 'act']
const RAD = Math.PI / 180

export class Feet {
	// The seconds a stride takes, and how much of it a foot stands.
	duty = 0
	floating = false
	gone = 0
	readonly left: Foot
	// Stands, goes or follows a move.
	mode = 'stand'
	pace = 0
	readonly pair: readonly [Foot, Foot]
	phase = 0
	readonly right: Foot
	stride = 0

	readonly brake = new Vec()
	readonly flow = new Vec()
	private readonly body: Body

	constructor(body: Body) {
		this.body = body
		this.left = new Foot(body, this, body.rig.legs[0])
		this.right = new Foot(body, this, body.rig.legs[1])
		this.pair = [this.left, this.right]
	}

	other(foot: Foot) {
		return foot === this.left ? this.right : this.left
	}

	// Set on guard, both flat on the ground.
	set() {
		for (const foot of this.pair) {
			foot.stance(foot.ball)
			foot.down = true
			foot.hung = false
			foot.yaw = this.body.yaw + foot.splay()
			foot.toYaw = foot.yaw
			foot.to.set(foot.ball)
			this.body.ground.tread(foot, 1, {now: true})
			foot.ball.set(foot.to)
			foot.stand(foot.ankle, 0)
		}
	}

	private along(place: Vec, x: number, z: number) {
		return (place.x - this.body.place.x) * x + (place.z - this.body.place.z) * z
	}

	// The foot that is ahead when a move or a run ends stays ahead.
	settle() {
		const s = exactSin(this.body.yaw)
		const c = exactCos(this.body.yaw)
		const lead = this.along(this.left.there, s, c) - this.along(this.right.there, s, c)
		if (Math.abs(lead) > 0.1 * this.body.k) this.body.lead = lead < 0 ? 1 : 0
	}

	// Both come down where he lands, from the air.
	land() {
		for (const foot of this.pair) {
			foot.hung = false
			foot.throw(0.05)
			foot.height = 0.01
			foot.trail = foot.tilt
		}
	}

	// Water makes a hero's steps longer.
	private get wades() {
		const water: Handling['water'] = this.body.feel.water
		const deep = smooth(this.body.waterDepth, 0.04, 0.65)
		return this.body.waterDepth > 0.04 ? 1 + lerp(water.stride, water.strideMost, deep) * this.body.envBlend : 1
	}

	// One step of the gait: how fast it goes, whether he stands, goes or follows a move, and then each foot's own way.
	walk(dt: number) {
		const body: Body = this.body
		const long = exactHypot(body.contact.way.x, body.contact.way.z)
		const speed = exactHypot(body.velocity.x, body.velocity.z)
		const act = this.goes(speed, long) ? body.idle : body.act
		const wish = act.on ? 0 : long
		this.pace += (larger(speed, smaller(wish, speed + 1.6)) - this.pace) * (1 - exactExp(-dt * 16))
		const still = !act.on || act.loads || act.def.lunge.to === 0
		this.face(act, {still})
		if (this.floats(act)) {
			this.mode = 'act'
			this.gone *= exactExp(-dt * 13)
			this.floating = true
			return
		}
		if (this.floating) this.touchdown(act)
		const pace = this.pace / Math.sqrt(body.k)
		this.choose(act, {speed, wish}, pace)
		this.beat(act, pace, smooth(larger(speed, wish * 0.4), 0.1, 1.3), dt)
		if (this.mode === 'go') this.go(speed, pace, dt)
		else this.keepUp(act, {speed, still}, dt)
		for (const foot of this.pair) foot.arrive(dt)
	}

	private floats(act: Act) {
		return this.body.alt > 0 || (act.def.dash && act.t < act.def.lunge.to - 0.085)
	}

	// The time of a stride, and how far through it he is. Arms and trunk go on for a moment after the feet have stopped.
	private beat(act: Act, pace: number, gone: number, dt: number) {
		const limp: number = this.body.rig.build.limp
		this.stride =
			bySpeed(pace, STRIDE) *
			Math.sqrt(this.body.k) *
			(this.body.act.on && !act.on ? 0.85 : 1) *
			(1 + limp * 0.4) *
			this.wades
		this.duty = bySpeed(pace, DUTY)
		const goes = this.mode === 'go'
		this.gone += ((goes ? gone : 0) - this.gone) * (1 - exactExp(-dt * 13))
		if (goes || this.gone > 0.02) {
			// Who limps takes one long beat and one short.
			this.phase = (this.phase + (dt / this.stride) * (1 - limp * exactCos(2 * Math.PI * (this.phase - 0.29)))) % 1
		}
		// The body gains speed from a foot behind it, and brakes on one ahead.
		this.brake.put(
			clamp((-this.body.felt.x / G) * 0.55, -0.42, 0.42) * this.body.k,
			0,
			clamp((-this.body.felt.z / G) * 0.55, -0.42, 0.42) * this.body.k
		)
	}

	// The legs run or walk by themselves whatever the trunk does: loading a blow, or in one that is a run, until it has
	// come to a stop.
	private goes(speed: number, wish: number) {
		const act: Act = this.body.act
		if (act.winds) return wish > 0.3
		return act.runs && act.t >= act.def.roams[0] && (act.roams ? wish > 0.3 || speed > 0.9 : speed > 0.9)
	}

	private face(act: Act, state: {readonly still: boolean}) {
		// Standing, the feet belong to the way it faced when they were set.
		if (
			this.body.alt > 0 ||
			!state.still ||
			this.mode === 'go' ||
			Math.abs(wrap(this.body.yaw - this.body.base)) > (this.body.whirl > 0 || act.loads ? 0.3 : 0.87)
		) {
			this.body.base = this.body.yaw
		}
	}

	private choose(act: Act, goes: {readonly speed: number; readonly wish: number}, pace: number) {
		if (act.on) {
			this.mode = 'act'
		} else if (this.mode !== 'go' && goes.wish > 0.3) {
			this.start(pace)
		} else if ((this.mode === 'go' && goes.wish <= 0.3 && goes.speed < 1.25) || this.mode === 'act') {
			this.mode = 'stand'
			this.settle()
		}
	}

	private touchdown(act: Act) {
		this.floating = false
		for (const foot of this.pair) {
			if (foot.hung) foot.comeDown({dashes: act.def.dash, front: act.def.dash && foot.index === act.first})
		}
	}

	// The foot left behind goes first.
	private start(pace: number) {
		const behind =
			this.along(this.left.ball, this.body.contact.way.x, this.body.contact.way.z) <
			this.along(this.right.ball, this.body.contact.way.x, this.body.contact.way.z)
				? this.left
				: this.right
		const up = this.left.down ? this.right : this.left
		const air = this.left.down && this.right.down ? behind : up
		const duty = bySpeed(pace, DUTY)
		this.phase = (duty + (air.down ? 0 : air.share) * (1 - duty) + air.index * 0.5) % 1
		this.mode = 'go'
		for (const foot of this.pair) foot.stride = (this.phase + foot.index * 0.5) % 1
	}

	private get later() {
		return this.left.share > this.right.share ? this.left : this.right
	}

	private go(speed: number, pace: number, dt: number) {
		// Slow or turning round he keeps one foot on the ground: none leaves it before the other has come down.
		const slows =
			speed < 1.7 || this.body.velocity.x * this.body.contact.way.x + this.body.velocity.z * this.body.contact.way.z < 0
		if (slows && !this.left.down && !this.right.down && !this.left.soon && !this.right.soon) {
			this.later.hurry = true
			this.later.soon = true
		}
		for (const foot of this.pair) foot.stepOut({pace, slows, speed}, dt)
	}

	// Standing or in a move: the steps the move asks for, else one when the body has gone too far from a foot.
	private keepUp(act: Act, state: {readonly speed: number; readonly still: boolean}, dt: number) {
		for (const foot of this.pair) foot.obey(act)
		if (this.left.down && this.right.down) {
			this.follow(act)
		}
		// Stopped in the middle of a run: one foot comes down at once.
		else if (!this.left.down && !this.right.down && (!act.on || act.loads)) {
			this.later.rem = smaller(this.later.rem, 0.045)
		}
		for (const foot of this.pair) if (!foot.down) foot.carry(act, state, dt)
	}

	private follow(act: Act) {
		if (this.body.dead && act.def.lying && act.t > 0.45) return
		const left = this.left.strain(act)
		const right = this.right.strain(act)
		const worst = right > left ? this.right : this.left
		const bad = larger(left, right)
		// How far the body may go from a foot before it takes a step of its own.
		const loose = act.sinks && act.t < act.def.rises ? 9 : act.def.loose
		if (bad <= (act.on ? loose : 0.3)) return
		this.catchUp(worst, bad)
	}

	private catchUp(foot: Foot, bad: number) {
		const drags = foot.index === this.body.rear ? 1 - 0.7 * this.body.tired : 1
		foot.launch(0.33 * clamp(1.1 - bad, 0.42, 1) * Math.sqrt(this.body.k), {
			height: (0.045 + smaller(0.1, bad * 0.1)) * this.body.k * drags,
			trail: (14 + 30 * smaller(1, bad)) * RAD
		})
		foot.plan.drop()
	}

	// The ankles, once the hips are known.
	stand(dt: number) {
		if (this.floating && this.body.act.flies) {
			this.body.hook.legs(dt)
			return
		}
		this.flow.x += (this.body.velocity.x - this.flow.x) * (1 - exactExp(-dt * 45))
		this.flow.z += (this.body.velocity.z - this.flow.z) * (1 - exactExp(-dt * 45))
		for (const foot of this.pair) {
			if (this.floating) foot.float(dt)
			else foot.put(dt)
		}
	}

	// Moved out of something in the same step: planted feet stay, the legs follow.
	shove(by: Vec) {
		for (const foot of this.pair) {
			if (!foot.down || this.body.act.def.lying) {
				foot.ankle.add(by)
				foot.from.add(by)
			}
			foot.leg.stand(this.body.rig, foot)
		}
	}

	keep(tape: Tape) {
		this.duty = tape.num(this.duty)
		this.floating = tape.flag({on: this.floating})
		this.gone = tape.num(this.gone)
		this.mode = MODES[tape.num(Array.takeWhile(MODES, mode => mode !== this.mode).length)] ?? 'stand'
		this.pace = tape.num(this.pace)
		this.phase = tape.num(this.phase)
		this.stride = tape.num(this.stride)
		tape.vec(this.flow)
		for (const foot of this.pair) foot.keep(tape)
	}
}
