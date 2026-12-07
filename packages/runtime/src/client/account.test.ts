import {assert, it} from '@effect/vitest'

import {
	Context,
	Deferred,
	Effect,
	Fiber,
	Function,
	Layer,
	MutableHashMap,
	Option,
	Predicate,
	Queue,
	Ref,
	Schema,
	Stream,
	pipe
} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'

import {accountLifecycle} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {signOutPresentation, signOutProblem} from '#client/sign-out.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {AuthError, AuthReason, UserId} from '#shared/auth.ts'
import type {FirstValue} from '#shared/telemetry.ts'

const github = {admin: true, id: UserId.make('github:1'), name: 'Owner', signOut: true}
const tailnet = {...github, signOut: false}

class Host extends Context.Service<Host, AccountHost>()('@deslop/runtime/client/account.test/Host') {}

const mount = Effect.fnUntraced(function* (host: Layer.Layer<Host>, forget: () => void = Function.constVoid) {
	const context = yield* Layer.build(Layer.merge(host, AtomRegistry.layer))
	const registry = Context.get(context, AtomRegistry.AtomRegistry)
	const lifecycle = accountLifecycle(Context.get(context, Host), registry, forget)
	yield* Effect.acquireRelease(
		Effect.sync(() => registry.mount(lifecycle.account)),
		unmount => Effect.sync(unmount)
	)
	return {lifecycle, registry}
})

function snapshotFixture() {
	const entries = MutableHashMap.empty<SnapshotEntry, string>()

	return {
		entries,
		host: {
			app: 'trips',
			hasSession: Option.none(),
			origin: 'https://trips.example',
			storage: {
				read: entry => Effect.sync(() => MutableHashMap.get(entries, entry)),
				remove: entry =>
					Effect.sync(() => {
						MutableHashMap.remove(entries, entry)
					}),
				write: (entry, text) =>
					Effect.sync(() => {
						MutableHashMap.set(entries, entry, text)
					})
			} satisfies SnapshotStorage
		}
	}
}

it.effect(
	'times the first accepted account once per credential generation, not refusals or rechecks',
	Effect.fnUntraced(function* () {
		const replies = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const samples = yield* Queue.unbounded<FirstValue>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'unconfirmed'} as const),
				hasSession: Option.none(),
				leavesForSignIn: false,
				offline: Option.none(),
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Option.some(
					Effect.fnUntraced(function* (value: FirstValue) {
						yield* Queue.offer(samples, value)
					})
				),
				snapshot: Option.none()
			})
		)
		yield* Queue.offer(
			replies,
			Effect.fail(AuthError.make({cause: Option.none(), message: 'Refused', reason: AuthReason.cases.Refused.make({})}))
		)
		assert.instanceOf(yield* Effect.flip(AtomRegistry.getResult(app.registry, app.lifecycle.account)), AuthError)
		assert.deepStrictEqual(yield* Queue.clear(samples), [])

		app.lifecycle.check()
		yield* Queue.offer(replies, Effect.succeed(github))
		assert.deepStrictEqual((yield* Queue.take(samples)).method, Option.some('account.read'))

		app.lifecycle.check()
		yield* Queue.offer(replies, Effect.succeed({...github, name: 'Updated'}))
		yield* AtomRegistry.toStream(app.registry, app.lifecycle.account).pipe(
			Stream.filter(result => Option.exists(AsyncResult.value(result), found => found.name === 'Updated')),
			Stream.runHead
		)
		assert.deepStrictEqual(yield* Queue.clear(samples), [])

		app.lifecycle.returned()
		yield* Queue.offer(replies, Effect.succeed(github))
		assert.deepStrictEqual((yield* Queue.take(samples)).method, Option.some('account.read'))
		assert.deepStrictEqual(yield* Queue.clear(samples), [])
	})
)

