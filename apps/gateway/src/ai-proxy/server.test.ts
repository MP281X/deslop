import {assert, it} from '@effect/vitest'

import {
	Array,
	Duration,
	Effect,
	Fiber,
	Metric,
	MutableRef,
	Number,
	Predicate,
	Ref,
	Stream,
	Struct,
	Tracer
} from 'effect'

import {Headers, HttpClientError, HttpClientRequest} from 'effect/http'
import {TestClock} from 'effect/testing'

import {AI_TRANSPORT_FAILURES, observedAnswer, providerAnswer} from './server.ts'

it.effect(
	'ends each upstream body once for completion, cancellation, failure or a skipped body',
	Effect.fnUntraced(function* () {
		const spans = MutableRef.make(Array.empty<Tracer.Span>())
		const tracer = Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				MutableRef.update(spans, Array.append(span))
				return span
			}
		})
		const saves = yield* Ref.make(0)
		const pulls = yield* Ref.make(0)
		const chunk = new Uint8Array([1])
		const source = Ref.update(pulls, Number.increment).pipe(Effect.as(chunk), Stream.fromEffect)
		const answer = Effect.fnUntraced(function* <E>(
			stream: Stream.Stream<Uint8Array, E>,
			options: {readonly head: boolean}
		) {
			const response = yield* observedAnswer(stream, Ref.update(saves, Number.increment), 'openai', {
				head: options.head,
				headers: Headers.empty,
				status: 200
			})
			if (!Predicate.isTagged(response.body, 'Stream')) return yield* Effect.fail('Expected a streamed answer')
			return Stream.orDie(response.body.stream)
		})
		yield* Effect.provideService(
			Effect.gen(function* () {
				yield* Effect.scoped(Effect.flatMap(answer(source, {head: false}), Stream.runDrain))
				yield* Effect.scoped(
					Effect.flatMap(answer(Stream.concat(source, source), {head: false}), stream =>
						Stream.runDrain(Stream.take(stream, 1))
					)
				)
				yield* Effect.scoped(
					answer(Stream.concat(source, Stream.fail('private upstream error')), {head: false}).pipe(
						Effect.flatMap(Stream.runDrain),
						Effect.exit
					)
				)
				yield* Effect.scoped(Effect.asVoid(answer(source, {head: true})))
			}),
			Tracer.Tracer,
			tracer
		)
		assert.deepStrictEqual(
			Array.map(MutableRef.get(spans), span => [span.name, span.attributes.get('outcome'), span.status._tag]),
			[
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'complete', 'Ended'],
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'cancelled', 'Ended'],
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'failed', 'Ended'],
				['AiProxy.observedAnswer', undefined, 'Ended'],
				['AiProxy.body', 'not_streamed', 'Ended']
			]
		)
		assert.strictEqual(yield* Ref.get(pulls), 3)
		assert.strictEqual(yield* Ref.get(saves), 3)
	})
)

function failures(reason: string) {
	return AI_TRANSPORT_FAILURES.pipe(
		Metric.withAttributes({provider: 'openai', reason}),
		Metric.value,
		Effect.map(Struct.get('count'))
	)
}

it.effect(
	'a provider that never answers is counted as a transport failure, apart from a 504 the provider sent',
	Effect.fnUntraced(function* () {
		const request = HttpClientRequest.post('https://provider.example.test/v1/responses')
		// A provider's own 504 is its answer, passed on as it came.
		assert.deepStrictEqual(yield* providerAnswer('openai', Effect.succeed({status: 504})), {status: 504})
		assert.strictEqual(yield* failures('timeout'), 0)
		const silent = yield* Effect.forkChild(Effect.flip(providerAnswer('openai', Effect.never)), {
			startImmediately: true
		})
		yield* TestClock.adjust(Duration.minutes(10))
		assert.strictEqual((yield* Fiber.join(silent)).status, 504)
		assert.strictEqual(yield* failures('timeout'), 1)
		const unreachable = yield* Effect.flip(
			providerAnswer(
				'openai',
				Effect.fail(new HttpClientError.HttpClientError({reason: new HttpClientError.TransportError({request})}))
			)
		)
		assert.strictEqual(unreachable.status, 502)
		assert.strictEqual(yield* failures('unreachable'), 1)
	})
)
