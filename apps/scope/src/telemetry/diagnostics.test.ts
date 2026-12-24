import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Duration, Effect, Layer, Number, Option, Schema, String} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {SpanId, SpanLocator, TraceId} from './contract.ts'
import {TIMELINE_SPANS} from './diagnostics.ts'
import {Telemetry} from './server.ts'

import {TracesRequest} from '#ingestion/contract.ts'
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

it.layer(layer)(test =>
	test.effect(
		'budgets linked traces together and retains the span asked for, the failure, time bounds and slowest work',
		Effect.fnUntraced(function* () {
			const telemetry = yield* Telemetry
			const ingestion = yield* Ingestion
			const work = Array.makeBy(TIMELINE_SPANS + 20, index => ({
				...records,
				endTimeUnixNano: '4000000',
				links: [],
				name: 'work',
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
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({resourceSpans: [{resource: RESOURCE, scopeSpans: [{spans: rows}]}]}),
				'identified'
			)
			const trace = (yield* telemetry.readTimeline(ID, Option.some(pick.spanId))).tree
			assert.strictEqual(trace.spans.length, TIMELINE_SPANS)
			assert.strictEqual(trace.omitted, rows.length - TIMELINE_SPANS)
			assert.strictEqual(Duration.toMillis(trace.durationMs), 100)
			// The trace's own failure comes first; the one joined to it still shows.
			assert.deepStrictEqual(trace.failure, Option.some(SpanLocator.make({spanId: SPAN, traceId: ID})))
			assert.isTrue(Array.some(trace.spans, span => SpanLocator.same(span, failure)))
			assert.isTrue(Array.some(trace.spans, span => SpanLocator.same(span, pick)))
			assert.isTrue(Array.some(trace.spans, span => span.name === 'linked' && span.depth === 1))
			const summary = yield* telemetry.readTimeline(ID)
			assert.isTrue(Array.some(summary.tree.spans, span => span.name === 'slow' && span.depth === 1))
		})
	)
)
