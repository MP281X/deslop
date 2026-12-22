import {assert, it} from '@effect/vitest'

import {Array, Duration, Effect, Fiber, Number, Option, Ref, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {inventorySources} from './collection.ts'

it.effect(
	'never waits long for one slow source, and shows its answer once it lands',
	Effect.fnUntraced(function* () {
		const reads = yield* Ref.make(0)
		const docker = Ref.update(reads, Number.increment).pipe(
			Effect.andThen(Effect.sleep(Duration.seconds(8))),
			Effect.as('{"ID":"a","Names":"web","Ports":"","State":"exited","Status":"Exited (0) 2 days ago"}')
		)
		const sources = yield* inventorySources(
			name => {
				if (name === 'docker') return docker
				return Effect.succeed(name === 'tailscale' ? '{}' : '[]')
			},
			Effect.succeed({rows: [], unreadable: 0})
		)
		// What Docker says in a scan `wait` seconds after the last.
		const scan = Effect.fnUntraced(function* (wait: number) {
			yield* TestClock.adjust(Duration.seconds(wait))
			const pending = yield* Effect.forkChild(sources.rest)
			yield* TestClock.adjust(Duration.seconds(2))
			const found = Option.getOrThrow(Array.head(yield* Fiber.join(pending)))
			return [found.items.length, Option.isSome(found.source.error)]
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
			Effect.flatMap(count => (count > 1 ? Effect.never : Effect.succeed('')))
		)
		const sources = yield* inventorySources(
			name => {
				if (name === 'docker') return docker
				return Effect.succeed(name === 'tailscale' ? '{}' : '[]')
			},
			Effect.succeed({rows: [], unreadable: 0})
		)
		yield* TestClock.setTime(300_000)
		yield* sources.rest
		yield* TestClock.adjust(Duration.minutes(5))
		yield* TestClock.setTime(301_000)
		const pending = yield* Effect.forkChild(sources.rest)
		yield* TestClock.adjust(Duration.seconds(2))
		const found = Option.getOrThrow(Array.head(yield* Fiber.join(pending)))
		assert.deepStrictEqual(found.source.error, Option.some('Still reading'))
	}, Effect.scoped)
)
