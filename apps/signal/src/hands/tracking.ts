// Choose before the fight step; turn towards the two poses actually shown after it.
import {Array, Function, Number, Option, Order, Predicate, pipe} from 'effect'

import {feel} from './feel.ts'
import {bearing} from './framing.ts'
import type {Framing} from './framing.ts'
import type {Player} from './hands.ts'
import type {Sight} from './sight.ts'
import type {Framed} from './subject.ts'
import {share} from './swing.ts'

import type {Fighter} from '#rules/fighter.ts'
import {RAD, clamp, larger, smaller, smooth} from '#rules/math.ts'
import {ROPE} from '#rules/passage.ts'
import {ACTORS, FRIENDS} from '#rules/wire.ts'

const ENEMIES = Array.range(FRIENDS, Number.decrement(ACTORS))
const COMRADES = Array.range(0, Number.decrement(FRIENDS))

function range(hero: Fighter, enemy: Fighter) {
	return Math.hypot(enemy.place.x - hero.place.x, enemy.place.z - hero.place.z)
}

function there(hero: Fighter, enemy: Fighter) {
	return !enemy.dead && enemy.ink < 0.6 && !hero.dead
}

// Near enough to lock on to: a boss is that from the edge of its ground, so that he walks in with it before him.
// A friend as far as the rope gets to him.
export function isWithin(hero: Fighter, enemy: Fighter) {
	const foe = enemy.carved ? feel.lock.boss : feel.lock.range
	return range(hero, enemy) <= (enemy.kind.foe ? foe : ROPE.friend)
}

// Whom he is locked to may stay so; a boss until it is gone.
function holds(hero: Fighter, enemy: Fighter) {
	return there(hero, enemy) || (enemy.dead && enemy.carved && enemy.ink < 0.95 && !hero.dead)
}

// Once sighted, he stays with the boss through a pass behind stone, and with anybody who fights him from close by: a trunk
// between them would leave him without a lock when the blow comes. A lock still cannot be acquired through a fin, or kept
// after it leaves.
function hunts(hero: Fighter, held: Fighter) {
	if (held.carved) return held.foe.slot >= 0
	return held.foe === hero && range(hero, held) < feel.lock.near
}

