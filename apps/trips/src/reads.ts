import {Cause, Effect, Layer, Option, Predicate, Schema} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command} from 'effect/ui'

import {WriteError} from '@deslop/runtime/client/protocol'
import {AuthError} from '@deslop/runtime/shared/auth'

import {Handset, TripsReads} from './board/screen.ts'

import {DocumentId, FlightId, FlightsError, ImportError} from '#flights/contract.ts'
import {SettledShares, ShareId} from '#flights/screen.ts'

// What a write that never answered leaves to do.
const UNCONFIRMED = 'Trips couldn’t confirm this. Check the trip after reconnecting before trying again.'

export type FlightsReadFailure = typeof FlightsReadFailure.Type
export const FlightsReadFailure = Schema.Union([
	AuthError,
	FlightsError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type WriteFailure = typeof WriteFailure.Type
export const WriteFailure = Schema.Union([FlightsReadFailure, ImportError, WriteError])

export type WriteCause = typeof WriteCause.Type
export const WriteCause = Schema.Cause(WriteFailure, Schema.Defect())

export function writeProblem(cause: WriteCause) {
	return Option.match(Cause.findErrorOption(cause), {
		onNone: () => {
			const defect = Cause.squash(cause)
			if (Predicate.isError(defect)) return defect.message
			return Cause.pretty(cause)
		},
		onSome: error => (Schema.is(WriteError)(error) && error.outcome === 'uncertain' ? UNCONFIRMED : error.message)
	})
}

// Deletes a train, only while someone is signed in.
export class Delete extends Command.Service<Delete>()('Trips/Delete', {args: {id: FlightId}, error: WriteFailure}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			return request =>
				Option.match(registry.get(reads.owner), {
					onNone: () => Effect.fail(FlightsError.make({message: 'Sign in to delete a train.'})),
					onSome: () => reads.remove(request.id)
				})
		})
	)
}

// What is asked of a booking the iPhone queued from another app: send it again now, or let it go.
export type ShareAction = typeof ShareAction.Type
export const ShareAction = Schema.TaggedUnion({Drop: {id: ShareId}, Retry: {id: ShareId}})

// Acts on a queued share, then answers what the queue holds after it.
export class ActOnShare extends Command.Service<ActOnShare>()('Trips/ActOnShare', {
	args: {action: ShareAction},
	error: FlightsError,
	success: SettledShares
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Handset,
			device => (request: {readonly action: ShareAction}) =>
				Option.match(device.shares, {
					onNone: () => Effect.succeed(SettledShares.make({accepted: 0, queued: []})),
					onSome: queue =>
						Effect.andThen(
							ShareAction.match(request.action, {
								Drop: found => queue.drop(found.id),
								Retry: found => queue.retry(found.id)
							}),
							queue.settle
						)
				})
		)
	)
}

// Reloads the board after the iPhone comes to the front.
export class Reload extends Command.Service<Reload>()('Trips/Reload', {args: {}}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			return () => Effect.sync(() => reads.refresh(registry))
		})
	)
}

// Opens a Wallet pass on the iPhone or downloads it on the web.
export class OpenDocument extends Command.Service<OpenDocument>()('Trips/OpenDocument', {
	args: {id: DocumentId},
	error: WriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const handset = yield* Handset
			return request => handset.openDocument(request.id, reads.document(request.id))
		})
	)
}

// Opens a link in the host, and says what went wrong, if anything.
export class OpenUrl extends Command.Service<OpenUrl>()('Trips/OpenUrl', {
	args: {url: Schema.String},
	error: FlightsError
}) {
	static readonly layer = this.toLayer(Effect.map(Handset, device => request => device.openUrl(request.url)))
}

export const layerTrips = Layer.provideMerge(
	Layer.mergeAll(Delete.layer, ActOnShare.layer, Reload.layer, OpenDocument.layer, OpenUrl.layer),
	TripsReads.layer
)
