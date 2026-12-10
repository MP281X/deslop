import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	FiberSet,
	Function,
	HashSet,
	Layer,
	Metric,
	Option,
	Record,
	Ref,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {fetchDecoded, okJson, okText} from '@deslop/runtime/shared/fetch'
import {counted} from '@deslop/runtime/shared/metrics'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {Lookups} from './contract.ts'
import type {FaFlight, FaFlights} from './contract.ts'
import {FlightAware} from './flightaware.ts'
import {migrations} from './migrations.ts'
import {designatorOf, flightTracking, isDue, lookupKey, reportOf, trackingIdentity, unchangedAt} from './status.ts'
import {BROWSER, Italo, Run, VIAGGIATRENO, followed, italoTracking, trenitaliaTracking} from './trains.ts'

import {latestBoard, retryBoard} from '#flights/board.ts'
import {FlightsError, Flight, TripNumber} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'
import {checkEvery} from '#flights/shared.ts'

// FlightAware's personal plan includes $5 a month, a thousand lookups.
const MONTHLY_LOOKUPS = 1000
// Live lookups by the provider asked and how they ended.
const trackingLookups = Metric.counter('trips.tracking.lookups', {
	description: 'Tracking lookups by provider and outcome'
})

class TrackingRefusalError extends Schema.TaggedError<TrackingRefusalError>()('TrackingRefusalError', {
	message: Schema.String,
	reason: Schema.Literals(['paused', 'spent'])
}) {}

