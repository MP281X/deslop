import {Array, Context, Duration, Effect, Match, Option, Predicate, Schedule, Schema, String, pipe} from 'effect'

import {HttpClient} from 'effect/http'
import {RpcMiddleware} from 'effect/rpc'

import {LocalCause} from '#shared/cause.ts'

// Why there is no answer, each its own case: the caller must sign in, Gateway named the caller and refused them, Gateway or its storage cannot answer now, or the request failed on its own terms. Only `SignIn` asks for a sign-in.
export type AuthReason = typeof AuthReason.Type
export const AuthReason = Schema.TaggedUnion({Failed: {}, Refused: {}, SignIn: {}, Unavailable: {}})

export class AuthError extends Schema.TaggedError<AuthError, {readonly brand: unique symbol}>()('AuthError', {
	cause: LocalCause,
	message: Schema.String,
	// On a refusal whose caller may still come in: their access changed, so a page drops what it holds and asks who it is again. A page that does not know it treats the refusal as any other.
	readmit: Schema.OptionFromOptionalKey(Schema.Literal(true)).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	reason: AuthReason
}) {
	// Scope reads a failure's exception type: an outage must not look like a refusal.
	override get name() {
		if (Predicate.isTagged(this.reason, 'Unavailable')) return 'AuthUnavailable'
		return 'AuthError'
	}
}

// `github:<id>`, the GitHub account Gateway lets in.
export type UserId = typeof UserId.Type
export const UserId = pipe(Schema.NonEmptyString, Schema.brand('UserId'))

// The GitHub picture of a GitHub account; the developer's `github:0` has none.
export function avatarOf(id: UserId) {
	return pipe(
		id,
		String.match(/^github:(?<user>[1-9]\d*)$/u),
		Option.map(match => `https://avatars.githubusercontent.com/u/${match.groups?.['user']}?s=96`)
	)
}

// A browser session at Gateway, named by the hash of the secret its cookie holds; an app that pushes to a phone keeps it to ask Gateway whether the session still stands.
export type SessionId = typeof SessionId.Type
export const SessionId = Schema.String.pipe(Schema.brand('SessionId'))

// Which of the asked sessions still stand, answered by Gateway to the apps on its machine.
export const ACTIVE_SESSIONS_PATH = '/api/sessions/active'
export type SessionIds = typeof SessionIds.Type
export const SessionIds = Schema.Array(SessionId)

export type GitHubId = typeof GitHubId.Type
export const GitHubId = pipe(Schema.Int, Schema.brand('GitHubId'))

export class User extends Schema.Class<User, {readonly brand: unique symbol}>('runtime/User')({
	id: UserId,
	name: Schema.NonEmptyString
}) {}

// The browser sign-in every `*.<domain>` app reads; tailnet callers need none.
export const SESSION_COOKIE = '__Secure-deslop-session'

// The client address the runtime derived from its proxy, replacing any value a caller sent.
export const CLIENT_HEADER = 'x-deslop-client'

// Effect appends each frame's headers to the upgrade request's; this entry marks where a client's own begin.
export const FRAME_HEADERS = 'x-deslop-frame'

// The derived address and the session cookie come only from the upgrade request the proxy and `clientAddress` checked; browsers and iOS apps send the cookie there.
export function upgradeOnlyHeaders(headers: readonly [string, string][]) {
	const start = Array.findFirstIndex(headers, entry => entry[0] === FRAME_HEADERS)
	return Array.filter(
		headers,
		(entry, index) =>
			Option.exists(start, boundary => index < boundary) ||
			!Array.contains([FRAME_HEADERS, CLIENT_HEADER, 'cookie'], String.toLowerCase(entry[0]))
	)
}

export const IDENTIFY_PATH = '/api/identify'

export type IdentifyPurpose = typeof IdentifyPurpose.Type
export const IdentifyPurpose = Schema.Literals(['use', 'verify'])

// What an app forwards for Gateway to name the caller.
export class IdentifyRequest extends Schema.Class<IdentifyRequest, {readonly brand: unique symbol}>(
	'runtime/IdentifyRequest'
)({
	address: Schema.OptionFromOptionalKey(Schema.NonEmptyString),
	purpose: IdentifyPurpose,
	session: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(Schema.NonEmptyString))
}) {}

// Gateway keeps this answer open to each app on its machine: an empty line once it listens and as a sign of life, and one `AccessChange` after each change.
export const CHANGES_PATH = `${IDENTIFY_PATH}/changes`
export const CHANGES_TYPE = 'application/x-ndjson'

