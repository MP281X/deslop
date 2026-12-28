// Points that remember where they were a picture ago, which is all their speed there is.
import {Number} from 'effect'

import {f32} from '#rules/math.ts'
import type {Quat} from '#rules/vector.ts'

// Writes a unit quaternion's 3x3 rotation matrix (row-major) into a reusable 9-float buffer.
export function writeRotation(turn: Quat, out: Float32Array) {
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
	dst[0] = 1 - 2 * (yy + zz)
	dst[1] = 2 * (xy - wz)
	dst[2] = 2 * (xz + wy)
	dst[3] = 2 * (xy + wz)
	dst[4] = 1 - 2 * (xx + zz)
	dst[5] = 2 * (yz - wx)
	dst[6] = 2 * (xz - wy)
	dst[7] = 2 * (yz + wx)
	dst[8] = 1 - 2 * (xx + yy)
}

export class Knots {
	readonly points: Float32Array<ArrayBuffer>
	protected readonly old: Float32Array<ArrayBuffer>

	constructor(count: number) {
		this.points = new Float32Array(count * 3)
		this.old = new Float32Array(count * 3)
	}

	// Everything a body that is somewhere else at once takes along.
	carry(x: number, y: number, z: number) {
		const loop = {j: 0}
		while (loop.j < this.points.length) {
			const j1 = Number.increment(loop.j)
			const j2 = loop.j + 2
			this.points[loop.j] = f32(this.points, loop.j) + x
			this.old[loop.j] = f32(this.old, loop.j) + x
			this.points[j1] = f32(this.points, j1) + y
			this.old[j1] = f32(this.old, j1) + y
			this.points[j2] = f32(this.points, j2) + z
			this.old[j2] = f32(this.old, j2) + z
			loop.j += 3
		}
	}

	// Asleep, a point stays where it was.
	protected doze(share: number, start: number, end: number) {
		const loop = {j: start}
		while (loop.j < end) {
			const p = f32(this.points, loop.j)
			this.points[loop.j] = p + (f32(this.old, loop.j) - p) * share
			loop.j += 1
		}
	}

	// Pulls two points toward their rest distance squared. `secondScale` is 1 when the second end moves, 0 when pinned.
	protected pullLink(i: number, j: number, restSq: number, hold: number, firstShare: number, secondScale: number) {
		const i1 = Number.increment(i)
		const i2 = i + 2
		const j1 = Number.increment(j)
		const j2 = j + 2
		const px = f32(this.points, i)
		const py = f32(this.points, i1)
		const pz = f32(this.points, i2)
		const qx = f32(this.points, j)
		const qy = f32(this.points, j1)
		const qz = f32(this.points, j2)
		const wx = qx - px
		const wy = qy - py
		const wz = qz - pz
		const far = wx * wx + wy * wy + wz * wz + 1e-9
		const f = ((far - restSq) / (far + restSq)) * hold
		const near = f * firstShare
		if (near !== 0) {
			this.points[i] = px + wx * near
			this.points[i1] = py + wy * near
			this.points[i2] = pz + wz * near
		}
		if (secondScale !== 0) {
			const back = (near - f) * secondScale
			this.points[j] = qx + wx * back
			this.points[j1] = qy + wy * back
			this.points[j2] = qz + wz * back
		}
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
