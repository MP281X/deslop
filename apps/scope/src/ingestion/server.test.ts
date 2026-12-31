import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Effect, Layer, Option, Schema, String, Struct} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {TracesWire} from './contract.ts'
import {Ingestion} from './server.ts'
import {REMOVED_SPANS, ingestionStore} from './storage.ts'

import {FindTracesParams} from '#search/contract.ts'
import {Search} from '#search/server.ts'
import {SpanId, SpanLocator, TraceId} from '#telemetry/contract.ts'
import {Telemetry} from '#telemetry/server.ts'

// Receipt is the test clock's first hour; a day ahead is a clock far past the minute allowed.
const FAST_NS = 86_400_000_000_000n
const OWN_ID = '0000000000000001'

const TRACES = Schema.decodeSync(TracesWire)({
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

// The test clock starts at zero and stands for the present: a far jump forward runs every hourly pass between, one back runs none.
function daysAgo(days: number) {
	return TestClock.setTime(-Duration.toMillis(Duration.days(days)))
}

function serverExport(service: string, spans: readonly unknown[]) {
	return Schema.decodeUnknownEffect(TracesWire)({
		resourceSpans: [
			{resource: {attributes: [{key: 'service.name', value: {stringValue: service}}]}, scopeSpans: [{spans}]}
		]
	})
}

function failedRun(id: TraceId, spanId: string) {
	return serverExport('@deslop/gateway-server', [
		{endTimeUnixNano: '10000000', name: 'run', spanId, startTimeUnixNano: '0', status: {code: 2}, traceId: id}
	])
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
			// Until the root arrives, the squares and the operations both wait a minute.
			const runs = telemetry.week.pipe(
				Effect.map(Struct.get('runs')),
				Effect.map(Array.filter(row => row.app === 'gateway'))
			)
			assert.lengthOf(yield* runs, 0)
			yield* TestClock.adjust('61 seconds')
			assert.lengthOf(yield* runs, 1)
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
			assert.deepStrictEqual(Array.map((yield* telemetry.readTimeline(id)).spans, Struct.get('traceId')), [ID, id, id])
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
			assert.lengthOf((yield* telemetry.readTimeline(ID)).spans, 1)
			assert.strictEqual(
				(yield* telemetry.readAttributes(SpanLocator.make({spanId: SpanId.make('1111111111111111'), traceId: ID})))
					.attributes['db.query.text'],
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
			// The newest trace keeps its number from being given again, so it stays.
			yield* ingestion.ingestTraces(
				yield* failedRun(TraceId.make('fffffffffffffffffffffffffffffff9'), OWN_ID),
				'identified'
			)
			yield* TestClock.adjust('11 hours')
			assert.lengthOf((yield* telemetry.readTimeline(ID)).spans, 1)
			yield* TestClock.adjust('2 hours')
			assert.strictEqual((yield* Effect.flip(telemetry.readTimeline(ID)))._tag, 'TelemetryError')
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
			const last = {...under, endTimeUnixNano: '1202000000000', parentSpanId: stream.spanId, traceId: call}
			yield* ingestion.ingestTraces(
				yield* serverExport('stash-ios', [root, read, stream, inside, under, last]),
				'identified'
			)
			for (const id of [screen, call]) {
				const tree = yield* telemetry.readTimeline(id)
				assert.strictEqual(Duration.toMillis(tree.duration), id === screen ? 400 : 1_202_000)
				assert.deepStrictEqual(
					Array.map(tree.spans, span => [span.name, span.depth]),
					[
						['Screen', 0],
						['Read', 1],
						['notes.watch', 2],
						['Notes.read', 3],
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
				yield* serverExport('@deslop/deploy-ios', [
					{
						endTimeUnixNano: '1050000000',
						name: 'early',
						parentSpanId: '1111111111111111',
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
			yield* TestClock.adjust('3605 seconds')
			const found = yield* search.findTraces(yield* Schema.decodeEffect(FindTracesParams)({span: 'early'}))
			assert.deepStrictEqual(
				Array.map(found.traces, trace => [trace.route, Duration.toMillis(trace.ms)]),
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
			const names = Effect.map(telemetry.readTimeline(id), trace => Array.map(trace.spans, Struct.get('name')))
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
			assert.deepStrictEqual(Array.map((yield* telemetry.readTimeline(other)).spans, Struct.get('name')), ['real'])
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/gateway-server', [{...anonymous, name: 'forged'}]),
				'anonymous'
			)
			assert.deepStrictEqual(Array.map((yield* telemetry.readTimeline(other)).spans, Struct.get('name')), ['real'])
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
			assert.deepStrictEqual(Array.map((yield* telemetry.readTimeline(id)).spans, Struct.get('name')), ['real'])
		})
	)
)

function ns(value: bigint) {
	return `${value}`
}

it.layer(layer)(test =>
	test.effect(
		'dates nothing of a fast clock past its receipt, and keeps its length',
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
			const tree = yield* telemetry.readTimeline(id)
			assert.strictEqual(DateTime.toEpochMillis(tree.start), 3_600_000)
			assert.deepStrictEqual(Array.map(tree.spans, Struct.get('duration')), [Duration.seconds(4)])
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

function query(trace: number, text: string) {
	return spanIn(trace, {attributes: [{key: 'db.query.text', value: {stringValue: text}}], name: 'SELECT'})
}

it.layer(storedLayer)(test =>
	test.effect(
		'gives up what only strangers sent before anything of ours when room runs out',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const store = ingestionStore(yield* SqlClient.SqlClient)
			const telemetry = yield* Telemetry
			const guests = TraceId.make('fffffffffffffffffffffffffffffff1')
			const last = TraceId.make('fffffffffffffffffffffffffffffff3')
			const flood = TraceId.make('fffffffffffffffffffffffffffffff2')
			yield* ingestion.ingestTraces(TRACES, 'identified')
			yield* ingestion.ingestTraces(yield* failedRun(guests, '1111111111111111'), 'anonymous')
			yield* ingestion.ingestTraces(yield* failedRun(guests, '2222222222222222'), 'identified')
			yield* ingestion.ingestTraces(yield* failedRun(flood, '1111111111111111'), 'anonymous')
			assert.isFalse(yield* store.deleteTraces({cutoff: Option.none(), strange: true}))
			yield* ingestion.ingestTraces(yield* failedRun(last, '1111111111111111'), 'anonymous')
			assert.isTrue(yield* store.deleteTraces({cutoff: Option.none(), strange: true}))
			// Nothing else of strangers' may go but the newest, whose number must not be given again.
			assert.isFalse(yield* store.deleteTraces({cutoff: Option.none(), strange: true}))
			const left = yield* Effect.forEach([ID, guests, flood, last], id => Effect.option(telemetry.readTimeline(id)), {
				concurrency: 1
			})
			assert.deepStrictEqual(Array.map(left, Option.isSome), [true, true, false, true])
		})
	)
)

it.layer(storedLayer)(test =>
	test.effect(
		'interns only accepted statements and sweeps replacements without losing shared text',
		Effect.fnUntraced(function* () {
			const sql = yield* SqlClient.SqlClient
			const ingestion = yield* Ingestion
			yield* ingestion.ingestTraces(
				yield* serverExport('trips', [query(1, 'shared'), query(2, 'shared'), query(3, 'old')]),
				'identified'
			)
			yield* ingestion.ingestTraces(yield* serverExport('trips', [query(1, 'rejected')]), 'anonymous')
			yield* ingestion.ingestTraces(yield* serverExport('unknown', [query(4, 'unknown')]), 'identified')
			assert.lengthOf(yield* sql`SELECT id FROM statements`, 2)
			yield* ingestion.ingestTraces(yield* serverExport('trips', [query(1, 'new'), query(3, 'new')]), 'identified')
			yield* TestClock.adjust('31 seconds')
			assert.deepStrictEqual(yield* sql`SELECT text FROM statements ORDER BY text`.values, [['new'], ['shared']])
		})
	)
)

it.layer(storedLayer)(test =>
	test.effect(
		'deletes what was received first before what was stored first',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const sql = yield* SqlClient.SqlClient
			// One more than a batch goes through, and the last one stored was received a day before the others.
			yield* daysAgo(30)
			yield* ingestion.ingestTraces(
				yield* serverExport(
					'@deslop/stash-server',
					Array.makeBy(128, run => spanIn(run, {name: 'Push.round'}))
				),
				'identified'
			)
			yield* daysAgo(31)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [spanIn(128, {name: 'Push.first'})]),
				'identified'
			)
			// The newest trace always stays.
			yield* daysAgo(0)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [spanIn(129, {name: 'Push.last'})]),
				'identified'
			)
			// Half a minute after thirty days, as the clean-up starts, the first batch has run and the next one waits.
			yield* TestClock.setTime(0)
			yield* TestClock.adjust('30 seconds')
			assert.deepStrictEqual(yield* sql`SELECT name FROM traces`.values, [['Push.round'], ['Push.last']])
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
			yield* daysAgo(30)
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/stash-server', [
					spanIn(14, {attributes: [{key: 'db.query.text', value: {stringValue: 'SELECT 14'}}], name: 'Push.round'}),
					...Array.makeBy(Number.increment(REMOVED_SPANS), step =>
						spanIn(14, {name: 'step', parentSpanId: OWN_ID, spanId: String.padStart(`${step}`, 16, 'd')})
					),
					spanIn(15, {attributes: [{key: 'rpc.method', value: {stringValue: 'notes.capture'}}], name: 'notes.capture'})
				]),
				'identified'
			)
			// Half a minute after thirty days, as the clean-up starts, the first batch has run and the next one waits.
			yield* TestClock.setTime(0)
			yield* TestClock.adjust('30 seconds')
			assert.lengthOf(yield* sql`SELECT id FROM spans`, 3)
			assert.deepStrictEqual(yield* names, [['notes.capture', 1]])
			yield* ingestion.ingestTraces(
				yield* serverExport('@deslop/trips-server', [
					spanIn(14, {
						attributes: [{key: 'db.query.text', value: {stringValue: 'SELECT 15'}}],
						name: 'late',
						parentSpanId: OWN_ID,
						spanId: '0000000000000002',
						status: {code: 2}
					})
				]),
				'identified'
			)
			yield* TestClock.adjust('1 second')
			assert.lengthOf(yield* sql`SELECT id FROM spans`, 1)
			assert.deepStrictEqual(yield* names, [['late', 1]])
			// Only the sender and the statement of what is left stay with it.
			assert.deepStrictEqual(yield* sql`SELECT service FROM resources`.values, [['@deslop/trips-server']])
			assert.deepStrictEqual(yield* sql`SELECT text FROM statements`.values, [['SELECT 15']])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'never publishes quiet steps between exports, and recovers a warning even after the root',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const search = yield* Search
			const telemetry = yield* Telemetry
			const find = Effect.flatMap(Schema.decodeEffect(FindTracesParams)({}), search.findTraces)
			const root = {
				attributes: [{key: 'server.round', value: {boolValue: true}}],
				endTimeUnixNano: '10000000',
				name: 'Spec.check',
				spanId: OWN_ID,
				startTimeUnixNano: '0',
				traceId: ID
			}
			const child = {...root, attributes: [], name: 'Spec.step', parentSpanId: OWN_ID, spanId: '2222222222222222'}
			const send = Effect.fnUntraced(function* (spans: readonly unknown[]) {
				yield* ingestion.ingestTraces(yield* serverExport('@deslop/stash-server', spans), 'anonymous')
			})
			yield* send([child])
			assert.isEmpty((yield* find).traces)
			yield* send([root])
			assert.isEmpty((yield* find).traces)
			yield* send([
				{
					...child,
					events: [{attributes: [{key: 'effect.logLevel', value: {stringValue: 'WARN'}}], name: 'retried'}],
					spanId: '3333333333333333'
				}
			])
			assert.lengthOf((yield* telemetry.readTimeline(ID)).spans, 3)
			yield* send([{...child, spanId: '4444444444444444'}])
			assert.lengthOf((yield* telemetry.readTimeline(ID)).spans, 4)
		})
	)
)
