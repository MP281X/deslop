import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, Fiber, Layer, Ref, Stream} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {fetchDecoded} from './fetch.ts'

it.effect(
	'ends a body that stalls after its status at the one deadline, and releases it',
	Effect.fnUntraced(function* () {
		const signals = yield* Ref.make<readonly AbortSignal[]>([])
		// The host answers its status at once and then never finishes the body.
		const stalling = Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make((request, _url, signal) =>
				Effect.gen(function* () {
					yield* Ref.update(signals, Array.append(signal))
					return HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.stream(Stream.never)))
				})
			)
		)
		const read = yield* Effect.forkChild(
			fetchDecoded(HttpClientRequest.get('https://example.test/'), response => response.text, '20 seconds').pipe(
				Effect.provide(stalling),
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

// The response itself, or its body as a stream, never leaves the deadline: a read returning either gets no Effect back.
const request = HttpClientRequest.get('https://example.test/')
type Fetches<F> = [F] extends [Effect.Effect<unknown, unknown, unknown>] ? true : false
export const canaries = [
	false satisfies Fetches<ReturnType<typeof fetchDecoded<never, never>>>,
	false satisfies Fetches<ReturnType<typeof fetchDecoded<string, never, never>> | typeof leakedResponse>,
	false satisfies Fetches<typeof leakedBody>,
	true satisfies Fetches<typeof decoded>
] as const
const leakedResponse = fetchDecoded(request, Effect.succeed, '1 second')
const leakedBody = fetchDecoded(request, response => Effect.succeed(response.stream), '1 second')
const decoded = fetchDecoded(request, response => response.text, '1 second')
