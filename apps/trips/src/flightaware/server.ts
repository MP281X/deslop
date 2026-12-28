import {
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Function,
	Layer,
	Option,
	Predicate,
	Redacted,
	Schema,
	String,
	pipe
} from 'effect'

import {HttpClient, HttpClientError, HttpClientRequest} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import type {UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {migrations} from './migrations.ts'

import {RidesError} from '#rides/contract.ts'
import {HORIZON} from '#rides/shared.ts'
import {FaFlights, Lookups} from '#tracking/contract.ts'

// FlightAware's personal plan includes $5 a month, a thousand lookups.
const MONTHLY_LOOKUPS = 1000

// What the people the admin approved may use of them, all together, so half is always the admin's. Without one a ride keeps its booked times and what was last known.
const PEOPLES_LOOKUPS = 500

// Why an operator's answer could not be read, without its address or its words, which name the ride.
export function asLookupError<A, E extends {readonly _tag: string}, R>(self: Effect.Effect<A, E, R>) {
	return Effect.mapError(self, error => {
		const cause = HttpClientError.isHttpClientError(error) ? error.reason : error
		const reason = Predicate.isTagged(cause, 'StatusCodeError') ? cause.response.status : cause._tag
		return RidesError.make({message: `The operator’s answer could not be read: ${reason}`})
	})
}

function peopleOf(month: string) {
	return `${month}:people`
}

export class FlightAware extends Context.Service<FlightAware>()('@deslop/trips/flightaware/server/FlightAware', {
	make: Effect.gen(function* () {
		const apiKey = yield* Config.option(Config.Redacted('AEROAPI_KEY'))
		const client = yield* Effect.context<HttpClient.HttpClient>()
		const sql = yield* SqlClient.SqlClient
		const total = SqlSchema.findOne({
			Request: Schema.Struct({month: Schema.String}),
			Result: Schema.Struct({calls: Schema.Int}),
			execute: asked =>
				sql`SELECT sum(calls) AS calls FROM ${sql(Lookups.table)} WHERE month IN (${asked.month}, ${peopleOf(asked.month)})`
		})
		// Counts a lookup before it is sent, so the allowance holds across restarts; no row once it is spent.
		const count = SqlSchema.findOneOption({
			Request: Schema.Struct({key: Schema.String, month: Schema.String, most: Schema.Int}),
			Result: Lookups,
			execute: asked => sql`
				INSERT INTO ${sql(Lookups.table)} (month, calls)
				SELECT ${asked.key}, 1 WHERE (
					SELECT coalesce(sum(calls), 0) FROM ${sql(Lookups.table)} WHERE month IN (${asked.month}, ${peopleOf(asked.month)})
				) < ${MONTHLY_LOOKUPS}
				ON CONFLICT (month) DO UPDATE SET calls = calls + 1 WHERE calls < ${asked.most}
				RETURNING *
			`
		})
		const spend = Effect.fnUntraced(function* (now: DateTime.Utc, person: Option.Option<UserId>) {
			const month = String.slice(DateTime.formatIso(now), 0, 7)
			const [key, most] = Option.isSome(person) ? [peopleOf(month), PEOPLES_LOOKUPS] : [month, MONTHLY_LOOKUPS]
			const spent = yield* count({key, month, most})
			if (Option.isSome(spent)) {
				// Each said once: nobody else would hear why times stand still.
				if (Option.isSome(person) && spent.value.calls === most) {
					yield* Effect.logWarning('The FlightAware lookups approved people share this month are used up')
				}
				if ((yield* total({month})).calls === MONTHLY_LOOKUPS) {
					yield* Effect.logWarning('The FlightAware lookups of this month are used up')
				}
				return
			}
			return yield* RidesError.make({
				message: Option.isSome(person)
					? `The ${most} FlightAware lookups approved people share in ${month} are used up.`
					: `FlightAware's ${most} lookups for ${month} are used up.`
			})
		})
		return {
			// The operations flying under a designator such as BA553 around the booked departure; none on a server without a key.
			flights: Option.map(apiKey, key =>
				Effect.fn('FlightAware.flights')(function* (
					designator: string,
					asked: {readonly departs: DateTime.Utc; readonly now: DateTime.Utc; readonly person: Option.Option<UserId>}
				) {
					yield* Effect.annotateCurrentSpan('provider', 'flightaware')
					yield* spend(asked.now, asked.person)
					return yield* withOutcome(
						fetchDecoded(
							HttpClientRequest.get(
								`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(designator)}`,
								{
									headers: {'x-apikey': Redacted.value(key)},
									urlParams: {
										// Tracking starts inside the same horizon, so the end always reaches past the booked departure.
										end: DateTime.formatIso(
											pipe(
												asked.departs,
												DateTime.addDuration(Duration.hours(12)),
												DateTime.min(DateTime.addDuration(asked.now, HORIZON))
											)
										),
										ident_type: 'designator',
										max_pages: '1',
										start: DateTime.formatIso(DateTime.subtractDuration(asked.departs, Duration.hours(12)))
									}
								}
							),
							okJson(FaFlights),
							'20 seconds'
						).pipe(asLookupError)
					).pipe(
						// The address names the flight and its day.
						Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
						Effect.provideContext(client)
					)
				})
			)
		}
	})
}) {
	static readonly migrations = layerMigrations('tracking_migrations', migrations)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
