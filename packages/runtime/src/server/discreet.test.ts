import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, Exit, Layer, Logger, MutableRef, Predicate, Schema, Struct, Tracer} from 'effect'

import {layerDiscreet} from '#server/discreet.ts'

const SECRET = 'secret.example'

class LinkError extends Schema.TaggedError<LinkError, {readonly brand: unique symbol}>()('LinkError', {
	message: Schema.String
}) {}

it.effect(
	'a person’s copy says what it did and how it ended, never on what',
	Effect.fnUntraced(function* () {
		const said = MutableRef.make<readonly unknown[]>([])
		const spans = MutableRef.make<readonly Tracer.NativeSpan[]>([])
		const recorder = Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				MutableRef.update(spans, Array.append(span))
				return span
			}
		})
		const copy = yield* Layer.build(
			Layer.provide(
				layerDiscreet,
				Layer.merge(
					Layer.succeed(Tracer.Tracer, recorder),
					Logger.layer([Logger.make(options => MutableRef.update(said, Array.append(options.message)))])
				)
			)
		)
		yield* Effect.logWarning('A picture was not kept', LinkError.make({message: SECRET})).pipe(
			Effect.andThen(LinkError.make({message: SECRET})),
			Effect.withSpan('Sources.fetch', {attributes: {bytes: 3, host: SECRET}}),
			Effect.exit,
			Effect.provideContext(copy)
		)
		assert.deepStrictEqual(MutableRef.get(said), [['A picture was not kept', 'LinkError']])
		assert.deepStrictEqual(
			Array.map(MutableRef.get(spans), span => Array.fromIterable(span.attributes)),
			[[['bytes', 3]]]
		)
		const ends = Array.map(MutableRef.get(spans), span =>
			Predicate.isTagged(span.status, 'Ended') && Exit.isFailure(span.status.exit)
				? Array.map(Cause.prettyErrors(span.status.exit.cause), Struct.get('message'))
				: []
		)
		assert.deepStrictEqual(ends, [['LinkError']])
	})
)
