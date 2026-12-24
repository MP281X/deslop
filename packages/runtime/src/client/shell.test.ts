import {assert, it} from '@effect/vitest'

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
	MutableRef,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream
} from 'effect'

import {HttpClient} from 'effect/http'
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {RpcClient, RpcClientError, RpcSerialization} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'
import {Socket} from 'effect/socket'
import {TestClock} from 'effect/testing'

import {signOutMessage} from '#client/app-shell.ts'
import {blockingFailure, isDeniedCause, keepValueThroughOutages} from '#client/live-stream.ts'
import {WriteError} from '#client/protocol.ts'
import {Shell, layerShell, observeRead} from '#client/shell.ts'
import {SignOutOutcome} from '#client/sign-out.ts'
import {AuthError, AuthReason, DEVELOPER} from '#shared/auth.ts'
import {layerRpcStreamClient} from '#shared/rpc.ts'
import {Account} from '#shared/schema.ts'

function isSignOut(payload: unknown) {
	return Predicate.hasProperty(payload, 'id') && payload.id === 'sign-out'
}

it('routes only the matching toolbar payload to sign-out', () => {
	assert.strictEqual(signOutMessage({id: 'sign-out'}, isSignOut)?._tag, 'SignOut')
	assert.isUndefined(signOutMessage({id: 'retry'}, isSignOut))
	assert.isUndefined(signOutMessage(undefined, isSignOut))
})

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

function testHost(read: Effect.Effect<Account, AuthError>) {
	return Layer.provide(
		layerShell(
			transport,
			{
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed(SignOutOutcome.make({local: 'ended', remote: 'confirmed'})),
				hasSession: Option.none(),
				leavesForSignIn: false,
				read,
				recordFirstValue: Function.constant(Effect.void),
				snapshot: Option.none()
			},
			'automatic'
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

it.layer(host)(test => {
	test.effect(
		'shares one opening, retries for the remaining pane, and stops when the last pane leaves',
		Effect.fnUntraced(function* () {
			const shell = yield* Shell
			const first = yield* Deferred.make<never, FirstReadError>()
			const recovered = yield* Deferred.make<string>()
			const closed = yield* Deferred.make<void>()
			const openings = MutableRef.make(0)
			const readAtom = Atom.make(
				Stream.suspend(() => {
					if (MutableRef.incrementAndGet(openings) === 1) return Stream.fromEffect(Deferred.await(first))
					return Stream.fromEffect(Deferred.await(recovered)).pipe(
						Stream.concat(Stream.never),
						Stream.ensuring(Deferred.succeed(closed, undefined))
					)
				})
			)
			const healthyAtom = Atom.make(Stream.concat(Stream.make('healthy'), Stream.never))
			const left = yield* mount(observeRead(readAtom, Function.identity))
			const right = yield* mount(observeRead(Effect.succeed(readAtom), Function.identity))
			const other = yield* mount(observeRead(healthyAtom, Function.identity))
			assert.isTrue(AsyncResult.isInitial(yield* left.next))
			assert.isTrue(AsyncResult.isInitial(yield* right.next))
			assert.strictEqual(MutableRef.get(openings), 1)
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* other.next)), 'healthy')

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
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(registry.get(readAtom))), 'recovered')
			assert.strictEqual(MutableRef.get(openings), 2)

			yield* right.detach
			yield* Deferred.await(closed)
			yield* Effect.sync(shell.retry)
			assert.strictEqual(MutableRef.get(openings), 2)
		})
	)

	test.effect(
		'a pane can ask the shell to sign in even when the account read succeeded',
		Effect.fnUntraced(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry

			yield* (yield* mount(observeRead(shell.account, Function.identity))).until(AsyncResult.isSuccess)

			yield* (yield* mount(
				observeRead(
					Atom.make(
						Effect.fail(
							AuthError.make({message: 'The pane asks for sign-in', reason: AuthReason.cases.SignIn.make({})})
						)
					),
					Function.identity
				)
			)).until(AsyncResult.isFailure)
			assert.isTrue(registry.get(shell.signInRequested))
		})
	)

	test.effect(
		'a mounted refusal clears its value and only an authorized answer lifts it',
		Effect.fnUntraced(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const first = yield* Queue.unbounded<string, AuthError>()
			const next = yield* Queue.unbounded<string, AuthError>()
			const attempts = MutableRef.make(0)
			const attemptsStream = Stream.suspend(() => {
				if (MutableRef.incrementAndGet(attempts) === 1) return Stream.fromQueue(first)
				return Stream.fromQueue(next)
			})
			const readAtom = Atom.make(get => keepValueThroughOutages(get, attemptsStream))
			const pane = yield* mount(observeRead(readAtom, Function.identity))
			assert.isTrue(AsyncResult.isInitial(yield* pane.next))
			yield* Queue.offer(first, 'permitted')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* pane.next)), 'permitted')
			yield* Queue.fail(first, AuthError.make({message: 'Not allowed', reason: AuthReason.cases.Refused.make({})}))
			const refused = yield* pane.next
			assert.isTrue(Option.isNone(AsyncResult.value(refused)))
			assert.isTrue(refused.pipe(blockingFailure, Option.getOrThrow, isDeniedCause))
			assert.isFalse(registry.get(shell.signInRequested))

			yield* Effect.sync(shell.retry)
			assert.isTrue((yield* pane.until(AsyncResult.isWaiting)).pipe(blockingFailure, Option.getOrThrow, isDeniedCause))
			yield* Queue.offer(next, 'authorized')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* pane.until(AsyncResult.isSuccess))), 'authorized')
		})
	)
})

