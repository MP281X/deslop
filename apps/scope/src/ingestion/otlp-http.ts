import {Array, Boolean, ByteSize, Effect, Function, Option, Schema, String, Struct, pipe} from 'effect'

import {HttpIncomingMessage, HttpServerError, HttpServerRequest, HttpServerResponse} from 'effect/http'

import type {MalformedExportError, RejectedRecords} from './contract.ts'

import type {TelemetryError} from '#telemetry/contract.ts'

const OTLP_FAILURES = {
	body: {code: 3, message: 'Invalid or oversized OTLP body', status: 400},
	json: {code: 3, message: 'Invalid OTLP JSON body', status: 400},
	size: {code: 3, message: 'Invalid or oversized OTLP body', status: 413},
	storage: {code: 14, message: 'Telemetry storage unavailable', status: 503},
	type: {code: 3, message: 'Scope accepts uncompressed OTLP JSON only', status: 415}
} as const

// OTLP's names for the records a partial success rejected.
const REJECTED = {'/v1/logs': 'rejectedLogRecords', '/v1/traces': 'rejectedSpans'} satisfies Record<IngestRoute, string>

export type IngestRoute = typeof IngestRoute.Type
const IngestRoute = Schema.Literals(['/v1/traces', '/v1/logs'])

class OtlpError extends Schema.TaggedError<OtlpError>()('OtlpError', {
	cause: Schema.optional(Schema.Unknown),
	reason: Schema.Literals(['body', 'json', 'size', 'storage', 'type'])
}) {}

// The receiver accepts OTLP/HTTP JSON, uncompressed. The response is OTLP's status, never the parser's diagnostics.
export function reply<A, I>(
	route: IngestRoute,
	schema: Schema.Codec<A, I>,
	save: (payload: A) => Effect.Effect<RejectedRecords, MalformedExportError | TelemetryError>
) {
	return Effect.catchTag(
		Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest

			if (
				!Option.contains(
					pipe(
						request.headers['content-type'] ?? '',
						String.split(';'),
						Array.head,
						Option.map(value => pipe(value, String.trim, String.toLowerCase))
					),
					'application/json'
				) ||
				(request.headers['content-encoding'] ?? 'identity') !== 'identity'
			) {
				return yield* OtlpError.make({reason: 'type'})
			}

			const rejected = yield* Effect.catchTags(
				save(
					yield* pipe(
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
				),
				{
					MalformedExportError: cause => OtlpError.make({cause, reason: 'json'}),
					TelemetryError: cause => OtlpError.make({cause, reason: 'storage'})
				}
			)
			const count = rejected.malformed + rejected.reserved
			if (count === 0) return HttpServerResponse.jsonUnsafe({})

			return HttpServerResponse.jsonUnsafe({
				partialSuccess: {
					errorMessage: Array.join(
						Array.getSomes([
							Option.liftPredicate('Malformed OTLP records were rejected', () => rejected.malformed > 0),
							Option.liftPredicate(
								'GitHub repository names are written only by the GitHub webhook',
								() => rejected.reserved > 0
							)
						]),
						'; '
					),
					[REJECTED[route]]: `${count}`
				}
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
