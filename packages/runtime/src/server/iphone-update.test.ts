import {assert, it} from '@effect/vitest'

import {DateTime, Effect, FileSystem, MutableRef, Option} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- Only Expo's request headers decide whether a phone can take this update.
import {HttpServerRequest} from 'effect/http'
import {TestClock} from 'effect/testing'

import {acceptsUpdate, firstServed, isOffered, standingOf} from './iphone-update.ts'

import {IPhoneRunning} from '#shared/iphone-update.ts'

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

it('tells a phone that cannot read its server what brings the two together', () => {
	const server = {id: 'newest', runtime: 'native-2', update: '0.1.11', version: '0.1.12'}
	function phone(native: string, runtime: string, bundle: string, update: Option.Option<string>) {
		return standingOf(IPhoneRunning.make({bundle: Option.some(bundle), native, runtime, update}), server)
	}
	assert.strictEqual(phone('0.1.9', 'native-2', '0.1.9', Option.some('older')), 'Ready')
	assert.strictEqual(phone('0.1.9', 'native-2', '0.1.11', Option.some('newest')), 'Same')
	// The JavaScript inside the native build has no update id.
	assert.strictEqual(phone('0.1.11', 'native-2', '0.1.11', Option.none()), 'Same')
	// Apple took the native build only with a later release than the one that first served its JavaScript.
	assert.strictEqual(phone('0.1.12', 'native-2', '0.1.12', Option.none()), 'Same')
	assert.strictEqual(phone('0.1.13', 'native-2', '0.1.13', Option.none()), 'Coming')
	assert.strictEqual(phone('0.1.9', 'native-1', '0.1.9', Option.none()), 'TestFlight')
	// Ten comes after nine, and a phone ahead waits for its server.
	assert.strictEqual(phone('0.1.13', 'native-3', '0.1.13', Option.none()), 'Coming')
})

it('sends to TestFlight only for the build it needs, once Apple has had time to offer it', () => {
	const uploads = [{created_at: DateTime.makeUnsafe('2027-01-02T10:00:00Z'), payload: {fingerprint: 'native-2'}}]
	assert.isFalse(isOffered(uploads, 'native-2', DateTime.makeUnsafe('2027-01-02T10:14:00Z')))
	assert.isTrue(isOffered(uploads, 'native-2', DateTime.makeUnsafe('2027-01-02T10:15:00Z')))
	assert.isFalse(isOffered(uploads, 'native-3', DateTime.makeUnsafe('2027-01-02T12:00:00Z')))
	assert.isFalse(isOffered([], 'native-2', DateTime.makeUnsafe('2027-01-02T12:00:00Z')))
})
