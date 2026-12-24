import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {tileBeside} from './tiles.ts'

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
