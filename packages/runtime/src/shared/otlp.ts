import {Cause, Clock, Context, Effect, Layer, Option, Struct, pipe} from 'effect'

import {Otlp, OtlpExporter} from 'effect/observability'

import {METRICS_INTERVAL} from '#shared/metrics.ts'
import {layerTelemetryRedaction} from '#shared/telemetry.ts'
import type {Runtime} from '#shared/telemetry.ts'

// The exporter stays out of the rest of telemetry, so a page loads it beside its runtime config instead of before its first paint.

// Scope's receiver is public, so exporters send no credentials; a release names its version, so Scope can drop what older ones sent.
export function layerOtlp(
	serviceName: string,
	url: string,
	runtime: Runtime,
	version: string,
	started: Option.Option<bigint>
) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const start = `${yield* Option.match(started, {onNone: () => Clock.currentTimeNanos, onSome: Effect.succeed})}`
			const resource = {
				attributes: {'scope.run.started_unix_nano': start, 'scope.runtime': runtime, 'service.instance.id': start},
				serviceName,
				// A local build or Simulator run is 0.1.0, unreleased: without a version, Scope never takes it for an old release.
				serviceVersion: Option.getOrUndefined(Option.liftPredicate(version, current => current !== '0.1.0'))
			}
			return Otlp.layerJson({
				baseUrl: url,
				metricsExportInterval: METRICS_INTERVAL,
				metricsTemporality: 'delta',
				resource
			})
		})
	).pipe(
		Layer.catchCause(cause => {
			if (Cause.hasInterrupts(cause)) return Layer.effectDiscard(Effect.interrupt)
			return Layer.effectDiscard(Effect.logWarning('Telemetry is unavailable'))
		}),
		Layer.provideMerge(layerTelemetryRedaction)
	)
}

// What drains the exporter's spans, logs and metrics when the page or app is left.
export function otlpDrain(exported: Context.Context<never>) {
	return pipe(exported, Context.getOption(OtlpExporter.Flusher), Option.map(Struct.get('flush')))
}
