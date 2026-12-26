import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Layer, Number, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import type {Range} from '@deslop/components/range'

import {SpanId, SpanLocator, TraceId} from './contract.ts'
import {readIncidents, scopeNotices} from './notifications.ts'
import {Telemetry} from './server.ts'

import {LogsRequest, TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'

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
				})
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
				yield* Schema.decodeEffect(TracesRequest)({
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

const slowFailures = Effect.fnUntraced(function* (minute: number, offset: number) {
	const start = minute * 60_000
	return yield* Schema.decodeEffect(TracesRequest)({
		resourceSpans: [
			{
				resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
				scopeSpans: [
					{
						spans: Array.map(Array.range(1, 3), index => ({
							endTimeUnixNano: `${(start + 2000) * 1_000_000}`,
							name: 'Read',
							spanId: '1111111111111111',
							startTimeUnixNano: `${start * 1_000_000}`,
							status: {code: 2},
							traceId: String.padStart(`${offset + index}`, 32, '0')
						}))
					}
				]
			}
		]
	})
})

// What each route's notices say, by id, level and title.
const noticesNow = pipe(
	readIncidents,
	Effect.map(found => scopeNotices(found.routes)),
	Effect.map(notices => Array.map(notices, notice => [notice.id, notice.level, notice.title, notice.replaces]))
)

it.layer(layer)(test =>
	test.effect(
		'opens a failing route on three failures across two minutes, keeps it open while the chain does, recovers it after ten quiet minutes and lets a later lone minute start afresh',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const failing = 'failing:@deslop/stash-server:unknown:Read:0'
			yield* TestClock.setTime(180_000)
			yield* ingestion.ingestTraces(yield* slowFailures(0, 0), 'identified')
			yield* ingestion.ingestTraces(yield* slowFailures(1, 10), 'anonymous')
			assert.deepStrictEqual(yield* noticesNow, [])
			yield* ingestion.ingestTraces(yield* slowFailures(1, 20), 'identified')
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', false]])
			yield* ingestion.ingestTraces(yield* slowFailures(2, 30), 'identified')
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', false]])
			const [route] = (yield* readIncidents).routes
			const [notice] = scopeNotices(Predicate.isUndefined(route) ? [] : [route])
			// It opens the tile of its app.
			assert.strictEqual(notice?.body, '9 of 9 runs of Read failed this hour')
			assert.deepStrictEqual(notice?.path, Option.some('/?tile=stash'))
			// Past the rule's own ten minutes only the chain keeps it open: the last failure, at minute 2, is nine whole minutes back.
			yield* TestClock.setTime(11 * 60_000 + 59_000)
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'active', 'Stash: Read', false]])
			yield* TestClock.setTime(12 * 60_000)
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'passive', 'Stash recovered', true]])
			// Failures in one minute after the quiet ten minutes start afresh, and one minute is not yet an incident.
			yield* ingestion.ingestTraces(yield* slowFailures(14, 50), 'identified')
			yield* TestClock.adjust('3 minutes')
			assert.deepStrictEqual(yield* noticesNow, [[failing, 'passive', 'Stash recovered', true]])
		})
	)
)

