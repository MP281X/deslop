// What a row of samples says: its middle, its worst, and what it costs at 120 pictures a second.
import {Array, Number} from 'effect'

import {isFiniteNumber, larger} from '#rules/math.ts'

// At 240 pictures a second no window of ten seconds is longer.
const MOST = 2560
export const BUDGET = 1000 / 120

// A 25 ms gap at 120 Hz costs two refreshes, not one. Estimate from the
// nearest refresh (browser clocks round); count strict overruns separately.
// These are GPU completion intervals, not display timestamps.
export function cadence(gaps: readonly number[] | Float64Array, tails: readonly number[] = []) {
	const total = {missed120: 0, ms: 0, overBudget120: 0, slowest: 0}
	function count(gap: number) {
		total.ms += gap
		total.slowest = larger(total.slowest, gap)
		if (gap > BUDGET) total.overBudget120 += 1
		total.missed120 += larger(0, Number.decrement(Number.round(gap / BUDGET, 0)))
	}
	for (const gap of gaps) count(gap)
	// The window can end with work still queued. Count the wait but not an extra picture.
	for (const tail of tails) count(tail)
	return {
		missed120: total.missed120,
		overBudget120: total.overBudget120,
		rate: total.ms > 0 ? Number.round((1000 * gaps.length) / total.ms, 1) : 0,
		slowest: Number.round(total.slowest, 2)
	}
}

// Under 0 without any.
function meanOf(values: Float64Array) {
	const mean = Number.sumAll(values) / values.length
	return isFiniteNumber(mean) ? Number.round(mean, 2) : -1
}

// How long one pass of the graphics chip took in the pictures that ran it, and which share of a 120 Hz picture its slow
// ones need.
export function passStats(values: Float64Array) {
	const sorted = values.toSorted()
	const n = sorted.length
	function at(share: number) {
		return Number.round(sorted[Number.min(Number.decrement(n), Math.floor(n * share))] ?? -1, 2)
	}
	return {
		budget: n > 0 ? Number.round(at(0.99) / BUDGET, 2) : -1,
		count: n,
		mean: meanOf(sorted),
		p50: at(0.5),
		p99: at(0.99)
	}
}
export type PassStats = ReturnType<typeof passStats>

// The samples of one window. Kept for the next one, so that no picture makes a new row.
export class Samples {
	private readonly row = new Float64Array(MOST)
	private count = 0

	add(value: number) {
		if (this.count === MOST) return
		this.row[this.count] = value
		this.count += 1
	}

	clear() {
		this.count = 0
	}

	get size() {
		return this.count
	}

	get values() {
		return this.row.subarray(0, this.count)
	}

	get mean() {
		return meanOf(this.values)
	}

	// The middle one, the worst of a hundred and the worst of all, under 0 without any.
	spread() {
		const sorted = this.values.toSorted()
		function at(index: number) {
			return Number.round(sorted[index] ?? -1, 2)
		}
		return {
			last: at(Number.decrement(sorted.length)),
			middle: at(Math.floor(sorted.length / 2)),
			worst: at(Math.floor(sorted.length * 0.99))
		}
	}

	over(limit: number) {
		return Array.countBy(this.values, value => value > limit)
	}
}
