import {Array, Cause, Clock, Context, Effect, Layer, MutableRef, Option, Predicate} from 'effect'

import {FetchHttpClient} from 'effect/http'

import type {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {RUNTIME_PATH} from '#shared/schema.ts'
import {FirstValueSink, emitFirstValue, makeClientTelemetry, readRuntimeConfig} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

// The exporter is a chunk of its own that loads beside the runtime config, so the first paint never waits for it.
export const ExporterChunk = Context.Reference<
	Effect.Effect<{readonly layerOtlp: typeof layerOtlp; readonly otlpDrain: typeof otlpDrain}, Cause.UnknownError>
>('@deslop/runtime/web/telemetry/ExporterChunk', {
	defaultValue: () =>
		Effect.tryPromise({
			catch: cause => new Cause.UnknownError(cause, 'The telemetry exporter did not load'),
			try: () => import('#shared/otlp.ts')
		})
})

// Only exports fired while the tab is hidden use `keepalive`: browsers cap keepalive bodies at 64 KiB.
const keepaliveWhenHidden = Layer.effect(
	FetchHttpClient.Fetch,
	Effect.map(FetchHttpClient.Fetch, current => (input, init) => {
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
			return current(input, {...init, keepalive: true})
		}
		return current(input, init)
	})
)

const pageLeave =
	typeof document !== 'undefined' && typeof addEventListener === 'function'
		? Option.some((flush: () => void) => {
				function onLeave(event: Event) {
					if (event.type === 'pagehide' || document.visibilityState === 'hidden') flush()
				}
				addEventListener('pagehide', onLeave)
				document.addEventListener('visibilitychange', onLeave)
				return () => {
					removeEventListener('pagehide', onLeave)
					document.removeEventListener('visibilitychange', onLeave)
				}
			})
		: Option.none()

export function layerWebTelemetry(applicationName: string) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const scope = yield* Effect.scope
			const started = yield* Clock.currentTimeNanos
			const client = yield* makeClientTelemetry()
			const pending = MutableRef.make(Option.some<readonly FirstValue[]>([]))

			yield* Effect.all(
				{
					config: readRuntimeConfig(RUNTIME_PATH).pipe(
						Effect.tapError(error => Effect.logWarning('Telemetry is off: the runtime config did not load', error)),
						Effect.option
					),
					exporter: (yield* ExporterChunk).pipe(
						Effect.tapError(error => Effect.logWarning('Telemetry is off', error)),
						Effect.option
					)
				},
				{concurrency: 'unbounded'}
			).pipe(
				Effect.flatMap(
					Effect.fnUntraced(function* (loaded) {
						const config = Option.getOrUndefined(loaded.config)
						const otlp = Option.getOrUndefined(loaded.exporter)
						if (Predicate.isUndefined(config) || Predicate.isUndefined(otlp)) return
						const url = Option.getOrUndefined(config.traces)
						if (Predicate.isUndefined(url)) return
						const exported = yield* otlp
							.layerOtlp(`${applicationName}-client`, url, 'web', config.version, Option.some(started))
							.pipe(Layer.provide(keepaliveWhenHidden), Layer.buildWithScope(scope))
						const active = Option.getOrUndefined(yield* client.connect(exported, otlp.otlpDrain(exported), pageLeave))
						if (Predicate.isNotUndefined(active)) {
							for (const value of Option.getOrElse(MutableRef.get(pending), Array.empty<FirstValue>)) {
								emitFirstValue(active, value)
							}
						}
					})
				),
				Effect.ensuring(Effect.sync(() => MutableRef.set(pending, Option.none()))),
				Effect.interruptible,
				Effect.forkScoped
			)

			return Layer.mergeAll(
				client.layer,
				Layer.succeed(FirstValueSink, value =>
					Effect.sync(() => {
						const tracer = Option.getOrUndefined(MutableRef.get(client.remote))
						if (Predicate.isNotUndefined(tracer)) {
							emitFirstValue(tracer, value)
							return
						}
						// Only a bounded set of completed first reads waits for config, never arbitrary spans or logs.
						const values = Option.getOrUndefined(MutableRef.get(pending))
						if (Predicate.isNotUndefined(values) && values.length < 64) {
							MutableRef.set(pending, Option.some(Array.append(values, value)))
						}
					})
				)
			)
		})
	)
}
