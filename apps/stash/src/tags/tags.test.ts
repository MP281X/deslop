import {assert, it} from '@effect/vitest'

import {Array, Effect, Exit, String} from 'effect'

import {normalizeOrganization, reconcileOrganization} from './tags.ts'

import {TagName} from '#notes/contract.ts'

const ANSWER = {body: '', definitions: [], screenText: '', summary: '', title: 'Note', topics: ''}

it.effect(
	'normalizes and deduplicates before validating the usable tags',
	Effect.fnUntraced(function* () {
		const normalized = yield* normalizeOrganization({
			...ANSWER,
			definitions: [{definition: '   Pages about design. ', tag: '#Web Design'}],
			tags: ['#Web Design', 'web design', '  digital   marketing ']
		})
		assert.deepStrictEqual(normalized.tags, [TagName.make('web-design'), TagName.make('digital-marketing')])
		assert.deepStrictEqual(normalized.definitions, [
			{definition: 'Pages about design.', tag: TagName.make('web-design')}
		])
		for (const tag of ['###', String.repeat(40)('İ')]) {
			assert.isTrue(Exit.isFailure(yield* Effect.exit(normalizeOrganization({...ANSWER, tags: [tag]}))))
		}
	})
)

function organizedTags(tags: string[], inUse: string[]) {
	return Array.map(
		reconcileOrganization(
			{
				body: '',
				definitions: [],
				screenText: '',
				summary: '',
				tags: Array.map(tags, tag => TagName.make(tag)),
				title: 'Note',
				topics: ''
			},
			Array.map(inUse, tag => TagName.make(tag))
		).tags,
		tag => tag.name
	)
}

it('takes a plural or separator variant of a tag in use as that tag, but keeps a narrower tag apart', () => {
	assert.deepStrictEqual(
		organizedTags(['databases', 'webdesign', 'load-testing', 'security'], ['database', 'web-design', 'testing']),
		['database', 'web-design', 'load-testing', 'security']
	)
	assert.deepStrictEqual(organizedTags(['ios', 'c++', 'c#', 'aws', 'class'], ['io', 'c', 'aw', 'clas']), [
		'ios',
		'c++',
		'c#',
		'aws',
		'class'
	])
})

it('keeps distinct non-Latin words and preserves the spelling already in use', () => {
	assert.deepStrictEqual(organizedTags(['日本語', '漢字', 'français'], ['漢字', 'Français']), [
		'日本語',
		'漢字',
		'Français'
	])
})
