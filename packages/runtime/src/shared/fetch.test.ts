import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, Fiber, Ref, Stream} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {fetchDecoded} from './fetch.ts'

it.effect(
	'ends a body that stalls after its status at the one deadline, and releases it',
	Effect.fnUntraced(function* () {
		const signals = yield* Ref.make<readonly AbortSignal[]>([])
		// The host answers its status at once and then never finishes the body.
		const stalling = HttpClient.make((request, _url, signal) =>
			Effect.gen(function* () {
				yield* Ref.update(signals, Array.append(signal))
				return HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.stream(Stream.never)))
			})
		)
		const read = yield* Effect.forkChild(
			fetchDecoded(HttpClientRequest.get('https://example.test/'), response => response.text, '20 seconds').pipe(
				Effect.provideService(HttpClient.HttpClient, stalling),
				Effect.flip
			)
		)
		yield* TestClock.adjust('19 seconds')
		assert.isUndefined(read.pollUnsafe())
		yield* TestClock.adjust('1 second')
		assert.isTrue(Cause.isTimeoutError(yield* Fiber.join(read)))
		assert.deepStrictEqual(
			Array.map(yield* Ref.get(signals), signal => signal.aborted),
			[true]
		)
	})
)
