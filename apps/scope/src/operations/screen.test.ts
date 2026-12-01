import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {ScopeRoute} from '#reads'

import {appChoices, selectionOf} from './screen.ts'

import {AppName} from '#telemetry/contract.ts'

const source = AppName.make('stash')
const other = AppName.make('stash-mirror')
const overview = Option.some({apps: [{ci: Option.none(), name: other, operations: []}]})

it('keeps the explicit source before loading and when only another source is present', () => {
	const search = Option.getOrThrow(ScopeRoute.parse('/?source=stash&range=1h')).search
	const opened = Option.some(other)
	assert.deepStrictEqual(selectionOf(Option.none(), search, opened).source, Option.some(source))
	const selection = selectionOf(overview, search, opened)
	assert.deepStrictEqual(selection.source, Option.some(source))
	assert.deepStrictEqual(selection.activeTrace, Option.none())
	assert.deepStrictEqual(appChoices([other], selection.source), [
		{active: false, id: 'app:stash-mirror', name: other},
		{active: true, id: 'app:stash', name: source}
	])
})

it('chooses a source from the overview when no source was requested', () => {
	assert.deepStrictEqual(
		selectionOf(overview, Option.getOrThrow(ScopeRoute.parse('/')).search, Option.none()).source,
		Option.some(other)
	)
})
