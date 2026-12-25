import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, MutableRef, String} from 'effect'

import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {firstServed, offered} from './iphone-update.ts'

const update = {id: '0b7c1f4e-0000-4000-8000-000000000001', runtimeVersion: String.repeat('a', 64)}

// JavaScript that needs Swift the phone lacks would stop it from opening.
it.each([
	['its own native version', {'expo-runtime-version': update.runtimeVersion}, true],
	['another native version', {'expo-runtime-version': String.repeat('b', 64)}, false],
	['no native version', {}, false],
	[
		'the update it already runs, as iOS writes its id',
		{'expo-current-update-id': String.toUpperCase(update.id), 'expo-runtime-version': update.runtimeVersion},
		false
	]
])('offers the update to a phone that names %s: %o', (_phone, headers, expected) => {
	assert.strictEqual(offered(Headers.fromInput(headers), update), expected)
})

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
