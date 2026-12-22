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
	Redacted,
	Semaphore,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {Subscription} from 'effect/ui'

import {isDeniedCause, isDropped, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import type {Account} from '@deslop/runtime/shared/schema'

import {RpcContracts} from '#contracts'
import type {FlightsReadFailure} from '#reads'

import {changed, reduceDocuments, reduceFlights} from './shared.ts'

import type {RunningActivities} from '#activities/contract.ts'
import {Board, FlightDocument, ReadBoard} from '#flights/contract.ts'
import type {BoardEvent, BookingDocument, DocumentId, FlightId, FlightsError, TicketPage} from '#flights/contract.ts'
import type {SettledShares, ShareId} from '#flights/screen.ts'
import {LocalBoard, SavedTrips, keptTickets, savedTrips} from '#itinerary/contract.ts'
import type {Device} from '#push/contract.ts'
import type {PushPhone} from '#push/screen.ts'
import {registerPhone, restoreActivities} from '#push/screen.ts'
import {resumeTicketRead} from '#tickets/screen.ts'
import type {TicketCode} from '#tickets/shared.ts'

const EMPTY = ReadBoard.make({cut: Option.none(), documents: [], flights: []})

// The same board again: the same object, or the same revision the server cut.
function sameRevision(before: ReadBoard, after: ReadBoard) {
	return (
		before === after ||
		Option.exists(
			Option.all([before.cut, after.cut]),
			cuts => cuts[0].epoch === cuts[1].epoch && cuts[0].revision === cuts[1].revision
		)
	)
}

// The bookings the share sheet queued on the iPhone: a look at what is still on its way, and sending one again or letting it go.
export type ShareQueue = {
	readonly drop: (id: ShareId) => Effect.Effect<void, FlightsError>
	readonly retry: (id: ShareId) => Effect.Effect<void, FlightsError>
	readonly settle: Effect.Effect<SettledShares, FlightsError>
}

// What each host does on its own: keeping tickets offline, opening tickets and maps, push and share queue.
export class Handset extends Context.Service<
	Handset,
	{
		readonly activation: Stream.Stream<void>
		readonly checkDistance: (point: {
			latitude: number
			longitude: number
			name: string
		}) => Effect.Effect<void, FlightsError>
		// Drops all locally kept ticket copies, such as when a session is refused or signed out.
		readonly clearDocuments: Effect.Effect<void>
		// Download current tickets and keep previously downloaded tickets until they leave the board.
		readonly keepDocuments: <E>(
			ids: readonly DocumentId[],
			read: (id: DocumentId) => Effect.Effect<BookingDocument, E>,
			retained: readonly DocumentId[],
			render: (id: DocumentId) => Effect.Effect<readonly TicketPage[], E>
		) => Effect.Effect<void>
		// Wallet opens in the system presenter.
		readonly openDocument: <E>(
			id: DocumentId,
			read: Effect.Effect<BookingDocument, E>
		) => Effect.Effect<void, E | FlightsError>
		readonly openUrl: (url: string) => Effect.Effect<void, FlightsError>
		// Scoped local URL for an inline PDF or image.
		readonly previewDocument: <E>(
			id: DocumentId,
			read: Effect.Effect<BookingDocument, E>,
			rendered: Effect.Effect<readonly TicketPage[], E>
		) => Effect.Effect<{pages: readonly TicketCode[]; uri: string}, E | FlightsError, Scope.Scope>
		readonly push: Option.Option<Parameters<typeof registerPhone>[0]>
		// Refreshes existing Live Activities and restarts any iOS dropped.
		readonly restoreActivities: Option.Option<
			(running: typeof RunningActivities.Encoded) => Effect.Effect<void, FlightsError>
		>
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
		const exclusive = yield* Semaphore.make(1)

		class Client extends AtomRpc.Service<Client>()('Trips/Rpc', {
			group: RpcContracts.middleware(RpcStream),
			protocol: shell.protocol
		}) {}

		const ownerAtom = Atom.map(shell.account, result => Option.map(AsyncResult.value(result), Struct.get('id')))
		const snapshot = shell.snapshot(SavedTrips)
		// The saved board on hand, from disk at launch and from each live board saved since, and the sign-in whose board was refused.
		const copyAtom = Atom.keepAlive(Atom.make(Option.none<LocalBoard>()))
		const refusedAtom = Atom.keepAlive(Atom.make(-1))
		const events = Client.pipe(
			Effect.map(call => call('flights.events', undefined)),
			Stream.unwrap,
			Stream.scan(Function.constant(EMPTY), (before: ReadBoard, event: BoardEvent) =>
				ReadBoard.make({
					cut: Option.some(event.cut),
					documents:
						event.reset || changed(event.documents)
							? reduceDocuments(before.documents, {
									removed: Array.map(event.documents.removed, FlightDocument.key),
									reset: event.reset,
									upserted: event.documents.upserted
								})
							: before.documents,
					flights:
						event.reset || changed(event.flights)
							? reduceFlights(before.flights, {...event.flights, reset: event.reset})
							: before.flights
				})
			),
			Stream.drop(1)
		)
		const streamAtoms = Atom.family((account: Account['id']) =>
			shell.stream(Client.runtime, (get, generation) => {
				if (!Option.contains(get(ownerAtom), account) || get(shell.blocked)) return Stream.never
				return keepValueThroughOutages(
					get,
					events,
					Function.flow(
						Stream.tapCause(
							Function.flow(
								Function.identity<Cause.Cause<FlightsReadFailure>>,
								Option.liftPredicate(isDeniedCause),
								// A refused board withdraws the saved one and any cached tickets for this sign-in.
								Option.match({
									onNone: () => Effect.void,
									onSome: () => {
										get.set(refusedAtom, generation)
										return Effect.andThen(shell.refuseSnapshot(generation), device.clearDocuments)
									}
								})
							)
						),
						reconnectOnDrop
					)
				)
			})
		)
		const boardAtoms = streamAtoms
		// The saved board belongs to the launch sign-in alone: a refusal, new credentials or a block withdraw it at once.
		const localAtom = Atom.readable(get => {
			const generation = get(shell.credentials)
			if (generation !== 0 || !get(shell.canReopen) || get(refusedAtom) === generation) return Option.none<LocalBoard>()
			return get(copyAtom)
		})
		// Disk is read once; a board saved since is newer, so the launch copy never replaces it.
		const reopen = Stream.concat(
			Stream.fromEffectDrain(
				yield* Effect.cached(
					Effect.gen(function* () {
						const registry = yield* AtomRegistry.AtomRegistry
						const generation = registry.get(shell.credentials)
						const copy = yield* snapshot.load
						if (Option.isNone(copy) || registry.get(shell.credentials) !== generation) return
						if (Option.isSome(registry.get(copyAtom))) return
						registry.set(
							copyAtom,
							Option.some(
								LocalBoard.make({
									board: Board.make(copy.value.value),
									savedAt: copy.value.savedAt,
									signOut: copy.value.signOut
								})
							)
						)
					})
				)
			),
			Stream.changesWith(
				Atom.toStream(localAtom),
				(before, after) => Option.getOrUndefined(before) === Option.getOrUndefined(after)
			)
		)

		const sessionAtom = Atom.readable(get => {
			const account = get(shell.account)
			if (get(shell.blocked) || !AsyncResult.isSuccess(account)) {
				return Option.none<{account: Account; generation: number}>()
			}
			return Option.some({account: account.value, generation: get(shell.credentials)})
		})
		const signedInAtom = Atom.map(sessionAtom, Option.map(Struct.get('generation')))

		const registerToken = Effect.fnUntraced(function* (
			phone: PushPhone,
			generation: number,
			kind: Device['kind'],
			token: ApnsToken
		) {
			const registry = yield* AtomRegistry.AtomRegistry
			const context = yield* AtomRegistry.getResult(registry, Client.runtime)
			function active() {
				return Option.contains(registry.get(signedInAtom), generation)
			}
			if (!active()) {
				return yield* AuthError.make({message: 'The account changed', reason: AuthReason.cases.Refused.make({})})
			}
			yield* Effect.flatMap(Client, call =>
				call('push.register', Struct.assign(phone, {kind, token: Redacted.make(token)}))
			).pipe(
				Effect.provideContext(context),
				Effect.onError(cause => {
					if (isDeniedCause(cause) && active()) return Effect.sync(shell.recheck)
					return Effect.void
				})
			)
		})

		// A foreground asks Gateway again, where an outage retains the old account, not a new approval; or the board's socket came back after a drop.
		const recovered = Stream.merge(
			Atom.toStream(shell.account).pipe(
				Stream.filter(AsyncResult.isSuccess),
				Stream.changesWith((previous, current) => previous.value === current.value),
				Stream.drop(1),
				Stream.as(undefined)
			),
			Atom.toStream(ownerAtom).pipe(
				Stream.changes,
				Stream.switchMap(account =>
					Stream.fromIterable(Option.toArray(account)).pipe(
						Stream.flatMap(id => Atom.toStream(boardAtoms(id))),
						Stream.scan(
							() => ({dropped: false, recovered: false}),
							(previous, board) => {
								if (AsyncResult.isSuccess(board) && Option.isSome(board.value.cut)) {
									return {dropped: false, recovered: previous.dropped}
								}
								const dropped =
									AsyncResult.isFailure(board) && Option.exists(Cause.findErrorOption(board.cause), isDropped)
								return {dropped: previous.dropped || dropped, recovered: false}
							}
						),
						Stream.filter(state => state.recovered),
						Stream.as(undefined)
					)
				)
			)
		)
		const register = Option.match(device.push, {
			onNone: () => Stream.empty,
			onSome: source => registerPhone(source, Atom.toStream(signedInAtom), recovered, registerToken)
		})
		const runningOn = Effect.fnUntraced(function* (phone: PushPhone) {
			const registry = yield* AtomRegistry.AtomRegistry
			return yield* Client.pipe(
				Effect.flatMap(call => call('activities.running', phone)),
				Effect.provideContext(yield* AtomRegistry.getResult(registry, Client.runtime))
			)
		})
		const restore = Option.match(Option.all([device.push, device.restoreActivities]), {
			onNone: () => Stream.empty,
			onSome: found =>
				restoreActivities(
					Atom.toStream(signedInAtom),
					Stream.merge(device.activation, recovered),
					found[0].device,
					runningOn,
					found[1]
				)
		})
		const sessions = yield* AtomRegistry.AtomRegistry
		// The socket may reopen while fetching a ticket. Never carry the read to another sign-in.
		const rendered = Effect.fn('TripsReads.rendered')(function* (id: DocumentId) {
			const context = yield* shell.writeContext(Client.runtime)
			return yield* Client.pipe(
				Effect.flatMap(call => call('flights.pages', {id})),
				Effect.provideContext(context)
			)
		})
		const document = Effect.fn('TripsReads.document')(function* (id: DocumentId) {
			const generation = sessions.get(shell.credentials)
			const context = yield* shell.writeContext(Client.runtime)
			return yield* pipe(
				Client,
				Effect.flatMap(call => call('flights.document', {id})),
				Effect.provideContext(context),
				resumeTicketRead(() => generation === sessions.get(shell.credentials) && !sessions.get(shell.blocked))
			)
		})

		return {
			account: shell.account,
			boardAtoms,
			document,
			exclusive,
			owner: ownerAtom,
			reachable: shell.reachable,
			refresh(registry: AtomRegistry.AtomRegistry) {
				Option.map(registry.get(ownerAtom), account => registry.refresh(streamAtoms(account)))
			},
			register: pipe(
				register,
				Stream.merge(restore),
				Stream.merge(
					pipe(
						Atom.toStream(shell.credentials),
						Stream.changes,
						Stream.drop(1),
						Stream.mapEffect(Function.constant(device.clearDocuments)),
						Stream.drain
					)
				)
			),
			// A credential change retires both streams, even for the same owner and revision.
			remember: Atom.toStream(sessionAtom).pipe(
				Stream.changes,
				Stream.switchMap(
					Option.match({
						onNone: () => Stream.empty,
						onSome: session => {
							const live = Atom.toStream(boardAtoms(session.account.id)).pipe(
								Stream.filter(AsyncResult.isSuccess),
								Stream.map(Struct.get('value')),
								Stream.changesWith(sameRevision)
							)
							// Retry interrupted ticket downloads when the app returns or reconnects.
							return pipe(
								live,
								Stream.mapEffect(
									Effect.fnUntraced(
										function* (board) {
											const registry = yield* AtomRegistry.AtomRegistry
											const savedAt = yield* DateTime.now
											const saved = SavedTrips.make(yield* savedTrips(board, savedAt))

											if (session.generation === 0 && Option.contains(registry.get(signedInAtom), session.generation)) {
												registry.set(
													copyAtom,
													Option.some(
														LocalBoard.make({board: Board.make(saved), savedAt, signOut: session.account.signOut})
													)
												)
											}
											yield* snapshot.save(session.generation, saved)
										},
										Effect.ignore({log: 'Warn', message: 'The board could not be saved on this device'})
									)
								),
								Stream.merge(
									live.pipe(
										Stream.mapEffect(board =>
											Effect.map(keptTickets(board), ids => ({
												ids,
												retained: Array.map(board.documents, Struct.get('id'))
											}))
										),
										Stream.changesWith(
											Equivalence.Struct({
												ids: Array.makeEquivalence(Equivalence.strictEqual<DocumentId>()),
												retained: Array.makeEquivalence(Equivalence.strictEqual<DocumentId>())
											})
										),
										Stream.switchMap(tickets =>
											pipe(
												Stream.merge(device.activation, recovered),
												Stream.prepend([undefined]),
												Stream.mapEffect(
													Function.constant(device.keepDocuments(tickets.ids, document, tickets.retained, rendered))
												)
											)
										)
									)
								),
								Stream.drain
							)
						}
					})
				)
			),
			remove: Effect.fn('TripsReads.remove')(function* (id: FlightId) {
				const context = yield* shell.writeContext(Client.runtime)
				return yield* pipe(
					Client,
					Effect.flatMap(call => call('flights.remove', {id})),
					Effect.provideContext(context),
					writeOutcome
				)
			}),
			rendered,
			reopen,
			restore: Effect.fn('TripsReads.restore')(function* (id: FlightId) {
				const context = yield* shell.writeContext(Client.runtime)
				return yield* pipe(
					Client,
					Effect.flatMap(call => call('flights.restore', {id})),
					Effect.provideContext(context),
					writeOutcome
				)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export function reopenBoard<M>(show: (copy: Option.Option<LocalBoard>) => M) {
	return Subscription.make('reopen', Stream.map(Stream.unwrap(TripsReads.useSync(reads => reads.reopen)), show))
}

export const savedDocuments = Stream.unwrap(Effect.map(Handset, Struct.get('savedDocuments')))

export function keepBoard(options: {ready: boolean}) {
	if (!options.ready) return undefined
	return Subscription.make('remember', Stream.unwrap(TripsReads.useSync(reads => reads.remember)))
}

export const registering = Stream.unwrap(TripsReads.useSync(reads => Stream.drain(reads.register)))

export const activated = Stream.unwrap(Effect.map(Handset, Struct.get('activation')))
