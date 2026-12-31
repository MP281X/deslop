import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Option, Schema, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {ListRoutesParams, MeasureLatencyParams, SearchLogsParams} from './contract.ts'
import {Search} from './server.ts'

import {LogsWire, TracesWire} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'
import {TraceId} from '#telemetry/contract.ts'
import type {Release} from '#telemetry/contract.ts'
import {Telemetry} from '#telemetry/server.ts'

// Each test builds its own database, so no case sees another's rows or clock.
const layer = Layer.mergeAll(Ingestion.layer, Search.layer).pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer))
)

function serverExport(service: string, spans: readonly unknown[], release = '1') {
	return Schema.decodeUnknownEffect(TracesWire)({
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
			const listStreams = Schema.decodeEffect(ListRoutesParams)({streams: true}).pipe(
				Effect.flatMap(search.listRoutes),
				Effect.map(answer => Array.map(answer.routes, Struct.get('name')))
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
		'lists routes by the time their runs took together, page by page and by app or name',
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
			const list = Effect.fnUntraced(function* (args: typeof ListRoutesParams.Encoded) {
				const answer = yield* search.listRoutes(yield* Schema.decodeEffect(ListRoutesParams)(args))
				return {next: answer.nextOffset, routes: Array.map(answer.routes, Struct.pick(['app', 'name']))}
			})
			const none = Option.none<number>()
			assert.deepStrictEqual(yield* list({}), {
				next: none,
				routes: [
					{app: 'trips', name: 'other'},
					{app: 'gateway', name: 'task'},
					{app: 'trips', name: 'task'},
					{app: 'gateway', name: 'work'}
				]
			})
			assert.deepStrictEqual(yield* list({app: 'GateWay', limit: 1}), {
				next: Option.some(1),
				routes: [{app: 'gateway', name: 'task'}]
			})
			assert.deepStrictEqual(yield* list({app: 'gateway', limit: 1, offset: 1}), {
				next: none,
				routes: [{app: 'gateway', name: 'work'}]
			})
			assert.deepStrictEqual(yield* list({limit: 1, offset: 1, route: 'task'}), {
				next: none,
				routes: [{app: 'trips', name: 'task'}]
			})
			assert.deepStrictEqual(yield* list({app: 'missing', route: 'task'}), {next: none, routes: []})
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'sets the release an app runs beside the one before it',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			// The older build is heard for the first time after the newer one.
			for (const sent of [
				{at: 1, release: '1'},
				{at: 2, release: '0.1.10'},
				{at: 3, release: '0.1.9'},
				{at: 4, release: '0.1.9'}
			]) {
				yield* ingestion.ingestTraces(
					yield* serverExport(
						'trips',
						[operationSpan(sent.at, 'task', {failed: sent.release === '0.1.10'})],
						sent.release
					),
					'identified'
				)
			}
			function runsOf(release: Release) {
				return pipe(
					Schema.decodeEffect(ListRoutesParams)({release}),
					Effect.flatMap(search.listRoutes),
					Effect.map(Struct.get('routes')),
					Effect.map(Array.map(Struct.pick(['failedTraces', 'runs'])))
				)
			}
			assert.deepStrictEqual(yield* runsOf('current'), [{failedTraces: Option.some(1), runs: 1}])
			assert.deepStrictEqual(yield* runsOf('previous'), [{failedTraces: Option.none(), runs: 2}])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'finds the logs of a trace however long ago it ran, and others only in the time asked for',
		Effect.fnUntraced(function* () {
			const search = yield* Search
			const id = '00000000000000000000000000000007'
			const resource = {attributes: [{key: 'service.name', value: {stringValue: 'trips'}}]}
			const line = {body: {stringValue: 'late'}, severityNumber: 9, timeUnixNano: '0', traceId: id}
			yield* (yield* Ingestion).ingestLogs(
				yield* Schema.decodeEffect(LogsWire)({resourceLogs: [{resource, scopeLogs: [{logRecords: [line]}]}]}),
				'identified'
			)
			yield* TestClock.adjust('2 hours')
			function found(args: typeof SearchLogsParams.Encoded) {
				return Schema.decodeEffect(SearchLogsParams)(args).pipe(
					Effect.flatMap(search.searchLogs),
					Effect.map(answer => answer.logs.length)
				)
			}
			assert.deepStrictEqual([yield* found({trace: id}), yield* found({text: 'late'})], [1, 0])
		})
	)
)
