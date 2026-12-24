import {assert, it} from '@effect/vitest'

import {
	Array,
	Struct,
	Number,
	Context,
	DateTime,
	Deferred,
	Effect,
	Exit,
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
	String,
	pipe
} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {accountState} from '#client/account-state.ts'
import {accountLifecycle} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {SignOutOutcome, signOutPresentation} from '#client/sign-out.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {AuthError, AuthReason, UserId} from '#shared/auth.ts'
import {Account} from '#shared/schema.ts'
import type {FirstValue} from '#shared/telemetry.ts'

const github = Account.make({id: UserId.make('github:1'), name: 'Owner', signOut: true})
const tailnet = Account.make(Struct.assign(github, {signOut: false}))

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
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'unconfirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Effect.fnUntraced(function* (value: FirstValue) {
					yield* Queue.offer(samples, value)
				}),
				snapshot: Option.none()
			})
		)
		yield* Queue.offer(
			replies,
			Effect.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})}))
		)
		assert.instanceOf(yield* Effect.flip(AtomRegistry.getResult(app.registry, app.lifecycle.account)), AuthError)
		assert.deepStrictEqual(yield* Queue.clear(samples), [])

		app.lifecycle.check()
		yield* Queue.offer(replies, Effect.succeed(github))
		assert.deepStrictEqual((yield* Queue.take(samples)).method, Option.some('account.read'))

		app.lifecycle.check()
		yield* Queue.offer(replies, Effect.succeed(Account.make(Struct.assign(github, {name: 'Updated'}))))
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
	'a departed generation cannot commit or show a late account answer',
	Effect.fnUntraced(function* () {
		const answers = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const reads = yield* Queue.unbounded<void>()
		const late = yield* Deferred.make<typeof github>()
		const cached = yield* Ref.make(Option.none<typeof github>())
		const resets = yield* Queue.unbounded<void>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'unconfirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read: pipe(reads, Queue.offer(undefined), Effect.andThen(Effect.flatten(Queue.take(answers)))),
				recordFirstValue: Function.constant(Effect.void),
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
		assert.deepStrictEqual(
			SignOutOutcome.problem(ended),
			Option.some('Signed out on this iPhone. Gateway did not confirm ending the shared session.')
		)
		yield* Queue.offer(answers, Effect.succeed(tailnet))
		yield* Deferred.succeed(late, github)
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), tailnet)
		assert.strictEqual(app.registry.get(app.lifecycle.credentials), Number.increment(generation))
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
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read: Effect.succeed(tailnet),
				recordFirstValue: Function.constant(Effect.void),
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
	'an unconfirmed browser sign-out cannot reuse its cookie even when Gateway still accepts it',
	Effect.fnUntraced(function* () {
		const identity = yield* Ref.make(github)
		const readAccounts = yield* Queue.unbounded<typeof github>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed(SignOutOutcome.make({local: 'unconfirmed', remote: 'unconfirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read: pipe(
					identity,
					Ref.get,
					Effect.tap(found => Queue.offer(readAccounts, found))
				),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: Option.none()
			})
		)
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), github)
		assert.deepStrictEqual(yield* Queue.take(readAccounts), github)
		const ended = yield* app.lifecycle.signOut
		assert.deepStrictEqual(yield* Queue.take(readAccounts), github)
		yield* Effect.yieldNow
		assert.deepStrictEqual(
			SignOutOutcome.problem(ended),
			Option.some('Gateway did not confirm ending the shared session.')
		)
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
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
				hasSession: Option.some(Effect.succeed(true)),
				leavesForSignIn: false,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: Option.none()
			})
		)
		yield* Queue.offer(
			replies,
			Effect.fail(AuthError.make({message: 'Approval required', reason: AuthReason.cases.Refused.make({})}))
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
		assert.strictEqual(app.registry.get(app.lifecycle.credentials), Number.increment(generation))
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
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'unconfirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: Option.none()
			})
		)
		yield* Queue.offer(replies, Effect.succeed(github))
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), github)

		yield* app.lifecycle.signOut
		yield* Queue.offer(
			replies,
			Effect.fail(AuthError.make({message: 'Offline', reason: AuthReason.cases.Unavailable.make({})}))
		)
		assert.instanceOf(yield* Effect.flip(AtomRegistry.getResult(app.registry, app.lifecycle.account)), AuthError)
		assert.isFalse(app.registry.get(app.lifecycle.blocked))
		const text = 'Signed out on this iPhone. Gateway did not confirm ending the shared session.'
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
	'a saved view can appear before Gateway but never admits a caller and is erased when Gateway names another owner',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const host = {
			acceptSignIn: Effect.succeedNone,
			endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
			hasSession: Option.none(),
			leavesForSignIn: false,
			read: Effect.succeed(github),
			recordFirstValue: Function.constant(Effect.void),
			snapshot: Option.some(fixture.host)
		} satisfies AccountHost
		const admitted = yield* mount(Layer.succeed(Host, host))
		yield* AtomRegistry.getResult(admitted.registry, admitted.lifecycle.account)
		yield* admitted.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
		const answer = yield* Deferred.make<typeof github>()
		const reopening = yield* mount(Layer.succeed(Host, {...host, read: Deferred.await(answer)}))
		const copy = reopening.lifecycle.snapshot(Schema.String)
		assert.isTrue(reopening.registry.get(reopening.lifecycle.canReopen))
		const page = yield* mount(Layer.succeed(Host, {...host, leavesForSignIn: true, read: Deferred.await(answer)}))
		assert.isFalse(page.registry.get(page.lifecycle.canReopen))
		assert.deepStrictEqual(
			yield* copy.load,
			Option.some({savedAt: yield* DateTime.now, signOut: true, value: 'Own flight'})
		)
		assert.isTrue(AsyncResult.isInitial(reopening.registry.get(reopening.lifecycle.account)))

		const other = Account.make(Struct.assign(github, {id: UserId.make('github:2')}))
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
			endSession: pipe(revoked, Ref.set(true), Effect.as(SignOutOutcome.make({local: 'ended', remote: 'confirmed'}))),
			hasSession: Option.none(),
			leavesForSignIn: false,
			read: Effect.flatMap(Ref.get(revoked), out => {
				if (out) {
					return Effect.fail(AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})}))
				}
				return Effect.succeed(github)
			}),
			recordFirstValue: Function.constant(Effect.void),
			snapshot: Option.some(fixture.host)
		} satisfies AccountHost
		const active = yield* mount(Layer.succeed(Host, host))
		yield* AtomRegistry.getResult(active.registry, active.lifecycle.account)
		yield* active.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
		yield* active.lifecycle.signOut
		const disconnected = yield* mount(
			Layer.succeed(Host, {
				...host,
				read: Effect.fail(AuthError.make({message: 'Offline', reason: AuthReason.cases.Unavailable.make({})}))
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
			Option.some(SignOutOutcome.make({local: 'ended', remote: 'confirmed'}))
		)
		assert.deepStrictEqual(yield* disconnected.lifecycle.snapshot(Schema.String).load, Option.none())
	})
)

