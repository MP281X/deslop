// The same strike that will be heard later. At most four bolts fit in the draw;
// the strongest of them also lights the sky and the shade on the ground.
import {Number} from 'effect'

import type {Picture} from './effects.ts'

import type {Bolt} from '#render/storm.ts'
import {nearby} from '#render/storm.ts'
import {f32, larger, smaller, smooth} from '#rules/math.ts'

const LAST = 1.5

export class Lightning {
	readonly words = new Float32Array(4 + 4 * 12)
	readonly flash = new Float32Array(4)
	count = 0

	update(frame: Picture) {
		this.count = 0
		this.flash[3] = 0
		for (const bolt of nearby(frame.clock, 1)) {
			const age = frame.clock - bolt.at
			if (Number.between(age, {maximum: LAST, minimum: 0})) {
				this.strike(frame, bolt, age)
			}
		}
		this.words[0] = this.count
		this.words[1] = frame.calm ? 0 : 1
	}
	private strike(frame: Picture, bolt: Bolt, age: number) {
		const light = frame.calm
			? 0.45 * smooth(age, 0, 0.5) * (1 - smooth(age, 0.7, LAST))
			: larger(1 - 0.58 * smooth(age, 0.09, 0.24), 0.72 * smooth(age, 0.29, 0.32)) * (1 - smooth(age, 0.42, 1.3))
		if (light * bolt.size > f32(this.flash, 3)) {
			const dx = bolt.x - frame.cam[0]
			const dz = bolt.z - frame.cam[2]
			const d = Math.hypot(dx, dz)
			const scale = d === 0 ? 1 : d
			this.flash.set([dx / scale, dz / scale, bolt.high / scale, light * bolt.size])
		}
		if (this.count < 4) {
			this.words.set(
				[
					bolt.x,
					bolt.y,
					bolt.z,
					bolt.high,
					age,
					light,
					bolt.seed,
					bolt.wide,
					bolt.great ? 1 : 0,
					bolt.size,
					frame.calm ? 1 : smaller(1, age / 0.03),
					frame.calm ? smooth(age, 0, 0.4) * (1 - smooth(age, 1, LAST)) : 1 - smooth(age, 0.95, LAST)
				],
				4 + 12 * this.count
			)
			this.count = Number.increment(this.count)
		}
	}
}
