import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Fiber,
	Function,
	Layer,
	Option,
	Predicate,
	Redacted,
	Ref,
	String,
	Struct
} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Apns} from './apns.ts'
import {notificationMigrations} from './notification-migrations.ts'
import {
	Notice,
	NoticeId,
	Receipt,
	Registered,
	Step,
	collapseOf,
	noticePayload,
	NotificationDevices
} from './notifications.ts'
import {Origins, originsOn} from './origins.ts'
import {Owner, Phones} from './owner.ts'
import {layerMemoryStore} from './store.ts'

import {ApnsError, ApnsToken, apnsAnswer} from '#shared/apns.ts'
import {ACTIVE_SESSIONS_PATH, SessionId, UserId} from '#shared/auth.ts'

const OPTIONS = {cooldown: '30 minutes'} as const

const token = Redacted.make(ApnsToken.make(String.repeat('a', 64)))
const session = Option.some(SessionId.make('original'))
const NOW = DateTime.makeUnsafe('2026-12-18T12:00:00Z')
const FAILING = Notice.make({
	body: 'Trips · 6 of 9 runs failed since 06:08',
	id: NoticeId.make('route:trips:rpc syncBoard'),
	path: Option.some('/?trace=abc'),
	thread: 'failures',
	title: 'rpc syncBoard is failing'
})
const RECOVERED = Notice.make(
	Struct.assign(FAILING, {level: 'passive' as const, replaces: true, title: 'rpc syncBoard recovered'})
)
const database = Layer.provideMerge(notificationMigrations, layerMemoryStore)

// The phones of one app: what Apple answers each push, and the sessions Gateway says still stand.
const devicesWith = Effect.fnUntraced(function* (
	apns: Layer.Layer<Apns>,
	live: readonly SessionId[],
	copy: {readonly person?: Option.Option<UserId>; readonly phones?: Layer.Layer<Phones>} = {}
) {
	return Context.get(
		yield* Layer.build(
			Layer.provide(Layer.effect(NotificationDevices, NotificationDevices.make), [
				apns,
				Layer.succeed(Owner, {directory: '/data', everyone: false, person: copy.person ?? Option.none()}),
				copy.phones ?? Phones.layer,
				NodeServices.layer,
				Layer.succeed(Origins, originsOn('example.test', 'scope')),
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make(request => {
						assert.strictEqual(new URL(request.url).pathname, ACTIVE_SESSIONS_PATH)
						return Effect.succeed(
							HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe(live)))
						)
					})
				)
			])
		),
		NotificationDevices
	)
})

function phone(receipts: readonly Receipt[] = []) {
	return Registered.make({receipts, session, starts: Option.none(), token})
}

function phoneOf(name: string, held: Registered['session']) {
	return Registered.make({
		receipts: [],
		session: held,
		starts: Option.none(),
		token: Redacted.make(ApnsToken.make(String.repeat(name, 64)))
	})
}

// What starts an app's Live Activities on a phone, each with a session of its own; all of them name the same bundle.
function starter(name: string, receipts: readonly Receipt[] = []) {
	const own = phoneOf(name, Option.some(SessionId.make(name)))
	return Registered.make(Struct.assign(own, {receipts, starts: Option.some('app')}))
}

function stepsOf(device: Registered, notices: readonly Notice[], at = NOW) {
	return Array.map(Registered.plan(device, notices, at, OPTIONS).steps, step => ({
		id: step.receipt.id,
		open: step.receipt.open,
		tag: step._tag
	}))
}

function sentReceipt(notice: Notice, at = NOW) {
	return Receipt.make({
		at: DateTime.toEpochMillis(at),
		id: notice.id,
		level: notice.level,
		open: true,
		print: Notice.print(notice)
	})
}

