import {Array, Schema, Struct} from 'effect'

import {Model} from 'effect/schema'

import {Flight, Traveller} from './contract.ts'

export type SavedTraveller = typeof SavedTraveller.Type
const SavedTraveller = Schema.Struct({
	...Traveller.fields,
	importKeys: Schema.optionalKey(Schema.Array(Schema.String)),
	seatOnPass: Schema.optionalKey(Schema.Literal(false))
})

// Keep import evidence with its traveller in storage, not on the board or the wire.
export class SavedFlight extends Model.Class<SavedFlight>('SavedFlight')({
	...Flight.fields,
	travellers: Model.JsonFromString(Schema.Array(SavedTraveller))
}) {}

export type PreparedSegment = {readonly flight: SavedFlight; readonly reservation: boolean}

export function publicFlight(flight: SavedFlight) {
	return Flight.make({
		...Struct.pick(flight, Struct.keys(Flight.fields)),
		travellers: Array.map(flight.travellers, traveller => Struct.pick(traveller, Struct.keys(Traveller.fields)))
	})
}