export class Tracking {
	private readonly sight: Sight
	private readonly view: Framing
	yaw: number
	private toggle = false
	private pick = -1
	private cycle = 0
	private hid = 0
	// Seconds until he locks on to the next one, now that whom he was locked to has fallen.
	private passes = 0
	// Seconds remaining during which camera elasticity yields to manual camera input.
	private manualTimer = 0
	private held = false
	private following = 0
	private turning = 0
	pitch = feel.camera.pitch.rest * RAD
	// Radians it looks past the line to whom he is locked to, for there is a wall behind him.
	aside = 0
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
			this.turning = 0
			return
		}
		this.manualTimer = larger(0, this.manualTimer - dt)
		const foe = Option.getOrUndefined(target)
		if (this.manual || Predicate.isUndefined(foe)) {
			this.following = 0
			this.turning = 0
			return
		}
		this.following = clamp(this.following + dt / feel.lock.ramp)
		const turn = dt * smooth(this.following, 0, 1)
		const x = foe.place.x - hero.place.x
		const z = foe.place.z - hero.place.z
		const distance = Math.hypot(x, z)
		// Orbit the hero on the short arc. Limit the turn when a foe passes right through the pivot.
		// A sway of his alone does not move the view.
		const gap = distance > 0.05 ? bearing(Math.atan2(x, z) + this.aside - this.yaw) : 0
		this.turnBy(gap * smooth(Math.abs(gap), feel.lock.still.from * RAD, feel.lock.still.to * RAD), dt)
		// Look over the hood in close quarters, and up or down a slope without chasing every footfall.
		const rise = foe.place.y + foe.alt + foe.ground.ride - (hero.place.y + hero.alt + hero.ground.ride)
		// Down on an animal too, or it goes on behind his back.
		const crouch = smooth(foe.rig.chest.at.y - foe.place.y - foe.alt - foe.ground.ride, 1.25, 0.95)
		const tilt = smaller(
			(feel.camera.pitch.rest + feel.lock.tilt.low * crouch) * RAD +
				feel.lock.tilt.close * RAD * smooth(distance, feel.lock.tilt.far, feel.lock.tilt.near) -
				Math.atan2(rise, larger(4, distance)),
			this.under(rise + foe.top - feel.camera.height.above, distance)
		)
		this.pitch +=
			(clamp(tilt, feel.camera.pitch.up * RAD, feel.camera.pitch.down * RAD) - this.pitch) *
			share(turn, feel.lock.tilt.rate)
	}

	// Exact solution of a critically damped spring: it sets out and arrives softly, however far round he is.
	private turnBy(gap: number, dt: number) {
		const decay = Math.exp(-feel.lock.rate * dt)
		const slope = this.turning - feel.lock.rate * gap
		const speed = (this.turning - feel.lock.rate * slope * dt) * decay
		this.turning = clamp(speed, -feel.lock.turn, feel.lock.turn)
		const most = Math.abs(this.turning) < feel.lock.turn ? Infinity : feel.lock.turn * dt
		this.yaw = bearing(this.yaw + clamp(gap + (slope * dt - gap) * decay, -most, most))
	}

	// How far down it may look until something that far over the middle of the picture, and behind it, leaves at the top.
	private under(high: number, distance: number) {
		const rise = Math.tan(this.view.fov / 2 - feel.lock.tall.edge * RAD)
		const up = high - distance * rise
		const out = distance + high * rise
		return Math.asin(clamp((rise * this.view.arm) / Math.hypot(up, out))) - Math.atan2(up, out)
	}

	reset(yaw: number) {
		this.turning = 0
		this.yaw = yaw
		this.pitch = feel.camera.pitch.rest * RAD
		this.held = false
		this.following = 0
		this.passes = 0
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
		this.manualTimer = Option.isSome(this.lock) ? feel.camera.yields.locked : feel.camera.yields.free
		this.yaw = bearing(this.yaw - input.x * feel.camera.turn.way)
		this.pitch = clamp(
			this.pitch + input.y * feel.camera.turn.way * feel.camera.turn.tilt,
			feel.camera.pitch.up * RAD,
			feel.camera.pitch.down * RAD
		)
	}
	choose(player: Player, dt: number) {
		if (this.tapped(player)) return
		const held = this.lock
		if (Option.exists(held, enemy => this.toggle || !this.stays(player, enemy, dt))) {
			this.lock = Option.none()
			this.passes = !this.toggle && Option.exists(held, enemy => enemy.dead) ? feel.lock.passes : 0
		} else if (this.toggle || (Option.isSome(held) && this.cycle !== 0)) {
			this.next(player, held, Function.constTrue)
		} else if (this.passes > 0) {
			this.pass(player, dt)
		}
	}

	// To one who is after him too, unless he looks round himself.
	private pass(player: Player, dt: number) {
		this.passes = this.manual ? 0 : this.passes - dt
		if (this.manual || this.passes > 0) return
		this.next(player, Option.none(), enemy => enemy.foe === player.me && range(player.me, enemy) < feel.lock.near)
	}

	// A tap on whom he is locked to lets go of him, on anybody else it locks on.
	private tapped(player: Player) {
		if (this.pick < 0) return false
		if (this.slot === this.pick) {
			this.lock = Option.none()
			return true
		}
		const chosen = Option.filter(player.foe(this.pick), enemy => this.offers(player, enemy))
		Option.map(chosen, enemy => {
			this.acquire(enemy)
		})
		return Option.isSome(chosen)
	}

	// From nobody to whoever is nearest to the middle of the view, from somebody to the next one round him.
	private next(player: Player, held: Option.Option<Fighter>, suits: Predicate.Predicate<Fighter>) {
		function angle(enemy: Fighter) {
			return Math.atan2(enemy.place.x - player.me.place.x, enemy.place.z - player.me.place.z)
		}
		const score = Option.match(held, {
			onNone: () => (enemy: Fighter) =>
				Math.abs(bearing(angle(enemy) - this.view.yaw)) + range(player.me, enemy) * 0.02,
			onSome: from => (enemy: Fighter) => ((angle(from) - angle(enemy)) * this.cycle + 2 * Math.PI) % (2 * Math.PI)
		})
		// A friend only where there is no enemy.
		pipe(
			[ENEMIES, COMRADES],
			Array.map(slots =>
				pipe(
					slots,
					Array.flatMap(slot => Option.toArray(player.foe(slot))),
					Array.filter(
						one =>
							one !== player.me && !Option.exists(held, from => from === one) && suits(one) && this.offers(player, one)
					),
					Option.liftPredicate(Array.isArrayNonEmpty),
					Option.map(Array.min(Order.mapInput(Number.Order, score)))
				)
			),
			Option.firstSomeOf,
			Option.map(enemy => {
				this.acquire(enemy)
			})
		)
	}

	// He could lock on to him now.
	private offers(player: Player, enemy: Fighter) {
		return (
			there(player.me, enemy) &&
			isWithin(player.me, enemy) &&
			(this.view.seen(enemy.rig.chest.at) || this.isFaced(player.me, enemy)) &&
			!this.sight.between(player.me, enemy) &&
			!this.sight.walled(enemy)
		)
	}

	// With a rock right behind him the eye looks down past him, over the head of who stands before him.
	private isFaced(hero: Fighter, enemy: Fighter) {
		const to = Math.atan2(enemy.place.x - hero.place.x, enemy.place.z - hero.place.z)
		return (
			this.view.eye.distance(hero.rig.chest.at) < feel.camera.arm.shortest &&
			Math.abs(bearing(to - this.view.yaw)) < feel.lock.faced
		)
	}

	private acquire(enemy: Fighter) {
		this.lock = Option.some(enemy)
		this.manualTimer = 0
		this.following = 0
		this.hid = 0
		this.passes = 0
	}

	private stays(player: Player, held: Fighter, dt: number) {
		const hunt = hunts(player.me, held)
		this.hid = !hunt && (this.sight.between(player.me, held) || this.sight.wall) ? this.hid + dt : 0
		return (
			Option.exists(player.foe(held.slot), foe => foe === held) &&
			holds(player.me, held) &&
			isWithin(player.me, held) &&
			this.hid < feel.lock.hidden
		)
	}
}
