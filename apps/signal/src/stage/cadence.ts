// A 25 ms gap at 120 Hz costs two refreshes, not one. Estimate from the
// nearest refresh (browser clocks round); count strict overruns separately.
// These are submission or completion intervals, not display timestamps.
import {Number} from 'effect'

import {larger} from '#rules/math.ts'

const BUDGET = 1000 / 120

export function cadence(gaps: readonly number[] | Float64Array) {
	const total = {missed120: 0, ms: 0, overBudget120: 0, slowest: 0}
	for (const gap of gaps) {
		total.ms += gap
		total.slowest = larger(total.slowest, gap)
		if (gap > BUDGET) total.overBudget120 += 1
		total.missed120 += larger(0, Number.decrement(Number.round(gap / BUDGET, 0)))
	}
	return {
		missed120: total.missed120,
		overBudget120: total.overBudget120,
		rate: total.ms > 0 ? Number.round((1000 * gaps.length) / total.ms, 1) : 0,
		slowest: Number.round(total.slowest, 2)
	}
}
