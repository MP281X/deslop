import {assert, it} from '@effect/vitest'

import {
	Array,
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
	Struct,
	pipe
} from 'effect'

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
	notificationStore
} from './notifications.ts'
import {layerMemoryStore} from './store.ts'

import {ApnsToken, apnsAnswer} from '#shared/apns.ts'
import {SessionId, UserId} from '#shared/auth.ts'
import type {RecipientRoles} from '#shared/notifications.ts'

const owner = UserId.make('github:1')
const other = UserId.make('github:2')
const token = Redacted.make(ApnsToken.make(String.repeat('a', 64)))
const session = Option.some(SessionId.make('original'))
const NOW = DateTime.makeUnsafe('2026-12-18T12:00:00Z')
const OPTIONS = {cooldown: '30 minutes', muted: Function.constFalse} as const
const SETTINGS = {app: 'scope', cooldown: '30 minutes', muted: Function.constFalse} as const
const FAILING = Notice.make({
	actions: Option.some('mute'),
	audience: 'members',
	body: 'Trips · 6 of 9 runs failed since 06:08',
	id: NoticeId.make('route:trips:rpc syncBoard'),
	path: Option.some('/?trace=abc'),
	thread: 'failures',
	title: 'rpc syncBoard is failing'
})
const RECOVERED = Notice.make(
	Struct.assign(FAILING, {
		actions: Option.none(),
		level: 'passive' as const,
		replaces: true,
		title: 'rpc syncBoard recovered'
	})
)
const database = Layer.provideMerge(notificationMigrations, layerMemoryStore)

function phone(receipts: readonly Receipt[] = [], account = owner) {
	return Registered.make({owner: account, receipts, session, token})
}

