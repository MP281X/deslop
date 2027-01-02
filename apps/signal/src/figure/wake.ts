// Three brush strokes in the slipstream of the open hood. Measure the air at the back
// of the skull, not the pelvis: even a turn on the spot sweeps the tips sideways.
import {Number} from 'effect'

import {axis} from './knots.ts'
import type {Air} from './sheet.ts'

import {clamp, forRange, lerp, smooth} from '#rules/math.ts'
import type {Bone} from '#rules/skeleton.ts'
import {Quat, Vec} from '#rules/vector.ts'

// The twelve spare vec4s are the old hood spine (60–63) and the space after the skirt (233–240).
const STROKES: readonly Stroke[] = [
	{aside: 0.8, length: 0.8, offset: 0.7, rise: [0, 0.07, 0.16, 0.18], row: 60, side: -1, width: 0.068},
	{aside: 0.72, length: 1, offset: 1.5, rise: [0, 0.03, 0, -0.04], row: 233, side: 0, width: 0.074},
	{aside: 0.5, length: 0.7, offset: 3.1, rise: [0, 0.03, -0.09, -0.27], row: 237, side: 1, width: 0.062}
]

// Thick from the hood on, and thin only at its end.
const WIDTHS = [0.8, 1.15, 1.25, 0] as const

// How much of a bow of the head they make good.
const LEVEL = 0.75

type Stroke = {
	// Metres its end flies to his left: they all sweep to one side, and none hides his back.
	readonly aside: number
	readonly length: number
	readonly offset: number
	// Metres it bows up or down on its way: one rides high, one level and one low.
	readonly rise: readonly number[]
	readonly row: number
	readonly side: number
	readonly width: number
}

export class Wake {
	private readonly at = new Vec()
	private readonly last = new Vec()
	private readonly flow = new Vec()
	private readonly tip = new Vec()
	private readonly gust = new Vec()
	private readonly level = new Vec()
	private readonly spot = new Vec()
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
		// However he holds his head, they stream level: bent over a blow they would stand up like horns.
		head.point(this.level, 0, 0.12, -1.32)
		this.level.put(0, LEVEL * (this.at.y - this.level.y), 0).turn(this.inverse)
		const calm = options.calm === true
		const live = calm ? 0 : 1 - air.slack
		const follow = 1 - Math.exp(-air.dt * (calm ? 4 : 9))
		this.gust.put(clamp(this.gust.x, -7, 7), clamp(this.gust.y, -5, 5), clamp(-this.gust.z, -3, 8)).scale(live)
		this.flow.between(this.flow, this.gust, follow)
		this.tip.between(this.tip, this.flow, follow)
		this.strength = lerp(this.strength, clamp(this.flow.length() / 4) * live, follow)
		this.phase += air.dt * (2.9 * this.strength + 0.24 * this.flow.z)
	}

	// Write after the arrival and loose-piece transforms.
	write(pose: Float32Array) {
		for (const stroke of STROKES) this.stroke(pose, stroke)
	}

	private stroke(pose: Float32Array, stroke: Stroke) {
		const side: number = stroke.side
		const out = pose
		forRange(0, 4, k => {
			const u = k / 3
			const wave = stroke.offset + this.phase - u * 4.2
			// They swing widest from a third of their way on.
			const full = smooth(u, 0, 0.5)
			const curl = 0.085 + 0.035 * this.strength
			// Bend across the back only beyond the lip; seen from behind the tips fan out instead of stacking.
			const drift = stroke.aside + lerp(this.flow.x, this.tip.x, u) * 0.075
			const x = side * (0.031 + u * 0.1) + full * Math.cos(wave) * curl * 0.6 + u * drift
			const y =
				1.6 -
				side * 0.008 +
				(stroke.rise[k] ?? 0) +
				u * lerp(this.flow.y, this.tip.y, u) * 0.018 +
				Math.sin(wave) * curl * full * 0.7
			const z = -0.13 - u * (stroke.length + 0.05 + lerp(this.flow.z, this.tip.z, u) * 0.02)
			this.spot.put(x, y, z).add(this.level, u * u * stroke.length)
			const at = (stroke.row + k) * 4
			out[at] = axis(pose, 48, this.spot)
			out[Number.increment(at)] = axis(pose, 52, this.spot)
			out[at + 2] = axis(pose, 56, this.spot)
			out[at + 3] = stroke.width * (WIDTHS[k] ?? 0)
		})
	}
}
