import {assert, it} from '@effect/vitest'

import {oneEdit} from './search.ts'

it('accepts one typing slip anywhere in a word', () => {
	for (const word of [
		'ayout',
		'layot',
		'layou',
		'xlayout',
		'layoout',
		'layouts',
		'kayout',
		'laylut',
		'layour',
		'layuot'
	]) {
		assert.isTrue(oneEdit(word, 'layout'))
	}
	assert.isFalse(oneEdit('bread', 'ready'))
	assert.isFalse(oneEdit('layers', 'layout'))
})
