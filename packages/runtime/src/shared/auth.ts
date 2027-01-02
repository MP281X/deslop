import {Array, Context, Duration, Effect, Option, Predicate, Result, Schedule, Schema, String, pipe} from 'effect'
import type {Record} from 'effect'

import {HttpClient} from 'effect/http'
import {RpcMiddleware} from 'effect/rpc'

import {LocalCause} from '#shared/cause.ts'

export class AuthError extends Schema.TaggedError<AuthError, {readonly brand: unique symbol}>()('AuthError', {
	cause: LocalCause,
	message: Schema.String,
	// On a refusal whose caller may still come in: their access changed, so a page drops what it holds and asks who it is again. A page that does not know it treats the refusal as any other.
	readmit: Schema.OptionFromOptionalKey(Schema.Literal(true)).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	// Why there is no answer: the request failed on its own terms, Gateway named the caller and refused them, the caller must sign in, or Gateway or its storage cannot answer now. Only `SignIn` asks for a sign-in.
	reason: Schema.Literals(['Invalid', 'Refused', 'SignIn', 'Unavailable'])
}) {
	// Scope reads a failure's exception type: an outage must not look like a refusal.
	override get name() {
		if (this.reason === 'Unavailable') return 'AuthUnavailable'
		return 'AuthError'
	}
}

// `github:<id>`, a GitHub account: people are told apart by it, never by a name.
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
export const SessionIds = Schema.Array(SessionId)
// Asked from a person's own copy of an app, it names them: only a session of theirs stands there.
export class SessionsAsked extends Schema.Class<SessionsAsked, {readonly brand: unique symbol}>(
	'runtime/SessionsAsked'
)({person: Schema.OptionFromOptionalKey(UserId), sessions: SessionIds}) {}

export class User extends Schema.Class<User, {readonly brand: unique symbol}>('runtime/User')({
	id: UserId,
	name: Schema.NonEmptyString
}) {}

// `signOut` is true only for a browser signed in at Gateway; the developer and tailnet callers have nothing to end.
export class Account extends User.extend<Account>('runtime/Account')({signOut: Schema.Boolean}) {}

// What Gateway says a caller is in the app that asks. Anyone is a guest. Someone who signed in and is not approved yet waits, and may do no more than a guest. The owner approves people and says what each is in each app: nothing, a user or its admin. The owner is the admin of every app.
export type Kind = typeof Kind.Type
export const Kind = Schema.Literals(['guest', 'waiting', 'user', 'admin'])

// Who may call something, as its app declares it. Whatever is left out is the admin's alone.
export type Access = typeof Access.Type
export const Access = Schema.Literals(['guest', 'user', 'admin'])

// What only someone Gateway let in may call.
export type MemberAccess = Exclude<Access, 'guest'>

// One browser of a guest as one app sees it: made by Gateway from its cookie, another in each app, and never traced back to the cookie.
export type GuestId = typeof GuestId.Type
export const GuestId = Schema.String.check(Schema.isPattern(/^[\da-f]{32}$/u)).pipe(Schema.brand('GuestId'))

// Gateway's answer. Someone who waits, or whom the owner let into other apps only, has an account too, so an app reads `kind` first.
export class Caller extends Schema.Class<Caller, {readonly brand: unique symbol}>('runtime/Caller')({
	account: Schema.OptionFromOptionalKey(Account),
	guest: Schema.OptionFromOptionalKey(GuestId),
	kind: Kind,
	// Whether this is the one owner of every app, whose data is an app's first. An admin of one app is a person like any other, with a copy of their own.
	owner: Schema.Boolean
}) {}

// A user or the admin, as whom a call is made.
export class Member extends User.extend<Member>('runtime/Member')({kind: Schema.Literals(['user', 'admin'])}) {}

// The browser sign-in every `*.<domain>` app reads; tailnet callers need none.
export const SESSION_COOKIE = '__Secure-deslop-session'

// A session ends this many days after its last accepted request.
export const IDLE_DAYS = 30

// What every page on the domain may read of the browser's sign-in, also offline, as the session's own cookie is out of its reach. Two, as an answer on its way when someone signs out would undo one: a server says by account id who is signed in, for as long as the session would last unused, and a sign-out in any app overrules it until Gateway signs someone in. Neither opens anything at a server.
export const SIGNED_IN_COOKIE = '__Secure-deslop-signed-in'
export const SIGNED_OUT_COOKIE = '__Secure-deslop-signed-out'

export function signedInAs(cookies: Record.ReadonlyRecord<string, string>) {
	return Option.filter(
		Option.fromNullishOr(cookies[SIGNED_IN_COOKIE]),
		id => String.isNonEmpty(id) && cookies[SIGNED_OUT_COOKIE] !== '1'
	)
}

// The domain whose cookies every app beside this one reads.
export function parentDomain(origin: string) {
	return pipe(new URL(origin).hostname, String.split('.'), Array.drop(1), Array.join('.'))
}

// How both are set, which is what lets a page overwrite a server's.
export function signedCookie(origin: string) {
	return {
		domain: parentDomain(origin),
		maxAge: Duration.days(IDLE_DAYS),
		path: '/',
		sameSite: 'lax',
		secure: true
	} as const
}