it('opens an incident once, replaces it only when its title or level changes, and lets its count run on silently', () => {
	assert.deepStrictEqual(stepsOf(phone(), [FAILING]), [{id: FAILING.id, open: true, tag: 'Send'}])
	const sent = phone([sentReceipt(FAILING)])
	assert.deepStrictEqual(stepsOf(sent, [Notice.make(Struct.assign(FAILING, {body: '7 of 10 runs failed'}))]), [])
	assert.deepStrictEqual(stepsOf(sent, [Notice.make(Struct.assign(FAILING, {level: 'time-sensitive' as const}))]), [
		{id: FAILING.id, open: true, tag: 'Send'}
	])
})

it('replaces an open alert quietly unless the update raises its level', () => {
	const sent = phone([sentReceipt(FAILING)])
	function levelsOf(notice: Notice) {
		return Array.map(Registered.plan(sent, [notice], NOW, OPTIONS).steps, step =>
			Step.match(step, {Send: send => send.notice.level, Withdraw: Function.constant('withdrawn')})
		)
	}
	assert.deepStrictEqual(levelsOf(Notice.make(Struct.assign(FAILING, {title: 'rpc syncBoard is failing again'}))), [
		'passive'
	])
	assert.deepStrictEqual(levelsOf(Notice.make(Struct.assign(FAILING, {level: 'time-sensitive' as const}))), [
		'time-sensitive'
	])
})

it('keeps replacing the word a phone still shows, until it is withdrawn', () => {
	const unsure = Notice.make(Struct.assign(RECOVERED, {title: 'rpc syncBoard may be fixed'}))
	const told = Array.scan([FAILING, unsure, RECOVERED], phone(), (device, notice) =>
		phone(Array.map(Registered.plan(device, [notice], NOW, OPTIONS).steps, Struct.get('receipt')))
	)
	assert.deepStrictEqual(
		Array.map(told, device => Array.map(device.receipts, Struct.get('print'))),
		[[], [Notice.print(FAILING)], [Notice.print(unsure)], [Notice.print(RECOVERED)]]
	)
	const withdrawn = Registered.plan(phone([sentReceipt(FAILING)]), [], NOW, OPTIONS).steps
	assert.deepStrictEqual(stepsOf(phone(Array.map(withdrawn, Struct.get('receipt'))), [RECOVERED]), [])
})

it('sends a recovery, and holds a reopening for the cooldown after it', () => {
	const recovered = Registered.plan(
		phone([sentReceipt(FAILING)]),
		[RECOVERED],
		DateTime.add(NOW, {minutes: 40}),
		OPTIONS
	)
	assert.deepStrictEqual(Array.map(recovered.steps, Struct.get('_tag')), ['Send'])
	const closed = phone(Array.map(recovered.steps, Struct.get('receipt')))
	assert.deepStrictEqual(stepsOf(closed, [FAILING], DateTime.add(NOW, {minutes: 60})), [])
	assert.deepStrictEqual(stepsOf(closed, [FAILING], DateTime.add(NOW, {minutes: 70})), [
		{id: FAILING.id, open: true, tag: 'Send'}
	])
})

it('lets a recovery replace only a notification the phone shows, then closes it', () => {
	assert.deepStrictEqual(stepsOf(phone(), [RECOVERED]), [])
	const steps = Registered.plan(phone([sentReceipt(FAILING)]), [RECOVERED], NOW, OPTIONS).steps
	assert.deepStrictEqual(
		Array.map(steps, step => [step._tag, step.receipt.open]),
		[['Send', false]]
	)
	const replaced = phone(Array.map(steps, Struct.get('receipt')))
	assert.deepStrictEqual(stepsOf(replaced, [RECOVERED]), [])
	assert.deepStrictEqual(stepsOf(replaced, []), [])
})

