import {Schema, Struct} from 'effect'

import {Model} from 'effect/schema'

import {Flight, Reservation} from './contract.ts'

// The reservation as stored, with whether the seat came from a boarding pass.
export class SavedReservation extends Reservation.extend<SavedReservation>('trips/SavedReservation')({
	seatOnPass: Schema.OptionFromOptionalKey(Schema.Literal(true))
}) {}

// One row of `flights`. It keeps the seat's provenance, which is not on the board or the wire.
export class SavedFlight extends Model.Class<SavedFlight>('SavedFlight')({
	...Flight.fields,
	reservation: Model.JsonFromString(SavedReservation)
}) {
	static readonly table = 'flights'
}

export function publicFlight(flight: SavedFlight) {
	return Flight.make({
		...Struct.pick(flight, Struct.keys(Flight.fields)),
		reservation: Reservation.make(Struct.pick(flight.reservation, Struct.keys(Reservation.fields)))
	})
}
