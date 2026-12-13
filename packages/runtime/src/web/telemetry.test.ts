import {assert, it} from '@effect/vitest'

import {Array, Context, Duration, Effect, Fiber, Layer, Number, Ref, String} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse, UrlParams} from 'effect/http'
import type {HttpClientError, HttpClientRequest} from 'effect/http'
import {TestClock} from 'effect/testing'

import {ExporterChunk, layerWebTelemetry} from './telemetry.ts'

import {layerOtlp, otlpDrain} from '#shared/otlp.ts'

function telemetry(config: Effect.Effect<void>, requests: Ref.Ref<number>) {
	return Layer.build(
		Layer.provide(
			layerWebTelemetry('tests'),
			Layer.mergeAll(
				// The chunk is already here: the test clock holds only the config.
				Layer.succeed(ExporterChunk, Effect.succeed({layerOtlp, otlpDrain})),
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.makeWith(
						Effect.fnUntraced(function* (
							prepared: Effect.Effect<HttpClientRequest.HttpClientRequest, HttpClientError.HttpClientError>
						) {
							const request = yield* prepared
							yield* Ref.update(requests, Number.increment)
							// Only the runtime config waits; an OTLP export at teardown answers at once, since the test clock is frozen then.
							if (String.includes(request.url, '/api/runtime')) yield* config
							return HttpClientResponse.fromWeb(
								request,
								HttpServerResponse.toWeb(
									HttpServerResponse.jsonUnsafe({name: 'tests', traces: 'https://scope.invalid', version: '0.1.1'})
								)
							)
						}),
						Effect.succeed
					)
				)
			)
		)
	)
}

const startRead = Effect.fnUntraced(function* (opened: Ref.Ref<readonly string[]>, name: string) {
	yield* Ref.update(opened, Array.append(name))
	return yield* Effect.makeSpan('read')
})

it.effect(
	'starts cold and warm work once and installs tracing without replacing their context',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(0)
		const opened = yield* Ref.make<readonly string[]>([])
		const build = yield* Effect.forkChild(telemetry(Effect.sleep('1400 millis'), requests))
		yield* TestClock.adjust(Duration.zero)
		assert.isDefined(build.pollUnsafe())
		const services = yield* Fiber.join(build)
		assert.include(Context.get(services, UrlParams.CurrentRedactedNames), 'token')
		const cold = yield* Effect.provideContext(startRead(opened, 'cold'), services)
		assert.deepStrictEqual(yield* Ref.get(opened), ['cold'])

		yield* TestClock.adjust('1400 millis')
		assert.notStrictEqual(
			cold.constructor,
			(yield* Effect.provideContext(startRead(opened, 'warm'), services)).constructor
		)
		assert.deepStrictEqual(yield* Ref.get(opened), ['cold', 'warm'])
		assert.strictEqual(yield* Ref.get(requests), 1)
	})
)

it.effect(
	'leaves work and redaction active when the config never answers',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(0)
		const opened = yield* Ref.make<readonly string[]>([])
		const build = yield* Effect.forkChild(telemetry(Effect.never, requests))
		yield* TestClock.adjust(Duration.zero)
		assert.isDefined(build.pollUnsafe())
		const services = yield* Fiber.join(build)
		yield* Effect.provideContext(startRead(opened, 'cold'), services)

		yield* TestClock.adjust('3 seconds')
		yield* Effect.provideContext(startRead(opened, 'warm'), services)
		assert.deepStrictEqual(yield* Ref.get(opened), ['cold', 'warm'])
		assert.strictEqual(yield* Ref.get(requests), 1)
		assert.include(Context.get(services, UrlParams.CurrentRedactedNames), 'client_secret')
	})
)
