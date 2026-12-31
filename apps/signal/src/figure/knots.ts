// Points that remember where they were a picture ago, which is all their speed there is.
import {Number} from 'effect'

import type {Air} from './sheet.ts'

import {clamp, f32, forRange, lerp} from '#rules/math.ts'
import type {Quat} from '#rules/vector.ts'

// Writes how a quaternion turns as three rows of four numbers. The fourth of each is left as it is.
export function writeRotation(turn: Quat, out: Float32Array, at = 0) {
	const xx = turn.x * turn.x
	const yy = turn.y * turn.y
	const zz = turn.z * turn.z
	const xy = turn.x * turn.y
	const xz = turn.x * turn.z
	const yz = turn.y * turn.z
	const wx = turn.w * turn.x
	const wy = turn.w * turn.y
	const wz = turn.w * turn.z
	const dst = out
	dst[at] = 1 - 2 * (yy + zz)
	dst[Number.increment(at)] = 2 * (xy - wz)
	dst[at + 2] = 2 * (xz + wy)
	dst[at + 4] = 2 * (xy + wz)
	dst[at + 5] = 1 - 2 * (xx + zz)
	dst[at + 6] = 2 * (yz - wx)
	dst[at + 8] = 2 * (xz - wy)
	dst[at + 9] = 2 * (yz + wx)
	dst[at + 10] = 1 - 2 * (xx + yy)
}

export class Knots {
	readonly points: Float32Array<ArrayBuffer>
	protected readonly old: Float32Array<ArrayBuffer>
	protected readonly count: number
	private last = 0

	constructor(count: number) {
		this.count = count
		this.points = new Float32Array(count * 3)
		this.old = new Float32Array(count * 3)
	}

	// Everything a body that is somewhere else at once takes along.
	carry(x: number, y: number, z: number) {
		forRange(0, this.count, i => this.haul(i * 3, x, y, z))
	}

	// Without gaining any speed.
	protected haul(j: number, x: number, y: number, z: number) {
		this.nudge(j, x, y, z, 1)
		this.old[j] = f32(this.old, j) + x
		this.old[Number.increment(j)] = f32(this.old, Number.increment(j)) + y
		this.old[j + 2] = f32(this.old, j + 2) + z
	}

	protected nudge(j: number, x: number, y: number, z: number, share: number) {
		this.points[j] = f32(this.points, j) + x * share
		this.points[Number.increment(j)] = f32(this.points, Number.increment(j)) + y * share
		this.points[j + 2] = f32(this.points, j + 2) + z * share
	}

	protected gapSq(i: number, j: number) {
		const x = f32(this.points, i) - f32(this.points, j)
		const y = f32(this.points, Number.increment(i)) - f32(this.points, Number.increment(j))
		const z = f32(this.points, i + 2) - f32(this.points, j + 2)
		return x * x + y * y + z * z
	}

	// That share of the way to another point.
	protected toward(j: number, to: number, share: number) {
		this.points[j] = lerp(f32(this.points, j), f32(this.points, to), share)
		this.points[Number.increment(j)] = lerp(
			f32(this.points, Number.increment(j)),
			f32(this.points, Number.increment(to)),
			share
		)
		this.points[j + 2] = lerp(f32(this.points, j + 2), f32(this.points, to + 2), share)
	}

	// How much of the way it went last a point goes again, after a picture as long as this one.
	protected keeps(drag: number, air: Air) {
		const keep = (Math.exp(-(drag + air.slack * 5) * air.dt) * air.dt) / (this.last > 0 ? this.last : air.dt)
		this.last = air.dt
		return keep
	}

	// One number of a point goes on, at most so far, and is pushed.
	protected goOn(j: number, keep: number, push: number, most: number) {
		const was = f32(this.points, j)
		this.points[j] = was + clamp(was - f32(this.old, j), -most, most) * keep + push
		this.old[j] = was
	}

	// Asleep, a point stays where it was.
	protected doze(share: number, start: number, end: number) {
		forRange(start, end, j => {
			const p = f32(this.points, j)
			this.points[j] = p + (f32(this.old, j) - p) * share
		})
	}

	// Pulls two points toward their rest distance squared. `secondScale` is 1 when the second end moves, 0 when pinned.
	protected pullLink(i: number, j: number, restSq: number, hold: number, firstShare: number, secondScale: number) {
		const i1 = Number.increment(i)
		const j1 = Number.increment(j)
		const px = f32(this.points, i)
		const py = f32(this.points, i1)
		const pz = f32(this.points, i + 2)
		const x = f32(this.points, j) - px
		const y = f32(this.points, j1) - py
		const z = f32(this.points, j + 2) - pz
		const far = x * x + y * y + z * z + 1e-9
		const f = ((far - restSq) / (far + restSq)) * hold
		const near = f * firstShare
		this.points[i] = px + x * near
		this.points[i1] = py + y * near
		this.points[i + 2] = pz + z * near
		const back = 1 + (near - f) * secondScale
		this.points[j] = px + x * back
		this.points[j1] = py + y * back
		this.points[j + 2] = pz + z * back
	}

	// On the ground a point is held at that height and rubs along it.
	protected clampGround(j: number, low: number, rub: number) {
		const j1 = Number.increment(j)
		if (f32(this.points, j1) >= low) return
		this.points[j1] = low
		if (rub === 0) return
		const j2 = j + 2
		const ox = f32(this.old, j)
		const oz = f32(this.old, j2)
		this.old[j] = ox + (f32(this.points, j) - ox) * rub
		this.old[j2] = oz + (f32(this.points, j2) - oz) * rub
	}
}
