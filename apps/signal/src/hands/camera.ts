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
	private clear = 0
	private returned = Option.none<number>()
	private opening = 0
	ink = 0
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
		this.height = level + (gap + slope * dt) * decay
		this.rise = (this.rise - 14 * slope * dt) * decay
		const at = this.room.at.put(hero.place.x, this.height + 1.28, hero.place.z)
		const back = -this.length * Math.cos(this.track.pitch)
		this.delta.put(
			back * Math.sin(this.track.yaw),
			this.length * Math.sin(this.track.pitch),
			back * Math.cos(this.track.yaw)
		)
		// A wall shortens the boom immediately. Only its return takes time.
		const reach = larger(0.08, this.length * this.room.reach(this.delta, dt))
		if (state.reset || reach <= this.arm) {
			// The wide probe brakes before contact. A hard obstruction
			// always wins, even on a long frame or a fast orbit.
			const brake = this.arm + (reach - this.arm) * (1 - Math.exp(-dt * 12))
			this.arm = state.reset ? reach : smaller(brake, larger(0.08, this.room.stop * this.length))
			this.clear = 0
		} else {
			this.clear += dt
			if (this.clear > 0.3) this.arm += smaller(this.arm * dt * 1.6, (reach - this.arm) * (1 - Math.exp(-dt * 2.7)))
		}
		this.view.eye.sum(at, this.delta, this.arm / this.length)
		this.view.look(this.track.yaw, -this.track.pitch)
	}
}
