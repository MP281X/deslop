import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Number,
	Array,
	DateTime,
	Duration,
	Effect,
	Fiber,
	Layer,
	Option,
	Order,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the disk guard fires only past 4 GiB, so the eviction test drives the store's batch directly.
import {SqlClient, SqlSchema} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {type Attribute, LogsRequest, MetricsRequest, TracesRequest} from './contract.ts'
import {EVICTED_POINTS} from './metric-storage.ts'
import {Ingestion} from './server.ts'
import {REMOVED_SPANS, ingestionStore} from './storage.ts'

import {FindTracesParams, SearchLogsParams} from '#search/contract.ts'
import {Search} from '#search/server.ts'
import {SpanId, SpanLocator, TraceId} from '#telemetry/contract.ts'
import {migrations} from '#telemetry/migrations.ts'
import {Telemetry} from '#telemetry/server.ts'

// Receipt is the test clock's first hour; a day ahead is a clock far past the ten minutes allowed.
const RECEIVED_NS = 3_600_000_000_000n
const FAST_NS = 86_400_000_000_000n
const MINUTE_NS = 60_000_000_000n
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
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
)

function readTree(telemetry: typeof Telemetry.Service, id: TraceId) {
	return Effect.map(telemetry.readTimeline(id), Struct.get('tree'))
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
					trace => [trace.operation, trace.spans, Duration.toMillis(trace.ms), trace.failure]
				),
				[['root', 2, 100, Option.some('child')]]
			)
			const replacement = {...child, endTimeUnixNano: '170000000', status: {code: 1}}
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [replacement]), 'identified')
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [replacement]), 'identified')
			assert.deepStrictEqual(
				Array.map(
					(yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({app: 'gateway'}))).traces,
					trace => [trace.operation, trace.spans, Duration.toMillis(trace.ms), trace.failure]
				),
				[['root', 2, 170, Option.some('root')]]
			)
			assert.strictEqual(Duration.toMillis((yield* readTree(telemetry, id)).durationMs), 170)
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
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* TestClock.adjust('719 hours')
			assert.lengthOf((yield* readTree(telemetry, ID)).spans, 1)
			yield* TestClock.adjust('2 hours')
			assert.strictEqual((yield* Effect.flip(readTree(telemetry, ID)))._tag, 'TelemetryError')
		})
	)
)

// A digest that takes a day, so a log export received first commits after a later trace.
const slowDigestLayer = Layer.mergeAll(Ingestion.layer, Search.layer).pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provide(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(Layer.mock(Digest.Digest, {digest: () => Effect.as(Effect.sleep('1 day'), new Uint8Array(32))}))
)