it('withdraws an incident that ended without a recovery, and holds a reopening until its cooldown passed', () => {
	assert.deepStrictEqual(stepsOf(phone([sentReceipt(FAILING)]), []), [{id: FAILING.id, open: false, tag: 'Withdraw'}])
	const closed = phone([Receipt.make(Struct.assign(sentReceipt(FAILING), {open: false}))])
	assert.deepStrictEqual(stepsOf(closed, [FAILING], DateTime.add(NOW, {minutes: 29})), [])
	assert.deepStrictEqual(stepsOf(closed, [FAILING], DateTime.add(NOW, {minutes: 30})), [
		{id: FAILING.id, open: true, tag: 'Send'}
	])
	const spend = Notice.make(Struct.assign(FAILING, {reopen: Option.some(Duration.hours(3))}))
	assert.deepStrictEqual(stepsOf(closed, [spend], DateTime.add(NOW, {hours: 2})), [])
	// A receipt older than a week is forgotten.
	assert.deepStrictEqual(Registered.plan(closed, [], DateTime.add(NOW, {days: 8}), OPTIONS).kept, [])
})

it('only tells a new phone about releases since it registered', () => {
	const device = Registered.make(Struct.assign(phone(), {registeredAt: DateTime.toEpochMillis(NOW)}))
	const release = Notice.make(
		Struct.assign(FAILING, {announcedAt: Option.some(DateTime.subtractDuration(NOW, '1 second')), lasting: true})
	)
	assert.deepStrictEqual(stepsOf(device, [release]), [])
	assert.strictEqual(stepsOf(device, [Notice.make(Struct.assign(release, {announcedAt: Option.some(NOW)}))]).length, 1)
	assert.strictEqual(stepsOf(device, [FAILING]).length, 1)
})

it('replaces a lasting digest whenever it changes and never withdraws it', () => {
	const digest = Notice.make(Struct.assign(FAILING, {lasting: true, revision: Option.some('4')}))
	const [sent] = Registered.plan(phone(), [digest], NOW, OPTIONS).steps
	assert.deepStrictEqual([sent?._tag, sent?.receipt.open], ['Send', false])
	const shown = phone(Option.fromUndefinedOr(sent).pipe(Option.map(Struct.get('receipt')), Option.toArray))
	assert.deepStrictEqual(stepsOf(shown, [digest]), [])
	assert.deepStrictEqual(stepsOf(shown, [digest], DateTime.addDuration(NOW, '29 days')), [])
	assert.deepStrictEqual(stepsOf(shown, [Notice.make(Struct.assign(digest, {revision: Option.some('5')}))]), [
		{id: FAILING.id, open: false, tag: 'Send'}
	])
	assert.deepStrictEqual(stepsOf(shown, []), [])
})

it('writes the level, stack and deep link Apple and the phone read, and keeps a collapse id within 64 bytes', () => {
	assert.deepStrictEqual(noticePayload(FAILING), {
		aps: {
			alert: {body: FAILING.body, title: FAILING.title},
			'interruption-level': 'active',
			sound: 'default',
			'thread-id': 'failures'
		},
		id: FAILING.id,
		path: '/?trace=abc'
	})
	assert.deepStrictEqual(noticePayload(RECOVERED).aps, {
		alert: {body: FAILING.body, title: 'rpc syncBoard recovered'},
		'interruption-level': 'passive',
		'thread-id': 'failures'
	})
	assert.strictEqual(collapseOf(FAILING.id), FAILING.id)
	const long = NoticeId.make(`route:${String.repeat('x', 80)}`)
	assert.isAtMost(new TextEncoder().encode(collapseOf(long)).length, 64)
	assert.strictEqual(collapseOf(long), collapseOf(long))
})

