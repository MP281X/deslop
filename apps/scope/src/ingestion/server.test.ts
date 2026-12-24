import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Effect, Layer, Option, Schema, String, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- a clean-up says nothing of what it left, so its tests count the rows.
import {SqlClient, SqlSchema} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {TracesRequest} from './contract.ts'
import {Ingestion} from './server.ts'
import {REMOVED_SPANS} from './storage.ts'

import {FindTracesParams} from '#search/contract.ts'
import {Search} from '#search/server.ts'
import {SpanId, SpanLocator, TraceId} from '#telemetry/contract.ts'
import {Telemetry} from '#telemetry/server.ts'

// Receipt is the test clock's first hour; a day ahead is a clock far past the ten minutes allowed.
const RECEIVED_NS = 3_600_000_000_000n
const FAST_NS = 86_400_000_000_000n
const OWN_ID = '0000000000000001'

const TRACES = Schema.decodeSync(TracesRequest)({
	resourceSpans: [
		{
			resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
			scopeSpans: [
				{
					spans: [
						{
							// A request's, which stays its thirty days.
							attributes: [
								{key: 'db.query.text', value: {stringValue: 'SELECT 42'}},
								{key: 'rpc.method', value: {stringValue: 'notes.capture'}}
							],
							endTimeUnixNano: '10000000',
							name: 'Notes.capture',
							spanId: '1111111111111111',
							startTimeUnixNano: '0',
							traceId: '1234567890abcdef1234567890abcdef'
						}
					]
				}
			]
		}
	]
})

const ID = TraceId.make('1234567890abcdef1234567890abcdef')

// Each test builds its own database, so no case sees another's rows or clock.
const layer = Layer.mergeAll(Ingestion.layer, Search.layer).pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer))
)

function readTree(telemetry: typeof Telemetry.Service, id: TraceId) {
	return Effect.map(telemetry.readTimeline(id), Struct.get('tree'))
}

// The test clock starts at zero and stands for the present: a far jump forward runs every hourly pass between, one back runs none.
function daysAgo(days: number) {
	return TestClock.setTime(-Duration.toMillis(Duration.days(days)))
}

function serverExport(service: string, spans: readonly unknown[]) {
	return Schema.decodeUnknownEffect(TracesRequest)({
		resourceSpans: [
			{resource: {attributes: [{key: 'service.name', value: {stringValue: service}}]}, scopeSpans: [{spans}]}
		]
	})
}

