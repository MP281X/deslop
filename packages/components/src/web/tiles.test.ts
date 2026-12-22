import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {tileBeside} from './tiles.ts'

// Four across, the first as large as four:
//   0 0 1 2
//   0 0 3 4
//   5 6 7
const GRID = {columns: 4, count: 8, leads: true}

function to(key: string, at: number) {
	return Option.getOrElse(tileBeside(key, at, GRID), () => at)
}

it('walks a grid whose first tile is as large as four', () => {
	assert.deepStrictEqual(
		[to('ArrowDown', 0), to('ArrowDown', 1), to('ArrowDown', 2), to('ArrowDown', 3), to('ArrowDown', 4)],
		[5, 3, 4, 7, 7]
	)
	assert.deepStrictEqual(
		[to('ArrowUp', 0), to('ArrowUp', 2), to('ArrowUp', 3), to('ArrowUp', 5), to('ArrowUp', 6), to('ArrowUp', 7)],
		[0, 2, 1, 0, 0, 3]
	)
	assert.deepStrictEqual([to('ArrowLeft', 0), to('ArrowRight', 7), to('End', 2), to('Home', 6)], [0, 7, 7, 0])
	assert.deepStrictEqual([to('ArrowDown', 5), to('ArrowDown', 7)], [5, 7])
})

it('walks an even grid, a short last line ending at its last tile', () => {
	const even = {columns: 3, count: 7, leads: false}
	assert.deepStrictEqual(
		[tileBeside('ArrowDown', 1, even), tileBeside('ArrowDown', 5, even), tileBeside('ArrowUp', 6, even)],
		[Option.some(4), Option.some(6), Option.some(3)]
	)
})
