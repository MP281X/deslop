import {assert, it} from '@effect/vitest'

import type {Predicate} from 'effect'
import {
	Struct,
	Number,
	Context,
	Data,
	Deferred,
	Effect,
	Fiber,
	Filter,
	Function,
	Latch,
	Layer,
	MutableHashMap,
	MutableRef,
	Option,
	Queue,
	Schema,
	Stream,
	String
} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcClientError, RpcSerialization} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the query owns the subscription and its lifetime, without a UI
import {Query, UiRpc} from 'effect/ui'

import type {Standing} from './version.ts'

import {blockingFailure, isDeniedCause} from '#client/live-stream.ts'
import {WriteError} from '#client/protocol.ts'
import {Shell, layerShell, observeRead} from '#client/shell.ts'
import {outsideTailnet} from '#client/sign-out.ts'
import type {SnapshotEntry, SnapshotStorage} from '#client/snapshot.ts'
import {Account, AuthError, DEVELOPER} from '#shared/auth.ts'
import {layerRpcStreamClient} from '#shared/rpc.ts'

const Frames = Data.taggedEnum<RpcMessage.FromClientEncoded>()

const transport = Layer.mergeAll(
	Layer.mock(RpcClient.Protocol, {
		codecFor: () => assert.fail('Only the protocol fence is exercised'),
		send: () => Effect.void,
		supportsAck: false,
		supportsTransferables: false
	}),
	RpcSerialization.layerSchemaBinary(),
	layerRpcStreamClient
)

// What an app's RPC client is to the shell: a service and the runtime that holds it.
class Answering extends Context.Service<Answering, string>()('@deslop/runtime/client/shell.test/Answering') {
	static readonly runtime = Atom.runtime(Layer.succeed(this, 'answer'))
}

const CLOSED = RpcClientError.RpcClientError.make({reason: Socket.SocketCloseError.make({code: 1006})})

function testHost(
	read: Effect.Effect<Account, AuthError>,
	storage: Partial<SnapshotStorage> = {},
	options: {leavesForSignIn?: boolean; standing?: Effect.Effect<Option.Option<Standing>>} = {}
) {
	return Layer.provide(
		layerShell(
			transport,
			{
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.void,
				leavesForSignIn: options.leavesForSignIn ?? false,
				read,
				recordFirstValue: Function.constant(Effect.void),
				snapshot: {
					app: 'app',

					origin: 'https://app.example',
					storage: {read: () => Effect.succeedNone, remove: () => Effect.void, write: () => Effect.void, ...storage}
				}
			},
			options.standing ?? Effect.succeedNone
		),
		Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make(() => Effect.die('No HTTP expected'))
		)
	)
}

const host = testHost(Effect.succeed(Account.make(Struct.assign(DEVELOPER, {signOut: false}))))

it.effect(
	'the shell keeps transport services and fences the protocol from the previous account generation',
	Effect.fnUntraced(function* () {
		const services = yield* Layer.build(host)
		const shell = Context.get(services, Shell)
		const connection = yield* Layer.build(
			Context.get(services, AtomRegistry.AtomRegistry).get(Atom.readable(shell.protocol))
		)
		assert.isDefined(Context.get(connection, RpcSerialization.RpcSerialization))
		const protocol = Context.get(connection, RpcClient.Protocol)
		yield* protocol.send(0, Frames.Ping())

		yield* shell.signOut
		assert.isTrue(Schema.is(RpcClientError.RpcClientError)(yield* Effect.flip(protocol.send(0, Frames.Ping()))))
	})
)

const mount = Effect.fnUntraced(function* <A, R>(updates: Stream.Stream<A, never, R>) {
	const events = yield* Queue.unbounded<A>()
	const reader = yield* updates.pipe(
		Stream.runForEach(event => Queue.offer(events, event)),
		Effect.forkChild({startImmediately: true})
	)
	const next = Queue.take(events)
	return {
		detach: Fiber.interrupt(reader),
		next,
		until: Effect.fnUntraced(function* (test: Predicate.Predicate<A>) {
			return yield* Stream.fromQueue(events).pipe(Stream.filter(test), Stream.runHead, Effect.map(Option.getOrThrow))
		})
	}
})

class FirstReadError extends Schema.TaggedError<FirstReadError, {readonly brand: unique symbol}>()(
	'FirstReadError',
	{}
) {}

