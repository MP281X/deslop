import {assert, it} from '@effect/vitest'

import {
	Array,
	Struct,
	Number,
	Context,
	DateTime,
	Deferred,
	Effect,
	Fiber,
	Function,
	Layer,
	MutableHashMap,
	Option,
	Queue,
	Ref,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {accountLifecycle} from '#client/account.ts'
import type {AccountHost} from '#client/account.ts'
import {SnapshotError} from '#client/snapshot.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {AuthError, UserId} from '#shared/auth.ts'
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
			hasSession: Effect.succeed(true),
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
				endSession: Effect.void,
				leavesForSignIn: false,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Effect.fnUntraced(function* (value: FirstValue) {
					yield* Queue.offer(samples, value)
				}),
				snapshot: snapshotFixture().host
			})
		)
		yield* Queue.offer(replies, Effect.fail(AuthError.make({message: 'Refused', reason: 'Refused'})))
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

		yield* app.lifecycle.readmit(app.registry.get(app.lifecycle.credentials))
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
				endSession: Effect.void,
				leavesForSignIn: false,
				read: pipe(reads, Queue.offer(undefined), Effect.andThen(Effect.flatten(Queue.take(answers)))),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: snapshotFixture().host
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
		yield* Fiber.join(signingOut)
		yield* Queue.offer(answers, Effect.succeed(tailnet))
		yield* Deferred.succeed(late, github)
		const admitted = yield* AtomRegistry.toStream(app.registry, app.lifecycle.account).pipe(
			Stream.filter(AsyncResult.isSuccess),
			Stream.runHead
		)
		assert.deepStrictEqual(Option.flatMap(admitted, AsyncResult.value), Option.some(tailnet))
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
				endSession: Effect.void,
				leavesForSignIn: false,
				read: Effect.succeed(tailnet),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: snapshotFixture().host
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
	'a sign-out empties the screen and its copy before Gateway is asked, and says what Gateway did not confirm',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const asked = yield* Deferred.make<void>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.andThen(
					Deferred.await(asked),
					AuthError.make({message: 'Gateway did not hear it', reason: 'Unavailable'})
				),
				leavesForSignIn: false,
				read: Effect.succeed(github),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: fixture.host
			})
		)
		yield* AtomRegistry.getResult(app.registry, app.lifecycle.account)
		yield* app.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
		assert.isTrue(MutableHashMap.has(fixture.entries, 'copy'))
		const signingOut = yield* Effect.forkChild(app.lifecycle.signOut, {startImmediately: true})
		yield* Effect.yieldNow
		assert.isFalse(MutableHashMap.has(fixture.entries, 'copy'))
		assert.isTrue(AsyncResult.isInitial(app.registry.get(app.lifecycle.account)))
		assert.isTrue(app.registry.get(app.lifecycle.blocked))
		yield* Deferred.succeed(asked, undefined)
		assert.strictEqual((yield* Effect.flip(Fiber.join(signingOut))).reason, 'Unavailable')
		// Only the server knows whether the session ended, so it is asked anew.
		assert.deepStrictEqual(yield* AtomRegistry.getResult(app.registry, app.lifecycle.account), github)
	})
)

it.effect(
	'approval after refusal reopens reads once',
	Effect.fnUntraced(function* () {
		const checked = yield* Deferred.make<typeof github>()
		const replies = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.void,
				leavesForSignIn: false,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: snapshotFixture().host
			})
		)
		yield* Queue.offer(replies, Effect.fail(AuthError.make({message: 'Approval required', reason: 'Refused'})))
		assert.instanceOf(yield* Effect.flip(AtomRegistry.getResult(app.registry, app.lifecycle.account)), AuthError)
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
	})
)

