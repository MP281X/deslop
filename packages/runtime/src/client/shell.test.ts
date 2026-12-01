import {assert, it} from '@effect/vitest'

import {
	Context,
	Data,
	Deferred,
	Effect,
	Fiber,
	Function,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream,
	pipe
} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- These services are in-memory stand-ins; the test opens no HTTP or socket connection.
import {HttpClient} from 'effect/http'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The registry only supplies the shell's account generation.
import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The protocol and serialization are Layer stand-ins.
import {RpcClient, RpcClientError, RpcSerialization} from 'effect/rpc'
import type {RpcMessage} from 'effect/rpc'
import {TestClock} from 'effect/testing'

import {blockingFailure, isDeniedCause, keepValueThroughOutages, reconnectOnDrop} from '#client/live-stream.ts'
import {Shell, layerShell, observeRead, readState, signOutMessage} from '#client/shell.ts'
import {AuthError, DEVELOPER} from '#shared/auth.ts'
import {layerRpcStreamClient} from '#shared/rpc.ts'
import type {Account} from '#shared/schema.ts'

function isSignOut(payload: unknown) {
	return Predicate.hasProperty(payload, 'id') && payload.id === 'sign-out'
}

it('routes only the matching toolbar payload to sign-out', () => {
	assert.strictEqual(signOutMessage({id: 'sign-out'}, isSignOut)?._tag, 'SignOut')
	assert.isUndefined(signOutMessage({id: 'retry'}, isSignOut))
	assert.isUndefined(signOutMessage(undefined, isSignOut))
	assert.isDefined(signOutMessage(undefined))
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
function testHost(read: Effect.Effect<Account, AuthError>) {
	return Layer.provide(
		layerShell(
			transport,
			{
				acceptSignIn: Effect.succeedNone,
				endSession: Effect.succeed({local: 'ended', remote: 'confirmed'} as const),
				read
			},
			true
		),
		Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make(() => Effect.die('No HTTP expected'))
		)
	)
}

const host = testHost(Effect.succeed({...DEVELOPER, signOut: false}))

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
	const reader = yield* pipe(
		updates,
		Stream.runForEach(event => Queue.offer(events, event)),
		Effect.forkChild({startImmediately: true})
	)
	const next = Queue.take(events)
	return {
		detach: Fiber.interrupt(reader),
		next,
		until: Effect.fnUntraced(function* (test: Predicate.Predicate<A>) {
			return yield* pipe(Stream.fromQueue(events), Stream.filter(test), Stream.runHead, Effect.map(Option.getOrThrow))
		})
	}
})

class FirstReadError extends Schema.TaggedError<FirstReadError>()('FirstReadError', {}) {}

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
					return pipe(
						Stream.fromEffect(Deferred.await(recovered)),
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
			assert.strictEqual(Option.getOrThrow(readState([yield* left.next])), 'failed')
			assert.strictEqual(Option.getOrThrow(readState([yield* right.next])), 'failed')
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
			const account = yield* mount(observeRead(shell.account, Function.identity))
			yield* account.until(AsyncResult.isSuccess)
			const pane = yield* mount(
				observeRead(Atom.make(Effect.fail(AuthError.make({message: 'The pane asks for sign-in'}))), Function.identity)
			)
			yield* pane.until(AsyncResult.isFailure)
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
			const readAtom = Atom.make(get =>
				keepValueThroughOutages(
					get,
					Stream.suspend(() => {
						if (MutableRef.incrementAndGet(attempts) === 1) return Stream.fromQueue(first)
						return Stream.fromQueue(next)
					}),
					reconnectOnDrop
				)
			)
			const pane = yield* mount(observeRead(readAtom, Function.identity))
			assert.isTrue(AsyncResult.isInitial(yield* pane.next))
			yield* Queue.offer(first, 'permitted')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* pane.next)), 'permitted')
			yield* Queue.fail(first, AuthError.make({error: 'access_denied', message: 'Not allowed'}))
			const refused = yield* pane.next
			assert.isTrue(Option.isNone(AsyncResult.value(refused)))
			assert.isTrue(isDeniedCause(Option.getOrThrow(blockingFailure(refused))))
			assert.isFalse(registry.get(shell.signInRequested))

			yield* Effect.sync(shell.retry)
			assert.isTrue(isDeniedCause(Option.getOrThrow(blockingFailure(yield* pane.until(AsyncResult.isWaiting)))))
			yield* Queue.offer(next, 'authorized')
			assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* pane.until(AsyncResult.isSuccess))), 'authorized')
		})
	)
})

it.layer(testHost(Effect.fail(AuthError.make({message: 'Sign in first'}))))(test => {
	test.effect(
		'the account asking for sign-in sends the shell to sign in',
		Effect.fnUntraced(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const account = yield* mount(observeRead(shell.account, Function.identity))
			yield* account.until(AsyncResult.isFailure)
			assert.isTrue(registry.get(shell.signInRequested))
		})
	)
})
