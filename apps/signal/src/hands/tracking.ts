// The same lock drives the player, the view, the life mark and the hook. Choose
// it before the fight steps, and follow the bodies after they move.
import {Array, Function, pipe, Number, Option, Predicate} from 'effect'

import {RAD, Spring, bearing} from './framing.ts'
import type {Framing} from './framing.ts'
import type {Player} from './hands.ts'
import type {Sight} from './sight.ts'
import type {Framed} from './subject.ts'

import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, FRIENDS} from '#rules/wire.ts'

const TURN = 0.0072
const TILT = 11 * RAD
const UP = -14 * RAD
const DOWN = 40 * RAD
const SLOTS = Array.range(FRIENDS, Number.decrement(ACTORS))

function range(hero: Fighter, enemy: Fighter) {
	return Math.hypot(enemy.place.x - hero.place.x, enemy.place.z - hero.place.z)
}

function there(hero: Fighter, enemy: Fighter) {
	return !enemy.dead && enemy.ink < 0.6 && !hero.dead
}

export class Tracking {
	private readonly sight: Sight
	private readonly view: Framing
	private readonly pan = new Spring()
	private free = 9
	private walks = 0
	private pull = 0
	private toggle = false
	private manual = false
	private cycle = 0
	private flick = 0
	private cool = 0
	private ban = 0
	private hid = 0
	private loads = false
	private heard = 0
	private course = 0
	private mine = TILT
	private vertical = 0
	private horizontal = 0
	private held = 0
	private freed = 1
	private prior = 0
	private readonly released = new Vec()
	framed = Option.none<Framed>()
	private readonly enemyAt = new Vec()
	direction = 0
	private returned = -1e9
	private readonly was = new Vec(1e9)
	private readonly x = new Spring()
	private readonly z = new Spring()
	private readonly high = new Spring()
	readonly velocity = new Vec()
	pitch = TILT
	lock = Option.none<Fighter>()
	rest = 0
	constructor(sight: Sight, view: Framing, yaw: number) {
		this.sight = sight
		this.view = view
		this.pan.reset(yaw)
		this.prior = yaw
	}

	// A wall may change the shot, not the course of a held stick.
	get yaw() {
		return this.direction === 0 && Option.isNone(this.lock) ? this.wanted : this.view.yaw
	}
	get wanted() {
		return this.pan.value
	}
	get speed() {
		return this.pan.speed
	}
	get slot() {
		return Option.match(this.lock, {onNone: Function.constant(-1), onSome: enemy => enemy.slot})
	}

	turn(input: {
		readonly manual?: boolean
		readonly toggle?: boolean
		readonly turning: boolean
		readonly wheel?: number
		readonly x: number
		readonly y: number
	}) {
		this.manual = input.manual === true
		this.toggle = input.toggle === true
		this.cycle = input.wheel ?? 0
		if (this.manual && Option.isSome(this.lock)) {
			this.flick += input.x
			if (Math.abs(this.flick) > 33 && this.cool <= 0) this.cycle = Math.sign(this.flick)
			return
		}
		this.flick = 0
		this.panBy(input)
	}
	private panBy(input: {readonly turning: boolean; readonly x: number; readonly y: number}) {
		if (input.turning || input.x !== 0 || input.y !== 0) {
			this.free = 0
			this.walks = 0
		}
		if (input.turning) this.pan.speed = 0
		if (input.x !== 0 && Option.isNone(this.lock)) {
			const sign = -Math.sign(input.x)
			if (this.direction !== sign) {
				this.pan.reset(this.view.yaw)
				this.prior = this.view.yaw
				this.horizontal = 0
			}
			this.direction = sign
		}
		if (Option.isSome(this.lock)) this.pull -= input.x * TURN
		else this.horizontal -= input.x * TURN
		this.vertical += input.y * TURN * 0.6
	}

	choose(player: Player, dt: number) {
		const loads = player.charging || (player.me.act.name === 'heavy' && player.me.act.t < player.me.act.def.bite[1])
		const press = loads && !this.loads
		this.loads = loads
		this.ban -= dt
		const drag = this.free > 0 ? 5 : 2
		this.pull = loads ? 0 : this.pull * Math.exp(-dt * drag)
		const held = Option.getOrUndefined(this.lock)
		if (this.manual) {
			this.select(player, dt)
		} else if (Predicate.isNotUndefined(held)) {
			if (!this.stays(player, held, dt)) this.lock = Option.none()
		} else if (!loads || press) {
			this.lock = this.take(player, {press})
			this.hid = 0
		}
		if (!loads) {
			const y = player.me.place.y + larger(0, player.me.alt)
			this.lock = Option.filter(this.lock, enemy => Math.abs(enemy.place.y + larger(0, enemy.alt) - y) <= 3.5)
		}
		this.heard = player.strikes
		if (Option.isNone(this.lock)) this.pull = 0
	}

