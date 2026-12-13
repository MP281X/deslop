import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {ProviderFlightId, nonBlank} from '#flights/contract.ts'

export type FlightAwareText = typeof FlightAwareText.Type
export const FlightAwareText = nonBlank(Schema.OptionFromOptionalNullOr(Schema.String))

export type Instant = typeof Instant.Type
export const Instant = Schema.OptionFromOptionalNullOr(Schema.DateTimeUtcFromString)

export class FaAirport extends Schema.Class<FaAirport, {readonly brand: unique symbol}>('trips/FaAirport')({
	iata: FlightAwareText
}) {
	static readonly fromFlightAware = FaAirport.pipe(Schema.encodeKeys({iata: 'code_iata'}))
}

// FlightAware AeroAPI v4 GET /flights/{ident}: times are ISO instants, every operational field is null until known.
export class FaFlight extends Schema.Class<FaFlight, {readonly brand: unique symbol}>('trips/FaFlight')({
	actualIn: Instant,
	actualOff: Instant,
	actualOn: Instant,
	actualOut: Instant,
	aircraft: FlightAwareText,
	cancelled: Schema.Boolean,
	destination: Schema.OptionFromOptionalNullOr(FaAirport.fromFlightAware),
	diverted: Schema.Boolean,
	estimatedIn: Instant,
	estimatedOut: Instant,
	gate: FlightAwareText,
	id: ProviderFlightId,
	origin: Schema.OptionFromOptionalNullOr(FaAirport.fromFlightAware),
	scheduledIn: Instant,
	scheduledOut: Instant,
	terminal: FlightAwareText
}) {
	static readonly fromFlightAware = FaFlight.pipe(
		Schema.encodeKeys({
			actualIn: 'actual_in',
			actualOff: 'actual_off',
			actualOn: 'actual_on',
			actualOut: 'actual_out',
			aircraft: 'aircraft_type',
			estimatedIn: 'estimated_in',
			estimatedOut: 'estimated_out',
			gate: 'gate_origin',
			id: 'fa_flight_id',
			scheduledIn: 'scheduled_in',
			scheduledOut: 'scheduled_out',
			terminal: 'terminal_origin'
		})
	)
}

export class FaFlights extends Schema.Class<FaFlights, {readonly brand: unique symbol}>('trips/FaFlights')({
	flights: Schema.Array(FaFlight.fromFlightAware)
}) {}

// FlightAware lookups made in a month, so the monthly allowance holds across restarts; only the current month is kept.
export class Lookups extends Model.Class<Lookups>('Lookups')({calls: Schema.Int, month: Schema.String}) {
	static readonly table = 'lookups'
}