// A browser's guest cookie, which Gateway makes and every app on the domain forwards. A page cannot read it.
export const GUEST_COOKIE = '__Secure-deslop-guest'
export const GUESTS_PATH = '/api/guests'
export const GuestCookie = Schema.String.check(Schema.isPattern(/^[\w-]{22}\.[\w-]{43}$/u))

// The client address the runtime derived from its proxy, replacing any value a caller sent.
export const CLIENT_HEADER = 'x-deslop-client'

// The port that client's connection to the proxy comes from, which the runtime derived like the address.
export const PORT_HEADER = 'x-deslop-port'

// Where Caddy states that port, with the protocol. Every proxy drops what a caller sends under this name, so one that arrives is Caddy's own, also while it still runs a configuration that states none.
export const STATED_PORT_HEADER = 'proxy-authorization'

// Names one open connection, set by the server: the guest it belongs to when no cookie names one.
export const CONNECTION_HEADER = 'x-deslop-connection'

// Effect appends each frame's headers to the upgrade request's; this entry marks where a client's own begin.
export const FRAME_HEADERS = 'x-deslop-frame'

// The derived address and port, the connection's name and the cookies come only from the upgrade request the proxy and `clientAddress` checked; browsers and iOS apps send the cookie there.
export function upgradeOnlyHeaders(headers: readonly [string, string][]) {
	const start = Array.findFirstIndex(headers, entry => entry[0] === FRAME_HEADERS)
	return Array.filter(
		headers,
		(entry, index) =>
			Option.exists(start, boundary => index < boundary) ||
			!Array.contains(
				[FRAME_HEADERS, CLIENT_HEADER, PORT_HEADER, CONNECTION_HEADER, 'cookie'],
				String.toLowerCase(entry[0])
			)
	)
}

export const IDENTIFY_PATH = '/api/identify'

// What a Home Screen widget sends with each request. Nobody asked for it, so it counts as a glance.
export const WIDGET_HEADER = 'x-deslop-widget'

// The Gateway-confirmed account an iPhone share belongs to; a server refuses the upload if Gateway now names someone else (such as tailnet admin fallback after an expired session).
export const SHARE_OWNER_HEADER = 'x-deslop-share-owner'

// A use is a person's own act, and a check keeps what they have open. A glance leaves a session as it was, so one nobody uses still ends.
export type IdentifyPurpose = typeof IdentifyPurpose.Type
export const IdentifyPurpose = Schema.Literals(['glance', 'use', 'verify'])

// A TCP port, as a header or a command writes it.
export const Port = Schema.String.check(Schema.isPattern(/^\d{1,5}$/u))

// What an app forwards for Gateway to name the caller.
export class IdentifyRequest extends Schema.Class<IdentifyRequest, {readonly brand: unique symbol}>(
	'runtime/IdentifyRequest'
)({
	address: Schema.OptionFromOptionalKey(Schema.NonEmptyString),
	// Which app asks, as a guest is somebody else in each.
	app: Schema.NonEmptyString,
	guest: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(GuestCookie)),
	// Where a caller on this machine connects from, for Gateway to ask whose connection that is.
	port: Schema.OptionFromOptionalKey(Port),
	purpose: IdentifyPurpose,
	session: Schema.OptionFromOptionalKey(Schema.RedactedFromValue(Schema.NonEmptyString))
}) {}

// Gateway keeps this answer open to each app on its machine: `ENDED` once it listens and after each session that ended, an empty line as a sign of life.
export const CHANGES_PATH = `${IDENTIFY_PATH}/changes`
export const ENDED = 'ended'

// Which of the asked people may still use the app that asks, answered by Gateway to the apps on its machine.
export const APPROVED_PATH = '/api/people/approved'
export const UserIds = Schema.Array(UserId)
export class PeopleAsked extends Schema.Class<PeopleAsked, {readonly brand: unique symbol}>('runtime/PeopleAsked')({
	app: Schema.NonEmptyString,
	people: UserIds
}) {}

export const DEVELOPER = User.make({id: UserId.make('github:0'), name: 'dev'})

// The app's own route, which hands the browser to Gateway and back.
export function signInUrl(next: string) {
	return `${new URL(next).origin}/auth/sign-in?${new URLSearchParams({next})}`
}

// Gateway will not answer this caller until they sign in again: a sign-in request or a refusal, never an outage or a failed request.
export function isDenied(error: AuthError) {
	return error.reason === 'SignIn' || error.reason === 'Refused'
}

export function asAuthError(message: string) {
	return Effect.mapError(cause => {
		if (Schema.is(AuthError)(cause)) return cause
		if (Predicate.isTagged(cause, 'SqlError') || HttpClient.isTransientError(cause)) {
			return AuthError.make({cause: Option.some(cause), message, reason: 'Unavailable'})
		}
		return AuthError.make({cause: Option.some(cause), message, reason: 'Invalid'})
	})
}

