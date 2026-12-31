import {SqliteClient} from '@effect/sql-sqlite-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Order,
	Random,
	Record,
	Redacted,
	Schema,
	String,
	Struct,
	SynchronizedRef,
	Tuple,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {Notice, Registered, Step} from '@deslop/runtime/server/notifications'
import type {Receipt} from '@deslop/runtime/server/notifications'
import {ApnsToken} from '@deslop/runtime/shared/apns'

import {migrations} from './migrations.ts'
import {scopeNotices} from './notifications.ts'
import {Telemetry} from './server.ts'

import type {Origin} from '#ingestion/contract.ts'
import {TracesWire} from '#ingestion/contract.ts'
import {Ingestion} from '#ingestion/server.ts'
import {ingestionStore} from '#ingestion/storage.ts'

const MINUTE = 60_000
const DAY = 24 * 60

const layer = Ingestion.layer.pipe(
	Layer.provideMerge(Telemetry.layer),
	Layer.provideMerge(Layer.merge(SqliteClient.layer({filename: ':memory:'}), Reactivity.layer))
)

// One run of Signal's: a route, or a step under one. Every time is in minutes.
const RUN = {
	build: 1,
	ended: 0,
	fails: false,
	id: 0,
	// How long its route took before the step began.
	lead: 0,
	route: 'GET /notes',
	step: Option.none<string>(),
	took: 0.01
}
type Run = typeof RUN

// What one export brings: some spans of one build.
type Export = {readonly build: number; readonly origin: Origin; readonly spans: readonly unknown[]}

function nanos(minute: number) {
	return `${BigInt(Number.round(minute * MINUTE, 0)) * 1_000_000n}`
}

// The step before its route, as it ends first, and beside it another that does just as it does.
function spansOf(run: Run) {
	const began = run.ended - run.took
	const span = {
		endTimeUnixNano: nanos(run.ended),
		name: run.route,
		spanId: '1111111111111111',
		startTimeUnixNano: nanos(began),
		status: {code: run.fails ? 2 : 1},
		traceId: String.padStart(`${run.id}`, 32, '0')
	}
	return Option.match(run.step, {
		onNone: () => [span],
		onSome: name => [
			{...span, name: 'Write', parentSpanId: span.spanId, spanId: '3333333333333333'},
			{...span, name, parentSpanId: span.spanId, spanId: '2222222222222222'},
			{...span, endTimeUnixNano: nanos(run.ended + 0.02), startTimeUnixNano: nanos(began - run.lead)}
		]
	})
}

function exportOf(run: Run) {
	return {build: run.build, origin: 'identified', spans: spansOf(run)} satisfies Export
}

const send = Effect.fnUntraced(function* (sent: Export) {
	yield* (yield* Ingestion).ingestTraces(
		yield* Schema.decodeUnknownEffect(TracesWire)({
			resourceSpans: [
				{
					resource: {
						attributes: [
							{key: 'service.name', value: {stringValue: '@deslop/signal-server'}},
							{key: 'service.version', value: {stringValue: `0.1.${sent.build}`}},
							{key: 'scope.runtime', value: {stringValue: 'server'}}
						]
					},
					scopeSpans: [{spans: sent.spans}]
				}
			]
		}),
		sent.origin
	)
})

const sendRuns = Effect.forEach((run: Run) => send(exportOf(run)), {concurrency: 1, discard: true})

const found = Telemetry.use(Struct.get('incidents'))
const states = Effect.map(
	found,
	Array.map(incident => `${incident.state} ${incident.clean}/${incident.needed}`)
)
const notices = Effect.zipWith(found, DateTime.now, scopeNotices)

function runsOf(route: string, build: number, how: {readonly at: readonly number[]; readonly fails: boolean}) {
	return Array.map(how.at, ended => ({
		...RUN,
		build,
		ended,
		fails: how.fails,
		id: build * 10_000_000 + ended * 100,
		route
	}))
}