it.effect(
	'a departed generation cannot save a late account answer or repopulate a wiped cache',
	Effect.fnUntraced(function* () {
		const answers = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const reads = yield* Queue.unbounded<void>()
		const late = yield* Deferred.make<typeof github>()
		const cached = yield* Ref.make(Option.none<typeof github>())
		const resets = yield* Queue.unbounded<void>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'unconfirmed'} as const),
				hasSession: Option.none(),
				leavesForSignIn: false,
				offline: Option.some({
					clear: Ref.set(cached, Option.none()),
					read: Ref.get(cached),
					save: Effect.fnUntraced(function* (account) {
						yield* Ref.set(cached, Option.some(account))
					}),
					wipe: pipe(cached, Ref.set(Option.none()), Effect.as(Option.some('Offline cleanup was incomplete.')))
				}),
				read: pipe(reads, Queue.offer(undefined), Effect.andThen(Effect.flatten(Queue.take(answers)))),
				recordFirstValue: Option.none(),
				snapshot: Option.none()
			}),
			() => {
				Queue.offerUnsafe(resets, undefined)
			}
		)
		yield* Queue.offer(answers, Effect.succeed(github))
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), github)
		yield* Queue.take(reads)
		yield* Effect.yieldNow
		const generation = app.registry.get(app.lifecycle.credentials)
		app.lifecycle.check()
		yield* Queue.offer(answers, Effect.uninterruptible(Deferred.await(late)))
		yield* Queue.take(reads)

		const write = yield* Deferred.make<void>()
		const writing = yield* Effect.forkChild(
			app.lifecycle.commit(generation, Effect.andThen(Deferred.await(write), Ref.set(cached, Option.some(github)))),
			{startImmediately: true}
		)
		const signingOut = yield* Effect.forkChild(app.lifecycle.signOut, {startImmediately: true})
		assert.isTrue(app.registry.get(app.lifecycle.blocked))
		assert.isTrue(AsyncResult.isInitial(app.registry.get(app.lifecycle.account)))
		yield* Deferred.succeed(write, undefined)
		yield* Fiber.join(writing)
		const ended = yield* Fiber.join(signingOut)
		assert.deepStrictEqual(yield* Ref.get(cached), Option.none())
		assert.deepStrictEqual(
			signOutProblem(ended),
			Option.some('Offline cleanup was incomplete. Auth did not confirm ending the shared session.')
		)
		yield* Queue.offer(answers, Effect.succeed(tailnet))
		yield* Deferred.succeed(late, github)
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), tailnet)
		assert.deepStrictEqual(yield* Ref.get(cached), Option.some(tailnet))
		assert.strictEqual(app.registry.get(app.lifecycle.credentials), generation + 1)
		assert.deepStrictEqual(yield* Queue.clear(resets), [undefined])
		assert.deepStrictEqual(yield* Queue.clear(reads), [undefined])
		assert.instanceOf(yield* Effect.flip(app.lifecycle.commit(generation, Effect.void)), AuthError)
	})
)

it.effect(
	'a sign-in callback that started before sign-out cannot store a session after it',
	Effect.fnUntraced(function* () {
		const callback = yield* Deferred.make<void>()
		const stored = yield* Ref.make(false)
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.as(Deferred.await(callback), Option.some(Ref.set(stored, true))),
				endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'confirmed'} as const),
				hasSession: Option.none(),
				leavesForSignIn: false,
				offline: Option.none(),
				read: Effect.succeed(tailnet),
				recordFirstValue: Option.none(),
				snapshot: Option.none()
			})
		)
		const signingIn = yield* Effect.forkChild(app.lifecycle.authenticate, {startImmediately: true})
		yield* app.lifecycle.signOut
		yield* Deferred.succeed(callback, undefined)
		assert.isFalse(yield* Fiber.join(signingIn))
		assert.isFalse(yield* Ref.get(stored))
	})
)

it.effect(
	'an unconfirmed browser sign-out cannot reuse its cookie even when Auth still accepts it',
	Effect.fnUntraced(function* () {
		const identity = yield* Ref.make(github)
		const readAccounts = yield* Queue.unbounded<typeof github>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed({cleanup: Option.none(), local: 'unconfirmed', remote: 'unconfirmed'} as const),
				hasSession: Option.none(),
				leavesForSignIn: false,
				offline: Option.none(),
				read: pipe(
					identity,
					Ref.get,
					Effect.tap(found => Queue.offer(readAccounts, found))
				),
				recordFirstValue: Option.none(),
				snapshot: Option.none()
			})
		)
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), github)
		assert.deepStrictEqual(yield* Queue.take(readAccounts), github)
		const ended = yield* app.lifecycle.signOut
		assert.deepStrictEqual(yield* Queue.take(readAccounts), github)
		yield* Effect.yieldNow
		assert.deepStrictEqual(signOutProblem(ended), Option.some('Auth did not confirm ending the shared session.'))
		assert.isTrue(app.registry.get(app.lifecycle.blocked))
		assert.isTrue(AsyncResult.isInitial(app.registry.get(app.lifecycle.account)))

		yield* Ref.set(identity, tailnet)
		yield* Effect.yieldNow
		app.lifecycle.check()
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), tailnet)
		assert.isFalse(app.registry.get(app.lifecycle.blocked))
		assert.deepStrictEqual(app.registry.get(app.lifecycle.outcome), Option.some(ended))
	})
)

