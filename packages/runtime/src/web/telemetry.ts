import {Array, Clock, Context, Effect, FiberSet, Layer, Logger, MutableRef, Option, Tracer, pipe} from 'effect'

import {HttpClientRequest, HttpClientResponse} from 'effect/http'
import {OtlpExporter} from 'effect/observability'

import {fetchDecoded} from '#shared/fetch.ts'
import {RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'
import {FirstValueSink, emitFirstValue, layerOtlp, layerTelemetryRedaction} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

export function layerWebTelemetry(applicationName: string) {
	return Layer.provideMerge(
		Layer.effectContext(
			Effect.gen(function* () {
				const scope = yield* Effect.scope
				const started = yield* Clock.currentTimeNanos
				const localTracer = yield* Effect.tracer
				const localLoggers = yield* Logger.CurrentLoggers
				const remote = MutableRef.make(Option.none<Tracer.Tracer>())
				const exportLoggers = MutableRef.make<readonly Logger.Logger<unknown, unknown>[]>([])
				const pending = MutableRef.make(Option.some<readonly FirstValue[]>([]))

				yield* fetchDecoded(
					HttpClientRequest.get(RUNTIME_PATH),
					response =>
						Effect.flatMap(
							HttpClientResponse.filterStatusOk(response),
							HttpClientResponse.schemaBodyJson(RuntimeConfig)
						),
					'3 seconds'
				).pipe(
					Effect.tapError(error => Effect.logWarning('Telemetry is off: the runtime config did not load', error)),
					Effect.option,
					Effect.flatMap(
						Effect.fnUntraced(function* (result) {
							const config = Option.getOrUndefined(result)
							if (config === undefined) return
							const url = Option.getOrUndefined(config.traces)
							if (url === undefined) return
							const exported = yield* Layer.buildWithScope(
								layerOtlp(`${applicationName}-client`, url, 'web', config.version, Option.some(started), {
									keepalive: true
								}),
								scope
							)
							const tracer = Option.fromUndefinedOr(Context.getOrUndefined(exported, Tracer.Tracer))
							MutableRef.set(remote, tracer)
							// A page that is left flushes what it has while the browser still sends the keepalive request.
							const flusher = Context.getOrUndefined(exported, OtlpExporter.Flusher)
							if (flusher !== undefined) {
								const drain = flusher.flush
								const runFlush = yield* FiberSet.makeRuntime()
								function flushOnLeave(event: Event) {
									if (event.type === 'pagehide' || document.visibilityState === 'hidden') runFlush(drain)
								}
								yield* Effect.acquireRelease(
									Effect.sync(() => {
										addEventListener('pagehide', flushOnLeave)
										document.addEventListener('visibilitychange', flushOnLeave)
										return () => {
											removeEventListener('pagehide', flushOnLeave)
											document.removeEventListener('visibilitychange', flushOnLeave)
											runFlush(drain)
										}
									}),
									cleanup => Effect.sync(cleanup)
								).pipe(Effect.andThen(Effect.never), Effect.forkScoped)
							}
							MutableRef.set(
								exportLoggers,
								Array.filter(
									Array.fromIterable(Context.get(exported, Logger.CurrentLoggers)),
									logger => !localLoggers.has(logger)
								)
							)
							const active = Option.getOrUndefined(tracer)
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

				return pipe(
					yield* Layer.build(
						Logger.layer(
							[
								Logger.make(options =>
									Array.forEach(MutableRef.get(exportLoggers), logger => {
										logger.log(options)
									})
								)
							],
							{mergeWithExisting: true}
						)
					),
					Context.add(
						Tracer.Tracer,
						Tracer.make({
							context: localTracer.context,
							span: options => Option.getOrElse(MutableRef.get(remote), () => localTracer).span(options)
						})
					),
					Context.add(FirstValueSink, value =>
						Effect.sync(() => {
							const tracer = Option.getOrUndefined(MutableRef.get(remote))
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
		),
		layerTelemetryRedaction
	)
}
