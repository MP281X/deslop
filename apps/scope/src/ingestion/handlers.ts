import {Number, Cache, Duration, Effect, Function, Predicate, Ref, Result, Schema, Tuple} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {HttpMiddleware, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'

import {
	IngestionAnswer,
	IngestionService,
	LogsRequest,
	MetricsRequest,
	RejectedExport,
	TracesRequest
} from './contract.ts'
import type {MalformedExportError, Origin, RejectedRecords} from './contract.ts'
import type {IngestRoute} from './otlp-http.ts'
import {reply} from './otlp-http.ts'
import {Ingestion} from './server.ts'

import {AppName, TelemetryError} from '#telemetry/contract.ts'

// Any page, server or phone may export without signing in, as OTLP receivers take it.
const cors = HttpMiddleware.cors({allowedHeaders: ['content-type'], allowedMethods: ['POST']})

// OTLP is intentionally public: absent or refused identity uses the anonymous budget; identity outages return 503.
export const ingestionHttp = layerHttp(
	Effect.gen(function* () {
		const ingestion = yield* Ingestion
		const auth = yield* Auth
		// Each sender gets its own one-minute budget, so one flooding address never spends another's.
		const admissions = yield* Cache.make({
			capacity: 10_000,
			lookup: (_sender: string) => Ref.make(0),
			timeToLive: Duration.minutes(1)
		})
		// Rejected exports are counted; headers and bodies are never recorded.
		const ingest = Effect.fnUntraced(function* <A, I>(
			path: IngestRoute,
			schema: Schema.Codec<A, I>,
			save: (payload: A, origin: Origin) => Effect.Effect<RejectedRecords, MalformedExportError | TelemetryError>
		) {
			const request = yield* HttpServerRequest.HttpServerRequest
			function credential() {
				if (Predicate.isNotUndefined(request.headers['authorization'])) return 'authorization' as const
				if (Predicate.isNotUndefined(request.headers['cookie'])) return 'cookie' as const
				return 'none' as const
			}
			const person = yield* Effect.result(auth.user(request.headers))
			if (Result.isFailure(person) && Predicate.isTagged(person.failure.reason, 'Unavailable')) {
				yield* ingestion.reject(RejectedExport.make({credential: credential(), route: path, status: 503}))
				return HttpServerResponse.jsonUnsafe({code: 14, message: 'Identity service unavailable'}, {status: 503})
			}
			// Exports per sender and minute. A missing or refused identity is still an admitted public sender, budgeted by its address, which several apps on one machine share; a request without one comes from this machine.
			const [sender, budget] = Result.match(person, {
				onFailure: () => Tuple.make(`address:${request.headers[CLIENT_HEADER] ?? 'local'}`, 600),
				onSuccess: user => Tuple.make(`user:${user.id}`, 1200)
			})
			if (!(yield* Ref.modify(yield* Cache.get(admissions, sender), used => [used < budget, Number.increment(used)]))) {
				yield* ingestion.reject(RejectedExport.make({credential: credential(), route: path, status: 429}))
				return HttpServerResponse.jsonUnsafe(
					{code: 8, message: 'OTLP admission budget exhausted'},
					{headers: {'retry-after': '60'}, status: 429}
				)
			}
			const origin = Result.match(person, {
				onFailure: Function.constant('anonymous' as const),
				onSuccess: Function.constant('identified' as const)
			})
			const response = yield* reply(path, schema, payload => save(payload, origin))
			if (response.status >= 400) {
				yield* ingestion.reject(RejectedExport.make({credential: credential(), route: path, status: response.status}))
			}
			return response
		})
		return [
			route.public('POST', '/v1/traces', cors(ingest('/v1/traces', TracesRequest, ingestion.ingestTraces))),
			route.public('POST', '/v1/logs', cors(ingest('/v1/logs', LogsRequest, ingestion.ingestLogs))),
			route.public('POST', '/v1/metrics', cors(ingest('/v1/metrics', MetricsRequest, ingestion.ingestMetrics))),
			route.public('OPTIONS', '/v1/*', cors(Effect.succeed(HttpServerResponse.empty())))
		]
	})
)

export const ingestionTools = Toolkit.make(
	Tool.make('check_ingestion', {
		description:
			'Check missing or stale exporters by app, release, run start and last event; each service shows the run with the newest stored span or log time, with its start as the process reported it, and an absent service sent nothing in thirty days. Rejections are global because unauthenticated exports cannot be assigned to an app; use list_operations after ingestion resumes.',
		failure: TelemetryError,
		parameters: Schema.Struct({app: Schema.OptionFromOptionalKey(AppName)}),
		success: Schema.Struct({
			...IngestionAnswer.fields,
			services: Schema.Array(
				IngestionService.mapFields(fields => ({
					...fields,
					runStarted: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString)
				}))
			)
		})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
)

export const ingestionToolHandlers = ingestionTools.toLayer(
	Effect.gen(function* () {
		const ingestion = yield* Ingestion
		return ingestionTools.of({check_ingestion: input => ingestion.checkIngestion(input.app)})
	})
)
