import {
	Array,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	Option,
	Order,
	Redacted,
	Semaphore,
	Stream,
	String,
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
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import type {Account} from '@deslop/runtime/shared/schema'

import {RpcContracts} from '#contracts'
import type {FlightsReadFailure} from '#reads'

import type {RunningActivities} from '#activities/contract.ts'
import {FlightsError} from '#flights/contract.ts'
import type {
	BoardEvent,
	BookingDocument,
	BookingImport,
	DocumentId,
	Flight,
	FlightDocument,
	FlightId,
	ReadBoard,
	TicketSource
} from '#flights/contract.ts'
import type {BookingCapture, ImportIntent, SettledShares, ShareId} from '#flights/screen.ts'
import {bookingPastes} from '#flights/screen.ts'
import {byDeparture} from '#flights/shared.ts'
import {SavedTrips, keptTickets} from '#itinerary/contract.ts'
import type {LocalBoard, TripsRoute} from '#itinerary/contract.ts'
import type {Device} from '#push/contract.ts'
import type {PushPhone} from '#push/screen.ts'
import {registerPhone, restoreActivities} from '#push/screen.ts'

const EMPTY: ReadBoard = {cut: Option.none(), documents: [], flights: []}

// A flight a notification opens.
export type Tap = {readonly route: TripsRoute}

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
		readonly drop: Option.Option<(options: {available: boolean}) => Stream.Stream<ImportIntent>>
		// Keeps a copy of each ticket on the iPhone and drops the rest, so a pass opens with no connection.
		readonly keepDocuments: <E>(
			ids: readonly DocumentId[],
			read: (id: DocumentId) => Effect.Effect<BookingDocument, E>
		) => Effect.Effect<void>
		readonly notifications: Stream.Stream<Tap>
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
		readonly shares: Option.Option<ShareQueue>
	}
>()('@deslop/trips/board/screen/Handset') {}

const reduceFlights = listReducer(byDeparture, (flight: Flight) => flight.id)

function documentKey(row: FlightDocument) {
	return `${row.flightId}:${row.id}`
}

const reduceDocuments = listReducer(Order.mapInput(String.Order, documentKey), documentKey)

function changed(patch: {removed: readonly unknown[]; upserted: readonly unknown[]}) {
	return Array.isReadonlyArrayNonEmpty(patch.removed) || Array.isReadonlyArrayNonEmpty(patch.upserted)
}

// Only a cut not already on the board gets the acknowledged write; the live stream remains authoritative.
export function applyBooking(board: ReadBoard, booking: BookingImport): ReadBoard {
	if (Option.exists(board.cut, cut => cut.epoch !== booking.cut.epoch || cut.revision >= booking.cut.revision)) {
		return board
	}
	const patch = {removed: booking.receipt.removed.ids, upserted: booking.upserted}
	const docPatch = {
		removed: pipe(
			board.documents,
			Array.filter(doc => Array.contains(booking.receipt.removed.ids, doc.flightId)),
			Array.map(documentKey)
		),
		upserted: booking.documents
	}
	if (!changed(patch) && !changed(docPatch)) return board
	return {
		...board,
		cut: Option.some(booking.cut),
		documents: changed(docPatch) ? reduceDocuments(board.documents, {...docPatch, reset: false}) : board.documents,
		flights: changed(patch) ? reduceFlights(board.flights, {...patch, reset: false}) : board.flights
	}
}

export function olderBoard(
	current: AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>,
	arriving: AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>
) {
	if (!AsyncResult.isSuccess(arriving)) return false
	return Option.exists(
		Option.all({after: arriving.value.cut, before: Option.flatMap(AsyncResult.value(current), board => board.cut)}),
		cuts => cuts.before.epoch === cuts.after.epoch && cuts.before.revision > cuts.after.revision
	)
}

