import {assert, it} from '@effect/vitest'

import {Array, Effect, MutableRef, Option, Ref, Schedule, Stream, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {blockingFailure, isDeniedCause, keepValueThroughOutages, reconnectOnDrop} from './live-stream.ts'

import {AuthError} from '#shared/auth.ts'

type Read = Stream.Stream<string, AuthError>

const unavailable = AuthError.make({error: 'temporarily_unavailable', message: 'Auth is down'})
const denied = AuthError.make({error: 'access_denied', message: 'Not allowed'})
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
	yield* pipe(
		keepValueThroughOutages(
			state,
			Stream.unwrap(
				pipe(
					yield* Ref.make(0),
					Ref.getAndUpdate(index => index + 1),
					Effect.map(index => Option.getOrThrow(Array.get(attempts, index)))
				)
			),
			recover
		),
		Stream.runForEach(value => Effect.sync(() => state.setSelf(AsyncResult.success(value)))),
		Effect.forkChild({startImmediately: true})
	)
	return () => MutableRef.get(current)
})

it.effect(
	'keeps the last value through two misses, showing an outage only on the second, and starts over after an answer',
	Effect.fnUntraced(function* () {
		const read = yield* openRead([
			Stream.concat(Stream.make('kept'), Stream.fromEffect(Effect.delay(Effect.fail(unavailable), '1 second'))),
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
	'a refusal clears kept data and stays blocking through three failed retries until the stream answers',
	Effect.fnUntraced(function* () {
		const read = yield* openRead(
			[
				Stream.concat(Stream.make('kept'), Stream.fromEffect(Effect.delay(Effect.fail(denied), '1 second'))),
				dropped,
				dropped,
				dropped,
				Stream.concat(Stream.make('fresh'), dropped)
			],
			stream =>
				Stream.retry(stream, $ =>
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
		assert.isTrue(isDeniedCause(Option.getOrThrow(blockingFailure(refused))))

		yield* TestClock.adjust('3 seconds')
		assert.isTrue(isDeniedCause(Option.getOrThrow(blockingFailure(read()))))

		yield* TestClock.adjust('1 second')
		assert.strictEqual(read()._tag, 'Success')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(read())), 'fresh')
	})
)
