import {Array, Clock, Effect, Layer, MutableRef, Option} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {RUNTIME_PATH} from '#shared/schema.ts'
import {FirstValueSink, emitFirstValue, layerOtlp, makeClientTelemetry, readRuntimeConfig} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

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

			yield* readRuntimeConfig(RUNTIME_PATH).pipe(
				Effect.tapError(error => Effect.logWarning('Telemetry is off: the runtime config did not load', error)),
				Effect.option,
				Effect.flatMap(
					Effect.fnUntraced(function* (result) {
						const config = Option.getOrUndefined(result)
						if (config === undefined) return
						const url = Option.getOrUndefined(config.traces)
						if (url === undefined) return
						const exported = yield* layerOtlp(
							`${applicationName}-client`,
							url,
							'web',
							config.version,
							Option.some(started)
						).pipe(Layer.provide(keepaliveWhenHidden), Layer.buildWithScope(scope))
						const active = Option.getOrUndefined(yield* client.connect(exported, pageLeave))
						if (active !== undefined) {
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
						if (tracer !== undefined) {
							emitFirstValue(tracer, value)
							return
						}
						// Only a bounded set of completed first reads waits for config, never arbitrary spans or logs.
						const values = Option.getOrUndefined(MutableRef.get(pending))
						if (values !== undefined && values.length < 64) {
							MutableRef.set(pending, Option.some(Array.append(values, value)))
						}
					})
				)
			)
		})
	)
}