it.effect(
	'a saved view can appear before Gateway but never admits a caller and is erased when Gateway names another owner',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const host = {
			acceptSignIn: Effect.succeedNone,
			endSession: Effect.void,
			leavesForSignIn: false,
			read: Effect.succeed(github),
			recordFirstValue: Function.constant(Effect.void),
			snapshot: fixture.host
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
			Option.some({owner: UserId.make('github:1'), savedAt: yield* DateTime.now, value: 'Own flight'})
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
	'a browser sign-in leaves for Gateway only after retiring the previous copy',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const departing = yield* Deferred.make<void>()
		const host = {
			acceptSignIn: Effect.as(Deferred.succeed(departing, undefined), Option.none()),
			endSession: Effect.void,
			leavesForSignIn: true,
			read: Effect.succeed(github),
			recordFirstValue: Function.constant(Effect.void),
			snapshot: fixture.host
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

// Alice's copy on a phone that relaunches out of reach: her account has not answered, and the next write to disk waits until it is let through.
const relaunched = Effect.fnUntraced(function* (options: {readonly leavesForSignIn: boolean}) {
	const fixture = snapshotFixture()
	const host = {
		acceptSignIn: Effect.succeedNone,
		endSession: Effect.void,
		leavesForSignIn: options.leavesForSignIn,
		read: Effect.succeed(github),
		recordFirstValue: Function.constant(Effect.void),
		snapshot: fixture.host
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
		Layer.succeed(Host, {...host, read: Deferred.await(answer), snapshot: {...fixture.host, storage}})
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
		assert.strictEqual(saved.value, 'Alice, page 5')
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
				endSession: Effect.void,
				leavesForSignIn: false,
				read: Queue.take(answers),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: fixture.host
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
		const refusal = Effect.fail(AuthError.make({message: 'Refused', reason: 'Refused'}))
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
					endSession: Effect.void,
					leavesForSignIn: false,
					read: Effect.flatten(Queue.take(answers)),
					recordFirstValue: Function.constant(Effect.void),
					snapshot: fixture.host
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
	'a changed access drops the view and its copy at once, even for the same person, and stays empty until they are named again',
	Effect.fnUntraced(function* () {
		const fixture = snapshotFixture()
		const replies = yield* Queue.unbounded<Effect.Effect<typeof github, AuthError>>()
		const app = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.void,
				leavesForSignIn: true,
				read: Effect.flatten(Queue.take(replies)),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: fixture.host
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
	})
)

const signInAsked = AuthError.make({message: 'Sign in first', reason: 'SignIn'})

// A device that was let in as `owner` and saved a copy, then opened again to `answers`.
const refusedLater = Effect.fnUntraced(function* (owner: Account, options: {readonly leavesForSignIn: boolean}) {
	const fixture = snapshotFixture()
	const answers = yield* Queue.unbounded<Effect.Effect<Account, AuthError>>()
	const host = {
		acceptSignIn: Effect.succeedSome(Effect.void),
		endSession: Effect.void,
		leavesForSignIn: options.leavesForSignIn,
		read: Effect.succeed(owner),
		recordFirstValue: Function.constant(Effect.void),
		snapshot: fixture.host
	} satisfies AccountHost
	const before = yield* mount(Layer.succeed(Host, host))
	yield* AtomRegistry.getResult(before.registry, before.lifecycle.account)
	yield* before.lifecycle.snapshot(Schema.String).save(0, 'Own flight')
	const locked = yield* Ref.make(false)
	const storage = {
		...fixture.host.storage,
		read: Effect.fnUntraced(function* (entry: SnapshotEntry) {
			if (yield* Ref.get(locked)) return yield* SnapshotError.make({cause: 'The iPhone is locked'})
			return yield* fixture.host.storage.read(entry)
		})
	} satisfies SnapshotStorage
	const app = yield* mount(
		Layer.succeed(Host, {...host, read: Effect.flatten(Queue.take(answers)), snapshot: {...fixture.host, storage}})
	)
	return {
		answer: Effect.fnUntraced(function* (next: Effect.Effect<Account, AuthError>) {
			app.lifecycle.check()
			yield* Queue.offer(answers, next)
			yield* Effect.forEach(Array.range(1, 20), () => Effect.yieldNow, {concurrency: 1, discard: true})
		}),
		app,
		copy: app.lifecycle.snapshot(Schema.String),
		entries: fixture.entries,
		locked
	}
})

it.effect(
	'an iPhone the tailnet let in keeps its copy while it is outside, and goes on by itself once it is back',
	Effect.fnUntraced(function* () {
		for (const first of ['answer', 'copy'] as const) {
			const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
			if (first === 'copy') yield* phone.copy.load
			yield* phone.answer(Effect.fail(signInAsked))
			assert.strictEqual(Option.getOrThrow(yield* phone.copy.load).value, 'Own flight')
			yield* phone.answer(Effect.fail(signInAsked))
			assert.isTrue(phone.app.registry.get(phone.app.lifecycle.outside))
			assert.isTrue(phone.app.registry.get(phone.app.lifecycle.canReopen))
			assert.isFalse(phone.app.registry.get(phone.app.lifecycle.reachable))
			assert.isTrue(MutableHashMap.has(phone.entries, 'copy'))
			// A server that cannot tell says nothing of where the iPhone is.
			yield* phone.answer(Effect.fail(AuthError.make({message: 'Away', reason: 'Unavailable'})))
			assert.isTrue(phone.app.registry.get(phone.app.lifecycle.outside))
			assert.isFalse(phone.app.registry.get(phone.app.lifecycle.reachable))

			yield* phone.answer(Effect.succeed(tailnet))
			assert.deepStrictEqual(
				AsyncResult.value(phone.app.registry.get(phone.app.lifecycle.account)),
				Option.some(tailnet)
			)
			assert.isFalse(phone.app.registry.get(phone.app.lifecycle.outside))
			assert.isTrue(phone.app.registry.get(phone.app.lifecycle.reachable))
			// Nothing started over, so no screen came between.
			assert.strictEqual(phone.app.registry.get(phone.app.lifecycle.credentials), 0)
			assert.isTrue(MutableHashMap.has(phone.entries, 'copy'))

			yield* phone.answer(Effect.fail(signInAsked))
			assert.isTrue(phone.app.registry.get(phone.app.lifecycle.outside))
			assert.deepStrictEqual(
				AsyncResult.value(phone.app.registry.get(phone.app.lifecycle.account)),
				Option.some(tailnet)
			)
			yield* phone.app.lifecycle.signOut
			assert.strictEqual(MutableHashMap.size(phone.entries), 0)
			yield* phone.answer(Effect.fail(signInAsked))
			assert.isFalse(phone.app.registry.get(phone.app.lifecycle.outside))
			assert.deepStrictEqual(
				AsyncResult.error(phone.app.registry.get(phone.app.lifecycle.account)),
				Option.some(signInAsked)
			)
		}
	})
)

it.effect(
	'an iPhone with nothing saved is let in by itself once the tailnet is back',
	Effect.fnUntraced(function* () {
		const answers = yield* Queue.unbounded<Effect.Effect<Account, AuthError>>()
		yield* Queue.offerAll(answers, [Effect.fail(signInAsked), Effect.succeed(tailnet)])
		const phone = yield* mount(
			Layer.succeed(Host, {
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.void,
				leavesForSignIn: false,
				read: Effect.flatten(Queue.take(answers)),
				recordFirstValue: Function.constant(Effect.void),
				snapshot: snapshotFixture().host
			})
		)
		const shown = yield* AtomRegistry.toStream(phone.registry, phone.lifecycle.account).pipe(
			Stream.filter(result => !AsyncResult.isInitial(result)),
			Stream.map(AsyncResult.value),
			Stream.take(2),
			Stream.runCollect
		)
		assert.deepStrictEqual(shown, [Option.none(), Option.some(tailnet)])
	})
)

it.effect(
	'signing in while outside the tailnet keeps the copy for its owner and nobody else',
	Effect.fnUntraced(function* () {
		const session = AuthError.make({message: 'No access', reason: 'Refused'})
		const bob = Account.make(Struct.assign(github, {id: UserId.make('github:2')}))
		for (const signedIn of [
			{answer: Effect.succeed(github), kept: true},
			{answer: Effect.succeed(bob), kept: false},
			{answer: Effect.fail(session), kept: false}
		] as const) {
			// Also where the launch could not read it.
			for (const locked of [false, true]) {
				const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
				yield* Ref.set(phone.locked, locked)
				yield* phone.copy.load
				yield* phone.answer(Effect.fail(signInAsked))
				assert.isTrue(yield* phone.app.lifecycle.authenticate)
				assert.isTrue(MutableHashMap.has(phone.entries, 'copy'))
				yield* Ref.set(phone.locked, false)
				yield* phone.answer(signedIn.answer)
				assert.strictEqual(MutableHashMap.has(phone.entries, 'copy'), signedIn.kept)
			}
		}
	})
)

it.effect(
	'a sign-in goes on, copy and all, where the tailnet let the iPhone in meanwhile',
	Effect.fnUntraced(function* () {
		const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
		yield* phone.copy.load
		yield* phone.answer(Effect.fail(signInAsked))
		yield* phone.answer(Effect.succeed(tailnet))
		assert.isFalse(phone.app.registry.get(phone.app.lifecycle.outside))
		assert.isTrue(yield* phone.app.lifecycle.authenticate)
		yield* phone.answer(Effect.succeed(github))
		assert.isTrue(MutableHashMap.has(phone.entries, 'copy'))
	})
)

it.effect(
	'an outage while the sign-in screen waits still starts everything anew once the tailnet lets the iPhone in',
	Effect.fnUntraced(function* () {
		const phone = yield* refusedLater(github, {leavesForSignIn: false})
		yield* phone.answer(Effect.fail(signInAsked))
		const refused = phone.app.registry.get(phone.app.lifecycle.credentials)
		yield* phone.answer(Effect.fail(AuthError.make({message: 'Away', reason: 'Unavailable'})))
		assert.deepStrictEqual(
			AsyncResult.error(phone.app.registry.get(phone.app.lifecycle.account)),
			Option.some(signInAsked)
		)
		yield* phone.answer(Effect.succeed(tailnet))
		assert.isAbove(phone.app.registry.get(phone.app.lifecycle.credentials), refused)
	})
)

it.effect(
	'a refusal clears the copy of a session, of a browser, of someone else and of an account that is refused by name',
	Effect.fnUntraced(function* () {
		const refusedByName = AuthError.make({message: 'No access', reason: 'Refused'})
		const bob = Account.make(Struct.assign(tailnet, {id: UserId.make('github:2')}))
		const refusals = [
			{answer: Effect.fail(signInAsked), leavesForSignIn: false, owner: github},
			{answer: Effect.fail(signInAsked), leavesForSignIn: true, owner: tailnet},
			{answer: Effect.fail(refusedByName), leavesForSignIn: false, owner: tailnet},
			{answer: Effect.succeed(bob), leavesForSignIn: false, owner: tailnet}
		] as const
		// Also after a while outside, where the device keeps it at first.
		for (const pair of Array.flatMap(refusals, refusal =>
			Array.cartesian([refusal], refusal.owner.signOut || refusal.leavesForSignIn ? [false] : [false, true])
		)) {
			const [refusal, outside] = pair
			const device = yield* refusedLater(refusal.owner, refusal)
			yield* device.copy.load
			if (outside) yield* device.answer(Effect.fail(signInAsked))
			yield* device.answer(refusal.answer)
			assert.isFalse(device.app.registry.get(device.app.lifecycle.outside))
			assert.strictEqual(MutableHashMap.size(device.entries), 0)
			assert.deepStrictEqual(yield* device.copy.load, Option.none())
		}
	})
)

it.effect(
	'what this version cannot show, or was too large to save, stays with its files for the person the tailnet let in',
	Effect.fnUntraced(function* () {
		for (const pair of Array.cartesian([tailnet, github], ['of another version', 'too large'] as const)) {
			const [owner, unshown] = pair
			const phone = yield* refusedLater(owner, {leavesForSignIn: false})
			yield* phone.app.lifecycle.snapshot(Schema.Finite).load
			if (unshown === 'too large') {
				yield* phone.answer(Effect.succeed(owner))
				assert.isFalse(yield* phone.copy.save(0, String.repeat('flight', 300_000)))
			}
			yield* phone.answer(Effect.fail(signInAsked))
			assert.strictEqual(phone.app.registry.get(phone.app.lifecycle.outside), !owner.signOut)
			assert.strictEqual(MutableHashMap.has(phone.entries, 'epoch'), !owner.signOut)
		}
	})
)

it.effect(
	'a refusal while the iPhone is locked loses nothing, before the copy is looked for or after',
	Effect.fnUntraced(function* () {
		for (const first of ['answer', 'copy'] as const) {
			const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
			yield* Ref.set(phone.locked, true)
			if (first === 'copy') assert.deepStrictEqual(yield* phone.copy.load, Option.none())
			yield* phone.answer(Effect.fail(signInAsked))
			yield* Ref.set(phone.locked, false)
			yield* phone.answer(Effect.fail(signInAsked))
			assert.isTrue(phone.app.registry.get(phone.app.lifecycle.outside))
			assert.isTrue(MutableHashMap.has(phone.entries, 'copy'))
		}
	})
)

it.effect(
	'a copy no launch could read stays for the person it is of, and is cleared before anyone else is let in',
	Effect.fnUntraced(function* () {
		const bob = Account.make(Struct.assign(tailnet, {id: UserId.make('github:2')}))
		for (const pair of Array.cartesian([tailnet, bob], [
			'locked',
			'locked and refused',
			'of another version',
			'too large'
		] as const)) {
			const [next, start] = pair
			const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
			if (start === 'too large') yield* phone.copy.save(0, String.repeat('flight', 300_000))
			yield* Ref.set(phone.locked, start === 'locked' || start === 'locked and refused')
			yield* phone.app.lifecycle.snapshot(Schema.Finite).load
			if (start === 'locked and refused') yield* phone.answer(Effect.fail(signInAsked))
			yield* Ref.set(phone.locked, false)
			yield* phone.answer(Effect.succeed(next))
			assert.deepStrictEqual(AsyncResult.value(phone.app.registry.get(phone.app.lifecycle.account)), Option.some(next))
			assert.strictEqual(MutableHashMap.has(phone.entries, 'epoch'), next === tailnet)
			assert.strictEqual(MutableHashMap.has(phone.entries, 'copy'), next === tailnet)
		}
	})
)

it.effect(
	'someone let in while the iPhone is locked is rid of the copy of another once it can be read, by a save or a refusal',
	Effect.fnUntraced(function* () {
		const bob = Account.make(Struct.assign(tailnet, {id: UserId.make('github:2')}))
		for (const next of ['save', 'refusal'] as const) {
			const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
			const epoch = MutableHashMap.get(phone.entries, 'epoch')
			yield* Ref.set(phone.locked, true)
			yield* phone.copy.load
			yield* phone.answer(Effect.succeed(bob))
			yield* Ref.set(phone.locked, false)
			if (next === 'save') {
				assert.isTrue(yield* phone.copy.save(0, 'Their flight'))
				assert.notDeepEqual(MutableHashMap.get(phone.entries, 'epoch'), epoch)
			} else {
				yield* phone.answer(Effect.fail(signInAsked))
				assert.strictEqual(MutableHashMap.size(phone.entries), 0)
			}
		}
	})
)

it.effect(
	'files kept under nobody’s name are cleared before anyone is let in',
	Effect.fnUntraced(function* () {
		const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
		MutableHashMap.remove(phone.entries, 'copy')
		yield* phone.copy.load
		yield* phone.answer(Effect.succeed(tailnet))
		assert.strictEqual(MutableHashMap.size(phone.entries), 0)
	})
)

it.effect(
	'a sign-out leads to the sign-in screen, though the iPhone is locked and nothing could be read since the launch',
	Effect.fnUntraced(function* () {
		const phone = yield* refusedLater(tailnet, {leavesForSignIn: false})
		yield* Ref.set(phone.locked, true)
		yield* phone.copy.load
		yield* phone.answer(Effect.fail(signInAsked))
		assert.isTrue(phone.app.registry.get(phone.app.lifecycle.outside))
		yield* phone.app.lifecycle.signOut
		yield* phone.answer(Effect.fail(signInAsked))
		assert.isFalse(phone.app.registry.get(phone.app.lifecycle.outside))
	})
)
