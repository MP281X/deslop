import {
	Array,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	Match,
	Option,
	Predicate,
	Random,
	Schema,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {DeleteFailure, UNDO_SHOWN} from '@deslop/components/undo'
import {blockingFailure, liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import type {SessionId} from '@deslop/runtime/shared/auth'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
import {
	SignedAccount,
	Account,
	AdmitParams,
	ListedPerson,
	ListedSession,
	RevokeId,
	Role
} from '@deslop/runtime/shared/identity'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {AiKeyEntry, AiSetKey} from '#ai-proxy/contract.ts'
import type {KeyUndo} from '#ai-proxy/contract.ts'
import {RequestTime} from '#people/contract.ts'
import {Revocable} from '#revokes/shared.ts'
import {SPEND_RANGE, SpendRange} from '#usage/contract.ts'

export type GatewayReadFailure = typeof GatewayReadFailure.Type
export const GatewayReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Reader = typeof Reader.Type
export const Reader = Schema.Literals(['account', 'devices', 'keys', 'people', 'sessions', 'usage'])

export type GatewayRoute = typeof GatewayRoute.Type
export const GatewayRoute = Route.union({
	Home: Route.make('/', {
		search: {
			error: Schema.OptionFromOptional(Schema.String),

			next: Schema.OptionFromOptional(Schema.String),
			// The person an admin opened; everyone when none is.
			person: Schema.OptionFromOptional(UserId),

			// The span the spend reads over; thirty days when none is chosen, or a link names one no longer offered.
			range: Schema.OptionFromOptional(SpendRange).pipe(Schema.catchDecoding(() => Effect.succeedSome(Option.none()))),
			// The sign-in request a link opened on, brought into view; opening it answers nothing.
			request: Schema.OptionFromOptional(UserId),
			// When that request was made, so a link to one already answered never leads to a newer one.
			requested: Schema.OptionFromOptional(RequestTime).pipe(
				Schema.catchDecoding(() => Effect.succeedSome(Option.none()))
			)
		}
	}),
	NotFound: Route.make('/*')
})

export const isHome = GatewayRoute.isAnyOf(['Home'])

// The spend's span on the route: chosen, else thirty days.
export function rangeOf(route: GatewayRoute) {
	return isHome(route) ? Option.getOrElse(route.search.range, () => SPEND_RANGE) : SPEND_RANGE
}

// The home is one level and another page a second: a person opens in place of everyone.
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

// Whose spend is read over which span, and as whom: another person or role never sees what was read for the last.
export class UsageAsked extends Schema.Class<UsageAsked, {readonly brand: unique symbol}>('gateway/UsageAsked')({
	person: Schema.OptionFromOptional(UserId),
	range: SpendRange,
	role: Role,
	viewer: UserId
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
		endSession: Effect.fnUntraced(function* (input: {readonly id: SessionId; readonly revoke: RevokeId}) {
			yield* writeOutcome(
				Context.get(yield* shell.writeContext(Client.runtime), Client)('sessions.end', {
					id: input.id,
					revoke: Option.some(input.revoke)
				})
			)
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
		remove: Effect.fnUntraced(function* (input: {readonly id: UserId; readonly since: ListedPerson['since']}) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('people.remove', input))
		}),
		removeKey: Effect.fnUntraced(function* (key: KeyUndo) {
			yield* writeOutcome(
				Context.get(yield* shell.writeContext(Client.runtime), Client)('ai-proxy.removeKey', {
					id: Option.some(key.id),
					provider: key.provider,
					revoke: Option.some(key.revoke)
				})
			)
		}),
		replaceKey: Effect.fnUntraced(function* (input: AiSetKey) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('ai-proxy.setKey', input))
		}),
		restore: Effect.fnUntraced(function* (input: SessionUndo) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('sessions.restore', input))
		}),
		restoreKey: Effect.fnUntraced(function* (key: KeyUndo) {
			yield* writeOutcome(Context.get(yield* shell.writeContext(Client.runtime), Client)('ai-proxy.restoreKey', key))
		}),
		revoke: Effect.fnUntraced(function* (input: SessionUndo) {
			yield* writeOutcome(
				Context.get(yield* shell.writeContext(Client.runtime), Client)('sessions.revoke', {
					id: input.id,
					person: input.person,
					revoke: Option.some(input.revoke)
				})
			)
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
		// The spend over the chosen span, one person's or everyone's for an admin, read live while it is on screen; no copy is kept.
		usage: Atom.family((asked: UsageAsked) =>
			liveAtom(shell, Client, 'ai-metering.usage', Struct.pick(asked, ['person', 'range']))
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

// A revoke or its Undo that takes longer than Undo is offered says it could not be confirmed: well within the time the server keeps what was revoked, so an Undo that waited for its revoke still finds it.
const confirmed = Effect.timeoutOrElse({
	duration: UNDO_SHOWN,
	orElse: () =>
		WriteError.make({
			cause: 'timeout',
			message: 'Gateway did not answer, so the change may or may not have been made.',
			outcome: 'uncertain'
		})
})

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
	args: {id: UserId, since: ListedPerson.fields.since},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* GatewayReads
			return args => reads.remove(args)
		})
	)
}

