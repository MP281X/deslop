import type {Schema} from 'effect'
import {Number, Cache, Duration, Effect, Option, Ref, Result, Tuple} from 'effect'

import {HttpMiddleware, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, optionalUser, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import type {TelemetryError} from '@deslop/runtime/shared/activity'
import {CLIENT_HEADER} from '@deslop/runtime/shared/auth'

import {LogsRequest, TracesRequest} from './contract.ts'
import type {Origin} from './contract.ts'
import {reply} from './otlp-http.ts'
import {Ingestion} from './server.ts'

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
		const ingest = Effect.fnUntraced(function* <A, I>(
			schema: Schema.Codec<A, I>,
			save: (payload: A, origin: Origin) => Effect.Effect<void, TelemetryError>
		) {
			const request = yield* HttpServerRequest.HttpServerRequest
			const person = yield* Effect.result(optionalUser(auth, request.headers))
			if (Result.isFailure(person)) {
				return HttpServerResponse.empty({status: 503})
			}
			// Exports per sender and minute. A missing or refused identity is still an admitted public sender, budgeted by its address, which several apps on one machine share; a request without one comes from this machine.
			const [sender, budget] = Option.match(person.success, {
				onNone: () => Tuple.make(`address:${request.headers[CLIENT_HEADER] ?? 'local'}`, 600),
				onSome: user => Tuple.make(`user:${user.id}`, 1200)
			})
			const origin = Option.isSome(person.success) ? 'identified' : 'anonymous'
			const response = yield* (yield* Ref.modify(yield* Cache.get(admissions, sender), used => [
				used < budget,
				Number.increment(used)
			]))
				? reply(schema, payload => save(payload, origin))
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
			route.public('POST', '/v1/traces', cors(ingest(TracesRequest, ingestion.ingestTraces))),
			route.public('POST', '/v1/logs', cors(ingest(LogsRequest, ingestion.ingestLogs))),
			route.public('OPTIONS', '/v1/*', cors(Effect.succeed(HttpServerResponse.empty())))
		]
	})
)
