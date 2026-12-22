import {NodeCrypto} from '@effect/platform-node'
import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Duration,
	Effect,
	Layer,
	Number,
	Option,
	Predicate,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {AppName} from '@deslop/runtime/shared/activity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {RouteQuery, ServiceName, SpanId, SpanLocator, TraceId, ourService} from './contract.ts'
import type {LogCursor} from './contract.ts'
import {routeIncidents, scopeNotices} from './notifications.ts'
import {Telemetry} from './server.ts'

import {LogsRequest, TracesRequest} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'

// Each test builds its own database, so no case sees another's rows or clock.
const database = Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer)
const layer = Ingestion.layer.pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provideMerge(database),
	Layer.provide(NodeCrypto.layer)
)

function everyOperation(range: TimeFrame) {
	return Effect.map(
		Telemetry.use(reads => reads.readOperations(range, groups => ({items: groups, last: Option.none()}))),
		Struct.get('apps')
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
			const timeline = yield* telemetry.readTimeline(id)
			const failure = SpanLocator.make({spanId: SpanId.make(failed), traceId: id})
			assert.deepStrictEqual(timeline.tree.failure, Option.some(failure))
			assert.deepStrictEqual(Array.map(timeline.tree.spans, Struct.get('name')), ['root', 'failed', 'linked', 'child'])
			assert.deepStrictEqual(
				Option.getOrThrow(Array.findFirst(timeline.tree.spans, span => span.name === 'linked')).parent,
				Option.some(failure)
			)

			const selected = SpanLocator.make({spanId: SpanId.make(root), traceId: linked})
			const attrs = yield* telemetry.readAttributes(timeline.ids, selected)
			assert.strictEqual(Option.getOrThrow(attrs).attributes['db.query.text'], 'SELECT 42')
			function readLogs(traceId: TraceId, cursor: Option.Option<LogCursor>) {
				return telemetry.readLogs(
					timeline.ids,
					Option.some(SpanLocator.make({spanId: selected.spanId, traceId})),
					cursor,
					20
				)
			}
			const logs = yield* readLogs(linked, Option.none())
			assert.lengthOf(logs.logs, 20)
			const tail = yield* readLogs(linked, logs.next)
			assert.lengthOf(tail.logs, 1)
			assert.isFalse(Array.some(logs.logs, log => log.id === tail.logs[0]?.id))
			assert.deepStrictEqual(tail.next, Option.none())
			const local = yield* readLogs(id, Option.none())
			assert.deepStrictEqual(Array.map(local.logs, Struct.get('message')), ['root log'])
			const combined = yield* telemetry.readLogs(timeline.ids, Option.none(), Option.none(), 30)
			assert.lengthOf(combined.logs, 22)
			const logsOnly = yield* telemetry.readTimeline(logOnly)
			assert.strictEqual(DateTime.toEpochMillis(logsOnly.tree.start), 0.5)
			assert.deepStrictEqual(logsOnly.tree.spans, [])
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
			const [operation] = Array.flatMap(yield* everyOperation('24h'), Struct.get('operations'))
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

function run(index: number, name: string, status: number) {
	return {
		endTimeUnixNano: '3000000',
		name,
		spanId: '1111111111111111',
		startTimeUnixNano: `${index * 1_000_000}`,
		status: {code: status},
		traceId: String.padStart(Number.increment(index).toString(16), 32, '0')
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
			assert.deepStrictEqual(Array.map(activity.apps, Struct.get('name')), ['deploy'])
			assert.deepStrictEqual(
				pipe(
					activity.apps,
					Array.flatMap(Struct.get('slots')),
					Array.map(slot => [slot.at, slot.runs, slot.failures])
				),
				[[0, 12, 2]]
			)
			// The operations that failed come first however busy the healthy ones are.
			assert.deepStrictEqual(Array.map(activity.operations, Struct.get('name')), ['run', 'rare', 'busy', 'quiet'])
			assert.deepStrictEqual(
				pipe(
					activity.operations,
					Array.flatMap(Struct.get('slots')),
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

it.layer(layer)(test =>
	test.effect(
		'moves a retained operation between senders when the root changes, and removes an unrouted correction',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const send = Effect.fnUntraced(function* (service: string, name: string, status: number) {
				yield* ingestion.ingestTraces(
					yield* Schema.decodeEffect(TracesRequest)({
						resourceSpans: [
							{
								resource: {attributes: [{key: 'service.name', value: {stringValue: service}}]},
								scopeSpans: [{spans: [run(1, name, status)]}]
							}
						]
					}),
					'identified'
				)
				return Array.map(yield* everyOperation('24h'), Struct.get('name'))
			})
			assert.deepStrictEqual(yield* send('deploy-server', 'run', 2), ['deploy'])
			assert.deepStrictEqual(yield* send('stash-server', 'corrected', 0), ['stash'])
			assert.deepStrictEqual(yield* send('stash-server', 'GET (no route)', 0), [])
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
	routeIncidents,
	Effect.map(scopeNotices),
	Effect.map(notices => Array.map(notices, notice => [notice.id, notice.level, notice.title, notice.replaces]))
)

it.layer(layer)(test =>
	test.effect(
		'opens a failing route on three failures across two minutes, a slow one on three slow minutes, keeps it open while the chain does, recovers it after ten quiet minutes and lets a later lone minute start afresh',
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
			assert.deepStrictEqual(yield* noticesNow, [
				[failing, 'active', 'Stash: Read', false],
				['slow:@deslop/stash-server:unknown:Read', 'passive', 'Stash is slow', false]
			])
			const [route] = yield* routeIncidents
			const [notice] = scopeNotices(Predicate.isUndefined(route) ? [] : [route])
			// The newest failing run, its failing span open.
			assert.strictEqual(notice?.body, '9 of 9 runs of Read failed this hour')
			assert.deepStrictEqual(
				notice?.path,
				Option.some(
					'/?app=stash&operation=Read&side=server&trace=00000000000000000000000000000031&span=00000000000000000000000000000031:1111111111111111'
				)
			)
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
		'keeps an incident longer than a day under one id, across midnight too',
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
			assert.deepStrictEqual(now, [['failing:@deslop/stash-server:unknown:Long:0', 'active', 'Stash: Long', false]])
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
		'never opens a route whose failures chain on but never meet the rule',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(60 * 60_000)
			yield* failuresAt('Drips', [40 * 60_000, 49 * 60_000, 58 * 60_000])
			assert.deepStrictEqual(yield* noticesNow, [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'gives a new incident of a route its own id, so neither the last cooldown nor its Mute holds it back',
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

it.layer(layer)(test => {
	test.effect(
		'draws every app that ran in its slots, and each route’s own under the same numbers',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			function sender(service: string, spans: readonly ReturnType<typeof minuteRun>[]) {
				return {resource: {attributes: [{key: 'service.name', value: {stringValue: service}}]}, scopeSpans: [{spans}]}
			}
			yield* TestClock.setTime(45 * 60_000)
			yield* ingestion.ingestTraces(
				yield* Schema.decodeEffect(TracesRequest)({
					resourceSpans: [
						sender('@deslop/deploy-server', [
							minuteRun(1, 'deploy', 0, 1),
							minuteRun(2, 'deploy', 2, 2),
							minuteRun(3, 'deploy', 2, 3),
							minuteRun(4, 'build', 2, 4),
							minuteRun(30, 'deploy', 2, 5)
						]),
						sender('@deslop/stash-server', [minuteRun(40, 'read', 0, 6)])
					]
				}),
				'identified'
			)
			const hour = Option.getOrThrow(yield* Stream.runHead(telemetry.watchHistory('1h')))
			assert.deepStrictEqual([hour.first, hour.slot], [45 - 59, 60_000])
			assert.deepStrictEqual(
				Array.map(hour.apps, app => [app.name, Array.map(app.slots, Struct.pick(['at', 'runs', 'failures']))]),
				[
					[
						'deploy',
						[
							{at: 1, failures: 0, runs: 1},
							{at: 2, failures: 1, runs: 1},
							{at: 3, failures: 1, runs: 1},
							{at: 4, failures: 1, runs: 1},
							{at: 30, failures: 1, runs: 1}
						]
					],
					['stash', [{at: 40, failures: 0, runs: 1}]]
				]
			)
			// A day reads the same runs in 24-minute slots: minutes 30 and 40 fall in the second.
			const day = Option.getOrThrow(yield* Stream.runHead(telemetry.watchHistory('24h')))
			assert.deepStrictEqual(
				[day.slot, Array.map(day.apps, app => [app.name, Array.map(app.slots, Struct.pick(['at', 'runs']))])],
				[
					24 * 60_000,
					[
						[
							'deploy',
							[
								{at: 0, runs: 4},
								{at: 1, runs: 1}
							]
						],
						['stash', [{at: 1, runs: 1}]]
					]
				]
			)
			const deployed = yield* Effect.map(
				Telemetry.use(reads =>
					Stream.runHead(
						reads.watchRoute(
							RouteQuery.make({app: AppName.make('deploy'), name: 'deploy', range: '1h', runtime: 'server'})
						)
					)
				),
				Option.getOrThrow
			)
			assert.deepStrictEqual(
				[deployed.first, Array.map(deployed.slots, slot => [slot.at, slot.failed])],
				[
					hour.first,
					[
						[1, false],
						[2, true],
						[3, true],
						[30, true]
					]
				]
			)
		})
	)
})

it.layer(layer)(test =>
	test.effect(
		'uses earlier passing runs of the same operation and reads health from the full outcome sequence',
		Effect.fnUntraced(function* () {
			const ingestion = yield* Ingestion
			const telemetry = yield* Telemetry
			yield* TestClock.setTime(120 * 60_000)
			const earlier = Array.makeBy(5, index => minuteRun(Number.increment(index), 'slow', 0, Number.increment(index)))
			const blocked = Array.makeBy(5, index => minuteRun(Number.increment(index), 'sparse', 2, index + 10))
			const spans = [
				...earlier,
				...blocked,
				...Array.makeBy(4, index => minuteRun(index + 9, 'sparse', 0, index + 20)),
				{...minuteRun(90, 'slow', 0, 30), endTimeUnixNano: '5430000000000'},
				{...minuteRun(90, 'sparse', 0, 31), endTimeUnixNano: '5430000000000'},
				minuteRun(91, 'flaky', 2, 32),
				minuteRun(92, 'flaky', 0, 33),
				minuteRun(93, 'flaky', 2, 34),
				minuteRun(94, 'flaky', 0, 35),
				minuteRun(95, 'restarted', 2, 36),
				minuteRun(96, 'restarted', 0, 37),
				minuteRun(97, 'broken', 2, 38)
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
			const overview = Option.getOrThrow(yield* Stream.runHead(telemetry.watch('1h')))
			assert.deepStrictEqual(
				Array.map(overview.apps[0]?.operations ?? [], op => [
					op.name,
					op.state,
					Option.getOrUndefined(Option.map(op.usualMs, Duration.toMillis))
				]),
				[
					['broken', 'failing', undefined],
					['flaky', 'partial', undefined],
					['slow', 'slow', 10_000],
					['restarted', 'recovered', undefined],
					['sparse', 'healthy', undefined]
				]
			)
		})
	)
)
