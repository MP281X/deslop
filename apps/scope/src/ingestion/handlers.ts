import type {Schema} from 'effect'
import {Array, ByteSize, Cache, Duration, Effect, Number, Option, Ref, Result, Tuple} from 'effect'

import {HttpIncomingMessage, HttpMiddleware, HttpServerError, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'

import {LogsWire, TracesWire} from './contract.ts'
import type {Origin} from './contract.ts'
import {Ingestion} from './server.ts'

import type {TelemetryError} from '#telemetry/contract.ts'

// Any page, server or phone may export without signing in, as OTLP receivers take it. The exporter names itself, and Safari sends nothing unless that header is allowed too.
const cors = HttpMiddleware.cors({allowedHeaders: ['content-type', 'user-agent'], allowedMethods: ['POST']})

// An exporter reads the status alone.
function refused(status: number) {
	return Effect.succeed(HttpServerResponse.empty({status}))
}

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
		const ingest = Effect.fnUntraced(function* <A, I>(
			schema: Schema.Codec<A, I>,
			save: (payload: A, origin: Origin) => Effect.Effect<void, TelemetryError>
		) {
			const request = yield* HttpServerRequest.HttpServerRequest
			const person = yield* Effect.result(auth.identify(request.headers))
			if (Result.isFailure(person)) {
				return yield* refused(503)
			}
			// Exports per sender and minute. A missing or refused identity is still an admitted public sender, budgeted by its address, which several apps on one machine share; a request without one comes from this machine.
			const known = Option.filter(person.success.account, () => Array.contains(['user', 'admin'], person.success.kind))
			const [sender, budget] = Option.match(known, {
				onNone: () => Tuple.make(`address:${request.headers[CLIENT_HEADER] ?? 'local'}`, 600),
				onSome: user => Tuple.make(`user:${user.id}`, 1200)
			})
			const origin = Option.isSome(known) ? 'identified' : 'anonymous'
			const response = yield* (yield* Ref.modify(yield* Cache.get(admissions, sender), used => [
				used < budget,
				Number.increment(used)
			]))
				? HttpServerRequest.schemaBodyJson(schema).pipe(
						Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.mebibytes(1)),
						Effect.flatMap(payload => save(payload, origin)),
						Effect.as(HttpServerResponse.jsonUnsafe({})),
						Effect.catchTags({
							HttpServerError: cause =>
								refused(
									cause.reason instanceof HttpServerError.RequestParseError && cause.reason.reason === 'BodyTooLarge'
										? 413
										: 400
								),
							SchemaError: () => refused(400),
							TelemetryError: () => refused(503)
						})
					)
				: Effect.succeed(HttpServerResponse.empty({headers: {'retry-after': '60'}, status: 429}))
			// One of ours: a stranger's refused export is no news.
			if (response.status >= 400 && origin === 'identified') {
				yield* Effect.annotateLogs(Effect.logWarning('An export was refused'), {
					route: request.url,
					status: response.status
				})
			}
			return response
			// What it stores is never recorded in turn.
		}, Effect.withTracerEnabled(false))
		return [
			route.guest('POST', '/v1/traces', cors(ingest(TracesWire, ingestion.ingestTraces))),
			route.guest('POST', '/v1/logs', cors(ingest(LogsWire, ingestion.ingestLogs))),
			route.guest('OPTIONS', '/v1/*', cors(Effect.succeed(HttpServerResponse.empty())))
		]
	})
)
