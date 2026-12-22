import {
	Array,
	Cache,
	DateTime,
	Context,
	Effect,
	Exit,
	Function,
	Layer,
	Metric,
	Option,
	Predicate,
	Record,
	Redacted,
	Result,
	Schema,
	Stream,
	String
} from 'effect'

import type {Headers} from 'effect/http'
import {SqlClient, SqlSchema} from 'effect/sql'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, AuthReason, DEVELOPER, IdentifyRequest, UserId} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose, User} from '@deslop/runtime/shared/auth'
import {SignedAccount} from '@deslop/runtime/shared/identity'
import type {Role} from '@deslop/runtime/shared/identity'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import {counted} from '@deslop/runtime/shared/metrics'
import {Recipients} from '@deslop/runtime/shared/notifications'
import type {RecipientRoles} from '@deslop/runtime/shared/notifications'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {GitHub} from '#github/server.ts'
import {People, memberAccessFields, adminIds, authorizeMember, roleOf} from '#people/server.ts'
import type {Entry} from '#people/server.ts'
import {Sessions, cutoff} from '#sessions/server.ts'
import type {Profile, TailnetUserId} from '#tailnet/contract.ts'
import {Tailnet, isMachine, isTailnetAddress} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

// A person's role as a notification device's owner: only an admitted one hears anything.
const RECIPIENT_ROLE = {Admin: 'admin', Member: 'member', Waiting: 'denied'} as const satisfies Record<
	Role,
	RecipientRoles[number]
>

// How a check named its caller: its session, an app acting for someone, or the tailnet.
function methodOf(request: IdentifyRequest) {
	if (Option.isSome(request.session)) return 'session'
	if (Option.isSome(request.onBehalfOf)) return 'on-behalf'
	if (Option.isSome(request.address)) return 'tailnet'
	return 'none'
}

// Whether a waiting browser resolves as the person it is, or only a member does.
export type Admittance = typeof Admittance.Type
export const Admittance = Schema.Literals(['members', 'waiting'])

const signInFirst = AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})})

function requireUntagged(tags: Option.Option<readonly string[]>) {
	if (Option.exists(tags, Array.isReadonlyArrayNonEmpty)) return Effect.fail(signInFirst)
	return Effect.void
}

export class Identity extends Context.Service<
	Identity,
	{
		// Gateway's own caller, from the headers the runtime derived.
		readonly caller: (
			headers: Headers.Headers,
			purpose: IdentifyPurpose,
			admit: Admittance
		) => Effect.Effect<SignedAccount, AuthError>
		// Fails as soon as the session a subscription came in on ends, unless its device still lets the same person in.
		readonly ended: (headers: Headers.Headers, found: User) => Stream.Stream<never, AuthError>
		// The caller an app on this machine names: its address and on-behalf claim are believed only with that proof.
		readonly resolve: (
			machine: Machine,
			request: IdentifyRequest,
			admit: Admittance
		) => Effect.Effect<SignedAccount, AuthError>
		// A browser by its session alone.
		readonly session: (secret: Redacted.Redacted, purpose: IdentifyPurpose) => Effect.Effect<SignedAccount, AuthError>
	}
