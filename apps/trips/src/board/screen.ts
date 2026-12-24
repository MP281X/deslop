import type {Scope} from 'effect'
import {
	Array,
	Cause,
	Context,
	DateTime,
	Effect,
	Equivalence,
	Function,
	Layer,
	Option,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'

import {isDropped} from '@deslop/runtime/client/live-stream'
import {unsent} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import type {Account} from '@deslop/runtime/shared/schema'

import {RpcContracts} from '#contracts.ts'

import type {RunningActivities} from '#activities/contract.ts'
import {SavedTrips, TripsRoute, keptTickets, savedTrips} from '#itinerary/contract.ts'
import type {PushBundle} from '#push/contract.ts'
import {restoreActivities} from '#push/screen.ts'
import {Board} from '#rides/contract.ts'
import type {BookingDocument, DocumentId, RideId, RidesError, TicketPage} from '#rides/contract.ts'
import type {SettledShares, ShareId} from '#rides/screen.ts'
import {resumeTicketRead} from '#tickets/screen.ts'
import type {TicketCode} from '#tickets/shared.ts'

const sameTickets = Equivalence.Struct({
	ids: Array.makeEquivalence(Equivalence.strictEqual<DocumentId>()),
	retained: Array.makeEquivalence(Equivalence.strictEqual<DocumentId>())
})

// The bookings the share sheet queued on the iPhone: a look at what is still on its way, and sending one again or letting it go.
export type ShareQueue = {
	readonly drop: (id: ShareId) => Effect.Effect<void, RidesError>
	readonly retry: (id: ShareId) => Effect.Effect<void, RidesError>
	readonly settle: Effect.Effect<SettledShares, RidesError>
}

// What each host does on its own: keeping tickets offline, opening tickets and maps, Live Activities and share queue.
export class Handset extends Context.Service<
	Handset,
	{
		readonly activation: Stream.Stream<void>
		// Download current tickets and keep previously downloaded tickets until they leave the board.
		readonly keepDocuments: <E>(
			ids: readonly DocumentId[],
			read: (id: DocumentId) => Effect.Effect<BookingDocument, E>,
			retained: readonly DocumentId[]
		) => Effect.Effect<void>
		// Each time the person leaves the app or its tab.
		readonly leaving: Stream.Stream<void>
		// Wallet opens in the system presenter.
		readonly openDocument: <E>(
			id: DocumentId,
			read: Effect.Effect<BookingDocument, E>
		) => Effect.Effect<void, E | RidesError>
		readonly openUrl: (url: string) => Effect.Effect<void, RidesError>
		// Scoped local URL for an inline PDF or image.
		readonly previewDocument: <E>(
			id: DocumentId,
			read: Effect.Effect<BookingDocument, E>,
			rendered: Effect.Effect<readonly TicketPage[], E>
		) => Effect.Effect<{pages: readonly TicketCode[]; uri: string}, E | RidesError, Scope.Scope>
		// Refreshes the Live Activities of this app's bundle and restarts any iOS dropped.
		readonly restoreActivities: Option.Option<{
			readonly bundle: PushBundle
			readonly show: (running: typeof RunningActivities.Encoded) => Effect.Effect<void, RidesError>
		}>
		// The tickets kept on this device, at once and after each change.
		readonly savedDocuments: Stream.Stream<readonly DocumentId[]>
		readonly shares: Option.Option<ShareQueue>
		// Every code on a ticket in reading order, with the text of the page it is on; none when it holds none or cannot be read.
		readonly ticketCodes: (ticket: {pages: readonly TicketCode[]; uri: string}) => Effect.Effect<readonly TicketCode[]>
	}
>()('@deslop/trips/board/screen/Handset') {}

export class TripsReads extends Context.Service<TripsReads>()('@deslop/trips/board/screen/TripsReads', {
	make: Effect.gen(function* () {
		const shell = yield* Shell
		const device = yield* Handset

		class Client extends AtomRpc.Service<Client>()('Trips/Rpc', {
			group: RpcContracts.middleware(RpcStream),
			protocol: shell.protocol
		}) {}

		const ownerAtom = Atom.map(shell.account, result => Option.map(AsyncResult.value(result), Struct.get('id')))
		const live = shell.stream(Client, call => call('rides.watch', undefined))
		// The whole board, tickets included, so a pass opens with no connection.
		const saved = yield* deviceView(shell, SavedTrips, TripsRoute, read =>
			Option.map(read(live), board => savedTrips(board, DateTime.nowUnsafe()))
		)

		const sessionAtom = Atom.readable(get => {
			const account = get(shell.account)
			if (get(shell.blocked) || !AsyncResult.isSuccess(account)) {
				return Option.none<{account: Account; generation: number}>()
			}
			return Option.some({account: account.value, generation: get(shell.credentials)})
		})
		const signedInAtom = Atom.map(sessionAtom, Option.map(Struct.get('generation')))

		// A foreground asks Gateway again, where an outage retains the old account, not a new approval; or the board's socket came back after a drop.
		const recovered = Stream.merge(
			Atom.toStream(shell.account).pipe(
				Stream.filter(AsyncResult.isSuccess),
				Stream.changesWith((previous, current) => previous.value === current.value),
				Stream.drop(1),
				Stream.as(undefined)
			),
			Atom.toStream(live).pipe(
				Stream.scan(
					() => ({dropped: false, recovered: false}),
					(previous, board) => {
						if (AsyncResult.isSuccess(board)) return {dropped: false, recovered: previous.dropped}
						const dropped = AsyncResult.isFailure(board) && Option.exists(Cause.findErrorOption(board.cause), isDropped)
						return {dropped: previous.dropped || dropped, recovered: false}
					}
				),
				Stream.filter(state => state.recovered),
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
		// The socket may reopen while fetching a ticket. Never carry the read to another sign-in.
		const rendered = Effect.fn('TripsReads.rendered')((id: DocumentId) =>
			shell.ask(Client, call => call('rides.pages', {id}))
		)
		const document = Effect.fn('TripsReads.document')(function* (id: DocumentId) {
			const generation = sessions.get(shell.credentials)
			const resume = resumeTicketRead(
				() => generation === sessions.get(shell.credentials) && !sessions.get(shell.blocked)
			)
			return yield* shell.ask(Client, call => resume(call('rides.document', {id})))
		})

		// The coming tickets stay on the device; an interrupted download is tried again when the app returns or reconnects.
		const downloads = Atom.toStream(signedInAtom).pipe(
			Stream.changes,
			Stream.switchMap(session => (Option.isSome(session) ? Atom.toStream(live) : Stream.empty)),
			Stream.map(AsyncResult.value),
			Stream.mapEffect(
				Option.match({
					onNone: () => Effect.succeedNone,
					onSome: board =>
						Effect.map(keptTickets(board), ids =>
							Option.some({ids, retained: Array.map(board.documents, Struct.get('id'))})
						)
				})
			),
			Stream.changesWith(Option.makeEquivalence(sameTickets)),
			Stream.switchMap(
				Option.match({
					onNone: () => Stream.empty,
					onSome: tickets =>
						pipe(
							Stream.merge(device.activation, recovered),
							Stream.prepend([undefined]),
							Stream.mapEffect(Function.constant(device.keepDocuments(tickets.ids, document, tickets.retained)))
						)
				})
			),
			Stream.drain
		)

		return {
			account: shell.account,
			blocked: shell.blocked,
			board: saved.read(live, copy => Option.some(Board.make(copy))),
			document,
			owner: ownerAtom,
			reachable: shell.reachable,
			refresh: (registry: AtomRegistry.AtomRegistry) => registry.refresh(live),
			register: Stream.merge(restore, downloads),
			remove: Effect.fn('TripsReads.remove')((id: RideId) =>
				// Offline it is refused at once, never held to run later unseen.
				sessions.get(shell.reachable) ? shell.write(Client, call => call('rides.remove', {id})) : unsent('offline')
			),
			rendered,
			savedSignOut: saved.signOut
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export const savedDocuments = Stream.unwrap(Effect.map(Handset, Struct.get('savedDocuments')))

export const registering = Stream.unwrap(TripsReads.useSync(reads => Stream.drain(reads.register)))

export const activated = Stream.unwrap(Effect.map(Handset, Struct.get('activation')))

export const left = Stream.unwrap(Effect.map(Handset, Struct.get('leaving')))
