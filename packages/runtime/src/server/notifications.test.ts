import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, Fiber, Layer, Number, Option, Predicate, Redacted, Ref, String, Struct} from 'effect'

import {TestClock} from 'effect/testing'

import {Apns} from './apns.ts'
import {notificationMigrations} from './notification-migrations.ts'
import {Notice, notificationStore} from './notifications.ts'
import {layerMemoryStore} from './store.ts'

import {ApnsToken, apnsAnswer} from '#shared/apns.ts'
import {SessionId, UserId} from '#shared/auth.ts'

const OPTIONS = {app: 'gateway', cooldown: '15 minutes', quiet: false} as const
const EXPIRED = Notice.make({audience: 'admin', body: 'Reconnect.', keys: ['connection'], title: 'Expired'})
const owner = UserId.make('github:1')
const other = UserId.make('github:2')
const token = Redacted.make(ApnsToken.make(String.repeat('a', 64)))
const session = Option.some(SessionId.make('original'))
const SPEND = Notice.make({audience: {owner}, body: 'Check spending.', keys: ['spend'], title: 'High spend'})
const database = Layer.provideMerge(notificationMigrations, layerMemoryStore)

it.layer(database)(test => {
	test.effect(
		'routes pending approvals to People on the Gateway bundle and only for admins',
		Effect.fnUntraced(function* () {
			const approvals = Notice.make({
				audience: 'admin',
				body: 'Waiting',
				keys: ['approval'],
				path: Option.some('/?section=people'),
				title: 'Access requested'
			})
			const sent = yield* Ref.make(0)
			const apns = Layer.mock(Apns, {
				enabled: true,
				sendToDevice: Effect.fnUntraced(function* (
					target: {bundle: string},
					kind: string,
					payload: {aps: object; path?: unknown}
				) {
					assert.strictEqual(target.bundle, 'xyz.mp281x.gateway')
					assert.strictEqual(kind, 'alert')
					assert.deepStrictEqual(payload, {
						aps: {alert: {body: 'Waiting', title: 'Access requested'}, sound: 'default'},
						path: '/?section=people'
					})
					yield* Ref.update(sent, Number.increment)
					return apnsAnswer({channel: Option.none(), reason: Option.none(), status: 200})
				})
			})
			const store = yield* Effect.provideContext(notificationStore, yield* Layer.build(apns))
			yield* store.register({owner, session, token})
			const [phone] = yield* store.targets()
			if (Predicate.isUndefined(phone)) return assert.fail('Expected a phone')
			yield* store.deliver(phone, [approvals], 'member', OPTIONS)
			assert.strictEqual(yield* Ref.get(sent), 0)
			yield* store.deliver(phone, [approvals], 'admin', OPTIONS)
			assert.strictEqual(yield* Ref.get(sent), 1)
			const next = Notice.make(Struct.assign(approvals, {keys: ['second']}))
			const refresh = Effect.fnUntraced(function* () {
				for (const target of yield* store.targets()) yield* store.deliver(target, [next, SPEND], 'admin', OPTIONS)
			})
			yield* refresh()
			assert.strictEqual(yield* Ref.get(sent), 1)
			yield* TestClock.adjust('1 minute')
			yield* refresh()
			assert.strictEqual(yield* Ref.get(sent), 2)
			assert.deepStrictEqual(Array.map(yield* store.targets(), Struct.get('delivered')), [['second']])
			yield* store.deliver(phone, [], 'denied', OPTIONS)
		})
	)

	test.effect(
		'records an accepted push across a session change on the same phone',
		Effect.fnUntraced(function* () {
			const sending = yield* Deferred.make<void>()
			const sent = yield* Deferred.make<void>()
			const apns = Layer.mock(Apns, {
				enabled: true,
				sendToDevice: Effect.fnUntraced(function* () {
					yield* Deferred.succeed(sending, undefined)
					yield* Deferred.await(sent)
					return apnsAnswer({channel: Option.none(), reason: Option.none(), status: 200})
				})
			})
			const store = yield* Effect.provideContext(notificationStore, yield* Layer.build(apns))
			yield* store.register({owner, session, token})
			const [phone] = yield* store.targets()
			if (Predicate.isUndefined(phone)) return assert.fail('Expected a phone')
			const delivery = yield* Effect.forkScoped(store.deliver(phone, [SPEND], 'member', OPTIONS))
			yield* Deferred.await(sending)
			const next = Option.some(SessionId.make('next'))
			yield* store.register({owner, session: next, token})
			yield* Deferred.succeed(sent, undefined)
			yield* Fiber.join(delivery)
			const [updated] = yield* store.targets()
			if (Predicate.isUndefined(updated)) return assert.fail('Expected a phone')
			assert.deepStrictEqual(updated.session, next)
			assert.deepStrictEqual(updated.delivered, ['spend'])
			assert.isTrue(Option.isSome(updated.sentAt))
			yield* store.deliver(updated, [], 'denied', OPTIONS)
		})
	)

	test.effect(
		'only the accepting phone records a receipt and recovery rearms a later incident',
		Effect.fnUntraced(function* () {
			const sent = yield* Ref.make(0)
			const result = yield* Ref.make(503)
			const apns = Layer.mock(Apns, {
				enabled: true,
				sendToDevice: Effect.fnUntraced(function* () {
					yield* Ref.update(sent, Number.increment)
					return apnsAnswer({channel: Option.none(), reason: Option.none(), status: yield* Ref.get(result)})
				})
			})
			const store = yield* Effect.provideContext(notificationStore, yield* Layer.build(apns))
			yield* store.register({owner, session, token})
			yield* store.register({owner, session, token: Redacted.make(ApnsToken.make(String.repeat('b', 64)))})
			const [first, second] = yield* store.targets()
			if (Predicate.isUndefined(first) || Predicate.isUndefined(second)) return assert.fail('Expected two phones')
			yield* store.deliver(first, [EXPIRED, SPEND], 'member', OPTIONS)
			yield* Ref.set(result, 200)
			yield* store.deliver(second, [EXPIRED, SPEND], 'admin', OPTIONS)
			assert.deepStrictEqual(Array.map(yield* store.targets(), Struct.get('delivered')), [[], ['connection', 'spend']])
			const deliver = Effect.fnUntraced(function* (notices: readonly (typeof SPEND)[]) {
				for (const row of yield* store.targets()) yield* store.deliver(row, notices, 'member', OPTIONS)
			})
			yield* deliver([EXPIRED, SPEND])
			yield* deliver([EXPIRED, SPEND])
			assert.strictEqual(yield* Ref.get(sent), 3)
			yield* deliver([])
			yield* deliver([SPEND])
			assert.strictEqual(yield* Ref.get(sent), 3)
			yield* TestClock.adjust('15 minutes')
			yield* deliver([SPEND])
			assert.strictEqual(yield* Ref.get(sent), 5)
			yield* Ref.set(result, 410)
			yield* TestClock.adjust('15 minutes')
			for (const row of yield* store.targets()) yield* store.deliver(row, [EXPIRED], 'admin', OPTIONS)
			assert.deepStrictEqual(yield* store.targets(), [])
		})
	)

	test.effect(
		'a revoked session cannot delete a new registration or alert a different payer',
		Effect.fnUntraced(function* () {
			const store = yield* Effect.provideContext(
				notificationStore,
				yield* Layer.build(Layer.mock(Apns, {enabled: true}))
			)
			yield* store.register({owner, session, token})
			const [previous] = yield* store.targets()
			if (Predicate.isUndefined(previous)) return assert.fail('Expected a phone')
			yield* store.register({owner: other, session: Option.none(), token})
			yield* store.deliver(previous, [EXPIRED, SPEND], 'admin', OPTIONS)
			yield* store.deliver(previous, [EXPIRED, SPEND], 'denied', OPTIONS)
			const [current] = yield* store.targets()
			if (Predicate.isUndefined(current)) return assert.fail('Expected a new registration')
			yield* store.deliver(current, [EXPIRED, SPEND], 'member', OPTIONS)
			assert.deepStrictEqual(current.delivered, [])
			yield* store.deliver(current, [EXPIRED, SPEND], 'denied', OPTIONS)
			assert.deepStrictEqual(yield* store.targets(), [])
		})
	)

	test.effect(
		'delivers a passive alert with no custom payload or persisted visit time',
		Effect.fnUntraced(function* () {
			const sent = yield* Ref.make(0)
			const apns = Layer.mock(Apns, {
				enabled: true,
				sendToDevice: Effect.fnUntraced(function* (
					target: Parameters<typeof Apns.Service.sendToDevice>[0],
					kind,
					body,
					priority
				) {
					assert.strictEqual(target.bundle, 'xyz.mp281x.portfolio')
					assert.strictEqual(kind, 'alert')
					assert.strictEqual(priority, 5)
					assert.deepStrictEqual(body, {
						aps: {alert: {body: 'Someone visited.', title: 'Visitor'}, 'interruption-level': 'passive'}
					})
					yield* Ref.update(sent, Number.increment)
					return apnsAnswer({channel: Option.none(), reason: Option.none(), status: 200})
				})
			})
			const store = yield* Effect.provideContext(notificationStore, yield* Layer.build(apns))
			yield* store.register({owner, session: Option.none(), token})
			const [phone] = yield* store.targets()
			if (Predicate.isUndefined(phone)) return assert.fail('Expected a phone')
			yield* store.deliver(
				phone,
				[Notice.make({audience: {owner}, body: 'Someone visited.', keys: ['visit'], title: 'Visitor'})],
				'member',
				{app: 'portfolio', cooldown: '0 seconds', quiet: true}
			)
			assert.strictEqual(yield* Ref.get(sent), 1)
			assert.deepStrictEqual(yield* store.targets(), [phone])
		})
	)
})
