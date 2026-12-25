import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {clampShape, layoutMasonry, masonryBeside, masonryColumns, masonryPlace, masonryTop} from './masonry.ts'

it('clamps extreme aspect ratios and defaults missing ones to a square', () => {
	assert.strictEqual(clampShape(undefined), 1)
	assert.strictEqual(clampShape(0.16), 0.56)
	assert.strictEqual(clampShape(0.16, {leads: true}), 0.65)
	assert.strictEqual(clampShape(10.15), 1.8)
	assert.strictEqual(clampShape(0.75), 0.75)
})

it('picks 3 columns on a phone and 7 at 1512 px', () => {
	assert.strictEqual(masonryColumns(382, 3), 3)
	assert.strictEqual(masonryColumns(1512, 3), 7)
})

it('gives the newest save two columns and keeps older saves in their columns when a new save arrives', () => {
	const shapes = Array.makeBy(60, index => [0.6, 0.8, 1.0, 1.33, 1.7][index % 5])
	const before = layoutMasonry(shapes, {columns: 3, gap: 3, leads: true, width: 382})
	assert.strictEqual(before.items[0]?.column, 0)
	assert.isTrue((before.items[0]?.width ?? 0) > (before.items[1]?.width ?? 0) * 1.9)
	assert.strictEqual(before.items[1]?.column, 2)
	assert.strictEqual(before.items[1]?.y, 0)
	// Prepending one save keeps the body's columns unchanged.
	const after = layoutMasonry([0.75, ...shapes], {columns: 3, gap: 3, leads: true, width: 382})
	const moved = Array.countBy(
		Array.range(6, shapes.length - 1),
		index => before.items[index]?.column !== after.items[index + 1]?.column
	)
	assert.strictEqual(moved, 0)
})

it('restores the same tile across a fold and navigates geometrically with arrow keys', () => {
	const shapes = Array.makeBy(24, index => [0.7, 1.0, 1.4][index % 3])
	const ids = Array.makeBy(24, index => `save-${index}`)
	const narrow = layoutMasonry(shapes, {columns: 3, gap: 3, leads: true, width: 382})
	const wide = layoutMasonry(shapes, {columns: 6, gap: 3, leads: true, width: 760})
	const place = Option.getOrThrow(masonryPlace(narrow, ids, 500))
	const restored = masonryTop(wide, ids, place)
	const target = wide.items[place.at]
	assert.isDefined(target)
	assert.isTrue(restored >= (target?.y ?? 0) && restored <= (target?.y ?? 0) + (target?.height ?? 0))
	assert.deepStrictEqual(masonryBeside(narrow, 'ArrowRight', 0), Option.some(1))
	assert.deepStrictEqual(masonryBeside(narrow, 'ArrowLeft', 1), Option.some(0))
	assert.deepStrictEqual(masonryBeside(narrow, 'Home', 10), Option.some(0))
	assert.deepStrictEqual(masonryBeside(narrow, 'End', 0), Option.some(23))
})
