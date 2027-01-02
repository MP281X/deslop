import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {packedPage, standOf} from './packed.ts'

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

it('reads down each column in turn and ends them nearly level', () => {
	const page = packed(DUO, [90, 150, 120, 160, 100, 140, 110], Option.none())
	assert.deepStrictEqual(page.columns, [0, 0, 0, 1, 1, 2, 2])
	assert.deepStrictEqual(page.tops, [20, 130, 300, 20, 200, 20, 180])
	assert.isBelow(page.length, 480)
})

it('starts beside the picture, and a screen further down where one is full', () => {
	assert.deepStrictEqual(
		packed(DUO, [300, 250, 500, 60, 400, 400, 300], Option.some(0.6)).columns,
		[1, 1, 2, 2, 0, 1, 2]
	)
})

it('grows the picture into what a few words leave', () => {
	const along = {height: DUO.width, width: DUO.height}
	assert.strictEqual(standOf(along, {cells: 1, shape: Option.some(0.9)}).span, 1)
	assert.strictEqual(packed(along, [120], Option.some(0.9)).stand.span, 2)
	assert.strictEqual(packed(along, [20], Option.some(1.5)).stand.span, 2)
	assert.strictEqual(packed({height: 812, width: 375}, [20], Option.some(1.5)).stand.span, 1)
})

it('leaves the picture whole where all of it fits on the screen', () => {
	const stand = packed(DUO, [350], Option.some(0.75)).stand
	assert.isAtLeast(stand.height, (stand.width + 20) / 0.75)
})
