import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashSet, Option, Struct} from 'effect'

import {excerpt, ruleSections} from './screen.ts'
import {citingLive, ruleChanges, rulesCiting} from './shared.ts'

import {NoteId, Page, Rule, RuleChange, TagName} from '#notes/contract.ts'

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

it('groups only current lessons by their latest change and keeps unmarked rules in page order', () => {
	const tag = TagName.make('tools')
	const now = DateTime.makeUnsafe(5000)
	const page = Page.make({
		definition: Option.none(),
		revision: 4,
		rules: [rule('Setup', 'Use vp'), rule('Style', 'Tabs'), rule('Build', 'Compile')],
		tag,
		updatedAt: Option.some(now)
	})
	function change(heading: string, words: string, kind: RuleChange['kind'], revision: number) {
		return RuleChange.make({
			createdAt: DateTime.makeUnsafe(revision * 1000),
			heading,
			kind,
			position: 0,
			revision,
			rule: words,
			tag
		})
	}
	const sections = ruleSections(
		Option.some(page),
		[
			change('Setup', 'Use vp', 'changed', 4),
			change('Build', 'Compile', 'added', 3),
			change('Old', 'Use vp', 'added', 2),
			change('Setup', 'Use pnpm', 'changed', 2),
			change('Setup', 'Use vp', 'added', 1)
		],
		[],
		tag,
		'24h',
		{excerpts: {}, expanded: {}, now}
	)
	assert.deepStrictEqual(Array.map(sections.added, Struct.get('rule')), ['Compile'])
	assert.deepStrictEqual(Array.map(sections.changed, Struct.get('rule')), ['Use vp'])
	assert.deepStrictEqual(Array.map(sections.rest, Struct.get('rule')), ['Tabs'])
})

it('extracts the first readable source text without a heading, image or link destination', () => {
	assert.strictEqual(
		excerpt(
			'## Timing\n\n![Trace](picture:0)\n\nCompare **slow taps** with [typical taps](https://example.com).',
			FIRST
		),
		'Compare slow taps with typical taps.'
	)
	assert.strictEqual(excerpt('## Timing\n\n![Trace](picture:0)', FIRST), 'No excerpt')
})

function pageOf(tag: string, rules: readonly Rule[]) {
	return Page.make({definition: Option.none(), revision: 1, rules, tag: TagName.make(tag), updatedAt: Option.none()})
}

it('finds the rules a note added on each page that cites it, with their place there', () => {
	const found = rulesCiting(
		[
			pageOf('mobile', [rule('Reach', 'Thumb zone', [SECOND]), rule('Taps', 'Bottom third', [SECOND, FIRST])]),
			pageOf('interface', [rule('Pages', 'Keep it together')]),
			pageOf('cooking', [rule('Bread', 'Feed daily', [SECOND])])
		],
		FIRST
	)
	assert.deepStrictEqual(
		Array.map(found, line => [line.tag, line.rule, line.place]),
		[
			['mobile', 'Bottom third', '2 of 2'],
			['interface', 'Keep it together', '1 of 1']
		]
	)
	assert.deepStrictEqual(rulesCiting([pageOf('mobile', [rule('Reach', 'Thumb zone', [SECOND])])], FIRST), [])
})
