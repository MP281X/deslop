import {assert, it} from '@effect/vitest'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- In-memory tracer stands in for the exporter; no transport is exercised.
import {Array, Effect, MutableRef, Number, Predicate, Ref, Stream, Tracer, pipe} from 'effect'

import {Headers} from 'effect/http'

import {observedAnswer} from './server.ts'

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
		const source = pipe(Ref.update(pulls, Number.increment), Effect.as(chunk), Stream.fromEffect)
		const answer = Effect.fnUntraced(function* <E>(stream: Stream.Stream<Uint8Array, E>, head: boolean) {
			const response = yield* observedAnswer(stream, Ref.update(saves, Number.increment), 'openai', head, {
				headers: Headers.empty,
				status: 200
			})
			if (!Predicate.isTagged(response.body, 'Stream')) return yield* Effect.fail('Expected a streamed answer')
			return Stream.orDie(response.body.stream)
		})
		yield* Effect.provideService(
			Effect.gen(function* () {
				yield* Effect.scoped(Effect.flatMap(answer(source, false), Stream.runDrain))
				yield* Effect.scoped(
					Effect.flatMap(answer(Stream.concat(source, source), false), stream =>
						Stream.runDrain(Stream.take(stream, 1))
					)
				)
				yield* Effect.scoped(
					pipe(
						answer(Stream.concat(source, Stream.fail('private upstream error')), false),
						Effect.flatMap(Stream.runDrain),
						Effect.exit
					)
				)
				yield* Effect.scoped(Effect.asVoid(answer(source, true)))
			}),
			Tracer.Tracer,
			tracer
		)
		assert.deepStrictEqual(
			Array.map(MutableRef.get(spans), span => [span.name, span.attributes.get('outcome'), span.status._tag]),
			[
				['AiProxy.body', 'complete', 'Ended'],
				['AiProxy.body', 'cancelled', 'Ended'],
				['AiProxy.body', 'failed', 'Ended'],
				['AiProxy.body', 'not_streamed', 'Ended']
			]
		)
		assert.strictEqual(yield* Ref.get(pulls), 3)
		assert.strictEqual(yield* Ref.get(saves), 3)
	})
)
