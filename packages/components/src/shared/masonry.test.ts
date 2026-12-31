import {assert, it} from '@effect/vitest'

import {Array, Number, Option, Record, Struct, pipe} from 'effect'

import {MASONRY_GAP, masonry, masonryAfter, masonryFoot} from './masonry.ts'
import type {MasonryBox} from './masonry.ts'

// Past these in every column a tile is an older one.
const OLDER = 13

const GAP = MASONRY_GAP.round
const SHAPES = Array.makeBy(120, at => Option.some([0.6, 0.8, 1, 1.33, 1.7][at % 5] ?? 1))

it.each([3, 4, 5, 6, 7])('leaves every older tile of %s columns where it was when a newer one comes or goes', count => {
	const before = masonry(SHAPES, {columns: count, gap: GAP})
	const after = masonry([Option.some(0.75), ...SHAPES], {columns: count, gap: GAP})
	const without = masonry(Array.remove(SHAPES, OLDER), {columns: count, gap: GAP})
	function older(boxes: readonly MasonryBox[], newer: number) {
		const foot = masonryFoot(boxes)
		return pipe(
			boxes,
			Array.drop(OLDER * count + newer),
			Array.map(box => ({...box, top: Number.round(foot - box.top, 6)}))
		)
	}
	assert.deepStrictEqual(older(after, 1), older(before, 0))
	assert.deepStrictEqual(older(without, 0), older(before, 1))
})

it.each([3, 4, 5, 6, 7])('leaves what is being read in %s columns where it was when others come or go', count => {
	const wall = {columns: count, gap: GAP}
	const ids = Array.map(SHAPES, (_, at) => `${at}`)
	const boxes = masonry(SHAPES, wall)
	const line = 5 * count
	const gone = 8 * count
	// Two come, one leaves above and one below.
	const left = Array.remove(ids, gone)
	const shapes = Array.remove(SHAPES, gone)
	const now = {
		ids: ['a', 'b', ...Array.remove(left, 2)],
		shapes: [Option.some(0.6), Option.none(), ...Array.remove(shapes, 2)]
	}
	const after = masonryAfter({boxes, ids, shapes: SHAPES}, now, {...wall, reading: `${line}`})
	function read(all: readonly MasonryBox[], first: number) {
		const top = all[first]?.top ?? 0
		return pipe(
			all,
			Array.drop(first),
			Array.take(gone - line),
			Array.map(box => [box.column, Number.round(box.height, 6), Number.round(box.top - top, 6)])
		)
	}
	assert.strictEqual(after.length, SHAPES.length)
	assert.deepStrictEqual(read(after, Number.increment(line)), read(boxes, line))
})

it('stands the first tile over two columns and fills each one down from its top', () => {
	const boxes = masonry(SHAPES, {columns: 6, gap: GAP})
	assert.strictEqual(boxes.length, 120)
	assert.strictEqual(boxes[0]?.span, 2)
	// Under the large one, which stands in the first column too.
	assert.strictEqual(
		Option.getOrThrow(Array.findFirst(boxes, box => box.column === 1)).top,
		(boxes[0]?.height ?? 0) + GAP
	)
	for (const tiles of Record.values(Array.groupBy(boxes, box => `${box.column}`))) {
		assert.deepStrictEqual(
			Array.map(Array.tailNonEmpty(tiles), Struct.get('top')),
			Array.map(Array.initNonEmpty(tiles), box => box.top + box.height + GAP)
		)
	}
})

it('cuts a banner and a long page, and gives one without a picture a place', () => {
	const boxes = masonry([Option.none(), Option.some(12), Option.some(0.1), Option.none()], {columns: 7, gap: GAP})
	assert.deepStrictEqual(
		Array.map(boxes, box => Number.round(box.height, 3)),
		[1.333, 0.5, 1.778, 1]
	)
})