class Answer extends Query.StreamService<Answer>()('Test/Answer', {
	args: {part: Schema.String},
	error: Schema.Union([AuthError, UiRpc.UiRpcError, FirstReadError]),
	success: Schema.String
}) {}

it.layer(host)(test => {
	test.effect(
		'shares one opening, retries for the remaining pane, and stops when the last pane leaves',
		Effect.fnUntraced(function* () {
			const shell = yield* Shell
			const first = yield* Deferred.make<never, FirstReadError>()
			const recovered = yield* Deferred.make<string>()
			const closed = yield* Deferred.make<void>()
			const openings = MutableRef.make(0)
			const broken = Stream.suspend(() => {
				if (MutableRef.incrementAndGet(openings) === 1) return Stream.fromEffect(Deferred.await(first))
				return Stream.fromEffect(Deferred.await(recovered)).pipe(
					Stream.concat(Stream.never),
					Stream.ensuring(Deferred.succeed(closed, undefined))
				)
			})
			const read = yield* shell.stream(Answering, Answer, (_call, args) =>
				args.part === 'healthy' ? Stream.concat(Stream.make('healthy'), Stream.never) : broken
			)
			const readAtom = read({part: 'broken'})
			const healthyAtom = read({part: 'healthy'})
			const left = yield* mount(observeRead(readAtom, Function.identity))
			const otherReadAtom = read({part: 'broken'})
			const right = yield* mount(observeRead(Effect.succeed(otherReadAtom), Function.identity))
			const other = yield* mount(observeRead(healthyAtom, Function.identity))
			assert.isTrue(AsyncResult.isInitial(yield* left.next))
			assert.isTrue(AsyncResult.isInitial(yield* right.next))
			yield* TestClock.adjust('1 milli')
			assert.strictEqual(MutableRef.get(openings), 1)
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* other.until(AsyncResult.isSuccess))), 'healthy')

			yield* TestClock.adjust('59 seconds')
			yield* Deferred.fail(first, FirstReadError.make({}))
			assert.isTrue(AsyncResult.isFailure(yield* left.next))
			assert.isTrue(AsyncResult.isFailure(yield* right.next))
			const registry = yield* AtomRegistry.AtomRegistry
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(registry.get(healthyAtom))), 'healthy')

			yield* left.detach
			yield* Effect.sync(shell.retry)
			assert.isTrue((yield* right.next).waiting)
			yield* Deferred.succeed(recovered, 'recovered')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* right.next)), 'recovered')
			yield* TestClock.adjust('2 minutes')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(registry.get(otherReadAtom))), 'recovered')
			assert.strictEqual(MutableRef.get(openings), 2)

			yield* right.detach
			yield* Deferred.await(closed)
			yield* Effect.sync(shell.retry)
			assert.strictEqual(MutableRef.get(openings), 2)
		})
	)

	test.effect(
		'a phone keeps a mounted answer when the server refuses it and a retry asks anew',
		Effect.fnUntraced(function* () {
			const shell = yield* Shell
			const first = yield* Queue.unbounded<string, AuthError>()
			const next = yield* Queue.unbounded<string, AuthError>()
			const attempts = MutableRef.make(0)
			const attemptsStream = Stream.suspend(() => {
				if (MutableRef.incrementAndGet(attempts) === 1) return Stream.fromQueue(first)
				return Stream.fromQueue(next)
			})
			const readAtom = (yield* shell.stream(Answering, Answer, () => attemptsStream))({part: 'gate'})
			const pane = yield* mount(observeRead(readAtom, Function.identity))
			assert.isTrue(AsyncResult.isInitial(yield* pane.next))
			yield* Queue.offer(first, 'permitted')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* pane.next)), 'permitted')
			yield* Queue.fail(first, AuthError.make({message: 'Not allowed', reason: 'Refused'}))
			const refused = yield* pane.next
			assert.deepStrictEqual(AsyncResult.value(refused), Option.some('permitted'))
			assert.isFalse(Option.isSome(blockingFailure(refused)))
			yield* TestClock.adjust('2 seconds')
			yield* Effect.sync(shell.retry)
			yield* Queue.offer(next, 'authorized')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* pane.until(AsyncResult.isSuccess))), 'authorized')
		})
	)
})

