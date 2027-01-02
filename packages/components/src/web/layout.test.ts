import {assert, it} from '@effect/vitest'

import {Array, Option, Order} from 'effect'

import {edgesToward, runsNear} from './layout.ts'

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
		return Option.getOrElse(edgesToward(key, at, tiles), () => at)
	}
	assert.deepStrictEqual([toward('ArrowDown', 0), toward('ArrowDown', 1), toward('ArrowDown', 4)], [3, 2, 4])
	assert.deepStrictEqual([toward('ArrowUp', 5), toward('ArrowUp', 4), toward('ArrowUp', 0)], [2, 0, 0])
	assert.deepStrictEqual([toward('ArrowRight', 0), toward('ArrowRight', 3), toward('ArrowRight', 4)], [1, 4, 2])
	assert.deepStrictEqual([toward('ArrowLeft', 2), toward('ArrowLeft', 5), toward('End', 0)], [0, 3, 5])
})

it('draws the runs that reach into the view, and those kept', () => {
	// Ten runs, two units tall each; run 1 reaches down beside two later ones.
	const runs = Array.makeBy(10, at => ({bottom: at * 2 + (at === 1 ? 6 : 2), top: at * 2}))
	function near(top: number, bottom: number, kept: readonly number[]) {
		return Array.sort(runsNear(runs, {bottom, kept, top}), Order.Number)
	}
	assert.deepStrictEqual(near(0, 3, []), [0, 1])
	assert.deepStrictEqual(near(6, 8, []), [1, 3])
	// What only touches the view is out of it.
	assert.deepStrictEqual(near(8, 10, [0, 9]), [0, 4, 9])
	assert.deepStrictEqual(near(100, 103, [5]), [5])
})
