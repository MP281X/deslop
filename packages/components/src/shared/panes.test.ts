import {assert, it} from '@effect/vitest'

import {Function} from 'effect'

import {stableOrder} from './panes.ts'

it('keeps the order the person saw while they hold the list, and re-sorts once they let go', () => {
	const sorted = ['web', 'db', 'new', 'api']
	const shown = ['api', 'gone', 'web', 'db']
	assert.deepStrictEqual(
		[
			stableOrder(sorted, {held: true, id: Function.identity, shown}),
			stableOrder(sorted, {held: false, id: Function.identity, shown})
		],
		[['api', 'web', 'db', 'new'], sorted]
	)
})
