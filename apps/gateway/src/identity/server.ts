import {Context, Effect, Function, Layer, Option, Predicate, Record, Redacted, String, Struct, pipe} from 'effect'

import type {Headers} from 'effect/http'

import {LOCAL, identifyRequestOf} from '@deslop/runtime/server/callers'
import {isMachine} from '@deslop/runtime/server/machine'
import {Origins} from '@deslop/runtime/server/origins'
import {Account, Caller, asAuthError, isDenied} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose, IdentifyRequest, Kind} from '@deslop/runtime/shared/auth'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {ownerId} from '#github/server.ts'
import {Guests} from '#guests/server.ts'
import {Machine} from '#machine/server.ts'
import type {AppCall} from '#machine/server.ts'
import {Sessions} from '#sessions/server.ts'
import {Profile, isOwn, isTrusted} from '#tailnet/contract.ts'
import {Tailnet, isTailnetAddress} from '#tailnet/server.ts'

// Somebody who is more than a guest, or asks to be.
type Holder = {readonly account: Account; readonly kind: Exclude<Kind, 'guest'>}

// How a check named its caller: its session, its address or the port it holds on this machine.
function methodOf(request: IdentifyRequest) {
	if (Option.isSome(request.session)) return 'session'
	if (Option.isSome(request.port)) return 'machine'
	if (Option.isSome(request.address)) return 'tailnet'
	return 'none'
}

// Says who calls: the admin, by a session or a device of theirs, someone who signed in, as the admin decided about them, or else a guest. Only what names somebody makes a caller more than that.
export class Identity extends Context.Service<Identity>()('@deslop/gateway/identity/server/Identity', {
	make: Effect.gen(function* () {
		const guests = yield* Guests
		const machine = yield* Machine
		const sessions = yield* Sessions
		const tailnet = yield* Tailnet
		const local = Option.isNone((yield* Origins).domain)
		const owner = yield* ownerId

		// The name of this machine's owner. Without Tailscale it is still itself, so the apps on it keep calling.
		const itself = Effect.map(
			Effect.option(tailnet.status),
			Option.match({
				onNone: () => Option.some<string>(owner),
				onSome: status =>
					pipe(
						status.Self,
						Option.liftPredicate(isTrusted),
						Option.flatMap(self => Record.get(status.User, self.UserID)),
						Option.map(found => Profile.nameOf(found))
					)
			})
		)
		// The name of whoever asks from this machine, as the admin at work on it, or from another device of its owner, which without Tailscale cannot be told apart.
		const device = Effect.fnUntraced(
			function* (address: string, request: IdentifyRequest) {
				if (isMachine(address)) return yield* (yield* machine.isAdmin(request)) ? itself : Effect.succeedNone
				if (!isTailnetAddress(address)) return Option.none()
				const status = yield* tailnet.status
				const found = yield* tailnet.whois(address)
				return isOwn(status.Self, found) ? Option.some(Profile.nameOf(found.UserProfile)) : Option.none()
				// Tailscale knows no such device.
			},
			Effect.catchIf(isDenied, () => Effect.succeedNone)
		)
		function asAdmin(name: string) {
			return {account: Account.make({id: owner, name, signOut: false}), kind: 'admin'} satisfies Holder
		}
		// Whoever holds a session: the admin, or who the admin says they are. Somebody refused or removed is nobody. Without one, a device of the admin's own.
		const accountOf = Effect.fnUntraced(function* (request: IdentifyRequest) {
			const session = Option.getOrUndefined(
				yield* Option.match(request.session, {
					onNone: () => Effect.succeedNone,
					onSome: secret => sessions.current(Redacted.value(secret), request.purpose)
				})
			)
			if (Predicate.isNotUndefined(session)) {
				const name = String.isNonEmpty(session.name) ? session.name : session.userId
				const account = Account.make({id: session.userId, name, signOut: true})
				if (session.userId === owner) return Option.some<Holder>({account, kind: 'admin'})
				return pipe(
					session.standing,
					Option.filter(standing => standing !== 'refused'),
					Option.map(kind => ({account, kind}) satisfies Holder)
				)
			}
			return pipe(
				yield* Effect.transposeOption(Option.map(request.address, address => device(address, request))),
				Option.flatten,
				Option.map(asAdmin)
			)
		})
		const identify = Effect.fnUntraced(function* (request: IdentifyRequest, options: {readonly isApp: boolean}) {
			if (local) {
				yield* Effect.annotateCurrentSpan({kind: 'admin', method: 'developer'})
				return LOCAL
			}
			yield* Effect.annotateCurrentSpan({method: options.isApp ? 'app' : methodOf(request)})
			const holder = yield* options.isApp ? Effect.map(itself, Option.map(asAdmin)) : accountOf(request)
			const kind = Option.match(holder, {onNone: Function.constant('guest' as const), onSome: Struct.get('kind')})
			yield* Effect.annotateCurrentSpan({kind})
			return Caller.make({
				account: Option.map(holder, Struct.get('account')),
				guest: Option.flatten(
					yield* Effect.transposeOption(
						Option.map(request.guest, cookie => guests.idOf(request.app, Redacted.value(cookie)))
					)
				),
				kind
			})
		}, asAuthError('Cannot identify the caller'))
		return {
			// Gateway's own caller, from the headers the runtime derived. An app that calls in its own name is the admin's.
			caller: Effect.fn('Identity.caller')((headers: Headers.Headers, purpose: IdentifyPurpose) =>
				withOutcome(identify(identifyRequestOf('gateway', headers, purpose), {isApp: machine.isApp(headers)}))
			),
			// The caller an app on this machine names: its address is believed only with that proof.
			resolve: Effect.fn('Identity.resolve')((_app: AppCall, request: IdentifyRequest) =>
				withOutcome(identify(request, {isApp: false}))
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
