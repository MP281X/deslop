import {assert, it} from '@effect/vitest'

import {DateTime} from 'effect'

import {axisPosition, capacityTicks, restartPositions, roundScale, scaleTicks} from '#src/shared/chart.ts'

function time(minute: number) {
	return DateTime.makeUnsafe(minute * 60_000)
}
const now = time(60)

it('aligns timestamps and restarts to the same trailing hour', () => {
	assert.strictEqual(axisPosition(time(15), now), 25)
	assert.deepStrictEqual(restartPositions([time(-1), time(15), time(60), time(61)], now), [25, 100])
})

it('scales a series to a round top with round gridlines', () => {
	assert.strictEqual(roundScale(197), 300)
	assert.strictEqual(roundScale(83.6), 100)
	assert.deepStrictEqual(scaleTicks(300), [0, 100, 200, 300])
	assert.deepStrictEqual(scaleTicks(100), [0, 50, 100])
	assert.deepStrictEqual(capacityTicks(64.9), [0, 20, 40, 64.9])
	assert.deepStrictEqual(capacityTicks(1836.5), [0, 500, 1000, 1836.5])
})
