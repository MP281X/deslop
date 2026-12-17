import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, String} from 'effect'

import {ScopeRoute, levelOf, viewOf, viewSearch} from '#reads'

import {
	appSearch,
	directorySource,
	incidentSearch,
	logSearch,
	parentSearch,
	select,
	selectionOf,
	traceSearch
} from './screen.ts'

import {operationSidebar} from '#directory/screen.ts'
import {metricSearch} from '#metrics/screen.ts'
import {AppName, OperationKey, OperationTrace, TraceId} from '#telemetry/contract.ts'
import {runRow} from '#traces/screen.ts'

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
	const restricted = appSearch(pick, source)
	assert.deepStrictEqual(directorySource(restricted), Option.some(source))
	assert.deepStrictEqual(restricted.range, search.range)
	assert.deepStrictEqual(directorySource(parentSearch(restricted, {dismissed: true})), Option.none())
})

function print(search: ScopeRoute['search']) {
	return ScopeRoute.print(ScopeRoute.Home({search}))
}

it('puts an app’s view in the URL and returns to it from a metric or a log’s trace, never with the log text', () => {
	const listed = Option.getOrThrow(ScopeRoute.parse('/?all=1&pane=Operations&range=1h')).search
	const metrics = viewSearch(listed, 'metrics')
	assert.strictEqual(print(metrics), '/?all=1&range=1h&view=metrics')
	const metric = metricSearch(metrics, {app: source, name: 'rpc.requests'})
	assert.strictEqual(viewOf(metric), 'metrics')
	// A metric opened from every app's metrics returns to the home: no view lists every app's.
	assert.strictEqual(print(parentSearch(metric, {dismissed: false})), '/?range=1h')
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
	const appLogs = viewSearch(chosen, 'logs')
	assert.strictEqual(print(appLogs), '/?range=1h&source=stash&view=logs')
	// An app's logs are a level down, as its runs are; a trace a log opens returns to them, and they return to the home.
	assert.strictEqual(levelOf(appLogs), 1)
	const logged = logSearch(appLogs, {span: Option.none(), trace: TraceId.make('0123456789abcdef0123456789abcdef')})
	assert.strictEqual(print(parentSearch(logged, {dismissed: true})), print(appLogs))
	assert.strictEqual(print(parentSearch(appLogs, {dismissed: true})), '/?range=1h')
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
						state: 'healthy' as const,
						traces: [],
						usualMs: Option.none()
					}
				]
			}
		]
	})
	assert.isTrue(Option.isSome(selectionOf(listing, chosen, Option.none()).activeOperation))
	assert.isTrue(Option.isNone(selectionOf(listing, logs, Option.none()).activeOperation))
	// A metric a link opened without a view still lists its app's metrics, and Back lands on them.
	const linked = Option.getOrThrow(ScopeRoute.parse('/?source=stash&metric=rpc.requests')).search
	assert.strictEqual(viewOf(linked), 'metrics')
	assert.strictEqual(print(parentSearch(linked, {dismissed: true})), '/?source=stash&view=metrics')
})

it('opens an app’s operations a level down and keeps a replayed incident through its trace and back', () => {
	const trace = TraceId.make('0123456789abcdef0123456789abcdef')
	const home = Option.getOrThrow(ScopeRoute.parse('/')).search
	const replaying = incidentSearch(home, Option.some(trace))
	assert.strictEqual(print(replaying), `/?incident=${trace}`)
	assert.strictEqual(levelOf(replaying), 0)
	// A second choice of the same incident returns to the live hour.
	assert.strictEqual(print(incidentSearch(replaying, Option.some(trace))), '/')
	// A replay changes the timeline without opening a trace.
	assert.isTrue(Option.isNone(selectionOf(Option.none(), replaying, Option.none()).activeTrace))
	for (const mode of ['logs', 'metrics'] as const) {
		const page = viewSearch(replaying, mode)
		assert.isTrue(Option.isNone(selectionOf(Option.none(), page, Option.none()).activeTrace))
		assert.strictEqual(print(viewSearch(page, 'operations')), print(replaying))
	}
	const app = appSearch(replaying, source)
	assert.strictEqual(levelOf(app), 1)
	assert.isTrue(Option.isNone(selectionOf(Option.none(), app, Option.none()).activeTrace))
	const operationKey = OperationKey.make({app: source, name: 'ListNotes', runtime: 'server'})
	const opened = select(app, {operation: operationKey, spanId: Option.none(), traceId: Option.none()}, 'Traces')
	assert.strictEqual(print(parentSearch(opened, {dismissed: false})), print(app))
	assert.strictEqual(print(parentSearch(app, {dismissed: false})), print(replaying))
	// The trace an incident opens folded comes back to the replayed hour.
	const traced = logSearch(replaying, {span: Option.none(), trace})
	assert.strictEqual(levelOf(traced), 1)
	assert.strictEqual(print(parentSearch(traced, {dismissed: true})), print(replaying))
})

it('keeps the trace list distinct from a selected run, including a pass after a failure', () => {
	const app = appSearch(Option.getOrThrow(ScopeRoute.parse('/')).search, source)
	const operation = OperationKey.make({app: source, name: 'ListNotes', runtime: 'server'})
	const listed = select(app, {operation, spanId: Option.none(), traceId: Option.none()}, 'Traces')
	const traces = Array.makeBy(2, index =>
		OperationTrace.make({
			duration: Duration.millis(10),
			failure: index === 0 ? Option.some({error: Option.some('Timeout'), span: 'read'}) : Option.none(),
			id: TraceId.make(index === 0 ? '0123456789abcdef0123456789abcdef' : 'abcdef0123456789abcdef0123456789'),
			label: Option.none(),
			start: DateTime.makeUnsafe(index)
		})
	)
	const recovered = Option.some({
		apps: [
			{
				name: source,
				operations: [
					{
						count: 2,
						failures: 1,
						name: operation.name,
						p50Ms: Duration.zero,
						p95Ms: Duration.zero,
						runtime: operation.runtime,
						state: 'recovered' as const,
						traces,
						usualMs: Option.none()
					}
				]
			}
		]
	})
	assert.isTrue(Option.isNone(selectionOf(recovered, listed, Option.none()).activeTrace))
	for (const trace of traces) {
		const summary = runRow(trace, DateTime.makeUnsafe(5000), listed.operation)
		assert.strictEqual(summary.title, Option.isSome(trace.failure) ? 'read' : 'ListNotes')
		assert.isFalse(String.includes(summary.label, 'Timeout'))
		const page = traceSearch(listed, trace.id)
		const picked = selectionOf(recovered, page, Option.none())
		const sidebar = operationSidebar(Option.getOrThrow(picked.activeOperation))
		assert.strictEqual(sidebar.title, 'Stash')
		assert.strictEqual(sidebar.rows[0]?.id, OperationKey.id(operation))
		assert.strictEqual(levelOf(page), 2)
		assert.deepStrictEqual(
			selectionOf(recovered, page, Option.none()).activeTrace,
			Option.some({id: trace.id, summary: Option.some(trace)})
		)
		assert.strictEqual(print(parentSearch(page, {dismissed: false})), print(listed))
		assert.strictEqual(print(appSearch(page, other)), print(appSearch(app, other)))
	}
})
