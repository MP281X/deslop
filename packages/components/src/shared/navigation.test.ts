import {assert, it} from '@effect/vitest'

import {move} from '#src/shared/navigation.ts'

it('keeps a replaced entry at the start of the history', () => {
	assert.deepStrictEqual(
		move({entries: ['/detail/first'], index: 0, seq: 0}, {action: 'replace', seq: 1, url: '/detail/second'}),
		{entries: ['/detail/second'], index: 0, seq: 1}
	)
})

it('keeps the previous entry when replacing a pushed entry', () => {
	const replaced = move(move({entries: ['/'], index: 0, seq: 0}, {action: 'push', seq: 1, url: '/detail/first'}), {
		action: 'replace',
		seq: 2,
		url: '/detail/second'
	})
	assert.deepStrictEqual(replaced, {entries: ['/', '/detail/second'], index: 1, seq: 2})

	const back = move(replaced, {action: 'pop', seq: 3, url: '/'})
	assert.strictEqual(back.index, 0)
	assert.strictEqual(move(back, {action: 'pop', seq: 4, url: '/detail/second'}).index, 1)
})
