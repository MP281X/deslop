import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Layer, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {inZone} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'

import {SpanId, SpanLocator, TraceId} from './contract.ts'
import {scopeNotices} from './notifications.ts'
import {Telemetry} from './server.ts'

import {LogsWire, TracesWire} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'

const MINUTE = 60_000

// Each test builds its own database, so no case sees another's rows or clock.
const database = Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)
const layer = Ingestion.layer.pipe(Layer.provideMerge(Telemetry.layer), Layer.provideMerge(database))

function everyOperation(range: Range) {
	return Effect.map(
		Telemetry.use(reads =>
			reads.readOperations({release: Option.none(), since: range, streams: false}, groups => ({
				items: groups,
				nextOffset: Option.none()
			}))
		),
		Struct.get('operations')
	)
}

it.layer(layer)(test =>
	test.effect(
		'keeps linked spans with the same id distinct in the tree and selected log pages',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			const id = TraceId.make('11111111111111111111111111111111')
			const linked = TraceId.make('22222222222222222222222222222222')
			const logOnly = TraceId.make('33333333333333333333333333333333')
			const root = '1111111111111111'
			const failed = '2222222222222222'
			const resource = {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]}
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesWire)({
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
				yield* Schema.decodeEffect(LogsWire)({
					resourceLogs: [
						{
							resource,
							scopeLogs: [
								{
									logRecords: [
										...Array.map(Array.range(1, 21), number => ({
											body: {stringValue: `linked log ${number}`},
											severityNumber: 9,
											spanId: root,
											timeUnixNano: '3000000',
											traceId: linked
										})),
										{
											body: {stringValue: 'root log'},
											severityNumber: 9,
											spanId: root,
											timeUnixNano: '3000000',
											traceId: id
										},
										{body: {stringValue: 'later log'}, severityNumber: 9, timeUnixNano: '1000000', traceId: logOnly},
										{body: {stringValue: 'first log'}, severityNumber: 9, timeUnixNano: '500000', traceId: logOnly}
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			const timeline = yield* telemetry.readTimeline(id)
			const failure = SpanLocator.make({spanId: SpanId.make(failed), traceId: id})
			assert.deepStrictEqual(timeline.failure, Option.some(failure))
			assert.deepStrictEqual(Array.map(timeline.spans, Struct.get('name')), ['root', 'failed', 'linked', 'child'])
			assert.deepStrictEqual(
				Option.getOrThrow(Array.findFirst(timeline.spans, span => span.name === 'linked')).parent,
				Option.some(failure)
			)

			const selected = SpanLocator.make({spanId: SpanId.make(root), traceId: linked})
			const attrs = yield* telemetry.readAttributes(selected)
			assert.strictEqual(attrs.attributes['db.query.text'], 'SELECT 42')
			const logs = yield* telemetry.readLogs(selected, 20)
			assert.lengthOf(logs.logs, 20)
			assert.isTrue(logs.more)
			const local = yield* telemetry.readLogs(SpanLocator.make({spanId: selected.spanId, traceId: id}), 20)
			assert.deepStrictEqual(Array.map(local.logs, Struct.get('message')), ['root log'])
			assert.isFalse(local.more)
			const logsOnly = yield* telemetry.readTimeline(logOnly)
			assert.strictEqual(DateTime.toEpochMillis(logsOnly.start), 0.5)
			assert.deepStrictEqual(logsOnly.spans, [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'counts merged app operations with nearest-rank latency',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const allSpans = Array.map(Array.range(0, 39), index => ({
				endTimeUnixNano: '40000000',
				name: 'example',
				spanId: '1111111111111111',
				startTimeUnixNano: `${index * 1_000_000}`,
				status: {code: index >= 28 ? 2 : 1},
				traceId: String.padStart(Number.increment(index).toString(16), 32, '0')
			}))
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesWire)({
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
			const [operation] = yield* everyOperation('24h')
			assert.deepStrictEqual(
				Option.map(Option.fromUndefinedOr(operation?.operation), found => [
					found.count,
					found.failures,
					Duration.toMillis(found.p50Ms),
					Duration.toMillis(found.p95Ms)
				]),
				Option.some([40, 12, 20, 38])
			)
		})
	)
)

// A run that starts at a minute and lasts ten seconds.
function minuteRun(minute: number, name: string, status: number, id: number) {
	return {
		endTimeUnixNano: `${minute * 60_000_000_000 + 10_000_000_000}`,
		name,
		spanId: '1111111111111111',
		startTimeUnixNano: `${minute * 60_000_000_000}`,
		status: {code: status},
		traceId: String.padStart(id.toString(16), 32, '0')
	}
}

it.layer(layer)(test =>
	test.effect(
		'keeps what the apps under apps send, and nothing of another program',
		Effect.fnUntraced(function* () {
			const services = ['@deslop/trips-ios', 'gateway-ios', 'stash-server', 'dualos-api', '@deslop/trips-offline-ios']
			yield* (yield* Ingestion).ingestTraces(
				yield* Schema.decodeEffect(TracesWire)({
					resourceSpans: Array.map(services, (service, index) => ({
						resource: {attributes: [{key: 'service.name', value: {stringValue: service}}]},
						scopeSpans: [{spans: [minuteRun(0, 'Read', 0, index)]}]
					}))
				}),
				'identified'
			)
			assert.deepStrictEqual(
				Array.map(yield* everyOperation('1h'), found => found.operation.app),
				['gateway', 'stash', 'trips']
			)
		})
	)
)

function exported(spans: readonly unknown[], service = '@deslop/stash-server', version = '0.1.1', runtime = 'unknown') {
	return {
		resource: {
			attributes: [
				{key: 'service.name', value: {stringValue: service}},
				{key: 'service.version', value: {stringValue: version}},
				{key: 'scope.runtime', value: {stringValue: runtime}}
			]
		},
		scopeSpans: [{spans}]
	}
}

function slowFailures(minute: number, offset: number) {
	const spans = Array.map(Array.range(1, 3), index => minuteRun(minute, 'Read', 2, offset + index))
	return Schema.decodeUnknownEffect(TracesWire)({resourceSpans: [exported(spans)]})
}

const incidents = Telemetry.use(Struct.get('incidents'))

const notices = Effect.zipWith(incidents, DateTime.now, scopeNotices)

// What each route's notices say, by id, level and title.
const noticesNow = Effect.map(
	notices,
	Array.map(notice => [notice.id, notice.level, notice.title, notice.replaces])
)

it.layer(layer)(test =>
	test.effect(
		'opens a failing route on three failures half a minute apart, keeps it open while the chain does, takes nothing back for quiet alone and lets a later lone minute start afresh',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const failing = 'failing:@deslop/stash-server:unknown:Read'
			yield* TestClock.setTime(180_000)
			yield* ingestion.ingestTraces(yield* slowFailures(0, 0), 'identified')
			yield* ingestion.ingestTraces(yield* slowFailures(1, 10), 'anonymous')
			assert.deepStrictEqual(yield* noticesNow, [])
			yield* ingestion.ingestTraces(yield* slowFailures(1, 20), 'identified')
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', false]])
			yield* ingestion.ingestTraces(yield* slowFailures(2, 30), 'identified')
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', false]])
			const [notice] = yield* notices
			// It opens the tile of its app.
			assert.strictEqual(notice?.body, `9 runs of Read failed since ${inZone(DateTime.makeUnsafe(0), 'minute')}`)
			assert.deepStrictEqual(notice?.path, Option.some('/?tile=stash'))
			// Past the rule's own ten minutes only the chain keeps it open: the last failure ended at minute 2 and some seconds.
			yield* TestClock.setTime(12 * 60_000)
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', false]])
			yield* TestClock.setTime(12 * 60_000 + 30_000)
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', true]])
			// Failures in one minute after the quiet ten minutes start afresh, and one minute is not yet an incident.
			yield* ingestion.ingestTraces(yield* slowFailures(14, 50), 'identified')
			yield* TestClock.adjust('3 minutes')
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', true]])
		})
	)
)

// Failed runs of one route of Stash, each starting at its millisecond.
const failuresAt = Effect.fnUntraced(function* (name: string, starts: readonly number[]) {
	const spans = Array.map(starts, (start, index) => ({
		endTimeUnixNano: `${(start + 1000) * 1_000_000}`,
		name,
		spanId: '1111111111111111',
		startTimeUnixNano: `${start * 1_000_000}`,
		status: {code: 2},
		traceId: String.padStart(`${name.length}${index}${start}`, 32, '0')
	}))
	yield* (yield* Ingestion).ingestTraces(
		yield* Schema.decodeUnknownEffect(TracesWire)({resourceSpans: [exported(spans)]}),
		'identified'
	)
})

it.layer(layer)(test =>
	test.effect(
		'ends a chain at a gap of exactly ten minutes and carries it on at one millisecond less',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(20 * 60_000)
			yield* failuresAt('Carried', [0, 30_000, 60_000, 60_000 + 599_999])
			yield* failuresAt('Ended', [0, 30_000, 60_000, 60_000 + 600_000])
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Carried', 'active', 'Stash: Carried', false],
				['failing:@deslop/stash-server:unknown:Ended', 'active', 'Stash: Ended', true]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'lists every incident of the last week, one of a route quiet since included, and leaves out a lone burst',
		Effect.fnUntraced(function* () {
			const hour = 60 * 60_000
			yield* TestClock.setTime(30 * hour)
			yield* failuresAt(
				'Often',
				Array.flatMap([2, 10, 20], at => [at * hour - 60_000, at * hour - 30_000, at * hour + 30_000])
			)
			yield* failuresAt('Burst', [20 * hour, 20 * hour + 10_000, 20 * hour + 20_000])
			assert.deepStrictEqual(
				Array.map(yield* incidents, found => [
					found.name,
					// A run fails as it ends, a second after it began.
					DateTime.toEpochMillis(found.chainStart) - 1000,
					DateTime.toEpochMillis(found.chainEnd) - 1000,
					found.newest,
					found.open
				]),
				[
					['Often', 20 * hour - 60_000, 20 * hour + 30_000, true, false],
					['Often', 10 * hour - 60_000, 10 * hour + 30_000, false, false],
					['Often', 2 * hour - 60_000, 2 * hour + 30_000, false, false]
				]
			)
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'dates a failure by when it came, not by when what failed began hours before',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(121 * 60_000)
			const spans = Array.map([119, 120, 121], minute => ({
				endTimeUnixNano: `${minute * 60_000_000_000}`,
				name: 'Line',
				spanId: '1111111111111111',
				startTimeUnixNano: '0',
				status: {code: 2},
				traceId: String.padStart(`${minute}`, 32, '0')
			}))
			yield* (yield* Ingestion).ingestTraces(
				yield* Schema.decodeUnknownEffect(TracesWire)({resourceSpans: [exported(spans)]}),
				'identified'
			)
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Line', 'active', 'Stash: Line', false]
			])
		})
	)
)

// One route, whose step runs in the given release of Signal.
const stepsRun = Effect.fnUntraced(function* (
	version: string,
	starts: readonly number[],
	step: {
		readonly denied?: boolean
		readonly failed: boolean
		readonly name: string
		readonly root?: string
		readonly runtime?: string
		readonly unknown?: boolean
	}
) {
	const runs = Array.map(starts, start => ({
		endTimeUnixNano: `${(start + 1000) * 1_000_000}`,
		startTimeUnixNano: `${start * 1_000_000}`,
		status: {code: step.failed ? 2 : 0},
		traceId: String.padStart(`${start}`, 32, '0')
	}))
	const roots = Array.map(runs, run => ({...run, name: 'GET /*', spanId: '1111111111111111'}))
	const children = Array.map(runs, run => ({
		...run,
		attributes: step.denied === true ? [{key: 'http.response.status_code', value: {intValue: 401}}] : [],
		name: step.name,
		parentSpanId: '1111111111111111',
		spanId: '2222222222222222'
	}))
	yield* (yield* Ingestion).ingestTraces(
		yield* Schema.decodeUnknownEffect(TracesWire)({
			resourceSpans: [
				exported(roots, step.root ?? '@deslop/gateway-server', '0.1.42', step.runtime),
				exported(children, '@deslop/signal-server', version)
			]
		}),
		step.unknown === true ? 'anonymous' : 'identified'
	)
})

// Calls to Scope's tools under a caller that sends nothing of its own.
const callsRun = Effect.fnUntraced(function* (version: string, starts: readonly number[], code: number) {
	const spans = Array.map(starts, start => ({
		endTimeUnixNano: `${(start + 100) * 1_000_000}`,
		name: 'POST /mcp',
		parentSpanId: '1111111111111111',
		spanId: '2222222222222222',
		startTimeUnixNano: `${start * 1_000_000}`,
		status: {code},
		traceId: String.padStart(`${start}`, 32, '0')
	}))
	yield* (yield* Ingestion).ingestTraces(
		yield* Schema.decodeUnknownEffect(TracesWire)({
			resourceSpans: [exported(spans, '@deslop/scope-server', version, 'server')]
		}),
		'identified'
	)
})

const states = Effect.map(incidents, Array.map(Struct.pick(['clean', 'needed', 'state'])))

it.layer(layer)(test =>
	test.effect(
		'solves an incident only by enough clean runs of the same step in a newer release than any it failed in',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(600 * MINUTE)
			yield* stepsRun('0.1.1', [MINUTE], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.2', [10 * MINUTE, 11 * MINUTE, 12 * MINUTE], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 3, state: 'failing'}])
			assert.deepStrictEqual((yield* incidents)[0]?.version, Option.some('0.1.2'))
			// An older release first heard of now, another step, another app’s route, and the same from its page.
			yield* stepsRun('0.1.0', [50 * MINUTE], {failed: false, name: 'Pages.list'})
			yield* stepsRun('0.1.0', [55 * MINUTE], {failed: false, name: 'Pages.read', root: '@deslop/trips-server'})
			yield* stepsRun('0.1.0', [60 * MINUTE], {failed: false, name: 'Pages.read', runtime: 'web'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 3, state: 'failing'}])
			// The release it failed in runs clean: it works again, which proves nothing.
			yield* stepsRun('0.1.2', [70 * MINUTE, 71 * MINUTE, 72 * MINUTE], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 3, state: 'unproven'}])
			// A newer one counts, but not what it refused, failed or nobody knows who sent.
			yield* stepsRun('0.1.10', [80 * MINUTE, 81 * MINUTE], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.10', [85 * MINUTE], {denied: true, failed: true, name: 'Pages.read'})
			yield* stepsRun('0.1.10', [90 * MINUTE], {failed: false, name: 'Pages.read', unknown: true})
			assert.deepStrictEqual(yield* states, [{clean: 2, needed: 3, state: 'unproven'}])
			yield* stepsRun('0.1.10', [110 * MINUTE], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 3, needed: 3, state: 'solved'}])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'may be fixed as soon as a newer release runs, and fails again as soon as that one does',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(20 * MINUTE)
			yield* stepsRun('0.1.2', [16 * MINUTE, 17 * MINUTE], {failed: true, name: 'Pages.read'})
			// Three of these five runs fail, so it takes three times five by three clean ones.
			yield* stepsRun('0.1.2', [16.5 * MINUTE, 17.5 * MINUTE], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.2', [18 * MINUTE], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 5, state: 'failing'}])
			yield* stepsRun('0.1.3', [19 * MINUTE], {failed: false, name: 'Pages.list'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 5, state: 'unproven'}])
			yield* stepsRun('0.1.3', [19.5 * MINUTE], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 5, state: 'failing'}])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'takes an alert back in steps: active until quiet, then maybe fixed, then recovered',
		Effect.fnUntraced(function* () {
			const told = Effect.map(
				notices,
				Array.map(notice => [notice.level, notice.title])
			)
			yield* TestClock.setTime(20 * MINUTE)
			yield* stepsRun('0.1.2', [15 * MINUTE, 16 * MINUTE, 17 * MINUTE], {failed: true, name: 'Pages.read'})
			yield* stepsRun('0.1.3', [18 * MINUTE], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* told, [['active', 'Gateway: Pages.read']])
			// Solved this soon it stays the same alert, so failing again needs no new one.
			yield* stepsRun('0.1.3', [19 * MINUTE, 19.5 * MINUTE], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 3, needed: 3, state: 'solved'}])
			assert.deepStrictEqual(yield* told, [['active', 'Gateway: Pages.read']])
			yield* stepsRun('0.1.3', [20 * MINUTE], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* told, [['active', 'Gateway: Pages.read']])
			yield* TestClock.setTime(32 * MINUTE)
			yield* stepsRun('0.1.4', [31 * MINUTE], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* told, [['passive', 'Gateway may be fixed']])
			yield* stepsRun(
				'0.1.4',
				Array.makeBy(6, index => (31 + index / 10) * MINUTE),
				{failed: false, name: 'Pages.read'}
			)
			assert.deepStrictEqual(yield* told, [['passive', 'Gateway recovered']])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'judges the work of our server under a page or an agent nobody knows, by its first step, until a root we know arrives',
		Effect.fnUntraced(function* () {
			const starts = [10 * MINUTE, 11 * MINUTE, 12 * MINUTE]
			const named = Effect.map(incidents, Array.map(Struct.pick(['failures', 'name', 'service', 'state'])))
			yield* TestClock.setTime(13 * MINUTE)
			// The page's own root came from nobody we know.
			yield* stepsRun('0.1.2', starts, {failed: true, name: 'Pages.read', unknown: true})
			assert.deepStrictEqual(yield* named, [])
			const ours = Array.map(starts, start => ({
				endTimeUnixNano: `${(start + 1000) * 1_000_000}`,
				name: 'Pages.read',
				parentSpanId: '1111111111111111',
				spanId: '2222222222222222',
				startTimeUnixNano: `${start * 1_000_000}`,
				status: {code: 2},
				traceId: String.padStart(`${start}`, 32, '0')
			}))
			yield* (yield* Ingestion).ingestTraces(
				yield* Schema.decodeUnknownEffect(TracesWire)({
					resourceSpans: [exported(ours, '@deslop/signal-server', '0.1.2')]
				}),
				'identified'
			)
			assert.deepStrictEqual(yield* named, [
				{failures: 3, name: 'Pages.read', service: '@deslop/signal-server', state: 'failing'}
			])
			// A guest's word about its own page takes nothing back.
			yield* (yield* Ingestion).ingestTraces(
				yield* Schema.decodeUnknownEffect(TracesWire)({
					resourceSpans: [
						exported(
							Array.map(ours, span => ({
								...Struct.omit(span, ['parentSpanId']),
								name: 'Guest',
								spanId: '3333333333333333'
							})),
							'@deslop/signal-client'
						)
					]
				}),
				'anonymous'
			)
			assert.lengthOf(yield* named, 1)
			yield* stepsRun('0.1.2', starts, {failed: true, name: 'Pages.read'})
			// Then it is told of under its real route alone.
			assert.deepStrictEqual(yield* named, [
				{failures: 3, name: 'GET /*', service: '@deslop/gateway-server', state: 'failing'}
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps the quiet runs that prove a failed step works, though their caller never sends its own',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(20 * MINUTE)
			yield* callsRun('0.1.1', [10 * MINUTE, 11 * MINUTE, 12 * MINUTE], 2)
			yield* callsRun('0.1.2', [13 * MINUTE, 14 * MINUTE, 15 * MINUTE], 0)
			assert.deepStrictEqual(yield* states, [{clean: 3, needed: 3, state: 'solved'}])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'counts the clean runs of a newer release though they came first, and only those since the step last failed',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(20 * MINUTE)
			yield* stepsRun('0.1.10', [13 * MINUTE, 14 * MINUTE, 15 * MINUTE], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.2', [10 * MINUTE, 11 * MINUTE, 12 * MINUTE], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 3, needed: 3, state: 'solved'}])
			// Nobody is told of what was over before Scope heard of it.
			assert.deepStrictEqual(Array.map(yield* notices, Struct.get('replaces')), [true])
			// The older release still runs somewhere.
			yield* stepsRun('0.1.2', [16 * MINUTE], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 0, needed: 3, state: 'failing'}])
			yield* stepsRun('0.1.10', [17 * MINUTE, 18 * MINUTE, 19 * MINUTE], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* states, [{clean: 3, needed: 3, state: 'solved'}])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'tells of the steps that stand worst alone, by the newest of their failures',
		Effect.fnUntraced(function* () {
			const told = Effect.map(incidents, Array.map(Struct.pick(['failedAt', 'failures', 'failingSpan'])))
			yield* TestClock.setTime(13 * MINUTE)
			yield* stepsRun('0.1.1', [10 * MINUTE, 11 * MINUTE], {failed: true, name: 'Pages.read'})
			yield* stepsRun('0.1.1', [12 * MINUTE], {failed: true, name: 'Pages.list'})
			assert.deepStrictEqual(yield* told, [
				{failedAt: DateTime.makeUnsafe(12 * MINUTE + 1000), failingSpan: 'Pages.list', failures: 3}
			])
			yield* TestClock.setTime(60 * MINUTE)
			yield* stepsRun('0.1.2', [30 * MINUTE, 31 * MINUTE, 32 * MINUTE], {failed: false, name: 'Pages.list'})
			assert.deepStrictEqual(yield* told, [
				{failedAt: DateTime.makeUnsafe(11 * MINUTE + 1000), failingSpan: 'Pages.read', failures: 2}
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps an incident longer than a day under one id, across midnight too, from its first failure',
		Effect.fnUntraced(function* () {
			const minute = 60_000
			const opened = 23 * 60 * minute + 55 * minute
			const day = 24 * 60 * minute
			yield* TestClock.setTime(opened + day + 60 * minute)
			// A failure every three minutes for a day and an hour, from five minutes to midnight.
			yield* failuresAt(
				'Long',
				Array.makeBy(500, index => opened + index * 3 * minute)
			)
			const now = yield* noticesNow
			assert.deepStrictEqual(now, [['failing:@deslop/stash-server:unknown:Long', 'active', 'Stash: Long', false]])
			// Its first failures leave the read, before and after the day changes.
			for (const later of [1, 4, 8, 64]) {
				yield* TestClock.setTime(opened + day + later * minute)
				assert.deepStrictEqual(yield* noticesNow, now)
			}
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps an incident open for as long as failures follow each other, though they thin out',
		Effect.fnUntraced(function* () {
			const minute = 60_000
			const last = 170 * 9 * minute
			// Three failures in as many minutes, then one every nine for more than a day.
			yield* TestClock.setTime(last + 2 * minute)
			yield* failuresAt('Thin', [
				0,
				minute,
				2 * minute,
				...Array.makeBy(170, index => Number.increment(index) * 9 * minute)
			])
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Thin', 'active', 'Stash: Thin', false]
			])
			// Days without a run are no sign it works, and one failure of its own, a day ago, is no incident.
			yield* TestClock.setTime(3 * 24 * 60 * minute)
			yield* failuresAt('Lone', [2 * 24 * 60 * minute + 5 * minute])
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Thin', 'active', 'Stash: Thin', true]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'knows an incident past a week by its route alone, as its first failure expires',
		Effect.fnUntraced(function* () {
			const minute = 60_000
			const opened = 24 * 60 * minute
			// Eight days, a failure every four minutes.
			yield* TestClock.setTime(opened + 8 * 24 * 60 * minute)
			yield* failuresAt(
				'Endless',
				Array.makeBy(2880, index => opened + index * 4 * minute)
			)
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Endless', 'active', 'Stash: Endless', false]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'never opens a route whose failures chain on but never meet the rule, for however long',
		Effect.fnUntraced(function* () {
			const nine = 9 * 60_000
			yield* TestClock.setTime(171 * nine)
			yield* failuresAt(
				'Drips',
				Array.makeBy(171, index => index * nine)
			)
			assert.deepStrictEqual(yield* noticesNow, [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'gives a new incident of a route its own id, so the last cooldown does not hold it back',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(12 * 60_000)
			yield* failuresAt('Read', [0, 30_000, 60_000])
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Read', 'active', 'Stash: Read', true]
			])
			yield* TestClock.setTime(22 * 60_000)
			yield* failuresAt('Read', [20 * 60_000, 20 * 60_000 + 30_000, 21 * 60_000])
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Read', 'active', 'Stash: Read', false]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps a quiet route quiet through scattered failures that never link back to its incident',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			yield* TestClock.setTime(70 * 60_000)
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesWire)({
					resourceSpans: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
							scopeSpans: [
								{
									spans: [
										minuteRun(20, 'Read', 2, 1),
										minuteRun(21, 'Read', 2, 2),
										minuteRun(22, 'Read', 2, 3),
										minuteRun(55, 'Read', 2, 4),
										minuteRun(64, 'Read', 2, 5)
									]
								}
							]
						}
					]
				}),
				'identified'
			)
			// Nine minutes apart, the two late failures chain to each other but not to the incident 33 minutes earlier, which stays quiet.
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Read', 'active', 'Stash: Read', true]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'uses earlier passing runs of the same operation',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			yield* TestClock.setTime(120 * 60_000)
			const earlier = Array.makeBy(5, index => minuteRun(Number.increment(index), 'slow', 0, Number.increment(index)))
			const blocked = Array.makeBy(5, index => minuteRun(Number.increment(index), 'sparse', 2, index + 10))
			const spans = [
				...earlier,
				...blocked,
				...Array.makeBy(4, index => minuteRun(index + 9, 'sparse', 0, index + 20)),
				{...minuteRun(90, 'slow', 0, 30), endTimeUnixNano: '5430000000000'},
				{...minuteRun(90, 'sparse', 0, 31), endTimeUnixNano: '5430000000000'}
			]
			yield* ingestion.ingestTraces(
				yield* Schema.decodeUnknownEffect(TracesWire)({resourceSpans: [exported(spans)]}),
				'identified'
			)
			assert.deepStrictEqual(
				pipe(
					yield* everyOperation('1h'),
					Array.map(Struct.get('operation')),
					Array.map(row => [row.name, Option.getOrUndefined(Option.map(row.usualMs, Duration.toMillis))])
				),
				[
					['slow', 10_000],
					['sparse', undefined]
				]
			)
		})
	)
)
