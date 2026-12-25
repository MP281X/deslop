import {assert, it} from '@effect/vitest'

import {Array, Struct} from 'effect'

import {fitting, wrongFirst} from './answer.ts'

it('puts what is wrong first, each part in its own order', () => {
	const items = [
		{key: 'fine', title: 'Fine'},
		{end: {text: 'Platform 9', tone: 'warning'}, key: 'moved', title: 'Moved'},
		{key: 'quiet', line: {text: 'Nothing'}, title: 'Quiet'},
		{key: 'failed', line: {text: 'Failed', tone: 'error'}, title: 'Failed'}
	] as const
	assert.deepStrictEqual(Array.map(wrongFirst(items), Struct.get('key')), ['moved', 'failed', 'fine', 'quiet'])
})

it('counts what does not fit, also what was found beyond the items', () => {
	assert.deepStrictEqual(fitting(['a', 'b', 'c'], {most: 2, total: 3}), {more: 1, shown: ['a', 'b']})
	assert.deepStrictEqual(fitting(['a', 'b'], {most: 6, total: 9}), {more: 7, shown: ['a', 'b']})
	assert.deepStrictEqual(fitting(['a'], {most: 6, total: 1}), {more: 0, shown: ['a']})
})
