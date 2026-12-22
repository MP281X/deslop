import {Cause, Context, Effect, Layer, Option, Random, Schema, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {DeleteFailure, UNDO_SHOWN} from '@deslop/components/undo'
import {blockingFailure, liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {AiUsageWindow} from '#ai-metering/contract.ts'
import {AiKeyEntry, AiSetKey} from '#ai-proxy/contract.ts'
import type {KeyRevoke} from '#ai-proxy/contract.ts'
import {RevokeId} from '#revokes/contract.ts'
import {Revocable} from '#revokes/shared.ts'
import {ListedSession} from '#sessions/contract.ts'
import type {SessionRevoke} from '#sessions/contract.ts'
import {SPEND_RANGE, SpendRange} from '#usage/contract.ts'

export type GatewayReadFailure = typeof GatewayReadFailure.Type
export const GatewayReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type GatewayRoute = typeof GatewayRoute.Type
export const GatewayRoute = Route.union({
	Home: Route.make('/', {
		search: {
			// Why the sign-in that came back here failed.
			error: Schema.OptionFromOptional(Schema.String),
			// The span the spend reads over; thirty days when none is chosen, or a link names one no longer offered.
			range: Schema.OptionFromOptional(SpendRange).pipe(Schema.catchDecoding(() => Effect.succeedSome(Option.none())))
		}
	}),
	NotFound: Route.make('/*')
})

export const isHome = GatewayRoute.isAnyOf(['Home'])

// The spend's span on the route: chosen, else thirty days.
export function rangeOf(route: GatewayRoute) {
	return isHome(route) ? Option.getOrElse(route.search.range, () => SPEND_RANGE) : SPEND_RANGE
}

// What a read shows: nothing while it holds a refusal, or an outage with nothing kept.
export function readValue<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (Option.isSome(blockingFailure(result))) return Option.none<A>()
	return AsyncResult.value(result)
}

// The page as it opens before Gateway answers: display data alone, no credential.
class SavedPage extends Schema.Class<SavedPage, {readonly brand: unique symbol}>('gateway/SavedPage')({
	keys: Schema.Array(AiKeyEntry),
	sessions: Schema.Array(ListedSession),
	// Over the span the page opens on.
	usage: AiUsageWindow
}) {}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Gateway/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}
	// A write uses one client snapshot, so rebuilding the RPC runtime cannot send it again.
	const client = Effect.map(shell.writeContext(Client.runtime), context => Context.get(context, Client))

	const keysAtom = liveAtom(shell, Client, 'ai-proxy.key')
	const sessionsAtom = liveAtom(shell, Client, 'sessions.watch')
	const usageAtoms = Atom.family((range: SpendRange) => liveAtom(shell, Client, 'ai-metering.usage', {range}))
	const saved = yield* deviceView(shell, SavedPage, GatewayRoute, (read, route, previous) => {
		if (!isHome(route)) return Option.none()
		const spent = rangeOf(route) === SPEND_RANGE ? read(usageAtoms(SPEND_RANGE)) : Option.none()
		return Option.map(
			Option.all({
				keys: read(keysAtom),
				sessions: read(sessionsAtom),
				usage: Option.orElse(spent, () => Option.map(previous, Struct.get('usage')))
			}),
			page => SavedPage.make(page)
		)
	})
	return {
		account: shell.account,
		endSession: Effect.fnUntraced(function* (input: SessionRevoke) {
			yield* writeOutcome((yield* client)('sessions.end', input))
		}),
		keys: saved.read(keysAtom, page => Option.some(page.keys), 'afterAdmission'),
		removeKey: Effect.fnUntraced(function* (key: KeyRevoke) {
			yield* writeOutcome((yield* client)('ai-proxy.removeKey', key))
		}),
		replaceKey: Effect.fnUntraced(function* (input: AiSetKey) {
			yield* writeOutcome((yield* client)('ai-proxy.setKey', input))
		}),
		restore: Effect.fnUntraced(function* (input: SessionRevoke) {
			yield* writeOutcome((yield* client)('sessions.restore', input))
		}),
		restoreKey: Effect.fnUntraced(function* (key: KeyRevoke) {
			yield* writeOutcome((yield* client)('ai-proxy.restoreKey', key))
		}),
		sessions: saved.read(sessionsAtom, page => Option.some(page.sessions), 'afterAdmission'),
		// The spend over the chosen span, read live while it is on screen.
		usage: Atom.family((range: SpendRange) =>
			saved.read(
				usageAtoms(range),
				page => (range === SPEND_RANGE ? Option.some(page.usage) : Option.none()),
				'afterAdmission'
			)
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

// Why a revoke or its Undo failed, in words and for what the screen does next.
export class RevokeFailure extends Schema.Class<RevokeFailure, {readonly brand: unique symbol}>(
	'Gateway/RevokeFailure'
)({kind: DeleteFailure, text: Schema.String}) {}

// What a revoke and its Undo ask of Gateway, for a key and for a browser.
export type RevokeCalls = {
	readonly endSession: (session: SessionRevoke) => Effect.Effect<void, GatewayWriteFailure>
	readonly removeKey: (key: KeyRevoke) => Effect.Effect<void, GatewayWriteFailure>
	readonly restore: (session: SessionRevoke) => Effect.Effect<void, GatewayWriteFailure>
	readonly restoreKey: (key: KeyRevoke) => Effect.Effect<void, GatewayWriteFailure>
}

const revokeArgs = {attempt: Schema.Int, row: Revocable, undo: Schema.Boolean}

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
				Session: found =>
					request.undo ? reads.restore({id: found.id, revoke}) : reads.endSession({id: found.id, revoke})
			}),
			confirmed,
			sent => turn(request.row.id, sent),
			Effect.match({
				onFailure: error =>
					Option.some(
						RevokeFailure.make({
							// Only what was never sent is offered again: anything else may have landed, and the list says what is left of it.
							kind: Schema.is(WriteError)(error) && error.outcome === 'unchanged' ? 'unsent' : 'refused',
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

// Gateway reads and one-shot commands.
export const layerGateway = ReplaceKey.layer.pipe(Layer.merge(Revoke.layer), Layer.provideMerge(GatewayReads.layer))
