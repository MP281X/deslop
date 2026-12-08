import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Layer, Option, Schema, Stream, String, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {ServiceName, SpanId, TraceId, ourService} from './contract.ts'
import type {LogCursor} from './contract.ts'
import {Telemetry} from './server.ts'

import {LogsRequest, TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'
import {FoundDiagnostic} from '#search/contract.ts'
import {Search} from '#search/server.ts'

// Each test builds its own database, so no case sees another's rows or clock.
const database = Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)
const layer = Layer.mergeAll(Ingestion.layer, Search.layer).pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provideMerge(database),
	Layer.provide(NodeCrypto.layer)
)

it.layer(layer)(test =>
	test.effect(
		'keeps linked spans with the same id distinct in the tree and selected log pages',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const id = TraceId.make('11111111111111111111111111111111')
			const linked = TraceId.make('22222222222222222222222222222222')
			const logOnly = TraceId.make('33333333333333333333333333333333')
			const root = '1111111111111111'
			const failed = '2222222222222222'
			const resource = {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]}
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
											spanId: '3333333333333333',
											startTimeUnixNano: '2000000',
											traceId: id
										},
										{
											attributes: [{key: 'db.query.text', value: {stringValue: 'SELECT 42'}}],
											endTimeUnixNano: '5000000',
											links: [{spanId: failed, traceId: id}],
											name: 'linked',
											spanId: root,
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
										...Array.map(Array.range(1, 21), number => ({
											body: {stringValue: `linked log ${number}`},
											spanId: root,
											timeUnixNano: '3000000',
											traceId: linked
										})),
										{body: {stringValue: 'root log'}, spanId: root, timeUnixNano: '3000000', traceId: id},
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
			const first = yield* search.readSpans({id, limit: 1}, 0, Option.none())
			const second = yield* search.readSpans({id, limit: 1}, Option.getOrThrow(first.nextOffset), Option.none())
			const failure = {spanId: SpanId.make(failed), traceId: id}
			assert.deepStrictEqual(first.failure, Option.some(failure))
			assert.deepStrictEqual(
				Array.map(first.spans, span => span.name),
				['root', 'failed', 'linked']
			)
			assert.deepStrictEqual(Option.getOrThrow(Array.last(first.spans)).parent, Option.some(failure))
			assert.deepStrictEqual(
				Array.map(second.spans, span => span.name),
				['root', 'failed', 'child']
			)
			assert.deepStrictEqual(second.nextOffset, Option.none())

			const selected = {spanId: SpanId.make(root), traceId: linked}
			const attrs = yield* search.readDiagnostic({
				cursor: Option.none(),
				id,
				logLimit: 20,
				section: 'attributes',
				span: Option.some(selected)
			})
			if (!FoundDiagnostic.isAnyOf(['Attributes'])(attrs)) return yield* Effect.die('expected attributes')
			assert.deepStrictEqual(attrs.attrs, Option.some({'db.query.text': 'SELECT 42'}))
			function readLogs(traceId: TraceId, cursor: Option.Option<LogCursor>) {
				return search.readDiagnostic({
					cursor,
					id,
					logLimit: 20,
					section: 'logs',
					span: Option.some({...selected, traceId})
				})
			}
			const logs = yield* readLogs(linked, Option.none())
			if (!FoundDiagnostic.isAnyOf(['Logs'])(logs)) return yield* Effect.die('expected logs')
			assert.lengthOf(logs.page.logs, 20)
			const tail = yield* readLogs(linked, logs.page.next)
			if (!FoundDiagnostic.isAnyOf(['Logs'])(tail)) return yield* Effect.die('expected logs')
			assert.lengthOf(tail.page.logs, 1)
			assert.isFalse(Array.some(logs.page.logs, log => log.id === tail.page.logs[0]?.id))
			assert.deepStrictEqual(tail.page.next, Option.none())
			const local = yield* readLogs(id, Option.none())
			if (!FoundDiagnostic.isAnyOf(['Logs'])(local)) return yield* Effect.die('expected logs')
			assert.deepStrictEqual(
				Array.map(local.page.logs, log => log.message),
				['root log']
			)
			const logsOnly = yield* search.readSpans({id: logOnly, limit: 1}, 0, Option.none())
			assert.strictEqual(DateTime.toEpochMillis(logsOnly.at), 0.5)
			assert.deepStrictEqual(logsOnly.spans, [])
			assert.strictEqual((yield* Effect.flip(readLogs(logOnly, Option.none())))._tag, 'TelemetryError')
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
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/trips-server'}}]},
							scopeSpans: [
								{
									spans: Array.map(Array.range(0, 39), index => ({
										endTimeUnixNano: '40000000',
										name: 'run',
										spanId: '1111111111111111',
										startTimeUnixNano: `${index * 1_000_000}`,
										traceId: String.padStart((index + 1).toString(16), 32, '0')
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
									app => app.name === 'trips'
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
			const allSpans = Array.map(Array.range(0, 39), index => ({
				endTimeUnixNano: '40000000',
				name: 'example',
				spanId: '1111111111111111',
				startTimeUnixNano: `${index * 1_000_000}`,
				status: {code: index >= 28 ? 2 : 1},
				traceId: String.padStart((index + 1).toString(16), 32, '0')
			}))
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: Array.map([0, 1], group => ({
						resource: {
							attributes: [
								{key: 'service.name', value: {stringValue: group === 0 ? '@deslop/gateway-server' : 'gateway'}},
								{key: 'scope.runtime', value: {stringValue: 'server'}}
							]
						},
						scopeSpans: [{spans: pipe(allSpans, Array.drop(group * 20), Array.take(20))}]
					}))
				}),
				'identified'
			)
			const operation = Option.getOrThrow(
				Array.head(
					Option.getOrThrow(
						Array.findFirst(
							Option.getOrThrow(yield* Stream.runHead(telemetry.watch('24h'))).apps,
							item => item.name === 'gateway'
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

function run(index: number, name: string, status: number) {
	return {
		endTimeUnixNano: '3000000',
		name,
		spanId: '1111111111111111',
		startTimeUnixNano: `${index * 1_000_000}`,
		status: {code: status},
		traceId: String.padStart((index + 1).toString(16), 32, '0')
	}
}

it.layer(layer)(test => {
	test.effect(
		'counts the runs and failures of every app and of the operations that failed or ran most in the range’s slots',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/deploy-server'}}]},
							scopeSpans: [
								{
									spans: [
										run(1, 'run', 0),
										run(2, 'run', 0),
										run(3, 'run', 2),
										run(4, 'quiet', 0),
										run(5, 'rare', 2),
										...Array.makeBy(7, index => run(6 + index, 'busy', 0))
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			const activity = Option.getOrThrow(yield* Stream.runHead(telemetry.watchActivity('24h')))
			assert.strictEqual(activity.slot, 1_440_000)
			assert.deepStrictEqual(
				Array.map(activity.apps, app => app.name),
				['deploy']
			)
			assert.deepStrictEqual(
				pipe(
					activity.apps,
					Array.flatMap(app => app.slots),
					Array.map(slot => [slot.at, slot.runs, slot.failures])
				),
				[[0, 12, 2]]
			)
			// The operations that failed come first however busy the healthy ones are.
			assert.deepStrictEqual(
				Array.map(activity.operations, operation => operation.name),
				['run', 'rare', 'busy', 'quiet']
			)
			assert.deepStrictEqual(
				pipe(
					activity.operations,
					Array.flatMap(operation => operation.slots),
					Array.map(slot => [slot.at, slot.runs, slot.failures])
				),
				[
					[0, 3, 1],
					[0, 1, 1],
					[0, 7, 0],
					[0, 1, 0]
				]
			)
			assert.strictEqual(activity.first, -59)
		})
	)

	test.effect(
		'names only the apps under apps from a sender, and no other program',
		Effect.fnUntraced(function* () {
			const ours = yield* Effect.succeed(['@deslop/trips-ios', 'gateway-ios', 'stash-server'])
			for (const name of ours) assert.isTrue(ourService(ServiceName.make(name)))
			const other = yield* Effect.succeed(['dualos-api', '@deslop/trips-offline-ios', 'fixture-ios'])
			for (const name of other) assert.isFalse(ourService(ServiceName.make(name)))
		})
	)
})