it.effect(
	'a new credential generation cannot inherit a previous stream value or dispatch a waiting write',
	Effect.fnUntraced(function* () {
		const services = yield* Layer.build(host)
		const shell = Context.get(services, Shell)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		const opened = yield* Deferred.make<string>()
		class Opening extends Context.Service<Opening, string>()('@deslop/runtime/client/shell.test/Opening') {
			static readonly runtime = opened.pipe(Deferred.await, Layer.effect(this), Atom.runtime)
		}
		const sent = MutableRef.make(false)
		const write = yield* Effect.forkChild(
			shell.write(Opening, () => Effect.sync(() => MutableRef.set(sent, true))),
			{startImmediately: true}
		)
		const original = registry.get(shell.credentials)
		const sourceAtom = (yield* shell.stream(Answering, Answer, (_call, _get, read) =>
			read.generation === original ? Stream.concat(Stream.succeed('private'), Stream.never) : Stream.never
		))({part: 'value'})
		const wrappedAtom = Atom.readable(get => get(sourceAtom))
		yield* AtomRegistry.mount(registry, wrappedAtom)
		assert.strictEqual(yield* AtomRegistry.getResult(registry, wrappedAtom), 'private')
		yield* shell.signOut
		assert.deepStrictEqual(AsyncResult.value(registry.get(wrappedAtom)), Option.none())
		yield* Deferred.succeed(opened, 'replacement')
		assert.isTrue(Schema.is(AuthError)(yield* Effect.flip(Fiber.join(write))))
		assert.isFalse(MutableRef.get(sent))
	})
)

it.effect(
	'a live read opens again after a dropped connection and when its page starts over in the middle of an answer',
	Effect.fnUntraced(function* () {
		const services = yield* Layer.build(host)
		const shell = Context.get(services, Shell)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		yield* AtomRegistry.getResult(registry, shell.account)
		const dropped = MutableRef.make(false)
		const readAtom = (yield* shell.stream(Answering, Answer, (call, _get, read) =>
			Stream.suspend(() => {
				if (!MutableRef.getAndSet(dropped, true)) return Stream.fail(CLOSED)
				return Stream.concat(Stream.succeed(`${call} ${read.generation}`), Stream.never)
			})
		))({part: 'value'})
		yield* AtomRegistry.mount(registry, readAtom)
		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* AtomRegistry.getResult(registry, readAtom), 'answer 0')
		yield* shell.readmit(0)
		const answer = yield* AtomRegistry.toStream(registry, readAtom).pipe(
			Stream.filterMap(Filter.fromPredicateOption(AsyncResult.value)),
			Stream.runHead
		)
		assert.deepStrictEqual(answer, Option.some('answer 1'))
	})
)

it.effect(
	'an answer the app cannot read asks anew who the caller is, past a check already on its way, and a refusal then clears what was shown',
	Effect.fnUntraced(function* () {
		const refused = MutableRef.make(false)
		const answers = yield* Latch.make(true)
		const services = yield* Layer.build(
			testHost(
				Effect.suspend(() =>
					MutableRef.get(refused)
						? Effect.fail(AuthError.make({message: 'Not allowed', reason: 'Refused'}))
						: Effect.as(answers.await, Account.make(Struct.assign(DEVELOPER, {signOut: false})))
				),
				{},
				{leavesForSignIn: true}
			)
		)
		const shell = Context.get(services, Shell)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		yield* AtomRegistry.getResult(registry, shell.account)
		const ended = yield* Deferred.make<never>()
		const original = registry.get(shell.credentials)
		const readAtom = (yield* shell.stream(Answering, Answer, (call, _get, read) =>
			read.generation === original
				? Stream.concat(Stream.succeed(call), Stream.fromEffect(Deferred.await(ended)))
				: Stream.never
		))({part: 'value'})
		yield* AtomRegistry.mount(registry, readAtom)
		yield* AtomRegistry.getResult(registry, readAtom)

		yield* answers.close
		shell.check()
		yield* TestClock.adjust('1 second')
		MutableRef.set(refused, true)
		yield* Deferred.die(ended, yield* Effect.flip(Schema.decodeUnknownEffect(Schema.Never)('a refusal')))
		yield* TestClock.adjust('1 second')
		yield* answers.open
		yield* TestClock.adjust('1 second')
		assert.isTrue(registry.get(shell.account).pipe(blockingFailure, Option.getOrThrow, isDeniedCause))
		assert.deepStrictEqual(AsyncResult.value(registry.get(readAtom)), Option.none())
	})
)

