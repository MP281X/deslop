import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Deferred,
	Duration,
	Effect,
	Exit,
	Fiber,
	Function,
	Layer,
	Logger,
	MutableRef,
	Number,
	Option,
	Ref,
	Scope,
	String,
	Tracer
} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse, UrlParams} from 'effect/http'
import type {HttpClientError, HttpClientRequest} from 'effect/http'
import {TestClock} from 'effect/testing'

import {layerOtlp} from './otlp.ts'
import {FirstValueSink, clientTelemetry} from './telemetry.ts'

// A page or app whose runtime config takes `config` to arrive; `drain` is what leaving it sends.
function telemetry(
	config: Effect.Effect<void>,
	requests: Ref.Ref<number>,
	drain = Option.none<Effect.Effect<void>>(),
	options: {readonly exporter?: typeof layerOtlp; readonly onLeave?: (flush: () => void) => Effect.Effect<void>} = {}
) {
	return Layer.build(
		Layer.provide(
			Layer.unwrap(
				clientTelemetry({
					config: '/api/runtime',
					exporter: Effect.succeed({layerOtlp: options.exporter ?? layerOtlp, otlpDrain: () => drain}),
					layerFetch: Layer.empty,
					onLeave: options.onLeave ?? (() => Effect.void),
					runtime: 'web',
					service: 'tests'
				})
			),
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.makeWith(
					Effect.fnUntraced(function* (
						prepared: Effect.Effect<HttpClientRequest.HttpClientRequest, HttpClientError.HttpClientError>
					) {
						const request = yield* prepared
						yield* Ref.update(requests, Number.increment)
						// Only the runtime config waits; an OTLP export at teardown answers at once, since the test clock is frozen then.
						if (String.includes(request.url, '/api/runtime')) {
							assert.isUndefined(request.headers['traceparent'])
							yield* config
						}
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
	'leaves work and redaction active without the config, and asks again until it answers',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(0)
		const opened = yield* Ref.make<readonly string[]>([])
		const services = yield* telemetry(
			Effect.flatMap(Ref.get(requests), asked => (asked === 1 ? Effect.never : Effect.void)),
			requests
		)
		yield* TestClock.adjust('3 seconds')
		const cold = yield* Effect.provideContext(startRead(opened, 'cold'), services)
		assert.strictEqual(yield* Ref.get(requests), 1)
		assert.include(Context.get(services, UrlParams.CurrentRedactedNames), 'client_secret')

		yield* TestClock.adjust('1 hour')
		assert.notStrictEqual(
			cold.constructor,
			(yield* Effect.provideContext(startRead(opened, 'warm'), services)).constructor
		)
		assert.deepStrictEqual(yield* Ref.get(opened), ['cold', 'warm'])
		assert.strictEqual(yield* Ref.get(requests), 2)
	})
)

it.effect(
	'drains the exporter when the page or app is left, within two seconds',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(0)
		const drained = yield* Ref.make(0)
		// An export takes time: one forked into the closing scope would be interrupted before it ends.
		const slow = Effect.andThen(Effect.sleep('100 millis'), Ref.update(drained, Number.increment))
		const scope = yield* Scope.make()
		yield* Scope.provide(telemetry(Effect.void, requests, Option.some(slow)), scope)
		yield* TestClock.adjust(Duration.zero)
		const left = yield* Effect.forkChild(Scope.close(scope, Exit.void))
		yield* TestClock.adjust('100 millis')
		yield* Fiber.join(left)
		assert.strictEqual(yield* Ref.get(drained), 1)

		// A stalled exporter does not hold the leave.
		const stalled = yield* Scope.make()
		yield* Scope.provide(telemetry(Effect.void, requests, Option.some(Effect.never)), stalled)
		yield* TestClock.adjust(Duration.zero)
		const leaving = yield* Effect.forkChild(Scope.close(stalled, Exit.void))
		yield* TestClock.adjust('2 seconds')
		yield* Fiber.join(leaving)
	})
)

it.effect(
	'sends the first 64 reads that finished before the config, each once, and drains when the page or app is left',
	Effect.fnUntraced(function* () {
		const requests = yield* Ref.make(0)
		const drained = yield* Ref.make(0)
		const leave = MutableRef.make(Function.constVoid)
		const sent = MutableRef.make<readonly string[]>([])
		const config = yield* Deferred.make<void>()
		const sink = Context.get(
			yield* telemetry(Deferred.await(config), requests, Option.some(Ref.update(drained, Number.increment)), {
				exporter: () =>
					Layer.succeed(
						Tracer.Tracer,
						Tracer.make({
							span: options => {
								MutableRef.update(sent, Array.append(options.name))
								return new Tracer.NativeSpan(options)
							}
						})
					),
				onLeave: flush =>
					Effect.sync(() => {
						MutableRef.set(leave, flush)
					})
			}),
			FirstValueSink
		)
		function tell(name: string) {
			return sink({call: Option.none(), end: 1n, kept: Option.none(), method: Option.none(), name, start: 0n})
		}
		const early = Array.makeBy(65, index => `read ${index}`)
		yield* Effect.forEach(early, tell, {concurrency: 1})
		assert.deepStrictEqual(MutableRef.get(sent), [])
		yield* Deferred.succeed(config, undefined)
		yield* TestClock.adjust(Duration.zero)
		yield* tell('late')
		assert.deepStrictEqual(MutableRef.get(sent), [...Array.take(early, 64), 'late'])

		MutableRef.get(leave)()
		yield* TestClock.adjust(Duration.zero)
		assert.strictEqual(yield* Ref.get(drained), 1)
	})
)

it.effect(
	'sends what was logged before the config came, once',
	Effect.fnUntraced(function* () {
		const sent = MutableRef.make<readonly unknown[]>([])
		const config = yield* Deferred.make<void>()
		const services = yield* telemetry(Deferred.await(config), yield* Ref.make(0), Option.none(), {
			exporter: () =>
				Layer.merge(
					Layer.succeed(Tracer.Tracer, Tracer.make({span: options => new Tracer.NativeSpan(options)})),
					Logger.layer([Logger.make(entry => MutableRef.update(sent, Array.append(entry.message)))], {
						mergeWithExisting: true
					})
				)
		})
		function log(message: string) {
			return Effect.provideContext(Effect.logInfo(message), services)
		}
		yield* log('early')
		assert.deepStrictEqual(sent.current, [])
		yield* Deferred.succeed(config, undefined)
		yield* TestClock.adjust(Duration.zero)
		yield* log('late')
		assert.deepStrictEqual(sent.current, [['early'], ['late']])
	})
)
