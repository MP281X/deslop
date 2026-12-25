import {Clock, Context, Effect, Exit, FiberSet, Layer, MutableRef, Number, Option, Record} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Renderer} from 'effect/ui'
import {requireNativeModule} from 'expo'
import {AppState} from 'react-native'

import {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {RUNTIME_PATH} from '#shared/schema.ts'
import {FirstValueSink, clientTelemetry} from '#shared/telemetry.ts'

// How long after its code runs a launch shows something, told once: the first commit reaches the main thread, one frame starts after it and the next shows it.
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
				if (MutableRef.getAndSet(told, true)) return
				requestAnimationFrame(() => {
					requestAnimationFrame(() => {
						run(shown)
					})
				})
			}
		})
	})
)

declare type Fold = {readonly attributes: Record.ReadonlyRecord<string, boolean | number>; readonly lasted: number}

declare type FoldEvents = {addListener: (event: 'folded', listener: (fold: Fold) => void) => {remove: () => void}}

// Each fold as Swift watched it, from the hinge's first degree until it rests: its frames, how many were late and the longest wait for one, in milliseconds.
const layerFolds = Layer.effectDiscard(
	Effect.gen(function* () {
		const run = yield* FiberSet.makeRuntime()
		const tell = Effect.fnUntraced(function* (fold: Fold) {
			const tracer = yield* Effect.tracer
			const end = yield* Clock.currentTimeNanos
			const span = tracer.span({
				annotations: Context.empty(),
				kind: 'internal',
				links: [],
				name: 'Motion.fold',
				parent: Option.none(),
				root: true,
				sampled: true,
				startTime: end - BigInt(Number.round(fold.lasted * 1e6, 0))
			})
			Record.map(fold.attributes, (value, name) => {
				span.attribute(name, value)
			})
			span.end(end, Exit.void)
		})
		yield* Effect.acquireRelease(
			Effect.sync(() =>
				requireNativeModule<FoldEvents>('DeslopComponents').addListener('folded', fold => {
					run(tell(fold))
				})
			),
			subscription => Effect.sync(subscription.remove.bind(subscription))
		)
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
		return Layer.provideMerge(Layer.mergeAll(layerFirstFrame, layerFolds), telemetry)
	}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer))
}
