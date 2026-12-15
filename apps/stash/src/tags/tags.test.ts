import {assert, it} from '@effect/vitest'

import {Array, Effect, Exit, Option, String, Struct} from 'effect'

import {cited, normalizeOrganization, reconcileOrganization} from './tags.ts'

import {NoteId, Organization, Rule, TagDefinition, TagName, tagSymbolOf} from '#notes/contract.ts'

const ANSWER = {definitions: [], lessons: [], summary: '', title: 'Note'}

it.effect(
	'normalizes and deduplicates before validating the usable tags',
	Effect.fnUntraced(function* () {
		const normalized = yield* normalizeOrganization({
			...ANSWER,
			definitions: [{definition: '   Pages about design. ', symbol: Option.none(), tag: '#Web Design'}],
			tags: ['#Web Design', 'web design', '  digital   marketing ']
		})
		assert.deepStrictEqual(normalized.tags, [TagName.make('web-design'), TagName.make('digital-marketing')])
		assert.deepStrictEqual(normalized.definitions, [
			TagDefinition.make({definition: 'Pages about design.', symbol: 'globe', tag: TagName.make('web-design')})
		])
		for (const tag of ['###', String.repeat('İ', 40)]) {
			assert.isTrue(Exit.isFailure(yield* Effect.exit(normalizeOrganization({...ANSWER, tags: [tag]}))))
		}
	})
)

function organizedTags(tags: string[], inUse: string[]) {
	return Array.map(
		reconcileOrganization(
			Organization.make({
				definitions: [],
				lessons: [],
				summary: '',
				tags: Array.map(tags, tag => TagName.make(tag)),
				title: 'Note'
			}),
			Array.map(inUse, tag => TagName.make(tag))
		).tags,
		Struct.get('name')
	)
}

it('takes a plural or separator variant of a tag in use as that tag, but keeps a narrower tag apart', () => {
	const inUse = ['database', 'web-design', 'testing']
	assert.deepStrictEqual(organizedTags(['databases', 'webdesign', 'load-testing'], inUse), [
		'database',
		'web-design',
		'load-testing'
	])
	assert.deepStrictEqual(organizedTags(['security'], inUse), ['security'])
	const near = ['io', 'c', 'aw', 'clas']
	assert.deepStrictEqual(organizedTags(['ios', 'c++', 'c#'], near), ['ios', 'c++', 'c#'])
	assert.deepStrictEqual(organizedTags(['aws', 'class'], near), ['aws', 'class'])
})

it('keeps distinct non-Latin words and preserves the spelling already in use', () => {
	assert.deepStrictEqual(organizedTags(['日本語', '漢字', 'français'], ['漢字', 'Français']), [
		'日本語',
		'漢字',
		'Français'
	])
})

it('keeps only the citations of notes the page knows and drops a rule left with none', () => {
	const known = NoteId.make('0b9e3c1a-1d2e-4f3a-8b4c-5d6e7f8a9b0c')
	const rules = cited(
		[
			{heading: 'Radius', notes: ['made-up', known], rule: 'Inner radius is outer minus padding'},
			{heading: 'Radius', notes: ['made-up'], rule: 'Invented'}
		],
		[known]
	)
	assert.deepStrictEqual(rules, [
		Rule.make({heading: 'Radius', notes: [known], rule: 'Inner radius is outer minus padding'})
	])
})

it('marks a tag by the topic its name says, else its definition, else as a plain tag', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				'agent-steering',
				'agent-tools',
				'ai-models',
				'color',
				'design-trends',
				'design-workflow',
				'engineering',
				'generative-art',
				'growth',
				'prompting',
				'typography',
				'ui-patterns',
				'web-showcase'
			],
			name => tagSymbolOf(name)
		),
		[
			'steeringwheel',
			'wrench.and.screwdriver',
			'cpu',
			'paintpalette',
			'sparkles',
			'pencil.and.ruler',
			'gearshape.2',
			'wand.and.stars',
			'chart.line.uptrend.xyaxis',
			'text.bubble',
			'textformat',
			'square.grid.2x2',
			'globe'
		]
	)
	assert.strictEqual(tagSymbolOf('misc', 'Songs, albums and the music around them.'), 'music.note')
	assert.strictEqual(tagSymbolOf('misc'), 'tag')
})