function due(group: readonly Flight[], now: DateTime.Utc, tried: Record.ReadonlyRecord<string, DateTime.Utc>) {
	return Array.some(group, flight => isDue(flight, now, Record.get(tried, trackingIdentity(flight))))
}
export class Tracking extends Context.Service<Tracking>()('@deslop/trips/tracking/server/Tracking', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const flights = yield* Flights
		const byDesignator = Option.getOrUndefined((yield* FlightAware).flights)
		if (byDesignator === undefined) {
			yield* Effect.logWarning('Flight tracking is off: AEROAPI_KEY is not configured.')
			return
		}

		const findLookups = SqlSchema.findOneOption({
			Request: Schema.String,
			Result: Lookups,
			execute: month => sql`SELECT * FROM ${sql(Lookups.table)} WHERE month = ${month}`
		})
		// The month's count replaces any other month's, which nothing reads again.
		const saveLookups = SqlSchema.void({
			Request: Lookups.insert,
			execute: row => sql`
				INSERT INTO ${sql(Lookups.table)} ${sql.insert(row)}
				ON CONFLICT (month) DO UPDATE SET calls = excluded.calls
			`
		})
		const forgetOtherMonths = SqlSchema.void({
			Request: Schema.String,
			execute: month => sql`DELETE FROM ${sql(Lookups.table)} WHERE month <> ${month}`
		})

		// After FlightAware fails, every flight waits ten minutes rather than spend the month's lookups on an outage.
		const flightsPausedUntil = yield* Ref.make(Option.none<DateTime.Utc>())
		const flightsPaused = Effect.fnUntraced(function* (now: DateTime.Utc) {
			return Option.exists(yield* Ref.get(flightsPausedUntil), until => DateTime.isLessThan(now, until))
		})

		// A request holds its turn through the answer and a six-second gap, for FlightAware's ten requests a minute; every request counts against the month.
		const turns = yield* Semaphore.make(1)
		const ask = Effect.fnUntraced(function* <E>(
			request: Option.Option<Effect.Effect<FaFlights, E>>,
			now: DateTime.Utc,
			what: string
		) {
			const found = yield* Option.match(request, {
				onNone: () => FlightsError.make({cause: Option.none(), message: 'The server has no FlightAware key.'}),
				onSome: Effect.succeed
			})
			if (yield* flightsPaused(now)) {
				return yield* TrackingRefusalError.make({
					message: 'FlightAware is not answering; Trips asks again in a few minutes.',
					reason: 'paused'
				})
			}
			yield* pipe(
				Effect.gen(function* () {
					const month = String.slice(DateTime.formatIso(yield* DateTime.now), 0, 7)
					const calls = Option.match(yield* findLookups(month), {
						onNone: Function.constant(0),
						onSome: row => row.calls
					})
					if (calls >= MONTHLY_LOOKUPS) {
						return yield* TrackingRefusalError.make({
							message: `FlightAware's ${MONTHLY_LOOKUPS} lookups for ${month} are used up.`,
							reason: 'spent'
						})
					}
					yield* forgetOtherMonths(month)
					yield* saveLookups({calls: calls + 1, month})
				}),
				sql.withTransaction,
				Effect.catchTag(['SqlError', 'SchemaError'], cause =>
					Effect.fail(FlightsError.make({cause: Option.some(cause), message: 'The lookup count could not be saved.'}))
				)
			)
			return yield* found.pipe(
				Effect.timeout('20 seconds'),
				Effect.ensuring(Effect.sleep('6 seconds')),
				Effect.tapError(
					Effect.fnUntraced(function* () {
						yield* Ref.set(
							flightsPausedUntil,
							Option.some(DateTime.addDuration(yield* DateTime.now, Duration.minutes(10)))
						)
					})
				),
				Effect.mapError(cause =>
					FlightsError.make({cause: Option.some(cause), message: `FlightAware did not answer for ${what}.`})
				)
			)
		})

		const lookup = Effect.fnUntraced(function* (flight: Flight, now: DateTime.Utc) {
			yield* Effect.mapError(Schema.decodeEffect(TripNumber)(flight.number), cause =>
				FlightsError.make({cause: Option.some(cause), message: 'This flight number is invalid. Add its ticket again.'})
			)
			return yield* Effect.withSpan(
				withOutcome(
					counted(
						trackingLookups,
						outcome => ({outcome, provider: 'flightaware'}),
						ask(
							Option.some(byDesignator(designatorOf(flight), flight.departs, now)),
							now,
							`${flight.airlineCode} ${flight.number}`
						)
					)
				),
				'Tracking.lookup',
				{attributes: {provider: 'flightaware'}}
			)
		})

		// An attempt counts at admission even if it gives no report, and belongs to the booked flight as it then stood.
		const attempts = yield* Ref.make(Record.empty<string, DateTime.Utc>())
		const admissions = yield* Semaphore.make(1)
		const running = yield* Ref.make(Record.empty<string, DateTime.Utc>())

		const check = Effect.fnUntraced(function* (group: Array.NonEmptyReadonlyArray<Flight>, now: DateTime.Utc) {
			const first = Array.headNonEmpty(group)
			yield* Effect.annotateCurrentSpan('flightId', first.id)
			const key = lookupKey(first)
			const admittedAt = Record.fromIterableWith(group, flight => [trackingIdentity(flight), now] as const)
			const admit = Semaphore.withPermit(
				admissions,
				Effect.gen(function* () {
					if (Record.has(yield* Ref.get(running), key)) return false
					const tried = yield* Ref.get(attempts)
					if (!due(group, now, tried)) return false
					yield* Ref.set(attempts, {...tried, ...admittedAt})
					yield* Ref.update(running, Record.set(key, now))
					return true
				})
			)
			// Only the flights still stored as they were checked, with nothing written since, take the answer.
			const reports = Semaphore.withPermit(
				turns,
				Effect.gen(function* () {
					const items = Array.getSomes(
						Array.zipWith(
							group,
							yield* pipe(group, Array.map(Struct.get('id')), Effect.forEach(flights.find, {concurrency: 1})),
							unchangedAt(yield* DateTime.now)
						)
					)
					if (!Array.isArrayNonEmpty(items)) return []
					return Array.getSomes(Array.map(items, reportOf((yield* lookup(Array.headNonEmpty(items), now)).flights)))
				})
			)
			const save = Effect.fnUntraced(function* (report: {found: FaFlight; item: Flight}) {
				yield* flights.replace(
					report.item,
					Flight.make({
						...Struct.pick(report.item, Struct.keys(Flight.fields)),
						live: Option.some(flightTracking(report.found, now, report.item.live))
					})
				)
			})
			return yield* Effect.uninterruptibleMask(
				Effect.fnUntraced(function* (restore) {
					if (!(yield* admit)) return
					return yield* Effect.ensuring(
						restore(Effect.flatMap(reports, Effect.forEach(save, {concurrency: 1, discard: true}))),
						Ref.update(running, Record.remove(key))
					)
				})
			)
		})

		const checks = yield* FiberSet.make()
		const round = Effect.ignore(
			detached(
				'Tracking.round',
				withOutcome(
					Effect.gen(function* () {
						const latest = yield* latestBoard(flights.watch)
						if (latest === undefined) return
						const now = yield* DateTime.now

						const flown = Array.filter(latest.flights, flight => flight.mode === 'flight')
						const current = HashSet.fromIterable(Array.map(flown, trackingIdentity))
						yield* Semaphore.withPermit(
							admissions,
							Ref.update(
								attempts,
								Record.filter<string, DateTime.Utc>((_, key) => HashSet.has(current, key))
							)
						)
						if (yield* flightsPaused(now)) return
						const attempted = yield* Ref.get(attempts)

						// Every group uses the same pinned query window; a queued group never stalls the cadence of the others.
						yield* pipe(
							flown,
							Array.filter(flight => Option.isSome(checkEvery(flight, now))),
							Array.groupBy(lookupKey),
							Record.values,
							Array.filter(group => due(group, now, attempted)),
							Effect.forEach(
								group =>
									FiberSet.run(
										checks,
										Effect.ignore(check(group, now), {log: 'Warn', message: 'A flight report could not be read'})
									),
								{concurrency: 1, discard: true}
							)
						)
					})
				)
			),
			{log: 'Warn', message: 'The flights to track were not read'}
		)

		yield* flights.watch.pipe(
			Stream.map(board => pipe(board.flights, Array.map(trackingIdentity), Array.sort(String.Order))),
			Stream.changesWith(Equal.equals),
			retryBoard,
			Stream.catch(error =>
				Stream.fromEffectDrain(Effect.logWarning('Tracking could not follow committed flights', error))
			),
			Stream.merge(Stream.drop(Stream.tick('30 seconds'), 1)),
			Stream.runForEach(Function.constant(round)),
			Effect.forkScoped
		)
	})
}) {
	// The table this service owns, made and changed at start in one transaction.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'tracking_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}

function trainRequest(url: string) {
	return HttpClientRequest.get(url, {headers: {'user-agent': BROWSER}})
}

// Live train data from the operators, every two minutes on the travel day; a train that cannot be read keeps what it had and never holds up another leg.
export class Trains extends Context.Service<Trains>()('@deslop/trips/tracking/server/Trains', {
	make: Effect.gen(function* () {
		const flights = yield* Flights
		const http = yield* Effect.context<HttpClient.HttpClient>()
		// Each line names a dated run, "9611 - TORINO PORTA NUOVA - 06/12/26|9611-S00219-1796511600000": its origin and its day; one run must hold the booked leg, and none or several say nothing.
		const trenitalia = Effect.fnUntraced(function* (train: Flight, now: DateTime.Utc) {
			const keys = pipe(
				yield* fetchDecoded(
					trainRequest(`${VIAGGIATRENO}/cercaNumeroTrenoTrenoAutocomplete/${train.number}`),
					okText,
					'20 seconds'
				),
				String.trim,
				String.split('\n'),
				Array.map(line => pipe(line, String.split('|'), Array.get(1))),
				Array.getSomes
			)
			const found = Array.getSomes(
				Array.zipWith(
					keys,
					yield* Effect.forEach(
						keys,
						key => {
							const [, origin, day] = String.split(key, '-')
							return fetchDecoded(
								trainRequest(`${VIAGGIATRENO}/andamentoTreno/${origin}/${train.number}/${day}`),
								okJson(Run),
								'20 seconds'
							)
						},
						{concurrency: 1}
					),
					(key, run) => trenitaliaTracking(run, train, key, now)
				)
			)
			return Option.filter(Array.head(found), () => found.length === 1)
		})
		const check = Effect.fnUntraced(function* (train: Flight, now: DateTime.Utc) {
			yield* Effect.annotateCurrentSpan('flightId', train.id)
			const provider = train.airline === 'Italo' ? 'italo' : 'trenitalia'
			const live = yield* Effect.withSpan(
				withOutcome(
					counted(
						trackingLookups,
						outcome => ({outcome, provider}),
						// The operators are not callers of ours: their requests carry no trace context.
						Effect.provideService(
							train.airline === 'Italo'
								? Effect.map(
										fetchDecoded(
											trainRequest(
												`https://italoinviaggio.italotreno.com/api/RicercaTrenoService?TrainNumber=${train.number}`
											),
											okJson(Italo),
											'20 seconds'
										),
										answer => italoTracking(answer, train, now)
									)
								: trenitalia(train, now),
							HttpClient.TracerPropagationEnabled,
							false
						)
					)
				),
				'Trains.lookup',
				{attributes: {provider}}
			)
			if (Option.isNone(live)) return
			yield* flights.replace(train, Flight.make({...Struct.pick(train, Struct.keys(Flight.fields)), live}))
		}, Effect.provideContext(http))
		const round = Effect.ignore(
			detached(
				'Trains.round',
				withOutcome(
					Effect.gen(function* () {
						const latest = yield* latestBoard(flights.watch)
						if (latest === undefined) return
						const now = yield* DateTime.now
						yield* pipe(
							latest.flights,
							Array.filter(train => followed(train, now)),
							Effect.forEach(
								train => Effect.ignore(check(train, now), {log: 'Warn', message: 'A train report could not be read'}),
								{concurrency: 1, discard: true}
							)
						)
					})
				)
			),
			{log: 'Warn', message: 'The trains to follow were not read'}
		)
		yield* Stream.tick('2 minutes').pipe(Stream.runForEach(Function.constant(round)), Effect.forkScoped)
	})
}) {
	static readonly layer = Layer.effectDiscard(Effect.asVoid(this.make))
}