// Failed runs of one route of Stash, each starting at its millisecond.
const failuresAt = Effect.fnUntraced(function* (name: string, starts: readonly number[]) {
	yield* (yield* Ingestion).ingestTraces(
		yield* Schema.decodeEffect(TracesRequest)({
			resourceSpans: [
				{
					resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
					scopeSpans: [
						{
							spans: Array.map(starts, (start, index) => ({
								endTimeUnixNano: `${(start + 1000) * 1_000_000}`,
								name,
								spanId: '1111111111111111',
								startTimeUnixNano: `${start * 1_000_000}`,
								status: {code: 2},
								traceId: String.padStart(`${name.length}${index}${start}`, 32, '0')
							}))
						}
					]
				}
			]
		}),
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
				['failing:@deslop/stash-server:unknown:Carried:0', 'active', 'Stash: Carried', false],
				['failing:@deslop/stash-server:unknown:Ended:0', 'passive', 'Stash recovered', true]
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
			const read = yield* readIncidents
			assert.deepStrictEqual(read.routes, [])
			assert.deepStrictEqual(
				Array.map(read.incidents, found => [
					found.name,
					DateTime.toEpochMillis(found.chainStart),
					DateTime.toEpochMillis(found.chainEnd),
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

// Runs of one route of Signal in a release, each with the one step it took, failed or not.
const stepsRun = Effect.fnUntraced(function* (
	version: string,
	starts: readonly number[],
	step: {
		readonly denied?: boolean
		readonly dropped?: boolean
		readonly failed: boolean
		readonly name: string
		// Another step beside it, which ends the same and comes first.
		readonly sibling?: string
		readonly unknown?: boolean
	}
) {
	yield* (yield* Ingestion).ingestTraces(
		yield* Schema.decodeEffect(TracesRequest)({
			resourceSpans: [
				{
					resource: {
						attributes: [
							{key: 'service.name', value: {stringValue: '@deslop/signal-server'}},
							{key: 'service.version', value: {stringValue: version}}
						]
					},
					scopeSpans: [
						{
							spans: Array.flatMap(starts, start => {
								const shared = {
									endTimeUnixNano: `${(start + 1000) * 1_000_000}`,
									startTimeUnixNano: `${start * 1_000_000}`,
									status: {code: step.failed ? 2 : 0},
									traceId: String.padStart(`${start}`, 32, '0')
								}
								return [
									{
										...shared,
										attributes: step.dropped === true ? [{key: 'quiet.dropped', value: {boolValue: true}}] : [],
										name: 'GET /*',
										spanId: '1111111111111111'
									},
									...Array.map(Array.fromNullishOr(step.sibling), name => ({
										...shared,
										name,
										parentSpanId: '1111111111111111',
										spanId: '3333333333333333'
									})),
									{
										...shared,
										attributes:
											step.denied === true ? [{key: 'http.response.status_code', value: {intValue: 401}}] : [],
										name: step.name,
										parentSpanId: '1111111111111111',
										spanId: '2222222222222222'
									}
								]
							})
						}
					]
				}
			]
		}),
		step.unknown === true ? 'anonymous' : 'identified'
	)
})

it.layer(layer)(test =>
	test.effect(
		'solves an incident only by a release newer than the one it failed in, which ran the same step without failing',
		Effect.fnUntraced(function* () {
			const minute = 60_000
			const solved = Effect.map(readIncidents, read =>
				Array.map(read.incidents, Struct.pick(['failures', 'failingSpan', 'solved']))
			)
			yield* TestClock.setTime(600 * minute)
			yield* stepsRun('0.1.1', [minute], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.2', [10 * minute, 11 * minute, 12 * minute], {failed: true, name: 'Pages.read'})
			const standing = {failingSpan: Option.some('Pages.read'), failures: 3, solved: false}
			assert.deepStrictEqual(yield* solved, [standing])
			// The same release again, an older one first heard of now, another step, a refusal, somebody nobody knows, and a failure.
			yield* stepsRun('0.1.2', [60 * minute], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.0', [70 * minute], {failed: false, name: 'Pages.read'})
			yield* stepsRun('0.1.10', [80 * minute], {failed: false, name: 'Pages.list'})
			yield* stepsRun('0.1.10', [85 * minute], {denied: true, failed: true, name: 'Pages.read'})
			yield* stepsRun('0.1.10', [90 * minute], {failed: false, name: 'Pages.read', unknown: true})
			yield* stepsRun('0.1.10', [100 * minute], {failed: true, name: 'Pages.read'})
			assert.deepStrictEqual(yield* solved, [standing])
			yield* stepsRun('0.1.10', [110 * minute], {failed: false, name: 'Pages.read'})
			assert.deepStrictEqual(yield* solved, [{...standing, solved: true}])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'solves an incident where successes are dropped once a newer release ran for a day without failing there, and no other',
		Effect.fnUntraced(function* () {
			const hour = 60 * 60_000
			const minute = 60_000
			const solved = Effect.map(readIncidents, read => Array.map(read.incidents, Struct.get('solved')))
			yield* TestClock.setTime(100 * hour)
			yield* stepsRun('0.1.2', [hour, hour + minute, hour + 2 * minute], {failed: true, name: 'Pages.read'})
			yield* stepsRun('0.1.10', [2 * hour, 27 * hour], {failed: false, name: 'Pages.list'})
			assert.deepStrictEqual(yield* solved, [false])
			// The day starts over at a failure there, also one another step failed before.
			yield* stepsRun('0.1.10', [28 * hour], {dropped: true, failed: true, name: 'Pages.read', sibling: 'Pages.list'})
			yield* stepsRun('0.1.10', [29 * hour, 52 * hour], {failed: false, name: 'Pages.list'})
			// Neither the release it failed in nor somebody nobody knows makes the day whole.
			yield* stepsRun('0.1.2', [54 * hour], {failed: false, name: 'Pages.list'})
			yield* stepsRun('0.1.10', [55 * hour], {failed: false, name: 'Pages.list', unknown: true})
			assert.deepStrictEqual(yield* solved, [false])
			// Another step failing there does not hold it back.
			yield* stepsRun('0.1.10', [53 * hour], {failed: true, name: 'Pages.list'})
			assert.deepStrictEqual(yield* solved, [true])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'tells once it is quiet of the steps nothing has solved, and of the newest failure before that',
		Effect.fnUntraced(function* () {
			const minute = 60_000
			const told = Effect.map(readIncidents, read =>
				Array.map(read.incidents, Struct.pick(['failedAt', 'failures', 'failingSpan']))
			)
			yield* TestClock.setTime(13 * minute)
			yield* stepsRun('0.1.1', [10 * minute, 11 * minute], {failed: true, name: 'Pages.read'})
			yield* stepsRun('0.1.1', [12 * minute], {failed: true, name: 'Pages.list'})
			assert.deepStrictEqual(yield* told, [
				{failedAt: DateTime.makeUnsafe(12 * minute), failingSpan: Option.some('Pages.list'), failures: 3}
			])
			yield* TestClock.setTime(60 * minute)
			yield* stepsRun('0.1.2', [30 * minute], {failed: false, name: 'Pages.list'})
			assert.deepStrictEqual(yield* told, [
				{failedAt: DateTime.makeUnsafe(11 * minute), failingSpan: Option.some('Pages.read'), failures: 2}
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
			assert.deepStrictEqual(now, [
				[`failing:@deslop/stash-server:unknown:Long:${opened}`, 'active', 'Stash: Long', false]
			])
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
				['failing:@deslop/stash-server:unknown:Thin:0', 'active', 'Stash: Thin', false]
			])
			// One failure of its own, a day ago, is no incident.
			yield* TestClock.setTime(3 * 24 * 60 * minute)
			yield* failuresAt('Lone', [2 * 24 * 60 * minute + 5 * minute])
			assert.deepStrictEqual(yield* noticesNow, [])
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
				['failing:@deslop/stash-server:unknown:Endless:0', 'active', 'Stash: Endless', false]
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
				['failing:@deslop/stash-server:unknown:Read:0', 'passive', 'Stash recovered', true]
			])
			yield* TestClock.setTime(22 * 60_000)
			yield* failuresAt('Read', [20 * 60_000, 20 * 60_000 + 30_000, 21 * 60_000])
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Read:1200000', 'active', 'Stash: Read', false]
			])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'keeps a recovered route quiet through scattered failures that never link back to its incident',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			yield* TestClock.setTime(70 * 60_000)
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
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
			// Nine minutes apart, the two late failures chain to each other but not to the incident 33 minutes earlier, which stays recovered.
			assert.deepStrictEqual(yield* noticesNow, [
				['failing:@deslop/stash-server:unknown:Read:1200000', 'passive', 'Stash recovered', true]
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
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: [
						{
							resource: {attributes: [{key: 'service.name', value: {stringValue: '@deslop/stash-server'}}]},
							scopeSpans: [{spans}]
						}
					]
				}),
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
