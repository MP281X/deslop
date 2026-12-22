import {Effect, Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {AuthError, RpcMember, SessionId, UserId} from '@deslop/runtime/shared/auth'

import {RevokeId} from '#revokes/contract.ts'

// A session ends this many days after its last accepted request.
export const IDLE_DAYS = 30

// One browser signed in at Gateway; its cookie holds the secret whose hash is the id.
export class CookieSession extends Model.Class<CookieSession>('CookieSession')({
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

// A browser just signed out, kept until `deleteAt` for Undo: no check reads it, so its cookie opens nothing.
export class RevokedSession extends Model.Class<RevokedSession>('RevokedSession')({
	...CookieSession.fields,
	deleteAt: Schema.DateTimeUtcFromMillis,
	revokeId: RevokeId,
	revokedBy: UserId
}) {
	static readonly table = 'revoked_sessions'
}

// The release before this one counted requests here and would again if it were put back, so its table stays, empty.
export class SessionRequest extends Model.Class<SessionRequest>('SessionRequest')({
	allowed: Schema.Int,
	denied: Schema.Int,
	minute: Schema.Int,
	sessionId: SessionId
}) {
	static readonly table = 'session_requests'
}

// The session a revoke ends or its Undo brings back, and that very revoke.
export const sessionRevoke = {id: SessionId, revoke: RevokeId}
export type SessionRevoke = Schema.Struct.Type<typeof sessionRevoke>

// A browser as the page lists it; `current` marks the one asking.
export class ListedSession extends Schema.Class<ListedSession, {readonly brand: unique symbol}>(
	'gateway/ListedSession'
)({
	address: Schema.OptionFromNullOr(Schema.String),
	browser: Schema.String,
	createdAt: Schema.DateTimeUtcFromMillis,
	current: Schema.Boolean,
	host: Schema.OptionFromOptionalKey(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	id: SessionId,
	lastActivityAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
}) {}

export const SessionsRpcs = RpcGroup.make(
	Rpc.make('sessions.end', {error: AuthError, payload: sessionRevoke}),
	Rpc.make('sessions.restore', {error: AuthError, payload: sessionRevoke}),
	Rpc.make('sessions.watch', {error: AuthError, stream: true, success: Schema.Array(ListedSession)})
).middleware(RpcMember)