it.layer(database)(test => {
	test.effect(
		'sends each incident under its own collapse id, withdraws it silently, and records only what Apple took',
		Effect.fnUntraced(function* () {
			const sent = yield* Ref.make<readonly {collapse: Option.Option<string>; kind: string; priority: number}[]>([])
			const status = yield* Ref.make(503)
			const store = yield* devicesWith(
				Layer.mock(Apns, {
					enabled: true,
					sendToDevice: Effect.fnUntraced(function* (
						...[target, kind, , {priority, collapseId: collapse}]: Parameters<typeof Apns.Service.sendToDevice>
					) {
						assert.strictEqual(target.bundle, 'xyz.mp281x.scope')
						yield* Ref.update(sent, Array.append({collapse, kind, priority}))
						return apnsAnswer({channel: Option.none(), reason: Option.none(), status: yield* Ref.get(status)})
					})
				}),
				[]
			)
			yield* store.register(phone())
			const round = Effect.fnUntraced(function* (notices: readonly Notice[]) {
				for (const device of yield* store.list) {
					yield* store.deliver(Registered.plan(device, notices, yield* DateTime.now, OPTIONS), 'scope')
				}
			})
			yield* round([FAILING])
			// Apple refuses the key, not the push.
			yield* Ref.set(status, 403)
			yield* round([FAILING])
			yield* Ref.set(status, 200)
			yield* round([FAILING])
			yield* round([FAILING])
			yield* round([])
			assert.deepStrictEqual(yield* Ref.get(sent), [
				{collapse: Option.some(FAILING.id), kind: 'alert', priority: 10},
				{collapse: Option.some(FAILING.id), kind: 'alert', priority: 10},
				{collapse: Option.some(FAILING.id), kind: 'alert', priority: 10},
				{collapse: Option.none(), kind: 'background', priority: 5}
			])
			const [device] = yield* store.list
			assert.deepStrictEqual(
				Array.map(device?.receipts ?? [], receipt => [receipt.id, receipt.open]),
				[[FAILING.id, false]]
			)
			yield* Ref.set(status, 410)
			yield* TestClock.adjust('30 minutes')
			yield* round([FAILING])
			assert.deepStrictEqual(yield* store.list, [])
		})
	)

	test.effect(
		'keeps a receipt across a session change on the same phone',
		Effect.fnUntraced(function* () {
			const sending = yield* Deferred.make<void>()
			const answered = yield* Deferred.make<void>()
			const store = yield* devicesWith(
				Layer.mock(Apns, {
					enabled: true,
					sendToDevice: Effect.fnUntraced(function* () {
						yield* Deferred.succeed(sending, undefined)
						yield* Deferred.await(answered)
						return apnsAnswer({channel: Option.none(), reason: Option.none(), status: 200})
					})
				}),
				[]
			)
			yield* store.register(phone())
			const [previous] = yield* store.list
			if (Predicate.isUndefined(previous)) return assert.fail('Expected a phone')
			const delivery = yield* Effect.forkScoped(
				store.deliver(Registered.plan(previous, [FAILING], yield* DateTime.now, OPTIONS), 'scope')
			)
			yield* Deferred.await(sending)
			const next = Option.some(SessionId.make('next'))
			yield* store.register(Registered.make(Struct.assign(phone(), {session: next})))
			yield* Deferred.succeed(answered, undefined)
			yield* Fiber.join(delivery)
			// The same person's phone renewed its session while Apple answered: the receipt stays with it.
			const [renewed] = yield* store.list
			assert.deepStrictEqual(Array.map(renewed?.receipts ?? [], Struct.get('id')), [FAILING.id])
			assert.deepStrictEqual(renewed?.session, next)
			yield* Effect.forEach(yield* store.list, store.forget, {concurrency: 1, discard: true})
		})
	)

	test.effect(
		'a push that fails holds back no other and repeats none that Apple already took',
		Effect.fnUntraced(function* () {
			const sent = yield* Ref.make(Array.empty<string>())
			const store = yield* devicesWith(
				Layer.mock(Apns, {
					enabled: true,
					sendToDevice: Effect.fnUntraced(function* (...sending: Parameters<typeof Apns.Service.sendToDevice>) {
						const id = Option.getOrThrow(sending[3].collapseId)
						yield* Ref.update(sent, Array.append(id))
						if (id === 'second') {
							return yield* ApnsError.make({message: 'APNs did not answer.'})
						}
						return apnsAnswer({channel: Option.none(), reason: Option.none(), status: 200})
					})
				}),
				[]
			)
			yield* store.register(phone())
			const notices = Array.map(['first', 'second', 'third'], id =>
				Notice.make(Struct.assign(FAILING, {id: NoticeId.make(id), lasting: true}))
			)
			for (const _ of Array.range(1, 2)) {
				for (const device of yield* store.list) {
					yield* store.deliver(Registered.plan(device, notices, yield* DateTime.now, OPTIONS), 'scope')
				}
			}
			assert.deepStrictEqual(yield* Ref.get(sent), ['first', 'second', 'third', 'second'])
			yield* Effect.forEach(yield* store.list, store.forget, {concurrency: 1, discard: true})
		})
	)

	test.effect(
		'forgets a phone whose session ended, never one on the tailnet or one that signed in again meanwhile',
		Effect.fnUntraced(function* () {
			const standing = SessionId.make('standing')
			const store = yield* devicesWith(Layer.mock(Apns, {enabled: true}), [standing])
			const tailnet = phoneOf('b', Option.none())
			const current = phoneOf('c', Option.some(standing))
			yield* Effect.forEach([phone(), tailnet, current], store.register, {concurrency: 1, discard: true})
			const asked = yield* store.signedIn([phone(), tailnet, current])
			assert.deepStrictEqual([asked.gone, asked.kept], [[phone()], [tailnet, current]])
			const renewed = Registered.make(Struct.assign(phone(), {session: Option.some(standing)}))
			yield* store.register(renewed)
			yield* store.forget(phone())
			// A token prints and compares as redacted, so the phones are counted.
			assert.strictEqual((yield* store.list).length, 3)
			yield* store.forget(renewed)

			assert.deepStrictEqual(yield* store.list, [tailnet, current])
			yield* Effect.forEach([tailnet, current], store.forget, {concurrency: 1, discard: true})
		})
	)

	test.effect(
		'an app has one push-to-start token, and its next one keeps what the phone was told, even while Apple answers',
		Effect.fnUntraced(function* () {
			const store = yield* devicesWith(Layer.mock(Apns, {enabled: true}), [])
			const alerts = phoneOf('d', Option.none())
			yield* Effect.forEach([alerts, starter('a')], store.register, {concurrency: 1, discard: true})
			yield* store.register(starter('b'))
			// Apple took a push while the token turned from a to b.
			yield* store.save(starter('a', [sentReceipt(FAILING)]))
			yield* store.register(starter('c'))
			const kept = yield* store.list
			assert.deepStrictEqual(kept, [starter('c', [sentReceipt(FAILING)]), alerts])
			assert.deepStrictEqual(
				Array.map(kept, device => Redacted.value(device.token)[0]),
				['c', 'd']
			)
		})
	)
})

