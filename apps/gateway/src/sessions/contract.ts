import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {SessionId, UserId} from '@deslop/runtime/shared/auth'

import {Standing} from '#people/contract.ts'

// One browser signed in at Gateway; its cookie holds the secret whose hash is the id.
export class CookieSession extends Model.Class<CookieSession>('CookieSession')({
	// The hours of the day before its last activity it was used in, a bit each, the lowest that activity's own.
	activeHours: Schema.Int,
	address: Model.FieldOption(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	expiresAt: Schema.DateTimeUtcFromMillis,
	id: SessionId,
	lastActivityAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	// What tells the owner's device it is on apart, kept of theirs alone.
	mark: Model.FieldOption(Schema.String),
	// The GitHub login it signed in with.
	name: Schema.String,
	// The GitHub account it signed in with.
	userId: UserId
}) {
	static readonly table = 'cookie_sessions'
}

// Whose a session is and what the admin decided about them, both read at once.
export class FoundSession extends Schema.Class<FoundSession, {readonly brand: unique symbol}>('gateway/FoundSession')({
	name: Schema.String,
	standing: Schema.OptionFromNullOr(Standing),
	userId: UserId
}) {}