it.layer(layer)(test =>
	test.effect(
		'keeps trace facts current through late roots, replacements and retries',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const search = yield* Search
			const id = TraceId.make('fffffffffffffffffffffffffffffff1')
			const child = {
				endTimeUnixNano: '30000000',
				name: 'child',
				parentSpanId: '1111111111111111',
				spanId: '2222222222222222',
				startTimeUnixNano: '20000000',
				status: {code: 2},
				traceId: id
			}
			const root = {
				endTimeUnixNano: '100000000',
				name: 'root',
				spanId: '1111111111111111',
				startTimeUnixNano: '0',
				status: {code: 2},
				traceId: id
			}
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [child]), 'identified')
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [{...root, links: [{spanId: '1111111111111111', traceId: ID}]}]),
				'identified'
			)
			assert.deepStrictEqual(
				Array.map(
					(yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({app: 'gateway'}))).traces,
					trace => [trace.route, trace.spans, Duration.toMillis(trace.ms), trace.failure]
				),
				[['root', 2, 100, Option.some('child')]]
			)
			const replacement = {...child, endTimeUnixNano: '170000000', status: {code: 1}}
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [replacement]), 'identified')
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [replacement]), 'identified')
			assert.deepStrictEqual(
				Array.map(
					(yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({app: 'gateway'}))).traces,
					trace => [trace.route, trace.spans, Duration.toMillis(trace.ms), trace.failure]
				),
				[['root', 2, 170, Option.some('root')]]
			)
			assert.deepStrictEqual(Array.map((yield* readTree(telemetry, id)).spans, Struct.get('traceId')), [ID, id, id])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps retried spans once, restores interned statements, and searches words',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const search = yield* Search
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* ingestion.ingestTraces(TRACES, 'identified')
			assert.lengthOf((yield* readTree(telemetry, ID)).spans, 1)
			assert.strictEqual(
				Option.getOrThrow(
					yield* telemetry.readAttributes(
						[ID],
						SpanLocator.make({spanId: SpanId.make('1111111111111111'), traceId: ID})
					)
				).attributes['db.query.text'],
				'SELECT 42'
			)
			assert.strictEqual(
				(yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({text: 'capture'}))).traces.length,
				1
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'expires traces thirty days after receipt',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			yield* daysAgo(29.5)
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* daysAgo(0)
			yield* TestClock.adjust('11 hours')
			assert.lengthOf((yield* readTree(telemetry, ID)).spans, 1)
			yield* TestClock.adjust('2 hours')
			assert.strictEqual((yield* Effect.flip(readTree(telemetry, ID)))._tag, 'TelemetryError')
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'hangs the call a read waited for under the read, and ends the screen with its own work',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const telemetry = yield* Telemetry
			// Nothing starts after it arrives.
			yield* TestClock.adjust('30 minutes')
			const screen = TraceId.make('fffffffffffffffffffffffffffffff5')
			const call = TraceId.make('fffffffffffffffffffffffffffffff6')
			const root = {
				endTimeUnixNano: '400000000',
				name: 'Screen',
				spanId: '1111111111111111',
				startTimeUnixNano: '0',
				traceId: screen
			}
			const read = {
				...root,
				links: [{spanId: '3333333333333333', traceId: call}],
				name: 'Read',
				parentSpanId: '1111111111111111',
				spanId: '2222222222222222'
			}
			const stream = {
				attributes: [{key: 'rpc.stream', value: {boolValue: true}}],
				endTimeUnixNano: '1200000000000',
				name: 'notes.watch',
				spanId: '3333333333333333',
				// The clock can be too coarse to tell the call from the read that made it.
				startTimeUnixNano: '0',
				traceId: call
			}
			// The same kind of stream inside the trace itself.
			const inside = {...stream, parentSpanId: '1111111111111111', spanId: '4444444444444444', traceId: screen}
			// What the stream does is no work of the screen's, though it began while the screen loaded.
			const under = {
				...root,
				endTimeUnixNano: '900000000',
				name: 'Notes.read',
				parentSpanId: '4444444444444444',
				spanId: '5555555555555555',
				startTimeUnixNano: '60000000'
			}
			yield* ingestion.ingestTraces(yield* serverExport('stash-ios', [root, read, stream, inside, under]), 'identified')
			for (const id of [screen, call]) {
				const tree = yield* readTree(telemetry, id)
				assert.deepStrictEqual(
					Array.map(tree.spans, span => [span.name, span.depth]),
					[
						['Screen', 0],
						['Read', 1],
						['notes.watch', 2],
						['notes.watch', 1],
						['Notes.read', 2]
					]
				)
			}
			const found = yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({route: 'Screen'}))
			assert.deepStrictEqual(Array.map(found.traces, Struct.get('ms')), [Duration.millis(400)])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'names a trace by its real root and measures the root, not a skewed child',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const id = TraceId.make('fffffffffffffffffffffffffffffff3')
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/deploy-server', [
					{
						endTimeUnixNano: '1050000000',
						name: 'orphan',
						parentSpanId: '9999999999999999',
						spanId: '2222222222222222',
						startTimeUnixNano: '1000000000',
						traceId: id
					}
				]),
				'identified'
			)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/deploy-client', [
					{
						endTimeUnixNano: '10100000000',
						name: 'root',
						spanId: '1111111111111111',
						startTimeUnixNano: '10000000000',
						traceId: id
					}
				]),
				'identified'
			)
			assert.deepStrictEqual(
				Array.map((yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({}))).traces, trace => [
					trace.route,
					Duration.toMillis(trace.ms)
				]),
				[['root', 100]]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'never lets an anonymous export replace an identified span, and lets an identified one replace an anonymous one',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const id = TraceId.make('fffffffffffffffffffffffffffffff5')
			const span = {endTimeUnixNano: '10000000', spanId: '1111111111111111', startTimeUnixNano: '0', traceId: id}
			const names = Effect.map(readTree(telemetry, id), trace => Array.map(trace.spans, Struct.get('name')))
			const other = TraceId.make('fffffffffffffffffffffffffffffff6')
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [
					{...span, links: [{spanId: '1111111111111111', traceId: ID}], name: 'real'}
				]),
				'identified'
			)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [
					{...span, links: [{spanId: '1111111111111111', traceId: other}], name: 'forged'}
				]),
				'anonymous'
			)
			// The identified span keeps its name and its link; the forged link to the trace stored below never shows.
			assert.deepStrictEqual(yield* names, ['Notes.capture', 'real'])
			const anonymous = {...span, name: 'guess', traceId: other}
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [anonymous]), 'anonymous')
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [{...anonymous, name: 'real'}]),
				'identified'
			)
			assert.deepStrictEqual(Array.map((yield* readTree(telemetry, other)).spans, Struct.get('name')), ['real'])
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [{...anonymous, name: 'forged'}]),
				'anonymous'
			)
			assert.deepStrictEqual(Array.map((yield* readTree(telemetry, other)).spans, Struct.get('name')), ['real'])
			assert.deepStrictEqual(yield* names, ['Notes.capture', 'real'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps an identified replacement as long as a new trace',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const id = TraceId.make('fffffffffffffffffffffffffffffffa')
			const span = {
				attributes: [{key: 'rpc.method', value: {stringValue: 'sessions.list'}}],
				endTimeUnixNano: '10000000',
				name: 'guess',
				spanId: '1111111111111111',
				startTimeUnixNano: '0',
				traceId: id
			}
			yield* daysAgo(30)
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [span]), 'anonymous')
			yield* daysAgo(1)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [{...span, name: 'real'}]),
				'identified'
			)
			yield* TestClock.adjust('2 days')
			assert.deepStrictEqual(Array.map((yield* readTree(telemetry, id)).spans, Struct.get('name')), ['real'])
		})
	)
)

