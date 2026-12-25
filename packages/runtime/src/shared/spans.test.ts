import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, Exit, Layer, MutableList, Option, Predicate, References, Schema, Tracer} from 'effect'

import {answered, answersHere, detached, layerAnswers, withOutcome} from './spans.ts'

class RefusedError extends Schema.TaggedError<RefusedError, {readonly brand: unique symbol}>()('RefusedError', {}) {}

function recording() {
	const spans = MutableList.make<Tracer.NativeSpan>()
	return {
		spans,
		tracer: Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				MutableList.append(spans, span)
				return span
			}
		})
	}
}

function named(spans: MutableList.MutableList<Tracer.NativeSpan>, name: string) {
	return Option.getOrThrow(Array.findFirst(MutableList.toArray(spans), span => span.name === name))
}

it.effect('marks the current span with how it ended: ok, the failure tag, failed, defect or interrupted', () => {
	const recorder = recording()
	return Effect.provideService(
		Effect.gen(function* () {
			yield* Effect.withSpan(withOutcome(Effect.succeed(1)), 'Spec.ok')
			yield* Effect.exit(Effect.withSpan(withOutcome(Effect.fail(RefusedError.make())), 'Spec.refused'))
			yield* Effect.exit(Effect.withSpan(withOutcome(Effect.fail('untagged')), 'Spec.untagged'))
			yield* Effect.exit(Effect.withSpan(withOutcome(Effect.die('crash')), 'Spec.defect'))
			yield* Effect.exit(Effect.withSpan(withOutcome(Effect.interrupt), 'Spec.interrupted'))
			assert.strictEqual(named(recorder.spans, 'Spec.ok').attributes.get('outcome'), 'ok')
			assert.strictEqual(named(recorder.spans, 'Spec.refused').attributes.get('outcome'), 'RefusedError')
			assert.strictEqual(named(recorder.spans, 'Spec.untagged').attributes.get('outcome'), 'failed')
			assert.strictEqual(named(recorder.spans, 'Spec.defect').attributes.get('outcome'), 'defect')
			assert.strictEqual(named(recorder.spans, 'Spec.interrupted').attributes.get('outcome'), 'interrupted')
		}),
		Tracer.Tracer,
		recorder.tracer
	)
})

it.effect('runs work as a root span linked to its trigger without inherited annotations, links or log fields', () => {
	const recorder = recording()
	return Effect.withSpan(
		Effect.gen(function* () {
			yield* Effect.annotateCurrentSpan('inherited', 'yes')
			const parent = yield* Effect.currentParentSpan
			return {
				parent,
				seen: yield* detached(
					'Usage.sweep',
					withOutcome(
						Effect.gen(function* () {
							const logAnnotations = yield* References.CurrentLogAnnotations
							const spanLinks = yield* References.TracerSpanLinks
							return {logAnnotations, spanLinks}
						})
					),
					{attributes: {app: 'gateway'}}
				).pipe(
					Effect.provideService(References.CurrentLogAnnotations, {request: 'outer'}),
					Effect.provideService(References.TracerSpanLinks, [{attributes: {}, span: parent}])
				)
			}
		}),
		'Spec.trigger'
	).pipe(
		Effect.flatMap(result =>
			Effect.sync(() => {
				const span = named(recorder.spans, 'Usage.sweep')
				assert.isTrue(Option.isNone(span.parent))
				assert.strictEqual(span.links.length, 1)
				assert.strictEqual(span.links[0]?.span.spanId, result.parent.spanId)
				assert.strictEqual(span.links[0]?.attributes['link.type'], 'follows-from')
				assert.strictEqual(span.attributes.get('app'), 'gateway')
				assert.strictEqual(span.attributes.get('outcome'), 'ok')
				assert.isUndefined(span.attributes.get('inherited'))
				assert.deepStrictEqual(result.seen.logAnnotations, {})
				assert.deepStrictEqual(result.seen.spanLinks, [])
				assert.strictEqual(named(recorder.spans, 'Spec.trigger').attributes.get('inherited'), 'yes')
			})
		),
		Effect.provideService(Tracer.Tracer, recorder.tracer)
	)
})

it.effect('links an explicit trigger instead of the current span', () => {
	const recorder = recording()
	return Effect.withSpan(
		Effect.gen(function* () {
			const trigger = yield* Effect.currentParentSpan
			yield* Effect.withSpan(detached('Notes.organize', Effect.void, {trigger}), 'Spec.caller')
		}),
		'Spec.trigger'
	).pipe(
		Effect.map(() => {
			const span = named(recorder.spans, 'Notes.organize')
			assert.isTrue(Option.isNone(span.parent))
			assert.strictEqual(span.links[0]?.span.spanId, named(recorder.spans, 'Spec.trigger').spanId)
		}),
		Effect.provideService(Tracer.Tracer, recorder.tracer)
	)
})

class GoneError extends Schema.TaggedError<GoneError, {readonly brand: unique symbol}>()('GoneError', {
	message: Schema.String
}) {}

it.effect(
	'ends every span an answer passes through without failing, saying why, and leaves a failure as it is',
	Effect.fnUntraced(function* () {
		const recorder = recording()
		const context = yield* Layer.build(Layer.provide(layerAnswers, Layer.succeed(Tracer.Tracer, recorder.tracer)))
		const read = yield* answered(GoneError.make({message: 'Gone.'})).pipe(
			Effect.withSpan('Spec.fetch'),
			Effect.withSpan('Spec.read'),
			Effect.provideContext(context),
			Effect.exit
		)
		yield* RefusedError.make().pipe(Effect.withSpan('Spec.refused'), Effect.provideContext(context), Effect.exit)
		// Our own failure beside an answer still counts.
		yield* Effect.failCause(
			Cause.combine(Cause.fail(answered(GoneError.make({message: 'Gone.'}))), Cause.fail(RefusedError.make()))
		).pipe(Effect.withSpan('Spec.both'), Effect.provideContext(context), Effect.exit)
		assert.isTrue(Exit.isFailure(read))
		assert.deepStrictEqual(
			Array.map(MutableList.toArray(recorder.spans), span =>
				Predicate.isTagged(span.status, 'Ended') ? [span.name, Exit.isSuccess(span.status.exit)] : []
			),
			[
				['Spec.read', true],
				['Spec.fetch', true],
				['Spec.refused', false],
				['Spec.both', false]
			]
		)
		assert.strictEqual(named(recorder.spans, 'Spec.read').attributes.get('failure'), 'Gone.')
	})
)

it.effect(
	'ends only the marked span cleanly via answersHere while leaving the error unanswered for outer spans',
	Effect.fnUntraced(function* () {
		const recorder = recording()
		const context = yield* Layer.build(Layer.provide(layerAnswers, Layer.succeed(Tracer.Tracer, recorder.tracer)))
		yield* GoneError.make({message: 'Timed out.'}).pipe(
			Effect.tapError(() => answersHere(answered({}))),
			Effect.withSpan('Spec.attempt'),
			Effect.withSpan('Spec.outer'),
			Effect.provideContext(context),
			Effect.exit
		)
		assert.deepStrictEqual(
			Array.map(MutableList.toArray(recorder.spans), span =>
				Predicate.isTagged(span.status, 'Ended') ? [span.name, Exit.isSuccess(span.status.exit)] : []
			),
			[
				['Spec.outer', false],
				['Spec.attempt', true]
			]
		)
		assert.strictEqual(named(recorder.spans, 'Spec.attempt').attributes.get('failure'), 'Timed out.')
	})
)
