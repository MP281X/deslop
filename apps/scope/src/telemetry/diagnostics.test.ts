import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Queue, Schema, Stream, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {SpanId, TraceId, TraceRead} from './contract.ts'
import {Telemetry} from './server.ts'

import {LogsRequest, TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'

const layer = pipe(
	Layer.provideMerge(Ingestion.layer, Telemetry.layer),
	Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
)

const ID = TraceId.make('10000000000000000000000000000001')
const LINKED = TraceId.make('10000000000000000000000000000002')
const SPAN = SpanId.make('1000000000000001')

const records = {
	endTimeUnixNano: '2000000',
	links: [{spanId: SPAN, traceId: LINKED}],
	name: 'root',
	spanId: SPAN,
	startTimeUnixNano: '1000000',
	traceId: ID
}
function spans(rows: readonly unknown[]) {
	return Schema.decodeUnknownEffect(TracesRequest)({resourceSpans: [{scopeSpans: [{spans: rows}]}]})
}

it.layer(layer)(test =>
	test.effect(
		'keeps two observers through absence, late data, removal and a fresh export without waking them on retries',
		Effect.fnUntraced(function* () {
			const telemetry = yield* Telemetry
			const ingestion = yield* Ingestion
			const views = yield* Effect.forEach(
				[ID, ID],
				id =>
					Effect.gen(function* () {
						const view = yield* Queue.unbounded<TraceRead>()
						yield* pipe(
							telemetry.watchTrace(id),
							Stream.runForEach(read => Queue.offer(view, read)),
							Effect.forkChild
						)
						return view
					}),
				{concurrency: 1}
			)
			const marks = Effect.forEach(views, queue => Effect.map(Queue.take(queue), read => read._tag), {concurrency: 1})
			assert.deepStrictEqual(yield* marks, ['Missing', 'Missing'])

			const traces = yield* spans([records])
			yield* ingestion.ingestTraces(traces, 'identified')
			yield* TestClock.adjust('1 second')
			assert.deepStrictEqual(yield* marks, ['Present', 'Present'])

			const logs = yield* Schema.decodeEffect(LogsRequest)({
				resourceLogs: [{scopeLogs: [{logRecords: [{body: {stringValue: 'once'}, spanId: SPAN, traceId: ID}]}]}]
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
						Present: row => Array.map(row.trace.spans, span => span.name)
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
