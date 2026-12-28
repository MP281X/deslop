import {Schema} from 'effect'

import {Model} from 'effect/schema'

// What Gateway signs guests' cookies with: the one row kept about guests.
export class GuestKey extends Model.Class<GuestKey>('GuestKey')({
	secret: Schema.RedactedFromValue(Schema.NonEmptyString)
}) {
	static readonly table = 'guest_key'
}
