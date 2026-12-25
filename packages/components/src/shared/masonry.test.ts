import {assert, it} from '@effect/vitest'

import {Array, Number, Option, Record} from 'effect'

import {masonry} from './masonry.ts'

const SHAPES = Array.makeBy(60, at => Option.some([0.6, 0.8, 1, 1.33, 1.7][at % 5] ?? 1))

it.each([3, 4, 5, 6, 7])('leaves every older tile of %s columns where it was when a new one comes', count => {
	const before = masonry(SHAPES, count)
	const after = masonry([Option.some(0.75), ...SHAPES], count)
	// Past those that may stand beside the large one.
	const older = Array.range(count * 3, 59)
	assert.deepStrictEqual(
		Array.map(older, at => after[Number.increment(at)]?.column),
		Array.map(older, at => before[at]?.column)
	)
})

it('stands the first tile over two columns and fills each one down from its top', () => {
	const boxes = masonry(SHAPES, 6)
	assert.strictEqual(boxes.length, 60)
	assert.strictEqual(boxes[0]?.span, 2)
	// Under the large one, which stands in the first column too.
	assert.strictEqual(Option.getOrThrow(Array.findFirst(boxes, box => box.column === 1)).top, boxes[0]?.height)
	for (const tiles of Record.values(Array.groupBy(boxes, box => `${box.column}`))) {
		assert.deepStrictEqual(
			Array.map(Array.tailNonEmpty(tiles), box => [box.gaps, box.top]),
			Array.map(Array.initNonEmpty(tiles), box => [Number.increment(box.gaps), box.top + box.height])
		)
	}
})

it('cuts a banner and a long page, and gives one without a picture a place', () => {
	const boxes = masonry([Option.none(), Option.some(12), Option.some(0.1), Option.none()], 7)
	assert.deepStrictEqual(
		Array.map(boxes, box => Number.round(box.height, 3)),
		[1.333, 0.5, 1.778, 1]
	)
})
