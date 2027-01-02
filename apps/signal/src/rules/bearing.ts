// Hips, chest and head: what the move asks for, how the weight leans, and what blows leave in the trunk.
import {Array, Option, Record} from 'effect'

import type {Act} from './act.ts'
import type {Body} from './body.ts'
import {exactAsin, exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import {bySpeed} from './gait.ts'
import type {Handling} from './handling.ts'
import {clamp, ease, G, larger, lerp, RAD, smaller, smooth, wrap} from './math.ts'
import {Pose} from './motion.ts'
import type {Tape} from './tape.ts'
import {Quat, Vec} from './vector.ts'

// How steep a weapon is held beside a wall.
const UPRIGHT = 72 * RAD
// The blade level ahead, its edge to the ground.
const DOWN = new Quat().put(Math.SQRT1_2, 0, 0, Math.SQRT1_2)

// What is still left of where a value was and how fast it went, when something else took it over: the smoothest curve to
// nothing.
class Fade {
	lasts = 1
	time = 1

	start(lasts: number) {
		this.time = 0
		this.lasts = lasts
	}

	add(out: Vec, from: Vec, speed: Vec) {
		const u = this.time / this.lasts
		if (u >= 1) return out
		const rest = 1 - u
		const cube = rest * rest * rest
		const place = 1 + 3 * u + 6 * u * u
		const turn = 1 + 3 * u
		return out.put(
			out.x + cube * (from.x * place + speed.x * this.lasts * u * turn),
			out.y + cube * (from.y * place + speed.y * this.lasts * u * turn),
			out.z + cube * (from.z * place + speed.z * this.lasts * u * turn)
		)
	}

	keep(tape: Tape) {
		tape.keep(this, 'lasts', 'time')
	}
}

// One part of the pose: what is asked for, where it is, how fast it goes, and what fades of the move before.
class Channel {
	readonly now: Vec
	readonly speed = new Vec()
	private readonly fade: Fade
	readonly from = new Vec()
	readonly fast = new Vec()
	private readonly was = new Vec()
	private readonly wish: Vec

	constructor(fade: Fade, wish: Vec, now: Vec) {
		this.fade = fade
		this.now = now
		this.wish = wish
	}

	take() {
		this.from.difference(this.now, this.wish)
		this.fast.set(this.speed)
	}

	move(dt: number, options: {readonly first: boolean}) {
		this.was.set(this.now)
		this.fade.add(this.now.set(this.wish), this.from, this.fast)
		if (options.first) {
			this.speed.put(0, 0, 0)
		} else {
			this.speed.put((this.now.x - this.was.x) / dt, (this.now.y - this.was.y) / dt, (this.now.z - this.was.z) / dt)
		}
	}

	keep(tape: Tape) {
		tape.keep(this, 'now', 'speed', 'from', 'fast')
	}
}

// What blows and the weapon's weight leave in a part: it swings back by itself.
class Kicked {
	readonly at = new Vec()
	readonly speed = new Vec()
	private readonly loose: number
	private readonly stiff: number

	constructor(stiff: number, loose: number) {
		this.loose = loose
		this.stiff = stiff
	}

	private pull(at: number, speed: number, dt: number) {
		return speed + (-at * this.stiff * this.stiff - 2 * this.loose * this.stiff * speed) * dt
	}

	swing(dt: number) {
		this.speed.put(
			this.pull(this.at.x, this.speed.x, dt),
			this.pull(this.at.y, this.speed.y, dt),
			this.pull(this.at.z, this.speed.z, dt)
		)
		this.at.add(this.speed, dt)
	}

	keep(tape: Tape) {
		tape.keep(this, 'at', 'speed')
	}
}

export class Bearing {
	// The weapon's turn and speed as the move wants them, seen from the chest.
	readonly bladeSpeed = new Vec()
	readonly bladeTurn = new Quat()
	carry = 0
	coil = 0
	readonly heading = new Quat()
	high = 0
	readonly jolts = {
		chest: new Kicked(12.5, 0.42),
		head: new Kicked(11, 0.42),
		hips: new Kicked(14, 0.42),
		place: new Kicked(13, 0.6)
	}
	readonly leanSpeed = new Vec()
	liftSpeed = 0
	readonly lookSpeed = new Vec()
	readonly now = new Pose()
	// How the trunk turns on top of where he heads.
	readonly sway = new Quat()

	readonly bladeFrom = new Vec()
	readonly bladeFast = new Vec()
	private readonly body: Body
	carrySpeed = 0
	// How far his left hand has left the grip.
	loose = 0
	private readonly chest = new Quat()
	readonly fade = new Fade()
	private readonly gait = {bob: 0, chest: 0, goes: 0, hips: 0, late: 0, nod: 0, sway: 0}
	private readonly head = new Quat()
	highSpeed = 0
	private readonly hips = new Quat()
	hipsFollow = 0
	readonly lean = new Vec()
	lift = 0
	readonly look = new Vec()
	private readonly place = new Vec()
	private readonly pulled = new Vec()
	readonly shift = new Vec()
	readonly shiftSpeed = new Vec()
	sunk = 0
	takeover = 0
	private readonly trunk = new Vec()
	private readonly turn = new Quat()
	private readonly wish = new Pose()
	private readonly wishTurn = new Quat()

	private readonly channels = {
		chest: new Channel(this.fade, this.wish.chest, this.now.chest),
		grip: new Channel(this.fade, this.wish.grip, this.now.grip),
		hips: new Channel(this.fade, this.wish.hips, this.now.hips),
		look: new Channel(this.fade, this.wish.look, this.now.look),
		palm: new Channel(this.fade, this.wish.palm, this.now.palm),
		place: new Channel(this.fade, this.wish.place, this.now.place)
	}
	private readonly parts: readonly Channel[]

	constructor(body: Body) {
		this.body = body
		this.look.x = body.yaw
		this.parts = Record.values(this.channels)
	}

	// The next step takes over from here, in so many seconds.
	hold(seconds: number) {
		this.takeover = seconds
	}

	still() {
		for (const part of this.parts) part.speed.put(0, 0, 0)
	}

	// Of a move: the pose of its moment, trembling when it is held back for long.
	private ask(act: Act) {
		act.def.keys.write(this.wish, act.t)
		act.def.fit(this.wish, act.def, act.t)
		if (act.held > 0) {
			const share = smaller(1, act.held) * (act.def.pin ? 0.3 : 1)
			this.wish.place.y -= 0.03 * share
			this.wish.blade.y += exactSin(this.body.time * 47) * 0.006 * share
			this.wish.grip.x += exactSin(this.body.time * 53) * 0.003 * share
		}
		// He sways on his knee.
		if (act.halt && act.kneels) {
			const share = ease((act.t - act.def.gives) / 0.5) * (1 - ease((act.t - act.def.rises + 0.2) / 0.3))
			this.wish.hips.z += this.body.noise.drift(0, this.body.time * 0.9) * 5 * RAD * share
			this.wish.chest.z += this.body.noise.drift(3, this.body.time * 1.1) * 5 * RAD * share
			this.wish.chest.y += this.body.noise.drift(1, this.body.time * 0.8) * 5 * RAD * share
			this.wish.place.x += this.body.noise.drift(2, this.body.time * 0.7) * 0.045 * share
			this.wish.place.z += this.body.noise.drift(4, this.body.time * 0.6) * 0.03 * share
			this.wish.look.x += this.body.noise.drift(4, this.body.time * 0.8) * 9 * RAD * share
			this.wish.look.y += this.body.noise.drift(5, this.body.time) * 7 * RAD * share
		}
		if (act.level > 0) {
			const share = act.level * smooth(act.t, 0.28, 0.36) * (1 - smooth(act.t, 0.56, 0.8))
			this.wish.place.y -= 0.06 * share
			this.wish.place.z += 0.1 * share
			this.wish.chest.y += 6 * RAD * share
		}
	}

	// Of nothing: he stands or walks, never quite still.
	private rest() {
		this.body.kind.carry.write(this.wish, this.carry)
		if (this.body.guarding) {
			this.wish.place.y -= 0.13
			this.wish.chest.x += 0.24
			this.wish.grip.y += 0.34
			this.wish.grip.z += 0.19
			this.wish.blade.z -= 0.85
		}
		const turning = this.carry * smaller(1, Math.abs(this.body.yawSpeed) / 7)
		this.wish.blade.y += 0.32 * turning
		this.wish.blade.x += 0.22 * turning
		this.wish.grip.z += 0.03 * turning
		const calm = 1 - smooth(this.body.feet.pace, 0.3, 2)
		this.wish.place.x += this.body.noise.drift(0, this.body.time * 0.7) * 0.045 * calm
		this.wish.place.z += this.body.noise.drift(1, this.body.time * 0.6) * 0.035 * calm
		this.wish.place.y +=
			(this.body.noise.drift(2, this.body.time * 0.9) * 0.016 -
				0.02 +
				0.012 * exactSin(this.body.time * 2.6) * (0.6 + 0.4 * this.body.noise.drift(4, this.body.time * 0.4))) *
			calm
		this.wish.hips.z += this.body.noise.drift(0, this.body.time * 0.7) * 2.4 * RAD * calm
		this.wish.hips.x += this.body.noise.drift(3, this.body.time * 0.6 - 0.3) * 3 * RAD * calm
		this.wish.chest.x += this.body.noise.drift(3, this.body.time * 0.6) * 5 * RAD * calm
		this.wish.chest.z += this.body.noise.drift(0, this.body.time * 0.55 - 0.25) * -1.6 * RAD * calm
		this.settle(this.body.peace * this.carry * calm)
		const spent = ease(this.body.tired)
		if (spent > 0) {
			// Who runs by nature sags only where he stands.
			this.wish.towards(this.body.kind.spent, this.body.kind.runs ? spent * calm : spent, spent)
			this.wish.hips.z += this.body.noise.drift(0, this.body.time * 1.3) * 3 * RAD * spent
			this.wish.place.x += this.body.noise.drift(2, this.body.time * 0.8) * 0.03 * spent
		}
		if (this.body.rooted !== 0) this.spinAlong()
		this.wish.blade.x += this.body.noise.drift(4, this.body.time * 0.9) * 7 * RAD
		this.wish.blade.y += this.body.noise.drift(5, this.body.time * 0.8) * 5 * RAD
		this.wish.grip.x += this.body.noise.drift(1, this.body.time * 0.7) * 0.02
		this.wish.grip.y += this.body.noise.drift(4, this.body.time * 0.6) * 0.018
		const lead = this.body.leadShare * (1 - smaller(1, this.carry * 1.6))
		this.wish.hips.x += 40 * RAD * lead
		// A sword on the shoulder does not turn with the feet: it would come round into the neck.
		if (!this.body.kind.foe) return
		this.wish.chest.x += 22 * RAD * lead
		this.wish.grip.x += 0.07 * lead
		this.wish.blade.x -= 3 * RAD * lead
	}

	// With no enemy near a hero stands low on bent knees, one shoulder ahead, and the point of his sword rests beside him.
	// An enemy finds him on guard, so that no blow starts from here.
	private settle(calm: number) {
		this.wish.place.y -= 0.17 * calm
		this.wish.hips.y += 5 * RAD * calm
		this.wish.chest.y += 8 * RAD * calm
		this.wish.chest.x -= 10 * RAD * calm
		this.wish.look.y -= 10 * RAD * calm
		this.wish.grip.x -= 0.18 * calm
		this.wish.grip.y -= 0.3 * calm
		this.wish.blade.x += 102 * RAD * calm
		this.wish.blade.y -= 4 * RAD * calm
		this.wish.blade.z += 36 * RAD * calm
	}

	// His left hand hangs loose beside him while the sword rests, and is back on the grip before a blow starts.
	loosen(dt: number) {
		const wanted =
			this.body.act.on || this.body.alt > 0
				? 0
				: this.body.peace * this.carry * (1 - smooth(this.body.feet.pace, 0.3, 2))
		this.loose += (wanted - this.loose) * (1 - exactExp(-dt * (wanted < this.loose ? 30 : 7)))
		if (this.loose < 0.001) return
		const [left] = this.body.rig.arms
		this.body.rig.chest.point(this.place, 0.34 * this.body.k, -0.2 * this.body.k, 0.14 * this.body.k)
		left.grip.between(left.grip, this.place, this.loose)
		left.reachOut()
	}

	// Spun faster than he can turn: from the hips up he goes along.
	private spinAlong() {
		const x = this.body.swayX * this.body.rooted
		const z = this.body.swayZ * this.body.rooted
		this.wish.place.y -= 0.09 * this.body.rooted
		this.wish.place.x += 0.07 * x
		this.wish.place.z += 0.06 * z
		this.wish.hips.y += 0.06 * z
		this.wish.hips.x += 0.16 * x
		this.wish.chest.x += 0.6 * x
		this.wish.chest.y += 0.16 * z
		this.wish.chest.z -= 0.14 * x
		this.wish.look.x += 0.55 * x
		this.wish.grip.x += 0.05 * x
		this.wish.blade.x += 0.3 * x
	}

	// A thumb has landed: hands and blade draw back before anything else.
	private coilUp(dt: number) {
		this.coil += clamp((this.body.ready ? 1 : 0) - this.coil, -dt * 9, dt * 19)
		const share = this.body.act.on ? 0 : ease(this.coil)
		if (share === 0) return
		this.wish.look.x -= 0.06 * share
		this.wish.look.y += 0.05 * share
		this.wish.place.y -= 0.035 * share
		this.wish.hips.y += 3 * RAD * share
		this.wish.chest.x -= 13 * RAD * share
		this.wish.hips.x -= 5 * RAD * share
		this.wish.grip.x -= 0.05 * share
		this.wish.grip.y += 0.05 * share
		this.wish.grip.z -= 0.06 * share
		this.wish.blade.x -= 22 * RAD * share
		this.wish.blade.y += 34 * RAD * share
		this.wish.grip.y += 0.1 * share
	}

	// A blow differs by where it came from, how strong it was and whether it drove down or up.
	private bear(act: Act) {
		const lasts = act.def.bears === 0 ? act.def.dur : act.def.bears
		const early = ease(act.t / 0.075) * (1 - ease((act.t - 0.17) / larger(0.2, lasts - 0.2))) * act.hit.power
		const late = ease((act.t - 0.03) / 0.1) * (1 - ease((act.t - 0.24) / larger(0.2, lasts - 0.26))) * act.hit.power
		const by: Handling['hitPose'] = this.body.feel.hitPose
		const back = larger(0, -act.hit.z)
		const on = larger(0, act.hit.z)
		const down = larger(0, -act.hit.up)
		const lifts = act.hit.up > 0
		this.wish.place.x += act.hit.x * by.place.aside * early
		this.wish.place.z += act.hit.z * by.place.ahead * early
		this.wish.place.y -= (by.place.sinks + by.place.driven * down) * late
		this.wish.hips.x += act.hit.side * by.hips.turn * early
		this.wish.hips.y += (-by.hips.back * back + by.hips.on * on) * early
		this.wish.hips.z -= act.hit.x * by.hips.aside * early
		this.wish.chest.x += act.hit.side * by.chest.turn * early
		this.wish.chest.y +=
			(-by.chest.back * back * (lifts ? by.chest.lifted : by.chest.level) + by.chest.on * on) * early +
			down * by.chest.driven * late
		this.wish.chest.z -= act.hit.x * by.chest.aside * early
		this.wish.look.x += act.hit.side * -by.head.turn * early
		this.wish.look.y += (lifts ? -by.head.lifted : by.head.driven * down) * late
		// On his back the door covers him.
		if (act.def.lying && this.body.rig.build.weapon.gate) return
		this.wish.grip.x += act.hit.x * by.hands.aside * early
		this.wish.grip.y += (lifts ? by.hands.lifted : -by.hands.sinks) * early
		this.wish.blade.x += act.hit.side * by.blade.turn * early
		this.wish.blade.y += (lifts ? by.blade.lifted : -by.blade.sinks) * early
	}

	// He waits for whom he cannot get at, low.
	private crouch() {
		const q = ease(this.body.low) * (this.body.act.on ? 0.4 : 1)
		this.wish.place.y -= 0.09 * q
		this.wish.hips.y += 7 * RAD * q
		this.wish.chest.y += 9 * RAD * q
		if (Option.isSome(this.body.rig.build.cage)) return
		this.wish.grip.y -= 0.06 * q
		this.wish.blade.y -= 34 * RAD * q
	}

	private source(dt: number) {
		if (this.body.act.on) this.ask(this.body.act)
		else this.rest()
		if (this.body.low > 0.001) this.crouch()
		this.coilUp(dt)
		if (this.body.act.hit.power !== 0) this.bear(this.body.act)
		const breath = exactSin(this.body.breath)
		const deep = 1 + 1.8 * this.body.tired
		// Into a railing the wall clips the whole stride. Keep both soles down,
		// but let the shoulder take and release the weight of the push.
		if (!this.body.act.on && this.body.feet.mode === 'stand') {
			const brace = this.body.contact.press * (1 + exactSin(this.body.breath * 2))
			this.wish.place.y -= brace * 0.023
			this.wish.chest.y -= brace * 3 * RAD
			this.wish.grip.y += brace * 0.035
		}
		this.wish.chest.y -= breath * 1.1 * RAD * deep
		this.wish.grip.y += breath * 0.007 * deep
		this.wish.blade.y += exactSin(this.body.time * 1.75 - 0.5) * 0.8 * RAD
		if (this.body.act.flies) this.body.hook.trunk(this.wish)
	}

	// Another move begins from where he is; the weapon is taken over from where it really is.
	private takeOver() {
		if (!this.body.first && !this.body.rig.build.weapon.gate) {
			this.turn.product(this.heading, this.sway)
			this.turn.inverse(this.turn)
			this.bladeTurn.product(this.turn, this.body.blade.turn)
			this.bladeSpeed.turned(this.turn, this.body.blade.spin)
			this.place.turned(this.turn, this.body.blade.grip)
			this.now.grip.put(this.place.x / this.body.k, this.place.y / this.body.k, this.place.z / this.body.k)
			this.place.turned(this.turn, this.body.blade.gripSpeed)
			this.channels.grip.speed.put(this.place.x / this.body.k, this.place.y / this.body.k, this.place.z / this.body.k)
			this.body.blade.led = true
		}
		for (const part of this.parts) part.take()
		this.fade.start(this.takeover)
		this.turn.product(this.bladeTurn, this.turn.inverse(this.wishTurn))
		if (this.turn.w < 0) this.turn.put(-this.turn.x, -this.turn.y, -this.turn.z, -this.turn.w)
		this.bladeFrom.log(this.turn)
		this.bladeFast.set(this.bladeSpeed)
		this.takeover = 0
	}

	private follow(dt: number) {
		// A door is turned as it stands; a blade points ahead.
		if (this.body.rig.build.weapon.gate) {
			this.wishTurn.euler(this.wish.blade.x, this.wish.blade.y, this.wish.blade.z)
		} else {
			this.wishTurn.euler(this.wish.blade.x, -this.wish.blade.y, this.wish.blade.z)
			this.wishTurn.product(this.wishTurn, DOWN)
		}
		if (this.takeover > 0) this.takeOver()
		this.fade.time += dt
		for (const part of this.parts) part.move(dt, {first: this.body.first})
		this.now.blade.set(this.wish.blade)
		this.fade.add(this.place.put(0, 0, 0), this.bladeFrom, this.bladeFast)
		this.wishTurn.product(this.turn.exp(this.place), this.wishTurn)
		if (!this.body.first) {
			this.bladeSpeed.log(this.turn.product(this.wishTurn, this.turn.inverse(this.bladeTurn))).scale(1 / dt)
		}
		this.bladeTurn.set(this.wishTurn)
	}

	// Who reels does not lean of his own: the trunk is a weight on top of the hips, kicked by the blow, left behind when the
	// feet catch him, and only slowly held.
	private reel(dt: number, ahead: number, aside: number) {
		const loose = this.body.act.halt ? 1.6 : 1
		const lean: Handling['lean'] = this.body.feel.lean
		this.leanSpeed.x +=
			(-ahead * G * 0.55 - this.lean.x * lean.reels * loose - this.leanSpeed.x * lean.reelsDamps * loose) * dt
		this.leanSpeed.z +=
			(aside * G * 0.55 - this.lean.z * lean.reels * loose - this.leanSpeed.z * lean.reelsDamps * loose) * dt
		this.lean.x = clamp(this.lean.x + this.leanSpeed.x * dt, -0.6, 0.6)
		this.lean.z = clamp(this.lean.z + this.leanSpeed.z * dt, -0.6, 0.6)
	}

	// Up and down a slope.
	private slopeLean(flat: number) {
		if (flat <= 0.2 || this.body.act.on || this.body.alt > 0) return 0
		const lean: Handling['lean'] = this.body.feel.lean
		const rail: Vec = this.body.ground.rail
		const grade = (this.body.velocity.x * rail.x + this.body.velocity.z * rail.z) / flat
		return clamp(grade * lean.slope, -0.1, 0.18) * this.body.envBlend * smooth(flat, 1.5, 5.5)
	}

	// Into speed and turns.
	private leanInto(dt: number, ahead: number, aside: number) {
		const lean: Handling['lean'] = this.body.feel.lean
		const leans: number = this.body.feel.dash.leans
		const flat = exactHypot(this.body.velocity.x, this.body.velocity.z)
		const forward = this.body.seen(this.place, this.body.velocity.x, this.body.velocity.z).z / (flat === 0 ? 1 : flat)
		const wall = this.body.seen(this.pulled, this.body.contact.pressed.x, this.body.contact.pressed.z)
		const runs = this.body.act.on
			? 0
			: bySpeed(this.body.feet.pace, lean.runs) * RAD * smooth(forward, -0.5, 0.8) * this.body.feet.gone
		const towards =
			this.body.contact.press * -wall.z * 0.14 +
			this.body.dash * larger(-0.12, exactCos(this.body.act.dir) * leans) +
			(1 - this.body.dash) *
				clamp(
					runs + this.slopeLean(flat) + (ahead < 0 ? ahead * lean.brakes : smaller(ahead, 1.3) * lean.ahead),
					-0.3,
					0.62
				)
		const over =
			this.body.contact.press * wall.x * 0.3 -
			this.body.dash * exactSin(this.body.act.dir) * leans +
			(1 - this.body.dash) * clamp(-aside * lean.aside, -lean.aside, lean.aside)
		this.leanSpeed.x += ((towards - this.lean.x) * lean.stiff - this.leanSpeed.x * lean.damps) * dt
		this.leanSpeed.z += ((over - this.lean.z) * lean.stiff - this.leanSpeed.z * lean.damps) * dt
		this.lean.x += this.leanSpeed.x * dt
		this.lean.z += this.leanSpeed.z * dt
	}

	private carries(pace: number) {
		if (this.body.kind.runs) return smooth(pace, 1, 4)
		if (this.body.kind.foe) return 0.55 * smooth(pace, 2, 3.5)
		// With nobody to face he stands at ease, the sword low behind him.
		if (!this.body.locked && !this.body.guarding) return 1
		return smooth(pace, 2, 3.6) * 0.8 + smooth(pace, 4.6, 6) * 0.2
	}

	// A blow close to the ground: the point follows what lies under it, up and down a slope.
	private skim(act: Act) {
		if (act.def.skim.high === 0 || this.body.first) return
		const share =
			smooth(act.t, act.def.skim.from, act.def.skim.from + 0.08) *
			(1 - smooth(act.t, act.def.skim.to - 0.1, act.def.skim.to))
		const low = this.body.ground.beneath(this.body.blade.tip.x, this.body.blade.tip.z) + act.def.skim.high
		const pitch = exactAsin(clamp((low - this.body.blade.held.y) / this.body.rig.build.weapon.to, -0.8, 0.5))
		this.wish.blade.y += (pitch - this.wish.blade.y) * share
	}

	// Along a wall the weapon stands up at his side, out of the stones.
	private tuck() {
		if (this.body.act.on || this.body.kind.foe || Array.isReadonlyArrayEmpty(this.body.contact.touches)) return
		this.wish.blade.y = larger(this.wish.blade.y, UPRIGHT)
	}

	pose(dt: number) {
		const pace: number = this.body.feet.pace
		// How the weapon is carried follows the speed, at the weapon's own pace.
		this.carrySpeed +=
			(((this.body.act.on ? this.carry : this.carries(pace)) - this.carry) * 62 - this.carrySpeed * 14.5) * dt
		this.carry += this.carrySpeed * dt
		this.source(dt)
		this.skim(this.body.act)
		this.tuck()
		this.follow(dt)
		const felt = this.body.seen(this.place, this.body.felt.x, this.body.felt.z)
		const ahead = felt.z / G
		const aside = felt.x / G
		if (this.body.act.kneels) this.reel(dt, ahead, aside)
		else this.leanInto(dt, ahead, aside)
		for (const part of [this.jolts.place, this.jolts.hips, this.jolts.chest, this.jolts.head]) part.swing(dt)
		this.walkAlong(pace)
		this.turnTrunk(dt, pace)
		this.raise(dt, this.reachable(ahead, aside, pace))
		this.liftSpeed += (-this.lift * this.body.feel.fall.dipsStiff - this.liftSpeed * this.body.feel.fall.dipsDamps) * dt
		this.lift += this.liftSpeed * dt
		this.shift.x = clamp(this.shift.x + this.shiftSpeed.x * dt, -0.2, 0.2)
		this.shift.z = clamp(this.shift.z + this.shiftSpeed.z * dt, -0.24, 0.24)
		this.body.local(
			this.place,
			this.now.place.x * this.body.k +
				this.jolts.place.at.x +
				this.shift.x +
				0.02 * this.gait.sway * this.gait.goes * this.body.k,
			this.now.place.z * this.body.k + this.jolts.place.at.z + this.shift.z
		)
		this.place.add(this.body.place)
		const bob = bySpeed(pace, this.body.feel.gait.bob) * this.gait.bob * this.gait.goes * this.body.k
		this.place.y =
			this.body.place.y +
			this.body.ground.ride +
			this.high +
			this.body.alt +
			this.jolts.place.at.y +
			(this.lift + bob) * (1 - smooth(exactHypot(this.body.ground.rail.x, this.body.ground.rail.z), 0.06, 0.24))
		if (!this.body.act.on && this.gait.goes === 0) this.place.y = larger(this.place.y, this.body.place.y + 0.3)
		this.lookOut(dt)
		this.body.rig.ground = this.body.place.y
		this.body.ground.incline(dt, this.place, [this.hips, this.chest, this.head])
		this.body.rig.trunk(this.place, this.hips, this.chest, this.head)
		if (this.body.rig.buried === 0) return
		this.place.y += this.body.rig.buried
		this.body.rig.trunk(this.place, this.hips, this.chest, this.head)
	}

	// The gait's own turning: hips against chest.
	private walkAlong(pace: number) {
		const phase = this.body.feet.phase * 2 * Math.PI
		const middle = this.body.feet.duty * Math.PI
		this.gait.goes = this.body.kind.glides ? 0 : this.body.feet.gone
		this.gait.bob = exactCos(2 * (phase - middle))
		this.gait.sway = exactCos(phase - middle)
		this.gait.hips = -bySpeed(pace, this.body.feel.gait.hips) * RAD * exactCos(phase - 0.12) * this.gait.goes
		this.gait.chest = bySpeed(pace, this.body.feel.gait.chest) * RAD * exactCos(phase - 0.42) * this.gait.goes
		this.gait.nod = exactCos(2 * (phase - middle) - 0.8)
		this.gait.late = exactCos(phase - middle - 0.35)
	}

	private turnTrunk(dt: number, pace: number) {
		const goes = this.body.act.def.dash ? 1 : this.gait.goes * smooth(pace, 0.4, 1.8)
		this.hipsFollow += (goes - this.hipsFollow) * (1 - exactExp(-dt * 22))
		this.hips.euler(
			this.body.yaw +
				this.now.hips.x * (1 - this.hipsFollow) +
				this.body.twist * this.hipsFollow +
				this.jolts.hips.at.x +
				this.gait.hips +
				this.body.eager * 0.12,
			this.now.hips.y + this.jolts.hips.at.y + this.lean.x * 0.55,
			this.now.hips.z + this.jolts.hips.at.z + this.lean.z * 0.55 + 3.2 * RAD * this.gait.sway * this.gait.goes
		)
		this.trunk.put(
			this.jolts.chest.at.x + this.gait.chest + this.body.eager * 0.3,
			this.jolts.chest.at.y + this.lean.x + 2.2 * RAD * this.gait.nod * this.gait.goes * smooth(pace, 0, 3),
			this.jolts.chest.at.z + this.lean.z - 2.2 * RAD * this.gait.late * this.gait.goes
		)
		this.chest.euler(
			this.body.yaw + this.now.chest.x + this.trunk.x,
			this.now.chest.y + this.trunk.y,
			this.now.chest.z + this.trunk.z
		)
		this.sway.euler(this.trunk.x * 0.85, this.trunk.y * 0.8, this.trunk.z * 0.85)
		this.heading.euler(this.body.yaw, 0, 0)
	}

	// Height of the hips: what the legs can reach.
	private reachable(ahead: number, aside: number, pace: number) {
		const nominal =
			1.03 * this.body.k +
			this.now.place.y * this.body.k +
			lerp(-0.045, bySpeed(pace, this.body.feel.gait.high), this.gait.goes) * this.body.k -
			smaller(1.6, exactHypot(ahead < 0 ? ahead * 1.7 : ahead, aside)) *
				0.078 *
				this.body.k *
				larger(this.gait.goes, 0.5)
		if (this.body.feet.mode === 'go' || this.body.kind.glides || (this.body.dead && this.body.act.def.lying)) {
			return nominal
		}
		return Array.reduce(this.body.feet.pair, nominal, (top, foot) => {
			if (!foot.down) return top
			const ankle = foot.stand(this.pulled, (this.body.act.on ? 40 : 26) * RAD)
			const d = exactHypot(this.body.place.x - ankle.x, this.body.place.z - ankle.z) - this.body.rig.build.hip * 0.7
			const leg = (this.body.rig.build.thigh + this.body.rig.build.shin) * 0.985
			return smaller(
				top,
				ankle.y -
					this.body.place.y -
					this.body.ground.ride -
					this.body.rig.build.hipY +
					Math.sqrt(larger(0.05, leg * leg - d * d))
			)
		})
	}

	private raise(dt: number, top: number) {
		if (this.body.first) this.high = top
		const stiff = this.body.act.def.dash ? 2.4 : 1
		if (
			this.body.act.kneels &&
			this.body.act.t > this.body.act.def.gives &&
			this.body.act.t < this.body.act.def.rises
		) {
			this.sink(dt)
		} else {
			this.highSpeed += ((top - this.high) * 420 * stiff * stiff - this.highSpeed * 38 * stiff) * dt
		}
		this.high += this.highSpeed * dt
	}

	// A leg gives in: the hips fall as fast as the other leg lets them, the knee stops them, and they come to rest on it.
	private sink(dt: number) {
		const knee = this.body.rig.legs[this.body.act.def.kneel === 0 ? 0 : 1].shin.at
		const gap = knee.y - (0.055 * this.body.k + this.body.ground.under(knee.x, knee.z))
		if (this.body.act.halt) {
			// On steps the knee goes on down to the tread it is over.
			if (gap < 0.3) this.sunk = clamp(this.sunk - (gap - 0.008) * dt * 9, 0.37 * this.body.k, 0.56 * this.body.k)
			this.highSpeed += ((this.sunk - this.high) * 300 - this.highSpeed * 22) * dt
			return
		}
		this.highSpeed = larger(this.highSpeed - G * 0.8 * dt, -2.4)
		if (gap >= 0.012 && this.high >= 0.37 * this.body.k) return
		this.body.act.halt = true
		this.sunk = this.high - 0.012
		this.jolts.chest.speed.y += -this.highSpeed * 2.6
		this.jolts.head.speed.y += -this.highSpeed * 2.2
		this.highSpeed *= -0.12
		this.body.velocity.scale(0.3)
	}

	// The head keeps calm and looks where it matters, before the body turns.
	private lookOut(dt: number) {
		const middle = this.body.yaw + this.now.chest.x + this.trunk.x
		const free =
			exactHypot(this.body.want.x, this.body.want.z) > this.body.feel.stick.goes
				? exactAtan2(this.body.want.x, this.body.want.z)
				: this.body.yaw + this.body.noise.drift(2, this.body.time * 0.4) * 0.35
		const yaw = this.body.sees
			? exactAtan2(this.body.sight.x - this.body.place.x, this.body.sight.z - this.body.place.z)
			: free
		const pitch = this.body.sees
			? -exactAtan2(
					this.body.sight.y - this.body.place.y - 1.55 * this.body.k,
					exactHypot(this.body.sight.x - this.body.place.x, this.body.sight.z - this.body.place.z)
				)
			: 0
		const aside = wrap(middle + clamp(wrap(yaw - middle), -1.1, 1.1) + this.now.look.x - this.look.x)
		const down = clamp(pitch, -0.4 - 0.35 * this.body.low, 0.5) + this.now.look.y + 0.06 - this.look.y
		const turn: Handling['turn'] = this.body.feel.turn
		this.lookSpeed.x += (aside * turn.head - this.lookSpeed.x * turn.headDamps) * dt
		this.lookSpeed.y += (down * turn.head - this.lookSpeed.y * turn.headDamps) * dt
		this.look.add(this.lookSpeed, dt)
		// A trunk that turns faster than the head follows takes it along: it never comes round the other side.
		const lag = wrap(this.look.x - middle)
		if (Math.abs(lag) > 2) this.look.x = middle + clamp(lag, -2, 2)
		this.head.euler(
			middle + clamp(lag, -1.2, 1.2) + this.jolts.head.at.x,
			this.look.y + this.jolts.head.at.y + (this.now.chest.y + this.trunk.y) * 0.15,
			(this.now.chest.z + this.trunk.z) * 0.3 + this.jolts.head.at.z
		)
		const angle = this.head.angle(this.chest)
		const most = 1.12 - 0.2
		if (angle > most) {
			this.head.blend(this.chest, this.head, (most + 0.2 * (1 - exactExp((most - angle) / 0.2))) / angle)
		}
		// Nothing holds it up any more.
		if (this.body.slack > 0) this.head.blend(this.head, this.chest, this.body.slack * 0.94)
	}

	// The hips go where the centre of mass comes to lie over the feet's middle.
	balance(centre: Vec) {
		if (this.body.act.def.lying) {
			this.shiftSpeed.put(-6 * this.shift.x, 0, -6 * this.shift.z)
			return
		}
		const off = this.body.seen(this.place, centre.x - this.body.place.x, centre.z - this.body.place.z)
		this.shiftSpeed.put(-off.x * 7, 0, -off.z * 7)
	}

	keep(tape: Tape) {
		tape.keep(this, 'bladeSpeed', 'bladeTurn', 'bladeFrom', 'bladeFast', 'carry', 'carrySpeed', 'coil', 'loose', 'fade')
		tape.keep(this, 'heading', 'high', 'highSpeed', 'hipsFollow')
		for (const part of [this.jolts.place, this.jolts.hips, this.jolts.chest, this.jolts.head]) part.keep(tape)
		tape.keep(this, 'lean', 'leanSpeed', 'lift', 'liftSpeed', 'look')
		this.now.blade.keep(tape)
		tape.keep(this, 'lookSpeed')
		for (const part of this.parts) part.keep(tape)
		tape.keep(this, 'shift', 'shiftSpeed', 'sunk', 'sway', 'takeover')
	}
}
