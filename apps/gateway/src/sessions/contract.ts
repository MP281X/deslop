import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcAdmin, RpcMember, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {RevokeId} from '@deslop/runtime/shared/identity'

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

// A browser just signed out, kept until `deleteAt` for Undo by whoever did it: no check reads it, so its cookie opens nothing.
export class RevokedSession extends Model.Class<RevokedSession>('RevokedSession')({
	...CookieSession.fields,
	deleteAt: Schema.DateTimeUtcFromMillis,
	revokeId: RevokeId,
	revokedBy: UserId
}) {
	static readonly table = 'revoked_sessions'
}

// What the people list needs of a live session: who it belongs to and when it last did something.
export class LiveSession extends Schema.Class<LiveSession, {readonly brand: unique symbol}>('gateway/LiveSession')({
	lastActivityAt: CookieSession.fields.lastActivityAt,
	userId: CookieSession.fields.userId
}) {}

// Who asks to end or bring back whose session.
export type SessionAct = {readonly by: UserId; readonly id: SessionId; readonly person: UserId}

// What one session sent in one clock minute as stored, the minute counted in whole minutes since the epoch.
export class RequestCount extends Model.Class<RequestCount>('RequestCount')({
	allowed: Schema.Int,
	denied: Schema.Int,
	minute: Schema.Int,
	sessionId: SessionId
}) {
	static readonly table = 'session_requests'
}

// A directory row carries activity times and the browser family, without the user agent or address.
export class DirectorySession extends Schema.Class<DirectorySession, {readonly brand: unique symbol}>(
	'gateway/DirectorySession'
)({...LiveSession.fields, browser: Schema.String, createdAt: CookieSession.fields.createdAt, id: SessionId}) {}

export const DirectorySessions = RpcGroup.make(
	Rpc.make('sessions.others', {error: AuthError, stream: true, success: Schema.Array(DirectorySession)}).middleware(
		RpcAdmin
	),
	// Undoes the caller's own `sessions.end` or `sessions.revoke`, the very one it names.
	Rpc.make('sessions.restore', {error: AuthError, payload: {id: SessionId, person: UserId, revoke: RevokeId}}),
	Rpc.make('sessions.revoke', {
		error: AuthError,
		payload: {id: SessionId, person: UserId, revoke: Schema.OptionFromOptionalKey(RevokeId)}
	}).middleware(RpcAdmin)
).middleware(RpcMember)
