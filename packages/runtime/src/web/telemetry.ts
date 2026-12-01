import {Array, Clock, Context, Effect, Layer, Logger, MutableRef, Option, Tracer, pipe} from 'effect'

import {HttpClient, HttpClientResponse} from 'effect/http'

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

				function connect(config: RuntimeConfig) {
					return Option.match(config.traces, {
						onNone: () => Effect.void,
						onSome: url =>
							Effect.gen(function* () {
								const exported = yield* Layer.buildWithScope(
									layerOtlp(`${applicationName}-client`, url, 'web', config.version, started),
									scope
								)
								const tracer = Option.fromUndefinedOr(Context.getOrUndefined(exported, Tracer.Tracer))
								MutableRef.set(remote, tracer)
								MutableRef.set(
									exportLoggers,
									Array.filter(
										Array.fromIterable(Context.get(exported, Logger.CurrentLoggers)),
										logger => !localLoggers.has(logger)
									)
								)
								Option.map(tracer, active =>
									Option.map(MutableRef.get(pending), values =>
										Array.forEach(values, value => emitFirstValue(active, value))
									)
								)
							})
					})
				}

				yield* pipe(
					(yield* HttpClient.HttpClient).get(RUNTIME_PATH),
					Effect.flatMap(HttpClientResponse.filterStatusOk),
					Effect.flatMap(HttpClientResponse.schemaBodyJson(RuntimeConfig)),
					Effect.timeout('3 seconds'),
					Effect.tapError(error => Effect.logWarning('Telemetry is off: the runtime config did not load', error)),
					Effect.option,
					Effect.flatMap(Option.match({onNone: () => Effect.void, onSome: connect})),
					Effect.ensuring(Effect.sync(() => MutableRef.set(pending, Option.none()))),
					Effect.interruptible,
					Effect.forkScoped
				)

				const logs = yield* Layer.build(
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
				)
				return pipe(
					logs,
					Context.add(
						Tracer.Tracer,
						Tracer.make({
							context: localTracer.context,
							span: options => Option.getOrElse(MutableRef.get(remote), () => localTracer).span(options)
						})
					),
					Context.add(FirstValueSink, value =>
						Effect.sync(() =>
							Option.match(MutableRef.get(remote), {
								onNone: () =>
									// Only a bounded set of completed first reads waits for config, never arbitrary spans or logs.
									MutableRef.update(
										pending,
										Option.map(values => {
											if (values.length >= 64) return values
											return Array.append(values, value)
										})
									),
								onSome: tracer => emitFirstValue(tracer, value)
							})
						)
					)
				)
			})
		),
		layerTelemetryRedaction
	)
}
