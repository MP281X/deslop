import {assert, it} from '@effect/vitest'

import {Array, String} from 'effect'

import {mirrorSpans, slotPlot, slotTicks} from '#src/shared/slots.ts'

it('stacks a slot’s bars outward from the centre line and starts the next slot over', () => {
	const spans = mirrorSpans([
		{color: 'blue', opacity: 1, value: 1, x: 0, y: 0.25},
		{color: 'gray', opacity: 1, value: 1, x: 0, y: 0.5},
		{color: 'blue', opacity: 0.5, value: 1, x: 1, y: 0.4},
		{color: 'gray', opacity: 0.5, value: 1, x: 1, y: 0.9}
	])
	assert.deepStrictEqual(
		Array.map(spans, span => [span.x, span.from, span.to]),
		[
			[0, 0, 0.25],
			[0, 0.25, 0.75],
			[1, 0, 0.4],
			[1, 0.4, 1]
		]
	)
})

it('draws a window as sixty slots, brightest where it was busiest, and starts the figure there', () => {
	const plot = slotPlot(
		[
			{at: 30 * 60_000, from: 0, parts: [{color: 'blue', value: 10}], text: '10%'},
			{at: 60 * 60_000, from: 30 * 60_000, parts: [{color: 'blue', value: 40}], text: '40%'}
		],
		0,
		60 * 60_000,
		50
	)
	assert.strictEqual(plot.bars.length, 60)
	assert.deepStrictEqual([plot.bars[0]?.y, plot.bars[59]?.y], [0.2, 0.8])
	assert.strictEqual(plot.bars[59]?.opacity, 1)
	assert.isBelow(plot.bars[0]?.opacity ?? 1, 0.5)
	assert.strictEqual(plot.peak, 59)
	assert.deepStrictEqual([plot.figures[0], plot.figures[59]], ['10%', '40%'])
	assert.strictEqual(String.endsWith(plot.readouts[59] ?? '', ' · 40%'), true)
})

it('leaves a slot nothing was read in empty and puts the figure on the last slot of an empty window', () => {
	const plot = slotPlot([{at: 6 * 60_000, from: 0, parts: [{color: 'blue', value: 1}], text: '1'}], 0, 60 * 60_000, 1)
	assert.deepStrictEqual(
		Array.map(plot.bars, bar => bar.x),
		[0, 1, 2, 3, 4, 5]
	)
	assert.strictEqual(plot.figures[30], '')
	assert.strictEqual(plot.peak, 5)
	assert.strictEqual(slotPlot([], 0, 60 * 60_000, 1).peak, 59)
	assert.deepStrictEqual(
		Array.map(slotTicks(['a', 'b', 'c']), tick => tick.x),
		[0, 30, 59]
	)
})
