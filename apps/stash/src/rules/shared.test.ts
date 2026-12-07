import {assert, it} from '@effect/vitest'

import {ruleChanges} from './shared.ts'

import {NoteId} from '#notes/contract.ts'

function rule(heading: string, words: string) {
	return {heading, notes: [NoteId.make('00000000-0000-4000-8000-000000000001')], rule: words}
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
