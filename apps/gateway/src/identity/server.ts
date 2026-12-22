import {
	Array,
	Context,
	Effect,
	Function,
	HashSet,
	Layer,
	Metric,
	Option,
	Predicate,
	Record,
	Redacted,
	String,
	pipe
} from 'effect'

import type {Headers} from 'effect/http'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, AuthReason, DEVELOPER} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose, IdentifyRequest} from '@deslop/runtime/shared/auth'
import {counted} from '@deslop/runtime/shared/metrics'
import type {RecipientRoles, Recipients} from '@deslop/runtime/shared/notifications'
import {Account} from '@deslop/runtime/shared/schema'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {noAccess, ownerId} from '#github/server.ts'
import {Sessions} from '#sessions/server.ts'
import {Profile, isOwn, isTrusted} from '#tailnet/contract.ts'
import {Tailnet, isMachine, isTailnetAddress} from '#tailnet/server.ts'
import type {Machine} from '#tailnet/server.ts'

// How a check named its caller: its session or its address.
function methodOf(request: IdentifyRequest) {
	if (Option.isSome(request.session)) return 'session'
	if (Option.isSome(request.address)) return 'tailnet'
	return 'none'
}

const signInFirst = AuthError.make({message: 'Sign in first', reason: AuthReason.cases.SignIn.make({})})

// Names the owner or refuses: nobody else ever comes back from here.
export class Identity extends Context.Service<
	Identity,
	{
		// Gateway's own caller, from the headers the runtime derived.
		readonly caller: (headers: Headers.Headers, purpose: IdentifyPurpose) => Effect.Effect<Account, AuthError>
		// Whether each phone still belongs to the owner, in the order asked: one that registered with a session only while that lasts.
		readonly recipients: (machine: Machine, phones: Recipients) => Effect.Effect<RecipientRoles, AuthError>
		// The caller an app on this machine names: its address is believed only with that proof.
		readonly resolve: (machine: Machine, request: IdentifyRequest) => Effect.Effect<Account, AuthError>
	}
>()('@deslop/gateway/identity/server/Identity') {
	static readonly layer = Layer.effect(
		Identity,
		Effect.gen(function* () {
			const sessions = yield* Sessions
			const tailnet = yield* Tailnet
			const local = Option.isNone((yield* Origins).domain)
			const owner = yield* ownerId
			const checks = Metric.counter('auth.checks', {description: 'Caller checks by method and result'})

			// The name of whoever asks from this machine or from another device of its owner. Without Tailscale this machine is still itself, so the apps on it keep calling; no other device can be told apart then.
			const device = Effect.fnUntraced(function* (address: string) {
				if (isMachine(address)) {
					const status = Option.getOrUndefined(yield* Effect.option(tailnet.status))
					if (Predicate.isUndefined(status)) return Option.some<string>(owner)
					return pipe(
						status.Self,
						Option.liftPredicate(isTrusted),
						Option.flatMap(self => Record.get(status.User, self.UserID)),
						Option.map(found => Profile.nameOf(found))
					)
				}
				if (!isTailnetAddress(address)) return Option.none()
				const status = yield* tailnet.status
				const found = yield* tailnet.whois(address)
				return isOwn(status.Self, found) ? Option.some(Profile.nameOf(found.UserProfile)) : Option.none()
			})
			const identify = Effect.fnUntraced(function* (request: IdentifyRequest) {
				if (local) {
					yield* Effect.annotateCurrentSpan({method: 'developer', result: 'allowed'})
					return Account.make({id: DEVELOPER.id, name: DEVELOPER.name, signOut: false})
				}
				yield* Effect.annotateCurrentSpan({method: methodOf(request), result: 'refused'})
				const session = Option.getOrUndefined(
					yield* Option.match(request.session, {
						onNone: () => Effect.succeedNone,
						onSome: secret => sessions.current(Redacted.value(secret), request.purpose)
					})
				)
				if (Predicate.isNotUndefined(session)) {
					// A session from before another account was refused still names it.
					if (session.userId !== owner) return yield* noAccess
					yield* Effect.annotateCurrentSpan('result', 'allowed')
					return Account.make({id: owner, name: String.isNonEmpty(session.name) ? session.name : owner, signOut: true})
				}
				const address = Option.getOrUndefined(request.address)
				if (Predicate.isUndefined(address)) return yield* signInFirst
				const name = Option.getOrUndefined(yield* device(address))
				if (Predicate.isUndefined(name)) return yield* signInFirst
				yield* Effect.annotateCurrentSpan({method: 'tailnet', result: 'allowed'})
				return Account.make({id: owner, name, signOut: false})
			}, asAuthError('Cannot identify the caller'))
			// Every check is counted by how it named its caller and how it ended.
			function checked(request: IdentifyRequest) {
				return withOutcome(counted(checks, outcome => ({method: methodOf(request), outcome}), identify(request)))
			}
			return Identity.of({
				caller: Effect.fn('Identity.caller')((headers, purpose) => checked(identifyRequestOf(headers, purpose))),
				recipients: Effect.fn('Identity.recipients')(function* (machine, phones) {
					const live = HashSet.fromIterable(
						yield* sessions.active(
							machine,
							Array.flatMap(phones, phone => Option.toArray(phone.session))
						)
					)
					return Array.map(phones, phone =>
						phone.owner === owner &&
						Option.match(phone.session, {onNone: Function.constTrue, onSome: id => HashSet.has(live, id)})
							? 'admin'
							: 'denied'
					)
				}),
				resolve: Effect.fn('Identity.resolve')((_machine, request) => checked(request))
			})
		})
	)
}
