import {bone} from './trail.ts'

import {clamp, forRange} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const EMPTY = new Float32Array(48)

// The current pose and three earlier ones. Sample by elapsed time, not FPS.
// Each contact gives way to the next, then rebounds once behind the player.
export class Brush {
	readonly words = new Float32Array(48)
	private readonly left = new Vec()
	private readonly right = new Vec()
	private readonly times = new Float64Array(4)
	private last = -Infinity
	private striking = false

	clear() {
		this.words.set(EMPTY)
		this.last = -Infinity
		this.striking = false
	}

	touch(now: number, pieces: Float32Array, tip: Vec, fast: number) {
		// Keep the last active tip even if a short stroke fell between samples.
		if (now - this.last >= 0.075 || (this.striking && fast <= 0)) {
			this.words.copyWithin(12, 0, 36)
			this.times.copyWithin(1, 0, 3)
			this.last = now
		}
		this.striking = fast > 0
		this.words[11] = 0
		this.times[0] = now
		forRange(1, 4, i => {
			const age = now - (this.times[i] ?? -Infinity)
			const weight = clamp(1 - age / 0.25) * Math.cos(15 * age)
			for (const offset of [3, 7, 11]) {
				const at = i * 12 + offset
				if (this.words[at] !== 0) this.words[at] = weight
			}
		})
		bone(pieces, 15, 0.12, this.left)
		bone(pieces, 16, 0.12, this.right)
		this.words.set([this.left.x, this.left.y, this.left.z, 1, this.right.x, this.right.y, this.right.z, 1])
		if (this.striking) this.words.set([tip.x, tip.y, tip.z, 1], 8)
	}
}
