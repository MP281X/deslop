import {Option, Predicate} from 'effect'

import type {Scenery} from './city-view.ts'
import {BASE_FOV, Framing, RAD} from './framing.ts'
import type {Player} from './hands.ts'
import {Room} from './room.ts'
import {Sight} from './sight.ts'
import {SubjectPose} from './subject.ts'
import type {Framed, Standing} from './subject.ts'
import {PITCH_DOWN, PITCH_UP, Tracking} from './tracking.ts'

import type {CameraTuple} from '#render/engine.ts'
import {clamp, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const LENGTH = 5.5
const SHORTEST = 2.45
const FOV_SPRINT = 3.5 * RAD
const FOV_DASH = 5 * RAD
const FOV_GRAPPLE = 9 * RAD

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
	private dip = 0
	private dipSpeed = 0
	private fovOffset = 0
	private readonly lookAhead = new Vec()
	private peakFall = 0
	private pitchDrift = 0
	private pullBack = 0
	private wasAirborne = false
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

	step(
		seconds: number,
		player: Option.Option<Player>,
		aspect: number,
		standing: readonly Standing[] = [],
		options: {readonly calm?: boolean} = {}
	) {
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
			const target = Option.map(this.track.lock, body => this.foe.read(body, standing))
			this.track.follow(hero, target, dt)
			this.follow(hero, dt, {calm: options.calm === true, reset})
			this.protect(hero, dt, {reset})
			this.sight.step(hero, target, dt)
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
		const desiredLength = this.length + this.pullBack
		const close = this.arm <= SHORTEST
		const hidden =
			(close || desiredLength * this.room.stop <= SHORTEST) &&
			this.sight.covered(hero, this.view.eye) &&
			(close || this.sight.covered(hero, this.nearest.sum(this.room.at, this.delta, SHORTEST / desiredLength)))
		if (state.reset) this.behind = hidden ? 1 : 0
		else this.behind = clamp(this.behind + dt * (hidden ? 10 : -12))
	}
	private resetElastic(hero: Framed) {
		this.fovOffset = 0
		this.pullBack = 0
		this.lookAhead.put(0, 0, 0)
		this.dip = 0
		this.dipSpeed = 0
		this.pitchDrift = 0
		this.wasAirborne = hero.alt > 0
		this.peakFall = 0
		this.view.fov = BASE_FOV
	}

	private elasticDip(hero: Framed, dt: number, motion: number) {
		const airborne = hero.alt > 0
		if (airborne) {
			this.peakFall = larger(this.peakFall, -hero.vy)
		} else if (this.wasAirborne) {
			this.dipSpeed -= clamp(this.peakFall * 0.34, 0.45, 3.6) * motion
			this.peakFall = 0
		}
		this.wasAirborne = airborne
		this.dipSpeed += (-this.dip * 160 - this.dipSpeed * 22) * dt
		this.dip = clamp(this.dip + this.dipSpeed * dt, -0.22, 0.08)
	}

	private elasticDrift(hero: Framed, dt: number, flatSpeed: number) {
		const aheadStep = 1 - Math.exp(-dt * 4.2)
		this.lookAhead.x += (clamp(hero.velocity.x * 0.045, -0.38, 0.38) - this.lookAhead.x) * aheadStep
		this.lookAhead.z += (clamp(hero.velocity.z * 0.045, -0.38, 0.38) - this.lookAhead.z) * aheadStep
		const grade =
			hero.alt <= 0 && flatSpeed > 1.2
				? clamp((hero.velocity.x * hero.ground.rail.x + hero.velocity.z * hero.ground.rail.z) / flatSpeed, -0.6, 0.6)
				: 0
		const targetPitch = -grade * (grade >= 0 ? 5.5 : 6.5) * RAD * smooth(flatSpeed, 1.5, 5.5)
		this.pitchDrift += (targetPitch - this.pitchDrift) * (1 - Math.exp(-dt * 3.5))
	}

	private elastic(hero: Framed, dt: number, state: {readonly calm: boolean; readonly reset: boolean}) {
		if (state.reset || Option.isSome(this.track.lock) || this.track.manual) {
			this.resetElastic(hero)
			this.arm = smaller(this.arm, this.length)
			return
		}
		const motion = state.calm ? 0.2 : 1
		const flatSpeed = Math.hypot(hero.velocity.x, hero.velocity.z)
		const sprintShare = smooth(flatSpeed, 4.8, 8.9)

		// Speed-coupled FOV breath (+3.5 deg sprint, +5 deg dash, +9 deg grapple), zeroed on lock-on.
		const dashFov = hero.act.def.dash && hero.act.t < 0.22 ? FOV_DASH : 0
		const grappleFov = hero.act.flies ? FOV_GRAPPLE : 0
		const targetFov = larger(FOV_SPRINT * sprintShare, larger(dashFov, grappleFov)) * motion
		this.fovOffset += (targetFov - this.fovOffset) * (1 - Math.exp(-dt * (targetFov > this.fovOffset ? 11 : 6.5)))
		this.view.fov = BASE_FOV + this.fovOffset

		// Subtle arm pull-back when unlocked.
		const targetPull = larger(0.35 * sprintShare, hero.act.flies ? 0.55 : 0) * motion
		this.pullBack += (targetPull - this.pullBack) * (1 - Math.exp(-dt * 5))

		this.elasticDip(hero, dt, motion)
		if (state.calm) {
			this.lookAhead.put(0, 0, 0)
			this.pitchDrift = 0
		} else {
			this.elasticDrift(hero, dt, flatSpeed)
		}
	}

	private follow(hero: Framed, dt: number, state: {readonly calm: boolean; readonly reset: boolean}) {
		const level = hero.place.y + larger(0, hero.alt) + hero.ground.ride
		if (state.reset) {
			this.height = level
			this.rise = 0
			this.clear = 0
		}
		this.elastic(hero, dt, state)
		// Exact solution of a critically damped spring, vertical only.
		const gap = this.height - level
		const decay = Math.exp(-14 * dt)
		const slope = this.rise + 14 * gap
		this.height = level + clamp((gap + slope * dt) * decay, -0.55, 0.55)
		this.rise = (this.rise - 14 * slope * dt) * decay
		this.room.at.put(hero.place.x + this.lookAhead.x, this.height + 1.28 + this.dip, hero.place.z + this.lookAhead.z)
		const desiredLength = this.length + this.pullBack
		const pitch = clamp(this.track.pitch + this.pitchDrift, PITCH_UP, PITCH_DOWN)
		const back = -desiredLength * Math.cos(pitch)
		this.delta.put(back * Math.sin(this.track.yaw), desiredLength * Math.sin(pitch), back * Math.cos(this.track.yaw))
		// A hillside can force us closer than a wall. Start braking for
		// it at the same speed, before the lens reaches the ground.
		const room = desiredLength * this.room.reach(this.delta, dt, state, desiredLength)
		const shortest = smaller(this.room.shortest, SHORTEST)
		const reach = larger(shortest, room)
		const limit = smaller(0.1, dt * 5)
		if (state.reset || reach <= this.arm) {
			this.clear = 0
			const brake = (this.arm - reach) * (1 - Math.exp(-dt * 12))
			const contact = this.arm - larger(shortest, this.room.stop * desiredLength)
			this.arm = state.reset ? reach : this.arm - smaller(limit, larger(brake, contact))
		} else {
			this.clear += dt
			if (this.clear > 0.3) this.arm += smaller(limit, (reach - this.arm) * (1 - Math.exp(-dt * 2.7)))
		}
		this.arm = this.room.settle(this.view.eye, this.delta, this.arm, desiredLength)
		this.view.look(this.track.yaw, -pitch)
	}
}
