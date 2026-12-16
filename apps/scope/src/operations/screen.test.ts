import {assert, it} from '@effect/vitest'

import {Array, Duration, Option, Struct} from 'effect'

import {ScopeRoute, levelOf, toggleView, viewOf, viewSearch} from '#reads'

import {
	appSearch,
	directorySource,
	incidentSearch,
	incidentTrace,
	logSearch,
	operationRows,
	parentSearch,
	select,
	selectionOf
} from './screen.ts'

import {metricSearch} from '#metrics/screen.ts'
import {AppName, OperationKey, TraceId} from '#telemetry/contract.ts'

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
	const restricted = appSearch(pick, source)
	assert.deepStrictEqual(
		Array.map(operationRows(directory, directorySource(restricted)), row => row.key.app),
		[source]
	)
	assert.deepStrictEqual(restricted.range, search.range)
	assert.deepStrictEqual(directorySource(parentSearch(restricted, {dismissed: true})), Option.none())
})

function print(search: ScopeRoute['search']) {
	return ScopeRoute.print(ScopeRoute.Home({search}))
}

it('toggles the active tool back to Runs and switches directly between tools', () => {
	const home = Option.getOrThrow(ScopeRoute.parse('/')).search
	const logs = toggleView(home, 'logs')
	assert.strictEqual(viewOf(logs), 'logs')
	assert.strictEqual(viewOf(toggleView(logs, 'logs')), 'operations')
	const metrics = toggleView(logs, 'metrics')
	assert.strictEqual(viewOf(metrics), 'metrics')
	assert.strictEqual(viewOf(toggleView(metrics, 'logs')), 'logs')
	assert.strictEqual(viewOf(toggleView(metrics, 'metrics')), 'operations')
})

it('puts the list’s view in the URL and returns to it from a metric or a log’s trace, never with the log text', () => {
	const listed = Option.getOrThrow(ScopeRoute.parse('/?all=1&pane=Operations&range=1h')).search
	const metrics = viewSearch(listed, 'metrics')
	assert.strictEqual(print(metrics), '/?all=1&range=1h&view=metrics')
	const metric = metricSearch(metrics, {app: source, name: 'rpc.requests'})
	assert.strictEqual(viewOf(metric), 'metrics')
	assert.strictEqual(print(parentSearch(metric, {dismissed: false})), '/?range=1h&view=metrics')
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
	const listing = Option.some({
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
						runtime: 'server' as const,
						traces: []
					}
				]
			}
		]
	})
	assert.isTrue(Option.isSome(selectionOf(listing, chosen, Option.none()).activeOperation))
	assert.isTrue(Option.isNone(selectionOf(listing, logs, Option.none()).activeOperation))
	// A metric a link opened without a view still lists the metrics, and Back lands on them.
	const linked = Option.getOrThrow(ScopeRoute.parse('/?source=stash&metric=rpc.requests')).search
	assert.strictEqual(viewOf(linked), 'metrics')
	assert.strictEqual(print(parentSearch(linked, {dismissed: true})), '/?view=metrics')
})

it('opens an app’s operations a level down and keeps a replayed incident through its trace and back', () => {
	const trace = TraceId.make('0123456789abcdef0123456789abcdef')
	const home = Option.getOrThrow(ScopeRoute.parse('/')).search
	const replaying = incidentSearch(home, Option.some(trace))
	assert.strictEqual(print(replaying), `/?incident=${trace}`)
	assert.strictEqual(levelOf(replaying), 0)
	// A second choice of the same incident returns to the live hour.
	assert.strictEqual(print(incidentSearch(replaying, Option.some(trace))), '/')
	// The home shows the replayed incident beside its hour; a page further down shows its own.
	assert.deepStrictEqual(
		Option.map(selectionOf(Option.none(), replaying, Option.none(), Option.some(trace)).activeTrace, Struct.get('id')),
		Option.some(trace)
	)
	for (const mode of ['logs', 'metrics'] as const) {
		const page = viewSearch(replaying, mode)
		assert.isTrue(Option.isNone(selectionOf(Option.none(), page, Option.none(), Option.some(trace)).activeTrace))
		assert.strictEqual(print(viewSearch(page, 'operations')), print(replaying))
	}
	const app = appSearch(replaying, source)
	assert.strictEqual(levelOf(app), 1)
	assert.isTrue(Option.isNone(selectionOf(Option.none(), app, Option.none(), Option.some(trace)).activeTrace))
	const operationKey = OperationKey.make({app: source, name: 'ListNotes', runtime: 'server'})
	const opened = select(app, {operation: operationKey, spanId: Option.none(), traceId: Option.none()}, 'Traces')
	assert.strictEqual(print(parentSearch(opened, {dismissed: false})), print(app))
	assert.strictEqual(print(parentSearch(app, {dismissed: false})), print(replaying))
	// The trace an incident opens folded comes back to the replayed hour.
	const traced = logSearch(replaying, {span: Option.none(), trace})
	assert.strictEqual(print(incidentTrace(home, trace)), print(traced))
	assert.strictEqual(print(incidentTrace(opened, trace)), print(traced))
	assert.strictEqual(print(incidentTrace(traced, trace)), print(traced))
	assert.strictEqual(levelOf(traced), 1)
	assert.strictEqual(print(parentSearch(traced, {dismissed: true})), print(replaying))
})