>()('@deslop/gateway/identity/server/Identity') {
	static readonly layer = Layer.effect(
		Identity,
		Effect.gen(function* () {
			const people = yield* People
			const sessions = yield* Sessions
			const github = yield* GitHub
			const local = Option.isNone((yield* Origins).domain)
			const admins = yield* adminIds
			const owners = yield* Tailnet
			// A tailnet user's first sightings resolve one at a time, so requests that arrive together for it ask GitHub once and are all the account that was bound; another user's never wait for it.
			const sightings = yield* keyedLock<TailnetUserId>()
			// An unresolved login must not spend the GitHub quota on every reconnect. Only bindings persist.
			const logins = yield* Cache.makeWith(github.login, {
				capacity: 128,
				timeToLive: Exit.match({onFailure: Function.constant('1 minute'), onSuccess: Function.constant(0)})
			})
			const sighted = Effect.fnUntraced(function* (profile: Profile) {
				const user = yield* Cache.get(logins, String.slice(profile.LoginName, 0, -7))
				const member = yield* people.register({id: UserId.make(`github:${user.id}`), name: user.login}, user.name, true)
				yield* people.bind(profile.ID, member.id)
				return member
			})
			const tailnet = Effect.fnUntraced(function* (profile: Profile) {
				if (String.endsWith(profile.LoginName, '@github')) {
					// GitHub is asked by login only the first time, so a login that later changes hands cannot become someone else.
					const bound = yield* people.bound(profile.ID)
					if (Option.isNone(bound)) {
						return yield* sightings(
							profile.ID,
							Effect.flatMap(
								people.bound(profile.ID),
								Option.match({onNone: () => sighted(profile), onSome: Effect.succeed})
							)
						)
					}
					return bound.value
				}
				return yield* people.register(
					{
						id: UserId.make(`tailnet:${profile.LoginName}`),
						name: String.isNonEmpty(profile.DisplayName) ? profile.DisplayName : profile.LoginName
					},
					Option.none(),
					true
				)
			})

			const checks = Metric.counter('auth.checks', {description: 'Caller checks by method and result'})
			const identify = Effect.fnUntraced(function* (request: IdentifyRequest, admit: Admittance) {
				if (local) {
					yield* Effect.annotateCurrentSpan({method: 'developer', result: 'allowed'})
					return SignedAccount.make({
						admin: DEVELOPER.admin,
						fullName: Option.none(),
						id: DEVELOPER.id,
						name: DEVELOPER.name,
						role: 'Admin',
						signOut: false
					})
				}
				const session = yield* Option.match(request.session, {
					onNone: () => Effect.succeedNone,
					onSome: secret => sessions.current(Redacted.value(secret), request.purpose)
				})
				if (Option.isSome(session)) yield* Effect.annotateCurrentSpan('method', 'session')
				const identified = yield* Option.match(session, {
					onNone: Effect.fnUntraced(function* () {
						const address = Option.getOrUndefined(request.address)
						if (Predicate.isUndefined(address)) return yield* signInFirst
						if (isMachine(address)) {
							const caller = Option.getOrUndefined(request.onBehalfOf)
							if (Predicate.isNotUndefined(caller)) {
								yield* Effect.annotateCurrentSpan('method', 'on-behalf')
								return {id: caller, signOut: false}
							}
							yield* Effect.annotateCurrentSpan('method', 'tailnet')
							const found = yield* owners.status
							yield* requireUntagged(found.Self.Tags)
							const user = Option.getOrUndefined(Record.get(found.User, found.Self.UserID))
							if (Predicate.isUndefined(user)) return yield* signInFirst
							return {id: (yield* tailnet(user)).id, signOut: false}
						}
						if (!isTailnetAddress(address)) return yield* signInFirst
						const found = yield* owners.whois(address)
						yield* requireUntagged(found.Node.Tags)
						yield* Effect.annotateCurrentSpan('method', 'tailnet')
						return {id: (yield* tailnet(found.UserProfile)).id, signOut: false}
					}),
					onSome: row => Effect.succeed({id: row.userId, signOut: true})
				})
				const row = yield* people.find(identified.id)
				// Only a session is a browser; the tailnet and an app acting for someone bring no browser approval to check.
				const entry: Entry = identified.signOut ? 'browser' : 'tailnet'
				const role = roleOf(admins, identified.id, row, entry)
				// A waiting browser resolves as the person it is, whatever an admin has answered.
				const outcome = yield* Effect.result(
					Option.isSome(row) && admit === 'waiting' && identified.signOut
						? Effect.succeed({id: row.value.id, name: row.value.name})
						: authorizeMember(admins, identified.id, row, entry)
				)
				yield* Effect.annotateCurrentSpan('result', Result.isSuccess(outcome) ? 'allowed' : 'refused')
				// What a session asks the apps for is counted, allowed or refused; a subscription the runtime opens again is not a request.
				if (request.purpose === 'use' && Option.isSome(session)) {
					yield* sessions.count(session.value.id, Result.isSuccess(outcome))
				}
				const person = yield* Effect.fromResult(outcome)
				return SignedAccount.make({
					admin: role === 'Admin',
					fullName: Option.flatMap(row, member => member.fullName),
					id: person.id,
					name: person.name,
					role,
					signOut: identified.signOut
				})
			}, asAuthError('Cannot identify the caller'))
			// Every check is counted by how it named its caller and how it ended.
			function checked(request: IdentifyRequest, admit: Admittance) {
				return withOutcome(counted(checks, outcome => ({method: methodOf(request), outcome}), identify(request, admit)))
			}
			return Identity.of({
				caller: Effect.fn('Identity.caller')(function* (headers, purpose, admit) {
					return yield* checked(identifyRequestOf(headers, purpose), admit)
				}),
				ended: (headers, found) => {
					const request = identifyRequestOf(headers, 'verify')
					return Option.match(request.session, {
						onNone: () => Stream.empty,
						onSome: secret =>
							sessions.ended(Redacted.value(secret)).pipe(
								Stream.mapEffect(() =>
									checked(request, 'members').pipe(
										Effect.filterOrFail(
											next => next.id === found.id && (next.role === 'Admin') === found.admin,
											() => signInFirst
										),
										Effect.withSpan('Identity.ended', {root: true})
									)
								),
								Stream.drain
							)
					})
				},
				resolve: Effect.fn('Identity.resolve')(function* (_machine, request, admit) {
					return yield* checked(request, admit)
				}),
				session: Effect.fn('Identity.session')(function* (secret, purpose) {
					return yield* checked(
						IdentifyRequest.make({
							address: Option.none(),
							onBehalfOf: Option.none(),
							purpose,
							session: Option.some(secret)
						}),
						'waiting'
					)
				})
			})
		})
	)
}