it.effect(
	'approval after refusal reopens reads once and removes the refused-session action',
	Effect.fnUntraced(function* () {
		const checked = yield* Deferred.make<typeof github>()
		const replies = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'confirmed'} as const),
				hasSession: Option.some(Effect.succeed(true)),
				leavesForSignIn: false,
				offline: Option.none(),
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Option.none(),
				snapshot: Option.none()
			})
		)
		yield* Queue.offer(
			replies,
			Effect.fail(
				AuthError.make({cause: Option.none(), message: 'Approval required', reason: AuthReason.cases.Refused.make({})})
			)
		)
		assert.instanceOf(yield* Effect.flip(AtomRegistry.getResult(app.registry, app.lifecycle.account)), AuthError)
		assert.isTrue(app.registry.get(app.lifecycle.savedSession))
		const generation = app.registry.get(app.lifecycle.credentials)
		app.lifecycle.check()
		yield* Queue.offer(replies, Deferred.await(checked))
		yield* Deferred.succeed(checked, github)
		const approved = yield* AtomRegistry.toStream(app.registry, app.lifecycle.account).pipe(
			Stream.filter(AsyncResult.isSuccess),
			Stream.runHead
		)
		assert.deepStrictEqual(Option.flatMap(approved, AsyncResult.value), Option.some(github))
		assert.strictEqual(app.registry.get(app.lifecycle.credentials), generation + 1)
		assert.isFalse(app.registry.get(app.lifecycle.savedSession))
	})
)

it.effect(
	'an offline sign-out replaces unsigned content but becomes a notice if the tailnet account is admitted',
	Effect.fnUntraced(function* () {
		const replies = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'unconfirmed'} as const),
				hasSession: Option.none(),
				leavesForSignIn: false,
				offline: Option.none(),
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Option.none(),
				snapshot: Option.none()
			})
		)
		yield* Queue.offer(replies, Effect.succeed(github))
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), github)

		yield* app.lifecycle.signOut
		yield* Queue.offer(
			replies,
			Effect.fail(
				AuthError.make({cause: Option.none(), message: 'Offline', reason: AuthReason.cases.Unavailable.make({})})
			)
		)
		assert.instanceOf(yield* Effect.flip(AtomRegistry.getResult(app.registry, app.lifecycle.account)), AuthError)
		assert.isFalse(app.registry.get(app.lifecycle.blocked))
		const text = 'Signed out on this iPhone. Auth did not confirm ending the shared session.'
		assert.deepStrictEqual(
			signOutPresentation(app.registry.get(app.lifecycle.account), app.registry.get(app.lifecycle.outcome)),
			{problem: Option.none(), signOutGate: Option.some(text)}
		)

		app.lifecycle.check()
		yield* Queue.offer(replies, Effect.succeed(tailnet))
		const admitted = yield* AtomRegistry.toStream(app.registry, app.lifecycle.account).pipe(
			Stream.filter(AsyncResult.isSuccess),
			Stream.runHead
		)
		assert.deepStrictEqual(Option.flatMap(admitted, AsyncResult.value), Option.some(tailnet))
		assert.deepStrictEqual(
			signOutPresentation(app.registry.get(app.lifecycle.account), app.registry.get(app.lifecycle.outcome)),
			{problem: Option.some(text), signOutGate: Option.none()}
		)
	})
)

it.effect(
	'a saved view can appear before Auth but never admits a caller and is erased when Auth names another owner',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const host = {
			acceptSignIn: Effect.succeedNone,
			endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'confirmed'} as const),
			hasSession: Option.none(),
			leavesForSignIn: false,
			offline: Option.none(),
			read: Effect.succeed(github),
			recordFirstValue: Option.none(),
			snapshot: Option.some(fixture.host)
		} satisfies AccountHost
		const admitted = yield* mount(Layer.succeed(Host, host))
		yield* AtomRegistry.getResult(admitted.registry, admitted.lifecycle.account)
		yield* admitted.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
		const answer = yield* Deferred.make<typeof github>()
		const reopening = yield* mount(Layer.succeed(Host, {...host, read: Deferred.await(answer)}))
		const copy = reopening.lifecycle.snapshot(Schema.String)
		assert.deepStrictEqual(yield* copy.load, Option.some({signOut: true, value: 'Own flight'}))
		assert.isTrue(AsyncResult.isInitial(reopening.registry.get(reopening.lifecycle.account)))

		const other = {...github, id: UserId.make('github:2')}
		yield* Deferred.succeed(answer, other)
		assert.deepStrictEqual(yield* AtomRegistry.getResult(reopening.registry, reopening.lifecycle.account), other)
		assert.strictEqual(reopening.registry.get(reopening.lifecycle.credentials), 1)
		assert.strictEqual(MutableHashMap.size(fixture.entries), 0)
		assert.deepStrictEqual(yield* copy.load, Option.none())
	})
)

