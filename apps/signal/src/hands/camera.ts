import {Option, Predicate} from 'effect'

import type {Scenery} from './city-view.ts'
import {Framing} from './framing.ts'
import type {Player} from './hands.ts'
import {Room} from './room.ts'
import {Sight} from './sight.ts'
import {SubjectPose} from './subject.ts'
import type {Framed, Standing} from './subject.ts'
import {Tracking} from './tracking.ts'

import type {CameraTuple} from '#render/engine.ts'
import {clamp, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const LENGTH = 5.5
const SHORTEST = 2.45

export class Camera {
	readonly view = new Framing()
	readonly track: Tracking
	readonly sight: Sight
	private readonly room: Room
	// Metres behind him, with nothing in the way.
	length = LENGTH
	private arm = LENGTH
	private height = 0
	private rise = 0
	private readonly local = new SubjectPose()
	private readonly foe = new SubjectPose()
	private readonly delta = new Vec()
	private readonly nearest = new Vec()
	private clear = 0
	private returned = Option.none<number>()
	private opening = 0
	ink = 0
	behind = 0
	readonly near = 0.18

	constructor(land: Scenery) {
		this.room = new Room(land)
		this.sight = new Sight(land, this.room, this.view)
		this.track = new Tracking(this.sight, this.view, land.start.hero.yaw)
	}

	step(seconds: number, player: Option.Option<Player>, aspect: number, standing: readonly Standing[] = []) {
		const one = Option.getOrUndefined(player)
		if (Predicate.isNotUndefined(one)) {
			const hero = this.local.read(one.me, standing)
			const dt = clamp(seconds, 0, 0.05)
			this.view.aspect = aspect
			const reset = !Option.contains(this.returned, hero.ground.returned)
			if (reset) {
				if (Option.isSome(this.returned) && (one.me.immune > 0 || hero.ground.returned >= 0)) {
					this.track.reset(one.me.yaw)
					this.opening = 0.38
				}
				this.returned = Option.some(hero.ground.returned)
			}
			// Close before the last downed tick. Reopen only after the new pose
			// and the new eye are together, never flying between the two places.
			this.ink = larger(smooth(one.untilRise, 0.32, 0.05), smooth(this.opening, 0, 0.32))
			this.opening = larger(0, this.opening - dt)
			this.follow(hero, dt, {reset})
			this.protect(hero, dt, {reset})
			this.sight.step(
				hero,
				Option.map(this.track.lock, body => this.foe.read(body, standing)),
				dt
			)
		}
		return [
			this.view.eye.x,
			this.view.eye.y,
			this.view.eye.z,
			this.view.yaw,
			this.view.pitch,
			this.view.fov
		] as const satisfies CameraTuple
	}

	// While the spring is still coming in, only show ink if even the
	// shortest arm would leave him hidden. A passing corner does not qualify.
	private protect(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const close = this.arm <= SHORTEST
		const hidden =
			(close || this.length * this.room.stop <= SHORTEST) &&
			this.sight.covered(hero, this.view.eye) &&
			(close || this.sight.covered(hero, this.nearest.sum(this.room.at, this.delta, SHORTEST / this.length)))
		if (state.reset) this.behind = hidden ? 1 : 0
		else this.behind = clamp(this.behind + dt * (hidden ? 10 : -12))
	}
	private follow(hero: Framed, dt: number, state: {readonly reset: boolean}) {
		const level = hero.place.y + larger(0, hero.alt) + hero.ground.ride
		if (state.reset) {
			this.height = level
			this.rise = 0
			this.clear = 0
		}
		// Exact solution of a critically damped spring, vertical only.
		const gap = this.height - level
		const decay = Math.exp(-14 * dt)
		const slope = this.rise + 14 * gap
		this.height = level + clamp((gap + slope * dt) * decay, -0.55, 0.55)
		this.rise = (this.rise - 14 * slope * dt) * decay
		this.room.at.put(hero.place.x, this.height + 1.28, hero.place.z)
		const back = -this.length * Math.cos(this.track.pitch)
		this.delta.put(
			back * Math.sin(this.track.yaw),
			this.length * Math.sin(this.track.pitch),
			back * Math.cos(this.track.yaw)
		)
		// A hillside can force us closer than a wall. Start braking for
		// it at the same speed, before the lens reaches the ground.
		const room = this.length * this.room.reach(this.delta, dt, state)
		const shortest = clamp(this.length * this.room.groundLimit, 1.65, SHORTEST)
		const reach = larger(shortest, room)
		const limit = smaller(0.1, dt * 5)
		if (state.reset || reach <= this.arm) {
			this.clear = 0
			const brake = (this.arm - reach) * (1 - Math.exp(-dt * 12))
			const contact = this.arm - larger(shortest, this.room.stop * this.length)
			this.arm = state.reset ? reach : this.arm - smaller(limit, larger(brake, contact))
		} else {
			this.clear += dt
			if (this.clear > 0.3) this.arm += smaller(limit, (reach - this.arm) * (1 - Math.exp(-dt * 2.7)))
		}
		this.arm = this.room.settle(this.view.eye, this.delta, this.arm, this.length)
		this.view.look(this.track.yaw, -this.track.pitch)
	}
}
