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

import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {Lookups} from './contract.ts'
import type {TrackingResult, FaFlights} from './contract.ts'
import {makeInboundReads, FlightAware} from './flightaware.ts'
import {migrations} from './migrations.ts'
import {designatorOf, flightTracking, inboundOf, isDue, lookupKey, pickFlight, trackingIdentity} from './status.ts'

import {latestBoard, retryBoard} from '#flights/board.ts'
import {FlightsError, Flight, TripNumber} from '#flights/contract.ts'
import type {FlightId} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'
import {checkEvery} from '#flights/shared.ts'

// FlightAware's personal plan includes $5 a month, a thousand lookups.
const MONTHLY_LOOKUPS = 1000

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
		const flightAware = yield* FlightAware
		const byDesignator = Option.getOrUndefined(flightAware.flights)
		if (byDesignator === undefined) {
			yield* Effect.logWarning('Flight tracking is off: AEROAPI_KEY is not configured.')
			return {refresh: Effect.fn('Tracking.refresh')((_id: FlightId) => Effect.succeed<TrackingResult>('off'))}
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
			what: string,
			inbound = false
		) {
			const found = yield* Option.match(request, {
				onNone: () => FlightsError.make({message: 'The server has no FlightAware key.'}),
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
					const current = yield* DateTime.now
					const month = String.slice(0, 7)(DateTime.formatIso(current))
					const calls = Option.match(yield* findLookups(month), {
						onNone: Function.constant(0),
						onSome: row => row.calls
					})
					const start = DateTime.startOf(current, 'month')
					if (
						inbound &&
						calls >
							(MONTHLY_LOOKUPS * Duration.toMillis(DateTime.distance(start, current))) /
								Duration.toMillis(DateTime.distance(start, DateTime.add(start, {months: 1})))
					) {
						return yield* TrackingRefusalError.make({
							message: 'Remaining lookups are reserved for booked flights.',
							reason: 'spent'
						})
					}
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
					Effect.fail(FlightsError.make({cause, message: 'The lookup count could not be saved.'}))
				)
			)
			return yield* pipe(
				found,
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
				Effect.mapError(cause => FlightsError.make({cause, message: `FlightAware did not answer for ${what}.`}))
			)
		})

		const lookup = Effect.fnUntraced(function* (flight: Flight, now: DateTime.Utc) {
			yield* Effect.mapError(Schema.decodeEffect(TripNumber)(flight.number), cause =>
				FlightsError.make({cause, message: 'This flight number is invalid. Add its ticket again.'})
			)
			return yield* ask(
				Option.some(byDesignator(designatorOf(flight), flight.departs, now)),
				now,
				`${flight.airlineCode} ${flight.number}`
			)
		})

		const inbounds = yield* makeInboundReads(
			Effect.fnUntraced(function* (id, now) {
				return Array.findFirst(
					(yield* Semaphore.withPermit(
						turns,
						ask(
							Option.map(flightAware.operation, operation => operation(id)),
							now,
							`the plane flying in as ${id}`,
							true
						)
					)).flights,
					candidate => candidate.fa_flight_id === id
				)
			})
		)
		// An attempt counts at admission even if it gives no report, and belongs to the booked flight as it then stood.
		const attempts = yield* Ref.make(Record.empty<string, DateTime.Utc>())
		const admissions = yield* Semaphore.make(1)
		const running = yield* Ref.make(Record.empty<string, DateTime.Utc>())

		function check(group: Array.NonEmptyReadonlyArray<Flight>, now: DateTime.Utc, requested?: FlightId) {
			const observationEffect = pipe(
				Effect.gen(function* () {
					const at = yield* DateTime.now
					const items = Array.getSomes(
						Array.zipWith(
							group,
							yield* pipe(group, Array.map(Struct.get('id')), Effect.forEach(flights.find, {concurrency: 1})),
							(flight, row) => {
								const found = Option.getOrUndefined(row)
								if (found === undefined) return Option.none<Flight>()
								if (
									trackingIdentity(found) === trackingIdentity(flight) &&
									Equal.equals(found.live, flight.live) &&
									Option.isSome(checkEvery(found, at))
								) {
									return row
								}
								return Option.none<Flight>()
							}
						)
					)
					if (
						!Array.isArrayNonEmpty(items) ||
						(requested !== undefined && !Array.some(items, item => item.id === requested))
					) {
						return undefined
					}
					return {answer: yield* lookup(Array.headNonEmpty(items), now), items}
				}),
				Semaphore.withPermit(turns),
				Effect.flatMap(
					Effect.fnUntraced(function* (observation) {
						if (observation === undefined) return 'moved' as const
						const results = yield* Effect.forEach(
							observation.items,
							Effect.fnUntraced(function* (item) {
								const found = Option.getOrUndefined(pickFlight(observation.answer.flights, item))
								if (found === undefined) return 'empty' as const

								const inbound = yield* Option.match(inboundOf(found), {
									onNone: () => Effect.succeedNone,
									onSome: id => inbounds.get(id, now)
								})
								const live = Option.some(flightTracking(found, now, item.live, inbound))
								yield* flights.replace(item, Flight.make({...Struct.pick(item, Struct.keys(Flight.fields)), live}))
								if (item.id === requested) {
									const saved = Option.getOrUndefined(yield* flights.find(item.id))
									if (
										saved === undefined ||
										trackingIdentity(saved) !== trackingIdentity(item) ||
										!Equal.equals(saved.live, live)
									) {
										return 'moved' as const
									}
									if (Equal.equals(item.live, live)) return 'unchanged' as const
								}
								return 'checked' as const
							}),
							{concurrency: 1}
						)
						return pipe(
							observation.items,
							Array.findFirstIndex(item => item.id === requested),
							Option.flatMap(index => Array.get(results, index)),
							Option.getOrElse(Function.constant('empty' as const))
						)
					})
				)
			)
			const admittedAt = Record.fromIterableWith(group, flight => [trackingIdentity(flight), now] as const)
			return Effect.uninterruptibleMask(
				Effect.fnUntraced(function* (restore) {
					const key = lookupKey(Array.headNonEmpty(group))
					const admitted = yield* Semaphore.withPermit(
						admissions,
						Effect.gen(function* () {
							if (Record.has(yield* Ref.get(running), key)) return 'busy' as const
							const tried = yield* Ref.get(attempts)
							if (requested === undefined && !due(group, now, tried)) {
								return 'unchanged' as const
							}
							yield* Ref.set(attempts, {...tried, ...admittedAt})
							yield* Ref.update(running, Record.set(key, now))
							return undefined
						})
					)
					if (admitted !== undefined) return admitted
					return yield* Effect.ensuring(restore(observationEffect), Ref.update(running, Record.remove(key)))
				})
			)
		}

		const checks = yield* FiberSet.make()
		const round = pipe(
			Effect.gen(function* () {
				const latest = yield* latestBoard(flights.watch)
				if (latest === undefined) return
				const now = yield* DateTime.now

				const current = HashSet.fromIterable(Array.map(latest.flights, trackingIdentity))
				const keepCurrent = Record.filter<string, DateTime.Utc>((_, key) => HashSet.has(current, key))
				yield* Semaphore.withPermit(
					admissions,
					Effect.gen(function* () {
						// A queued check may still need an inbound answer that was fresh when it was admitted.
						yield* pipe(
							yield* Ref.get(running),
							Record.values,
							Array.reduce<DateTime.Utc, DateTime.Utc>(now, DateTime.min),
							inbounds.sweep
						)

						yield* Ref.update(attempts, keepCurrent)
					})
				)
				if (yield* flightsPaused(now)) return
				const attempted = yield* Ref.get(attempts)

				// Every group uses the same pinned query window; a queued group never stalls the cadence of the others.
				yield* pipe(
					latest.flights,
					Array.filter(flight => Option.isSome(checkEvery(flight, now))),
					Array.groupBy(lookupKey),
					Record.values,
					Array.filter(group => due(group, now, attempted)),
					Effect.forEach(
						group =>
							FiberSet.run(
								checks,
								pipe(
									check(group, now),
									Effect.withSpan('Tracking.check', {attributes: {flightId: Array.headNonEmpty(group).id}}),
									Effect.ignore({log: 'Warn', message: 'A flight report could not be read'})
								)
							),
						{concurrency: 1, discard: true}
					)
				)
			}),
			Effect.withSpan('Tracking.round'),
			Effect.ignore({log: 'Warn', message: 'The flights to track were not read'})
		)

		yield* pipe(
			flights.watch,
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

		return {
			refresh: Effect.fn('Tracking.refresh')(
				function* (id: FlightId) {
					yield* Effect.annotateCurrentSpan('flightId', id)
					const now = yield* DateTime.now
					const all = yield* flights.list
					const flight = Option.getOrUndefined(
						Array.findFirst(all, item => item.id === id && Option.isSome(checkEvery(item, now)))
					)
					if (flight === undefined) return 'notTracked' as const
					const key = lookupKey(flight)
					const group = Array.filter(all, item => lookupKey(item) === key && Option.isSome(checkEvery(item, now)))
					if (!Array.isArrayNonEmpty(group)) return 'notTracked' as const
					return yield* check(group, now, id)
				},
				Effect.catchTag('TrackingRefusalError', refusal => Effect.succeed(refusal.reason)),
				Effect.catch(error => Effect.as(Effect.logWarning('The tracker check failed', error), 'failed' as const)),
				Effect.timeoutOrElse({duration: '52 seconds', orElse: () => Effect.succeed('timedOut' as const)})
			)
		}
	})
}) {
	// The table this service owns, made and changed at start in one transaction.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'tracking_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
