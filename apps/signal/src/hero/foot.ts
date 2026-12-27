// One foot: it stays where it was planted until its leg lets go, and never jumps from one place to the next.
import {Function, Number, Option, Tuple} from 'effect'

import {add, long, pointIn, sub, turnX, turnY, wayIn, join, placeAt} from './frames.ts'
import {BOOT, LEG, jointOf} from './limbs.ts'
import type {Frame, Leg, Mode} from './pose.ts'
import {FOOT, PART} from './row.ts'
import type {Row} from './row.ts'

import {clamp, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const HIP = {aside: 0.128, down: -0.012}
// So long a boot takes to come off the ground.
const LIFTS = 0.115
const SOLE = BOOT.toe + BOOT.heel

export type Footing = {
	readonly base: Vec3
	readonly dt: number
	readonly ground: (x: number, z: number) => number
	readonly mode: Mode
	readonly pelvis: Frame
	readonly row: Row
	readonly yaw: number
}

type Lock = {readonly heel: Vec3; readonly toe: Vec3; readonly yaw: number}
type Was = {readonly at: Vec3; readonly pitch: number; readonly release: number; readonly yaw: number}

// From the ankle to the edge the boot stands on: its heel while the toes are up.
function edgeOf(pitch: number) {
	return [0, -BOOT.high, pitch < 0 ? -BOOT.heel : BOOT.toe] satisfies Vec3
}

function isGliding(mode: Mode) {
	return mode === 'air' || mode === 'dodge'
}

function speedOf(mode: Mode) {
	if (isGliding(mode)) return 31
	if (mode === 'run') return 15.5
	return mode === 'ready' ? 5.1 : 8.3
}

export class Foot {
	private at: Vec3 = [0, 0, 0]
	private lock = Option.none<Lock>()
	private readonly side: number
	private was = Option.none<Was>()

	constructor(side: number) {
		this.side = side
	}

	reset() {
		this.lock = Option.none()
		this.was = Option.none()
	}

	private aim(footing: Footing) {
		const part = PART.feet + this.side * FOOT.long
		const pitch = footing.row.read(part + FOOT.pitch)
		const yaw = footing.row.read(part + FOOT.yaw) + footing.yaw
		return Option.match(this.was, {
			onNone: () => ({pitch, yaw}),
			onSome: was => ({
				pitch: was.pitch + clamp(pitch - was.pitch, -footing.dt * 21, footing.dt * 21),
				yaw: was.yaw + clamp(wrap(yaw - was.yaw), -footing.dt * 15, footing.dt * 15)
			})
		})
	}

	// Where the lock wants the ankle, unless the leg cannot follow any more.
	private held(lock: Lock, aim: {readonly pitch: number; readonly yaw: number}, hip: Vec3) {
		const boot = join(turnY(lock.yaw), turnX(aim.pitch))
		const at = sub(aim.pitch < 0 ? lock.heel : lock.toe, wayIn(boot, edgeOf(aim.pitch)))
		return Math.hypot(at[0] - this.at[0], at[2] - this.at[2]) > 0.29 ||
			Math.abs(wrap(aim.yaw - lock.yaw)) > 0.79 ||
			long(sub(at, hip)) > 1.014
			? Option.none()
			: Option.some({at, boot})
	}

	// A free boot leaves the ground with the speed it had. Whether it may be planted again at once.
	private follow(footing: Footing, was: Was, lowest: number) {
		const way = sub(this.at, was.at)
		const far = long(way)
		const most = footing.dt * speedOf(footing.mode)
		const isLate = far > most
		if (isLate) this.at = add(was.at, way, most / far)
		if (was.release > 0) {
			const lift = 0.077 * Math.sin((was.release * Math.PI) / LIFTS)
			this.at = [this.at[0], Number.max(this.at[1], lowest + lift), this.at[2]]
		}
		return !isLate && was.release <= 0
	}

	private plant(boot: Frame, aim: {readonly pitch: number; readonly yaw: number}) {
		const flat = turnY(aim.yaw)
		const toe = add(this.at, wayIn(boot, [0, -BOOT.high, BOOT.toe]))
		const heel = add(this.at, wayIn(boot, [0, -BOOT.high, -BOOT.heel]))
		this.lock = Option.some(
			aim.pitch < 0
				? {heel, toe: add(heel, wayIn(flat, [0, 0, SOLE])), yaw: aim.yaw}
				: {heel: add(toe, wayIn(flat, [0, 0, -SOLE])), toe, yaw: aim.yaw}
		)
	}

	step(footing: Footing) {
		const part = PART.feet + this.side * FOOT.long
		const sign = Number.decrement(this.side * 2)
		const turn = turnY(footing.yaw)
		const hip = pointIn(footing.pelvis, [sign * HIP.aside, HIP.down, 0])
		const wish = add(footing.base, wayIn(turn, footing.row.vec(part)))
		const aim = this.aim(footing)
		const free = join(turnY(aim.yaw), turnX(aim.pitch))
		const edge = wayIn(free, edgeOf(aim.pitch))
		const floor = footing.ground(wish[0], wish[2])
		const stands = clamp(footing.row.read(part + FOOT.stands))
		const lowest = floor - edge[1]
		this.at = [wish[0], Number.max(lowest, wish[1] + (floor - footing.base[1]) * stands), wish[2]]
		const isStanding = stands > 0.64 && !isGliding(footing.mode)
		const before = isStanding ? this.lock : Option.none<Lock>()
		const held = Option.flatMap(before, lock => this.held(lock, aim, hip))
		const isTorn = Option.isSome(before) && Option.isNone(held)
		const boot = Option.match(held, {onNone: () => free, onSome: one => one.boot})
		const was = Option.map(this.was, one => ({
			...one,
			release: Number.max(0, (isTorn ? LIFTS : one.release) - footing.dt)
		}))
		this.lock = Option.isSome(held) ? before : Option.none()
		const isFree = Option.isNone(held)
		this.at = Option.match(held, {onNone: () => this.at, onSome: one => Tuple.make(one.at[0], lowest, one.at[2])})
		const isSteady =
			!isFree || Option.match(was, {onNone: Function.constTrue, onSome: one => this.follow(footing, one, lowest)})
		const way = sub(this.at, hip)
		const reach = long(way)
		if (reach > 0.973 && isFree) {
			const near = add(hip, way, 0.973 / reach)
			this.at = [near[0], Number.max(near[1], lowest), near[2]]
		}
		const isPlanting = isFree && isStanding && !isTorn && isSteady && this.at[1] + edge[1] - floor < 0.018
		if (isPlanting) this.plant(boot, aim)
		this.was = Option.some({
			at: this.at,
			pitch: aim.pitch,
			release: Option.match(was, {onNone: Function.constant(0), onSome: one => one.release}),
			yaw: Option.match(this.lock, {onNone: () => aim.yaw, onSome: lock => lock.yaw})
		})
		const pole = wayIn(turn, [
			0.57 * footing.row.read(part + FOOT.knee) + sign * 0.17,
			0.14 + 0.3 * footing.row.read(Number.increment(part + FOOT.knee)),
			0.462 + 0.72 * footing.row.read(part + FOOT.knee + 2)
		])
		return {
			leg: {
				ankle: this.at,
				boot: placeAt(this.at, boot),
				hip,
				isPlanted: Option.isSome(this.lock),
				knee: jointOf(hip, this.at, pole, LEG)
			} satisfies Leg,
			tread: isPlanting ? Option.some([this.at[0], floor, this.at[2]] satisfies Vec3) : Option.none()
		}
	}
}
