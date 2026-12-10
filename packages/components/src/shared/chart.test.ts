import {assert, it} from '@effect/vitest'

import {DateTime} from 'effect'

import {axisPosition, restartPositions} from '#src/shared/chart.ts'

function time(minute: number) {
	return DateTime.makeUnsafe(minute * 60_000)
}
const now = time(60)

it('aligns timestamps and restarts to the same trailing hour', () => {
	assert.strictEqual(axisPosition(time(15), now), 25)
	assert.deepStrictEqual(restartPositions([time(-1), time(15), time(60), time(61)], now), [25, 100])
})
