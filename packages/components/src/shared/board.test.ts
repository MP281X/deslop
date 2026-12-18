import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Number, Option, Struct, pipe} from 'effect'

import {bars, momentLabel, momentOf, slotCaption, slotIndex, ticksOf} from '#src/shared/board.ts'
import {durationOf} from '#src/shared/format.ts'

// The axis of a board of 60 slots a minute apart.
const BOARD = {first: 1440 - 60, moments: Array.makeBy(60, Function.constUndefined), slot: 60_000}

it('labels a historical range with the time of its final slot, its ticks a whole number of slots apart', () => {
	assert.deepStrictEqual(
		pipe(ticksOf(BOARD, '24h'), Array.last, Option.map(Struct.get('label'))),
		Option.some(momentLabel(BOARD, '24h', 59))
	)
	assert.deepStrictEqual(Array.map(ticksOf(BOARD, '24h'), Struct.get('x')), [14, 29, 44, 59])
})

it("stacks a slot's parts in order, leaving out empty ones", () => {
	const stack = [
		{color: 'red', value: 2},
		{color: 'grey', value: 0},
		{color: 'green', value: 1}
	]
	assert.deepStrictEqual(
		Array.map(bars(3, stack, 4), bar => ({color: bar.color, x: bar.x, y: bar.y})),
		[
			{color: 'red', x: 3, y: 0.5},
			{color: 'green', x: 3, y: 0.25}
		]
	)
})

function epochMillis(iso: string) {
	return DateTime.toEpochMillis(DateTime.makeUnsafe(iso))
}

it('names a slot by the time it starts, whole slots from the epoch', () => {
	const hour = {first: Math.floor(epochMillis('2026-12-04T12:00:00Z') / 60_000), slot: 60_000}
	assert.strictEqual(momentLabel(hour, '1h', 0), momentOf('1h', 60_000, epochMillis('2026-12-04T12:00:00Z')))
	assert.strictEqual(momentLabel(hour, '1h', 5), momentOf('1h', 60_000, epochMillis('2026-12-04T12:05:00Z')))
})

it("captions a chart with one bar's span, or the picked bar's moment", () => {
	const hour = {first: Math.floor(epochMillis('2026-12-04T12:00:00Z') / 60_000), slot: 60_000}
	assert.strictEqual(slotCaption(hour, '1h', Option.none()), `per ${durationOf(Duration.minutes(1))}`)
	assert.strictEqual(slotCaption(hour, '1h', Option.some(5)), momentLabel(hour, '1h', 5))
})

it('names a moment on a 24-hour clock, or a date for ranges of days, whatever the device locale', () => {
	const at = epochMillis('2026-12-04T15:28:40Z')
	assert.match(momentOf('1h', 60_000, at), /^\d\d:\d\d$/u)
	assert.match(momentOf('10m', 10_000, at), /^\d\d:\d\d:\d\d$/u)
	assert.match(momentOf('30d', 86_400_000, at), /^\d{1,2} [A-Z][a-z]{2}$/u)
})

it('names slots under a minute by their seconds, so neighbours read differently', () => {
	const slots = {first: Math.floor(epochMillis('2026-12-04T23:33:40Z') / 10_000), slot: 10_000}
	assert.notStrictEqual(momentLabel(slots, '10m', 0), momentLabel(slots, '10m', 1))
	assert.strictEqual(momentLabel(slots, '10m', 1), momentOf('10m', 10_000, epochMillis('2026-12-04T23:33:50Z')))
})

it('spreads five ticks over a short board without naming a slot twice', () => {
	assert.deepStrictEqual(
		Array.map(ticksOf({first: 0, moments: [1, 2, 3], slot: 60_000}, '1h'), Struct.get('x')),
		[0, 1, 2]
	)
})

it('keeps a slot by its number as the window slides, and has no index for one that has left', () => {
	assert.deepStrictEqual(slotIndex(BOARD, BOARD.first + 12), Option.some(12))
	assert.deepStrictEqual(slotIndex(BOARD, Number.decrement(BOARD.first)), Option.none())
	assert.deepStrictEqual(slotIndex(BOARD, BOARD.first + 60), Option.none())
})
