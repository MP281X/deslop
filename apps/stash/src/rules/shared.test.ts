import {assert, it} from '@effect/vitest'

import {placed} from './shared.ts'

import {NoteId, Rule} from '#notes/contract.ts'

const FIRST = NoteId.make('00000000-0000-4000-8000-000000000001')

function rule(heading: string, words: string) {
	return Rule.make({heading, key: words, notes: [FIRST], rule: words})
}

it('puts every rule under one heading in its own words, also one left out, put twice or made up', () => {
	const rules = [rule('', 'One'), rule('Old', 'Two'), rule('', 'Three'), rule('', 'Four')]
	assert.deepStrictEqual(
		placed(rules, [
			{heading: 'Tests', rules: [3, 9, 0]},
			{heading: 'Tools', rules: [1, 3]}
		]),
		[
			{heading: 'Tests', key: 'Three'},
			{heading: 'Tools', key: 'One'},
			{heading: 'Old', key: 'Two'},
			{heading: 'More', key: 'Four'}
		]
	)
})