// What a phone that looks now, and was told this before, is told anew.
const planned = Effect.fnUntraced(function* (told: Readonly<Record<string, Receipt>>) {
	const device = Registered.make({
		receipts: Record.values(told),
		session: Option.none(),
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat('a', 64)))
	})
	const plan = Registered.plan(device, yield* notices, yield* DateTime.now, {cooldown: '30 minutes'})
	return Tuple.make(
		Array.map(
			plan.steps,
			Step.match({Send: sent => `${sent.notice.level} ${sent.notice.title}`, Withdraw: Function.constant('withdrawn')})
		),
		{...told, ...Record.fromIterableWith(plan.steps, step => [step.receipt.id, step.receipt])}
	)
})

const phone = Effect.map(SynchronizedRef.make<Readonly<Record<string, Receipt>>>({}), held => ({
	held,
	look: SynchronizedRef.modifyEffect(held, planned)
}))

it.layer(layer)(test =>
	test.effect(
		'counts quiet runs held back before the failure they show solved, and tells nobody of it',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(8 * MINUTE)
			yield* sendRuns(runsOf('Server.start', 2, {at: [4], fails: false}))
			yield* sendRuns(runsOf('HeldOpen.line', 2, {at: [5, 6, 7], fails: false}))
			yield* sendRuns(runsOf('HeldOpen.line', 1, {at: [1, 2, 3], fails: true}))
			assert.deepStrictEqual(yield* states, ['solved 3/3'])
			assert.deepStrictEqual(yield* (yield* phone).look, [])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'dates a clean run by its step, though its route began before the last failure',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(8 * MINUTE)
			const read = {...RUN, route: 'GET /*', step: Option.some('Read')}
			yield* sendRuns(Array.map([1, 2, 3], ended => ({...read, ended, fails: true, id: ended})))
			yield* sendRuns(Array.map([4, 5, 6], ended => ({...read, build: 2, ended, id: ended, lead: ended - 2})))
			assert.deepStrictEqual(yield* states, ['solved 3/3'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'hears a newer release at work each time, however little of it is kept',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(8 * MINUTE)
			yield* sendRuns(runsOf('Server.start', 2, {at: [0.5], fails: false}))
			yield* sendRuns(runsOf('GET /notes', 1, {at: [1, 2, 3], fails: true}))
			assert.deepStrictEqual(yield* states, ['failing 0/3'])
			yield* sendRuns(runsOf('Server.start', 2, {at: [4], fails: false}))
			assert.deepStrictEqual(yield* states, ['unproven 0/3'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'takes a run a release came in the middle of for no proof of that release',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(8 * MINUTE)
			const read = {...RUN, route: 'GET /*', step: Option.some('Read')}
			yield* sendRuns(Array.map([2, 3, 4], ended => ({...read, ended, fails: true, id: ended})))
			yield* sendRuns(Array.map([5, 6, 7], ended => ({...read, ended, id: ended})))
			// Of the next release, and with an id of its own.
			yield* send({
				build: 2,
				origin: 'identified',
				spans: pipe(
					[5, 6, 7],
					Array.flatMap(id => spansOf({...read, ended: 1, id})),
					Array.filter(span => span.name === 'Read'),
					Array.map(span => ({...span, spanId: '4444444444444444'}))
				)
			})
			assert.deepStrictEqual(yield* states, ['failing 0/3'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'hears of a run still held that it failed after all',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(8 * MINUTE)
			yield* sendRuns(runsOf('HeldOpen.line', 1, {at: [1], fails: false}))
			yield* sendRuns(runsOf('HeldOpen.line', 1, {at: [1, 2, 3], fails: true}))
			assert.deepStrictEqual(yield* states, ['failing 0/3'])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'dates no failure past its receipt, however long ago the run began by a clock that is fast',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(60 * MINUTE)
			yield* send({
				build: 1,
				origin: 'identified',
				spans: Array.flatMap([88, 89, 90], ended => spansOf({...RUN, ended, fails: true, id: ended, took: 37}))
			})
			assert.deepStrictEqual(
				Array.map(yield* found, incident => [DateTime.toEpochMillis(incident.failedAt), incident.open]),
				[[60 * MINUTE, true]]
			)
			yield* TestClock.setTime(75 * MINUTE)
			assert.deepStrictEqual(Array.map(yield* found, Struct.get('open')), [false])
		})
	)
)

it.layer(layer)(test =>
	test.effect(
		'tells a phone that it failed, may be fixed, recovered and fails again',
		Effect.fnUntraced(function* () {
			const mine = yield* phone
			yield* TestClock.setTime(4 * MINUTE)
			yield* sendRuns(runsOf('GET /notes', 1, {at: [1, 2, 3], fails: true}))
			assert.deepStrictEqual(yield* mine.look, ['active Signal: GET /notes'])
			yield* TestClock.setTime(20 * MINUTE)
			yield* sendRuns(runsOf('GET /tags', 2, {at: [15], fails: false}))
			assert.deepStrictEqual(yield* mine.look, ['passive Signal may be fixed'])
			yield* sendRuns(runsOf('GET /notes', 2, {at: [16, 17, 18], fails: false}))
			assert.deepStrictEqual(yield* mine.look, ['passive Signal recovered'])
			assert.deepStrictEqual(yield* mine.look, [])
			yield* TestClock.setTime(25 * MINUTE)
			yield* sendRuns(runsOf('GET /notes', 2, {at: [22, 23, 24], fails: true}))
			assert.deepStrictEqual(yield* mine.look, ['active Signal: GET /notes'])
		})
	)
)

// What the migration leaves of a database: the tables it makes are made and filled anew from the traces.
const migrated = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	yield* Effect.forEach(
		['builds', 'failures', 'passes', 'quarters', 'stale_quarters', 'steps', 'strange_traces', 'usuals'],
		table => sql`DROP TABLE ${sql(table)}`,
		{concurrency: 1, discard: true}
	)
	yield* migrations['0024_failures_and_quarters']
})

it.layer(layer)(test =>
	test.effect(
		'carries over what failed lately in a run that began long before',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(20 * DAY * MINUTE)
			yield* sendRuns(
				Array.map([3, 2, 1], ago => ({...RUN, ended: 20 * DAY - ago, fails: true, id: ago, took: 9 * DAY}))
			)
			const before = yield* found
			assert.lengthOf(before, 1)
			yield* migrated
			assert.deepStrictEqual(yield* found, before)
		})
	)
)