	// A mouse or controller explicitly owns the lock. Cycle by screen
	// direction, wrapping at the last visible enemy.
	private select(player: Player, dt: number) {
		this.cool -= dt
		this.flick *= Math.exp(-dt * 12)
		this.pull = 0
		const held = Option.getOrUndefined(this.lock)
		if (Predicate.isNotUndefined(held) && (this.toggle || !this.stays(player, held, dt))) {
			this.lock = Option.none()
			return
		}
		if (!this.toggle && (Predicate.isUndefined(held) || this.cycle === 0)) return
		const best = {score: Infinity}
		function angle(enemy: Fighter) {
			return Math.atan2(enemy.place.x - player.me.place.x, enemy.place.z - player.me.place.z)
		}
		Array.forEach(SLOTS, slot => {
			const enemy = Option.getOrUndefined(player.foe(slot))
			if (
				Predicate.isUndefined(enemy) ||
				enemy === held ||
				!there(player.me, enemy) ||
				range(player.me, enemy) > 14 ||
				!this.view.seen(enemy.rig.chest.at) ||
				this.sight.between(player.me, enemy) ||
				this.sight.walled(enemy)
			) {
				return
			}
			const score = Predicate.isUndefined(held)
				? Math.abs(bearing(angle(enemy) - this.view.yaw)) + range(player.me, enemy) * 0.02
				: ((angle(held) - angle(enemy)) * this.cycle + 2 * Math.PI) % (2 * Math.PI)
			if (score >= best.score) return
			best.score = score
			this.lock = Option.some(enemy)
			this.hid = 0
		})
		this.flick = 0
		this.cool = 0.24
	}
	private stays(player: Player, held: Fighter, dt: number) {
		const elapsed = this.sight.wall ? 2 * dt : dt
		this.hid = this.sight.between(player.me, held) || this.sight.wall ? this.hid + elapsed : 0
		const active = Option.exists(player.foe(held.slot), foe => foe === held) && there(player.me, held)
		if (this.loads) {
			this.hid = 0
			return active
		}
		if (Math.abs(this.pull) > 0.9) {
			this.ban = 2
			return false
		}
		return active && range(player.me, held) <= 14 && this.hid <= 1
	}

	private take(player: Player, state: {readonly press: boolean}) {
		const best = {enemy: Option.none<Fighter>(), least: 8}
		for (const slot of SLOTS) {
			const enemy = Option.getOrUndefined(player.foe(slot))
			if (Predicate.isNotUndefined(enemy) && there(player.me, enemy)) {
				const d = range(player.me, enemy)
				const near = d < 6 && (state.press || this.free > 0.25)
				if (
					d < best.least &&
					(player.strikes !== this.heard || (this.ban <= 0 && (enemy.act.def.power > 0 || near))) &&
					this.view.seen(enemy.rig.chest.at) &&
					!this.sight.between(player.me, enemy) &&
					!this.sight.walled(enemy)
				) {
					best.enemy = Option.some(enemy)
					best.least = d
				}
			}
		}
		return best.enemy
	}

	follow(hero: Framed, dt: number, at: Vec) {
		const y = hero.place.y + larger(0, hero.alt)
		const fresh =
			this.returned !== hero.ground.returned || Math.hypot(hero.place.x - this.was.x, hero.place.z - this.was.z) > 4
		if (fresh) {
			this.returned = hero.ground.returned
			this.was.put(hero.place.x, y, hero.place.z)
			this.x.reset(hero.place.x)
			this.high.reset(y)
			this.z.reset(hero.place.z)
			this.pan.speed = 0
		}
		if (this.free === 0) this.released.set(hero.place)
		if (Option.isSome(this.lock) || (this.free > 0.3 && this.released.distance(hero.place) > 0.1)) this.direction = 0
		this.free += dt
		this.x.ease(hero.place.x, 11, dt, 1e9, this.was.x)
		this.z.ease(hero.place.z, 11, dt, 1e9, this.was.z)
		this.high.ease(y, smaller(12, 9 + 6 * larger(0, Math.abs(y - this.high.value) - 0.8)), dt, 1e9, this.was.y)
		this.was.put(hero.place.x, y, hero.place.z)
		at.put(this.x.value, this.high.value + 1.6, this.z.value)
		this.velocity.put(this.x.speed, this.high.speed, this.z.speed)
		return fresh
	}

