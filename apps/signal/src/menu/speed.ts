// Always-on compact hand-drawn FPS sparkline over a trailing minute of quarter-second samples.
// A slow frame leaves a red stroke when it falls out of the mean.
import {Array, Number, Predicate, pipe} from 'effect'

import {INK, RED} from './ink.ts'
import type {Pen} from './pen.ts'

import {clamp, f32, forRange, larger, smaller} from '#rules/math.ts'

const SPAN = 240
const BEAT = 250
const SECOND = 1000

export class Speed {
	private gaps = Array.empty<{readonly at: number; readonly gap: number}>()
	private readonly fps = new Float32Array(SPAN)
	private readonly slow = new Float32Array(SPAN)
	private last = 0
	private next = 0
	private n = 0
	private budget = SECOND / 60

	private shows(at: number) {
		if (this.last > 0 && at - this.last < 2000) this.gaps[this.gaps.length] = {at, gap: at - this.last}
		this.last = at
	}

	// Most screens show 60 or 120 pictures a second: the middle gap says which this one does.
	private aims() {
		if (this.gaps.length < 31) return
		const sorted = pipe(
			this.gaps,
			Array.takeRight(60),
			Array.sortWith(one => one.gap, Number.Order)
		)
		const mid = sorted[Math.floor(sorted.length / 2)]
		if (Predicate.isNotUndefined(mid)) this.budget = SECOND / (mid.gap < 11 ? 120 : 60)
	}

	// Counts what the graphics chip has finished, not what the browser asked for.
	picture(at: number, chip: {readonly shown: boolean}) {
		if (chip.shown) this.shows(at)
		if (at < this.next) return false
		this.next = at + BEAT
		this.gaps = Array.filter(this.gaps, p => at - p.at <= SECOND)
		const oldest = this.gaps[0]
		if (this.n === 0 && Predicate.isUndefined(oldest)) return false
		if (this.n % 8 === 0) this.aims()
		const i = this.n % SPAN
		this.fps[i] = Predicate.isUndefined(oldest) ? 0 : (SECOND * this.gaps.length) / (at - oldest.at + oldest.gap)
		this.slow[i] = Array.reduce(this.gaps, 0, (worst, p) =>
			at - p.at <= BEAT && p.gap > this.budget * 1.6 ? larger(worst, p.gap) : worst
		)
		this.n += 1
		return true
	}

	private get lastIndex() {
		return Number.decrement(this.n + SPAN) % SPAN
	}

	private get rate() {
		return `${Number.round(f32(this.fps, this.lastIndex), 0)}`
	}

	small(pen: Pen) {
		pen.reset(61)
		pen.write(this.rate, 9, 11, {colour: INK, unit: 2.5, width: 1.28})
		const path = Array.empty<number>()
		const length = smaller(48, this.n)
		forRange(0, length, i => {
			const j = (this.n - length + i) % SPAN
			const x = 48 + i * 1.25
			// Leave a separate lane below the trace, above the torn edge at y=31.
			const y = 9 + clamp(1 - f32(this.fps, j) / 120) * 11
			path[path.length] = x
			path[path.length] = y
			const late = f32(this.slow, j)
			if (late > 0) pen.line([x, 23, x, 25 + clamp(late / this.budget / 6) * 4], 2.4, RED)
		})
		if (length > 1) pen.line(path, 2.6)
	}
}
