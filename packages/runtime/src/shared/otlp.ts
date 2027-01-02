import {Cause, Context, Effect, Layer, Option, Struct, pipe} from 'effect'

import {OtlpExporter, OtlpLogger, OtlpSerialization, OtlpTracer} from 'effect/observability'

import {layerTelemetryRedaction} from '#shared/telemetry.ts'
import type {Runtime} from '#shared/telemetry.ts'

// The exporter stays out of the rest of telemetry, so a page loads it beside its runtime config instead of before its first paint.

// Scope's receiver is public, so a page or phone sends no credentials, and a server only what its client adds; a release names its version, so Scope can drop what older ones sent.
export function layerOtlp(
	serviceName: string,
	url: string,
	// Scope sends itself traces only: a log line for each export it receives would be one more export.
	options: {
		readonly attributes?: Readonly<Record<string, string>>
		readonly runtime: Runtime
		readonly tracesOnly?: boolean
		readonly version?: string
	}
) {
	const resource = {
		attributes: {'scope.runtime': options.runtime, ...options.attributes},
		serviceName,
		// A local build or Simulator run is 0.1.0, unreleased: without a version, Scope never takes it for an old release.
		serviceVersion: Option.getOrUndefined(Option.liftPredicate(options.version, current => current !== '0.1.0'))
	}
	const spans = OtlpTracer.layer({resource, url: new URL('/v1/traces', url).href})
	return Layer.provide(
		options.tracesOnly === true
			? spans
			: Layer.merge(OtlpLogger.layer({resource, url: new URL('/v1/logs', url).href}), spans),
		OtlpSerialization.layerJson
	).pipe(
		Layer.catchCause(cause => {
			if (Cause.hasInterrupts(cause)) return Layer.effectDiscard(Effect.interrupt)
			return Layer.effectDiscard(Effect.logWarning('Telemetry is unavailable'))
		}),
		Layer.provideMerge(layerTelemetryRedaction)
	)
}

// What drains the exporter's spans and logs when the page or app is left.
export function otlpDrain(exported: Context.Context<never>) {
	return pipe(exported, Context.getOption(OtlpExporter.Flusher), Option.map(Struct.get('flush')))
}
