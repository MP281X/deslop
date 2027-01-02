import type {Scope} from 'effect'
import {
	Array,
	Context,
	Effect,
	Equivalence,
	Filter,
	Function,
	Layer,
	Option,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import type {RpcClientError} from 'effect/rpc'
import {Command, Query, UiRpc} from 'effect/ui'

import {Failure} from '@deslop/runtime/client/actions'
import {isLive} from '@deslop/runtime/client/live-stream'
import {WriteError, unsent} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts.ts'

import type {ActivitySnapshot} from '#activities/contract.ts'
import {TripsRoute} from '#itinerary/contract.ts'
import type {PushBundle} from '#push/contract.ts'
import {restoreActivities} from '#push/screen.ts'
import {Board, DocumentId, RideId, RidesError} from '#rides/contract.ts'
import type {BookingDocument, TicketPage} from '#rides/contract.ts'
import {makeWake, resumeTicketRead} from '#tickets/screen.ts'
import type {TicketCode} from '#tickets/shared.ts'

export type TicketReadError = AuthError | RidesError | RpcClientError.RpcClientError

// What each host does on its own: keeping tickets offline, opening tickets and Live Activities.
export class Handset extends Context.Service<
	Handset,
	{
		readonly activation: Stream.Stream<void>
		// Keeps the board's tickets on the device, and lets go of the ones that left it.
		readonly keepDocuments: (
			ids: readonly DocumentId[],
			read: (id: DocumentId) => Effect.Effect<BookingDocument, TicketReadError>
		) => Effect.Effect<void>
		// Each time the person leaves the app or its tab.
		readonly leaving: Stream.Stream<void>
		// Wallet opens in the system presenter.
		readonly openDocument: (
			id: DocumentId,
			read: Effect.Effect<BookingDocument, TicketReadError>
		) => Effect.Effect<void, TicketReadError>
		// Scoped local URL for an inline PDF or image.
		readonly previewDocument: (
			id: DocumentId,
			read: Effect.Effect<BookingDocument, TicketReadError>,
			rendered: Effect.Effect<readonly TicketPage[], TicketReadError>
		) => Effect.Effect<{pages: readonly TicketCode[]; uri: string}, TicketReadError, Scope.Scope>
		// Refreshes the Live Activities of this app's bundle and restarts any iOS dropped.
		readonly restoreActivities: Option.Option<{
			readonly bundle: PushBundle
			readonly show: (running: typeof ActivitySnapshot.Encoded) => Effect.Effect<void, RidesError>
		}>
		// The tickets kept on this device, at once and after each change.
		readonly savedDocuments: Stream.Stream<readonly DocumentId[]>
		// Every code on a ticket in reading order, with the text of the page it is on; none when it holds none or cannot be read.
		readonly ticketCodes: (ticket: {pages: readonly TicketCode[]; uri: string}) => Effect.Effect<readonly TicketCode[]>
		// Arms a wake for a ticket's retry backoff before each read attempt when the traveller opens it while keep is running.
		readonly ticketWake: (id: DocumentId) => Effect.Effect<Effect.Effect<void>>
	}
>()('@deslop/trips/reads/Handset') {}

export class Rides extends Query.StreamService<Rides>()(
	'Trips/Rides',
	UiRpc.schemas({group: RpcContracts, tag: 'rides.watch'})
) {}

export class TripsReads extends Context.Service<TripsReads>()('@deslop/trips/reads/TripsReads', {
	make: Effect.gen(function* () {
		const shell = yield* Shell
		const device = yield* Handset

		class Client extends AtomRpc.Service<Client>()('Trips/Rpc', {
			group: RpcContracts.middleware(RpcStream),
			protocol: shell.protocol
		}) {}

		const live = (yield* shell.stream(Client, Rides, call => call('rides.watch', undefined)))({})
		yield* shell.connect(Client)
		// The whole board, tickets included, so a pass opens with no connection.
		const saved = yield* deviceView(shell, {routes: TripsRoute, schema: Board}, read => read(live))

		// The sign-in in use, while the server lets its account in.
		const signedInAtom = Atom.readable(get =>
			Option.liftPredicate(
				get(shell.credentials),
				() => !get(shell.blocked) && !get(shell.outside) && AsyncResult.isSuccess(get(shell.account))
			)
		)

		// A foreground asks Gateway again, where an outage retains the old account, not a new approval; or the board's socket came back after a drop.
		const recovered = Stream.merge(
			Atom.toStream(shell.account).pipe(
				Stream.filter(AsyncResult.isSuccess),
				Stream.changesWith((previous, current) => previous.value === current.value),
				Stream.drop(1),
				Stream.as(undefined)
			),
			Atom.toStream(live).pipe(
				Stream.map(isLive),
				Stream.changes,
				Stream.filter(Function.identity),
				Stream.drop(1),
				Stream.as(undefined)
			)
		)
		const restore = Option.match(device.restoreActivities, {
			onNone: () => Stream.empty,
			onSome: activities =>
				restoreActivities(
					Atom.toStream(signedInAtom),
					Stream.merge(device.activation, recovered),
					shell.ask(Client, call => call('activities.running', {bundle: activities.bundle})),
					activities.show
				)
		})
		const sessions = yield* AtomRegistry.AtomRegistry
		const online = makeWake()
		const reconnected = Stream.merge(
			recovered,
			Atom.toStream(shell.reachable).pipe(
				Stream.changes,
				Stream.dropWhile(Function.identity),
				Stream.filter(Function.identity),
				Stream.as(undefined)
			)
		).pipe(Stream.mapEffect(Function.constant(online.pulse)), Stream.drain)
		// The socket may reopen while fetching a ticket. Never carry the read to another sign-in.
		function resuming(id: DocumentId) {
			const generation = sessions.get(shell.credentials)
			const wake = Effect.zipWith(device.ticketWake(id), online.arm, (ticket, back) => Effect.raceFirst(ticket, back))
			return resumeTicketRead(
				() =>
					generation === sessions.get(shell.credentials) &&
					!sessions.get(shell.blocked) &&
					!sessions.get(shell.outside),
				{wake}
			)
		}
		const document = Effect.fn('TripsReads.document')((id: DocumentId) => {
			const resume = resuming(id)
			return shell.ask(Client, call => resume(call('rides.document', {id})))
		})
		// None of a file the server cannot draw, which opens as it was sent. One it could not be asked for is no such answer.
		const rendered = Effect.fn('TripsReads.rendered')((id: DocumentId) => {
			const resume = resuming(id)
			return Effect.catchTag(
				shell.ask(Client, call => resume(call('rides.pages', {id}))),
				'RidesError',
				() => Effect.succeed(Array.empty<TicketPage>())
			)
		})

		// The board's tickets stay on the device; an interrupted download is tried again when the app returns or reconnects.
		const downloads = Atom.toStream(signedInAtom).pipe(
			Stream.changes,
			// Signing out also ends a download still being tried again.
			Stream.switchMap(
				Option.match({
					onNone: () => Stream.empty,
					onSome: () =>
						Atom.toStream(live).pipe(
							Stream.filterMap(Filter.fromPredicateOption(AsyncResult.value)),
							Stream.map(board => Array.dedupe(Array.map(board.documents, Struct.get('id')))),
							Stream.changesWith(Array.makeEquivalence(Equivalence.strictEqual<DocumentId>())),
							Stream.switchMap(ids =>
								pipe(
									Stream.merge(device.activation, recovered),
									Stream.prepend([undefined]),
									Stream.mapEffect(Function.constant(device.keepDocuments(ids, document)))
								)
							)
						)
				})
			),
			Stream.drain
		)

		return {
			board: saved.read(live, Option.some),
			document,
			register: Stream.mergeAll([restore, downloads, reconnected], {concurrency: 'unbounded'}),
			remove: Effect.fn('TripsReads.remove')((id: RideId) =>
				// Offline it is refused at once, never held to run later unseen.
				sessions.get(shell.reachable) ? shell.write(Client, call => call('rides.remove', {id})) : unsent('offline')
			),
			rendered
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export const savedDocuments = Stream.unwrap(Effect.map(Handset, Struct.get('savedDocuments')))

export const registering = Stream.unwrap(TripsReads.useSync(reads => Stream.drain(reads.register)))

export const activated = Stream.unwrap(Effect.map(Handset, Struct.get('activation')))

export const left = Stream.unwrap(Effect.map(Handset, Struct.get('leaving')))

// Deletes a ride.
export class Delete extends Command.Service<Delete>()('Trips/Delete', {
	args: {id: RideId},
	error: Schema.Union([AuthError, RidesError, WriteError])
}) {
	static readonly layer = this.toLayer(TripsReads.useSync(reads => request => reads.remove(request.id)))
}

// Opens a Wallet pass on the iPhone or downloads it on the web, and answers why it could not.
export class OpenDocument extends Command.Service<OpenDocument>()('Trips/OpenDocument', {
	args: {id: DocumentId},
	success: Schema.Option(Failure)
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const handset = yield* Handset
			return request =>
				Effect.match(handset.openDocument(request.id, reads.document(request.id)), {
					onFailure: error => Failure.of(error, {app: 'Trips', title: 'Couldn’t open the ticket'}),
					onSuccess: Option.none
				})
		})
	)
}

export const layerTrips = Layer.provideMerge(Layer.merge(Delete.layer, OpenDocument.layer), TripsReads.layer)
