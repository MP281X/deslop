import {
	Array,
	Context,
	Effect,
	Layer,
	Metric,
	Option,
	RcMap,
	Record,
	Result,
	Schema,
	Semaphore,
	Stream,
	String
} from 'effect'

import type {Headers} from 'effect/http'
import {IpNetwork, NetAddress} from 'effect/net'
import {SqlClient} from 'effect/sql'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, AuthReason, DEVELOPER, IdentifyRequest, UserId} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'
import {counted} from '@deslop/runtime/shared/metrics'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {GitHub} from '#github/server.ts'
import type {SignedAccount} from '#identity/contract.ts'
import {People, adminIds, authorizeMember, roleOf} from '#people/server.ts'
import type {Entry} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'
import type {Profile, TailnetUserId} from '#tailnet/contract.ts'
import {Tailnet, isMachine} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

// How a check named its caller: its session, an app acting for someone, or the tailnet.
function methodOf(request: IdentifyRequest) {
	if (Option.isSome(request.session)) return 'session'
	if (Option.isSome(request.onBehalfOf)) return 'on-behalf'
	if (Option.isSome(request.address)) return 'tailnet'
	return 'none'
}

// Whether a waiting browser resolves as the person it is, or only a member does.
type Admittance = typeof Admittance.Type
const Admittance = Schema.Literals(['members', 'waiting'])

// Tailscale's address ranges.
const V4 = IpNetwork.fromStringUnsafe('100.64.0.0/10')
const V6 = IpNetwork.fromStringUnsafe('fd7a:115c:a1e0::/48')

function requireUntagged(tags: Option.Option<readonly string[]>) {
	if (Option.exists(tags, Array.isReadonlyArrayNonEmpty)) {
		return Effect.fail(
			AuthError.make({cause: Option.none(), message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})})
		)
	}
	return Effect.void
}

export class Identity extends Context.Service<
	Identity,
	{
		// Auth's own caller, from the headers the runtime derived.
		readonly caller: (
			headers: Headers.Headers,
			purpose: IdentifyPurpose,
			admit: Admittance
		) => Effect.Effect<SignedAccount, AuthError>
		// The caller an app on this machine names: its address and on-behalf claim are believed only with that proof.
		readonly resolve: (
			machine: Machine,
			request: IdentifyRequest,
			admit: Admittance
		) => Effect.Effect<SignedAccount, AuthError>
		// A browser by its session alone.
		readonly session: (secret: string, purpose: IdentifyPurpose) => Effect.Effect<SignedAccount, AuthError>
	}
>()('@deslop/auth/identity/server/Identity') {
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
			const sightings = yield* RcMap.make({lookup: (_id: TailnetUserId) => Semaphore.make(1)})
			const sighted = Effect.fnUntraced(function* (profile: Profile) {
				const user = yield* github.login(String.slice(profile.LoginName, 0, -7))
				const member = yield* people.register({id: UserId.make(`github:${user.id}`), name: user.login}, user.name, true)
				yield* people.bind(profile.ID, member.id)
				return member
			})
			const tailnet = Effect.fnUntraced(function* (profile: Profile) {
				if (String.endsWith(profile.LoginName, '@github')) {
					// GitHub is asked by login only the first time, so a login that later changes hands cannot become someone else.
					const bound = yield* people.bound(profile.ID)
					if (Option.isNone(bound)) {
						return yield* Effect.scoped(
							Effect.flatMap(RcMap.get(sightings, profile.ID), lock =>
								Semaphore.withPermit(
									lock,
									Effect.flatMap(
										people.bound(profile.ID),
										Option.match({onNone: () => sighted(profile), onSome: Effect.succeed})
									)
								)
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
					return {...DEVELOPER, fullName: Option.none(), role: 'Admin' as const, signOut: false}
				}
				const session = yield* Option.match(request.session, {
					onNone: () => Effect.succeedNone,
					onSome: secret => sessions.current(secret, request.purpose)
				})
				if (Option.isSome(session)) yield* Effect.annotateCurrentSpan('method', 'session')
				const identified = yield* Option.match(session, {
					onNone: Effect.fnUntraced(function* () {
						const address = Option.getOrUndefined(request.address)
						if (address === undefined) {
							return yield* AuthError.make({
								cause: Option.none(),
								message: 'Sign in first',
								reason: AuthReason.cases.SignIn.make({})
							})
						}
						if (isMachine(address)) {
							const caller = Option.getOrUndefined(request.onBehalfOf)
							if (caller !== undefined) {
								yield* Effect.annotateCurrentSpan('method', 'on-behalf')
								return {id: caller, signOut: false}
							}
							yield* Effect.annotateCurrentSpan('method', 'tailnet')
							const found = yield* owners.status
							yield* requireUntagged(found.Self.Tags)
							const user = Option.getOrUndefined(Record.get(found.User, found.Self.UserID))
							if (user === undefined) {
								return yield* AuthError.make({
									cause: Option.none(),
									message: 'Sign in first',
									reason: AuthReason.cases.SignIn.make({})
								})
							}
							return {id: (yield* tailnet(user)).id, signOut: false}
						}
						const ip = Option.getOrUndefined(Result.getSuccess(NetAddress.ipFromString(address)))
						if (ip === undefined || (!IpNetwork.contains(V4, ip) && !IpNetwork.contains(V6, ip))) {
							return yield* AuthError.make({
								cause: Option.none(),
								message: 'Sign in first',
								reason: AuthReason.cases.SignIn.make({})
							})
						}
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
				const outcome = yield* Effect.result(
					Option.match(row, {
						onNone: () => authorizeMember(admins, identified.id, row, entry),
						onSome: member => {
							if (admit === 'waiting' && identified.signOut) return Effect.succeed({id: member.id, name: member.name})
							return authorizeMember(admins, identified.id, row, entry)
						}
					})
				)
				yield* Effect.annotateCurrentSpan('result', Result.isSuccess(outcome) ? 'allowed' : 'refused')
				// What a session asks the apps for is counted, allowed or refused; a subscription the runtime opens again is not a request.
				if (request.purpose === 'use') {
					if (Option.isSome(session)) {
						yield* Effect.ignore(sessions.count(session.value.id, Result.isSuccess(outcome)), {
							log: 'Warn',
							message: 'A request could not be counted'
						})
					}
				}
				return {
					...(yield* Effect.fromResult(outcome)),
					admin: role === 'Admin',
					fullName: Option.flatMap(row, member => member.fullName),
					role,
					signOut: identified.signOut
				}
			}, asAuthError('Cannot identify the caller'))
			return Identity.of({
				caller: Effect.fn('Identity.caller')(function* (headers, purpose, admit) {
					const request = identifyRequestOf(headers, purpose)
					return yield* withOutcome(
						counted(checks, outcome => ({method: methodOf(request), outcome}), identify(request, admit))
					)
				}),
				resolve: Effect.fn('Identity.resolve')(function* (_machine, request, admit) {
					return yield* withOutcome(
						counted(checks, outcome => ({method: methodOf(request), outcome}), identify(request, admit))
					)
				}),
				session: Effect.fn('Identity.session')(function* (secret, purpose) {
					return yield* withOutcome(
						counted(
							checks,
							outcome => ({method: 'session', outcome}),
							identify(
								IdentifyRequest.make({
									address: Option.none(),
									onBehalfOf: Option.none(),
									purpose,
									session: Option.some(secret)
								}),
								'waiting'
							)
						)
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
