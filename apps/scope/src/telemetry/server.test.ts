import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Boolean,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Option,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {TraceId} from './contract.ts'
import {Telemetry} from './server.ts'

import {LogsRequest, TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'
import {Search} from '#search/server.ts'

// Each test builds its own database, so no case sees another's rows or clock.
const layer = pipe(
	Layer.mergeAll(Ingestion.layer, Search.layer),
	Layer.provideMerge(Telemetry.layer),
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
)

it.layer(layer)(test =>
	test.effect(
		'pages the same linked spans and failure ancestors with or without detail reads',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const id = TraceId.make('11111111111111111111111111111111')
			const linked = TraceId.make('22222222222222222222222222222222')
			const logOnly = TraceId.make('33333333333333333333333333333333')
			const root = '1111111111111111'
			const failed = '2222222222222222'
			const child = '3333333333333333'
			const remote = '4444444444444444'
			const resource = {attributes: [{key: 'service.name', value: {stringValue: 'linked-server'}}]}
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: [
						{
							resource,
							scopeSpans: [
								{
									spans: [
										{
											endTimeUnixNano: '9000000',
											name: 'root',
											spanId: root,
											startTimeUnixNano: '0',
											status: {code: 2},
											traceId: id
										},
										{
											endTimeUnixNano: '2000000',
											name: 'failed',
											parentSpanId: root,
											spanId: failed,
											startTimeUnixNano: '1000000',
											status: {code: 2, message: 'failed child'},
											traceId: id
										},
										{
											endTimeUnixNano: '5000000',
											name: 'child',
											parentSpanId: root,
											spanId: child,
											startTimeUnixNano: '2000000',
											traceId: id
										},
										{
											attributes: [{key: 'db.query.text', value: {stringValue: 'SELECT 42'}}],
											endTimeUnixNano: '5000000',
											links: [{spanId: failed, traceId: id}],
											name: 'linked',
											spanId: remote,
											startTimeUnixNano: '2000000',
											traceId: linked
										}
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			yield* ingestion.ingestLogs(
				yield* Schema.decodeEffect(LogsRequest)({
					resourceLogs: [
						{
							resource,
							scopeLogs: [
								{
									logRecords: [
										{body: {stringValue: 'linked log'}, spanId: remote, timeUnixNano: '3000000', traceId: linked},
										{body: {stringValue: 'later log'}, timeUnixNano: '1000000', traceId: logOnly},
										{body: {stringValue: 'first log'}, timeUnixNano: '500000', traceId: logOnly}
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			function metadata(offset: number) {
				return search.readTrace({id, limit: 1, spanMetadataOnly: true}, offset)
			}
			function full(offset: number) {
				return search.readTrace({id, limit: 1, spanMetadataOnly: false}, offset)
			}
			function spanPage(answer: Effect.Success<ReturnType<typeof full>>) {
				return {...Struct.omit(answer, ['logs']), spans: Array.map(answer.spans, Struct.omit(['attrs', 'logs']))}
			}
			const first = yield* metadata(0)
			const next = Option.getOrThrow(first.nextOffset)
			const second = yield* metadata(next)
			assert.deepStrictEqual(spanPage(first), spanPage(yield* full(0)))
			assert.deepStrictEqual(spanPage(second), spanPage(yield* full(next)))
			assert.deepStrictEqual(
				Array.map(first.spans, span => span.id),
				[root, failed, remote]
			)
			assert.deepStrictEqual(
				Array.map(second.spans, span => span.id),
				[root, failed, child]
			)
			assert.deepStrictEqual(second.nextOffset, Option.none())
			const logsOnly = yield* search.readTrace({id: logOnly, limit: 1, spanMetadataOnly: true})
			assert.strictEqual(DateTime.toEpochMillis(logsOnly.at), 0.5)
			assert.deepStrictEqual(logsOnly.spans, [])
			const missing = {id: TraceId.make('44444444444444444444444444444444'), limit: 1}
			assert.strictEqual(
				(yield* Effect.flip(search.readTrace({...missing, spanMetadataOnly: true}))).message,
				(yield* Effect.flip(search.readTrace({...missing, spanMetadataOnly: false}))).message
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps the newest five successful runs alongside slow runs within the cap',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: 'recent-server'}}]},
							scopeSpans: [
								{
									spans: Array.map(Array.range(0, 39), index => ({
										endTimeUnixNano: '40000000',
										name: 'run',
										spanId: '1111111111111111',
										startTimeUnixNano: `${index * 1_000_000}`,
										traceId: String.padStart(32, '0')((index + 1).toString(16))
									}))
								}
							]
						}
					]
				}),
				'identified'
			)
			assert.deepStrictEqual(
				Array.map(
					Option.getOrThrow(
						Array.head(
							Option.getOrThrow(
								Array.findFirst(
									Option.getOrThrow(yield* Stream.runHead(telemetry.watch('24h'))).apps,
									app => app.name === 'recent'
								)
							).operations
						)
					).traces,
					trace => Duration.toMillis(trace.duration)
				),
				[...Array.reverse(Array.range(26, 40)), 5, 4, 3, 2, 1]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'counts merged app operations with nearest-rank latency and keeps slow traces plus newest failures',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: Array.map([0, 1], group => ({
						resource: {
							attributes: [
								{
									key: 'service.name',
									value: {
										stringValue: Boolean.match(group === 0, {
											onFalse: Function.constant('example'),
											onTrue: Function.constant('@deslop/example-server')
										})
									}
								},
								{key: 'scope.runtime', value: {stringValue: 'server'}}
							]
						},
						scopeSpans: [
							{
								spans: Array.map(Array.range(group * 20, group * 20 + 19), index => ({
									endTimeUnixNano: '40000000',
									name: 'example',
									spanId: '1111111111111111',
									startTimeUnixNano: `${index * 1_000_000}`,
									status: {
										code: Boolean.match(index >= 28, {onFalse: Function.constant(1), onTrue: Function.constant(2)})
									},
									traceId: String.padStart(32, '0')((index + 1).toString(16))
								}))
							}
						]
					}))
				}),
				'identified'
			)
			const operation = Option.getOrThrow(
				Array.head(
					Option.getOrThrow(
						Array.findFirst(
							Option.getOrThrow(yield* Stream.runHead(telemetry.watch('24h'))).apps,
							item => item.name === 'example'
						)
					).operations
				)
			)
			assert.deepStrictEqual(
				[operation.count, operation.failures, Duration.toMillis(operation.p50Ms), Duration.toMillis(operation.p95Ms)],
				[40, 12, 20, 38]
			)
			assert.deepStrictEqual(
				Array.map(operation.traces, trace => Duration.toMillis(trace.duration)),
				[40, 39, 38, 37, 36, 35, 34, 33, 32, 31, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
			)
			assert.strictEqual(
				Array.countBy(operation.traces, trace => Option.isSome(trace.failure)),
				10
			)
		})
	)
)
