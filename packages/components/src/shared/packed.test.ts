import {assert, it} from '@effect/vitest'

import {Array, Number, Option} from 'effect'

import {GAP, packedPage, standOf} from './packed.ts'

const DUO = {height: 669, width: 951}

function packed(room: typeof DUO, heights: readonly number[], shape: Option.Option<number>) {
	const cells = Array.map(heights, height => ({height, least: height, most: height, wide: false}))
	return packedPage(room, {cells, shape, whole: true}, standOf(room, {cells: cells.length, shape}))
}

it('has one column folded, two across the open Duo and three along it', () => {
	assert.deepStrictEqual(
		Array.map([466, 669, 951], width => standOf({height: 900, width}, {cells: 9, shape: Option.some(1)}).columns),
		[1, 2, 3]
	)
})

it('makes no more columns than it has words for', () => {
	assert.strictEqual(standOf(DUO, {cells: 1, shape: Option.some(0.6)}).columns, 2)
	assert.strictEqual(standOf(DUO, {cells: 1, shape: Option.none()}).columns, 1)
})

it('packs blocks close, none over another', () => {
	const heights = [220, 90, 340, 160, 120, 260, 180]
	const page = packed(DUO, heights, Option.some(1.5))
	Array.forEach(heights, (height, at) => {
		const isClear = Array.every(
			heights,
			(other, beside) =>
				at === beside ||
				page.columns[at] !== page.columns[beside] ||
				(page.tops[at] ?? 0) + height + GAP <= (page.tops[beside] ?? 0) ||
				(page.tops[beside] ?? 0) + other + GAP <= (page.tops[at] ?? 0)
		)
		assert.isTrue(isClear)
	})
	assert.isBelow(Array.reduce(page.ends, 0, Number.max) - Array.reduce(page.ends, Infinity, Number.min), 120)
})

it('grows the picture into what a few words leave', () => {
	const along = {height: DUO.width, width: DUO.height}
	assert.strictEqual(standOf(along, {cells: 1, shape: Option.some(0.9)}).span, 1)
	assert.strictEqual(packed(along, [120], Option.some(0.9)).stand.span, 2)
	assert.strictEqual(packed(along, [20], Option.some(1.5)).stand.span, 2)
	assert.strictEqual(packed({height: 812, width: 375}, [20], Option.some(1.5)).stand.span, 1)
})