it.effect(
	'a browser sign-in leaves for Gateway only after retiring the previous copy',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const departing = yield* Deferred.make<void>()
		const host = {
			acceptSignIn: Effect.as(Deferred.succeed(departing, undefined), Option.none()),
			endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
			hasSession: Option.none(),
			leavesForSignIn: true,
			read: Effect.succeed(github),
			recordFirstValue: Function.constant(Effect.void),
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
	'a browser reopening during sign-out does not reuse the cookie that Gateway has not cleared yet',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const started = yield* Deferred.make<void>()
		const ended = yield* Deferred.make<void>()
		const host = {
			acceptSignIn: Effect.succeedNone,
			endSession: Deferred.succeed(started, undefined).pipe(
				Effect.andThen(Effect.interruptible(Deferred.await(ended))),
				Effect.as(SignOutOutcome.make({local: 'unconfirmed', remote: 'unconfirmed'}))
			),
			hasSession: Option.none(),
			leavesForSignIn: false,
			read: Effect.succeed(github),
			recordFirstValue: Function.constant(Effect.void),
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

// Alice's copy on a phone that relaunches out of reach: her account has not answered, and the next write to disk waits until it is let through.
const relaunched = Effect.fnUntraced(function* (options: {readonly leavesForSignIn: boolean}) {
	const fixture = snapshotFixture()
	const host = {
		acceptSignIn: Effect.succeedNone,
		endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
		hasSession: Option.none(),
		leavesForSignIn: options.leavesForSignIn,
		read: Effect.succeed(github),
		recordFirstValue: Function.constant(Effect.void),
		snapshot: Option.some(fixture.host)
	} satisfies AccountHost
	const before = yield* mount(Layer.succeed(Host, host))
	yield* AtomRegistry.getResult(before.registry, before.lifecycle.account)
	yield* before.lifecycle.snapshot(Schema.String).save(0, 'Alice, page 2')

	const answer = yield* Deferred.make<Account, AuthError>()
	const waiting = yield* Deferred.make<void>()
	const release = yield* Deferred.make<void>()
	const held = yield* Ref.make(false)
	const storage = {
		...fixture.host.storage,
		write: Effect.fnUntraced(function* (entry: SnapshotEntry, text: string) {
			if (entry === 'copy' && (yield* Ref.get(held))) {
				yield* Deferred.succeed(waiting, undefined)
				yield* Deferred.await(release)
			}
			yield* fixture.host.storage.write(entry, text)
		})
	} satisfies SnapshotStorage
	const app = yield* mount(
		Layer.succeed(Host, {...host, read: Deferred.await(answer), snapshot: Option.some({...fixture.host, storage})})
	)
	const copy = app.lifecycle.snapshot(Schema.String)
	assert.strictEqual(Option.getOrThrow(yield* copy.load).value, 'Alice, page 2')
	return {answer, app, copy, entries: fixture.entries, held, release, waiting}
})

it.effect(
	'an iPhone goes on writing the copy it reopened, for its owner and in its epoch, and a page does not',
	Effect.fnUntraced(function* () {
		const phone = yield* relaunched({leavesForSignIn: false})
		const epoch = MutableHashMap.get(phone.entries, 'epoch')
		yield* phone.copy.save(0, 'Alice, page 5')
		const saved = Option.getOrThrow(yield* phone.copy.load)
		assert.deepStrictEqual([saved.value, saved.signOut], ['Alice, page 5', true])
		assert.deepStrictEqual(MutableHashMap.get(phone.entries, 'epoch'), epoch)
		// Someone else's epoch on disk is never written over.
		const text = MutableHashMap.get(phone.entries, 'copy')
		MutableHashMap.set(phone.entries, 'epoch', 'another epoch')
		yield* phone.copy.save(0, 'Alice, page 6')
		assert.deepStrictEqual(MutableHashMap.get(phone.entries, 'copy'), text)
		assert.deepStrictEqual(MutableHashMap.get(phone.entries, 'epoch'), Option.some('another epoch'))

		const page = yield* relaunched({leavesForSignIn: true})
		const before = MutableHashMap.get(page.entries, 'copy')
		yield* page.copy.save(0, 'Alice, page 5')
		assert.deepStrictEqual(MutableHashMap.get(page.entries, 'copy'), before)
	})
)

it.effect(
	'a save still waiting when someone else signs in never brings the first reader’s copy back',
	Effect.fnUntraced(function* () {
		const phone = yield* relaunched({leavesForSignIn: false})
		yield* Ref.set(phone.held, true)
		const first = yield* Effect.forkChild(phone.copy.save(0, 'Alice, page 5'), {startImmediately: true})
		yield* Deferred.await(phone.waiting)
		const second = yield* Effect.forkChild(phone.copy.save(0, 'Alice, page 6'), {startImmediately: true})
		const bob = Account.make({id: UserId.make('github:2'), name: 'Bob', signOut: true})
		yield* Deferred.succeed(phone.answer, bob)
		yield* Deferred.succeed(phone.release, undefined)
		yield* Fiber.joinAll([first, second])
		assert.deepStrictEqual(yield* AtomRegistry.getResult(phone.app.registry, phone.app.lifecycle.account), bob)
		yield* phone.copy.save(0, 'Alice, page 7')
		assert.strictEqual(MutableHashMap.size(phone.entries), 0)

		const generation = phone.app.registry.get(phone.app.lifecycle.credentials)
		yield* phone.copy.save(generation, 'Bob, page 1')
		const own = MutableHashMap.get(phone.entries, 'copy')
		yield* phone.copy.save(0, 'Alice, page 8')
		assert.deepStrictEqual(MutableHashMap.get(phone.entries, 'copy'), own)
		assert.isTrue(Option.exists(own, text => String.includes(text, 'Bob, page 1') && String.includes(text, 'github:2')))
	})
)

it.effect(
	'a save still waiting at sign-out leaves nothing behind',
	Effect.fnUntraced(function* () {
		const phone = yield* relaunched({leavesForSignIn: false})
		yield* Ref.set(phone.held, true)
		const first = yield* Effect.forkChild(phone.copy.save(0, 'Alice, page 5'), {startImmediately: true})
		yield* Deferred.await(phone.waiting)
		const second = yield* Effect.forkChild(phone.copy.save(0, 'Alice, page 6'), {startImmediately: true})
		const leaving = yield* Effect.forkChild(phone.app.lifecycle.signOut, {startImmediately: true})
		yield* Deferred.succeed(phone.release, undefined)
		yield* Fiber.joinAll([first, second])
		yield* Fiber.join(leaving)
		yield* phone.copy.save(0, 'Alice, page 7')
		assert.isFalse(MutableHashMap.has(phone.entries, 'copy'))
		assert.isFalse(MutableHashMap.has(phone.entries, 'epoch'))
	})
)

it.effect(
	'a save already waiting when a read is refused never writes the cleared copy back, and the next answer saves again',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const answers = yield* Queue.unbounded<Account>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'unconfirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read: Queue.take(answers),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: Option.some(fixture.host)
			})
		)
		const copy = app.lifecycle.snapshot(Schema.String)
		const kept = Effect.sync(() => MutableHashMap.get(fixture.entries, 'copy'))
		yield* Queue.offer(answers, github)
		yield* AtomRegistry.getResult(app.registry, app.lifecycle.account)
		const generation = app.registry.get(app.lifecycle.credentials)
		yield* copy.save(generation, 'private')
		assert.isTrue(Option.isSome(yield* kept))

		const release = yield* Deferred.make<void>()
		const writing = yield* Effect.forkChild(app.lifecycle.commit(generation, Deferred.await(release)), {
			startImmediately: true
		})
		const refusing = yield* Effect.forkChild(app.lifecycle.refuseSnapshot(generation), {startImmediately: true})
		const saving = yield* Effect.forkChild(Effect.asVoid(copy.save(generation, 'private')), {startImmediately: true})
		yield* Deferred.succeed(release, undefined)
		yield* Effect.forEach([writing, refusing, saving], Fiber.join, {concurrency: 1, discard: true})
		assert.isTrue(Option.isNone(yield* kept))

		app.lifecycle.check()
		yield* Queue.offer(answers, github)
		yield* Effect.yieldNow
		yield* copy.save(generation, 'read again')
		assert.isTrue(Option.isSome(yield* kept))

		// The same person named again by an answer already waiting, before or after the refusal, does not let the old save through.
		for (const first of ['answer', 'refusal'] as const) {
			const held = yield* Deferred.make<void>()
			const holding = yield* Effect.forkChild(app.lifecycle.commit(generation, Deferred.await(held)), {
				startImmediately: true
			})
			const refuse = Effect.forkChild(app.lifecycle.refuseSnapshot(generation), {startImmediately: true})
			const answer = Effect.gen(function* () {
				app.lifecycle.check()
				yield* Queue.offer(answers, github)
				yield* Effect.forEach(Array.range(1, 10), () => Effect.yieldNow, {concurrency: 1, discard: true})
			})
			const early = yield* first === 'answer' ? Effect.andThen(answer, refuse) : Effect.tap(refuse, () => answer)
			const late = yield* Effect.forkChild(Effect.asVoid(copy.save(generation, 'private')), {startImmediately: true})
			yield* Deferred.succeed(held, undefined)
			yield* Effect.forEach([holding, early, late], Fiber.join, {concurrency: 1, discard: true})
			assert.isTrue(Option.isNone(yield* kept), first)
			app.lifecycle.check()
			yield* Queue.offer(answers, github)
			yield* Effect.forEach(Array.range(1, 10), () => Effect.yieldNow, {concurrency: 1, discard: true})
			yield* copy.save(generation, `read after ${first}`)
			assert.isTrue(Option.isSome(yield* kept), first)
		}
	})
)