// One made-up run near its minute, of a route, a quiet line or a step under a route. Later releases fail less.
const madeUp = Effect.fnUntraced(function* (minute: number) {
	const build = yield* Random.nextIntBetween(
		Number.max(1, Math.floor(minute / 14)),
		Number.increment(Math.ceil(minute / 12))
	)
	const lead = yield* Random.nextBetween(0, 4)
	const about = yield* Random.choice([{}, {route: 'HeldOpen.line'}, {lead, route: 'GET /*', step: Option.some('Read')}])
	const ended = minute + (yield* Random.nextBetween(0, 0.9))
	const luck = yield* Random.next
	return {...RUN, ...about, build, ended, fails: luck < 1 / build - 0.3, id: minute}
})

// Some forty minutes over three releases, each starting quietly.
const history = Effect.gen(function* () {
	const starts = Array.map([1, 2, 3], build => ({
		...RUN,
		build,
		ended: build * 12 - 11.5,
		id: 100 + build,
		route: 'Server.start'
	}))
	const runs = yield* Effect.forEach(Array.range(1, 36), madeUp, {concurrency: 1})
	return Array.sortWith([...starts, ...runs], Struct.get('ended'), Order.Number)
})

// Each of a run's spans on its own, some twice, and beside some a stranger's word that it went well.
const scattered = Effect.fnUntraced(function* (run: Run) {
	return yield* pipe(
		exportOf(run).spans,
		Effect.forEach(
			Effect.fnUntraced(function* (span) {
				const alone = {...exportOf(run), spans: [span]}
				const lie = {...alone, origin: 'anonymous', spans: [{...span, status: {code: 1}}]} satisfies Export
				const again = yield* Random.next
				const strange = yield* Random.next
				return [alone, ...(again < 0.3 ? [alone] : []), ...(strange < 0.2 ? [lie] : [])]
			}),
			{concurrency: 1}
		),
		Effect.map(Array.flatten),
		Effect.map(Array.map(sent => ({ended: run.ended, sent})))
	)
})

// A Scope of its own for each history.
function onItsOwn<A, E>(effect: Effect.Effect<A, E, Ingestion | Telemetry | SqlClient.SqlClient>) {
	return Effect.flatMap(Layer.build(layer), context => Effect.provideContext(effect, context))
}

