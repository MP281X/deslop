import {assert, it} from '@effect/vitest'

import {Array, Duration, Effect, Fiber, Function, Number, Option, Ref, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {inventorySources} from './collection.ts'

it.effect(
	'never waits long for one slow source, and shows its answer once it lands',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const docker = Ref.update(reads, Number.increment).pipe(
			Effect.andThen(Effect.sleep(Duration.seconds(8))),
			Effect.as([{Id: 'a', Names: ['/web'], Ports: [], State: 'exited', Status: 'Exited (0) 2 days ago'}])
		)
		const sources = yield* inventorySources(
			() => Effect.succeed('[]'),
			{containers: docker, heard: Effect.succeedNone, run: Function.constant(Effect.never)},
			Effect.succeedNone
		)
		// What Docker says in a scan `wait` seconds after the last.
		const scan = Effect.fnUntraced(function* (wait: number) {
			yield* TestClock.adjust(Duration.seconds(wait))
			const pending = yield* Effect.forkChild(sources.docker)
			yield* TestClock.adjust(Duration.seconds(2))
			const found = yield* Fiber.join(pending)
			return [found.items.length, Array.isReadonlyArrayNonEmpty(found.errors)]
		})
		assert.deepStrictEqual(yield* scan(0), [0, true])
		// The second scan joins the read already under way.
		assert.deepStrictEqual(yield* scan(1), [0, true])
		assert.strictEqual(yield* Ref.get(reads), 1)
		// A recent answer stands while the next is read.
		assert.deepStrictEqual(yield* scan(5), [1, false])
		assert.strictEqual(yield* Ref.get(reads), 2)
	}, Effect.scoped)
)

it.effect(
	'says an old answer is old even after the clock was set back',
	Effect.fnUntraced(function* () {
		const docker = pipe(
			yield* Ref.make(0),
			Ref.updateAndGet(Number.increment),
			Effect.flatMap(count => (count > 1 ? Effect.never : Effect.succeed([])))
		)
		const sources = yield* inventorySources(
			() => Effect.succeed('[]'),
			{containers: docker, heard: Effect.succeedNone, run: Function.constant(Effect.never)},
			Effect.succeedNone
		)
		yield* TestClock.setTime(300_000)
		yield* sources.docker
		yield* TestClock.adjust(Duration.minutes(5))
		yield* TestClock.setTime(301_000)
		const pending = yield* Effect.forkChild(sources.docker)
		yield* TestClock.adjust(Duration.seconds(2))
		const found = yield* Fiber.join(pending)
		assert.match(found.errors[0] ?? '', /Docker: 5m.*Still reading/u)
	}, Effect.scoped)
)

it.effect(
	'asks a source again only once it told of a change, nobody listens to it, it left something out, or five minutes passed',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const heard = yield* Ref.make(Option.some(1))
		const listed = yield* Ref.make(Array.empty<unknown>())
		const sources = yield* inventorySources(
			() => Effect.succeed('[]'),
			{
				containers: pipe(reads, Ref.update(Number.increment), Effect.andThen(Ref.get(listed))),
				heard: Ref.get(heard),
				run: Function.constant(Effect.never)
			},
			Effect.succeedNone
		)
		// How often three looks in a row ask.
		const asks = Effect.gen(function* () {
			yield* Ref.set(reads, 0)
			yield* Effect.repeat(sources.docker, {times: 2})
			return yield* Ref.get(reads)
		})
		assert.deepStrictEqual([yield* asks, yield* asks], [1, 0])
		yield* Ref.set(heard, Option.some(2))
		assert.deepStrictEqual([yield* asks, yield* asks], [1, 0])
		yield* Ref.set(heard, Option.none())
		assert.strictEqual(yield* asks, 3)
		yield* Ref.set(heard, Option.some(3))
		yield* Ref.set(listed, ['damaged'])
		assert.strictEqual(yield* asks, 3)
		yield* Ref.set(listed, [])
		assert.deepStrictEqual([yield* asks, yield* asks], [1, 0])
		yield* TestClock.adjust(Duration.minutes(5))
		assert.strictEqual(yield* asks, 1)
	}, Effect.scoped)
)
