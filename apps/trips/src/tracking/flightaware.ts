import {Config, Context, DateTime, Duration, Effect, Layer, Option, Redacted, pipe} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {FaFlights} from './contract.ts'

import {HORIZON} from '#flights/shared.ts'

export class FlightAware extends Context.Service<FlightAware>()('@deslop/trips/tracking/flightaware', {
	make: Effect.gen(function* () {
		const apiKey = yield* Config.option(Config.Redacted('AEROAPI_KEY'))
		const client = yield* Effect.context<HttpClient.HttpClient>()
		return {
			// The operations flying under a designator such as BA553 around the booked departure; none on a server without a key.
			flights: Option.map(apiKey, key =>
				Effect.fn('FlightAware.flights')(function* (designator: string, departs: DateTime.Utc, now: DateTime.Utc) {
					return yield* Effect.provideContext(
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
						),
						client
					)
				})
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
