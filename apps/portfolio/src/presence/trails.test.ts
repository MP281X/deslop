import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

import {Scene, Visitor, VisitorId} from './contract.ts'
import {appendTrails, movingPoints, trailCells} from './shared.ts'

const START = {color: '#da702c', id: 'a', x: 0, y: 0}
const VIEWPORT = {height: 1040, width: 2600}

it('fills skipped cells on the 26px grid and lets separate passes blend until they fade', () => {
	const across = {...START, x: 0.04}
	const first = trailCells(Option.none(), START, VIEWPORT, 0)
	const second = appendTrails(first, [START], [across], {at: 100, size: VIEWPORT})
	assert.deepStrictEqual(
		Array.map(second, cell => [cell.x, cell.y]),
		[
			[1, 1],
			[27, 1],
			[53, 1],
			[79, 1],
			[105, 1]
		]
	)
	const back = appendTrails(second, [across], [START], {at: 200, size: VIEWPORT})
	assert.deepStrictEqual(Array.map(back, Struct.get('x')), [1, 27, 53, 79, 105, 79, 53, 27, 1])
	assert.deepStrictEqual(appendTrails(back, [START], [START], {at: 1200, size: VIEWPORT}), [])
	assert.strictEqual(Array.length(trailCells(Option.some(START), {...START, color: '#879a39'}, VIEWPORT, 1200)), 1)
})

it('keeps only the newest 1,024 passes across a busy stage', () => {
	const starts = Array.makeBy(12, index => ({...START, id: `p${index}`}))
	const cells = appendTrails(
		[],
		starts,
		Array.map(starts, point => ({...point, x: 1})),
		{at: 0, size: VIEWPORT}
	)
	assert.strictEqual(cells.length, 1024)
	assert.deepStrictEqual(Option.map(Array.last(cells), Struct.get('x')), Option.some(2601))
})

function guest(id: string, options: {readonly isDrawn: boolean}) {
	return Visitor.make({...START, id: VisitorId.make(id), isDrawn: options.isDrawn, name: id})
}

it('draws the other visitors on the profile and uses only this tab for its own trail', () => {
	const own = VisitorId.make('reader')
	const room = Scene.make({
		own,
		visitors: [guest(own, {isDrawn: true}), guest('other', {isDrawn: true}), guest('print', {isDrawn: false})]
	})
	const points = movingPoints(Option.some(room), 0)
	assert.deepStrictEqual(Array.map(points, Struct.get('id')), ['Alpha · bot', 'Beta · bot', 'other'])
	assert.strictEqual(room.visitors.length, 3)
})

it('moves both bots without a room, each on a closed lap', () => {
	const first = movingPoints(Option.none(), 0)
	const next = movingPoints(Option.none(), 500)
	assert.strictEqual(first.length, 2)
	assert.isTrue(Array.every(first, (point, index) => point.x !== next[index]?.x))
	assert.deepStrictEqual(first, movingPoints(Option.none(), 27_000 * 23))
})
