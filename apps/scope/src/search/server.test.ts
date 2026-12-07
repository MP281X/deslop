import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, Layer, Option, Schema, String} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {DiagnosticSection, ListOperationsParams, MeasureLatencyParams} from './contract.ts'
import {Search} from './server.ts'

import {TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'
import {SpanId, TraceId} from '#telemetry/contract.ts'
import {Telemetry} from '#telemetry/server.ts'

// Each test builds its own database, so no case sees another's rows or clock.
const layer = Layer.mergeAll(Ingestion.layer, Search.layer).pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
)

function serverExport(service: string, spans: readonly unknown[]) {
	return Schema.decodeUnknownEffect(TracesRequest)({
		resourceSpans: [
			{
				resource: {
					attributes: [
						{key: 'service.name', value: {stringValue: service}},
						{key: 'scope.runtime', value: {stringValue: 'server'}}
					]
				},
				scopeSpans: [{spans}]
			}
		]
	})
}

it.layer(layer)(test =>
	test.effect(
		'measures a root once a corrected child stops making it a stream',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const id = TraceId.make('fffffffffffffffffffffffffffffff4')
			const method = {key: 'rpc.method', value: {stringValue: 'notes.watch'}}
			const root = {
				attributes: [method],
				endTimeUnixNano: '20000000',
				name: 'notes.watch',
				spanId: '1111111111111111',
				startTimeUnixNano: '0',
				traceId: id
			}
			const child = {...root, name: 'child', parentSpanId: '1111111111111111', spanId: '2222222222222222'}
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [
					root,
					{...child, attributes: [method, {key: 'rpc.stream', value: {boolValue: true}}]}
				]),
				'identified'
			)
			const measure = Effect.flatMap(
				Schema.decodeEffect(MeasureLatencyParams)({name: 'notes.watch'}),
				search.measureLatency
			)
			assert.strictEqual((yield* measure).count, 0)
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [child]), 'identified')
			assert.strictEqual((yield* measure).count, 1)
		})
	)
)

function operationSpan(index: number, name: string, options: {readonly failed: boolean}) {
	return {
		endTimeUnixNano: `${index * 10_000_000}`,
		name,
		spanId: '1111111111111111',
		startTimeUnixNano: '0',
		status: {code: options.failed ? 2 : 1},
		traceId: String.padStart(index.toString(16), 32, '0')
	}
}

it.layer(layer)(test =>
	test.effect(
		'reports a missing span on a retained trace for every read section',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const retained = operationSpan(1, 'kept', {failed: false})
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/scope-server', [retained]), 'identified')
			const id = TraceId.make(retained.traceId)
			const span = Option.some({spanId: SpanId.make('9999999999999999'), traceId: id})
			assert.isTrue(Option.isNone((yield* Effect.flip(search.readSpans({id, limit: 1}, 0, span))).cause))
			for (const section of DiagnosticSection.literals) {
				assert.isTrue(
					Option.isNone(
						(yield* Effect.flip(search.readDiagnostic({cursor: Option.none(), id, logLimit: 20, section, span}))).cause
					)
				)
			}
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps the overview rows and cursor order when selecting apps or operations',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			for (const sender of [
				{
					service: '@deslop/gateway-server',
					spans: [operationSpan(1, 'task', {failed: true}), operationSpan(2, 'work', {failed: false})]
				},
				{service: 'gateway', spans: [operationSpan(3, 'task', {failed: false})]},
				{
					service: 'trips',
					spans: [
						operationSpan(4, 'task', {failed: false}),
						operationSpan(5, 'other', {failed: true}),
						operationSpan(6, 'other', {failed: true})
					]
				}
			]) {
				yield* ingestion.ingestTraces(yield* serverExport(sender.service, sender.spans), 'identified')
			}
			function list(args: typeof ListOperationsParams.Encoded) {
				return Effect.flatMap(Schema.decodeEffect(ListOperationsParams)(args), search.listOperations)
			}
			const all = yield* list({})
			const gateway = Option.getOrThrow(Array.findFirst(all.apps, app => app.app === 'gateway'))
			const trips = Option.getOrThrow(Array.findFirst(all.apps, app => app.app === 'trips'))
			const task = Option.getOrThrow(Array.findFirst(gateway.operations, operation => operation.name === 'task'))
			const tripsTask = Option.getOrThrow(Array.findFirst(trips.operations, operation => operation.name === 'task'))
			const gatewayTask = {...gateway, operations: [task]} satisfies typeof gateway
			const cursor = {
				app: gateway.app,
				failed: true,
				name: 'task',
				side: Option.getOrElse(task.side, Function.constant(''))
			}
			assert.strictEqual(task.runs, 2)

			assert.deepStrictEqual(yield* list({app: 'gateway', limit: 1}), {
				apps: [gatewayTask],
				nextCursor: Option.some(cursor)
			})
			assert.deepStrictEqual(yield* list({app: 'gateway', cursor, limit: 1}), {
				apps: [
					{
						...gateway,
						operations: [Option.getOrThrow(Array.findFirst(gateway.operations, operation => operation.name === 'work'))]
					}
				],
				nextCursor: Option.none()
			})
			assert.deepStrictEqual(yield* list({operation: 'task'}), {
				apps: [{...trips, operations: [tripsTask]}, gatewayTask],
				nextCursor: Option.none()
			})
			assert.deepStrictEqual(yield* list({limit: 1, operation: 'task'}), {
				apps: [gatewayTask],
				nextCursor: Option.some(cursor)
			})
			assert.deepStrictEqual(yield* list({cursor, limit: 1, operation: 'task'}), {
				apps: [{...trips, operations: [tripsTask]}],
				nextCursor: Option.none()
			})
			assert.deepStrictEqual(yield* list({app: 'gateway', limit: 1, operation: 'task'}), {
				apps: [gatewayTask],
				nextCursor: Option.none()
			})
			assert.deepStrictEqual(yield* list({app: 'missing', operation: 'task'}), {apps: [], nextCursor: Option.none()})
		})
	)
)
