import {Cause, Effect, Layer, Option, Predicate, Schema, Struct} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command} from 'effect/ui'

import {WriteError} from '@deslop/runtime/client/protocol'
import {AuthError} from '@deslop/runtime/shared/auth'

import {Handset, TripsReads} from './board/screen.ts'

import {DocumentId, RideId, RidesError} from '#rides/contract.ts'

export const RidesReadFailure = Schema.Union([
	AuthError,
	RidesError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export const WriteFailure = Schema.Union([RidesReadFailure, WriteError])

export type WriteCause = typeof WriteCause.Type
export const WriteCause = Schema.Cause(WriteFailure, Schema.Defect())

export function writeProblem(cause: WriteCause) {
	return Option.match(Cause.findErrorOption(cause), {
		onNone: () => {
			const defect = Cause.squash(cause)
			if (Predicate.isError(defect)) return defect.message
			return Cause.pretty(cause)
		},
		onSome: Struct.get('message')
	})
}

// Deletes a train, only while someone is signed in.
export class Delete extends Command.Service<Delete>()('Trips/Delete', {args: {id: RideId}, error: WriteFailure}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			return request =>
				Option.match(registry.get(reads.owner), {
					onNone: () => Effect.fail(RidesError.make({message: 'Sign in to delete a train.'})),
					onSome: () => reads.remove(request.id)
				})
		})
	)
}

// Reloads the board once the person is back.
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

export const layerTrips = Layer.provideMerge(
	Layer.mergeAll(Delete.layer, Reload.layer, OpenDocument.layer),
	TripsReads.layer
)