it.effect(
	'a local sign-out remains a request to sign in on a cold launch with no account answer',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const revoked = yield* Ref.make(false)
		const host = {
			acceptSignIn: Effect.succeedNone,
			endSession: pipe(
				revoked,
				Ref.set(true),
				Effect.as({cleanup: Option.none(), local: 'ended', remote: 'confirmed'} as const)
			),
			hasSession: Option.none(),
			leavesForSignIn: false,
			offline: Option.none(),
			read: Effect.flatMap(Ref.get(revoked), out => {
				if (out) {
					return Effect.fail(
						AuthError.make({cause: Option.none(), message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})})
					)
				}
				return Effect.succeed(github)
			}),
			recordFirstValue: Option.none(),
			snapshot: Option.some(fixture.host)
		} satisfies AccountHost
		const active = yield* mount(Layer.succeed(Host, host))
		yield* AtomRegistry.getResult(active.registry, active.lifecycle.account)
		yield* active.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
		yield* active.lifecycle.signOut
		const disconnected = yield* mount(
			Layer.succeed(Host, {
				...host,
				read: Effect.fail(
					AuthError.make({cause: Option.none(), message: 'Offline', reason: AuthReason.cases.Unavailable.make({})})
				)
			})
		)
		assert.isTrue(
			Predicate.isTagged(
				(yield* Effect.flip(AtomRegistry.getResult(disconnected.registry, disconnected.lifecycle.account))).reason,
				'SignIn'
			)
		)
		assert.deepStrictEqual(
			disconnected.registry.get(disconnected.lifecycle.outcome),
			Option.some({cleanup: Option.none(), local: 'ended', remote: 'confirmed'} as const)
		)
		assert.deepStrictEqual(yield* disconnected.lifecycle.snapshot(Schema.String).load, Option.none())
	})
)

it.effect(
	'a browser sign-in leaves for Auth only after retiring the previous copy',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const departing = yield* Deferred.make<void>()
		const host = {
			acceptSignIn: Effect.as(Deferred.succeed(departing, undefined), Option.none()),
			endSession: Effect.succeed({cleanup: Option.none(), local: 'ended', remote: 'confirmed'} as const),
			hasSession: Option.none(),
			leavesForSignIn: true,
			offline: Option.none(),
			read: Effect.succeed(github),
			recordFirstValue: Option.none(),
			snapshot: Option.some(fixture.host)
		} satisfies AccountHost
		const active = yield* mount(Layer.succeed(Host, host))
		yield* AtomRegistry.getResult(active.registry, active.lifecycle.account)
		yield* active.lifecycle.snapshot(Schema.String).save(0, 'Alice’s board')
		const signingIn = yield* Effect.forkChild(active.lifecycle.authenticate, {startImmediately: true})
		yield* Deferred.await(departing)
		const pending = yield* mount(Layer.succeed(Host, {...host, read: Effect.never}))
		assert.deepStrictEqual(yield* pending.lifecycle.snapshot(Schema.String).load, Option.none())
		assert.isTrue(AsyncResult.isInitial(pending.registry.get(pending.lifecycle.account)))
		yield* Fiber.join(signingIn)
	})
)

it.effect(
	'a browser reopening during sign-out does not reuse the cookie that Auth has not cleared yet',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const started = yield* Deferred.make<void>()
		const ended = yield* Deferred.make<void>()
		const host = {
			acceptSignIn: Effect.succeedNone,
			endSession: Deferred.succeed(started, undefined).pipe(
				Effect.andThen(Effect.interruptible(Deferred.await(ended))),
				Effect.as({cleanup: Option.none(), local: 'unconfirmed', remote: 'unconfirmed'} as const)
			),
			hasSession: Option.none(),
			leavesForSignIn: false,
			offline: Option.none(),
			read: Effect.succeed(github),
			recordFirstValue: Option.none(),
			snapshot: Option.some(fixture.host)
		} satisfies AccountHost
		const active = yield* mount(Layer.succeed(Host, host))
		yield* AtomRegistry.getResult(active.registry, active.lifecycle.account)
		const signOut = yield* Effect.forkChild(active.lifecycle.signOut, {startImmediately: true})
		yield* Deferred.await(started)

		const reopened = yield* mount(Layer.succeed(Host, host))
		assert.isTrue(
			Predicate.isTagged(
				(yield* Effect.flip(AtomRegistry.getResult(reopened.registry, reopened.lifecycle.account))).reason,
				'SignIn'
			)
		)
		assert.isTrue(reopened.registry.get(reopened.lifecycle.blocked))
		yield* Deferred.succeed(ended, undefined)
		yield* Fiber.join(signOut)
	})
)
