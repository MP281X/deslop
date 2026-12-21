import {Array, Cause, Context, Effect, Layer, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {Range} from '@deslop/components/range'
import {blockingFailure, liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {SignedAccount, Account, AdmitParams, ListedPerson, ListedSession} from '@deslop/runtime/shared/identity'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {AiProvider, AiKeyEntry, AiSetKey} from '#ai-proxy/contract.ts'
import {SPEND_RANGE} from '#usage/contract.ts'

export type GatewayReadFailure = typeof GatewayReadFailure.Type
export const GatewayReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Reader = typeof Reader.Type
export const Reader = Schema.Literals(['account', 'devices', 'keys', 'people', 'requests', 'sessions', 'usage'])

export type GatewaySection = typeof GatewaySection.Type
export const GatewaySection = Schema.Literal('usage')

export type GatewayRoute = typeof GatewayRoute.Type
export const GatewayRoute = Route.union({
	Home: Route.make('/', {
		search: {
			error: Schema.OptionFromOptional(Schema.String),

			next: Schema.OptionFromOptional(Schema.String),
			// The person whose row is open in place, on People or the overview.
			person: Schema.OptionFromOptional(UserId),

			// The span the spend reads over; thirty days when none is chosen.
			range: Schema.OptionFromOptional(Range),
			// The browser session whose row is open in place.
			session: Schema.OptionFromOptional(SessionId)
		}
	}),
	NotFound: Route.make('/*')
})

export const isHome = GatewayRoute.isAnyOf(['Home'])

export const REQUEST_WINDOW = '24h' satisfies TimeFrame

// The spend's span on the route: chosen, else thirty days.
export function rangeOf(route: GatewayRoute) {
	return isHome(route) ? Option.getOrElse(route.search.range, () => SPEND_RANGE) : SPEND_RANGE
}

// The home is one level and another page a second: rows open in place, so nothing stands over a list.
function routeDepth(route: GatewayRoute) {
	if (!isHome(route)) return Option.none<number>()
	return Option.some(0)
}

// Returning to a list goes back in history when that list is the page before it; the landing list and the list it returns to are the same page.
export const navigation = workspaceNavigation(
	GatewayRoute,
	routeDepth,
	(previous, target) =>
		GatewayRoute.print(previous) === GatewayRoute.print(target) ||
		(Option.contains(routeDepth(previous), 0) && Option.contains(routeDepth(target), 0))
)

// What a read shows: nothing while it holds a refusal, or an outage with nothing kept.
export function readValue<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (Option.isSome(blockingFailure(result))) return Option.none<A>()
	return AsyncResult.value(result)
}

class SavedDirectory extends Schema.Class<SavedDirectory, {readonly brand: unique symbol}>('gateway/SavedDirectory')({
	keys: Schema.OptionFromOptionalKey(Schema.Array(AiKeyEntry)),
	people: Schema.OptionFromOptionalKey(Schema.Array(ListedPerson)),
	sessions: Schema.OptionFromOptionalKey(Schema.Array(ListedSession)),
	viewer: Account
}) {}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Gateway/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const account = liveAtom(shell, Client, 'people.account')
	const deviceAtoms = Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'tailnet.devices'))
	const peopleAtoms = Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'people.watch'))
	const sessionAtoms = Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'sessions.watch'))
	const keyAtoms = Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'ai-proxy.key'))
	// Keep only display data. Pending approvals, activity history and unpublished credentials stay out of storage.
	const saved = yield* deviceView(shell, SavedDirectory, GatewayRoute, (read, route, previous) => {
		if (!isHome(route)) return Option.none()
		const viewer = Option.getOrUndefined(read(account))
		if (Predicate.isUndefined(viewer) || viewer.role === 'Waiting') return Option.none()
		const kept = Option.filter(previous, copy => copy.viewer.id === viewer.id && copy.viewer.role === viewer.role)
		return Option.some(
			SavedDirectory.make({
				keys: Option.orElse(read(keyAtoms(viewer.id)), () => Option.flatMap(kept, Struct.get('keys'))),
				people:
					viewer.role === 'Admin'
						? pipe(
								read(peopleAtoms(viewer.id)),
								Option.map(Array.filter(person => person.role !== 'Waiting')),
								Option.orElse(() => Option.flatMap(kept, Struct.get('people')))
							)
						: Option.none(),
				sessions: Option.orElse(read(sessionAtoms(viewer.id)), () => Option.flatMap(kept, Struct.get('sessions'))),
				viewer: SignedAccount.account(viewer)
			})
		)
	})
	return {
		account: saved.read(account, (copy, signOut) => Option.some(SignedAccount.of(copy.viewer, {signOut}))),
		admit: Effect.fnUntraced(function* (args: AdmitParams) {
			// A write uses one client snapshot, so rebuilding the RPC runtime cannot send it again.
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('people.admit', args))
		}),
		devices: deviceAtoms,
		endSession: Effect.fnUntraced(function* (id: SessionId) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('sessions.end', {id}))
		}),
		keys: Atom.family((viewer: UserId) =>
			saved.read(keyAtoms(viewer), copy => (copy.viewer.id === viewer ? copy.keys : Option.none()), 'afterAdmission')
		),
		others: Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'sessions.others')),
		// The saved directory draws before Gateway answers; answering a request still waits for a live admin and list.
		people: Atom.family((viewer: UserId) =>
			saved.read(
				peopleAtoms(viewer),
				copy => (copy.viewer.id === viewer && copy.viewer.role === 'Admin' ? copy.people : Option.none()),
				'afterAdmission'
			)
		),
		remove: Effect.fnUntraced(function* (id: UserId) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('people.remove', {id}))
		}),
		removeKey: Effect.fnUntraced(function* (provider: AiProvider) {
			yield* writeOutcome(
				Context.get(yield* shell.writeContext(Client.runtime), Client)('ai-proxy.removeKey', {provider})
			)
		}),
		replaceKey: Effect.fnUntraced(function* (input: AiSetKey) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('ai-proxy.setKey', input))
		}),
		requests: Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'sessions.requests', {range: REQUEST_WINDOW})),
		revoke: Effect.fnUntraced(function* (input: {readonly id: SessionId; readonly person: UserId}) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('sessions.revoke', input))
		}),
		sessions: Atom.family((viewer: UserId) =>
			saved.read(
				sessionAtoms(viewer),
				copy => (copy.viewer.id === viewer ? copy.sessions : Option.none()),
				'afterAdmission'
			)
		),
		// Once sign-out settles, a sealed host cannot read its own account to show the sign-in screen.
		signedOut: Atom.readable(get => get(shell.blocked) && Option.isSome(get(shell.outcome))),
		// The spend over the chosen span, everyone's for an admin, read live while Gateway is open; no copy is kept.
		usage: Atom.family((range: Range) =>
			Atom.family((_viewer: string) => liveAtom(shell, Client, 'ai-metering.usage', range))
		)
	}
})

