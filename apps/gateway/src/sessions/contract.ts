import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {SessionId, UserId} from '@deslop/runtime/shared/auth'

// One browser signed in at Gateway; its cookie holds the secret whose hash is the id.
export class CookieSession extends Model.Class<CookieSession>('CookieSession')({
	address: Model.FieldOption(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	id: SessionId,
	lastActivityAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	lastSeenAt: Schema.DateTimeUtcFromMillis,
	userId: UserId
}) {
	static readonly table = 'cookie_sessions'
}

// What the people list needs of a live session: who it belongs to and when it last did something.
export class LiveSession extends Schema.Class<LiveSession, {readonly brand: unique symbol}>('gateway/LiveSession')({
	lastActivityAt: CookieSession.fields.lastActivityAt,
	userId: CookieSession.fields.userId
}) {}

// What one session sent in one clock minute as stored, the minute counted in whole minutes since the epoch.
export class RequestCount extends Model.Class<RequestCount>('RequestCount')({
	allowed: Schema.Int,
	denied: Schema.Int,
	minute: Schema.Int,
	sessionId: SessionId
}) {
	static readonly table = 'session_requests'
}
