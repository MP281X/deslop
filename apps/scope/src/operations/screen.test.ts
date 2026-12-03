import {assert, it} from '@effect/vitest'

import {Array, Duration, Option} from 'effect'

import {ScopeRoute} from '#reads'

import {appChoices, directorySource, operationRows, select, selectionOf, sourceSearch} from './screen.ts'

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

it('keeps All independent of the selected operation source and still filters one app', () => {
	const search = Option.getOrThrow(ScopeRoute.parse('/?range=1h')).search
	const directory = Option.some({
		apps: [
			{
				ci: Option.none(),
				name: source,
				operations: [
					{
						count: 1,
						failures: 0,
						name: 'ListNotes',
						p50Ms: Duration.zero,
						p95Ms: Duration.zero,
						runtime: 'mobile' as const,
						traces: []
					}
				]
			},
			{
				ci: Option.none(),
				name: other,
				operations: [
					{
						count: 1,
						failures: 1,
						name: 'POST /api/identify',
						p50Ms: Duration.zero,
						p95Ms: Duration.zero,
						runtime: 'server' as const,
						traces: []
					}
				]
			}
		]
	})
	const pick = select(
		search,
		{
			operation: {app: other, name: 'POST /api/identify', runtime: 'server'},
			spanId: Option.none(),
			traceId: Option.none()
		},
		'Traces'
	)
	assert.deepStrictEqual(pick.source, Option.some(other))
	assert.deepStrictEqual(directorySource(pick), Option.none())
	assert.deepStrictEqual(
		Array.map(operationRows(directory, directorySource(pick)), row => row.key.app),
		[other, source]
	)
	const restricted = sourceSearch(pick, Option.some(source))
	assert.deepStrictEqual(
		Array.map(operationRows(directory, directorySource(restricted)), row => row.key.app),
		[source]
	)
	assert.deepStrictEqual(restricted.range, search.range)
	assert.deepStrictEqual(directorySource(sourceSearch(restricted, Option.none())), Option.none())
})
