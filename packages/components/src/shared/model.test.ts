import {assert, it} from '@effect/vitest'

import {Control, checkedActions} from '#src/shared/model.ts'

it('rejects repeated ids before a toolbar or its folded menu can dispatch them', () => {
	const remove = Control.cases.Command.make({id: 'remove', label: 'Delete'})
	const more = Control.cases.Menu.make({id: 'more', items: [remove], label: 'More'})
	assert.throws(() => {
		checkedActions([remove, remove])
	})
	assert.throws(() => {
		checkedActions([more, remove])
	})
	assert.throws(() => {
		checkedActions([more, Control.cases.Menu.make({id: 'edit', items: [remove], label: 'Edit'})])
	})
	const actions = [more, Control.cases.Command.make({id: 'close', label: 'Close'})]
	assert.strictEqual(checkedActions(actions), actions)
})