// Only an AuthError refuses a caller; a slow, failing or unreadable answer is an outage, which clients keep retrying.
export function outageUnlessRefused(message: string) {
	return <A, E, R>(answer: Effect.Effect<A, E, R>) =>
		Effect.mapError(answer, cause => {
			if (Schema.is(AuthError)(cause)) return cause
			return AuthError.make({cause: Option.some(cause), message, reason: 'Unavailable'})
		})
}

// An outage keeps clients retrying instead of looking like a permanent refusal.
export function failureOptions(error: AuthError) {
	return {
		Invalid: {status: 400},
		Refused: {status: 403},
		SignIn: {status: 401},
		Unavailable: {headers: {'retry-after': '5'}, status: 503}
	}[error.reason]
}

const IDENTITY_RECHECK = Duration.minutes(5)

// Ends what a caller has open once their access changed; whoever they are now is let in anew.
const accountChanged = AuthError.make({
	message: 'The account changed; reconnect the socket',
	readmit: Option.some(true),
	reason: 'Refused'
})

const outlasted = AuthError.make({message: 'Gateway did not answer for fifteen minutes', reason: 'Unavailable'})

const signInFirst = AuthError.make({message: 'Sign in first', reason: 'SignIn'})
const waiting = AuthError.make({message: 'Waiting for approval', reason: 'Refused'})
export const noAccess = AuthError.make({message: 'This account has no access', reason: 'Refused'})

// Whether the admin has yet to decide about the caller, who comes in without doing anything once approved. A page reads it off the words, which are all an HTTP refusal has.
export function isWaiting(error: AuthError) {
	return error.reason === waiting.reason && error.message === waiting.message
}

// The account of a caller who may use what asks for `access`, or why they may not.
export function admit(caller: Caller, access: MemberAccess) {
	const account = Option.getOrUndefined(caller.account)
	if (Predicate.isUndefined(account)) return Result.fail(signInFirst)
	if (caller.kind === 'waiting') return Result.fail(waiting)
	// Signing in again would change nothing for someone who may not use this app.
	if (caller.kind === 'guest') return Result.fail(noAccess)
	if (access === 'admin' && caller.kind !== 'admin') return Result.fail(noAccess)
	return Result.succeed({account, member: Member.make({id: account.id, kind: caller.kind, name: account.name})})
}

// Whether two answers name the same caller with the same rights.
export function isSame(before: Caller, now: Caller) {
	return (
		before.kind === now.kind && Option.getOrUndefined(before.account)?.id === Option.getOrUndefined(now.account)?.id
	)
}

// Fails once Gateway refuses the caller or names another account or kind, or stays unreachable until its last answer is fifteen minutes old.
// `ended` asks at once, whatever is being asked. This session may be the one that ended, so without an answer it closes within seconds.
export function recheckUser(
	current: Effect.Effect<Caller, AuthError>,
	found: Caller,
	ended: Effect.Effect<void> = Effect.never
) {
	function ask(within: Duration.Duration, unanswered: AuthError) {
		return current.pipe(
			Effect.retry({
				schedule: Schedule.upTo(Schedule.spaced('5 seconds'), {duration: '15 minutes'}),
				while: error => error.reason === 'Unavailable'
			}),
			Effect.timeoutOrElse({duration: within, orElse: () => Effect.fail(unanswered)})
		)
	}
	const heard = Effect.as(ended, ask(Duration.seconds(20), accountChanged))
	return heard.pipe(
		Effect.timeoutOrElse({
			duration: IDENTITY_RECHECK,
			orElse: () => Effect.raceFirst(heard, Effect.map(ask(Duration.minutes(10), outlasted), Effect.succeed))
		}),
		Effect.flatten,
		Effect.filterOrFail(
			next => isSame(found, next),
			() => accountChanged
		),
		Effect.forever
	)
}

// The user or admin who calls.
export class CurrentUser extends Context.Service<CurrentUser, Member>()('@deslop/runtime/shared/auth/CurrentUser') {}

// Whoever calls something guests may use: which guest, and from which networks, the narrowest first, both only ever held in memory. `isAdmin` is the one thing said of a signed-in caller.
export class CurrentGuest extends Context.Service<
	CurrentGuest,
	{readonly id: GuestId; readonly isAdmin: boolean; readonly networks: Array.NonEmptyReadonlyArray<string>}
>()('@deslop/runtime/shared/auth/CurrentGuest') {}

// Every RPC names who may call it, and the server refuses a group that leaves one unnamed.
export class RpcGuest extends RpcMiddleware.Service<RpcGuest, {provides: CurrentGuest}>()(
	'@deslop/runtime/shared/auth/RpcGuest',
	{error: AuthError}
) {}

export class RpcUser extends RpcMiddleware.Service<RpcUser, {provides: CurrentUser}>()(
	'@deslop/runtime/shared/auth/RpcUser',
	{error: AuthError}
) {}

export class RpcAdmin extends RpcMiddleware.Service<RpcAdmin, {provides: CurrentUser}>()(
	'@deslop/runtime/shared/auth/RpcAdmin',
	{error: AuthError}
) {}

// Gateway ends the session before returning a 303; an arbitrary redirect is not confirmation.
export function isSignOutConfirmed(status: number) {
	return status === 303 || (status >= 200 && status < 300)
}
