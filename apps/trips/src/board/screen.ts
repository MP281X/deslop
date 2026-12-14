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
	Predicate,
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

import {reduceFlights, reduceDocuments, changed, applyBooking} from './shared.ts'

import type {RunningActivities} from '#activities/contract.ts'
import {Board, FlightDocument, FlightsError, ReadBoard} from '#flights/contract.ts'
import type {BoardEvent, BookingDocument, DocumentId, FlightId, BookingUpload, ImportId} from '#flights/contract.ts'
import type {BookingCapture, ImportIntent, SettledShares, ShareId} from '#flights/screen.ts'
import {bookingPastes} from '#flights/screen.ts'
import {LocalBoard, SavedTrips, keptTickets, savedTrips} from '#itinerary/contract.ts'
import type {Device} from '#push/contract.ts'
import type {PushPhone} from '#push/screen.ts'
import {registerPhone, restoreActivities} from '#push/screen.ts'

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

// A failed subscription can carry the board seen before a save. Keep the error and the newer acknowledgement together.
export function withAcknowledgement(
	arriving: AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>,
	saved: Option.Option<ReadBoard>
) {
	if (AsyncResult.isFailure(arriving) && isDeniedCause(arriving.cause)) return arriving
	return Option.match(saved, {
		onNone: () => arriving,
		onSome: board =>
			AsyncResult.map(arriving, found =>
				Option.exists(
					Option.all([found.cut, board.cut]),
					cuts => cuts[0].epoch === cuts[1].epoch && cuts[0].revision < cuts[1].revision
				)
					? board
					: found
			)
	})
}

// The bookings the share sheet queued on the iPhone: a look at what is still on its way, and sending one again or letting it go.
export type ShareQueue = {
	readonly drop: (id: ShareId) => Effect.Effect<void, FlightsError>
	readonly retry: (id: ShareId) => Effect.Effect<void, FlightsError>
	readonly settle: Effect.Effect<SettledShares, FlightsError>
}

