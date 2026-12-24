import {Effect, Schema} from 'effect'

import {Model} from 'effect/schema'

import {SessionId, UserId} from '@deslop/runtime/shared/auth'

// A session ends this many days after its last accepted request.
export const IDLE_DAYS = 30

// One browser signed in at Gateway; its cookie holds the secret whose hash is the id.
export class CookieSession extends Model.Class<CookieSession>('CookieSession')({
	// The hours of the day before its last activity it was used in, a bit each, the lowest that activity's own.
	activeHours: Schema.Int,
	address: Model.FieldOption(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	id: SessionId,
	lastActivityAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	lastSeenAt: Schema.DateTimeUtcFromMillis,
	// The GitHub login it signed in with.
	name: Schema.String,
	// The GitHub account it signed in with: only the owner's opens anything.
	userId: UserId
}) {
	static readonly table = 'cookie_sessions'
}

// A browser as its tile shows it; `current` marks the one asking.
export class ListedSession extends Schema.Class<ListedSession, {readonly brand: unique symbol}>(
	'gateway/ListedSession'
)({
	activeHours: Schema.Int,
	address: Schema.OptionFromNullOr(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	current: Schema.Boolean,
	host: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	id: SessionId,
	lastActivityAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
}) {}