it.layer(slowDigestLayer)(test =>
	test.effect(
		'expires by receipt when a trace received later committed first',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const early = TraceId.make('fffffffffffffffffffffffffffffff2')
			const logs = yield* Effect.forkChild(
				ingestion.ingestLogs(
					yield* Schema.decodeEffect(LogsRequest)({
						resourceLogs: [
							{
								resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/gateway-server'}}]},
								scopeLogs: [{logRecords: [{body: {stringValue: 'early'}, timeUnixNano: '1000000', traceId: early}]}]
							}
						]
					}),
					'identified'
				)
			)
			yield* TestClock.adjust('12 hours')
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* TestClock.adjust('12 hours')
			yield* Fiber.join(logs)
			yield* TestClock.adjust('29 days')
			yield* TestClock.adjust('1 hour')
			assert.lengthOf((yield* readTree(telemetry, ID)).spans, 1)
			assert.strictEqual((yield* Effect.flip(readTree(telemetry, early)))._tag, 'TelemetryError')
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
					trace.operation,
					Duration.toMillis(trace.ms)
				]),
				[['root', 100]]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps equal log lines of one export apart and a retried export once',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const logs = yield* Schema.decodeEffect(LogsRequest)({
				resourceLogs: [
					{
						resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/gateway-server'}}]},
						scopeLogs: [
							{logRecords: Array.makeBy(2, () => ({body: {stringValue: 'identical'}, timeUnixNano: '1000000'}))}
						]
					}
				]
			})
			yield* ingestion.ingestLogs(logs, 'identified')
			yield* ingestion.ingestLogs(logs, 'identified')
			assert.lengthOf((yield* search.searchLogs(yield* Schema.decodeEffect(SearchLogsParams)({}))).logs, 2)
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
			yield* ingestion.ingestTraces(yield* serverExport('@deslop/gateway-server', [span]), 'anonymous')
			yield* TestClock.adjust('29 days')
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [{...span, name: 'real'}]),
				'identified'
			)
			yield* TestClock.adjust('2 days')
			assert.deepStrictEqual(Array.map((yield* readTree(telemetry, id)).spans, Struct.get('name')), ['real'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'lets an identified export take over an anonymous log and keeps it as long as a new one',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const logs = yield* Schema.decodeEffect(LogsRequest)({
				resourceLogs: [
					{
						resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/gateway-server'}}]},
						// Without a time of its own the record happened when its export arrived.
						scopeLogs: [{logRecords: [{body: {stringValue: 'kept'}}]}]
					}
				]
			})
			yield* ingestion.ingestLogs(logs, 'anonymous')
			yield* TestClock.adjust('29 days')
			yield* ingestion.ingestLogs(logs, 'identified')
			yield* TestClock.adjust('2 days')
			assert.lengthOf((yield* search.searchLogs(yield* Schema.decodeEffect(SearchLogsParams)({since: '30d'}))).logs, 1)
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
		"moves a fast clock's whole export back together, keeping every length and offset as sent",
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const parent = TraceId.make('fffffffffffffffffffffffffffffffa')
			const long = TraceId.make('fffffffffffffffffffffffffffffffb')
			yield* TestClock.adjust('1 hour')
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/scope-server', [
					{
						endTimeUnixNano: ns(FAST_NS + 4_000_000_000n),
						name: 'parent',
						spanId: '1111111111111111',
						startTimeUnixNano: ns(FAST_NS),
						traceId: parent
					},
					{
						endTimeUnixNano: ns(FAST_NS + 3_000_000_000n),
						name: 'child',
						parentSpanId: '1111111111111111',
						spanId: '2222222222222222',
						startTimeUnixNano: ns(FAST_NS + 2_000_000_000n),
						traceId: parent
					},
					{
						endTimeUnixNano: ns(FAST_NS + 660_000_000_000n),
						name: 'eleven minutes',
						spanId: '3333333333333333',
						startTimeUnixNano: ns(FAST_NS),
						traceId: long
					}
				]),
				'identified'
			)
			assert.deepStrictEqual(
				Array.map((yield* readTree(telemetry, parent)).spans, span => [
					span.name,
					DateTime.toEpochMillis(span.start),
					Duration.toMillis(span.durationMs)
				]),
				[
					['parent', 2_940_000, 4000],
					['child', 2_942_000, 1000]
				]
			)
			assert.deepStrictEqual(
				Array.map((yield* readTree(telemetry, long)).spans, span => [
					DateTime.toEpochMillis(span.start),
					Duration.toMillis(span.durationMs)
				]),
				[[2_940_000, 660_000]]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'shifts a group only when its newest time is more than ten minutes past receipt',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			yield* TestClock.adjust('1 hour')
			const cases = [
				// Only its end is past the limit: it ends at receipt and keeps its length.
				{
					durationMs: 900_000,
					end: RECEIVED_NS + 20n * MINUTE_NS,
					id: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee1',
					start: RECEIVED_NS + 5n * MINUTE_NS,
					startMs: 2_700_000
				},
				{
					durationMs: 0,
					end: RECEIVED_NS + 10n * MINUTE_NS,
					id: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee2',
					start: RECEIVED_NS + 10n * MINUTE_NS,
					startMs: 4_200_000
				},
				{
					durationMs: 60_000,
					end: RECEIVED_NS - 29n * MINUTE_NS,
					id: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee3',
					start: RECEIVED_NS - 30n * MINUTE_NS,
					startMs: 1_800_000
				},
				// An end before its start never stores a negative length.
				{
					durationMs: 0,
					end: FAST_NS - MINUTE_NS,
					id: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee4',
					start: FAST_NS,
					startMs: 3_600_000
				}
			]
			yield* Effect.forEach(
				cases,
				Effect.fnUntraced(function* (item) {
					yield* ingestion.ingestTraces(
						yield* serverExport('@deslop/scope-server', [
							{
								endTimeUnixNano: ns(item.end),
								name: 'work',
								spanId: '1111111111111111',
								startTimeUnixNano: ns(item.start),
								traceId: item.id
							}
						]),
						'identified'
					)
				}),
				{concurrency: 1}
			)
			for (const item of cases) {
				const tree = yield* readTree(telemetry, TraceId.make(item.id))
				assert.deepStrictEqual(
					Array.map(tree.spans, span => [DateTime.toEpochMillis(span.start), Duration.toMillis(span.durationMs)]),
					[[item.startMs, item.durationMs]]
				)
			}
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		"moves the logs of a fast clock's export back together, observed-only records included",
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			yield* TestClock.adjust('1 hour')
			yield* ingestion.ingestLogs(
				yield* Schema.decodeEffect(LogsRequest)({
					resourceLogs: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/scope-server'}}]},
							scopeLogs: [
								{
									logRecords: [
										{body: {stringValue: 'five seconds before'}, timeUnixNano: ns(FAST_NS - 5_000_000_000n)},
										{body: {stringValue: 'observed'}, observedTimeUnixNano: ns(FAST_NS + 1_000_000_000n)}
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			assert.deepStrictEqual(
				pipe(
					(yield* search.searchLogs(yield* Schema.decodeEffect(SearchLogsParams)({}))).logs,
					Array.map(log => DateTime.toEpochMillis(log.at)),
					Array.sort(Order.Number)
				),
				[3_594_000, 3_600_000]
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

// The store alone over the migrated tables, which the eviction test seeds itself.
const storeLayer = Layer.provideMerge(Telemetry.migrations, SqliteClient.layer({filename: ':memory:'}))

it.layer(storeLayer)(test =>
	test.effect(
		'evicts the oldest metric points first, one bounded batch at a time, and a series with its last point',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const store = ingestionStore(sql)
			yield* sql`
				INSERT INTO metrics (id, resource, name, unit, kind, monotonic, temporality, attributes, identified)
				VALUES (1, 1, 'rpc.requests', '', 0, 1, 2, '{}', 1)
			`
			// Stored newest first, so the order is the points' time and not their arrival.
			yield* sql`
				WITH RECURSIVE point(time) AS (SELECT ${EVICTED_POINTS + 10} UNION ALL SELECT time - 1 FROM point WHERE time > 1)
				INSERT INTO metric_points (metric, time, bounds, buckets, identified) SELECT 1, time, '[]', '[]', 1 FROM point
			`
			const left = sql`SELECT count(*) AS points, coalesce(min(time), 0) AS oldest, (SELECT count(*) FROM metrics) AS series FROM metric_points`

			assert.isTrue(yield* store.deleteMetrics(Option.none()))
			assert.deepStrictEqual(yield* left, [{oldest: Number.increment(EVICTED_POINTS), points: 10, series: 1}])
			assert.isTrue(yield* store.deleteMetrics(Option.some(DateTime.makeUnsafe(EVICTED_POINTS + 5))))
			assert.deepStrictEqual(yield* left, [{oldest: EVICTED_POINTS + 5, points: 6, series: 1}])
			assert.isTrue(yield* store.deleteMetrics(Option.none()))
			assert.deepStrictEqual(yield* left, [{oldest: 0, points: 0, series: 0}])
			assert.isFalse(yield* store.deleteMetrics(Option.none()))
		})
	)
)

// Ingestion over a database the test reads back directly.
const metricLayer = Ingestion.layer.pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)),
	Layer.provide(NodeCrypto.layer)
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

it.layer(metricLayer)(test =>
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
			yield* TestClock.adjust('29 days')
			assert.deepStrictEqual(yield* left, [])
		})
	)
)

it.layer(metricLayer)(test =>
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

it.layer(metricLayer)(test =>
	test.effect(
		'deletes a long pass whole over several batches, so a failure that arrives meanwhile stands on its own',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			const names = Effect.map(sql`SELECT name, spans FROM traces`.values, Array.fromIterable)
			yield* TestClock.adjust('40 days')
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

function gaugeExport(name: string, unit: string, value: number, attributes: readonly Attribute[] = []) {
	return Schema.decodeEffect(MetricsRequest)({
		resourceMetrics: [
			{
				resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
				scopeMetrics: [
					{metrics: [{gauge: {dataPoints: [{asDouble: value, attributes, timeUnixNano: '1000000'}]}, name, unit}]}
				]
			}
		]
	})
}

it.layer(metricLayer)(test =>
	test.effect(
		'joins older label orders and retries without losing the identified definition or points',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const ingestion = yield* Ingestion
			yield* sql`INSERT INTO resources (id, service, runtime) VALUES (1, '@deslop/stash-server', 'unknown')`
			yield* sql`
				INSERT INTO metrics (id, resource, name, unit, kind, monotonic, temporality, attributes, identified)
				VALUES (1, 1, 'active', 'ms', 1, 0, 2, '{"code":200,"method":"GET"}', 0),
					(2, 1, 'active', '1', 1, 0, 2, '{"method":"GET","code":200}', 1)
			`
			yield* sql`
				INSERT INTO metric_points (metric, time, value, bounds, buckets, identified)
				VALUES (1, 1, 1, '[]', '[]', 0), (1, 2, 2, '[]', '[]', 0),
					(2, 2, 3, '[]', '[]', 1), (2, 3, 4, '[]', '[]', 1)
			`
			yield* sql.withTransaction(migrations['0016_metric_labels'])
			const method = {key: 'method', value: {stringValue: 'GET'}}
			const code = {key: 'code', value: {intValue: '200'}}
			for (const attributes of [
				[method, code],
				[code, method]
			]) {
				yield* ingestion.ingestMetrics(yield* gaugeExport('active', 'ms', 5, attributes), 'anonymous')
			}
			assert.deepStrictEqual(yield* sql`SELECT unit FROM metrics`, [{unit: '1'}])
			assert.deepStrictEqual(yield* sql`SELECT time, value FROM metric_points ORDER BY time`, [
				{time: 1, value: 1},
				{time: 2, value: 3},
				{time: 3, value: 4}
			])
		})
	)
)

it.layer(metricLayer)(test =>
	test.effect(
		'keeps an identified definition and point over an anonymous one in either order, retries once and kinds apart',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			yield* ingestion.ingestMetrics(yield* gaugeExport('first.anonymous', 'ms', 1), 'anonymous')
			yield* ingestion.ingestMetrics(yield* gaugeExport('first.anonymous', '1', 2), 'identified')
			yield* ingestion.ingestMetrics(yield* gaugeExport('first.identified', '1', 2), 'identified')
			yield* ingestion.ingestMetrics(yield* gaugeExport('first.identified', 'ms', 1), 'anonymous')
			yield* ingestion.ingestMetrics(yield* gaugeExport('first.identified', '1', 3), 'identified')
			yield* ingestion.ingestMetrics(
				yield* Schema.decodeEffect(MetricsRequest)({
					resourceMetrics: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
							scopeMetrics: [
								{
									metrics: [
										{
											name: 'first.identified',
											sum: {
												aggregationTemporality: 2,
												dataPoints: [{asInt: '5', timeUnixNano: '1000000'}],
												isMonotonic: true
											}
										}
									]
								}
							]
						}
					]
				}),
				'anonymous'
			)
			assert.deepStrictEqual(
				yield* sql`
					SELECT metrics.name, metrics.kind, metrics.unit, metrics.identified AS series, point.value, point.identified AS point
					FROM metrics JOIN metric_points AS point ON point.metric = metrics.id ORDER BY metrics.name, metrics.kind
				`,
				[
					{kind: 1, name: 'first.anonymous', point: 1, series: 1, unit: '1', value: 2},
					{kind: 0, name: 'first.identified', point: 0, series: 0, unit: '', value: 5},
					{kind: 1, name: 'first.identified', point: 1, series: 1, unit: '1', value: 2}
				]
			)
		})
	)
)

it.layer(metricLayer)(test =>
	test.effect(
		'answers a malformed metric point as rejected and stores its valid sibling',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			const point = {timeUnixNano: '1000000'}
			const rejected = yield* ingestion.ingestMetrics(
				yield* Schema.decodeEffect(MetricsRequest)({
					resourceMetrics: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
							scopeMetrics: [
								{
									metrics: [
										{gauge: {dataPoints: [{...point, asDouble: 'missing'}]}, name: 'invalid.sample'},
										{gauge: {dataPoints: [{...point, asInt: '0'}]}, name: 'valid.sample'}
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			assert.deepStrictEqual(rejected, {malformed: 1})
			assert.deepStrictEqual(
				yield* sql`SELECT metrics.name, point.value FROM metrics JOIN metric_points AS point ON point.metric = metrics.id`,
				[{name: 'valid.sample', value: 0}]
			)
		})
	)
)
