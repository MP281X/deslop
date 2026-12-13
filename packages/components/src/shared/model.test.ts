import {assert, it} from '@effect/vitest'

import {checkedActions} from '#src/shared/model.ts'

it('rejects repeated ids before a toolbar or its folded menu can dispatch them', () => {
	const remove = {id: 'remove', label: 'Delete'}
	const more = {id: 'more', label: 'More', menu: [remove]}
	assert.throws(() => {
		checkedActions([remove, remove])
	})
	assert.throws(() => {
		checkedActions([more, remove])
	})
	assert.throws(() => {
		checkedActions([more, {id: 'edit', label: 'Edit', menu: [remove]}])
	})
	const actions = [more, {id: 'close', label: 'Close'}]
	assert.strictEqual(checkedActions(actions), actions)
})
