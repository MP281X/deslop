import {assert, it} from '@effect/vitest'

import {Array, HashSet} from 'effect'

import {citingLive, joined, placed} from './shared.ts'

import {NoteId, Rule} from '#notes/contract.ts'

const FIRST = NoteId.make('00000000-0000-4000-8000-000000000001')
const SECOND = NoteId.make('00000000-0000-4000-8000-000000000002')

function rule(heading: string, words: string, notes = [FIRST]) {
	return Rule.make({heading, notes, rule: words})
}

it('keeps only the citations of notes that still exist and drops a rule left citing none', () => {
	const kept = citingLive(
		[rule('Setup', 'Use vp', [FIRST, SECOND]), rule('Old', 'Gone', [SECOND])],
		HashSet.make(FIRST)
	)
	assert.deepStrictEqual(
		Array.map(kept, found => [found.heading, found.notes]),
		[['Setup', [FIRST]]]
	)
})

it('puts what a note teaches in place of what it taught before, and keeps the heading of the same words and the rules others cite', () => {
	const page = joined(
		[
			rule('Setup', 'Use vp'),
			rule('Setup', 'Install once', [SECOND]),
			rule('Tests', 'Run them all', [FIRST, SECOND]),
			rule('Tests', 'Name each one', [SECOND])
		],
		[{id: SECOND, lessons: [{rule: 'Use vp'}, {rule: 'Name each one'}, {rule: 'Test it'}]}]
	)
	assert.deepStrictEqual(page, [
		rule('Setup', 'Use vp', [FIRST, SECOND]),
		rule('Tests', 'Run them all'),
		rule('Tests', 'Name each one', [SECOND]),
		rule('', 'Test it', [SECOND])
	])
})

it('puts every rule under one heading in its own words, also one left out, put twice or made up', () => {
	const rules = [rule('', 'One'), rule('Old', 'Two'), rule('', 'Three'), rule('', 'Four')]
	assert.deepStrictEqual(
		placed(rules, [
			{heading: 'Tests', rules: [3, 9, 0]},
			{heading: 'Tools', rules: [1, 3]}
		]),
		[rule('Tests', 'Three'), rule('Tools', 'One'), rule('Old', 'Two'), rule('More', 'Four')]
	)
})
