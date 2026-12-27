import {Schema} from 'effect'

export const At = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])

// What every place's data holds, as the builder of its picture wrote it.
export const PlaceFields = {
	points: Schema.Array(At),
	slabs: Schema.Array(
		Schema.Tuple([
			Schema.Finite,
			Schema.Finite,
			Schema.Finite,
			Schema.Finite,
			Schema.Finite,
			Schema.Finite,
			Schema.Finite,
			Schema.Finite,
			Schema.String
		])
	),
	start: Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])
}
