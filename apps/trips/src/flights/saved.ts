import {Array, Effect, Schema, Struct, pipe} from 'effect'

import {Model} from 'effect/schema'

import {Flight, Traveller} from './contract.ts'

// A traveller as stored, with whether the seat came from a boarding pass.
export class SavedTraveller extends Traveller.extend<SavedTraveller>('trips/SavedTraveller')({
	seatOnPass: Schema.OptionFromOptionalKey(Schema.Literal(true))
}) {}

// One row of `flights`. It keeps the seat's provenance and when a deleted flight goes for good, neither of them on the board or the wire.
export class SavedFlight extends Model.Class<SavedFlight>('SavedFlight')({
	...Flight.fields,
	deleteAt: Model.Field({
		select: pipe(
			Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
			Schema.withConstructorDefault(Effect.succeedNone)
		)
	}),
	travellers: Model.JsonFromString(Schema.Array(SavedTraveller))
}) {
	static readonly table = 'flights'
}

export function publicFlight(flight: SavedFlight) {
	return Flight.make({
		...Struct.pick(flight, Struct.keys(Flight.fields)),
		travellers: Array.map(flight.travellers, traveller =>
			Traveller.make(Struct.pick(traveller, Struct.keys(Traveller.fields)))
		)
	})
}