it.effect(
	'a phone somebody else uses the app on now is told nothing more of the one before',
	Effect.fnUntraced(function* () {
		const apns = Layer.mock(Apns, {enabled: true})
		const phones = Layer.succeedContext(yield* Layer.build(Phones.layer))
		const copyOf = Effect.fnUntraced(function* (person: Option.Option<UserId>, live: readonly SessionId[] = []) {
			const store = yield* Layer.build(Layer.fresh(database))
			return yield* Effect.provideContext(devicesWith(apns, live, {person, phones}), store)
		})
		const admins = yield* copyOf(Option.none())
		const person = Option.some(UserId.make('github:7'))
		const hers = yield* copyOf(person, [SessionId.make('original')])
		const kept = starter('b')
		yield* Effect.forEach([phone(), kept], admins.register, {concurrency: 1, discard: true})
		yield* hers.register(phone())
		yield* TestClock.adjust('1 milli')
		assert.deepStrictEqual([yield* admins.list, yield* hers.list], [[kept], [phone()]])
		// The owner's own phone, while it is her in the apps, goes on hearing what is the owner's.
		assert.isFalse(yield* (yield* copyOf(person)).register(kept))
		yield* TestClock.adjust('1 milli')
		assert.deepStrictEqual(yield* admins.list, [kept])
		yield* admins.register(phone())
		yield* TestClock.adjust('1 milli')
		assert.deepStrictEqual([(yield* admins.list).length, yield* hers.list], [2, []])
		yield* hers.register(starter('c'))
		yield* TestClock.adjust('1 milli')
		assert.lengthOf(yield* admins.list, 2)
	}, Effect.scoped)
)
