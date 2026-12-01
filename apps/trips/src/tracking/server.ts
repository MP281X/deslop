import type {Cause} from 'effect'
import {
	Array,
	Cache,
	Config,
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Equal,
	Exit,
	FiberSet,
	Function,
	HashSet,
	Layer,
	Option,
	Record,
	Redacted,
	Ref,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import type {HttpClientError} from 'effect/http'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'

import {FaFlights, Lookups} from './contract.ts'
import type {TrackingResult} from './contract.ts'
import {migrations} from './migrations.ts'
import {
	designatorOf,
	flightTracking,
	inboundOf,
	isDue,
	lateness,
	lookupKey,
	pickFlight,
	trackingIdentity
} from './status.ts'

import {latestBoard, retryBoard} from '#flights/board.ts'
import {FlightsError, Flight, TripNumber} from '#flights/contract.ts'
import type {FlightId, ProviderFlightId} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'
import {HORIZON, checkEvery} from '#flights/shared.ts'

// FlightAware's personal plan includes $5 a month, a thousand lookups.
const MONTHLY_LOOKUPS = 1000
const INBOUND_TTL = Duration.minutes(30)

class TrackingRefusalError extends Schema.TaggedError<TrackingRefusalError>()('TrackingRefusalError', {
	message: Schema.String,
	reason: Schema.Literals(['paused', 'spent'])
}) {}

type InboundAnswer = {at: DateTime.Utc; late: Option.Option<Duration.Duration>}

function freshAt(answer: InboundAnswer, now: DateTime.Utc) {
	return pipe(answer.at, DateTime.distance(now), Duration.isLessThan(INBOUND_TTL))
}

// fallow-ignore-next-line unused-export -- The eviction test fills the cache without running FlightAware's rate limiter.
export const makeInboundReads = Effect.fnUntraced(function* <E>(
	read: (id: ProviderFlightId, now: DateTime.Utc) => Effect.Effect<Option.Option<Duration.Duration>, E>
) {
	const answers = yield* Cache.make<ProviderFlightId, InboundAnswer>({
		// Ten FlightAware requests a minute for half an hour.
		capacity: 300,
		lookup: () => Effect.die('Only completed inbound reads enter the cache.')
	})
	// A queued read has no TTL and takes no space in the answer cache.
	const pending = yield* Ref.make(Record.empty<ProviderFlightId, Deferred.Deferred<Option.Option<Duration.Duration>>>())
	function get(id: ProviderFlightId, now: DateTime.Utc) {
		return Effect.uninterruptibleMask(restore =>
			Effect.gen(function* () {
				const mine = yield* Deferred.make<Option.Option<Duration.Duration>>()
				const shared = yield* Ref.modify(pending, known =>
					pipe(
						known,
						Record.get(id),
						Option.match({
							onNone: () => [mine, Record.set(known, id, mine)] as const,
							onSome: waiting => [waiting, known] as const
						})
					)
				)
				if (shared !== mine) return yield* restore(Deferred.await(shared))

				return yield* pipe(
					answers,
					Cache.getSuccess(id),
					Effect.map(Option.filter(answer => freshAt(answer, now))),
					Effect.flatMap(
						Option.match({
							onNone: () =>
								restore(
									pipe(
										answers,
										Cache.invalidate(id),
										Effect.andThen(read(id, now)),
										Effect.tap(late => Cache.set(answers, id, {at: now, late})),
										Effect.catch(error =>
											Effect.as(
												Effect.logWarning('The plane flying in was not read', error),
												Option.none<Duration.Duration>()
											)
										)
									)
								),
							onSome: answer => Effect.succeed(answer.late)
						})
					),
					Effect.onExit(exit =>
						pipe(
							pending,
							Ref.update(Record.remove(id)),
							Effect.andThen(Deferred.succeed(mine, Option.getOrElse(Exit.getSuccess(exit), Option.none)))
						)
					)
				)
			})
		)
	}

	const sweep = Effect.fnUntraced(function* (oldestCheck: DateTime.Utc) {
		yield* pipe(
			answers,
			Cache.keys,
			Effect.map(Array.fromIterable),
			Effect.flatMap(keys =>
				Effect.forEach(keys, id => Cache.invalidateWhen(answers, id, answer => !freshAt(answer, oldestCheck)), {
					concurrency: 1,
					discard: true
				})
			)
		)
		return yield* Cache.size(answers)
	})
	return {get, sweep}
})

export class FlightAware extends Context.Service<FlightAware>()('@deslop/trips/tracking/server/FlightAware', {
	make: Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient
		const apiKey = yield* Config.option(Config.Redacted('AEROAPI_KEY'))
		function ask(ident: string, key: Redacted.Redacted, urlParams: Record<string, string>) {
			return pipe(
				HttpClientRequest.get(`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(ident)}`, {
					headers: {'x-apikey': Redacted.value(key)},
					urlParams: {...urlParams, max_pages: '1'}
				}),
				client.execute,
				Effect.flatMap(HttpClientResponse.filterStatusOk),
				Effect.flatMap(HttpClientResponse.schemaBodyJson(FaFlights))
			)
		}
		return {
			// The operations flying under a designator such as BA553 around the booked departure; none on a server without a key.
			flights: Option.map(apiKey, key =>
				Effect.fn('FlightAware.flights')(function* (designator: string, departs: DateTime.Utc, now: DateTime.Utc) {
					return yield* ask(designator, key, {
						// Tracking starts inside the same horizon, so the end always reaches past the booked departure.
						end: DateTime.formatIso(
							pipe(departs, DateTime.addDuration(Duration.hours(12)), DateTime.min(DateTime.addDuration(now, HORIZON)))
						),
						ident_type: 'designator',
						start: DateTime.formatIso(DateTime.subtractDuration(departs, Duration.hours(12)))
					})
				})
			),
			// One operation by FlightAware's own id, such as the inbound plane a report names.
			operation: Option.map(apiKey, key =>
				Effect.fn('FlightAware.operation')((id: ProviderFlightId) => ask(id, key, {ident_type: 'fa_flight_id'}))
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

function asFlightsError(message: string) {
	return Effect.mapError((cause: HttpClientError.HttpClientError | Schema.SchemaError | Cause.TimeoutError) =>
		FlightsError.make({cause, message})
	)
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

		const spend = pipe(
			Effect.gen(function* () {
				const month = String.slice(0, 7)(DateTime.formatIso(yield* DateTime.now))
				const calls = Option.match(yield* findLookups(month), {onNone: Function.constant(0), onSome: row => row.calls})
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
				onNone: () => FlightsError.make({message: 'The server has no FlightAware key.'}),
				onSome: Effect.succeed
			})
			if (yield* flightsPaused(now)) {
				return yield* TrackingRefusalError.make({
					message: 'FlightAware is not answering; Trips asks again in a few minutes.',
					reason: 'paused'
				})
			}
			yield* spend
			return yield* pipe(
				found,
				Effect.timeout('20 seconds'),
				Effect.ensuring(Effect.sleep('6 seconds')),
				Effect.tapError(() =>
					Effect.flatMap(DateTime.now, failedAt =>
						Ref.set(flightsPausedUntil, Option.some(DateTime.addDuration(failedAt, Duration.minutes(10))))
					)
				),
				Effect.mapError(cause => FlightsError.make({cause, message: `FlightAware did not answer for ${what}.`}))
			)
		})

		const lookup = Effect.fnUntraced(function* (flight: Flight, now: DateTime.Utc) {
			yield* asFlightsError('This flight number is invalid. Add its ticket again.')(
				Schema.decodeEffect(TripNumber)(flight.number)
			)
			return yield* ask(
				Option.some(byDesignator(designatorOf(flight), flight.departs, now)),
				now,
				`${flight.airlineCode} ${flight.number}`
			)
		})

		const inbounds = yield* makeInboundReads((id, now) =>
			Effect.map(
				Semaphore.withPermit(
					turns,
					ask(
						Option.map(flightAware.operation, operation => operation(id)),
						now,
						`the plane flying in as ${id}`
					)
				),
				found =>
					pipe(
						found.flights,
						Array.findFirst(candidate => candidate.fa_flight_id === id),
						Option.flatMap(lateness)
					)
			)
		)

		// An attempt counts at admission even if it gives no report, and belongs to the booked flight as it then stood.
		const attempts = yield* Ref.make(Record.empty<string, DateTime.Utc>())
		const admissions = yield* Semaphore.make(1)
		const running = yield* Ref.make(Record.empty<string, DateTime.Utc>())

		const observe = Effect.fnUntraced(function* (group: readonly Flight[], now: DateTime.Utc, requested?: FlightId) {
			const observation = yield* Semaphore.withPermit(
				turns,
				Effect.gen(function* () {
					const at = yield* DateTime.now
					// Don't spend a queued request on deleted, rebooked or newly settled legs.
					const items = yield* pipe(
						group,
						Effect.forEach(
							flight =>
								Effect.map(
									flights.find(flight.id),
									Option.filter(
										found =>
											trackingIdentity(found) === trackingIdentity(flight) &&
											Equal.equals(found.live, flight.live) &&
											Option.isSome(checkEvery(found, at))
									)
								),
							{concurrency: 1}
						),
						Effect.map(Array.getSomes)
					)
					if (!Array.isArrayNonEmpty(items)) return undefined
					if (requested !== undefined && !Array.some(items, item => item.id === requested)) return undefined
					return {answer: yield* lookup(Array.headNonEmpty(items), now), items}
				})
			)
			if (observation === undefined) return 'moved' as const
			const results = yield* Effect.forEach(
				observation.items,
				item =>
					Option.match(pickFlight(observation.answer.flights, item), {
						onNone: () => Effect.succeed('empty' as const),
						onSome: Effect.fnUntraced(function* (found) {
							const late = yield* Option.match(inboundOf(found, item), {
								onNone: () => Effect.succeedNone,
								onSome: id => inbounds.get(id, now)
							})
							const live = Option.some(flightTracking(found, now, item.live, late))
							yield* flights.replace(item, Flight.make({...Struct.pick(item, Struct.keys(Flight.fields)), live}))
							if (item.id === requested) {
								if (
									!Option.exists(
										yield* flights.find(item.id),
										flight => trackingIdentity(flight) === trackingIdentity(item) && Equal.equals(flight.live, live)
									)
								) {
									return 'moved' as const
								}
								if (Equal.equals(item.live, live)) return 'unchanged' as const
							}
							return 'checked' as const
						})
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

		function check(group: Array.NonEmptyReadonlyArray<Flight>, now: DateTime.Utc, requested?: FlightId) {
			return Effect.uninterruptibleMask(restore =>
				Effect.gen(function* () {
					const key = lookupKey(Array.headNonEmpty(group))
					const admitted = yield* Semaphore.withPermit(
						admissions,
						Effect.gen(function* () {
							if (Record.has(yield* Ref.get(running), key)) return 'busy' as const
							const tried = yield* Ref.get(attempts)
							if (
								requested === undefined &&
								!Array.some(group, flight => isDue(flight, now, Record.get(tried, trackingIdentity(flight))))
							) {
								return 'unchanged' as const
							}
							yield* Ref.update(
								attempts,
								Record.union(
									Record.fromIterableWith(group, flight => [trackingIdentity(flight), now]),
									(_, latest) => latest
								)
							)
							yield* Ref.update(running, Record.set(key, now))
							return undefined
						})
					)
					if (admitted !== undefined) return admitted
					return yield* Effect.ensuring(
						restore(observe(group, now, requested)),
						Ref.update(running, Record.remove(key))
					)
				})
			)
		}

		const checks = yield* FiberSet.make()
		const round = pipe(
			Effect.gen(function* () {
				const latest = yield* latestBoard(flights.watch)
				if (latest === undefined) return
				const now = yield* DateTime.now
				const all = latest.flights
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
						const current = HashSet.fromIterable(Array.map(all, trackingIdentity))
						yield* Ref.update(
							attempts,
							Record.filter((_, key) => HashSet.has(current, key))
						)
					})
				)
				if (yield* flightsPaused(now)) return
				const attempted = yield* Ref.get(attempts)

				// Every group uses the same pinned query window; a queued group never stalls the cadence of the others.
				yield* pipe(
					all,
					Array.filter(flight => Option.isSome(checkEvery(flight, now))),
					Array.groupBy(lookupKey),
					Record.values,
					Array.filter(group =>
						Array.some(group, flight => isDue(flight, now, Record.get(attempted, trackingIdentity(flight))))
					),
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
