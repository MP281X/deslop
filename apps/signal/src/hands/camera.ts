import {Option, Predicate} from 'effect'

import {RAD, feel} from './feel.ts'
import {Framing} from './framing.ts'
import type {Player} from './hands.ts'
import {Room} from './room.ts'
import {Sight} from './sight.ts'
import {SubjectPose} from './subject.ts'
import type {Framed, Standing} from './subject.ts'
import {Tracking} from './tracking.ts'

import type {CameraTuple} from '#render/engine.ts'
import type {Land, SpawnPoint} from '#rules/land.ts'
import {clamp, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

export class Camera {
	readonly view = new Framing()
	readonly track: Tracking
	readonly sight: Sight
	private readonly room: Room
	// Metres behind him, with nothing in the way.
	private length = feel.camera.arm.length
	private shoulder = Option.none<SpawnPoint>()
	private arm = feel.camera.arm.length
	private height = 0
	private shore = 0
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

	constructor(land: Land) {
		this.room = new Room(land)
		this.sight = new Sight(land, this.room, this.view)
		this.track = new Tracking(this.sight, this.view, land.start.hero.yaw)
	}

	reset(start: SpawnPoint, framing: {readonly shoulder: boolean}) {
		this.shoulder = framing.shoulder ? Option.some(start) : Option.none()
		this.face(start.yaw)
	}
	// A map cut or explicit teleport has a new heading and no spring history.
	face(yaw: number) {
		this.returned = Option.none()
		this.track.reset(yaw)
		if (Option.exists(this.shoulder, start => start.yaw === yaw)) this.track.pitch = feel.camera.opening.pitch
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
			// Keep the bridge and the arch together on the narrow screen.
			const folded = Option.isSome(this.shoulder) ? clamp((1.22 - aspect) * 1.9) : 0

			const reset = !Option.contains(this.returned, hero.ground.returned)
			if (reset) {
				if (Option.isSome(this.returned)) {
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
			this.view.fov += 20 * folded * RAD
			this.protect(hero, dt, {reset})
			this.sight.step(target, dt)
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
		const close = this.arm <= feel.camera.arm.shortest
		const hidden =
			(close || desiredLength * this.room.stop <= feel.camera.arm.shortest) &&
			this.sight.covered(hero, this.view.eye) &&
			(close ||
				this.sight.covered(hero, this.nearest.sum(this.room.at, this.delta, feel.camera.arm.shortest / desiredLength)))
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
		this.view.fov = feel.camera.fov.rest * RAD
	}

	private elasticDip(hero: Framed, dt: number, motion: number) {
		const airborne = hero.alt > 0
		if (airborne) {
			this.peakFall = larger(this.peakFall, -hero.vy)
		} else if (this.wasAirborne) {
			this.dipSpeed -=
				clamp(this.peakFall * feel.camera.dip.share, feel.camera.dip.softest, feel.camera.dip.hardest) * motion
			this.peakFall = 0
		}
		this.wasAirborne = airborne
		this.dipSpeed += (-this.dip * feel.camera.dip.spring - this.dipSpeed * feel.camera.dip.drag) * dt
		this.dip = clamp(this.dip + this.dipSpeed * dt, feel.camera.dip.low, feel.camera.dip.high)
	}

	private elasticDrift(hero: Framed, dt: number, flatSpeed: number) {
		const aheadStep = 1 - Math.exp(-dt * feel.camera.ahead.rate)
		this.lookAhead.x +=
			(clamp(hero.velocity.x * feel.camera.ahead.share, -feel.camera.ahead.most, feel.camera.ahead.most) -
				this.lookAhead.x) *
			aheadStep
		this.lookAhead.z +=
			(clamp(hero.velocity.z * feel.camera.ahead.share, -feel.camera.ahead.most, feel.camera.ahead.most) -
				this.lookAhead.z) *
			aheadStep
		const grade =
			hero.alt <= 0 && flatSpeed > 1.2
				? clamp((hero.velocity.x * hero.ground.rail.x + hero.velocity.z * hero.ground.rail.z) / flatSpeed, -0.6, 0.6)
				: 0
		const targetPitch =
			-grade * (grade >= 0 ? feel.camera.slope.up : feel.camera.slope.down) * RAD * smooth(flatSpeed, 1.5, 5.5)
		this.pitchDrift += (targetPitch - this.pitchDrift) * (1 - Math.exp(-dt * feel.camera.slope.rate))
	}

	private elastic(hero: Framed, dt: number, state: {readonly calm: boolean; readonly reset: boolean}) {
		if (state.reset || Option.isSome(this.track.lock) || this.track.manual) {
			this.resetElastic(hero)
			this.arm = smaller(this.arm, this.length)
			return
		}
		const motion = state.calm ? feel.camera.calm : 1
		const flatSpeed = Math.hypot(hero.velocity.x, hero.velocity.z)
		const sprintShare = smooth(flatSpeed, feel.camera.speed.from, feel.camera.speed.to)

		// Speed-coupled FOV breath (+3.5 deg sprint, +5 deg dash, +9 deg grapple), zeroed on lock-on.
		const dashFov = hero.act.def.dash && hero.act.t < 0.22 ? feel.camera.fov.dash * RAD : 0
		const grappleFov = hero.act.flies ? feel.camera.fov.flies * RAD : 0
		const targetFov = larger(feel.camera.fov.runs * RAD * sprintShare, larger(dashFov, grappleFov)) * motion
		this.fovOffset +=
			(targetFov - this.fovOffset) *
			(1 - Math.exp(-dt * (targetFov > this.fovOffset ? feel.camera.fov.in : feel.camera.fov.out)))
		this.view.fov = feel.camera.fov.rest * RAD + this.fovOffset

		// Subtle arm pull-back when unlocked.
		const targetPull = larger(feel.camera.pull.runs * sprintShare, hero.act.flies ? feel.camera.pull.flies : 0) * motion
		this.pullBack += (targetPull - this.pullBack) * (1 - Math.exp(-dt * feel.camera.pull.rate))

		this.elasticDip(hero, dt, motion)
		if (state.calm) {
			this.lookAhead.put(0, 0, 0)
			this.pitchDrift = 0
		} else {
			this.elasticDrift(hero, dt, flatSpeed)
		}
	}

	// The shelf can hide both boots after a deep-water return. Keep looking
	// over its lip until the player walks or turns the camera away.
	private wading(hero: Framed, level: number, dt: number, state: {readonly reset: boolean}) {
		if (level < 0) {
			this.shore = 1.75
		} else if (state.reset) {
			this.shore = hero.ground.returned >= 0 ? 1.75 : 0
		} else if (this.track.manual || Math.hypot(hero.velocity.x, hero.velocity.z) > 0.1) {
			this.shore = larger(0, this.shore - dt)
		}
		return larger(smooth(this.height, 1.08, -0.08), smooth(this.shore, 0, 1.4) * 0.83)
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
		const decay = Math.exp(-feel.camera.height.rate * dt)
		const slope = this.rise + feel.camera.height.rate * gap
		this.height = level + clamp((gap + slope * dt) * decay, -feel.camera.height.most, feel.camera.height.most)
		this.rise = (this.rise - feel.camera.height.rate * slope * dt) * decay
		this.room.at.put(
			hero.place.x + this.lookAhead.x,
			this.height + feel.camera.height.above + this.dip,
			hero.place.z + this.lookAhead.z
		)
		// Pull back from the establishing shot as he walks into the fight.
		const start = Option.getOrUndefined(this.shoulder)
		const close = Predicate.isUndefined(start)
			? 0
			: smooth(
					Math.hypot(hero.place.x - start.x, hero.place.z - start.z),
					feel.camera.opening.to,
					feel.camera.opening.from
				)
		const wading = Predicate.isUndefined(start) ? 0 : this.wading(hero, level, dt, state)
		this.room.at.y -= wading * 0.29
		this.length = feel.camera.arm.length - close * feel.camera.opening.closer * (1 - wading)
		const desiredLength = this.length + this.pullBack
		const pitch = clamp(
			this.track.pitch + this.pitchDrift + wading * 0.46,
			feel.camera.pitch.up * RAD,
			feel.camera.pitch.down * RAD
		)
		const back = -desiredLength * Math.cos(pitch)
		// Offset the boom, not the aim: movement and lock-on keep their bearings.
		const orbit =
			this.track.yaw + close * (1 - wading) * feel.camera.opening.aside * smaller(1, this.view.aspect ** 2 / 1.52)
		this.delta.put(back * Math.sin(orbit), desiredLength * Math.sin(pitch), back * Math.cos(orbit))
		// A hillside can force us closer than a wall. Start braking for
		// it at the same speed, before the lens reaches the ground.
		const room = desiredLength * this.room.reach(this.delta, dt, state, desiredLength)
		const shortest = smaller(this.room.shortest, feel.camera.arm.shortest + wading * 1.32)
		const reach = larger(shortest, room)
		const limit = smaller(0.1, dt * 5)
		if (state.reset || reach <= this.arm) {
			this.clear = 0
			const brake = (this.arm - reach) * (1 - Math.exp(-dt * feel.camera.clear.in))
			const contact = this.arm - larger(shortest, this.room.stop * desiredLength)
			this.arm = state.reset ? reach : this.arm - smaller(limit, larger(brake, contact))
		} else {
			this.clear += dt
			if (this.clear > feel.camera.clear.wait) {
				this.arm += smaller(limit, (reach - this.arm) * (1 - Math.exp(-dt * feel.camera.clear.out)))
			}
		}
		this.arm = this.room.settle(this.view.eye, this.delta, this.arm, desiredLength)
		this.view.look(this.track.yaw, -pitch)
	}
}