function ns(value: bigint) {
	return `${value}`
}

function runExport(started: bigint, at: bigint) {
	return Schema.decodeEffect(TracesRequest)({
		resourceSpans: [
			{
				resource: {
					attributes: [
						{key: 'service.name', value: {stringValue: '@deslop/opm-server'}},
						{key: 'scope.run.started_unix_nano', value: {stringValue: ns(started)}}
					]
				},
				scopeSpans: [
					{
						spans: [
							{
								endTimeUnixNano: ns(at),
								name: 'work',
								spanId: '1111111111111111',
								startTimeUnixNano: ns(at),
								traceId: String.padStart(`${at}`, 32, 'd')
							}
						]
					}
				]
			}
		]
	})
}

it.layer(layer)(test =>
	test.effect(
		'dates nothing of a fast clock more than ten minutes past its receipt, and keeps its length',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const id = TraceId.make('fffffffffffffffffffffffffffffffa')
			yield* TestClock.adjust('1 hour')
			const span = {name: 'work', spanId: '1111111111111111', traceId: id}
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/scope-server', [
					{...span, endTimeUnixNano: ns(FAST_NS + 4_000_000_000n), startTimeUnixNano: ns(FAST_NS)}
				]),
				'identified'
			)
			assert.deepStrictEqual(
				Array.map((yield* readTree(telemetry, id)).spans, found => [
					DateTime.toEpochMillis(found.start),
					Duration.toMillis(found.durationMs)
				]),
				[[4_200_000, 4000]]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps a fast process one run however often it sends, and calls the run with the newest stored time the latest',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			yield* TestClock.adjust('1 hour')
			yield* Effect.forEach(
				[0n, 1n, 2n, 3n],
				Effect.fnUntraced(function* (offset) {
					yield* ingestion.ingestTraces(yield* runExport(FAST_NS, RECEIVED_NS + offset), 'identified')
					yield* TestClock.adjust('1 second')
				}),
				{concurrency: 1}
			)
			assert.deepStrictEqual(
				Array.map((yield* ingestion.checkIngestion(Option.none())).services, service => [
					service.entries,
					Option.map(service.runStarted, DateTime.toEpochMillis)
				]),
				[[4, Option.some(86_400_000)]]
			)
			yield* ingestion.ingestTraces(yield* runExport(RECEIVED_NS, RECEIVED_NS + 10_000_000_000n), 'identified')
			assert.deepStrictEqual(
				Array.map((yield* ingestion.checkIngestion(Option.none())).services, service => [
					service.entries,
					Option.map(service.runStarted, DateTime.toEpochMillis)
				]),
				[[1, Option.some(3_600_000)]]
			)
		})
	)
)