export class TripsReads extends Context.Service<TripsReads>()('@deslop/trips/board/screen/TripsReads', {
	make: Effect.gen(function* () {
		const shell = yield* Shell
		const device = yield* Handset
		const exclusive = yield* Semaphore.make(1)

		class Client extends AtomRpc.Service<Client>()('Trips/Rpc', {
			group: RpcContracts.middleware(RpcStream),
			protocol: shell.protocol
		}) {}

		const ownerAtom = Atom.map(shell.account, result => Option.map(AsyncResult.value(result), user => user.id))
		const snapshot = shell.snapshot(SavedTrips)
		const events = Client.pipe(
			Effect.map(call => call('flights.events', undefined)),
			Stream.unwrap,
			Stream.scan(
				Function.constant(EMPTY),
				(before: ReadBoard, event: BoardEvent) =>
					({
						cut: Option.some(event.cut),
						documents:
							event.reset || changed(event.documents)
								? reduceDocuments(before.documents, {
										removed: Array.map(event.documents.removed, documentKey),
										reset: event.reset,
										upserted: event.documents.upserted
									})
								: before.documents,
						flights:
							event.reset || changed(event.flights)
								? reduceFlights(before.flights, {...event.flights, reset: event.reset})
								: before.flights
					}) satisfies ReadBoard
			),
			Stream.drop(1)
		)
		const boardAtoms = Atom.family((account: Account['id']) =>
			Client.runtime.atom(get => {
				if (!Option.contains(get(ownerAtom), account) || get(shell.blocked)) return Stream.never
				const generation = get(shell.credentials)

				return keepValueThroughOutages(
					get,
					events,
					Function.flow(
						Stream.tapCause(
							Function.flow(
								Function.identity<Cause.Cause<FlightsReadFailure>>,
								Option.liftPredicate(isDeniedCause),
								Option.match({onNone: () => Effect.void, onSome: Function.constant(shell.refuseSnapshot(generation))})
							)
						),
						reconnectOnDrop
					)
				)
			})
		)
		// The saved board shows only in place of a read that failed; the app always opens on its home.
		const reopen = Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const generation = registry.get(shell.credentials)
			const copy = yield* snapshot.load
			if (Option.isNone(copy) || registry.get(shell.credentials) !== generation) return Option.none<LocalBoard>()
			return Option.some({board: copy.value.value, signOut: copy.value.signOut})
		})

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
				return yield* AuthError.make({
					cause: Option.none(),
					message: 'The account changed',
					reason: AuthReason.cases.Refused.make({})
				})
			}
			yield* Effect.flatMap(Client, call => call('push.register', {...phone, kind, token: Redacted.make(token)})).pipe(
				Effect.provideContext(context),
				Effect.onError(cause => {
					if (isDeniedCause(cause) && active()) return Effect.sync(shell.recheck)
					return Effect.void
				})
			)
		})

		const register = Option.match(device.push, {
			onNone: () => Stream.empty,
			onSome: source => {
				// A foreground asks Auth again; an outage retains the old account, not a new approval.
				const accountRecovered = Atom.toStream(shell.account).pipe(
					Stream.filter(AsyncResult.isSuccess),
					Stream.changesWith((previous, current) => previous.value === current.value),
					Stream.drop(1),
					Stream.as(undefined)
				)
				const socketRecovered = Atom.toStream(ownerAtom).pipe(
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
				return registerPhone(
					source,
					Atom.toStream(signedInAtom),
					Stream.merge(accountRecovered, socketRecovered),
					registerToken
				)
			}
		})
		function write<A, E>(registry: AtomRegistry.AtomRegistry, effect: Effect.Effect<A, E, Client>) {
			return pipe(
				registry,
				AtomRegistry.getResult(Client.runtime, {suspendOnWaiting: true}),
				Effect.flatMap(context => writeOutcome(Effect.provideContext(effect, context)))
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
				restoreActivities(Atom.toStream(signedInAtom), device.activation, found[0].device, runningOn, found[1])
		})
		function documentsOf(registry: AtomRegistry.AtomRegistry) {
			return (id: DocumentId) =>
				write(
					registry,
					Effect.flatMap(Client, call => call('flights.document', {id}))
				)
		}
		return {
			account: shell.account,
			boardAtoms,
			document: (registry: AtomRegistry.AtomRegistry, id: DocumentId) => documentsOf(registry)(id),
			exclusive,
			generation: shell.credentials,
			owner: ownerAtom,
			reachable: shell.reachable,
			refresh(registry: AtomRegistry.AtomRegistry) {
				Option.map(registry.get(ownerAtom), account => registry.refresh(boardAtoms(account)))
			},
			register: Stream.merge(register, restore),
			// The generation is the sign-in a copy is saved under; a copy never outlives it. The tickets of the flights ahead are kept beside it.
			remember: Stream.unwrap(
				Effect.map(AtomRegistry.AtomRegistry, registry => {
					const generation = registry.get(shell.credentials)
					return Atom.toStream(ownerAtom).pipe(
						Stream.changes,
						Stream.switchMap(
							Option.match({onNone: () => Stream.empty, onSome: account => Atom.toStream(boardAtoms(account))})
						),
						Stream.filter(AsyncResult.isSuccess),
						Stream.tap(result => snapshot.save(generation, Struct.pick(result.value, ['documents', 'flights']))),
						Stream.mapEffect(result => keptTickets(result.value)),
						// Every board tries again what is missing, so a ticket a dropped connection cut off arrives later.
						Stream.mapEffect(ids => device.keepDocuments(ids, documentsOf(registry))),
						Stream.drain
					)
				})
			),
			remove: (registry: AtomRegistry.AtomRegistry, id: FlightId) =>
				write(
					registry,
					Effect.flatMap(Client, call => call('flights.remove', {id}))
				),
			reopen,
			save: (registry: AtomRegistry.AtomRegistry, generation: number, ticket: TicketSource) =>
				write(
					registry,
					Effect.flatMap(Client, call => {
						if (registry.get(shell.credentials) !== generation || registry.get(shell.blocked)) {
							return Effect.fail(FlightsError.make({cause: Option.none(), message: 'Sign in to save a booking.'}))
						}
						return call('flights.save', ticket)
					})
				)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export function reopenBoard<M>(show: (copy: Option.Option<LocalBoard>) => M) {
	return Subscription.make(
		'reopen',
		Stream.fromEffect(
			Effect.map(
				TripsReads.use(reads => reads.reopen),
				show
			)
		)
	)
}

export function keepBoard(options: {ready: boolean}) {
	if (!options.ready) return undefined
	return Subscription.make('remember', Stream.unwrap(TripsReads.useSync(reads => reads.remember)))
}

export const registering = Stream.unwrap(TripsReads.useSync(reads => Stream.drain(reads.register)))

export const activated = Stream.unwrap(Effect.map(Handset, device => device.activation))

export const tapped = Stream.unwrap(Effect.map(Handset, device => device.notifications))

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
