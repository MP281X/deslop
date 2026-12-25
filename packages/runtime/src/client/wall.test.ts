import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {Tile, TileActionId, TileId, TileRemoval, Timeline, Wall} from '@deslop/components/wall'

import {rangeShown, stillAsked} from './wall.ts'

function removal(id: string, question = 'Delete the Anthropic key?') {
	return Option.some(TileRemoval.make({id: TileActionId.make(id), kind: 'delete', question}))
}

it('closes a question once another key takes the place of the one it is about, and keeps it otherwise', () => {
	const asked = removal('first')
	assert.deepStrictEqual(stillAsked(asked, removal('second')), Option.none())
	assert.deepStrictEqual(stillAsked(asked, Option.none()), Option.none())
	assert.deepStrictEqual(stillAsked(asked, removal('first', 'Delete it?')), asked)
})

it('lights the range of the wall still drawn while its server is away, else the one asked for', () => {
	const from = DateTime.makeUnsafe(0)
	const month = Wall.make({
		tiles: [
			Tile.make({
				facts: [],
				figure: '',
				health: 'fine',
				hours: [],
				id: TileId.make('machine'),
				name: '',
				timeline: Option.some(
					Timeline.make({
						charts: [],
						from,
						marks: [],
						to: DateTime.add(from, {days: 30}),
						troubled: Option.none(),
						up: Option.none()
					})
				),
				words: ''
			})
		]
	})
	assert.strictEqual(rangeShown(AsyncResult.success(month), '7d'), '30d')
	assert.strictEqual(rangeShown(AsyncResult.success(month, {waiting: true}), '7d'), '7d')
	assert.strictEqual(rangeShown(AsyncResult.initial(), '7d'), '7d')
})