it.effect(
	'an answer that waits for a save to finish still counts, and a newer check has the last word',
	Effect.fnUntraced(function* () {
		const refusal = Effect.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})}))
		const someone = Effect.succeed(Account.make(Struct.assign(github, {id: UserId.make('github:2')})))
		for (const answer of [
			{first: refusal, last: Option.none(), second: Effect.never},
			{first: refusal, last: Option.some(github), second: Effect.succeed(github)},
			{first: someone, last: Option.none(), second: refusal}
		]) {
			const fixture = snapshotFixture()
			const answers = yield* Queue.unbounded<Effect.Effect<Account, AuthError>>()
			const app = yield* mount(
				Layer.succeed(Host, {
					acceptSignIn: Effect.succeedNone,
					endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'unconfirmed'})),
					hasSession: Option.none(),
					leavesForSignIn: false,
					read: Effect.flatten(Queue.take(answers)),
					recordFirstValue: Function.constant(Effect.void),
					snapshot: Option.some(fixture.host)
				})
			)
			yield* Queue.offer(answers, Effect.succeed(github))
			yield* AtomRegistry.getResult(app.registry, app.lifecycle.account)
			const generation = app.registry.get(app.lifecycle.credentials)
			yield* app.lifecycle.snapshot(Schema.String).save(generation, 'private')

			const release = yield* Deferred.make<void>()
			const writing = yield* Effect.forkChild(app.lifecycle.commit(generation, Deferred.await(release)), {
				startImmediately: true
			})
			app.lifecycle.check()
			yield* Queue.offer(answers, answer.first)
			yield* TestClock.adjust('1 second')
			app.lifecycle.check()
			yield* Queue.offer(answers, answer.second)
			yield* TestClock.adjust('1 second')
			yield* Deferred.succeed(release, undefined)
			yield* Fiber.join(writing)
			yield* TestClock.adjust('1 second')
			assert.isTrue(Option.isNone(MutableHashMap.get(fixture.entries, 'copy')))
			assert.deepStrictEqual(AsyncResult.value(app.registry.get(app.lifecycle.account)), answer.last)
		}
	})
)

