// Target selection aims the attack, never the camera.
import {Array, Function, Number, Option, Predicate} from 'effect'

import {RAD, bearing} from './framing.ts'
import type {Framing} from './framing.ts'
import type {Player} from './hands.ts'
import type {Sight} from './sight.ts'

import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger} from '#rules/math.ts'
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
	yaw: number
	private free = 9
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
	pitch = TILT
	lock = Option.none<Fighter>()
	constructor(sight: Sight, view: Framing, yaw: number) {
		this.sight = sight
		this.view = view
		this.yaw = yaw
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
		if (input.turning || input.x !== 0 || input.y !== 0) this.free = 0
		if (Option.isSome(this.lock)) this.pull -= input.x * TURN
		if (input.x !== 0) this.yaw = bearing(this.yaw - input.x * TURN)
		this.pitch = clamp(this.pitch + input.y * TURN * 0.6, UP, DOWN)
	}

	choose(player: Player, dt: number) {
		const loads = player.charging || (player.me.act.name === 'heavy' && player.me.act.t < player.me.act.def.bite[1])
		const press = loads && !this.loads
		this.loads = loads
		this.ban -= dt
		this.free += dt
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
		return active && range(player.me, held) <= 14 && this.hid <= 1 && this.view.seen(held.rig.chest.at)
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
}
