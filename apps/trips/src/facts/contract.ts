import {Schema} from 'effect'

import {Model} from 'effect/schema'

// One thing about how the owner travels, such as which airports to compare; saving a topic again replaces it.
export class TravelFact extends Model.Class<TravelFact>('TravelFact')({
	fact: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
	topic: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40))
}) {
	static readonly table = 'travel_facts'
}
