import {assert, it} from '@effect/vitest'

import {Array, HashSet} from 'effect'

import {citingLive} from './shared.ts'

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
