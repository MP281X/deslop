import {assert, it} from '@effect/vitest'

import {Array, Option, pipe} from 'effect'

import {bars, momentLabel, ticksOf} from '#src/shared/board.ts'

// The axis of a board of 60 slots a minute apart.
const BOARD = {end: 86_400_000, length: 59 * 60_000}

it('names the time axis from the range, ending at now', () => {
	assert.deepStrictEqual(
		pipe(
			ticksOf(BOARD, '24h'),
			Array.last,
			Option.map(tick => tick.label)
		),
		Option.some('now')
	)
	assert.deepStrictEqual(
		Array.map(ticksOf(BOARD, '24h'), tick => tick.x),
		[0, 15, 30, 45, 59]
	)
})

it('draws a slot as bars from the busiest to the faintest, leaving out empty parts', () => {
	const stack = [
		{color: 'red', value: 2},
		{color: 'blue', value: 0},
		{color: 'green', value: 1}
	]
	assert.deepStrictEqual(
		Array.map(bars(3, stack, 4, 1), bar => ({color: bar.color, opacity: bar.opacity, x: bar.x, y: bar.y})),
		[
			{color: 'red', opacity: 1, x: 3, y: 0.5},
			{color: 'green', opacity: 1, x: 3, y: 0.25}
		]
	)
	assert.strictEqual(bars(0, stack, 4, 0)[0]?.opacity, 0.22)
})

it('names the slots of a ten-minute board by their seconds', () => {
	const board = {end: 86_400_000, length: 590_000}
	assert.notStrictEqual(momentLabel(board, '10m', 58), momentLabel(board, '10m', 59))
})
