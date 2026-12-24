import {
	Array,
	Context,
	Effect,
	Exit,
	FiberSet,
	Layer,
	Logger,
	MutableRef,
	Option,
	Predicate,
	Schema,
	Struct,
	Tracer,
	pipe
} from 'effect'

import {HttpClientRequest, HttpClientResponse, UrlParams} from 'effect/http'

import {fetchDecoded} from '#shared/fetch.ts'
import {RuntimeConfig} from '#shared/schema.ts'

export type Runtime = typeof Runtime.Type
export const Runtime = Schema.Literals(['web', 'mobile', 'server'])

// How long a read waited for its first value, and the call that brought it.
export type FirstValue = {
	readonly call: Option.Option<Tracer.AnySpan>
	readonly end: bigint
	readonly method: Option.Option<string>
	readonly start: bigint
}

// Joins a read to the call it waited for. That call can stay open long after, so the read is no part of its time.
export function callLinks(call: FirstValue['call']) {
	return pipe(
		call,
		Option.filter(Struct.get('sampled')),
		Option.map(span => ({attributes: {}, span})),
		Option.toArray
	)
}

export function emitFirstValue(tracer: Tracer.Tracer, value: FirstValue) {
	const span = tracer.span({
		annotations: Context.empty(),
		kind: 'client',
		links: callLinks(value.call),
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
		const query = yield* UrlParams.CurrentRedactedNames
		return Context.make(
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
		)
	})
)

// Loads an app's runtime config (including its Scope OTLP URL and release version) within one shared deadline.
export function readRuntimeConfig(url: string) {
	return fetchDecoded(
		HttpClientRequest.get(url),
		response =>
			Effect.flatMap(HttpClientResponse.filterStatusOk(response), HttpClientResponse.schemaBodyJson(RuntimeConfig)),
		'3 seconds'
	)
}

const flushOnLeave = Effect.fnUntraced(function* (
	subscribe: (flush: () => void) => () => void,
	drain: Effect.Effect<void>
) {
	const runFlush = yield* FiberSet.makeRuntime()
	yield* Effect.acquireRelease(
		Effect.sync(() =>
			subscribe(() => {
				runFlush(drain)
			})
		),
		// Leaving drains inline: a flush forked here would be interrupted by the closing scope that started it. A stalled exporter holds the leave up only so long.
		stop =>
			Effect.sync(stop).pipe(
				Effect.andThen(Effect.timeoutOption(drain, '2 seconds')),
				Effect.withSpan('Telemetry.flushOnLeave')
			)
	)
})

// Late-bound client tracer and logger: starts local immediately, then forwards spans, logs and background flushes once `/api/runtime` answers.
export const makeClientTelemetry = Effect.fn('Telemetry.makeClientTelemetry')(function* () {
	const localTracer = yield* Effect.tracer
	const localLoggers = yield* Logger.CurrentLoggers
	const remote = MutableRef.make(Option.none<Tracer.Tracer>())
	const exportLoggers = MutableRef.make<readonly Logger.Logger<unknown, unknown>[]>([])

	return {
		connect: Effect.fnUntraced(function* (
			exported: Context.Context<never>,
			drain: Option.Option<Effect.Effect<void>>,
			onLeave: Option.Option<(flush: () => void) => () => void>
		) {
			const tracer = Option.fromUndefinedOr(Context.getOrUndefined(exported, Tracer.Tracer))
			MutableRef.set(remote, tracer)
			MutableRef.set(
				exportLoggers,
				exported.pipe(
					Context.get(Logger.CurrentLoggers),
					Array.fromIterable,
					Array.filter(logger => !localLoggers.has(logger))
				)
			)
			const flush = Option.getOrUndefined(drain)
			const subscribe = Option.getOrUndefined(onLeave)
			if (Predicate.isNotUndefined(flush) && Predicate.isNotUndefined(subscribe)) yield* flushOnLeave(subscribe, flush)
			return tracer
		}),
		layer: Layer.mergeAll(
			layerTelemetryRedaction,
			Layer.succeed(
				Tracer.Tracer,
				Tracer.make({
					context: localTracer.context,
					span: options => Option.getOrElse(MutableRef.get(remote), () => localTracer).span(options)
				})
			),
			Logger.layer(
				[
					Logger.make(entry =>
						Array.forEach(MutableRef.get(exportLoggers), logger => {
							logger.log(entry)
						})
					)
				],
				{mergeWithExisting: true}
			)
		),
		remote
	}
})
