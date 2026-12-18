import {assert, it} from '@effect/vitest'

import {Array, HashSet} from 'effect'

import {citingLive, ruleChanges} from './shared.ts'

import {NoteId, Rule} from '#notes/contract.ts'

const FIRST = NoteId.make('00000000-0000-4000-8000-000000000001')
const SECOND = NoteId.make('00000000-0000-4000-8000-000000000002')

function rule(heading: string, words: string, notes = [FIRST]) {
	return Rule.make({heading, notes, rule: words})
}

it('counts an added and a removed rule under one heading as one changed rule', () => {
	assert.deepStrictEqual(
		ruleChanges(
			[rule('Setup', 'Use pnpm'), rule('Style', 'Tabs'), rule('Old', 'Gone')],
			[rule('Setup', 'Use vp'), rule('Style', 'Tabs'), rule('New', 'Fresh')]
		),
		[
			{heading: 'Setup', kind: 'changed', rule: 'Use vp'},
			{heading: 'New', kind: 'added', rule: 'Fresh'},
			{heading: 'Old', kind: 'removed', rule: 'Gone'}
		]
	)
})

it('counts the same words under another heading as one changed rule, and new citations alone as none', () => {
	assert.deepStrictEqual(ruleChanges([rule('Setup', 'Use vp')], [rule('Tooling', 'Use vp')]), [
		{heading: 'Tooling', kind: 'changed', rule: 'Use vp'}
	])
	assert.deepStrictEqual(ruleChanges([rule('Setup', 'Use vp')], [rule('Setup', 'Use vp', [FIRST, SECOND])]), [])
})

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
