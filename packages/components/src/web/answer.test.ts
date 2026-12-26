import {assert, it} from '@effect/vitest'

import {Array, Struct} from 'effect'

import {wrongFirst} from './answer.ts'

it('puts what is wrong first, each part in its own order', () => {
	const items = [
		{key: 'fine', title: 'Fine'},
		{end: {text: 'Platform 9', tone: 'warning'}, key: 'moved', title: 'Moved'},
		{key: 'quiet', line: {text: 'Nothing'}, title: 'Quiet'},
		{key: 'failed', line: {text: 'Failed', tone: 'error'}, title: 'Failed'}
	] as const
	assert.deepStrictEqual(Array.map(wrongFirst(items), Struct.get('key')), ['moved', 'failed', 'fine', 'quiet'])
})