// How it all stands once these came in, an instant after the last run.
const played = Effect.fnUntraced(function* (exports: readonly Export[]) {
	yield* TestClock.setTime(38 * MINUTE)
	yield* Effect.forEach(exports, send, {concurrency: 1, discard: true})
	const incidents = yield* found
	return {incidents, notices: yield* notices}
})

// The same, where all came before and was deleted for room.
const replayed = Effect.fnUntraced(function* (exports: readonly Export[]) {
	yield* played(exports)
	const store = ingestionStore(yield* SqlClient.SqlClient)
	while (yield* store.deleteTraces({cutoff: Option.none(), strange: false}));
	return yield* played(exports)
})

const SEEDS = Array.range(1, 40)

// What nothing but the traces kept says, the migration makes of them what intake did.
const carried = Effect.gen(function* () {
	yield* TestClock.setTime(38 * MINUTE)
	const quiet = ['HeldOpen.line', 'Server.start']
	yield* sendRuns(Array.filter(yield* history, run => !Array.contains(quiet, run.route)))
	const before = yield* found
	yield* migrated
	assert.deepStrictEqual(yield* found, before)
})

it.effect.each(SEEDS)('carries over by the migration what the exports came to: %i', seed =>
	Random.withSeed(onItsOwn(carried), seed)
)

const reordered = Effect.gen(function* () {
	const runs = yield* history
	const inOrder = yield* onItsOwn(played(Array.map(runs, exportOf)))
	const shuffled = pipe(
		Effect.forEach(runs, scattered, {concurrency: 1}),
		Effect.map(Array.flatten),
		Effect.flatMap(Random.shuffle),
		Effect.map(Array.map(Struct.get('sent')))
	)
	assert.deepStrictEqual(yield* onItsOwn(Effect.flatMap(shuffled, played)), inOrder)
	assert.deepStrictEqual(yield* onItsOwn(Effect.flatMap(shuffled, replayed)), inOrder)
})

it.effect.each(SEEDS)(
	'comes to the same incidents and alerts in whatever order, number and pieces its runs arrive: %i',
	seed => Random.withSeed(reordered, seed)
)

// It arrives up to twelve minutes late, by the minute.
const delayed = Effect.fnUntraced(function* (piece: Effect.Success<ReturnType<typeof scattered>>[number]) {
	return {minute: String.String(Math.ceil(piece.ended + (yield* Random.nextBetween(0, 12)))), sent: piece.sent}
})

const listened = Effect.gen(function* () {
	const pieces = Array.flatten(yield* Effect.forEach(yield* history, scattered, {concurrency: 1}))
	const arriving = Array.groupBy(yield* Effect.forEach(pieces, delayed, {concurrency: 1}), Struct.get('minute'))
	const mine = yield* phone
	// It looks every minute, until ten quiet ones have passed.
	for (const minute of Array.range(1, 62)) {
		yield* TestClock.setTime(minute * MINUTE)
		yield* Effect.forEach(arriving[String.String(minute)] ?? [], piece => send(piece.sent), {
			concurrency: 1,
			discard: true
		})
		yield* mine.look
	}
	const held = yield* SynchronizedRef.get(mine.held)
	const said = yield* notices
	const told = Record.intersection(held, Record.fromIterableBy(said, Struct.get('id')), (receipt, notice) => ({
		heard: Struct.pick(receipt, ['open', 'print']),
		said: {open: !notice.replaces, print: Notice.print(notice)}
	}))
	// It holds the last word on each, and an alert where that says it fails.
	assert.deepStrictEqual(Record.map(told, Struct.get('heard')), Record.map(told, Struct.get('said')))
	// Nothing that fails goes unsaid, and no alert outlives its incident.
	assert.sameMembers(
		Record.keys(Record.filter(held, receipt => receipt.open)),
		pipe(
			said,
			Array.filter(notice => !notice.replaces),
			Array.map(Struct.get('id'))
		)
	)
})

it.effect.each(SEEDS)('leaves a phone told how each route stands, however late its runs arrive: %i', seed =>
	Random.withSeed(onItsOwn(listened), seed)
)
