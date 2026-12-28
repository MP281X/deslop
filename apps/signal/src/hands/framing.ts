// Look a fraction of a second ahead. Keep the hero's head and hips inside the
// picture first, then the opponent, then the hero's feet.
import {Option, Predicate} from 'effect'

import type {Framed} from './subject.ts'

import {clamp, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const WHOLE = 0.92
export const RAD = Math.PI / 180
const STILL = new Vec()

export function bearing(angle: number) {
	return Math.atan2(Math.sin(angle), Math.cos(angle))
}

export class Spring {
	value: number
	speed = 0

	constructor(value = 0) {
		this.value = value
	}
	reset(value: number) {
		this.value = value
		this.speed = 0
	}

	// A moving target: subtract its speed, damp critically, then add it back.
	ease(target: number, rate: number, dt: number, most = 1e9, was = target) {
		const u = (target - was) / dt
		const e = clamp(this.value - was + (2 * u) / rate, (-most * 2) / rate, (most * 2) / rate)
		const k = Math.exp(-rate * dt)
		const v = this.speed - u
		const t = (v + rate * e) * dt
		this.value += target - was + (e + t) * k - e
		this.speed = (v - rate * t) * k + u
	}
}

class Angle {
	pitch: number
	yaw: number
	constructor(yaw = 0, pitch = 0) {
		this.pitch = pitch
		this.yaw = yaw
	}
	point(yaw: number, pitch: number) {
		this.yaw = yaw
		this.pitch = pitch
	}
}
type Subject = {readonly hero: Framed; readonly lead: Vec}

// The fit may try 24 times. Reuse its projections and intervals across iterations and pictures.
class Interval {
	by = 0
	need = 1

	fit(a: number, b: number, left: number, right: number, bound = WHOLE) {
		const hi = larger(a, b)
		const lo = smaller(a, b)
		const top = larger(hi, larger(left, right))
		const bottom = smaller(lo, smaller(left, right))
		const shift = top - bottom <= bound * 2 ? clamp(0, top - bound, bottom + bound) : 0
		this.by = hi - lo > bound * 2 ? (hi + lo) / 2 : clamp(shift, hi - bound, lo + bound)
		this.need = larger(1, (hi - lo) / bound / 2)
	}
}

class Projection {
	wide = 0
	tall = 0
	pitch = 0
	yaw = 0
	private right = 0
	private forward = 0
	private up = 0
	private flat = 0
	private readonly eye: Vec

	constructor(eye: Vec) {
		this.eye = eye
	}

	set(view: Framing) {
		this.tall = Math.tan(view.fov / 2)
		this.wide = this.tall * (view.aspect === 0 ? 0.65 : view.aspect)
		this.pitch = view.pitch
		this.yaw = view.yaw
		return this
	}

	aim(side: Angle) {
		const a = this.yaw + side.yaw
		const b = this.pitch + side.pitch
		this.right = Math.sin(a)
		this.forward = Math.cos(a)
		this.up = Math.sin(b)
		this.flat = Math.cos(b)
	}

	project(out: Vec, point: Vec, up: number, by: Vec) {
		const x = point.x + by.x - this.eye.x
		const y = point.y + by.y + up - this.eye.y
		const z = point.z + by.z - this.eye.z
		const on = x * this.right + z * this.forward
		const d = larger(0.05, on * this.flat + y * this.up)
		return out.put(
			(x * this.forward - z * this.right) / d / this.wide,
			(y * this.flat - on * this.up) / d / this.tall,
			0
		)
	}
}

export class Framing {
	readonly eye = new Vec()
	readonly old = new Vec()
	readonly at = new Vec(0, 0, 1)
	aspect = 0
	private readonly wide = new Spring(56)
	private readonly pan = new Spring()
	private readonly tilt = new Spring()
	private lost = 0
	private readonly prior = new Angle()
	private readonly lens = new Projection(this.eye)
	private readonly lead = new Vec()
	private readonly direction = new Vec()
	private readonly delta = new Vec()
	private readonly across = new Interval()
	private readonly high = new Interval()
	private readonly head = new Vec()
	private readonly hip = new Vec()
	private readonly left = new Vec()
	private readonly right = new Vec()
	private readonly foe = new Vec()
	private readonly middle = new Vec()
	private readonly aim = new Angle()
	private readonly side = new Angle()

	get fov() {
		return this.wide.value * RAD
	}
	get yaw() {
		return Math.atan2(this.at.x - this.eye.x, this.at.z - this.eye.z)
	}
	get pitch() {
		return Math.asin(clamp(this.at.y - this.eye.y, -1, 1))
	}

	seen(point: Vec) {
		const direction = this.direction.difference(this.at, this.eye).unit()
		const delta = this.delta.difference(point, this.eye)
		const flat = Math.hypot(direction.x, direction.z)
		const d = delta.dot(direction)
		const t = d * Math.tan(this.fov / 2)
		return (
			d > 0.3 &&
			Math.abs(delta.z * direction.x - delta.x * direction.z) / flat < t * this.aspect &&
			Math.abs(delta.y * flat - ((delta.x * direction.x + delta.z * direction.z) / flat) * direction.y) < t
		)
	}

	look(yaw: number, pitch: number) {
		this.at.put(
			this.eye.x + Math.sin(yaw) * Math.cos(pitch),
			this.eye.y + Math.sin(pitch),
			this.eye.z + Math.cos(yaw) * Math.cos(pitch)
		)
	}

	private course(turn: number, ideal: number, wanted: number) {
		const room = Math.atan(this.aspect * Math.tan(54 * RAD))
		const miss = bearing(turn - this.prior.yaw - wanted)
		// Do not give the clearance detour control of the stick. Keep the
		// composition on its own side of the travel cone, spending extra
		// field of view while the lens climbs past an obstruction.
		const course = bearing(this.yaw - this.prior.yaw)
		const extra = bearing(wanted + miss - clamp(miss, -room, room) - course)
		// Do not keep limiting the course if an obstruction has already
		// kept him outside the picture for a third of a second.
		return this.lost >= 0.33 ? bearing(ideal - this.prior.yaw) : bearing(course + clamp(extra, -40 * RAD, 40 * RAD))
	}
	private ahead(hero: Framed, dt: number, options: {readonly fresh: boolean}) {
		return options.fresh
			? STILL
			: this.lead
					.put(
						hero.velocity.x - (this.eye.x - this.old.x) / dt,
						hero.vy - (this.eye.y - this.old.y) / dt,
						hero.velocity.z - (this.eye.z - this.old.z) / dt
					)
					.scale(0.07)
	}
	whole(hero: Framed, lock: Option.Option<Framed>, dt: number, options: {readonly fresh: boolean}, direction: number) {
		const base = this.aspect > 1 ? 48 : 56
		if (options.fresh) this.lost = 0
		const foe = Option.getOrUndefined(lock)
		if (Predicate.isNotUndefined(foe)) {
			this.pair(hero, foe, base, dt, options)
			return
		}
		const lead = this.ahead(hero, dt, options)
		const aim = this.aim
		aim.point(0, 0)
		this.keep({hero, lead}, aim)
		const was = this.pan.value
		const before = this.follow(aim, base, dt, options)
		const side = this.side
		side.point(this.pan.value, this.tilt.value)
		const own = {hero, lead: STILL}
		const needs = this.keep(own, side)
		if (needs > 1.001) {
			this.wide.value = smaller(base + 12, this.degrees(needs))
			this.keep(own, side)
		}
		if (!options.fresh) {
			this.pan.speed = clamp(bearing(side.yaw - was) / dt, -9, 9)
			this.tilt.speed = clamp((side.pitch - before) / dt, -9, 9)
		}
		const small = Math.abs(side.yaw) + Math.abs(side.pitch) < 1e-4
		this.pan.value = small ? 0 : side.yaw
		this.tilt.value = small ? 0 : side.pitch
		const pitch = clamp(this.pitch + this.tilt.value, -1.4, 1.4)
		const mid = this.middle.between(hero.rig.head.at, hero.rig.pelvis.at, 0.5).add(this.eye, -1)
		const wanted = bearing(this.yaw + clamp(bearing(this.pan.value), -0.36, 0.36) - this.prior.yaw)
		const ideal = Math.atan2(mid.x, mid.z)
		const turn = Math.hypot(mid.x, mid.z) < 1 ? this.yaw : ideal
		// If a wall pins the arm during a fall, frame him from where it
		// actually is. Keep the original course inside the available cone.
		const desired = this.course(turn, ideal, wanted)
		const dx =
			direction === 0 || options.fresh
				? desired
				: direction * clamp(direction * bearing(turn - this.prior.yaw), 0, 8 * dt)
		const high = Math.atan2(mid.y, mid.x * Math.sin(this.prior.yaw + dx) + mid.z * Math.cos(this.prior.yaw + dx))
		const dy = clamp(Math.abs(high - pitch) > 0.36 ? high : pitch, -1.5, 1.4) - this.prior.pitch
		const gap = Math.abs(bearing(ideal - this.prior.yaw))
		const edge = Math.atan(this.aspect * Math.tan(this.fov * 0.5))
		const urgency = larger((gap - edge * 0.52) / (edge * 0.45), (Math.abs(high - this.prior.pitch) - 0.25) / 0.2)
		const speed = direction === 0 ? 1.1 + 9.89 * clamp(urgency) : 10.99
		const part = options.fresh ? 1 : smaller(1, (speed * dt) / larger(1e-6, Math.hypot(dx, dy)))
		this.prior.point(this.prior.yaw + dx * part, this.prior.pitch + dy * part)
		this.look(this.prior.yaw, this.prior.pitch)
		this.include(hero.rig.chest.at, hero.rig.head.at)
		this.lost = this.seen(hero.rig.chest.at) ? 0 : this.lost + dt
	}

	// Keep both bodies in one cone. Spend room in the lens before turning
	// the street. When they pass each other, do not swap shoulders.
	private pair(hero: Framed, enemy: Framed, base: number, dt: number, options: {readonly fresh: boolean}) {
		const chest: Vec = hero.rig.chest.at
		const other: Vec = enemy.rig.chest.at
		const home = this.middle.difference(chest, this.eye)
		const away = this.delta.difference(other, this.eye)
		const mid = this.direction.sum(home.unit(), away.unit()).unit()
		const yaw = Math.atan2(mid.x, mid.z)
		const pitch = Math.asin(clamp(mid.y, -1, 1))
		const flat = Math.cos(pitch)
		const side = Math.abs(home.x * Math.cos(yaw) - home.z * Math.sin(yaw))
		const depth = larger(0.01, home.dot(mid))
		const up = Math.abs(home.y * flat - (home.x * Math.sin(yaw) + home.z * Math.cos(yaw)) * mid.y)
		const extent = larger(side / this.aspect, up) / depth
		const target = clamp((2 * Math.atan(extent / 0.7)) / RAD, base, base + 26)
		this.wide.ease(target, target > this.wide.value ? 14 : 4, dt)
		// If there is spare room, let the pair travel across the picture.
		const room = Math.tan(this.fov * 0.5)
		const x = Math.atan(larger(0, room * this.aspect * 0.8 - side / depth))
		const y = larger(0, smaller(flat * 0.36, room * 0.65 - up / depth)) * clamp(Math.cos(bearing(yaw - this.prior.yaw)))
		const dx = bearing(yaw - this.prior.yaw)
		// When the arm passes over the midpoint its azimuth changes sides.
		// Look down the old axis until the turn catches up.
		const along = mid.x * Math.sin(this.prior.yaw) + mid.z * Math.cos(this.prior.yaw)
		const elevation = Math.atan2(mid.y, larger(0, along))
		const dy = clamp(elevation, -1.5, 1.4) - this.prior.pitch
		// Pan with the distant street while the pair has room to move.
		// Otherwise a sideways step turns both the lens and the background.
		const across =
			(this.old.x - this.eye.x) * Math.cos(this.prior.yaw) - (this.old.z - this.eye.z) * Math.sin(this.prior.yaw)
		const street = Math.atan2(across, 16)
		const tilt = dy - clamp(dy, -y, y) * Math.exp(-dt)
		// First keep the horizon still as the eye moves. Use the spare cone
		// for a quick step, not a pan through the whole street.
		const zone = Math.atan(larger(0, Math.tan(((base + 32) * RAD) / 2) * this.aspect * 0.84 - side / depth))
		const loose = dx - clamp(dx - street, -x, x) * Math.exp(-dt * 0.68)
		const urgent = dx - clamp(dx - street, -zone, zone)
		const pace = room * this.aspect * dt * 0.62
		const pan = Math.abs(urgent - street) > pace ? urgent : street + clamp(loose - street, -pace, pace)
		const budget = options.fresh ? Math.PI : 10.99 * dt
		const vertical = clamp(tilt, -budget, budget)
		const limit = Math.sqrt(larger(0, budget * budget - vertical * vertical))
		this.prior.point(this.prior.yaw + clamp(pan, -limit, limit), this.prior.pitch + vertical)
		this.look(this.prior.yaw, this.prior.pitch)
		this.include(chest, other)
		this.pan.reset(0)
		this.tilt.reset(0)
	}

	private include(chest: Vec, other: Vec) {
		const view = this.lens.set(this)
		this.side.point(0, 0)
		view.aim(this.side)
		const one = view.project(this.head, chest, 0, STILL)
		const two = view.project(this.foe, other, 0, STILL)
		const need = larger(larger(Math.abs(one.x), Math.abs(one.y)), larger(Math.abs(two.x), Math.abs(two.y)))
		if (need > 0.96) this.wide.value = smaller(116, this.degrees(need / 0.96))
	}

	private follow(aim: Angle, wide: number, dt: number, options: {readonly fresh: boolean}) {
		if (options.fresh) {
			this.pan.reset(aim.yaw)
			this.tilt.reset(aim.pitch)
			this.wide.reset(wide)
		} else {
			this.wide.ease(wide, wide > this.wide.value ? 14 : 4, dt)
			this.pan.value = aim.yaw + bearing(this.pan.value - aim.yaw)
		}
		const before = this.tilt.value
		if (!options.fresh) {
			this.pan.ease(aim.yaw, 8, dt)
			this.tilt.ease(aim.pitch, 8, dt)
		}
		return before
	}
	private degrees(need: number) {
		return (2 * Math.atan(Math.tan(this.fov / 2) * need)) / RAD
	}

	private keep(subject: Subject, side: Angle) {
		const view = this.lens.set(this)
		view.aim(side)

		const head = view.project(this.head, subject.hero.rig.head.at, 0.2, subject.lead)
		const hip = view.project(this.hip, subject.hero.rig.pelvis.at, -0.1, subject.lead)
		if (Math.abs(head.x) > 2 || Math.abs(head.y) > 2 || Math.abs(hip.x) > 2 || Math.abs(hip.y) > 2) {
			const mid = this.middle.between(subject.hero.rig.head.at, subject.hero.rig.pelvis.at, 0.5).add(this.eye, -1)
			const flat = Math.hypot(mid.x, mid.z)
			side.point(
				flat > 0.2 ? bearing(Math.atan2(mid.x, mid.z) - view.yaw) : 0,
				Math.atan2(mid.y, flat > 0.2 ? flat : mid.x * Math.sin(view.yaw) + mid.z * Math.cos(view.yaw)) - view.pitch
			)
		}
		return this.fit(subject, side, view)
	}

	private fit(subject: Subject, side: Angle, view: Projection) {
		const result = {need: 1, step: 0}
		while (result.step < 24) {
			view.aim(side)
			const a = view.project(this.head, subject.hero.rig.head.at, 0.2, subject.lead)
			const b = view.project(this.hip, subject.hero.rig.pelvis.at, -0.1, subject.lead)
			const feet = result.step <= 9
			const left = feet ? view.project(this.left, subject.hero.rig.legs[0].foot.at, -0.1, subject.lead) : a
			const right = feet ? view.project(this.right, subject.hero.rig.legs[1].foot.at, -0.1, subject.lead) : b
			const x = this.across
			const y = this.high
			x.fit(
				a.x,
				b.x,
				left.x,
				right.x,
				clamp(1 - 0.5 / (larger(1, this.eye.distance(subject.hero.rig.chest.at)) * view.wide), 0.38, WHOLE)
			)
			y.fit(a.y, b.y, left.y, right.y)
			result.need = larger(x.need, y.need)
			if (Math.abs(x.by) + Math.abs(y.by) < 0.002) break
			side.point(
				bearing(side.yaw + Math.atan(x.by * view.wide) / larger(0.3, Math.cos(view.pitch + side.pitch))),
				clamp(view.pitch + side.pitch + Math.atan(y.by * view.tall), -110 * RAD, 80 * RAD) - view.pitch
			)
			result.step += 1
		}
		return result.need
	}
}
