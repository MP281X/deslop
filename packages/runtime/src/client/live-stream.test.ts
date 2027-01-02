import {assert, it} from '@effect/vitest'

import {
	Array,
	Cause,
	Effect,
	Layer,
	Function,
	MutableRef,
	Number,
	Option,
	Ref,
	Result,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {TestClock} from 'effect/testing'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- exercises transport retry on the query fiber, without a UI
import {Query} from 'effect/ui'

import {blockingFailure, isDeniedCause, isOutdated, liveStream, watchQuery} from './live-stream.ts'

import {AuthError} from '#shared/auth.ts'
import {NoteCall} from '#shared/rpc.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

type Read = Stream.Stream<string, AuthError>

const unavailable = AuthError.make({message: 'Gateway is down', reason: 'Unavailable'})
const denied = AuthError.make({message: 'Not allowed', reason: 'Refused'})
const dropped = Stream.fail(unavailable)

class Items extends Query.StreamService<Items>()('Test/Items', {error: AuthError, success: Schema.String}) {}

const openRead = Effect.fnUntraced(function* (attempts: readonly Read[]) {
	const attempt = yield* Ref.make(0)
	const services = yield* Layer.build(
		Layer.merge(
			Query.layer({idleTimeToLive: 0}),
			Items.toLayer(() =>
				pipe(
					attempt,
					Ref.getAndUpdate(Number.increment),
					Effect.map(index => Option.getOrThrow(Array.get(attempts, index))),
					Stream.unwrap,
					liveStream(Items.peek({}))
				)
			)
		)
	)
	yield* watchQuery(Items.changes({}), Items.invalidate({}), Function.constFalse).pipe(
		Stream.runDrain,
		Effect.provideContext(services),
		Effect.forkChild({startImmediately: true})
	)

	yield* TestClock.adjust('0 millis')
	return {
		read: Effect.provideContext(Items.peek({}), services),
		retry: Effect.provideContext(Items.invalidate({}), services)
	}
})

it.effect(
	'keeps the last value through an outage, saying so only after two seconds, and starts over after an answer',
	Effect.fnUntraced(function* () {
		const items = yield* openRead([
			Stream.concat(Stream.make('kept'), unavailable.pipe(Effect.fail, Effect.delay('1 second'), Stream.fromEffect)),
			dropped,
			dropped,
			Stream.concat(Stream.make('fresh'), dropped),
			dropped,
			Stream.concat(Stream.make('again'), Stream.never)
		])

		yield* TestClock.adjust('2 seconds')
		assert.strictEqual((yield* items.read)._tag, 'Success')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* items.read)), 'kept')

		yield* TestClock.adjust('1 second')
		const outage = yield* items.read
		assert.strictEqual(outage._tag, 'Failure')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(outage)), 'kept')
		assert.isTrue(Option.isNone(blockingFailure(outage)))

		yield* TestClock.adjust('1 second')
		assert.strictEqual((yield* items.read)._tag, 'Success')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* items.read)), 'fresh')
		yield* TestClock.adjust('1 second')
		assert.strictEqual((yield* items.read)._tag, 'Success')
	})
)

it.effect(
	'times the first source value once across reconnects, from the call that brought it, and again for a new subscription',
	Effect.fnUntraced(function* () {
		const samples = yield* Ref.make<readonly FirstValue[]>([])
		const answer = Stream.unwrap(
			Effect.gen(function* () {
				Option.map(yield* NoteCall, note => note({method: 'items.watch', reopened: Effect.never, span: Option.none()}))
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
					{
						call: Option.none(),
						end: 1_100_000_000n,
						kept: Option.none(),
						method: Option.some('items.watch'),
						name: 'Read.firstValue',
						start: 1_000_000_000n
					}
				])

				yield* TestClock.adjust('1100 millis')
				assert.lengthOf(yield* Ref.get(samples), 1)

				yield* openRead([Stream.never])
				yield* openRead([answer])
				yield* TestClock.adjust('100 millis')
				assert.deepStrictEqual(yield* Ref.get(samples), [
					{
						call: Option.none(),
						end: 1_100_000_000n,
						kept: Option.none(),
						method: Option.some('items.watch'),
						name: 'Read.firstValue',
						start: 1_000_000_000n
					},
					{
						call: Option.none(),
						end: 2_300_000_000n,
						kept: Option.none(),
						method: Option.some('items.watch'),
						name: 'Read.firstValue',
						start: 2_200_000_000n
					}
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
					Option.map(yield* NoteCall, note => note({method: name, reopened: Effect.never, span: Option.some(span)}))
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
				call('sixth', Stream.fail(AuthError.make({message: 'Broken', reason: 'Invalid'}))),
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
	'a refusal blocks the held answer and a retry stays blocked through drops until the next answer',
	Effect.fnUntraced(function* () {
		const items = yield* openRead([
			Stream.concat(Stream.make('kept'), denied.pipe(Effect.fail, Effect.delay('1 second'), Stream.fromEffect)),
			dropped,
			dropped,
			Stream.make('fresh')
		])
		yield* TestClock.adjust('50 millis')
		assert.deepStrictEqual(AsyncResult.value(yield* items.read), Option.some('kept'))
		yield* TestClock.adjust('1 second')
		assert.isTrue((yield* items.read).pipe(blockingFailure, Option.getOrThrow, isDeniedCause))
		yield* items.retry
		yield* TestClock.adjust('1 second')
		assert.isTrue((yield* items.read).pipe(blockingFailure, Option.getOrThrow, isDeniedCause))
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(AsyncResult.value(yield* items.read), Option.some('fresh'))
	})
)

it.effect(
	'a reconnect keeps the last answer waiting while a brief outage mends',
	Effect.fnUntraced(function* () {
		const items = yield* openRead([
			Stream.concat(Stream.make('kept'), dropped),
			dropped,
			Stream.concat(Stream.make('new'), Stream.never)
		])
		yield* TestClock.adjust('1 second')
		assert.isTrue((yield* items.read).waiting)
		assert.deepStrictEqual(AsyncResult.value(yield* items.read), Option.some('kept'))
		yield* TestClock.adjust('1 second')
		assert.isFalse((yield* items.read).waiting)
		assert.deepStrictEqual(AsyncResult.value(yield* items.read), Option.some('new'))
	})
)

it.effect(
	'reopens a read that failed for good after 2 seconds, then 4, and never after a refusal',
	Effect.fnUntraced(function* () {
		const failed = Stream.fail(AuthError.make({message: 'Broken', reason: 'Invalid'}))
		const items = yield* openRead([failed, failed, Stream.make('back')])

		yield* TestClock.adjust('2 seconds')
		assert.strictEqual((yield* items.read)._tag, 'Failure')
		yield* TestClock.adjust('4 seconds')
		assert.strictEqual(Option.getOrThrow(AsyncResult.value(yield* items.read)), 'back')

		const refused = yield* openRead([Stream.fail(denied), Stream.make('never')])
		yield* TestClock.adjust('1 minute')
		assert.isTrue(Option.exists(blockingFailure(yield* refused.read), isDeniedCause))
	})
)

function failure(message: string) {
	return AuthError.make({message, reason: 'Invalid'})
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
		Cause.fail(AuthError.make({message: 'Sign in', reason: 'SignIn'})),
		Cause.fail(failure('Broken')),
		Cause.die(failure('A handler broke')),
		Cause.die('boom'),
		Cause.fail(lost),
		Cause.die(lost)
	]) {
		assert.isFalse(isOutdated(cause))
	}
})
