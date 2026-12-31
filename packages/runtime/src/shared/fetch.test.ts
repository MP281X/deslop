import {assert, it} from '@effect/vitest'

import {Array, Cause, Effect, Exit, Fiber, MutableList, Predicate, Ref, Stream, String, Struct, Tracer} from 'effect'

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
				// oxlint-disable-next-line no-restricted-properties -- A stand-in for another program's server.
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
		assert.deepStrictEqual(Array.map(yield* Ref.get(signals), Struct.get('aborted')), [true])
	})
)

it.effect(
	'records an answer the caller could use as no failure, whatever its status, and one it could not as failed',
	Effect.fnUntraced(function* () {
		const spans = MutableList.make<Tracer.NativeSpan>()
		const client = HttpClient.make(request =>
			Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(
						String.endsWith(request.url, '/broken')
							? HttpServerResponse.text('{')
							: HttpServerResponse.empty({status: 404})
					)
				)
			)
		)
		const request = HttpClientRequest.get('https://example.test/')
		yield* Effect.all(
			[
				fetchDecoded(request, response => Effect.succeed(response.status === 404), '1 second'),
				// Passed over by whoever asked, it still failed.
				Effect.option(fetchDecoded(request, HttpClientResponse.filterStatusOk, '1 second')),
				Effect.option(
					fetchDecoded(HttpClientRequest.get('https://example.test/broken'), response => response.json, '1 second')
				)
			],
			{concurrency: 1}
		).pipe(
			Effect.provideService(HttpClient.HttpClient, client),
			Effect.provideService(
				Tracer.Tracer,
				Tracer.make({
					span: options => {
						const span = new Tracer.NativeSpan(options)
						MutableList.append(spans, span)
						return span
					}
				})
			)
		)
		assert.deepStrictEqual(
			Array.map(
				MutableList.toArray(spans),
				span => Predicate.isTagged(span.status, 'Ended') && Exit.isSuccess(span.status.exit)
			),
			[true, false, false]
		)
	})
)
