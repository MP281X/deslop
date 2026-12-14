import {assert, it} from '@effect/vitest'

import {Array, Duration, Option, Struct} from 'effect'

import {ScopeRoute, viewOf, viewSearch} from '#reads'

import {
	GROUP_SHOWN,
	appChoices,
	directorySource,
	operationGroups,
	operationRows,
	parentSearch,
	select,
	selectionOf,
	sourceSearch
} from './screen.ts'

import {metricSearch} from '#metrics/screen.ts'
import {AppName, OperationKey} from '#telemetry/contract.ts'

const source = AppName.make('stash')
const other = AppName.make('stash-mirror')
const overview = Option.some({apps: [{name: other, operations: []}]})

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
			operation: OperationKey.make({app: other, name: 'POST /api/identify', runtime: 'server'}),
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

function print(search: ScopeRoute['search']) {
	return ScopeRoute.print(ScopeRoute.Home({search}))
}

it('puts the list’s view in the URL and returns to it from a metric or a log’s trace, never with the log text', () => {
	const listed = Option.getOrThrow(ScopeRoute.parse('/?all=1&pane=Operations&range=1h')).search
	const metrics = viewSearch(listed, 'metrics')
	assert.strictEqual(print(metrics), '/?all=1&range=1h&view=metrics')
	const metric = metricSearch(metrics, {app: source, name: 'rpc.requests'})
	assert.strictEqual(viewOf(metric), 'metrics')
	assert.strictEqual(print(parentSearch(metric, {dismissed: false})), '/?all=1&range=1h&source=stash&view=metrics')
	assert.strictEqual(print(sourceSearch(metrics, Option.some(other))), '/?range=1h&source=stash-mirror&view=metrics')
	assert.strictEqual(
		print(viewSearch(metric, 'operations')),
		print({...metric, metric: Option.none(), view: Option.none()})
	)
	const logs = viewSearch(listed, 'logs')
	assert.strictEqual(print(logs), '/?all=1&range=1h&view=logs')
	// A metric a link opened without a view still lists the metrics, and Back lands on them.
	const linked = Option.getOrThrow(ScopeRoute.parse('/?source=stash&metric=rpc.requests')).search
	assert.strictEqual(viewOf(linked), 'metrics')
	assert.strictEqual(print(parentSearch(linked, {dismissed: true})), '/?source=stash&view=metrics')
})

function opRow(app: string, name: string, options: {readonly failed: boolean}) {
	const key = OperationKey.make({app: AppName.make(app), name, runtime: 'server'})
	return {
		app: AppName.make(app),
		count: 1,
		failed: options.failed,
		failedCount: options.failed ? 1 : 0,
		failures: options.failed ? '1' : '0',
		id: OperationKey.id(key),
		key,
		label: name,
		p95: '1 ms',
		p95Ms: Duration.millis(1),
		runs: '1',
		title: name
	}
}

it('lists failing operations alone and each app’s healthy ones closed behind its group', () => {
	const rows = [
		opRow('gateway', 'Gateway.discover', {failed: true}),
		...Array.makeBy(10, index => opRow('trips', `Trains.round${index}`, {failed: false})),
		opRow('auth', 'Sessions.verify', {failed: false})
	]
	const closed = operationGroups(rows, {active: Option.none(), searched: false, toggled: []})
	assert.deepStrictEqual(Array.map(closed.failing, Struct.get('title')), ['Gateway.discover'])
	assert.strictEqual(closed.healthyCount, 11)
	assert.deepStrictEqual(
		Array.map(closed.healthy, group => [group.app, group.count, group.open, group.rows.length]),
		[
			['trips', 10, false, 0],
			['auth', 1, false, 0]
		]
	)
	const opened = operationGroups(rows, {active: Option.none(), searched: false, toggled: [AppName.make('trips')]})
	assert.deepStrictEqual([opened.healthy[0]?.rows.length, opened.healthy[0]?.hidden], [GROUP_SHOWN, 2])
	const all = operationGroups(rows, {
		active: Option.none(),
		searched: false,
		toggled: [AppName.make('trips'), `all:${AppName.make('trips')}`]
	})
	assert.deepStrictEqual([all.healthy[0]?.rows.length, all.healthy[0]?.hidden], [10, 0])
})

it('opens the group that holds the open operation, showing it even past the first rows, until toggled shut', () => {
	const rows = Array.makeBy(10, index => opRow('trips', `Trains.round${index}`, {failed: false}))
	const active = Option.some(rows[9]?.id ?? '')
	const shown = operationGroups(rows, {active, searched: false, toggled: []})
	assert.deepStrictEqual([shown.healthy[0]?.open, shown.healthy[0]?.rows.length], [true, 10])
	const shut = operationGroups(rows, {active, searched: false, toggled: [AppName.make('trips')]})
	assert.deepStrictEqual([shut.healthy[0]?.open, shut.healthy[0]?.rows.length], [false, 0])
})
