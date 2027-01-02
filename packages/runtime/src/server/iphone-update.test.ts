import {assert, it} from '@effect/vitest'

import {Effect, FileSystem, MutableRef} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- Only Expo's request headers decide whether a phone can take this update.
import {HttpServerRequest} from 'effect/http'
import {TestClock} from 'effect/testing'

import {acceptsUpdate, firstServed} from './iphone-update.ts'

it.effect(
	'dates an update a day after it came, and one that comes back by its return',
	Effect.fnUntraced(function* () {
		const file = MutableRef.make('')
		const files = FileSystem.makeNoop({
			readFileString: () => Effect.succeed(MutableRef.get(file)),
			writeFileString: (_path, text) => Effect.sync(() => MutableRef.set(file, text))
		})
		const served = Effect.fnUntraced(
			function* (hash: string, version: string) {
				yield* TestClock.adjust('1 hour')
				return yield* firstServed('/data/iphone-update.json', hash, version)
			},
			Effect.provideService(FileSystem.FileSystem, files)
		)
		const first = yield* served('first', '0.1.1')
		assert.strictEqual(first.at, '1970-01-02T01:00:00.000Z')
		assert.deepStrictEqual(yield* served('first', '0.1.2'), first)
		assert.strictEqual((yield* served('second', '0.1.3')).at, '1970-01-02T03:00:00.000Z')
		const reverted = yield* served('first', '0.1.4')
		assert.strictEqual(reverted.at, '1970-01-02T04:00:00.000Z')
		assert.strictEqual(reverted.version, '0.1.4')
	})
)

it('offers a compatible update unless this phone has failed to launch it', () => {
	const request = HttpServerRequest.fromWeb(
		new Request('https://app.example.test/api/iphone-update', {
			headers: {'expo-recent-failed-update-ids': '"older", "broken"', 'expo-runtime-version': 'installed'}
		})
	)
	assert.isFalse(acceptsUpdate(request, 'installed', 'broken'))
	assert.isFalse(acceptsUpdate(request, 'other', 'fixed'))
	assert.isTrue(acceptsUpdate(request, 'installed', 'fixed'))
})