// What each host does on its own: the iPhone keeps the board and registers for push, the web reads what is pasted.
export class Handset extends Context.Service<
	Handset,
	{
		readonly activation: Stream.Stream<void>
		readonly checkDistance: (point: {
			latitude: number
			longitude: number
			name: string
		}) => Effect.Effect<void, FlightsError>
		readonly drop: Option.Option<(options: {available: boolean}) => Stream.Stream<ImportIntent>>
		// Keeps a copy of each ticket on the iPhone and drops the rest, so a pass opens with no connection. Tickets have their own files: saving or losing the board never touches them.
		readonly keepDocuments: <E>(
			ids: readonly DocumentId[],
			read: (id: DocumentId) => Effect.Effect<BookingDocument, E>
		) => Effect.Effect<void>
		// Opens a ticket, from the iPhone's kept copy when it has one.
		readonly openDocument: <E>(
			id: DocumentId,
			read: Effect.Effect<BookingDocument, E>
		) => Effect.Effect<void, E | FlightsError>
		readonly openUrl: (url: string) => Effect.Effect<void, FlightsError>
		readonly paste: Stream.Stream<ImportIntent>
		readonly push: Option.Option<Parameters<typeof registerPhone>[0]>
		// Starts again on the phone the Live Activities iOS dropped.
		readonly restoreActivities: Option.Option<
			(running: typeof RunningActivities.Encoded) => Effect.Effect<void, FlightsError>
		>
		// The tickets kept on the device, at once and after each change.
		readonly savedDocuments: Stream.Stream<readonly DocumentId[]>
		readonly shares: Option.Option<ShareQueue>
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
								// A refused board withdraws the saved one for this sign-in, on screen at once and on disk.
								Option.match({
									onNone: () => Effect.void,
									onSome: () => {
										get.set(refusedAtom, generation)
										return shell.refuseSnapshot(generation)
									}
								})
							)
						),
						reconnectOnDrop
					)
				)
			})
		)
		const ackAtoms = Atom.family((_account: Account['id']) =>
			Atom.make(Option.none<{board: ReadBoard; generation: number}>())
		)
		const boardAtoms = Atom.family((account: Account['id']) =>
			Atom.readable(get => {
				const saved = Option.getOrUndefined(get(ackAtoms(account)))
				const generation = get(shell.credentials)
				return withAcknowledgement(
					get(streamAtoms(account)),
					saved?.generation === generation ? Option.some(saved.board) : Option.none()
				)
			})
		)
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
							Option.some(LocalBoard.make({board: Board.make(copy.value.value), signOut: copy.value.signOut}))
						)
					})
				)
			),
			Stream.changesWith(
				Atom.toStream(localAtom),
				(before, after) => Option.getOrUndefined(before) === Option.getOrUndefined(after)
			)
		)

		const signedInAtom = Atom.readable(get => {
			const account = get(shell.account)
			if (get(shell.blocked) || !AsyncResult.isSuccess(account)) return Option.none<number>()
			return Option.some(get(shell.credentials))
		})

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

		// A foreground asks Auth again, where an outage retains the old account, not a new approval; or the board's socket came back after a drop.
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
		function write<A, E>(effect: Effect.Effect<A, E, Client>) {
			return Effect.flatMap(shell.writeContext(Client.runtime), context =>
				writeOutcome(Effect.provideContext(effect, context))
			)
		}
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
		function document(id: DocumentId) {
			return write(Effect.flatMap(Client, call => call('flights.document', {id})))
		}
		return {
			account: shell.account,
			boardAtoms,
			document,
			exclusive,
			generation: shell.credentials,
			owner: ownerAtom,
			reachable: shell.reachable,
			refresh(registry: AtomRegistry.AtomRegistry) {
				Option.map(registry.get(ownerAtom), account => registry.refresh(streamAtoms(account)))
			},
			register: Stream.merge(register, restore),
			// The generation is the sign-in a copy is saved under; a copy never outlives it. Only a board the server sent or acknowledged is saved, once per revision, never one a dropped read left behind.
			remember: Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry => {
					const generation = registry.get(shell.credentials)
					const live = Atom.toStream(ownerAtom).pipe(
						Stream.changes,
						Stream.switchMap(
							Option.match({onNone: () => Stream.empty, onSome: account => Atom.toStream(boardAtoms(account))})
						),
						Stream.filter(AsyncResult.isSuccess),
						Stream.map(Struct.get('value')),
						Stream.changesWith(sameRevision)
					)
					// Tickets follow the live board on their own: each new set once, and again on a foreground or a recovered connection, so one a dropped connection cut off arrives later.
					return pipe(
						live,
						Stream.mapEffect(
							Effect.fnUntraced(
								function* (board) {
									const saved = SavedTrips.make(yield* savedTrips(board, yield* DateTime.now))
									const account = Option.getOrUndefined(AsyncResult.value(registry.get(shell.account)))
									if (generation === 0 && registry.get(shell.credentials) === 0 && Predicate.isNotUndefined(account)) {
										registry.set(
											copyAtom,
											Option.some(LocalBoard.make({board: Board.make(saved), signOut: account.signOut}))
										)
									}
									yield* snapshot.save(generation, saved)
								},
								Effect.ignore({log: 'Warn', message: 'The board could not be saved on this device'})
							)
						),
						Stream.merge(
							live.pipe(
								Stream.mapEffect(keptTickets),
								Stream.changesWith(Array.makeEquivalence(Equivalence.strictEqual<DocumentId>())),
								Stream.switchMap(ids =>
									pipe(
										Stream.merge(device.activation, recovered),
										Stream.prepend([undefined]),
										Stream.mapEffect(Function.constant(device.keepDocuments(ids, document)))
									)
								)
							)
						),
						Stream.drain
					)
				})
			),
			remove: Effect.fn('TripsReads.remove')((id: FlightId) =>
				write(Effect.flatMap(Client, call => call('flights.remove', {id})))
			),
			reopen,
			save: Effect.fn('TripsReads.save')(function* (
				registry: AtomRegistry.AtomRegistry,
				generation: number,
				ticket: {id: ImportId; source: BookingUpload}
			) {
				const call = yield* Client
				if (registry.get(shell.credentials) !== generation || registry.get(shell.blocked)) {
					return yield* FlightsError.make({message: 'Sign in to save a booking.'})
				}
				const booking = yield* call('flights.save', ticket)
				if (registry.get(shell.credentials) !== generation || registry.get(shell.blocked)) return booking
				const account = Option.getOrUndefined(registry.get(ownerAtom))
				if (Predicate.isUndefined(account)) return booking
				const current = Option.getOrUndefined(AsyncResult.value(registry.get(boardAtoms(account))))
				if (Predicate.isNotUndefined(current)) {
					registry.set(ackAtoms(account), Option.some({board: applyBooking(current, booking), generation}))
				}
				return booking
			}, write)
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

export function pasted<M>(options: {available: boolean; open: boolean}, show: (capture: BookingCapture) => M) {
	return Subscription.make('paste', [options.open, options.available] as const, state =>
		Stream.unwrap(Handset.useSync(device => Stream.map(bookingPastes(device, state), show)))
	)
}

export function bookingDrops(options: {available: boolean}) {
	return Stream.unwrap(
		Handset.useSync(device =>
			pipe(
				device.drop,
				Option.toArray,
				Stream.fromIterable,
				Stream.flatMap(drop => drop(options)),
				Stream.map(input => ({dropped: true, input: Option.some(input)}))
			)
		)
	)
}
