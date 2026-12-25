import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, MutableRef} from 'effect'

import {TestClock} from 'effect/testing'

import {firstServed} from './iphone-update.ts'

it.effect(
	'dates an update a day after it came, and one that comes back by its return',
	Effect.fnUntraced(function* () {
		const file = MutableRef.make('')
		const files = FileSystem.makeNoop({
			readFileString: () => Effect.succeed(MutableRef.get(file)),
			writeFileString: (_path, text) => Effect.sync(() => MutableRef.set(file, text))
		})
		const served = Effect.fnUntraced(
			function* (hash: string) {
				yield* TestClock.adjust('1 hour')
				return yield* firstServed('/data/iphone-update.json', hash)
			},
			Effect.provideService(FileSystem.FileSystem, files)
		)
		assert.strictEqual(yield* served('first'), '1970-01-02T01:00:00.000Z')
		assert.strictEqual(yield* served('first'), '1970-01-02T01:00:00.000Z')
		assert.strictEqual(yield* served('second'), '1970-01-02T03:00:00.000Z')
		assert.strictEqual(yield* served('first'), '1970-01-02T04:00:00.000Z')
	})
)