it.effect(
	'a read refused only for want of the tailnet keeps its value, asks for nothing more and goes on once it is back',
	Effect.fnUntraced(function* () {
		const signInAsked = AuthError.make({message: 'Sign in first', reason: 'SignIn'})
		const outside = MutableRef.make(false)
		const opened = MutableRef.make(0)
		const disk = MutableHashMap.empty<SnapshotEntry, string>()
		const ended = yield* Deferred.make<never, AuthError>()
		const services = yield* Layer.build(
			testHost(
				Effect.suspend(() =>
					MutableRef.get(outside)
						? Effect.fail(signInAsked)
						: Effect.succeed(Account.make(Struct.assign(DEVELOPER, {signOut: false})))
				),
				{
					read: entry => Effect.sync(() => MutableHashMap.get(disk, entry)),
					write: (entry, text) => Effect.sync(() => MutableHashMap.set(disk, entry, text))
				}
			)
		)
		const shell = Context.get(services, Shell)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		yield* AtomRegistry.getResult(registry, shell.account)
		yield* shell.snapshot(Schema.String).save(0, 'answer')
		const readAtom = (yield* shell.stream(Answering, Answer, call =>
			Stream.suspend(() => {
				MutableRef.increment(opened)
				if (MutableRef.get(outside)) return Stream.fail(signInAsked)
				return Stream.concat(Stream.succeed(call), Stream.fromEffect(Deferred.await(ended)))
			})
		))({part: 'value'})
		yield* AtomRegistry.mount(registry, readAtom)
		assert.strictEqual(yield* AtomRegistry.getResult(registry, readAtom), 'answer')

		MutableRef.set(outside, true)
		yield* Deferred.fail(ended, signInAsked)
		yield* AtomRegistry.toStream(registry, shell.outside).pipe(Stream.filter(Function.identity), Stream.runHead)
		yield* Effect.yieldNow
		const asked = MutableRef.get(opened)
		registry.refresh(readAtom)
		yield* Effect.yieldNow
		assert.strictEqual(MutableRef.get(opened), asked)
		const read = registry.get(readAtom)
		assert.deepStrictEqual(AsyncResult.value(read), Option.some('answer'))
		assert.isTrue(AsyncResult.isFailure(read) && !isDeniedCause(read.cause))
		assert.strictEqual(
			yield* Effect.flip(shell.ask(Answering, () => Effect.die('Nothing is asked outside'))),
			outsideTailnet
		)

		MutableRef.set(outside, false)
		shell.check()
		yield* AtomRegistry.toStream(registry, readAtom).pipe(Stream.filter(AsyncResult.isSuccess), Stream.runHead)
		assert.strictEqual(MutableRef.get(opened), Number.increment(asked))
	})
)

it.effect(
	'a failed write says whether the change may have been made',
	Effect.fnUntraced(function* () {
		const shell = Context.get(yield* Layer.build(host), Shell)
		const unopened = RpcClientError.RpcClientError.make({
			reason: Socket.SocketOpenError.make({cause: 'The socket did not open', kind: 'Timeout'})
		})
		const unsent = yield* Effect.flip(shell.write(Answering, () => Effect.fail(unopened)))
		const unanswered = yield* Effect.flip(shell.write(Answering, () => Effect.fail(CLOSED)))
		assert.isTrue(Schema.is(WriteError)(unsent) && String.includes(unsent.message, 'nothing was changed'))
		assert.isTrue(Schema.is(WriteError)(unanswered) && String.includes(unanswered.message, 'Check if'))
	})
)

it.effect(
	'three panes share account checks while their sockets reconnect',
	Effect.fnUntraced(function* () {
		const checks = MutableRef.make(0)
		const services = yield* Layer.build(
			testHost(
				Effect.gen(function* () {
					yield* Effect.yieldNow
					MutableRef.increment(checks)
					return Account.make(Struct.assign(DEVELOPER, {signOut: false}))
				})
			)
		)
		const shell = Context.get(services, Shell)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		yield* AtomRegistry.getResult(registry, shell.account)
		yield* TestClock.adjust('1 millis')
		const original = registry.get(shell.account)
		const baseline = MutableRef.get(checks)
		yield* Effect.all([shell.checkDrop, shell.checkDrop, shell.checkDrop], {concurrency: 3})
		yield* TestClock.adjust('29 seconds')
		yield* shell.checkDrop
		assert.strictEqual(MutableRef.get(checks), Number.increment(baseline))
		yield* TestClock.adjust('2 seconds')
		yield* shell.checkDrop
		yield* TestClock.adjust('1 millis')
		assert.strictEqual(MutableRef.get(checks), baseline + 2)
		assert.strictEqual(registry.get(shell.account), original)
	})
)
