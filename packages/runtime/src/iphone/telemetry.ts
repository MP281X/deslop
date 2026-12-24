import {Clock, Effect, FiberSet, Layer, MutableRef, Option} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Renderer} from 'effect/ui'
import {AppState} from 'react-native'

import {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {RUNTIME_PATH} from '#shared/schema.ts'
import {FirstValueSink, clientTelemetry} from '#shared/telemetry.ts'

// How long after its code runs a launch shows something, told once: the first commit reaches the main thread, one frame starts after it and the next shows it. A launch in the background shows nothing.
const layerFirstFrame = Layer.unwrap(
	Effect.gen(function* () {
		const sink = yield* FirstValueSink
		const start = yield* Clock.currentTimeNanos
		const run = yield* FiberSet.makeRuntime()
		const told = MutableRef.make(false)
		const shown = Effect.flatMap(Clock.currentTimeNanos, end =>
			sink({call: Option.none(), end, method: Option.none(), name: 'First frame', start})
		)
		return Renderer.slowPhases({
			flush: 0,
			onSlow: () => {
				if (MutableRef.getAndSet(told, true) || AppState.currentState === 'background') return
				requestAnimationFrame(() => {
					requestAnimationFrame(() => {
						run(shown)
					})
				})
			}
		})
	})
)

// The same telemetry as the web's, sent when the app leaves the foreground.
export function layerIPhoneTelemetry(app: string, appOrigin: string) {
	return Effect.gen(function* () {
		const telemetry = yield* clientTelemetry({
			config: new URL(RUNTIME_PATH, appOrigin).href,
			exporter: Effect.succeed({layerOtlp, otlpDrain}),
			layerFetch: Layer.empty,
			onLeave: Option.some(flush => {
				const subscription = AppState.addEventListener('change', state => {
					if (state !== 'active') flush()
				})
				return () => subscription.remove()
			}),
			runtime: 'mobile',
			service: `${app}-ios`
		})
		// The atoms' RPC reads run in a runtime of their own, which takes global layers.
		yield* Effect.sync(() => Atom.runtime.addGlobalLayer(telemetry))
		return Layer.provideMerge(layerFirstFrame, telemetry)
	}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer))
}