// Why a revoke or its Undo failed, in words and for what the screen does next.
export class RevokeFailure extends Schema.Class<RevokeFailure, {readonly brand: unique symbol}>(
	'Gateway/RevokeFailure'
)({kind: DeleteFailure, text: Schema.String}) {}

// The session a revoke ended, and that very revoke.
export type SessionUndo = {readonly id: SessionId; readonly person: UserId; readonly revoke: RevokeId}

// What a revoke and its Undo ask of Gateway: for a key, one's own browser, and someone else's.
export type RevokeCalls = {
	readonly endSession: (session: SessionUndo) => Effect.Effect<void, GatewayWriteFailure>
	readonly removeKey: (key: KeyUndo) => Effect.Effect<void, GatewayWriteFailure>
	readonly restore: (session: SessionUndo) => Effect.Effect<void, GatewayWriteFailure>
	readonly restoreKey: (key: KeyUndo) => Effect.Effect<void, GatewayWriteFailure>
	readonly revoke: (session: SessionUndo) => Effect.Effect<void, GatewayWriteFailure>
}

const revokeArgs = {attempt: Schema.Int, own: Schema.Boolean, row: Revocable, undo: Schema.Boolean}

// Takes a key or a browser session away at once, or with `undo` brings it back, and answers with what went wrong, if anything. One key or browser takes its turn, since the server may run an Undo sent beside its revoke first; another never waits for it, however long that one hangs.
export const revoker = Effect.fn('Gateway.revoker')(function* (reads: RevokeCalls) {
	const turn = yield* keyedLock<string>()
	// Names this screen's revokes apart from every other's, such as another tab's.
	const screen = yield* Random.nextInt
	return (request: Schema.Struct.Type<typeof revokeArgs>) => {
		const revoke = RevokeId.make(`${screen}:${request.attempt}`)
		return pipe(
			Revocable.match(request.row, {
				Key: found => {
					const key = {id: found.id, provider: found.key.provider, revoke}
					return request.undo ? reads.restoreKey(key) : reads.removeKey(key)
				},
				Session: found => {
					const session = {id: found.id, person: found.session.person, revoke}
					if (request.undo) return reads.restore(session)
					return request.own ? reads.endSession(session) : reads.revoke(session)
				}
			}),
			confirmed,
			sent => turn(request.row.id, sent),
			Effect.match({
				onFailure: error =>
					Option.some(
						RevokeFailure.make({
							kind: Match.value(error).pipe(
								// A revoke nobody confirmed puts its row back, as one never sent does: what may still work must not look revoked.
								// An Undo nobody confirmed leaves it to the list too, and is not offered again: it may have landed.
								Match.when({outcome: 'uncertain'}, () => (request.undo ? ('refused' as const) : ('unsent' as const))),
								Match.when(Schema.is(WriteError), Function.constant('unsent' as const)),
								Match.orElse(Function.constant('refused' as const))
							),
							text: error.message
						})
					),
				onSuccess: Option.none<RevokeFailure>
			})
		)
	}
})

export class Revoke extends Command.Service<Revoke>()('Gateway/Revoke', {
	args: revokeArgs,
	success: Schema.Option(RevokeFailure)
}) {
	static readonly layer = this.toLayer(Effect.flatMap(GatewayReads, revoker))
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
	Layer.merge(ReplaceKey.layer),
	Layer.merge(Revoke.layer),
	Layer.provideMerge(GatewayReads.layer)
)
