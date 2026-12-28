import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {UserId} from '@deslop/runtime/shared/auth'

export const Standing = Schema.Literals(['waiting', 'user', 'refused'])

// Someone other than the admin who signed in: all that is kept of them besides their own keys, use and browsers.
export class Person extends Model.Class<Person>('Person')({
	askedAt: Schema.DateTimeUtcFromMillis,
	// When the admin approved or refused them.
	decidedAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	id: UserId,
	// Their GitHub login, only ever shown: whoever takes it over is somebody else.
	name: Schema.NonEmptyString,
	standing: Standing
}) {
	static readonly table = 'people'
}

export type Decision = typeof Decision.Type
export const Decision = Schema.Literals(['approve', 'refuse', 'remove'])
