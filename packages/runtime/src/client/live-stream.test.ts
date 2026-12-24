import {assert, it} from '@effect/vitest'

import {
	Array,
	Cause,
	Effect,
	MutableRef,
	Number,
	Option,
	Ref,
	Result,
	Schedule,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {TestClock} from 'effect/testing'

import {
	blockingFailure,
	foldDeltas,
	isDeniedCause,
	isOutdated,
	keepValueThroughOutages,
	reconnectOnDrop
} from './live-stream.ts'

import {AuthError, AuthReason} from '#shared/auth.ts'
import {NoteCall} from '#shared/rpc.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

type Read = Stream.Stream<string, AuthError>

const unavailable = AuthError.make({message: 'Gateway is down', reason: AuthReason.cases.Unavailable.make({})})
const denied = AuthError.make({message: 'Not allowed', reason: AuthReason.cases.Refused.make({})})
const dropped = Stream.fail(unavailable)

const openRead = Effect.fnUntraced(function* (
	attempts: readonly Read[],
	recover: (stream: Read) => Read = reconnectOnDrop
) {
	const current = MutableRef.make<AsyncResult.AsyncResult<string, AuthError>>(AsyncResult.initial())
	const state = {
		self: () => Option.some(MutableRef.get(current)),
		setSelf: (result: AsyncResult.AsyncResult<string, AuthError>) => MutableRef.set(current, result)
	}
	yield* keepValueThroughOutages(
		state,
		Stream.unwrap(
			pipe(
				yield* Ref.make(0),
				Ref.getAndUpdate(Number.increment),
				Effect.map(index => Option.getOrThrow(Array.get(attempts, index)))
			)
		),
		recover
	).pipe(
		Stream.runForEach(value => Effect.sync(() => state.setSelf(AsyncResult.success(value)))),
		Effect.forkChild({startImmediately: true})
	)
	return () => MutableRef.get(current)
})

it.effect(
	'keeps the last value through two misses, showing an outage only on the second, and starts over after an answer',
	Effect.fnUntraced(function* () {
		const read = yield* openRead([
			Stream.concat(Stream.make('kept'), unavailable.pipe(Effect.fail, Effect.delay('1 second'), Stream.fromEffect)),
			dropped,
			Stream.concat(Stream.make('fresh'), dropped)
		])

		yield* TestClock.adjust('1 second')
		assert.strictEqual(read()._tag, 'Success')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(read())), 'kept')

		yield* TestClock.adjust('1 second')
		const outage = read()
		assert.strictEqual(outage._tag, 'Failure')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(outage)), 'kept')
		assert.isTrue(Option.isNone(blockingFailure(outage)))

		yield* TestClock.adjust('1 second')
		assert.strictEqual(read()._tag, 'Success')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(read())), 'fresh')
	})
)

it.effect(
	'times the first source value once across reconnects and again for a new subscription',
	Effect.fnUntraced(function* () {
		const samples = yield* Ref.make<readonly FirstValue[]>([])
		const answer = Stream.unwrap(
			Effect.gen(function* () {
				Option.map(yield* NoteCall, note => note({method: 'items.watch', span: Option.none()}))
				yield* Effect.sleep('100 millis')
				return Stream.make('first', 'update')
			})
		)
		yield* Effect.provideService(
			Effect.gen(function* () {
				yield* openRead([dropped, Stream.concat(answer, dropped), Stream.concat(answer, Stream.never)])
				yield* TestClock.adjust('1 second')
				assert.deepStrictEqual(yield* Ref.get(samples), [])

				yield* TestClock.adjust('100 millis')
				assert.deepStrictEqual(yield* Ref.get(samples), [
					{call: Option.none(), end: 1_100_000_000n, method: Option.some('items.watch'), start: 0n}
				])

				yield* TestClock.adjust('1100 millis')
				assert.lengthOf(yield* Ref.get(samples), 1)

				yield* openRead([Stream.never])
				yield* openRead([answer])
				yield* TestClock.adjust('100 millis')
				assert.deepStrictEqual(yield* Ref.get(samples), [
					{call: Option.none(), end: 1_100_000_000n, method: Option.some('items.watch'), start: 0n},
					{call: Option.none(), end: 2_300_000_000n, method: Option.some('items.watch'), start: 2_200_000_000n}
				])
			}),
			FirstValueSink,
			sample => Ref.update(samples, Array.append(sample))
		)
	})
)