	steer(hero: Framed, at: Vec, dt: number, arm: number, shown: number) {
		const k = (1 - Math.exp(-dt * 18)) * this.freed
		const dx = this.horizontal * k
		const dy = this.vertical * k
		const enemy = Option.getOrUndefined(this.framed)
		if (Predicate.isNotUndefined(enemy)) {
			this.pan.speed += clamp(this.horizontal * 18, -1.5, 1.5)
			this.horizontal = 0
			this.face(this.enemyAt.difference(enemy.place, at), dt, arm, shown)
		} else {
			this.pan.value = bearing(this.pan.value + dx)
			this.horizontal -= dx
			this.mine = clamp(this.mine + dy, UP, DOWN)
			this.drift(hero, dt)
		}
		this.pitch = clamp(this.pitch + dy, UP, DOWN)
		this.vertical -= dy
		this.pan.value = bearing(this.pan.value)
		if (this.walks > 0.8 && this.free > 2.5) this.mine += (TILT - this.mine) * (1 - Math.exp(-dt))
		this.pitch += ((Option.isSome(this.lock) ? 16 * RAD : this.mine) - this.pitch) * (1 - Math.exp(-dt * 3))
	}

	private face(to: Vec, dt: number, arm: number, shown: number) {
		const held = this.view.aspect > 1 ? 7.5 : 6.3
		const yaw = this.wanted
		const speed = this.pan.speed
		const angle = Math.atan2(to.x, to.z)
		const offset = (1.8 / held) * clamp((shown / held) * 1.3, 0.2, 1)
		// Do not chase each step around the hero. Begin moving the shoulder
		// only when the opponent leaves the inner third of the picture.
		const off = bearing(angle + offset - yaw)
		const slack = Math.atan(this.view.aspect * Math.tan(this.view.fov / 2) * 0.35)
		const follow = off - clamp(off, -slack, slack)
		this.pan.ease(yaw + follow, 6 * smaller(1, Math.hypot(to.x, to.z) / 1.8), dt, 0.42)
		const most = (65 * dt) / arm
		const change = this.pan.speed - speed
		if (Math.abs(change) > most && this.pan.speed * change > 0) {
			this.pan.speed = speed + clamp(change, -most, most)
			this.pan.value = yaw + this.pan.speed * dt
		}
	}

	// Ease towards the first direction of travel, not the direction our own
	// turn gives the stick on the next step. Otherwise a straight walk spirals.
	private drift(hero: Framed, dt: number) {
		const go = Math.hypot(this.x.speed, this.z.speed)
		this.walks = go > 1.5 && !hero.act.on ? this.walks + dt : 0
		if (this.walks <= 0.8) {
			const angle = bearing(Math.atan2(this.x.speed, this.z.speed) - this.wanted)
			this.course = this.wanted + 0.65 * Math.sin(angle) * clamp((2.2 - Math.abs(angle)) / 0.6)
		}
		const turn = this.walks > 0.8 ? bearing(this.course - this.wanted) : 0
		this.pan.speed += (turn - this.speed) * (1 - Math.exp(-dt * 5))
		this.pan.value += this.speed * dt
	}

	// Wait for space to turn. A thumb's remaining turn is still owed.
	wait(dt: number, clear: (yaw: number) => boolean, options: {readonly fresh: boolean}) {
		this.rest = 0
		if (this.direction !== 0 && !options.fresh) {
			// A corner can stop a turn, but cannot save up an orbit for later.
			const angle = bearing(this.wanted - this.yaw)
			this.pan.value = bearing(this.yaw + this.direction * clamp(angle * this.direction, 0, 0.24))
			this.prior = this.wanted
			this.freed = 1
			return
		}
		if (!options.fresh) {
			const angle = bearing(this.wanted - this.prior)
			const ok = (share: number) => clear(this.prior + angle * share)
			if (Math.abs(angle) > 1e-4 && this.held < 0.4 && ok(0) && !ok(1)) {
				const by = pipe([0.75, 0.5, 0.25], Array.findFirst(ok), Option.getOrElse(Function.constant(0)))
				this.rest = angle * (1 - by)
				this.pan.value = bearing(this.prior + angle * by)
				if (Option.isSome(this.lock)) this.pan.speed *= 0.9
				else this.horizontal = clamp(this.horizontal + this.rest, -0.6, 0.6)
				this.held += dt
				this.freed = 0
			} else {
				this.held = larger(0, this.held - dt * 0.5)
			}
		}
		this.prior = this.wanted
		if (this.rest === 0) this.freed = smaller(1, this.freed + dt * 6)
	}

	future(at: Vec) {
		const angle = Option.match(this.framed, {
			onNone: () => this.horizontal,
			onSome: foe => bearing(Math.atan2(foe.place.x - at.x, foe.place.z - at.z) - this.wanted)
		})
		return this.wanted + this.rest + clamp(angle, -0.5, 0.5)
	}
}
