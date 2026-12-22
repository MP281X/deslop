import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Duration, Effect, Layer, Number, Option, Queue, Schema, Stream, String, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {SpanId, SpanLocator, TimelineQuery, TraceId, TraceRead} from './contract.ts'
import {TIMELINE_SPANS} from './diagnostics.ts'
import {Telemetry} from './server.ts'

import {LogsRequest, TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'

const RESOURCE = {attributes: [{key: 'service.name', value: {stringValue: '@deslop/gateway-server'}}]}

const layer = Layer.provideMerge(Ingestion.layer, Telemetry.layer).pipe(
	Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
)

const ID = TraceId.make('10000000000000000000000000000001')
const LINKED = TraceId.make('10000000000000000000000000000002')
const SPAN = SpanId.make('1000000000000001')

const records = {
	attributes: [{key: 'rpc.method', value: {stringValue: 'notes.capture'}}],
	endTimeUnixNano: '2000000',
	links: [{spanId: SPAN, traceId: LINKED}],
	name: 'root',
	spanId: SPAN,
	startTimeUnixNano: '1000000',
	traceId: ID
}
function spans(rows: readonly unknown[]) {
	return Schema.decodeUnknownEffect(TracesRequest)({resourceSpans: [{resource: RESOURCE, scopeSpans: [{spans: rows}]}]})
}

it.layer(layer)(test =>
	test.effect(
		'keeps two observers through absence, late data, removal and a fresh export without waking them on retries',
		Effect.fnUntraced(function* () {
			const telemetry = yield* Telemetry
			const ingestion = yield* Ingestion
			const views = [yield* Queue.unbounded<TraceRead>(), yield* Queue.unbounded<TraceRead>()]
			for (const view of views) {
				yield* telemetry.watchTrace(TimelineQuery.make({id: ID, span: Option.none()})).pipe(
					Stream.runForEach(read => Queue.offer(view, read)),
					Effect.forkChild
				)
			}
			const marks = Effect.forEach(views, queue => Effect.map(Queue.take(queue), Struct.get('_tag')), {concurrency: 1})
			assert.deepStrictEqual(yield* marks, ['Missing', 'Missing'])

			const traces = yield* spans([records])
			yield* ingestion.ingestTraces(traces, 'identified')
			yield* TestClock.adjust('1 second')
			assert.deepStrictEqual(yield* marks, ['Present', 'Present'])

			const logs = yield* Schema.decodeEffect(LogsRequest)({
				resourceLogs: [
					{resource: RESOURCE, scopeLogs: [{logRecords: [{body: {stringValue: 'once'}, spanId: SPAN, traceId: ID}]}]}
				]
			})
			yield* ingestion.ingestLogs(logs, 'identified')
			yield* TestClock.adjust('2 seconds')

			yield* ingestion.ingestTraces(traces, 'identified')
			yield* ingestion.ingestLogs(logs, 'identified')
			yield* TestClock.adjust('2 seconds')
			assert.deepStrictEqual(yield* Effect.forEach(views, Queue.size, {concurrency: 1}), [0, 0])

			yield* ingestion.ingestTraces(
				yield* spans([{...records, links: [], name: 'late child', traceId: LINKED}]),
				'identified'
			)
			yield* TestClock.adjust('1 second')
			for (const view of views) {
				assert.deepStrictEqual(
					TraceRead.match(yield* Queue.take(view), {
						Missing: Array.empty,
						Present: row => Array.map(row.trace.spans, Struct.get('name'))
					}),
					['late child', 'root']
				)
			}

			yield* TestClock.adjust('30 days')
			yield* TestClock.adjust('1 hour')
			assert.deepStrictEqual(yield* marks, ['Missing', 'Missing'])
			yield* ingestion.ingestTraces(traces, 'identified')
			yield* TestClock.adjust('2 seconds')
			assert.deepStrictEqual(yield* marks, ['Present', 'Present'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'budgets linked traces together and retains the selection, failure, time bounds and slowest work',
		Effect.fnUntraced(function* () {
			const telemetry = yield* Telemetry
			const ingestion = yield* Ingestion
			const work = Array.makeBy(TIMELINE_SPANS + 20, index => ({
				...records,
				endTimeUnixNano: '4000000',
				links: [],
				name: index === TIMELINE_SPANS ? 'nested' : 'work',
				parentSpanId: index === TIMELINE_SPANS ? SpanId.make('0000000000000001') : SPAN,
				spanId: SpanId.make(String.padStart(`${Number.increment(index)}`, 16, '0')),
				startTimeUnixNano: '3000000'
			}))
			const pick = SpanLocator.make({spanId: SpanId.make('1234567800000000'), traceId: ID})
			const failure = SpanLocator.make({spanId: SpanId.make('1234567800000001'), traceId: LINKED})
			const child = {...records, links: [], parentSpanId: SPAN, startTimeUnixNano: '5000000'}
			const rows = [
				{...records, links: [], status: {code: 2}},
				...work,
				{...child, endTimeUnixNano: '6000000', name: 'picked', spanId: pick.spanId},
				{...child, endTimeUnixNano: '90000000', name: 'slow', spanId: '1234567800000002'},
				{
					...child,
					endTimeUnixNano: '101000000',
					name: 'last',
					spanId: '1234567800000003',
					startTimeUnixNano: '100000000'
				},
				{...records, links: [{spanId: SPAN, traceId: ID}], name: 'linked', status: {code: 2}, traceId: LINKED},
				{
					...child,
					endTimeUnixNano: '6000000',
					name: 'failure',
					spanId: failure.spanId,
					status: {code: 2},
					traceId: LINKED
				}
			]
			yield* ingestion.ingestTraces(yield* spans(rows), 'identified')
			const query = TimelineQuery.make({id: ID, span: Option.some(pick)})
			const read = Option.getOrThrow(yield* Stream.runHead(telemetry.watchTrace(query)))
			if (!TraceRead.isAnyOf(['Present'])(read)) return assert.fail('Missing linked trace')
			assert.strictEqual(read.trace.spans.length, TIMELINE_SPANS)
			assert.strictEqual(read.trace.omitted, rows.length - TIMELINE_SPANS)
			assert.strictEqual(Duration.toMillis(read.trace.durationMs), 100)
			// The trace's own failure comes first; the one joined to it still shows.
			assert.deepStrictEqual(read.trace.failure, Option.some(SpanLocator.make({spanId: SPAN, traceId: ID})))
			assert.isTrue(Array.some(read.trace.spans, span => SpanLocator.same(span, failure)))
			assert.isTrue(Array.some(read.trace.spans, span => SpanLocator.same(span, pick)))
			assert.isTrue(Array.some(read.trace.spans, span => span.name === 'linked' && span.depth === 1))
			assert.strictEqual(read.pages, 2)
			const next = Option.getOrThrow(
				yield* Stream.runHead(telemetry.watchTrace(TimelineQuery.make({id: ID, page: 1, span: Option.some(pick)})))
			)
			if (!TraceRead.isAnyOf(['Present'])(next)) return assert.fail('Missing second page')
			assert.strictEqual(next.page, 1)
			assert.isTrue(Array.some(next.trace.spans, span => span.name === 'nested' && span.depth === 2))
			assert.deepStrictEqual(next.trace.durationMs, read.trace.durationMs)
			assert.isTrue(Array.some(next.trace.spans, span => SpanLocator.same(span, pick)))
			assert.strictEqual(
				Array.dedupe(Array.map([...read.trace.spans, ...next.trace.spans], SpanLocator.key)).length,
				rows.length
			)
			const summary = yield* telemetry.readTimeline(ID)
			assert.isTrue(Array.some(summary.tree.spans, span => span.name === 'slow' && span.depth === 1))
		})
	)
)