export const watchIdentity = Effect.gen(function* () {
	const identity = yield* Identity
	const sql = yield* SqlClient.SqlClient
	return (headers: Headers.Headers) =>
		Stream.buffer(sql.reactive(['people', 'sessions'], identity.caller(headers, 'verify', 'waiting')), {
			capacity: 1,
			strategy: 'sliding'
		})
})

// A background check never touches a cookie's last-seen time. Preserve input order, including two phones for one person. A device's role is the one Identity gives its owner by the way it registered: a session is a browser, none the tailnet.
export const recipientRoles = Effect.fn('Identity.recipients')(function* (_machine: Machine, recipients: Recipients) {
	const sql = yield* SqlClient.SqlClient
	const admins = yield* adminIds
	const since = cutoff(yield* DateTime.now)
	return Array.map(
		yield* SqlSchema.findAll({
			Request: Schema.fromJsonString(Recipients),
			Result: Schema.Struct({
				browser: Schema.BooleanFromBit,
				known: Schema.BooleanFromBit,
				owner: UserId,
				...memberAccessFields,
				valid: Schema.BooleanFromBit
			}),
			execute: input => sql`WITH requested AS (
			SELECT key, value ->> 'owner' AS owner, value ->> 'session' AS session FROM json_each(${input})
		)
		SELECT owner, session IS NOT NULL AS browser, iif(session IS NULL, m.tailnet IS 1, s.id IS NOT NULL) AS valid,
			m.id IS NOT NULL AS known, m.status AS status, m.tailnet IS 1 AS tailnet
		FROM requested LEFT JOIN members m ON m.id = owner
		LEFT JOIN cookie_sessions s ON s.id = session AND s.userId = owner AND s.lastSeenAt > ${since}
		ORDER BY key`
		})(recipients),
		row => {
			if (!row.valid) return 'denied' as const
			return RECIPIENT_ROLE[
				roleOf(
					admins,
					row.owner,
					Option.liftPredicate(row, found => found.known),
					row.browser ? 'browser' : 'tailnet'
				)
			]
		}
	)
}, asAuthError('Could not verify notification recipients'))
