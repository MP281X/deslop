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
import {clamp, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// A damped follower with a physical acceleration limit. Integrate the
// velocity rather than clamping the eye to a new position at an obstruction.
class Slide {
	value = 0
	speed = 0

	reset(value: number) {
		this.value = value
		this.speed = 0
	}

	move(goal: number, seconds: number, rate: number, limit: number, top = 13) {
		// During a long frame keep each integration inside the damping limit.
		const steps = seconds > 0.025 ? 2 : 1
		const dt = seconds / steps
		this.advance(goal, dt, rate, limit, top)
		if (steps === 2) this.advance(goal, dt, rate, limit, top)
	}

	private advance(goal: number, dt: number, rate: number, limit: number, top: number) {
		// Brake in time even when a hook outruns the follower.
		const gap = goal - this.value
		const stop = smaller(top, Math.sqrt(1.6 * limit * Math.abs(gap)))
		const acceleration = rate * (clamp((rate * gap) / 2, -stop, stop) - this.speed) * 2
		const change = clamp(acceleration, -limit, limit) * dt
		this.value += (this.speed + change / 2) * dt
		this.speed += change
	}
}

export class Camera {
	readonly view = new Framing()
	readonly track: Tracking
	readonly sight: Sight
	private readonly room: Room
	private readonly arm = new Slide()
	private readonly x = new Slide()
	private readonly y = new Slide()
	private readonly z = new Slide()
	private readonly local = new SubjectPose()
	private readonly foe = new SubjectPose()
	private readonly delta = new Vec()
	private readonly velocity = new Vec()
	private fresh = true
	private reach = 0
	private yaw = 0
	private pitch = 0
	near = 1.1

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
			this.follow(hero, dt)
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

	private follow(hero: Framed, dt: number) {
		const level = hero.place.y + larger(0, hero.alt) + hero.ground.ride
		const fresh = this.fresh
		this.fresh = false
		if (fresh) {
			this.x.reset(hero.place.x)
			this.y.reset(level)
			this.z.reset(hero.place.z)
		}
		// The rope can tow the body faster than it can run. Follow it
		// without steering the view or adding a kick at either end.
		if (hero.act.flies) {
			this.x.move(hero.place.x, dt, 27, 165, 40)
			this.y.move(level, dt, 27, 165, 40)
			this.z.move(hero.place.z, dt, 27, 165, 40)
		} else {
			this.x.move(hero.place.x, dt, 18, 70)
			this.y.move(level, dt, 17, 52)
			this.z.move(hero.place.z, dt, 18, 70)
		}
		const at = this.room.at.put(this.x.value, this.y.value + 1.28, this.z.value)
		this.velocity.put(this.x.speed, this.y.speed, this.z.speed)

		const length = this.view.aspect > 1 ? 6.55 : 5.5
		const back = -length * Math.cos(this.track.pitch)
		this.delta.put(
			back * Math.sin(this.track.yaw),
			length * Math.sin(this.track.pitch),
			back * Math.cos(this.track.yaw)
		)
		// In narrower alleys, open the occluder rather than looking down from above.
		const reach = larger(3.55, length * this.room.reach(this.delta, this.velocity, dt))
		// A lift or ship moving past a still observer may open, not push the eye.
		if (fresh || this.velocity.length() > 0.01 || this.yaw !== this.track.yaw || this.pitch !== this.track.pitch) {
			this.reach = reach
			this.yaw = this.track.yaw
			this.pitch = this.track.pitch
		}
		if (fresh) this.arm.reset(reach)
		this.arm.move(this.reach, dt, this.arm.value > this.reach ? 7 : 3, 18)
		// Cut away only the space between the eye and an intervening wall.
		this.near = larger(1.1, this.arm.value - larger(0.85, this.room.clear * length))
		this.view.eye.sum(at, this.delta, this.arm.value / length)
		this.view.look(this.track.yaw, -this.track.pitch)
	}
}
