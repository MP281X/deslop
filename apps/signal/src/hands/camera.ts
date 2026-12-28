// A spring follows the body; a second keeps the lens out of the street.
// Frame both fighters before reporting the bearing to the stick.
import {Number, Option, Predicate} from 'effect'

import type {Scenery} from './city-view.ts'
import {Clearance} from './clearance.ts'
import {Framing, RAD, Spring} from './framing.ts'
import type {Player} from './hands.ts'
import {LEAST, Room, SPARE, behind, rise} from './room.ts'
import {Sight} from './sight.ts'
import {SubjectPose} from './subject.ts'
import type {Framed, Standing} from './subject.ts'
import {Tracking} from './tracking.ts'

import type {CameraTuple} from '#render/engine.ts'
import {larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const FAST = 14
const LAGS = 13

// In camera axes: behind, above, to the side.
function relative(eye: Vec, at: Vec, yaw: number, out: Vec) {
	const x = eye.x - at.x
	const z = eye.z - at.z
	return out.put(-x * Math.sin(yaw) - z * Math.cos(yaw), eye.y - at.y, x * Math.cos(yaw) - z * Math.sin(yaw))
}

export class Camera {
	readonly view = new Framing()
	readonly track: Tracking
	readonly sight: Sight
	private readonly room: Room
	private readonly clearance: Clearance
	private readonly arm = new Spring(5.5)
	private readonly length = new Spring(5.5)
	private readonly lift = new Spring()
	private give = 1
	private lean = 0.3
	private readonly pose = new Vec()
	private readonly lag = new Vec()
	private readonly goes = new Vec()
	private readonly speed = new Vec()
	private readonly local = new SubjectPose()
	private readonly foe = new SubjectPose()
	private readonly shown = new Vec()
	private readonly target = new Vec()
	private readonly start = new Vec()
	private readonly velocity = new Vec()
	private readonly next = new Vec()
	private readonly delta = new Vec()
	private readonly change = new Vec()
	private readonly closest = new Vec()
	private readonly braking = new Vec()
	private readonly end = new Vec()
	private readonly thrown = new Vec()
	private readonly decay = new Vec()
	private readonly place = new Vec()
	private previous = 1

	constructor(land: Scenery) {
		this.room = new Room(land)
		this.clearance = new Clearance(this.room)
		this.sight = new Sight(land, this.room, this.view)
		this.track = new Tracking(this.sight, this.view, land.start.hero.yaw)
	}

	step(seconds: number, player: Option.Option<Player>, aspect: number, standing: readonly Standing[] = []) {
		const one = Option.getOrUndefined(player)
		if (Predicate.isNotUndefined(one)) {
			this.track.framed = Option.map(this.track.lock, body => this.foe.read(body, standing))
			this.follow(this.local.read(one.me, standing), larger(seconds, 1e-4), aspect)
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

	private follow(hero: Framed, dt: number, aspect: number) {
		this.view.aspect = aspect
		const fresh = this.track.follow(hero, dt, this.room.at)
		const normal = aspect > 1 ? 6.55 : 5.5
		const held = aspect > 1 ? 7.5 : 6.3
		if (fresh) {
			this.length.reset(normal)
			this.arm.reset(normal)
		}
		this.track.steer(hero, this.room.at, dt, this.length.value, this.shown.x)
		this.room.near(dt, larger(10, this.length.value + 2.5))
		this.room.top.set(hero.rig.head.at)
		this.room.hips.set(hero.rig.pelvis.at)
		this.track.wait(dt, yaw => this.room.clear(this.shown, 0.12, yaw), {fresh})
		this.room.yaw = this.track.wanted
		const locked = Option.isSome(this.track.framed)
		this.lean += ((locked ? 0.24 : 0.3) - this.lean) * (1 - Math.exp(-dt * 4))
		this.length.ease(locked ? held : normal, 5, dt)
		const from = larger(this.track.pitch, -9 * RAD)
		const offset = this.reach(from, dt, {fresh})
		this.move(offset, dt, {fresh})
		this.aim(hero, dt, from, {fresh})
	}

	private reach(from: number, dt: number, state: {readonly fresh: boolean}) {
		const deep = this.length.value * Math.cos(from)
		const low = this.length.value * Math.sin(from)
		const now = this.room.fit(this.room.at, this.track.wanted, deep, low)
		const next = this.track.rest === 0 ? now : this.room.fit(this.room.at, this.track.future(this.room.at), deep, low)
		const to = smaller(smaller(now, next), this.room.ahead(this.track.velocity, this.track.speed, deep, low))
		if (state.fresh) {
			this.arm.reset(to)
			this.give = 1
		}
		this.arm.ease(to, to < this.arm.value ? 9 : 2.5, dt)
		if (this.arm.value < 0) this.arm.reset(0)
		if (this.room.arm(this.arm.value, rise(this.arm.value, low) + this.lift.value) < 1) this.arm.reset(now)
		const back = larger(0, this.arm.value)
		const over = this.raise(back, rise(back, low), dt)
		const fraction = this.room.arm(back, over)
		this.give = smaller(fraction, this.give + (1 - this.give) * (1 - Math.exp(-dt * 4)))
		const target = this.target.put(back * this.give, over * this.give, 0)
		if (fraction >= 1 || state.fresh) return target
		return (
			Option.getOrUndefined(this.room.nearest(this.shown, this.target, LEAST)) ??
			Option.getOrUndefined(this.room.nearest(this.shown, this.target, 2)) ??
			target
		)
	}

	private raise(back: number, height: number, dt: number) {
		this.lift.ease(larger(this.room.crest(back, height, this.track.velocity), this.room.overlook(back, height)), 6, dt)
		const over = height + this.lift.value
		const end = behind(this.room.at, this.track.wanted, back, over, 0, this.end)
		const up = this.room.floor(end) + 0.35 - this.room.at.y - over
		if (up > 0) {
			this.lift.value += up
			this.lift.speed = larger(0, this.lift.speed)
		}
		this.room.lift = this.lift.value
		return over + larger(0, up)
	}

	private move(target: Vec, dt: number, state: {readonly fresh: boolean}) {
		if (state.fresh) {
			this.lag.put(0, 0, 0)
			this.goes.put(0, 0, 0)
			this.speed.put(0, 0, 0)
		} else {
			const thrown = this.thrown.sum(this.pose, this.speed, dt).add(target, -1)
			if (thrown.length() > 0.1 * dt * 30) {
				this.lag.add(thrown)
				this.speed.put(0, 0, 0)
			} else {
				this.speed.difference(target, this.pose).scale(1 / dt)
			}
		}
		this.pose.set(target)
		const k = Math.exp(-LAGS * dt)
		const t = this.decay.sum(this.goes, this.lag, LAGS).scale(dt)
		this.lag.add(t).scale(k)
		this.goes.add(t, -LAGS).scale(k)
		const place = this.place.sum(target, this.lag)
		if (!state.fresh) {
			if (!this.room.clear(place, SPARE)) this.brake(place, dt)
			this.spare(place, dt)
		}
		this.shown.set(place)
		this.view.old.set(this.view.eye)
		this.previous = dt
	}

	// Brake toward a clear place, without jumping through a wall when it intervenes.
	private brake(place: Vec, dt: number) {
		const start = relative(this.view.eye, this.room.at, this.track.wanted, this.start)
		const velocity = relative(this.view.eye, this.view.old, this.track.wanted, this.velocity).scale(1 / this.previous)
		const next = this.next.sum(start, velocity, dt)
		const most = FAST * dt
		const best = Option.getOrUndefined(this.room.nearest(place, this.closest))
		const goal =
			Predicate.isUndefined(best) || best.distance(next) > most
				? (Option.getOrUndefined(this.room.nearest(next, this.braking, 2.4, most)) ?? best)
				: best
		if (Predicate.isUndefined(goal)) return
		const delta = this.delta.difference(goal, start)
		const d = larger(delta.length(), 1e-6)
		const go = (smaller(smaller(d / dt, 26), Math.sqrt(((1.6 * FAST) / dt) * d)) * dt) / d
		const change = this.change.sum(start, delta, go).add(next, -1)
		place.sum(next, change, smaller(1, most / larger(change.length(), 1e-6)))
		this.lag.difference(place, this.pose)
		this.goes
			.difference(place, this.shown)
			.scale(1 / dt)
			.add(this.speed, -1)
	}

	private spare(place: Vec, dt: number) {
		const free = Option.getOrUndefined(this.room.spare(place))
		if (Predicate.isUndefined(free)) return
		const predict = this.start
			.difference(this.view.eye, this.view.old)
			.scale(dt / this.previous)
			.add(this.view.eye)
		const delta = this.delta.difference(free, predict)
		const next = relative(
			predict.add(delta, smaller(1, larger(0.62 * dt * 30, 0.2) / larger(delta.length(), 1e-6))),
			this.room.at,
			this.track.wanted,
			this.next
		)
		this.lag.add(this.delta.difference(next, place))
		place.set(next)
	}

	private aim(hero: Framed, dt: number, from: number, state: {readonly fresh: boolean}) {
		const over = Math.atan2(this.shown.y, Math.hypot(this.shown.x, this.shown.z))
		const tilt = larger(this.track.pitch + larger(0, over - from) * (1 - this.lean), smaller(over, 80 * RAD) - 12 * RAD)

		behind(this.room.at, this.track.wanted, this.shown.x, this.shown.y, this.shown.z, this.view.eye)
		Option.map(this.track.framed, enemy => {
			// Share the arm between the two bodies, including a dodge across the line.
			// Give ground and gain height before asking the frame to turn.
			const axis = this.delta.difference(enemy.rig.chest.at, hero.rig.chest.at)
			const forward = Math.sin(this.track.wanted) * axis.x + Math.cos(this.track.wanted) * axis.z
			const cross = Math.abs(Math.cos(this.track.wanted) * axis.x - Math.sin(this.track.wanted) * axis.z)
			const space = smaller(1, larger(0, Number.decrement(cross) / 2 - smaller(0, forward) * 0.4))
			const offset = this.change.set(axis).scale(smaller(0.45, 1.8 / larger(1, axis.length())))
			this.view.eye.add(offset)
			this.view.eye.y += space * 1.8
			// A short lunge may use the spare screen space. Follow the moving centre, not each strike.
			if (!state.fresh) {
				const glide = this.delta.difference(this.view.eye, this.view.old)
				const gap = glide.length()
				const limit = larger(gap - 2.4, dt * smaller(5.5, 4 * gap))
				this.view.eye.set(this.view.old).add(glide, smaller(1, limit / larger(1e-6, gap)))
			}
		})
		const cut = this.clearance.place(this.view.eye, this.view.old, hero, dt, this.track.framed, {
			...state,
			direction: this.track.direction
		})
		this.view.look(this.track.wanted, -tilt)
		if (cut || state.fresh) this.view.old.set(this.view.eye)
		this.view.whole(hero, this.track.framed, dt, cut ? {...state, fresh: true} : state, this.track.direction)
		this.sight.step(hero, this.track.framed, dt)
	}
}