// Ingestion over a database the test reads back directly.
const storedLayer = Ingestion.layer.pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer))
)

// A span in the trace of this number, its first one unless it names its own id.
function spanIn(trace: number, fields: object) {
	return {
		endTimeUnixNano: '1000000',
		spanId: OWN_ID,
		startTimeUnixNano: '0',
		traceId: String.padStart(`${trace}`, 32, 'c'),
		...fields
	}
}

function attribute(key: string, value: string) {
	return {key, value: {stringValue: value}}
}

it.layer(storedLayer)(test =>
	test.effect(
		'drops a successful pass or handshake after a day and keeps failures, requests and what they started',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			const answered = {key: 'http.response.status_code', value: {intValue: 200}}
			const mcp = {attributes: [attribute('http.request.method', 'POST'), attribute('http.route', '/mcp'), answered]}
			const called = {parentSpanId: OWN_ID, spanId: '0000000000000002'}
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [
					spanIn(1, {name: 'Push.round'}),
					spanIn(2, {name: 'Push.failed', status: {code: 2}}),
					spanIn(3, {
						attributes: [attribute('http.request.method', 'GET'), attribute('http.route', '/api/runtime'), answered],
						name: 'GET /api/runtime'
					}),
					spanIn(4, {
						attributes: [attribute('http.request.method', 'GET'), attribute('http.route', '/api/notes')],
						name: 'GET /api/notes'
					}),
					spanIn(5, {attributes: [attribute('rpc.method', 'notes.capture')], name: 'notes.capture'}),
					spanIn(6, {links: [{spanId: OWN_ID, traceId: String.padStart('5', 32, 'c')}], name: 'Notes.organize'}),
					spanIn(7, {...mcp, name: 'POST /mcp'}),
					spanIn(7, {...called, attributes: [attribute('mcp.method.name', 'tools/list')], name: 'tools/list'}),
					spanIn(8, {...mcp, name: 'POST /mcp'}),
					spanIn(8, {...called, attributes: [attribute('mcp.method.name', 'tools/call')], name: 'tools/call'}),
					// Its parent has not arrived, so nothing says it is a pass.
					spanIn(9, {name: 'Notes.read', parentSpanId: '9999999999999999'}),
					// A handshake refused without an error of its own, and one a tool call links back to.
					spanIn(10, {
						attributes: [
							attribute('http.request.method', 'POST'),
							attribute('http.route', '/mcp'),
							{key: 'http.response.status_code', value: {intValue: 406}}
						],
						name: 'POST /mcp'
					}),
					spanIn(11, {...mcp, name: 'POST /mcp'}),
					spanIn(12, {
						attributes: [attribute('mcp.method.name', 'tools/call')],
						links: [{spanId: OWN_ID, traceId: String.padStart('11', 32, 'c')}],
						name: 'tools/call'
					}),
					// A tool called without a request of its own, a listing answered with an error, a pass that was stopped and one refused by whom it asked.
					spanIn(14, {attributes: [attribute('mcp.method.name', 'tools/call')], name: 'tools/call'}),
					spanIn(15, {...mcp, name: 'POST /mcp'}),
					spanIn(15, {
						...called,
						attributes: [attribute('mcp.method.name', 'tools/list'), attribute('rpc.status_code', '-32602')],
						name: 'tools/list'
					}),
					// Answered, but nothing says it was a listing: the request could not be read.
					spanIn(18, {...mcp, name: 'POST /mcp'}),
					spanIn(16, {
						attributes: [{key: 'effect.fiber.interrupted', value: {boolValue: true}}],
						name: 'Exposures.reconcile'
					}),
					spanIn(17, {name: 'Commits.refresh'}),
					spanIn(17, {
						...called,
						attributes: [{key: 'http.response.status_code', value: {intValue: 403}}],
						name: 'GET /commits'
					}),
					// A subscription is a request however it is named.
					spanIn(13, {attributes: [{key: 'rpc.stream', value: {boolValue: true}}], name: 'Notes.watch'})
				]),
				'identified'
			)
			const left = Effect.map(
				SqlSchema.findAll({
					Request: Schema.Void,
					Result: Schema.Struct({name: Schema.String, spans: Schema.Int}),
					execute: () =>
						sql`SELECT name, (SELECT count(*) FROM spans WHERE trace = traces.id) AS spans FROM traces ORDER BY id`
				})(),
				Array.map(row => [row.name, row.spans])
			)
			yield* TestClock.adjust('23 hours')
			assert.lengthOf(yield* left, 18)
			yield* TestClock.adjust('2 hours')
			assert.deepStrictEqual(yield* left, [
				['POST /mcp', 1],
				['POST /mcp', 1],
				['tools/call', 1],
				['Notes.watch', 1],
				['tools/call', 1],
				['POST /mcp', 2],
				['Exposures.reconcile', 1],
				['Commits.refresh', 2],
				['POST /mcp', 1],
				['Push.failed', 1],
				['GET /api/notes', 1],
				['notes.capture', 1],
				['Notes.organize', 1],
				['POST /mcp', 2],
				['Notes.read', 1]
			])
		})
	)
)

