// Choose before the fight step; turn towards the two poses actually shown after it.
import {Array, Function, Number, Option, Predicate} from 'effect'

import {RAD, bearing} from './framing.ts'
import type {Framing} from './framing.ts'
import type {Player} from './hands.ts'
import type {Sight} from './sight.ts'
import type {Framed} from './subject.ts'

import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smooth} from '#rules/math.ts'
import {ACTORS, FRIENDS} from '#rules/wire.ts'

const TURN = 0.0072
const TILT = 11 * RAD
export const PITCH_UP = -14 * RAD
export const PITCH_DOWN = 40 * RAD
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
	private toggle = false
	private pick = -1
	private cycle = 0
	private hid = 0
	// Seconds remaining during which camera elasticity yields to manual camera input.
	private manualTimer = 0
	private held = false
	private following = 0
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

	get manual() {
		return this.held || this.manualTimer > 0
	}

	follow(hero: Framed, target: Option.Option<Framed>, dt: number) {
		if (this.held) {
			this.following = 0
			return
		}
		this.manualTimer = larger(0, this.manualTimer - dt)
		const foe = Option.getOrUndefined(target)
		if (this.manual || Predicate.isUndefined(foe)) {
			this.following = 0
			return
		}
		this.following = clamp(this.following + dt / 0.1)
		const turn = dt * smooth(this.following, 0, 1)
		const x = foe.place.x - hero.place.x
		const z = foe.place.z - hero.place.z
		const distance = Math.hypot(x, z)
		// Orbit the hero on the short arc. Limit the turn when a foe passes right through the pivot.
		if (distance > 0.05) {
			const gap = bearing(Math.atan2(x, z) - this.yaw)
			const limit = 7 * turn
			this.yaw = bearing(this.yaw + clamp(gap * (1 - Math.exp(-16 * turn)), -limit, limit))
		}
		// Look over the hood in close quarters, and up or down a slope without chasing every footfall.
		const rise = foe.place.y + foe.alt + foe.ground.ride - (hero.place.y + hero.alt + hero.ground.ride)
		const tilt = TILT + 14 * RAD * smooth(distance, 6, 1) - Math.atan2(rise, larger(4, distance))
		this.pitch += (clamp(tilt, PITCH_UP, PITCH_DOWN) - this.pitch) * (1 - Math.exp(-9 * turn))
	}

	reset(yaw: number) {
		this.yaw = yaw
		this.pitch = TILT
		this.held = false
		this.following = 0
		this.lock = Option.none()
		this.manualTimer = 0
	}
	turn(input: {
		readonly held?: boolean
		readonly pick?: number
		readonly toggle: boolean
		readonly wheel: number
		readonly x: number
		readonly y: number
	}) {
		this.pick = input.pick ?? -1
		this.toggle = input.toggle
		this.cycle = input.wheel
		this.held = input.held === true && Option.isSome(this.lock)
		if (input.x === 0 && input.y === 0) return
		this.manualTimer = Option.isSome(this.lock) ? 0.24 : 1.2
		this.yaw = bearing(this.yaw - input.x * TURN)
		this.pitch = clamp(this.pitch + input.y * TURN * 0.6, PITCH_UP, PITCH_DOWN)
	}
	choose(player: Player, dt: number) {
		const held = Option.getOrUndefined(this.lock)
		function angle(enemy: Fighter) {
			return Math.atan2(enemy.place.x - player.me.place.x, enemy.place.z - player.me.place.z)
		}
		if (this.pick >= 0) {
			if (held?.slot === this.pick) {
				this.lock = Option.none()
				return
			}
			const chosen = Option.getOrUndefined(player.foe(this.pick))
			if (
				Predicate.isNotUndefined(chosen) &&
				there(player.me, chosen) &&
				range(player.me, chosen) <= 14 &&
				this.view.seen(chosen.rig.chest.at) &&
				!this.sight.between(player.me, chosen) &&
				!this.sight.walled(chosen)
			) {
				this.acquire(chosen)
				return
			}
		}
		if (Predicate.isNotUndefined(held) && (this.toggle || !this.stays(player, held, dt))) {
			this.lock = Option.none()
			return
		}
		if (!this.toggle && (Predicate.isUndefined(held) || this.cycle === 0)) return
		const best = {score: Infinity}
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
			this.acquire(enemy)
		})
	}
	private acquire(enemy: Fighter) {
		this.lock = Option.some(enemy)
		this.manualTimer = 0
		this.following = 0
		this.hid = 0
	}

	private stays(player: Player, held: Fighter, dt: number) {
		this.hid = this.sight.between(player.me, held) || this.sight.wall ? this.hid + dt : 0
		return (
			Option.exists(player.foe(held.slot), foe => foe === held) &&
			there(player.me, held) &&
			range(player.me, held) <= 14 &&
			this.hid < 0.5
		)
	}
}
