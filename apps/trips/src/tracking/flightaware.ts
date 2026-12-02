import {
	Cache,
	Config,
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Exit,
	Layer,
	Option,
	Record,
	Redacted,
	Ref,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {FaFlights} from './contract.ts'

import type {ProviderFlightId} from '#flights/contract.ts'
import {HORIZON} from '#flights/shared.ts'

const INBOUND_TTL = Duration.minutes(30)

type InboundAnswer = {at: DateTime.Utc; late: Option.Option<Duration.Duration>}

function freshAt(answer: InboundAnswer, now: DateTime.Utc) {
	return pipe(answer.at, DateTime.distance(now), Duration.isLessThan(INBOUND_TTL))
}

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

	return {
		get: (id: ProviderFlightId, now: DateTime.Utc) =>
			Effect.uninterruptibleMask(
				Effect.fnUntraced(function* (restore) {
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
			),
		sweep: Effect.fnUntraced(function* (oldestCheck: DateTime.Utc) {
			for (const id of yield* Cache.keys(answers)) {
				yield* Cache.invalidateWhen(answers, id, answer => !freshAt(answer, oldestCheck))
			}
			return yield* Cache.size(answers)
		})
	}
})

export class FlightAware extends Context.Service<FlightAware>()('@deslop/trips/tracking/flightaware', {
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
