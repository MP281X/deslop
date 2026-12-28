// Look a fraction of a second ahead. Keep the hero's head and hips inside the
// picture first, then the opponent, then the hero's feet.
import {Option, Struct, Function, Tuple} from 'effect'

import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const WHOLE = 0.92
const EDGE = 0.85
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
type Projected = {readonly x: number; readonly y: number}
type Subject = {readonly hero: Fighter; readonly lead: Vec; readonly other: Option.Option<Vec>}
function adjust(
	a: number,
	b: number,
	feet: Option.Option<readonly [number, number]>,
	foe: Option.Option<number>,
	bound = WHOLE
) {
	const hi = larger(a, b)
	const lo = smaller(a, b)
	const need = larger(1, (hi - lo) / bound / 2)
	const shift = Option.match(feet, {
		onNone: Function.constant(0),
		onSome: foot => {
			const top = larger(hi, larger(foot[0], foot[1]))
			const bottom = smaller(lo, smaller(foot[0], foot[1]))
			return top - bottom <= bound * 2 ? clamp(0, top - bound, bottom + bound) : 0
		}
	})
	const x = Option.match(foe, {onNone: () => shift, onSome: q => clamp(shift, q - EDGE, q + EDGE)})
	return {
		by: hi - lo > bound * 2 ? (hi + lo) / 2 : clamp(x, hi - bound, lo + bound),
		need: Option.match(foe, {
			onNone: () => need,
			onSome: q => larger(need, (larger(hi, q) - smaller(lo, q)) / (bound + EDGE))
		})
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
	private based = 0
	private readonly prior = new Angle()
	locked = false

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
		const direction = new Vec().difference(this.at, this.eye).unit()
		const delta = new Vec().difference(point, this.eye)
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

	whole(hero: Fighter, lock: Option.Option<Fighter>, dt: number, options: {readonly fresh: boolean}) {
		this.locked = Option.isSome(lock)
		const base = this.aspect > 1 ? 48 : 56
		const lead = (body: Fighter) =>
			options.fresh
				? STILL
				: new Vec(
						body.velocity.x - (this.eye.x - this.old.x) / dt,
						body.vy - (this.eye.y - this.old.y) / dt,
						body.velocity.z - (this.eye.z - this.old.z) / dt
					).scale(0.07)
		const other = Option.map(lock, foe => new Vec().sum(foe.rig.belly.at, lead(foe)))
		const aim = new Angle()
		const need = this.keep({hero, lead: lead(hero), other}, aim)
		const wide = this.locked ? clamp(this.degrees(need), base, base + 12) : base
		const was = this.pan.value
		const before = this.follow(aim, wide, dt, options)
		this.based = this.pitch
		const side = new Angle(this.pan.value, this.tilt.value)
		const own = {hero, lead: STILL, other: Option.none<Vec>()}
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
		const yaw = this.yaw + this.pan.value
		const pitch = clamp(this.pitch + this.tilt.value, -1.4, 1.4)
		const mid = new Vec().between(hero.rig.head.at, hero.rig.pelvis.at, 0.5).add(this.eye, -1)
		const flat = Math.hypot(mid.x, mid.z)
		const ideal = Math.atan2(mid.x, mid.z)
		const high = Math.atan2(mid.y, flat)
		const dx = bearing((Math.abs(bearing(ideal - yaw)) > 0.45 && flat > 0.35 ? ideal : yaw) - this.prior.yaw)
		const dy = clamp(Math.abs(high - pitch) > 0.42 ? high : pitch, -1.4, 1.4) - this.prior.pitch
		const part = options.fresh ? 1 : smaller(1, (11 * dt) / larger(1e-6, Math.hypot(dx, dy)))
		this.prior.point(this.prior.yaw + dx * part, this.prior.pitch + dy * part)
		this.look(this.prior.yaw, this.prior.pitch)
	}

	private follow(aim: Angle, wide: number, dt: number, options: {readonly fresh: boolean}) {
		if (options.fresh) {
			this.pan.reset(aim.yaw)
			this.tilt.reset(aim.pitch)
			this.wide.reset(wide)
		} else {
			this.wide.ease(wide, wide > this.wide.value ? 14 : 4, dt)
			if (this.locked) this.tilt.value += this.based - this.pitch
			this.pan.value = aim.yaw + bearing(this.pan.value - aim.yaw)
		}
		const before = this.tilt.value
		if (!options.fresh) {
			this.pan.ease(aim.yaw, this.locked ? 22 : 8, dt)
			this.tilt.ease(aim.pitch, this.locked ? 22 : 8, dt)
		}
		return before
	}
	private degrees(need: number) {
		return (2 * Math.atan(Math.tan(this.fov / 2) * need)) / RAD
	}

	private projection(side: Angle) {
		const tall = Math.tan(this.fov / 2)
		const wide = tall * (this.aspect === 0 ? 0.65 : this.aspect)
		const yaw = this.yaw
		const pitch = this.pitch
		return {
			pitch,
			project: (point: Vec, up: number, by: Vec) => {
				const a = yaw + side.yaw
				const b = pitch + side.pitch
				const x = point.x + by.x - this.eye.x
				const y = point.y + by.y + up - this.eye.y
				const z = point.z + by.z - this.eye.z
				const on = x * Math.sin(a) + z * Math.cos(a)
				const d = larger(0.05, on * Math.cos(b) + y * Math.sin(b))
				return {x: (x * Math.cos(a) - z * Math.sin(a)) / d / wide, y: (y * Math.cos(b) - on * Math.sin(b)) / d / tall}
			},
			tall,
			wide,
			yaw
		}
	}

	private keep(subject: Subject, side: Angle) {
		const view = this.projection(side)

		const head = view.project(subject.hero.rig.head.at, 0.2, subject.lead)
		const hip = view.project(subject.hero.rig.pelvis.at, -0.1, subject.lead)
		if (Math.abs(head.x) > 2 || Math.abs(head.y) > 2 || Math.abs(hip.x) > 2 || Math.abs(hip.y) > 2) {
			const mid = new Vec().between(subject.hero.rig.head.at, subject.hero.rig.pelvis.at, 0.5).add(this.eye, -1)
			const flat = Math.hypot(mid.x, mid.z)
			side.point(
				flat > 0.2 ? bearing(Math.atan2(mid.x, mid.z) - view.yaw) : 0,
				Math.atan2(mid.y, flat > 0.2 ? flat : mid.x * Math.sin(view.yaw) + mid.z * Math.cos(view.yaw)) - view.pitch
			)
		}
		const result = {need: 1, step: 0}
		while (result.step < 24) {
			const a = view.project(subject.hero.rig.head.at, 0.2, subject.lead)
			const b = view.project(subject.hero.rig.pelvis.at, -0.1, subject.lead)
			const feet =
				result.step > 9 || (this.locked && Option.isNone(subject.other))
					? Option.none<readonly [Projected, Projected]>()
					: Option.some([
							view.project(subject.hero.rig.legs[0].foot.at, -0.1, subject.lead),
							view.project(subject.hero.rig.legs[1].foot.at, -0.1, subject.lead)
						] as const)
			const foe = Option.map(subject.other, point => view.project(point, 0, STILL))
			const x = adjust(
				a.x,
				b.x,
				Option.map(feet, f => Tuple.make(f[0].x, f[1].x)),
				Option.map(foe, Struct.get('x')),
				clamp(1 - 0.5 / (larger(1, this.eye.distance(subject.hero.rig.chest.at)) * view.wide), 0.38, WHOLE)
			)
			const y = adjust(
				a.y,
				b.y,
				Option.map(feet, f => Tuple.make(f[0].y, f[1].y)),
				Option.map(foe, Struct.get('y'))
			)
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
