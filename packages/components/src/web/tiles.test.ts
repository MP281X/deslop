import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {tileBeside, tileToward} from './tiles.ts'

// Four across, the first two columns wide beside three lines:
//   0 0 1 2
//   0 0 3 4
//   0 0 5 6
//   7 8 9
const GRID = {columns: 4, count: 10, leads: true}

function to(key: string, at: number) {
	return Option.getOrElse(tileBeside(key, at, GRID), () => at)
}

it('walks a grid whose first tile leads', () => {
	assert.deepStrictEqual(
		[to('ArrowDown', 0), to('ArrowDown', 1), to('ArrowDown', 4), to('ArrowDown', 5), to('ArrowDown', 6)],
		[7, 3, 6, 9, 9]
	)
	assert.deepStrictEqual(
		[to('ArrowUp', 0), to('ArrowUp', 2), to('ArrowUp', 3), to('ArrowUp', 7), to('ArrowUp', 8), to('ArrowUp', 9)],
		[0, 2, 1, 0, 0, 5]
	)
	assert.deepStrictEqual([to('ArrowLeft', 0), to('ArrowRight', 9), to('End', 2), to('Home', 6)], [0, 9, 9, 0])
	assert.deepStrictEqual([to('ArrowDown', 7), to('ArrowDown', 9)], [7, 9])
})

it('walks an even grid, a short last line ending at its last tile', () => {
	const even = {columns: 3, count: 7, leads: false}
	assert.deepStrictEqual(
		[tileBeside('ArrowDown', 1, even), tileBeside('ArrowDown', 5, even), tileBeside('ArrowUp', 6, even)],
		[Option.some(4), Option.some(6), Option.some(3)]
	)
})

it('walks tiles of any height by what stands beside them', () => {
	//   0 0 1
	//   0 0 2
	//   3 4 2
	//   3   5
	const tiles = Array.map(
		[
			{height: 2, left: 0, top: 0, width: 2},
			{height: 1, left: 2, top: 0, width: 1},
			{height: 2, left: 2, top: 1, width: 1},
			{height: 2, left: 0, top: 2, width: 1},
			{height: 1, left: 1, top: 2, width: 1},
			{height: 1, left: 2, top: 3, width: 1}
		],
		tile => ({bottom: tile.top + tile.height, left: tile.left, right: tile.left + tile.width, top: tile.top})
	)
	function toward(key: string, at: number) {
		return Option.getOrElse(tileToward(key, at, tiles), () => at)
	}
	assert.deepStrictEqual([toward('ArrowDown', 0), toward('ArrowDown', 1), toward('ArrowDown', 4)], [3, 2, 4])
	assert.deepStrictEqual([toward('ArrowUp', 5), toward('ArrowUp', 4), toward('ArrowUp', 0)], [2, 0, 0])
	assert.deepStrictEqual([toward('ArrowRight', 0), toward('ArrowRight', 3), toward('ArrowRight', 4)], [1, 4, 2])
	assert.deepStrictEqual([toward('ArrowLeft', 2), toward('ArrowLeft', 5), toward('End', 0)], [0, 3, 5])
})
