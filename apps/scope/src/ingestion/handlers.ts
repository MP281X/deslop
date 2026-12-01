import {
	Array,
	Boolean,
	ByteSize,
	Cache,
	Duration,
	Effect,
	Function,
	Option,
	Ref,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {
	HttpIncomingMessage,
	HttpMiddleware,
	HttpRouter,
	HttpServerError,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'

import {IngestionAnswer, IngestionService, LogsRequest, TracesRequest} from './contract.ts'
import type {MalformedExportError, Origin, RejectedRecords} from './contract.ts'
import {Ingestion} from './server.ts'

import {AppName, TelemetryError} from '#telemetry/contract.ts'

const OTLP_FAILURES = {
	body: {code: 3, message: 'Invalid or oversized OTLP body', status: 400},
	json: {code: 3, message: 'Invalid OTLP JSON body', status: 400},
	size: {code: 3, message: 'Invalid or oversized OTLP body', status: 413},
	storage: {code: 14, message: 'Telemetry storage unavailable', status: 503},
	type: {code: 3, message: 'Scope accepts uncompressed OTLP JSON only', status: 415}
} as const

// OTLP's names for the records a partial success rejected.
const REJECTED = {'/v1/logs': 'rejectedLogRecords', '/v1/traces': 'rejectedSpans'} satisfies Record<IngestRoute, string>

// Any page, server or phone may export without signing in, as OTLP receivers take it.
const cors = HttpMiddleware.cors({allowedHeaders: ['content-type'], allowedMethods: ['POST']})

type IngestRoute = typeof IngestRoute.Type
const IngestRoute = Schema.Literals(['/v1/traces', '/v1/logs'])

class OtlpError extends Schema.TaggedError<OtlpError>()('OtlpError', {
	cause: Schema.optional(Schema.Unknown),
	reason: Schema.Literals(['body', 'json', 'size', 'storage', 'type'])
}) {}

// The receiver accepts OTLP/HTTP JSON, uncompressed. The response is OTLP's status, never the parser's diagnostics.
function reply<A, I>(
	route: IngestRoute,
	schema: Schema.Codec<A, I>,
	save: (payload: A) => Effect.Effect<RejectedRecords, MalformedExportError | TelemetryError>
) {
	return Effect.catchTag(
		Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			const type = pipe(
				request.headers['content-type'] ?? '',
				String.split(';'),
				Array.head,
				Option.map(value => pipe(value, String.trim, String.toLowerCase))
			)
			if (
				!Option.contains(type, 'application/json') ||
				(request.headers['content-encoding'] ?? 'identity') !== 'identity'
			) {
				return yield* OtlpError.make({reason: 'type'})
			}
			const payload = yield* pipe(
				HttpServerRequest.schemaBodyJson(schema),
				Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.mebibytes(1)),
				Effect.catchTags({
					HttpServerError: cause =>
						OtlpError.make({
							cause,
							reason: Boolean.match(
								cause.reason instanceof HttpServerError.RequestParseError && cause.reason.reason === 'BodyTooLarge',
								{onFalse: Function.constant('body' as const), onTrue: Function.constant('size' as const)}
							)
						}),
					SchemaError: cause => OtlpError.make({cause, reason: 'json'})
				})
			)
			const rejected = yield* Effect.catchTags(save(payload), {
				MalformedExportError: cause => OtlpError.make({cause, reason: 'json'}),
				TelemetryError: cause => OtlpError.make({cause, reason: 'storage'})
			})
			const count = rejected.malformed + rejected.reserved
			if (count === 0) return HttpServerResponse.jsonUnsafe({})
			const messages = Array.getSomes([
				Option.liftPredicate('Malformed OTLP records were rejected', () => rejected.malformed > 0),
				Option.liftPredicate(
					'GitHub repository names are written only by the GitHub webhook',
					() => rejected.reserved > 0
				)
			])
			return HttpServerResponse.jsonUnsafe({
				partialSuccess: {errorMessage: Array.join(messages, '; '), [REJECTED[route]]: `${count}`}
			})
		}),
		'OtlpError',
		error => {
			const failure = OTLP_FAILURES[error.reason]
			return Effect.succeed(
				HttpServerResponse.jsonUnsafe(Struct.pick(failure, ['code', 'message']), {status: failure.status})
			)
		}
	)
}

// OTLP is intentionally public: absent or refused identity uses the anonymous budget; identity outages return 503.
export const ingestionHttp = HttpRouter.use(router =>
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
			route: IngestRoute,
			schema: Schema.Codec<A, I>,
			save: (payload: A, origin: Origin) => Effect.Effect<RejectedRecords, MalformedExportError | TelemetryError>
		) {
			const request = yield* HttpServerRequest.HttpServerRequest
			function credential() {
				if (request.headers['authorization'] !== undefined) return 'authorization' as const
				if (request.headers['cookie'] !== undefined) return 'cookie' as const
				return 'none' as const
			}
			const person = yield* Effect.result(auth.user(request.headers))
			if (Result.isFailure(person) && person.failure.error === 'temporarily_unavailable') {
				yield* ingestion.reject({credential: credential(), route, status: 503})
				return HttpServerResponse.jsonUnsafe({code: 14, message: 'Identity service unavailable'}, {status: 503})
			}
			// Exports per sender and minute. A missing or refused identity is still an admitted public sender, budgeted by its address, which several apps on one machine share; a request without one comes from this machine.
			const [sender, budget] = Result.match(person, {
				onFailure: () => [`address:${request.headers[CLIENT_HEADER] ?? 'local'}`, 600] as const,
				onSuccess: user => [`user:${user.id}`, 1200] as const
			})
			const response = yield* Boolean.match(
				yield* Ref.modify(yield* Cache.get(admissions, sender), used => [used < budget, used + 1]),
				{
					onFalse: () =>
						Effect.succeed(
							HttpServerResponse.jsonUnsafe(
								{code: 8, message: 'OTLP admission budget exhausted'},
								{headers: {'retry-after': '60'}, status: 429}
							)
						),
					// A caller Auth names is identified; an anonymous export never replaces what an identified one stored.
					onTrue: () =>
						reply(route, schema, payload =>
							save(
								payload,
								Result.match(person, {
									onFailure: Function.constant('anonymous' as const),
									onSuccess: Function.constant('identified' as const)
								})
							)
						)
				}
			)
			if (response.status >= 400) {
				yield* ingestion.reject({credential: credential(), route, status: response.status})
			}
			return response
		})
		yield* router.add('POST', '/v1/traces', cors(ingest('/v1/traces', TracesRequest, ingestion.ingestTraces)))
		yield* router.add('POST', '/v1/logs', cors(ingest('/v1/logs', LogsRequest, ingestion.ingestLogs)))
		yield* router.add('OPTIONS', '/v1/*', cors(Effect.succeed(HttpServerResponse.empty())))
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

function ingestionResult(
	answer: IngestionAnswer,
	input: typeof ingestionTools.tools.check_ingestion.parametersSchema.Type
) {
	return {
		...answer,
		services: Array.filter(answer.services, service =>
			Option.match(input.app, {onNone: Function.constTrue, onSome: app => service.app === app})
		)
	}
}

export const ingestionToolHandlers = ingestionTools.toLayer(
	Effect.gen(function* () {
		const ingestion = yield* Ingestion
		return ingestionTools.of({
			check_ingestion: input => Effect.map(ingestion.checkIngestion(), answer => ingestionResult(answer, input))
		})
	})
)
