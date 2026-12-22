import {assert, it} from '@effect/vitest'

import {Array, Duration, Effect, Fiber, Function, Layer, Option, Stream, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {Device, Pictures} from '#reads'

import {NotesError} from '#notes/contract.ts'

// Each picture takes 20 ms, and the third cannot be kept.
const layerDevice = Layer.succeed(Device, {
	activation: Stream.empty,
	discardShare: Function.constant(Effect.void),
	drop: Option.none(),
	openLink: Function.constant(Effect.void),
	savePhoto: Option.none(),
	settleShares: Effect.succeed([]),
	thumbnail: Option.some((key: string) =>
		Effect.andThen(
			Effect.sleep(Duration.millis(20)),
			key === 'c'
				? Effect.fail(NotesError.make({message: 'Gone', reason: Option.none()}))
				: Effect.succeed(`file:${key}`)
		)
	)
})

it.layer(Layer.provide(Pictures.layer, layerDevice))(test => {
	test.effect(
		'shows the first picture that arrives at once and the rest of a scroll together',
		Effect.fnUntraced(function* () {
			const pictures = yield* Pictures
			const heard = yield* pipe(pictures.arrivals, Stream.take(2), Stream.runCollect, Effect.forkChild)
			yield* TestClock.adjust(Duration.seconds(1))
			yield* Effect.forEach(['a', 'b', 'c', 'd', 'e', 'f', 'g'], key => Effect.forkChild(pictures.fetch(key)), {
				concurrency: 1
			})
			yield* TestClock.adjust(Duration.seconds(1))
			const [first, rest] = yield* Fiber.join(heard)
			const all = [...(first ?? []), ...(rest ?? [])]
			assert.isAtMost(first?.length ?? 0, 3)
			// Three load at once; of those that wait, the last asked for goes first.
			assert.deepStrictEqual(pipe(all, Array.map(Struct.get('key')), Array.drop(3), Array.take(3)), ['g', 'f', 'e'])
			assert.sameMembers(Array.map(all, Struct.get('key')), ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
			assert.deepStrictEqual(
				pipe(
					all,
					Array.filter(picture => Option.isNone(picture.file)),
					Array.map(Struct.get('key'))
				),
				['c']
			)
		})
	)

	test.effect(
		'loads every picture asked for, also when another ask is given up while it waits',
		Effect.fnUntraced(function* () {
			const pictures = yield* Pictures
			const heard = yield* pipe(pictures.arrivals, Stream.take(1), Stream.runCollect, Effect.forkChild)
			yield* TestClock.adjust(Duration.millis(1))
			const asks = yield* Effect.forEach(
				['h', 'i', 'j', 'wanted', 'gone'],
				key => Effect.forkChild(pictures.fetch(key), {startImmediately: true}),
				{concurrency: 1}
			)
			yield* Fiber.interrupt(Option.getOrThrow(Array.last(asks)))
			yield* TestClock.adjust(Duration.seconds(1))
			assert.include(Array.map(Array.flatten(yield* Fiber.join(heard)), Struct.get('key')), 'wanted')
		})
	)
})
