import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {TileActionId, TileRemoval} from '@deslop/components/wall'

import {stillAsked} from './wall.ts'

function removal(id: string, question = 'Delete the Anthropic key?') {
	return Option.some(TileRemoval.make({id: TileActionId.make(id), kind: 'delete', question}))
}

it('closes a question once another key takes the place of the one it is about, and keeps it otherwise', () => {
	const asked = removal('first')
	assert.deepStrictEqual(stillAsked(asked, removal('second')), Option.none())
	assert.deepStrictEqual(stillAsked(asked, Option.none()), Option.none())
	assert.deepStrictEqual(stillAsked(asked, removal('first', 'Delete it?')), asked)
})
