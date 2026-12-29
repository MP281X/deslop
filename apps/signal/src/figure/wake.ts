// Three brush strokes in the slipstream of the open hood. Measure the air at the back
// of the skull, not the pelvis: even a turn on the spot sweeps the tips sideways.
import {Number} from 'effect'

import type {Air} from './sheet.ts'

import {clamp, f32, lerp} from '#rules/math.ts'
import type {Bone} from '#rules/skeleton.ts'
import {Quat, Vec} from '#rules/vector.ts'

function axis(pose: Float32Array, j: number, x: number, y: number, z: number) {
	return f32(pose, j) * x + f32(pose, Number.increment(j)) * y + f32(pose, j + 2) * z + f32(pose, j + 3)
}

export class Wake {
	private readonly at = new Vec()
	private readonly last = new Vec()
	private readonly flow = new Vec()
	private readonly tip = new Vec()
	private readonly gust = new Vec()
	private readonly inverse = new Quat()
	private first = true
	private phase = 0
	private strength = 0

	step(head: Bone, air: Air, options: {readonly calm?: boolean}) {
		head.point(this.at, 0, 0.12, -0.32)
		if (this.first) this.last.set(this.at)
		this.first = false
		this.gust
			.difference(this.last, this.at)
			.scale(1 / air.dt)
			.add(air.wind)
			.turn(this.inverse.inverse(head.turn))
		this.last.set(this.at)
		const calm = options.calm === true
		const live = calm ? 0 : 1 - air.slack
		const follow = 1 - Math.exp(-air.dt * (calm ? 4 : 9))
		this.gust.put(clamp(this.gust.x, -7, 7), clamp(this.gust.y, -5, 5), clamp(-this.gust.z, -3, 8)).scale(live)
		this.flow.between(this.flow, this.gust, follow)
		this.tip.between(this.tip, this.flow, follow)
		this.strength = lerp(this.strength, clamp(this.flow.length() / 4) * live, follow)
		this.phase += air.dt * (2.9 * this.strength + 0.24 * this.flow.z)
	}

	// Write after the arrival and loose-piece transforms. The twelve spare vec4s
	// are the old hood spine (60–63) and the space after the skirt (233–240).
	write(pose: Float32Array) {
		this.stroke(pose, 60, -1, 0.63, 0.046, 0.7)
		this.stroke(pose, 233, 0, 0.78, 0.04, 2.4)
		this.stroke(pose, 237, 1, 0.55, 0.036, 4.1)
	}

	private stroke(pose: Float32Array, row: number, side: number, length: number, width: number, offset: number) {
		const out = pose
		const loop = {k: 0}
		while (loop.k < 4) {
			const u = loop.k / 3
			const wave = offset + this.phase - u * 7
			const curl = 0.04 + 0.033 * this.strength
			// Bend across the back only beyond the lip; seen from behind the tips fan out instead of stacking.
			const drift = -0.27 + lerp(this.flow.x, this.tip.x, u) * 0.044
			const x = side * (0.031 + u * 0.142) + u * (Math.cos(wave) * curl + u * drift)
			const y =
				1.744 -
				side * (0.037 + 0.095 * u) +
				u * (0.088 + lerp(this.flow.y, this.tip.y, u) * 0.018) +
				Math.sin(wave) * curl * u * 1.3
			const z = -0.065 - u * (length + 0.05 + lerp(this.flow.z, this.tip.z, u) * 0.02)
			const at = (row + loop.k) * 4
			out[at] = axis(pose, 48, x, y, z)
			out[Number.increment(at)] = axis(pose, 52, x, y, z)
			out[at + 2] = axis(pose, 56, x, y, z)
			out[at + 3] = width * (loop.k === 1 ? 0.61 : 1 - u ** 6)
			loop.k += 1
		}
	}
}
