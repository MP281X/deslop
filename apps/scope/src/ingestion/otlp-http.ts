import {Array, ByteSize, Effect, Option, Schema, String, pipe} from 'effect'

import {HttpIncomingMessage, HttpServerError, HttpServerRequest, HttpServerResponse} from 'effect/http'

import type {TelemetryError} from '@deslop/runtime/shared/activity'

export type IngestRoute = typeof IngestRoute.Type
export const IngestRoute = Schema.Literals(['/v1/traces', '/v1/logs'])

// The receiver accepts OTLP/HTTP JSON, uncompressed. An exporter reads the status alone.
function refused(status: number) {
	return Effect.succeed(HttpServerResponse.empty({status}))
}

export function reply<A, I>(schema: Schema.Codec<A, I>, save: (payload: A) => Effect.Effect<void, TelemetryError>) {
	return Effect.catchTags(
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
				return HttpServerResponse.empty({status: 415})
			}

			yield* save(
				yield* Effect.provideService(
					HttpServerRequest.schemaBodyJson(schema),
					HttpIncomingMessage.MaxBodySize,
					ByteSize.mebibytes(1)
				)
			)
			return HttpServerResponse.jsonUnsafe({})
		}),
		{
			HttpServerError: cause =>
				refused(
					cause.reason instanceof HttpServerError.RequestParseError && cause.reason.reason === 'BodyTooLarge'
						? 413
						: 400
				),
			SchemaError: () => refused(400),
			TelemetryError: () => refused(503)
		}
	)
}