it.layer(testHost(Effect.fail(AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})}))))(
	test => {
		test.effect(
			'the account asking for sign-in sends the shell to sign in',
			Effect.fnUntraced(function* () {
				const shell = yield* Shell
				const registry = yield* AtomRegistry.AtomRegistry

				yield* (yield* mount(observeRead(shell.account, Function.identity))).until(AsyncResult.isFailure)
				assert.isTrue(registry.get(shell.signInRequested))
			})
		)
	}
)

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
		const sourceAtom = shell.stream(Answering, (_call, _get, generation) =>
			generation === original ? Stream.concat(Stream.succeed('private'), Stream.never) : Stream.never
		)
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
		const readAtom = shell.stream(Answering, (call, _get, generation) =>
			Stream.suspend(() => {
				if (!MutableRef.getAndSet(dropped, true)) return Stream.fail(CLOSED)
				return Stream.concat(Stream.succeed(`${call} ${generation}`), Stream.never)
			})
		)
		yield* shell.trackRead(readAtom)
		yield* AtomRegistry.mount(registry, readAtom)
		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* AtomRegistry.getResult(registry, readAtom), 'answer 0')
		shell.returned()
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
						? Effect.fail(AuthError.make({message: 'Not allowed', reason: AuthReason.cases.Refused.make({})}))
						: Effect.as(answers.await, Account.make(Struct.assign(DEVELOPER, {signOut: false})))
				)
			)
		)
		const shell = Context.get(services, Shell)
		const registry = Context.get(services, AtomRegistry.AtomRegistry)
		yield* AtomRegistry.getResult(registry, shell.account)
		const ended = yield* Deferred.make<never>()
		const original = registry.get(shell.credentials)
		const readAtom = shell.stream(Answering, (call, _get, generation) =>
			generation === original
				? Stream.concat(Stream.succeed(call), Stream.fromEffect(Deferred.await(ended)))
				: Stream.never
		)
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
	'a failed write says whether the change may have been made',
	Effect.fnUntraced(function* () {
		const shell = Context.get(yield* Layer.build(host), Shell)
		const unopened = RpcClientError.RpcClientError.make({
			reason: Socket.SocketOpenError.make({cause: 'The socket did not open', kind: 'Timeout'})
		})
		const unsent = yield* Effect.flip(shell.write(Answering, () => Effect.fail(unopened)))
		const unanswered = yield* Effect.flip(shell.write(Answering, () => Effect.fail(CLOSED)))
		assert.strictEqual(Schema.is(WriteError)(unsent) && unsent.outcome, 'unchanged')
		assert.strictEqual(Schema.is(WriteError)(unanswered) && unanswered.outcome, 'uncertain')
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
