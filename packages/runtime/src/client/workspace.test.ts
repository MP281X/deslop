import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {leadsNowhere} from './workspace.ts'

function isLost(before: Option.Option<readonly string[]>, after: readonly string[], item = Option.some('one')) {
	return leadsNowhere(
		item,
		{
			after: AsyncResult.success(after),
			before: Option.match(before, {onNone: () => AsyncResult.initial(), onSome: AsyncResult.success})
		},
		(found, id) => Array.contains(found, id)
	)
}

it('says an address leads nowhere once, when the first answer lacks its item', () => {
	assert.isTrue(isLost(Option.none(), ['two']))
	assert.isFalse(isLost(Option.none(), ['one', 'two']))
	assert.isFalse(isLost(Option.none(), ['two'], Option.none()))
	// One deleted while it was open is no wrong address.
	assert.isFalse(isLost(Option.some(['one', 'two']), ['two']))
	assert.isFalse(isLost(Option.some(['two']), ['two']))
})
