import {
	Array,
	Cause,
	Context,
	Effect,
	Exit,
	FiberSet,
	Layer,
	Logger,
	MutableRef,
	Option,
	Predicate,
	Record,
	Schedule,
	Schema,
	Struct,
	Tracer,
	pipe
} from 'effect'
import type {Scope} from 'effect'

import {HttpClient, HttpClientRequest, UrlParams} from 'effect/http'

import {fetchDecoded, okJson} from '#shared/fetch.ts'
import type {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {RuntimeConfig} from '#shared/schema.ts'

// A page or app opened without a network may stay open long after it is back, so it asks for about a day of being awake.
const WAITS = Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('1 minute')])

export type Runtime = typeof Runtime.Type
export const Runtime = Schema.Literals(['web', 'mobile', 'server'])

// How long something on screen was waited for: a read for its first value, with the call that brought it, or an iPhone app from its launch.
export type FirstValue = {
	readonly call: Option.Option<Tracer.AnySpan>
	readonly end: bigint
	// Whether a launch showed what the device had saved.
	readonly kept: Option.Option<boolean>
	readonly method: Option.Option<string>
	readonly name: string
	readonly start: bigint
}

function emitFirstValue(tracer: Tracer.Tracer, value: FirstValue) {
	const span = tracer.span({
		annotations: Context.empty(),
		kind: 'client',
		// Joins a read to the call it waited for. That call can stay open long after, so the read is no part of its time.
		links: pipe(
			value.call,
			Option.filter(Struct.get('sampled')),
			Option.map(call => ({attributes: {}, span: call})),
			Option.toArray
		),
		name: value.name,
		parent: Option.none(),
		root: true,
		sampled: true,
		startTime: value.start
	})
	Option.map(value.method, method => span.attribute('rpc.method', method))
	Option.map(value.kept, kept => span.attribute('kept', kept))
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

const flushOnLeave = Effect.fnUntraced(function* (
	subscribe: (flush: () => void) => Effect.Effect<void, never, Scope.Scope>,
	drain: Effect.Effect<void>
) {
	const runFlush = yield* FiberSet.makeRuntime()
	// Leaving drains inline: a flush forked here would be interrupted by the closing scope that started it. A stalled exporter holds the leave up only so long.
	yield* Effect.addFinalizer(() =>
		drain.pipe(Effect.timeoutOption('2 seconds'), Effect.withSpan('Telemetry.flushOnLeave'))
	)
	yield* subscribe(() => {
		runFlush(drain)
	})
})

function keepEarly<A>(buffer: MutableRef.MutableRef<Option.Option<readonly A[]>>, value: A) {
	const entries = Option.getOrUndefined(MutableRef.get(buffer))
	if (Predicate.isUndefined(entries) || entries.length >= 64) return
	MutableRef.set(buffer, Option.some(Array.append(entries, value)))
}

// What a page or an iPhone app tells Scope: spans, logs and first reads. All of it works at once; it is sent once `/api/runtime` says where to, and the first 64 first reads and log lines wait for that.
export const clientTelemetry = Effect.fnUntraced(function* (options: {
	readonly config: string
	readonly exporter: Effect.Effect<
		{readonly layerOtlp: typeof layerOtlp; readonly otlpDrain: typeof otlpDrain},
		Cause.UnknownError
	>
	readonly layerFetch: Layer.Layer<never>
	// Calls back when the page or app is left, so what is buffered leaves with it.
	readonly onLeave: (flush: () => void) => Effect.Effect<void, never, Scope.Scope>
	readonly phone?: {readonly bundle: Option.Option<string>; readonly native: Option.Option<string>}
	readonly service: string
}) {
	const localTracer = yield* Effect.tracer
	const localLoggers = yield* Logger.CurrentLoggers
	const remote = MutableRef.make(Option.none<Tracer.Tracer>())
	const exportLoggers = MutableRef.make<readonly Logger.Logger<unknown, unknown>[]>([])
	const waiting = MutableRef.make(Option.some<readonly FirstValue[]>([]))
	// A start that fails says so before anything could be sent.
	const early = MutableRef.make(Option.some<readonly Logger.Options<unknown>[]>([]))

	yield* Effect.all(
		{
			config: fetchDecoded(HttpClientRequest.get(options.config), okJson(RuntimeConfig), '3 seconds').pipe(
				// Runs before any remote exporter exists; a sampled local traceparent would make the server keep this handshake.
				Effect.withTracerEnabled(false),
				Effect.retry({schedule: WAITS, times: 1440, while: HttpClient.isTransientError})
			),
			exporter: Effect.retry(options.exporter, {schedule: WAITS, times: 1440, while: Cause.isUnknownError})
		},
		{concurrency: 'unbounded'}
	).pipe(
		Effect.flatMap(
			Effect.fnUntraced(function* (loaded) {
				const url = Option.getOrUndefined(loaded.config.traces)
				if (Predicate.isUndefined(url)) return
				const exported = yield* loaded.exporter
					.layerOtlp(
						options.service,
						url,
						Predicate.isNotUndefined(options.phone)
							? {
									attributes: {
										'server.version': loaded.config.version,
										...Record.getSomes({'native.version': options.phone.native})
									},
									runtime: 'mobile',
									...Record.getSomes({version: options.phone.bundle})
								}
							: {runtime: 'web', version: loaded.config.version}
					)
					.pipe(Layer.provide(options.layerFetch), Layer.build)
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
				for (const entry of Option.getOrElse(MutableRef.get(early), Array.empty<Logger.Options<unknown>>)) {
					for (const logger of MutableRef.get(exportLoggers)) logger.log(entry)
				}
				for (const value of Option.getOrElse(MutableRef.get(waiting), Array.empty<FirstValue>)) {
					emitFirstValue(tracer, value)
				}
				const drain = Option.getOrUndefined(loaded.exporter.otlpDrain(exported))
				if (Predicate.isNotUndefined(drain)) yield* flushOnLeave(options.onLeave, drain)
			})
		),
		Effect.ignore({log: 'Warn', message: 'Telemetry is off: the runtime config or the exporter did not load'}),
		Effect.ensuring(
			Effect.sync(() => {
				MutableRef.set(early, Option.none())
				MutableRef.set(waiting, Option.none())
			})
		),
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
				Logger.make(entry => {
					for (const logger of MutableRef.get(exportLoggers)) logger.log(entry)
					keepEarly(early, entry)
				})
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
				keepEarly(waiting, value)
			})
		)
	)
})
