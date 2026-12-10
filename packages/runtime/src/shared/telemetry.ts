import {
	Array,
	Cause,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	FiberSet,
	Layer,
	Logger,
	MutableRef,
	Option,
	Schema,
	Tracer
} from 'effect'

import {Headers, HttpClientRequest, HttpClientResponse, UrlParams} from 'effect/http'
import {Otlp, OtlpExporter} from 'effect/observability'

import {fetchDecoded} from '#shared/fetch.ts'
import {sqlDuration} from '#shared/metrics.ts'
import {RuntimeConfig} from '#shared/schema.ts'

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
				metricsExportInterval: Duration.seconds(30),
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

class SqlSpan implements Tracer.Span {
	readonly _tag = 'Span' as const
	readonly annotations: Context.Context<never>
	readonly kind: Tracer.SpanKind
	readonly name: string
	readonly parent: Option.Option<Tracer.AnySpan>
	readonly sampled: boolean
	readonly spanId: string
	readonly traceId: string
	readonly #inner: Tracer.Span
	readonly #services: Context.Context<never>
	readonly #startTime: bigint

	constructor(inner: Tracer.Span, startTime: bigint, services: Context.Context<never>) {
		this.#inner = inner
		this.#startTime = startTime
		this.#services = services
		this.annotations = inner.annotations
		this.kind = inner.kind
		this.name = inner.name
		this.parent = inner.parent
		this.sampled = inner.sampled
		this.spanId = inner.spanId
		this.traceId = inner.traceId
	}

	get attributes() {
		return this.#inner.attributes
	}

	get links() {
		return this.#inner.links
	}

	get status() {
		return this.#inner.status
	}

	addLinks(links: readonly Tracer.SpanLink[]) {
		this.#inner.addLinks(links)
	}

	attribute(key: string, value: unknown) {
		this.#inner.attribute(key, value)
	}

	end(endTime: bigint, exit: Exit.Exit<unknown, unknown>) {
		this.#inner.end(endTime, exit)
		if (this.#inner.attributes.has('effect.sql.method')) {
			sqlDuration.updateUnsafe(Duration.toMillis(Duration.nanos(endTime - this.#startTime)), this.#services)
		}
	}

	event(...args: Parameters<Tracer.Span['event']>) {
		this.#inner.event(...args)
	}
}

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
		stop =>
			Effect.sync(() => {
				stop()
				runFlush(drain)
			})
	).pipe(Effect.andThen(Effect.never), Effect.forkScoped)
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
			onLeave: Option.Option<(flush: () => void) => () => void>
		) {
			const tracer = Option.fromUndefinedOr(Context.getOrUndefined(exported, Tracer.Tracer))
			MutableRef.set(remote, tracer)
			MutableRef.set(
				exportLoggers,
				Array.filter(
					Array.fromIterable(Context.get(exported, Logger.CurrentLoggers)),
					logger => !localLoggers.has(logger)
				)
			)
			const flusher = Context.getOrUndefined(exported, OtlpExporter.Flusher)
			const subscribe = Option.getOrUndefined(onLeave)
			if (flusher !== undefined && subscribe !== undefined) yield* flushOnLeave(subscribe, flusher.flush)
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

// Records every SQL statement span's duration into `sql.duration` without wrapping `SqlClient` in a proxy.
export const layerSqlDuration = Layer.effect(
	Tracer.Tracer,
	Effect.gen(function* () {
		const inner = yield* Effect.tracer
		const services = yield* Effect.context()
		return Tracer.make({
			context: inner.context,
			span: options => {
				const span = inner.span(options)
				return options.kind === 'client' ? new SqlSpan(span, options.startTime, services) : span
			}
		})
	})
)
