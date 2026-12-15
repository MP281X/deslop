import {assert, it} from '@effect/vitest'

import {Array, Duration, Option, Struct} from 'effect'

import {ScopeRoute, viewOf, viewSearch} from '#reads'

import {
	GROUP_SHOWN,
	appChoices,
	directorySource,
	operationGroups,
	operationRows,
	operationTotals,
	operationsMatching,
	parentSearch,
	select,
	selectionOf,
	sourceSearch,
	toggle
} from './screen.ts'
import type {GroupToggle} from './screen.ts'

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

function operation(name: string, count: number, failures: number) {
	return {count, failures, name, p50Ms: Duration.zero, p95Ms: Duration.zero, runtime: 'server' as const, traces: []}
}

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
	// The logs and metrics open with nothing beside them: the chosen operation stays with the operations.
	const chosen = Option.getOrThrow(
		ScopeRoute.parse('/?source=stash&operation=ListNotes&side=server&pane=Traces&range=1h')
	).search
	assert.strictEqual(print(viewSearch(chosen, 'logs')), '/?range=1h&source=stash&view=logs')
	const listing = Option.some({apps: [{name: source, operations: [operation('ListNotes', 1, 0)]}]})
	assert.isTrue(Option.isSome(selectionOf(listing, listed, Option.none()).activeOperation))
	assert.isTrue(Option.isNone(selectionOf(listing, logs, Option.none()).activeOperation))
	// A metric a link opened without a view still lists the metrics, and Back lands on them.
	const linked = Option.getOrThrow(ScopeRoute.parse('/?source=stash&metric=rpc.requests')).search
	assert.strictEqual(viewOf(linked), 'metrics')
	assert.strictEqual(print(parentSearch(linked, {dismissed: true})), '/?source=stash&view=metrics')
})

it('lists failing operations alone and folds the healthy ones by app, the busiest app open with its first few', () => {
	const trips = AppName.make('trips')
	const rows = operationRows(
		Option.some({
			apps: [
				{name: source, operations: [operation('Notes.organize', 3, 3), operation('Notes.read', 5, 0)]},
				{name: trips, operations: Array.makeBy(GROUP_SHOWN + 2, index => operation(`Push.round${index}`, 100, 0))}
			]
		}),
		Option.none()
	)
	assert.deepStrictEqual(operationTotals(rows), {failed: 3, runs: 8 + (GROUP_SHOWN + 2) * 100})
	const groups = operationGroups(rows, {active: Option.none(), searched: false, toggled: []})
	assert.deepStrictEqual(Array.map(groups.failing, Struct.get('title')), ['Notes.organize'])
	assert.strictEqual(groups.healthyCount, GROUP_SHOWN + 3)
	assert.deepStrictEqual(
		Array.map(groups.healthy, group => [group.app, group.open, group.rows.length, group.hidden]),
		[
			[trips, true, GROUP_SHOWN, 2],
			[source, false, 0, 0]
		]
	)
	// A disclosure sets its app's state over the default; the More row shows the rest; the open operation opens its app.
	const toggled = operationGroups(rows, {
		active: Option.none(),
		searched: false,
		toggled: [`closed:${trips}`, `open:${source}`, `all:${source}`]
	})
	assert.deepStrictEqual(
		Array.map(toggled.healthy, group => [group.open, group.rows.length]),
		[
			[false, 0],
			[true, 1]
		]
	)
	const last = Option.getOrThrow(Array.findLast(rows, row => row.app === trips))
	const opened = operationGroups(rows, {active: Option.some(last.id), searched: false, toggled: []})
	assert.deepStrictEqual(
		Array.map(opened.healthy, group => [group.open, group.hidden]),
		[
			[true, 0],
			[false, 0]
		]
	)
})

it('keeps an app open once its operation is chosen, and closes it only from its disclosure', () => {
	const trips = AppName.make('trips')
	const rows = operationRows(
		Option.some({
			apps: [
				{name: trips, operations: [operation('Push.round', 100, 0)]},
				{name: source, operations: [operation('Notes.read', 5, 0)]}
			]
		}),
		Option.none()
	)
	const read = Option.getOrThrow(Array.findFirst(rows, row => row.app === source))
	function shown(active: Option.Option<string>, toggled: readonly GroupToggle[]) {
		return Array.map(operationGroups(rows, {active, searched: false, toggled}).healthy, group => group.rows.length)
	}
	assert.deepStrictEqual(shown(Option.none(), []), [1, 0])
	// Opening the second app, then choosing its operation, keeps it open.
	const opened = toggle([], `open:${source}`)
	assert.deepStrictEqual(shown(Option.none(), opened), [1, 1])
	assert.deepStrictEqual(shown(Option.some(read.id), opened), [1, 1])
	// Its disclosure closes it, and opening it again replaces that choice rather than stacking on it.
	const closed = toggle(opened, `closed:${source}`)
	assert.deepStrictEqual(closed, [`closed:${source}`])
	assert.deepStrictEqual(shown(Option.some(read.id), closed), [1, 0])
	assert.deepStrictEqual(toggle(closed, `open:${source}`), [`open:${source}`])
	// The More row and the shorter spans flip.
	assert.deepStrictEqual(toggle(toggle(['spans'], `all:${source}`), 'spans'), [`all:${source}`])
})

it('keeps failures out of each app’s healthy group and finds operations by app or name', () => {
	const passed = {
		count: 8,
		failures: 0,
		name: 'read',
		p50Ms: Duration.zero,
		p95Ms: Duration.zero,
		runtime: 'server' as const,
		traces: []
	}
	const rows = operationRows(
		Option.some({
			apps: [
				{name: source, operations: [{...passed, failures: 2, name: 'save'}, passed, {...passed, name: 'open'}]},
				{name: other, operations: [passed]}
			]
		}),
		Option.none()
	)
	function groupsOf(query: string) {
		return operationGroups(operationsMatching(rows, query), {active: Option.none(), searched: true, toggled: []})
	}
	const groups = groupsOf('')
	assert.deepStrictEqual(Array.map(groups.failing, Struct.get('failureShare')), [0.25])
	assert.deepStrictEqual(
		Array.map(groups.healthy, group => [group.app, Array.map(group.rows, Struct.get('title'))]),
		[
			[source, ['read', 'open']],
			[other, ['read']]
		]
	)
	assert.deepStrictEqual(groupsOf(' SAVE ').failing, groups.failing)
	assert.deepStrictEqual(Array.map(groupsOf('mirror').healthy, Struct.get('app')), [other])
})
