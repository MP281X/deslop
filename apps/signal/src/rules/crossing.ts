// The legs walk in opposite pairs. A replay samples both ends of a tick;
// it never advances a platform by integrating a previous velocity.
import {Array, Number, Option, pipe} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Ride} from './land.ts'
import {atNum, clamp, ease} from './math.ts'
import type {Parcel} from './parcel.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'

// Pose slots in the crossing parcel: the hull, two diagonal pairs of legs, lift and piston.
const KEEL = 1
const HOIST = 6
const PISTON = 7

function lift(seconds: number) {
	const f = ((seconds % 12) + 12) % 12
	if (f <= 2) return 0
	if (f < 6) return ease((f - 2) / 4)
	return f < 8 ? 1 : ease((12 - f) / 4)
}

function warning(seconds: number) {
	const f = ((seconds % 7) + 7) % 7
	if (f < 2) return ease(f / 2)
	return f < 2.35 ? ease((2.35 - f) / 0.35) : 0
}

export function piston(t: number) {
	return 1.25 * warning(t)
}
export function keel(t: number) {
	return -1.2 * exactCos((t * (2 * Math.PI)) / 11)
}
export function hoist(t: number) {
	return 8.85 * lift(t)
}
export function stride(t: number, leg: {readonly other: boolean}) {
	const stroke = (((t % 11) + 11) % 11) / 5.5
	const f = clamp((stroke % 1) * 2 - (leg.other ? 1 : 0))
	return {along: (stroke >= 1 ? -1 : 1) * 1.2 * Number.decrement(2 * ease(f)), up: 1.25 * exactSin(Math.PI * f) ** 2}
}
class Carriage {
	readonly id: number
	readonly offset = new Vec()
	private readonly before = new Vec()
	private readonly along = new Vec()
	readonly across = new Vec()

	constructor(axes: Float64Array, index: number) {
		this.id = Number.increment(index)
		const i = index * 6
		this.along.put(atNum(axes, i), 0, atNum(axes, i + 2))
		this.across.put(atNum(axes, i + 3), 0, atNum(axes, i + 5))
	}

	private pose(t: number, to: Vec) {
		if (this.id === PISTON) return to.put(0, 0, 0).add(this.across, piston(t))
		if (this.id === KEEL || this.id === HOIST) {
			return to.put(0, this.id === HOIST ? hoist(t) : 0, 0).add(this.along, keel(t))
		}
		const foot = stride(t, {other: this.id === 3 || this.id === 4})
		return to.put(0, foot.up, 0).add(this.along, foot.along)
	}

	tick(n: number) {
		this.pose(Number.decrement(n) / HZ, this.before)
		this.pose(n / HZ, this.offset)
	}
	ride(out: Ride) {
		const by: Ride = out
		by.id = this.id
		by.dx = this.offset.x - this.before.x
		by.dy = this.offset.y - this.before.y
		by.dz = this.offset.z - this.before.z
		by.turn = 0
		by.vx = by.dx * HZ
		by.vy = by.dy * HZ
		by.vz = by.dz * HZ
		return true
	}
}

export class Crossing {
	private readonly parts: readonly Carriage[]
	private readonly horn: Vec
	private readonly push = new Vec()
	private readonly mouths: readonly Vec[]
	constructor(plan: Parcel) {
		const axes = plan.doubles()
		this.parts = Array.makeBy(axes.length / 6, i => new Carriage(axes, i))
		const at = plan.doubles()
		this.horn = new Vec(atNum(at, 0), atNum(at, 1) + 1.15, atNum(at, 2))
		this.mouths = Array.map([-2, 1, 4], w => new Vec().sum(this.horn, this.direction, w))
	}
	offset(index: number) {
		return this.parts[index]?.offset ?? this.still
	}
	private readonly still = new Vec()
	private get direction() {
		return this.parts[Number.decrement(PISTON)]?.across ?? this.push
	}
	tick(n: number) {
		for (const part of this.parts) part.tick(n)
		const f = (((n / HZ) % 7) + 7) % 7
		this.push.put(0, 0, 0)
		if (Number.between(f, {maximum: 3.45, minimum: 2})) {
			this.push.add(this.direction, (4.8 * exactSin((Math.PI * (f - 2)) / 1.45)) / HZ)
		}
	}
	sweep(at: Vec, alt: number) {
		if (this.push.x === 0 && this.push.z === 0) return
		for (const mouth of this.mouths) {
			if (Math.abs(mouth.y - at.y - alt) < 2.55 && exactHypot(mouth.x - at.x, mouth.z - at.z) < 2.55) {
				at.add(this.push)
				return
			}
		}
	}
	ride(index: number, out: Ride) {
		return pipe(
			this.parts,
			Array.get(index),
			Option.exists(part => part.ride(out))
		)
	}
}