// The sessions one committed change ended or brought back.
export class AccessChange extends Schema.Class<AccessChange, {readonly brand: unique symbol}>('runtime/AccessChange')({
	sessions: Schema.Array(SessionId)
}) {}

export const DEVELOPER = User.make({id: UserId.make('github:0'), name: 'dev'})

// The app's own route, which hands the browser to Gateway and back.
export function signInUrl(next: string) {
	return `${new URL(next).origin}/auth/sign-in?${new URLSearchParams({next})}`
}

// Gateway will not answer this caller until they sign in again: a sign-in request or a refusal, never an outage or a failed request.
export function isDenied(error: AuthError) {
	return Predicate.isTagged(error.reason, 'SignIn') || Predicate.isTagged(error.reason, 'Refused')
}

export function asAuthError(message: string) {
	return Effect.mapError(cause => {
		if (Schema.is(AuthError)(cause)) return cause
		if (Predicate.isTagged(cause, 'SqlError') || HttpClient.isTransientError(cause)) {
			return AuthError.make({cause: Option.some(cause), message, reason: AuthReason.cases.Unavailable.make({})})
		}
		return AuthError.make({cause: Option.some(cause), message, reason: AuthReason.cases.Failed.make({})})
	})
}

// Only an AuthError refuses a caller; a slow, failing or unreadable answer is an outage, which clients keep retrying.
export function outageUnlessRefused(message: string) {
	return <A, E, R>(answer: Effect.Effect<A, E, R>) =>
		Effect.mapError(answer, cause => {
			if (Schema.is(AuthError)(cause)) return cause
			return AuthError.make({cause: Option.some(cause), message, reason: AuthReason.cases.Unavailable.make({})})
		})
}

// An outage keeps clients retrying instead of looking like a permanent refusal.
export function failureOptions(error: AuthError) {
	return Match.valueTags(error.reason, {
		Failed: () => ({status: 400}),
		Refused: () => ({status: 403}),
		SignIn: () => ({status: 401}),
		Unavailable: () => ({headers: {'retry-after': '5'}, status: 503})
	})
}

export const IDENTITY_RECHECK = Duration.minutes(5)
const IDENTITY_LEASE = Duration.minutes(15)

// Ends what a caller has open once their access changed; whoever they are now is let in anew.
export const accountChanged = AuthError.make({
	message: 'The account changed; reconnect the socket',
	readmit: Option.some(true),
	reason: AuthReason.cases.Refused.make({})
})

// Fails once Gateway refuses the caller or names another account, or stays unreachable until its last answer is fifteen minutes old, counting the time an unanswered check is in flight.
// `sooner` asks before the five minutes are up, within the same fifteen.
export function recheckUser(
	current: Effect.Effect<User, AuthError>,
	found: User,
	sooner: Effect.Effect<void> = Effect.never
) {
	return current.pipe(
		Effect.retry({
			schedule: Schedule.upTo(Schedule.spaced('5 seconds'), {duration: IDENTITY_LEASE}),
			while: error => Predicate.isTagged(error.reason, 'Unavailable')
		}),
		asked =>
			pipe(
				sooner,
				Effect.timeoutOrElse({duration: IDENTITY_RECHECK, orElse: () => Effect.void}),
				Effect.andThen(asked)
			),
		// Each pass starts at an answer, so the lease ends this long after it, whichever check is still running.
		Effect.timeoutOrElse({
			duration: IDENTITY_LEASE,
			orElse: () =>
				Effect.fail(
					AuthError.make({
						message: 'Gateway did not answer for fifteen minutes',
						reason: AuthReason.cases.Unavailable.make({})
					})
				)
		}),
		Effect.filterOrFail(
			next => next.id === found.id,
			() => accountChanged
		),
		Effect.forever
	)
}

export class CurrentUser extends Context.Service<CurrentUser, User>()('@deslop/runtime/shared/auth/CurrentUser') {}

// Every RPC names who may call it, and the server refuses a group that leaves one unnamed: anyone, or the owner alone.
export class RpcPublic extends RpcMiddleware.Service<RpcPublic>()('@deslop/runtime/shared/auth/RpcPublic') {}

export class RpcMember extends RpcMiddleware.Service<RpcMember, {provides: CurrentUser}>()(
	'@deslop/runtime/shared/auth/RpcMember',
	{error: AuthError}
) {}

// Gateway ends the session before returning a 303; an arbitrary redirect is not confirmation.
export function isSignOutConfirmed(status: number) {
	return status === 303 || (status >= 200 && status < 300)
}
