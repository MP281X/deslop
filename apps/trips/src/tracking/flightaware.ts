import {Config, Context, DateTime, Duration, Effect, Function, Layer, Option, Predicate, Redacted, pipe} from 'effect'

import {HttpClient, HttpClientError, HttpClientRequest} from 'effect/http'

import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {FaFlights} from './contract.ts'

import {RidesError} from '#rides/contract.ts'
import {HORIZON} from '#rides/shared.ts'

// Why an operator's answer could not be read, without its address or its words, which name the ride.
export function asLookupError<A, E extends {readonly _tag: string}, R>(self: Effect.Effect<A, E, R>) {
	return Effect.mapError(self, error => {
		const cause = HttpClientError.isHttpClientError(error) ? error.reason : error
		const reason = Predicate.isTagged(cause, 'StatusCodeError') ? cause.response.status : cause._tag
		return RidesError.make({message: `The operator’s answer could not be read: ${reason}`})
	})
}

export class FlightAware extends Context.Service<FlightAware>()('@deslop/trips/tracking/flightaware', {
	make: Effect.gen(function* () {
		const apiKey = yield* Config.option(Config.Redacted('AEROAPI_KEY'))
		const client = yield* Effect.context<HttpClient.HttpClient>()
		return {
			// The operations flying under a designator such as BA553 around the booked departure; none on a server without a key.
			flights: Option.map(apiKey, key =>
				Effect.fn('FlightAware.flights')(function* (designator: string, departs: DateTime.Utc, now: DateTime.Utc) {
					yield* Effect.annotateCurrentSpan('provider', 'flightaware')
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
												departs,
												DateTime.addDuration(Duration.hours(12)),
												DateTime.min(DateTime.addDuration(now, HORIZON))
											)
										),
										ident_type: 'designator',
										max_pages: '1',
										start: DateTime.formatIso(DateTime.subtractDuration(departs, Duration.hours(12)))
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
	static readonly layer = Layer.effect(this, this.make)
}
