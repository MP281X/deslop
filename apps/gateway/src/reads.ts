import {Cause, Context, Effect, Layer, Option, Schema, Struct} from 'effect'

import {AsyncResult, Atom, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {blockingFailure, liveAtom} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {AiUsageWindow} from '#ai-metering/contract.ts'
import {AiKeyEntry, AiSetKey} from '#ai-proxy/contract.ts'
import {Revocable} from '#revokes/shared.ts'
import {ListedSession} from '#sessions/contract.ts'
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
		keys: saved.read(keysAtom, page => Option.some(page.keys), 'afterAdmission'),
		replaceKey: Effect.fnUntraced(function* (input: AiSetKey) {
			yield* writeOutcome((yield* client)('ai-proxy.setKey', input))
		}),
		revoke: Effect.fnUntraced(function* (row: Revocable) {
			const call = yield* client
			yield* writeOutcome(
				Revocable.match(row, {
					Key: found => call('ai-proxy.removeKey', {id: found.id}),
					Session: found => call('sessions.end', {id: found.id})
				})
			)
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

// Deletes a key or signs a browser out.
export class Revoke extends Command.Service<Revoke>()('Gateway/Revoke', {
	args: {row: Revocable},
	error: GatewayWriteFailure
}) {
	static readonly layer = this.toLayer(Effect.map(GatewayReads, reads => args => reads.revoke(args.row)))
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
