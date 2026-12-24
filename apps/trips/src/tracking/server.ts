import {Array, Context, DateTime, Effect, Layer, Metric, MutableHashMap, Option, Schema, String, Struct} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {fetchDecoded, okJson, okText} from '@deslop/runtime/shared/fetch'
import {counted} from '@deslop/runtime/shared/metrics'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {Lookups} from './contract.ts'
import {FlightAware} from './flightaware.ts'
import {migrations} from './migrations.ts'
import {designatorOf, flightTracking, isDue, pickFlight, trackingIdentity} from './status.ts'
import type {TrackingIdentity} from './status.ts'
import {BROWSER, Italo, TrenitaliaRun, VIAGGIATRENO, italoTracking, lookupTrenitalia} from './trains.ts'

import {Flight, FlightsError} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'

// FlightAware's personal plan includes $5 a month, a thousand lookups.
const MONTHLY_LOOKUPS = 1000
// Live lookups by the provider asked and how they ended.
const trackingLookups = Metric.counter('trips.tracking.lookups', {
	description: 'Tracking lookups by provider and outcome'
})

function trainRequest(url: string) {
	return HttpClientRequest.get(url, {headers: {'user-agent': BROWSER}})
}

const italo = Effect.fnUntraced(function* (train: Flight, now: DateTime.Utc) {
	const answer = yield* fetchDecoded(
		trainRequest(`https://italoinviaggio.italotreno.com/api/RicercaTrenoService?TrainNumber=${train.number}`),
		okJson(Italo.fromItalo),
		'20 seconds'
	)
	return italoTracking(answer, train, now)
})

// Each line names a dated run, "9611 - TORINO PORTA NUOVA - 06/12/26|9611-S00219-1796511600000": its origin and its day; one run must hold the booked leg, and none or several say nothing.
const trenitalia = Effect.fnUntraced(function* (train: Flight, now: DateTime.Utc) {
	const answer = yield* fetchDecoded(
		trainRequest(`${VIAGGIATRENO}/cercaNumeroTrenoTrenoAutocomplete/${train.number}`),
		okText,
		'20 seconds'
	)
	return yield* lookupTrenitalia(train, now, answer, (origin, day) =>
		fetchDecoded(
			trainRequest(`${VIAGGIATRENO}/andamentoTreno/${origin}/${train.number}/${day}`),
			okJson(TrenitaliaRun.fromTrenitalia),
			'20 seconds'
		)
	)
})

function providerOf(ride: Flight) {
	if (ride.mode === 'flight') return 'flightaware'
	return ride.airline === 'Italo' ? 'italo' : 'trenitalia'
}

// What FlightAware and the train operators say of the coming rides, asked one ride after another; one that cannot be read keeps what it had and never holds up another.
export class Tracking extends Context.Service<Tracking>()('@deslop/trips/tracking/server/Tracking', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const flights = yield* Flights
		const http = yield* Effect.context<HttpClient.HttpClient>()
		const byDesignator = (yield* FlightAware).flights
		if (Option.isNone(byDesignator)) yield* Effect.logWarning('Flight tracking is off: AEROAPI_KEY is not configured.')

		// Counts a lookup before it is sent, so the allowance holds across restarts; no row once the month's are spent.
		const spend = SqlSchema.findOneOption({
			Request: Schema.String,
			Result: Lookups,
			execute: month => sql`
				INSERT INTO ${sql(Lookups.table)} (month, calls) VALUES (${month}, 1)
				ON CONFLICT (month) DO UPDATE SET calls = calls + 1 WHERE calls < ${MONTHLY_LOOKUPS}
				RETURNING *
			`
		})
		const providers = {
			flightaware: Effect.fnUntraced(function* (flight: Flight, now: DateTime.Utc) {
				if (Option.isNone(byDesignator)) return Option.none()
				const month = String.slice(DateTime.formatIso(now), 0, 7)
				if (Option.isNone(yield* spend(month))) {
					return yield* FlightsError.make({
						message: `FlightAware's ${MONTHLY_LOOKUPS} lookups for ${month} are used up.`
					})
				}
				const answer = yield* byDesignator.value(designatorOf(flight), flight.departs, now)
				return Option.map(pickFlight(answer.flights, flight), found => flightTracking(found, now, flight.live))
			}),
			italo,
			trenitalia
		}
		const check = Effect.fnUntraced(
			function* (ride: Flight, now: DateTime.Utc) {
				const provider = providerOf(ride)
				yield* Effect.annotateCurrentSpan({flightId: ride.id, provider})
				const live = yield* withOutcome(
					counted(trackingLookups, outcome => ({outcome, provider}), providers[provider](ride, now))
				)
				if (Option.isSome(live)) yield* flights.replace(ride, Flight.make(Struct.assign(ride, {live})))
			},
			// The operators are not callers of ours: their requests carry no trace context.
			Effect.provideService(HttpClient.TracerPropagationEnabled, false),
			Effect.provideContext(http),
			Effect.withSpan('Tracking.lookup'),
			Effect.ignore({log: 'Warn', message: 'A report could not be read'})
		)

		// When each ride was last asked about, answered or not; a changed booking counts as a new ride.
		const attempts = MutableHashMap.empty<TrackingIdentity, DateTime.Utc>()
		const ask = Effect.fnUntraced(function* (ride: Flight) {
			const now = yield* DateTime.now
			const identity = trackingIdentity(ride)
			if (!isDue(ride, now, MutableHashMap.get(attempts, identity))) return false
			MutableHashMap.set(attempts, identity, now)
			yield* check(ride, now)
			return true
		})
		yield* everySoOften(
			'Tracking.round',
			{every: '30 seconds', failed: 'The rides to track were not read', when: flights.changed},
			Effect.gen(function* () {
				return Array.contains(yield* Effect.forEach(yield* flights.list, ask, {concurrency: 1}), true)
			})
		)
	})
}) {
	// The table this service owns, made and changed at start in one transaction.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'tracking_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