function stepsOf(device: Registered, notices: readonly Notice[], at = NOW, role: RecipientRoles[number] = 'member') {
	return Array.map(Registered.plan(device, notices, role, at, OPTIONS).steps, step => ({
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
		return Array.map(Registered.plan(sent, [notice], 'member', NOW, OPTIONS).steps, step =>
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

it('sends a recovery even while the incident is muted, and holds a reopening for the cooldown after it', () => {
	const muted = {cooldown: '30 minutes', muted: (id: NoticeId) => id === FAILING.id} as const
	const recovered = Registered.plan(
		phone([sentReceipt(FAILING)]),
		[RECOVERED],
		'member',
		DateTime.add(NOW, {minutes: 40}),
		muted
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
	const steps = Registered.plan(phone([sentReceipt(FAILING)]), [RECOVERED], 'member', NOW, OPTIONS).steps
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
	// A receipt older than a day is forgotten.
	assert.deepStrictEqual(Registered.plan(closed, [], 'member', DateTime.add(NOW, {days: 2}), OPTIONS).kept, [])
})

it('sends a muted incident nothing, neither an update nor a withdrawal, and reaches only its audience', () => {
	const muted = {cooldown: '30 minutes', muted: (id: NoticeId) => id === FAILING.id} as const
	assert.deepStrictEqual(Registered.plan(phone(), [FAILING], 'member', NOW, muted).steps, [])
	const admin = Notice.make(Struct.assign(FAILING, {audience: 'admin' as const}))
	const mine = Notice.make(Struct.assign(FAILING, {audience: {owner: other}}))
	assert.deepStrictEqual(stepsOf(phone(), [admin, mine]), [])
	assert.deepStrictEqual(stepsOf(phone(), [admin], NOW, 'admin'), [{id: FAILING.id, open: true, tag: 'Send'}])
})

it('replaces a lasting digest whenever it changes and never withdraws it', () => {
	const digest = Notice.make(Struct.assign(FAILING, {actions: Option.none(), lasting: true, revision: '4'}))
	const [sent] = Registered.plan(phone(), [digest], 'member', NOW, OPTIONS).steps
	assert.deepStrictEqual([sent?._tag, sent?.receipt.open], ['Send', false])
	const shown = phone(Option.fromUndefinedOr(sent).pipe(Option.map(Struct.get('receipt')), Option.toArray))
	assert.deepStrictEqual(stepsOf(shown, [digest]), [])
	assert.deepStrictEqual(stepsOf(shown, [Notice.make(Struct.assign(digest, {revision: '5'}))]), [
		{id: FAILING.id, open: false, tag: 'Send'}
	])
	assert.deepStrictEqual(stepsOf(shown, []), [])
})

it('writes the level, stack, buttons and deep link Apple and the phone read, and keeps a collapse id within 64 bytes', () => {
	assert.deepStrictEqual(noticePayload(FAILING), {
		aps: {
			alert: {body: FAILING.body, title: FAILING.title},
			category: 'deslop.mute',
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
			const apns = Layer.mock(Apns, {
				enabled: true,
				sendToDevice: Effect.fnUntraced(function* (
					...[target, kind, , priority, collapse]: Parameters<typeof Apns.Service.sendToDevice>
				) {
					assert.strictEqual(target.bundle, 'xyz.mp281x.scope')
					yield* Ref.update(sent, Array.append({collapse, kind, priority}))
					return apnsAnswer({channel: Option.none(), reason: Option.none(), status: yield* Ref.get(status)})
				})
			})
			const store = yield* Effect.provideContext(notificationStore({ephemeral: false}), yield* Layer.build(apns))
			yield* store.register({owner, session, token})
			const round = Effect.fnUntraced(function* (notices: readonly Notice[]) {
				for (const device of yield* store.targets()) yield* store.deliver(device, notices, 'member', SETTINGS)
			})
			yield* round([FAILING])
			yield* Ref.set(status, 200)
			yield* round([FAILING])
			yield* round([FAILING])
			yield* round([])
			assert.deepStrictEqual(yield* Ref.get(sent), [
				{collapse: Option.some(FAILING.id), kind: 'alert', priority: 10},
				{collapse: Option.some(FAILING.id), kind: 'alert', priority: 10},
				{collapse: Option.none(), kind: 'background', priority: 5}
			])
			const [device] = yield* store.targets()
			assert.deepStrictEqual(
				Array.map(device?.receipts ?? [], receipt => [receipt.id, receipt.open]),
				[[FAILING.id, false]]
			)
			yield* Ref.set(status, 410)
			yield* TestClock.adjust('30 minutes')
			yield* round([FAILING])
			assert.deepStrictEqual(yield* store.targets(), [])
		})
	)

	test.effect(
		'keeps the receipts of a visit in memory only, and keeps a receipt across a session change on the same phone',
		Effect.fnUntraced(function* () {
			const sending = yield* Deferred.make<void>()
			const answered = yield* Deferred.make<void>()
			const context = yield* Layer.build(
				Layer.mock(Apns, {
					enabled: true,
					sendToDevice: Effect.fnUntraced(function* () {
						yield* Deferred.succeed(sending, undefined)
						yield* Deferred.await(answered)
						return apnsAnswer({channel: Option.none(), reason: Option.none(), status: 200})
					})
				})
			)
			const visits = yield* Effect.provideContext(notificationStore({ephemeral: true}), context)
			yield* visits.register({owner, session, token})
			const [visitor] = yield* visits.targets()
			if (Predicate.isUndefined(visitor)) return assert.fail('Expected a phone')
			const delivery = yield* Effect.forkScoped(visits.deliver(visitor, [FAILING], 'member', SETTINGS))
			yield* Deferred.await(sending)
			const next = Option.some(SessionId.make('next'))
			yield* visits.register({owner, session: next, token})
			yield* Deferred.succeed(answered, undefined)
			yield* Fiber.join(delivery)
			// The same person's phone renewed its session while Apple answered: the receipt stays with it.
			const [remembered] = yield* visits.targets()
			assert.deepStrictEqual(Array.map(remembered?.receipts ?? [], Struct.get('id')), [FAILING.id])
			// Nothing of it reached the table.
			const [stored] = yield* pipe(
				notificationStore({ephemeral: false}),
				Effect.provideContext(context),
				Effect.flatMap(durable => durable.targets())
			)
			assert.deepStrictEqual(stored?.receipts, [])
			assert.deepStrictEqual(stored?.session, next)
		})
	)

	test.effect(
		'a revoked session cannot delete a new registration or alert a different person',
		Effect.fnUntraced(function* () {
			const store = yield* Effect.provideContext(
				notificationStore({ephemeral: false}),
				yield* Layer.build(Layer.mock(Apns, {enabled: true}))
			)
			yield* store.register({owner, session, token})
			const [previous] = yield* store.targets()
			if (Predicate.isUndefined(previous)) return assert.fail('Expected a phone')
			yield* store.register({owner: other, session: Option.none(), token})
			yield* store.deliver(previous, [FAILING], 'denied', SETTINGS)
			const [current] = yield* store.targets()
			if (Predicate.isUndefined(current)) return assert.fail('Expected a new registration')
			assert.strictEqual(current.owner, other)
			yield* store.deliver(current, [], 'denied', SETTINGS)
			assert.deepStrictEqual(yield* store.targets(), [])
		})
	)
})
