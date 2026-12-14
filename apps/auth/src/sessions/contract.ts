import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcMember, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {TimeFrame} from '@deslop/runtime/shared/time'

// A row of the sessions page; `current` marks the browser asking.
export class ListedSession extends Model.Class<ListedSession>('ListedSession')({
	address: Model.FieldOption(Schema.String),
	browser: Schema.String,
	current: Schema.Boolean,
	denied: Schema.Int,
	id: SessionId,
	lastActivityAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	requests: Schema.Int
}) {}

export class SessionWindow extends Schema.Class<SessionWindow, {readonly brand: unique symbol}>('auth/SessionWindow')({
	range: TimeFrame,
	viewer: UserId
}) {}

export class EndIdleParams extends Schema.Class<EndIdleParams, {readonly brand: unique symbol}>('auth/EndIdleParams')({
	ids: Schema.NonEmptyArray(SessionId),
	range: TimeFrame
}) {}

export const SessionsRpcs = RpcGroup.make(
	Rpc.make('sessions.end', {error: AuthError, payload: {id: SessionId}, success: Schema.Void}),
	Rpc.make('sessions.endIdle', {error: AuthError, payload: EndIdleParams, success: Schema.Void}),
	Rpc.make('sessions.watch', {
		error: AuthError,
		payload: {range: TimeFrame},
		stream: true,
		success: Schema.Array(ListedSession)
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

// What one session sent in one clock minute as stored, the minute counted in whole minutes since the epoch.
export class RequestCount extends Model.Class<RequestCount>('RequestCount')({
	allowed: Schema.Int,
	denied: Schema.Int,
	minute: Schema.Int,
	sessionId: SessionId
}) {
	static readonly table = 'session_requests'
}