it.effect(
	'a device that never says whether it holds a session does not hold a refusal back',
	Effect.fnUntraced(function* () {
		const asking = yield* Effect.forkChild(
			accountState(
				{
					acceptSignIn: Effect.succeedNone,
					endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'unconfirmed'})),
					hasSession: Option.some(Effect.never),
					leavesForSignIn: false,
					read: Effect.never,
					recordFirstValue: Function.constant(Effect.void),
					snapshot: Option.none()
				},
				AtomRegistry.make(),
				Function.constVoid
			).refusedSession,
			{startImmediately: true}
		)
		yield* TestClock.adjust('2 seconds')
		assert.deepStrictEqual(asking.pollUnsafe(), Exit.succeed(false))
	})
)

it.effect(
	'a changed access drops the view and its copy at once, even for the same person, and stays empty until they are named again',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const replies = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: true,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: Option.some(fixture.host)
			})
		)
		yield* Queue.offer(replies, Effect.succeed(github))
		yield* AtomRegistry.getResult(app.registry, app.lifecycle.account)
		yield* app.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
		assert.isTrue(MutableHashMap.has(fixture.entries, 'copy'))

		yield* app.lifecycle.readmit(0)
		assert.isFalse(MutableHashMap.has(fixture.entries, 'copy'))
		assert.isTrue(app.registry.get(app.lifecycle.blocked))
		assert.strictEqual(app.registry.get(app.lifecycle.credentials), 1)
		// Every pane of the page hears the same change: only the first lets it in anew.
		yield* app.lifecycle.readmit(0)
		assert.strictEqual(app.registry.get(app.lifecycle.credentials), 1)

		yield* Queue.offer(replies, Effect.succeed(github))
		const answers = yield* AtomRegistry.toStream(app.registry, app.lifecycle.account).pipe(
			Stream.filter(answer => !AsyncResult.isInitial(answer)),
			Stream.map(AsyncResult.isSuccess),
			Stream.takeUntil(Function.identity),
			Stream.runCollect
		)
		assert.deepStrictEqual(answers, [true])
		assert.isFalse(app.registry.get(app.lifecycle.blocked))
		assert.isFalse(app.registry.get(app.lifecycle.signInRequested))
		app.lifecycle.requestSignIn()
		assert.isTrue(app.registry.get(app.lifecycle.signInRequested))
	})
)
