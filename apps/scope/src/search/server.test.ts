import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Function, Layer, Option, Schema, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'

import {ListOperationsParams, MeasureLatencyParams, OperationCursor, OperationsAnswer} from './contract.ts'
import {Search} from './server.ts'

import {TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'
import {TraceId} from '#telemetry/contract.ts'
import type {Release} from '#telemetry/contract.ts'
import {Telemetry} from '#telemetry/server.ts'

// Each test builds its own database, so no case sees another's rows or clock.
const layer = Layer.mergeAll(Ingestion.layer, Search.layer).pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
)

function serverExport(service: string, spans: readonly unknown[], release = '1') {
	return Schema.decodeUnknownEffect(TracesRequest)({
		resourceSpans: [
			{
				resource: {
					attributes: [
						{key: 'service.name', value: {stringValue: service}},
						{key: 'scope.runtime', value: {stringValue: 'server'}},
						{key: 'service.version', value: {stringValue: release}}
					]
				},
				scopeSpans: [{spans}]
			}
		]
	})
}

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
		'measures a root once a corrected child stops making it a stream',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const id = TraceId.make('fffffffffffffffffffffffffffffff4')
			const method = {key: 'rpc.method', value: {stringValue: 'notes.watch'}}
			const root = {
				attributes: [method, {key: 'outcome', value: {stringValue: 'AuthError at https://example.com/a'}}],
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
			const listStreams = Schema.decodeEffect(ListOperationsParams)({streams: true}).pipe(
				Effect.flatMap(search.listOperations),
				Effect.map(answer => Array.flatMap(answer.apps, Struct.get('operations'))),
				Effect.map(Array.map(Struct.get('name')))
			)
			assert.strictEqual((yield* measure).count, 0)
			assert.deepStrictEqual(yield* listStreams, ['notes.watch'])
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [child]), 'identified')
			const measured = yield* measure
			assert.strictEqual(measured.count, 1)
			assert.deepStrictEqual(measured.outcomes, {'AuthError at [URL]': 1})
			assert.deepStrictEqual(yield* listStreams, [])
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
			const cursor = OperationCursor.make({
				app: gateway.app,
				failed: true,
				name: 'task',
				side: Option.getOrElse(task.side, Function.constant(''))
			})
			assert.strictEqual(task.runs, 2)

			assert.deepStrictEqual(
				yield* list({app: 'gateway', limit: 1}),
				OperationsAnswer.make({apps: [gatewayTask], nextCursor: Option.some(cursor)})
			)
			assert.deepStrictEqual(
				yield* list({app: 'gateway', cursor, limit: 1}),
				OperationsAnswer.make({
					apps: [
						{
							...gateway,
							operations: [
								Option.getOrThrow(Array.findFirst(gateway.operations, operation => operation.name === 'work'))
							]
						}
					],
					nextCursor: Option.none()
				})
			)
			assert.deepStrictEqual(
				yield* list({operation: 'task'}),
				OperationsAnswer.make({apps: [gatewayTask, {...trips, operations: [tripsTask]}], nextCursor: Option.none()})
			)
			assert.deepStrictEqual(
				yield* list({limit: 1, operation: 'task'}),
				OperationsAnswer.make({apps: [gatewayTask], nextCursor: Option.some(cursor)})
			)
			assert.deepStrictEqual(
				yield* list({cursor, limit: 1, operation: 'task'}),
				OperationsAnswer.make({apps: [{...trips, operations: [tripsTask]}], nextCursor: Option.none()})
			)
			assert.deepStrictEqual(
				yield* list({app: 'gateway', limit: 1, operation: 'task'}),
				OperationsAnswer.make({apps: [gatewayTask], nextCursor: Option.none()})
			)
			assert.deepStrictEqual(
				yield* list({app: 'missing', operation: 'task'}),
				OperationsAnswer.make({apps: [], nextCursor: Option.none()})
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'sets the release an app runs beside the one before it',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			// The older release answers once more after the newer one starts.
			for (const sent of [
				{at: 1, release: '1'},
				{at: 2, release: '2'},
				{at: 3, release: '3'},
				{at: 4, release: '2'}
			]) {
				yield* ingestion.ingestTraces(
					yield* serverExport('trips', [operationSpan(sent.at, 'task', {failed: sent.release === '3'})], sent.release),
					'identified'
				)
			}
			function runsOf(release: Release) {
				return pipe(
					Schema.decodeEffect(ListOperationsParams)({release}),
					Effect.flatMap(search.listOperations),
					Effect.map(answer => Array.flatMap(answer.apps, Struct.get('operations'))),
					Effect.map(Array.map(Struct.pick(['runs', 'state'])))
				)
			}
			assert.deepStrictEqual(yield* runsOf('current'), [{runs: 1, state: 'failing'}])
			assert.deepStrictEqual(yield* runsOf('previous'), [{runs: 2, state: 'healthy'}])
		})
	)
)