it.layer(storedLayer)(test =>
	test.effect(
		'keeps the passes that say a route recovered',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			// Runs a millisecond apart: two passes, a failure, then five passes. The failure is stored last, and a subscription of the same name is no run.
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [
					...Array.makeBy(8, run =>
						spanIn(run === 2 ? 99 : 10 + run, {
							endTimeUnixNano: `${run + 2}000000`,
							name: 'Push.round',
							startTimeUnixNano: `${Number.increment(run)}000000`,
							...(run === 2 && {status: {code: 2}})
						})
					),
					spanIn(50, {
						attributes: [{key: 'rpc.stream', value: {boolValue: true}}],
						endTimeUnixNano: '4000000',
						name: 'Push.round',
						startTimeUnixNano: '3500000'
					})
				]),
				'identified'
			)
			// The same name in another app says nothing of this one.
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/trips-server', [
					spanIn(30, {endTimeUnixNano: '5000000', name: 'Push.round', startTimeUnixNano: '4500000'})
				]),
				'identified'
			)
			yield* TestClock.adjust('26 hours')
			assert.deepStrictEqual(
				yield* SqlSchema.findAll({
					Request: Schema.Void,
					Result: Schema.Struct({start: Schema.Finite}),
					execute: () => sql`SELECT start FROM traces ORDER BY start`
				})(),
				[{start: 3}, {start: 3.5}, {start: 4}, {start: 5}, {start: 6}]
			)
		})
	)
)

it.layer(storedLayer)(test =>
	test.effect(
		'deletes what was received first before what was stored first',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			// One more than a batch goes through, and the last one stored was received a millisecond before the others.
			yield* TestClock.setTime(2)
			yield* ingestion.ingestTraces(
				yield* serverExport(
					'@deslop/stash-server',
					Array.makeBy(128, run => spanIn(run, {name: 'Push.round'}))
				),
				'identified'
			)
			yield* TestClock.setTime(1)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [spanIn(128, {name: 'Push.first'})]),
				'identified'
			)
			// The first batch has run and the next one waits.
			yield* TestClock.adjust('25 hours')
			assert.deepStrictEqual(yield* sql`SELECT name FROM traces`.values, [['Push.round']])
		})
	)
)

it.layer(storedLayer)(test =>
	test.effect(
		'deletes a long pass whole over several batches, so a failure that arrives meanwhile stands on its own',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			const names = Effect.map(sql`SELECT name, spans FROM traces`.values, Array.fromIterable)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [
					spanIn(14, {name: 'Push.round'}),
					...Array.makeBy(Number.increment(REMOVED_SPANS), step =>
						spanIn(14, {name: 'step', parentSpanId: OWN_ID, spanId: String.padStart(`${step}`, 16, 'd')})
					),
					spanIn(15, {attributes: [attribute('rpc.method', 'notes.capture')], name: 'notes.capture'})
				]),
				'identified'
			)
			// The first batch has run and the next one waits.
			yield* TestClock.adjust('25 hours')
			assert.lengthOf(yield* sql`SELECT id FROM spans`, 3)
			assert.deepStrictEqual(yield* names, [['notes.capture', 1]])
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [
					spanIn(14, {name: 'late', parentSpanId: OWN_ID, spanId: '0000000000000002', status: {code: 2}})
				]),
				'identified'
			)
			yield* TestClock.adjust('1 second')
			assert.lengthOf(yield* sql`SELECT id FROM spans`, 2)
			assert.deepStrictEqual(yield* names, [
				['notes.capture', 1],
				['late', 1]
			])
		})
	)
)
