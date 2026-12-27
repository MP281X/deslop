// The pose of one figure as the shader reads it, softened where it changes from one move to the next.
import {ROW} from './skeleton.ts'

import {forRange, lerp, soft} from '#rules/math.ts'

export class Fade {
	private readonly before = new Float32Array(ROW)
	private readonly lasts: number
	private readonly rows: Float32Array
	private since = -Infinity

	constructor(rows: Float32Array, lasts: number) {
		this.lasts = lasts
		this.rows = rows
	}

	// From the pose of this moment. Call it before the next one is written.
	begin(clock: number) {
		this.before.set(this.rows)
		this.since = clock
	}

	cut() {
		this.since = -Infinity
	}

	apply(clock: number) {
		if (clock < this.since || clock - this.since >= this.lasts) return
		const share = soft(clock - this.since, 0, this.lasts)
		forRange(0, ROW, i => {
			this.rows[i] = lerp(this.before[i] ?? 0, this.rows[i] ?? 0, share)
		})
	}
}
