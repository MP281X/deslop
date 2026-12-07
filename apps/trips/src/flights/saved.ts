import {Array, Schema, Struct} from 'effect'

import {Model} from 'effect/schema'

import {Flight, Traveller} from './contract.ts'

export type SavedTraveller = typeof SavedTraveller.Type
const SavedTraveller = Schema.Struct({
	...Traveller.fields,
	seatOnPass: Schema.OptionFromOptionalKey(Schema.Literal(true))
})

// Keep the seat's provenance in storage, not on the board or the wire.
export class SavedFlight extends Model.Class<SavedFlight>('SavedFlight')({
	...Flight.fields,
	travellers: Model.JsonFromString(Schema.Array(SavedTraveller))
}) {}

export function publicFlight(flight: SavedFlight) {
	return Flight.make({
		...Struct.pick(flight, Struct.keys(Flight.fields)),
		travellers: Array.map(flight.travellers, traveller => Struct.pick(traveller, Struct.keys(Traveller.fields)))
	})
}
