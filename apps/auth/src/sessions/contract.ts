import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcMember, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

// A row of the sessions page; `current` marks the browser asking. `lastSeenAt` is its last accepted request, from which it ends after IDLE_DAYS.
export class ListedSession extends Model.Class<ListedSession>('ListedSession')({
	address: Model.FieldOption(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	current: Schema.Boolean,
	id: SessionId,
	lastActivityAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	lastSeenAt: Schema.DateTimeUtcFromMillis
}) {}

// What one session sent in one slot of a range, counted as the apps asked Auth who the caller was; `at` is the slot's start.
export class SlotRequests extends Schema.Class<SlotRequests, {readonly brand: unique symbol}>('auth/SlotRequests')({
	allowed: Schema.Int,
	at: Schema.DateTimeUtcFromMillis,
	denied: Schema.Int,
	session: SessionId
}) {}

export const SessionsRpcs = RpcGroup.make(
	Rpc.make('sessions.end', {error: AuthError, payload: {id: SessionId}, success: Schema.Void}),
	Rpc.make('sessions.watch', {error: AuthError, stream: true, success: Schema.Array(ListedSession)}),
	Rpc.make('sessions.requests', {
		error: AuthError,
		payload: {range: TimeFrame},
		stream: true,
		success: Schema.Array(SlotRequests)
	})
).middleware(RpcMember)

// One browser signed in at Auth; its cookie holds the secret whose hash is the id.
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
export class LiveSession extends Schema.Class<LiveSession, {readonly brand: unique symbol}>('auth/LiveSession')({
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
