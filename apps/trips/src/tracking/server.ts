import {Array, Context, DateTime, Duration, Effect, Exit, Function, Layer, MutableHashMap, Option, Struct} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'

import {Owner} from '@deslop/runtime/server/owner'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {fetchDecoded, okJson, okText} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {RFI, boardFrom, boardWanted, platform, stationOf, stationsFrom, trainOn, trainReport} from './board.ts'
import {designatorOf, flightTracking, isDue, pickFlight, providerOf, trackingIdentity} from './status.ts'
import type {TrackingIdentity} from './status.ts'
import {BROWSER, Italo, TrenitaliaRun, VIAGGIATRENO, italoTracking, lookupTrenitalia} from './trains.ts'

import {FlightAware, asLookupError} from '#flightaware/server.ts'
import {Ride, RidesError} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'

function trainRequest(url: string) {
	return HttpClientRequest.get(url, {headers: {'user-agent': BROWSER}})
}

const italo = Effect.fnUntraced(function* (train: Ride, now: DateTime.Utc) {
	const answer = yield* fetchDecoded(
		trainRequest(`https://italoinviaggio.italotreno.com/api/RicercaTrenoService?TrainNumber=${train.number}`),
		okJson(Italo.fromItalo),
		'20 seconds'
	).pipe(asLookupError)
	return italoTracking(answer, train, now)
})

// Each line names a dated run, "9611 - TORINO PORTA NUOVA - 06/12/26|9611-S00219-1796511600000": its origin and its day; one run must hold the booked leg, and none or several say nothing.
const trenitalia = Effect.fnUntraced(function* (train: Ride, now: DateTime.Utc) {
	const answer = yield* fetchDecoded(
		trainRequest(`${VIAGGIATRENO}/cercaNumeroTrenoTrenoAutocomplete/${train.number}`),
		okText,
		'20 seconds'
	).pipe(asLookupError)
	return yield* lookupTrenitalia(train, now, answer, (origin, day) =>
		fetchDecoded(
			trainRequest(`${VIAGGIATRENO}/andamentoTreno/${origin}/${train.number}/${day}`),
			okJson(TrenitaliaRun.fromTrenitalia),
			'20 seconds'
		).pipe(asLookupError)
	)
})

function unreadable(why: string) {
	return () => RidesError.make({message: `The station board could not be read: ${why}`})
}

// What FlightAware and the train operators say of the coming rides, asked one ride after another; one that cannot be read keeps what it had and never holds up another.
export class Tracking extends Context.Service<Tracking>()('@deslop/trips/tracking/server/Tracking', {
	make: Effect.gen(function* () {
		const owner = yield* Owner
		const rides = yield* Rides
		const http = yield* Effect.context<HttpClient.HttpClient>()
		const byDesignator = (yield* FlightAware).flights
		if (Option.isNone(byDesignator)) yield* Effect.logWarning('Flight tracking is off: AEROAPI_KEY is not configured.')

		const providers = {
			flightaware: Effect.fnUntraced(function* (ride: Ride, now: DateTime.Utc) {
				if (Option.isNone(byDesignator)) return Option.none()
				const answer = yield* byDesignator.value(designatorOf(ride), {departs: ride.departs, now, person: owner.person})
				return Option.map(pickFlight(answer.flights, ride), found => flightTracking(found, now, ride.live))
			}),
			italo,
			trenitalia
		}
		// The page of every station, to find a ticket's own board; stations open a few times a year.
		const stations = yield* Effect.cachedWithTTL(
			fetchDecoded(HttpClientRequest.get(`${RFI}/Home`), okText, '10 seconds').pipe(
				asLookupError,
				Effect.flatMap(page => Effect.fromOption(stationsFrom(page), unreadable('no stations'))),
				withOutcome,
				Effect.withSpan('Tracking.stations')
			),
			exit => (Exit.isSuccess(exit) ? Duration.days(1) : Duration.zero)
		)
		// The platform a station's board shows for a train: only the station is asked for. Whatever goes wrong here is told and never fails the check of the train.
		const posted = Effect.fnUntraced(
			function* (ride: Ride, now: DateTime.Utc) {
				// What stands if anything below fails.
				yield* Effect.annotateCurrentSpan('board', 'unreadable')
				const station = stationOf(yield* stations, ride.from)
				if (Option.isNone(station)) {
					yield* Effect.annotateCurrentSpan('board', 'no station')
					return Option.none<string>()
				}
				const page = yield* fetchDecoded(
					HttpClientRequest.get(`${RFI}/Monitor`, {urlParams: {arrivals: 'False', placeId: station.value}}),
					okText,
					'10 seconds'
				).pipe(asLookupError)
				const board = yield* Effect.fromOption(boardFrom(page), unreadable('layout'))
				if (Duration.isGreaterThan(Duration.abs(DateTime.distance(board.at, now)), Duration.minutes(5))) {
					return yield* unreadable('old')()
				}
				const train = trainOn(board, ride)
				const named = platform(Option.map(train, Struct.get('platform')))
				yield* Effect.annotateCurrentSpan({
					board: Option.match(train, {
						onNone: Function.constant('not listed'),
						onSome: () => (Option.isSome(named) ? 'platform' : 'no platform')
					}),
					trains: board.rows.length
				})
				return named
			},
			withOutcome,
			Effect.withSpan('Tracking.board'),
			Effect.catch(error =>
				Effect.as(Effect.logWarning('A station board could not be read', error), Option.none<string>())
			)
		)
		const check = Effect.fnUntraced(
			function* (ride: Ride, now: DateTime.Utc) {
				const provider = providerOf(ride)
				yield* Effect.annotateCurrentSpan({provider, rideId: ride.id})
				const board = yield* boardWanted(ride, now) ? posted(ride, now) : Effect.succeedNone
				const report = yield* Effect.exit(withOutcome(providers[provider](ride, now)))
				const operator = Option.flatten(Exit.getSuccess(report))
				const live = ride.mode === 'train' ? trainReport(ride, now, {board, operator}) : operator
				if (Option.isSome(live)) yield* rides.replace(ride, Ride.make(Struct.assign(ride, {live})))
				// An operator that could not be read fails the check, though not the platform its station posted.
				yield* report
			},
			// The operators' addresses name the train, its station and its day.
			Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
			Effect.withSpan('Tracking.lookup'),
			Effect.provideContext(http),
			Effect.ignore({log: 'Warn', message: 'A report could not be read'})
		)

		// When each ride was last asked about, answered or not; a changed booking counts as a new ride.
		const attempts = MutableHashMap.empty<TrackingIdentity, DateTime.Utc>()
		const ask = Effect.fnUntraced(function* (ride: Ride) {
			const now = yield* DateTime.now
			const identity = trackingIdentity(ride)
			if (!isDue(ride, now, MutableHashMap.get(attempts, identity))) return false
			MutableHashMap.set(attempts, identity, now)
			yield* check(ride, now)
			return true
		})
		// A round that asked anyone is kept, whatever the answer: its spans are the only count of the lookups.
		yield* everySoOften(
			'Tracking.round',
			{every: '30 seconds', failed: 'The rides to track were not read', when: rides.changed},
			Effect.gen(function* () {
				return Array.contains(yield* Effect.forEach(yield* rides.list, ask, {concurrency: 1}), true)
			})
		)
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