it.effect(
	'links a read to the call it waited for and records an outage once, with every other failure between',
	Effect.fnUntraced(function* () {
		const samples = yield* Ref.make<readonly FirstValue[]>([])
		const spans = MutableRef.make<readonly Tracer.Span[]>([])
		// A call as the RPC client makes it: its span ends with the stream's scope.
		function call(name: string, answer: Read) {
			return Stream.unwrap(
				Effect.gen(function* () {
					const span = yield* Effect.makeSpanScoped(name)
					MutableRef.update(spans, Array.append(span))
					Option.map(yield* NoteCall, note => note({method: name, span: Option.some(span)}))
					return answer
				})
			)
		}
		yield* Effect.provideService(
			openRead([
				call('first', dropped),
				call('second', dropped),
				call('third', dropped),
				call('fourth', Stream.concat(Stream.make('fresh'), dropped)),
				call('fifth', dropped),
				call('sixth', Stream.fail(AuthError.make({message: 'Broken', reason: AuthReason.cases.Failed.make({})}))),
				call('seventh', dropped),
				call('eighth', dropped),
				call('ninth', Stream.fail(denied))
			]),
			FirstValueSink,
			sample => Ref.update(samples, Array.append(sample))
		)
		yield* TestClock.adjust('10 seconds')
		const kept = Array.filter(MutableRef.get(spans), Struct.get('sampled'))
		assert.deepStrictEqual(Array.map(kept, Struct.get('name')), ['first', 'fourth', 'sixth', 'seventh', 'ninth'])
		const reads = yield* Ref.get(samples)
		assert.deepStrictEqual(Array.map(reads, Struct.get('method')), [Option.some('fourth')])
		assert.isTrue(Option.isSome(reads[0]?.call ?? Option.none()))
	})
)

it.effect(
	'a refusal clears kept data and stays blocking through three failed retries until the stream answers',
	Effect.fnUntraced(function* () {
		const read = yield* openRead(
			[
				Stream.concat(Stream.make('kept'), denied.pipe(Effect.fail, Effect.delay('1 second'), Stream.fromEffect)),
				dropped,
				dropped,
				dropped,
				Stream.concat(Stream.make('fresh'), dropped)
			],
			Stream.retry($ =>
				Schedule.while(
					$(Schedule.upTo(Schedule.spaced('1 second'), {times: 4})),
					metadata => metadata.input === denied || metadata.input === unavailable
				)
			)
		)
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(read())), 'kept')

		yield* TestClock.adjust('1 second')
		const refused = read()
		assert.isTrue(Option.isNone(AsyncResult.value(refused)))
		assert.isTrue(refused.pipe(blockingFailure, Option.getOrThrow, isDeniedCause))

		yield* TestClock.adjust('3 seconds')
		assert.isTrue(read().pipe(blockingFailure, Option.getOrThrow, isDeniedCause))

		yield* TestClock.adjust('1 second')
		assert.strictEqual(read()._tag, 'Success')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(read())), 'fresh')
	})
)

it.effect(
	'reopens a read that failed for good after 2 seconds, then 4, and never after a refusal',
	Effect.fnUntraced(function* () {
		const failed = Stream.fail(AuthError.make({message: 'Broken', reason: AuthReason.cases.Failed.make({})}))
		const read = yield* openRead([failed, failed, Stream.make('back')])

		yield* TestClock.adjust('2 seconds')
		assert.strictEqual(read()._tag, 'Failure')
		yield* TestClock.adjust('4 seconds')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(read())), 'back')

		const refused = yield* openRead([Stream.fail(denied), Stream.make('never')])
		yield* TestClock.adjust('1 minute')
		assert.isTrue(Option.exists(blockingFailure(refused()), isDeniedCause))
	})
)

it.effect(
	'emits only folded deltas and starts empty again after a retry',
	Effect.fnUntraced(function* () {
		// Only the first subscription fails, after two deltas.
		const deltas = yield* Effect.map(Ref.make(false), opened =>
			Stream.unwrap(
				pipe(
					opened,
					Ref.getAndSet(true),
					Effect.map(alreadyOpened => {
						if (alreadyOpened) return Stream.make(3)
						return Stream.concat(Stream.make(1, 2), Stream.fail('offline'))
					})
				)
			)
		)
		const shown = yield* foldDeltas(deltas, (items: readonly number[], delta) => [...items, delta]).pipe(
			Stream.retry($ => Schedule.while($(Schedule.recurs(1)), metadata => metadata.input === 'offline')),
			Stream.runCollect
		)
		assert.deepStrictEqual(Array.fromIterable(shown), [[1], [1, 2], [3]])
	})
)

function failure(message: string) {
	return AuthError.make({message, reason: AuthReason.cases.Failed.make({})})
}

it('asks for an update only when the server and the app read different contracts, not for a fault that may pass', () => {
	const unread = Result.getFailure(Schema.decodeUnknownResult(Schema.Struct({title: Schema.String}))({}))
	const lost = RpcClientError.RpcClientError.make({
		reason: RpcClientError.RpcClientDefect.make({cause: 'closed', message: 'Unknown socket error'})
	})
	assert.isTrue(Option.isSome(unread))
	for (const cause of [
		Cause.die('Unknown request tag: notes.list'),
		Cause.die('Expected string, got undefined\n  at ["id"]'),
		...Option.toArray(Option.map(unread, Cause.die))
	]) {
		assert.isTrue(isOutdated(cause))
	}
	for (const cause of [
		Cause.fail(unavailable),
		Cause.fail(failure('Broken')),
		Cause.die(failure('A handler broke')),
		Cause.die('boom'),
		Cause.fail(lost),
		Cause.die(lost)
	]) {
		assert.isFalse(isOutdated(cause))
	}
})
