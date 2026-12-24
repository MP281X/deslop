import {
	Array,
	Clock,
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
	Scope,
	Struct,
	Tracer,
	pipe
} from 'effect'
import type {Cause} from 'effect'

import {HttpClientRequest, HttpClientResponse, UrlParams} from 'effect/http'

import {fetchDecoded} from '#shared/fetch.ts'
import type {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {RuntimeConfig} from '#shared/schema.ts'

export type Runtime = typeof Runtime.Type
export const Runtime = Schema.Literals(['web', 'mobile', 'server'])

// How long something on screen was waited for: a read for its first value, with the call that brought it, or an iPhone app for its first frame.
export type FirstValue = {
	readonly call: Option.Option<Tracer.AnySpan>
	readonly end: bigint
	readonly method: Option.Option<string>
	readonly name: string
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

function emitFirstValue(tracer: Tracer.Tracer, value: FirstValue) {
	const span = tracer.span({
		annotations: Context.empty(),
		kind: 'client',
		links: callLinks(value.call),
		name: value.name,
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

// What a page or an iPhone app tells Scope: spans, logs, metrics and first reads. All of it works at once; it is sent once `/api/runtime` says where to, and the first 64 first reads wait for that.
export const clientTelemetry = Effect.fn('Telemetry.clientTelemetry')(function* (options: {
	readonly config: string
	readonly exporter: Effect.Effect<
		{readonly layerOtlp: typeof layerOtlp; readonly otlpDrain: typeof otlpDrain},
		Cause.UnknownError
	>
	readonly layerFetch: Layer.Layer<never>
	// Calls back when the page or app is left, so what is buffered leaves with it.
	readonly onLeave: Option.Option<(flush: () => void) => () => void>
	readonly runtime: Exclude<Runtime, 'server'>
	readonly service: string
}) {
	const scope = yield* Effect.scope
	const started = yield* Clock.currentTimeNanos
	const localTracer = yield* Effect.tracer
	const localLoggers = yield* Logger.CurrentLoggers
	const remote = MutableRef.make(Option.none<Tracer.Tracer>())
	const exportLoggers = MutableRef.make<readonly Logger.Logger<unknown, unknown>[]>([])
	const waiting = MutableRef.make(Option.some<readonly FirstValue[]>([]))

	yield* Effect.all(
		{config: readRuntimeConfig(options.config), exporter: options.exporter},
		{concurrency: 'unbounded'}
	).pipe(
		Effect.flatMap(
			Effect.fnUntraced(function* (loaded) {
				const url = Option.getOrUndefined(loaded.config.traces)
				if (Predicate.isUndefined(url)) return
				const exported = yield* loaded.exporter
					.layerOtlp(options.service, url, options.runtime, loaded.config.version, Option.some(started))
					.pipe(Layer.provide(options.layerFetch), Layer.buildWithScope(scope))
				const tracer = Context.getOrUndefined(exported, Tracer.Tracer)
				if (Predicate.isUndefined(tracer)) return
				MutableRef.set(remote, Option.some(tracer))
				MutableRef.set(
					exportLoggers,
					exported.pipe(
						Context.get(Logger.CurrentLoggers),
						Array.fromIterable,
						Array.filter(logger => !localLoggers.has(logger))
					)
				)
				for (const value of Option.getOrElse(MutableRef.get(waiting), Array.empty<FirstValue>)) {
					emitFirstValue(tracer, value)
				}
				const drain = Option.getOrUndefined(loaded.exporter.otlpDrain(exported))
				const subscribe = Option.getOrUndefined(options.onLeave)
				if (Predicate.isUndefined(drain) || Predicate.isUndefined(subscribe)) return
				yield* Effect.provideService(flushOnLeave(subscribe, drain), Scope.Scope, scope)
			})
		),
		Effect.ignore({log: 'Warn', message: 'Telemetry is off: the runtime config or the exporter did not load'}),
		Effect.ensuring(Effect.sync(() => MutableRef.set(waiting, Option.none()))),
		Effect.interruptible,
		Effect.forkScoped
	)

	return Layer.mergeAll(
		layerTelemetryRedaction,
		Layer.succeed(
			Tracer.Tracer,
			Tracer.make({
				context: localTracer.context,
				span: span => Option.getOrElse(MutableRef.get(remote), () => localTracer).span(span)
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
		),
		Layer.succeed(FirstValueSink, value =>
			Effect.sync(() => {
				const tracer = Option.getOrUndefined(MutableRef.get(remote))
				if (Predicate.isNotUndefined(tracer)) {
					emitFirstValue(tracer, value)
					return
				}
				const values = Option.getOrUndefined(MutableRef.get(waiting))
				if (Predicate.isUndefined(values) || values.length >= 64) return
				MutableRef.set(waiting, Option.some(Array.append(values, value)))
			})
		)
	)
})
