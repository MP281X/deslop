import {Array, Cause, Clock, Context, Duration, Effect, Exit, Layer, Option, Schema} from 'effect'
import type {Tracer} from 'effect'

import {FetchHttpClient, Headers, UrlParams} from 'effect/http'
import {OtlpLogger, OtlpMetrics, OtlpSerialization, OtlpTracer} from 'effect/observability'

export type Runtime = typeof Runtime.Type
const Runtime = Schema.Literals(['web', 'mobile', 'server'])

export type FirstValue = {readonly end: bigint; readonly method: Option.Option<string>; readonly start: bigint}

export function emitFirstValue(tracer: Tracer.Tracer, value: FirstValue) {
	const span = tracer.span({
		annotations: Context.empty(),
		kind: 'client',
		links: [],
		name: 'Read.firstValue',
		parent: Option.none(),
		root: true,
		sampled: true,
		startTime: value.start
	})
	Option.map(value.method, method => span.attribute('rpc.method', method))
	span.end(value.end, Exit.void)
}

export const FirstValueSink = Context.Reference<(value: FirstValue) => Effect.Effect<void>>(
	'@deslop/runtime/shared/telemetry/FirstValueSink',
	{defaultValue: () => value => Effect.map(Effect.tracer, tracer => emitFirstValue(tracer, value))}
)

export const layerTelemetryRedaction = Layer.effectContext(
	Effect.gen(function* () {
		const headers = yield* Headers.CurrentRedactedNames
		const query = yield* UrlParams.CurrentRedactedNames
		return Context.add(
			Context.make(
				UrlParams.CurrentRedactedNames,
				Array.dedupe([
					...query,
					'code',
					'state',
					'request',
					'access_token',
					'refresh_token',
					'id_token',
					'client_secret',
					'client_assertion',
					'code_verifier',
					'session',
					'token',
					// A pasted MCP server URL can carry its credential in the query.
					'api_key',
					'key'
				])
			),
			Headers.CurrentRedactedNames,
			Array.dedupe([...headers, 'authorization', 'cookie', 'set-cookie', 'x-api-key'])
		)
	})
)

// Scope's receiver is public, so exporters send no credentials; a release names its version, so Scope can drop what older ones sent. A browser keeps the last export alive as the page is left.
export function layerOtlp(
	serviceName: string,
	url: string,
	runtime: Runtime,
	version: string,
	started: Option.Option<bigint>,
	options: {readonly keepalive?: boolean} = {}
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
			return Layer.provide(
				Layer.mergeAll(
					OtlpTracer.layer({resource, url: new URL('/v1/traces', url).href}),
					OtlpLogger.layer({resource, url: new URL('/v1/logs', url).href}),
					OtlpMetrics.layer({
						exportInterval: runtime === 'web' ? Duration.infinity : undefined,
						resource,
						url: new URL('/v1/metrics', url).href
					})
				),
				Layer.mergeAll(
					OtlpSerialization.layerJson,
					...(options.keepalive === true ? [Layer.succeed(FetchHttpClient.RequestInit, {keepalive: true})] : [])
				)
			)
		})
	).pipe(
		Layer.catchCause(cause => {
			if (Cause.hasInterrupts(cause)) return Layer.effectDiscard(Effect.interrupt)
			return Layer.effectDiscard(Effect.logWarning('Telemetry is unavailable'))
		}),
		Layer.provideMerge(layerTelemetryRedaction)
	)
}
