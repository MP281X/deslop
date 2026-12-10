import {assert, it} from '@effect/vitest'

import {Array} from 'effect'

import {mirrorSpans} from '#src/shared/slots.ts'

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