export class GatewayReads extends Context.Service<GatewayReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/gateway/reads/GatewayReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
}

export type GatewayWriteFailure = typeof GatewayWriteFailure.Type
export const GatewayWriteFailure = Schema.Union([AuthError, WriteError, Schema.declare(Cause.isNoSuchElementError)])

export class Admit extends Command.Service<Admit>()('Gateway/Admit', {
	args: {...AdmitParams.fields},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* GatewayReads
			return args => reads.admit(AdmitParams.make(args))
		})
	)
}

export class Remove extends Command.Service<Remove>()('Gateway/Remove', {
	args: {id: UserId},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* GatewayReads
			return args => reads.remove(args.id)
		})
	)
}

export class EndSession extends Command.Service<EndSession>()('Gateway/EndSession', {
	args: {id: SessionId},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* GatewayReads
			return args => reads.endSession(args.id)
		})
	)
}

export class Revoke extends Command.Service<Revoke>()('Gateway/Revoke', {
	args: {id: SessionId, person: UserId},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(Effect.map(GatewayReads, reads => reads.revoke))
}
export class RemoveKey extends Command.Service<RemoveKey>()('Gateway/RemoveKey', {
	args: {provider: AiProvider},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(Effect.map(GatewayReads, reads => args => reads.removeKey(args.provider)))
}
export class ReplaceKey extends Command.Service<ReplaceKey>()('Gateway/ReplaceKey', {
	args: {...AiSetKey.fields},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* GatewayReads
			return args => reads.replaceKey(AiSetKey.make(args))
		})
	)
}

// The page leaves for GitHub and the iPhone app opens the system browser sheet.
export class StartSignIn extends Command.Service<StartSignIn>()('Gateway/StartSignIn', {
	args: {next: Schema.OptionFromOptional(Schema.String)},
	error: AuthError
}) {}

// Once signed in, the page goes where the app that sent it here asked.
export class ReturnTo extends Command.Service<ReturnTo>()('Gateway/ReturnTo', {args: {next: Schema.String}}) {}

// Gateway reads and one-shot commands.
export const layerGateway = Admit.layer.pipe(
	Layer.merge(Remove.layer),
	Layer.merge(EndSession.layer),
	Layer.merge(ReplaceKey.layer),
	Layer.merge(RemoveKey.layer),
	Layer.merge(Revoke.layer),
	Layer.provideMerge(GatewayReads.layer)
)
