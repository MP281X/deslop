import {Router, Subscription} from '@effect/ui'

import {
	Array,
	Boolean,
	Cause,
	Context,
	Effect,
	Function,
	Layer,
	Option,
	Order,
	Predicate,
	Redacted,
	Semaphore,
	Stream,
	String,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'

import type {ClipboardOffers} from '@deslop/components/native/clipboard'
import {isDeniedCause, isDropped, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {writeOutcome} from '@deslop/runtime/client/protocol'
import {Shell} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError} from '@deslop/runtime/shared/auth'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import type {Account} from '@deslop/runtime/shared/schema'

import {RpcContracts} from '#contracts'
import type {FlightsReadFailure} from '#reads'

import {FlightsError} from '#flights/contract.ts'
import type {
	BoardEvent,
	Flight,
	ReadBoard,
	BookingImport,
	FlightId,
	TicketSource,
	TravelTime
} from '#flights/contract.ts'
import type {BookingCapture, ImportIntent, TicketSelection} from '#flights/screen.ts'
import {bookingPastes} from '#flights/screen.ts'
import {byDeparture} from '#flights/shared.ts'
import {SavedTrips, TripsRoute, hasFlight, restoreTrips, savedTrips, targetOf} from '#itinerary/contract.ts'
import type {LocalBoard} from '#itinerary/contract.ts'
import type {Device} from '#push/contract.ts'
import type {PushPhone} from '#push/screen.ts'
import {registerPhone} from '#push/screen.ts'

const EMPTY: ReadBoard = {flights: [], travel: []}

// A flight a notification opens, and the link its action leads to.
export type Tap = {readonly route: TripsRoute; readonly url: Option.Option<string>}

// What each host does on its own: the iPhone keeps the board and registers for push, the web reads pasted files.
export class Handset extends Context.Service<
	Handset,
	{
		readonly committed?: Effect.Effect<void>
		readonly activation: Stream.Stream<void>
		readonly reopenDefault: Effect.Effect<boolean>
		readonly notifications: Stream.Stream<Tap>
		readonly openUrl: (url: string) => Effect.Effect<void, FlightsError>
		readonly paste: Stream.Stream<TicketSelection>
		readonly clipboard?: ClipboardOffers<TicketSource, FlightsError>
		readonly drop?: (available: boolean) => Stream.Stream<ImportIntent>
		readonly push: Option.Option<Parameters<typeof registerPhone>[0]>
		readonly pick: Effect.Effect<Option.Option<TicketSelection>, FlightsError>
	}
>()('@deslop/trips/board/screen/Handset') {}

const reduceFlights = listReducer(byDeparture, (flight: Flight) => flight.id)

const reduceTravel = listReducer(
	Order.mapInput(String.Order, (row: TravelTime) => row.airport),
	row => row.airport
)

function changed(patch: {removed: readonly string[]; upserted: readonly unknown[]}) {
	return Array.isReadonlyArrayNonEmpty(patch.removed) || Array.isReadonlyArrayNonEmpty(patch.upserted)
}

// Only a cut not already on the board gets the acknowledged write; the live stream remains authoritative.
export function applyBooking(board: ReadBoard, booking: BookingImport): ReadBoard {
	if (
		board.cut !== undefined &&
		(board.cut.epoch !== booking.cut.epoch || board.cut.revision >= booking.cut.revision)
	) {
		return board
	}
	const patch = {removed: booking.receipt.removed.ids, upserted: booking.upserted}
	if (!changed(patch)) return board
	return {...board, cut: booking.cut, flights: reduceFlights(board.flights, {...patch, reset: false})}
}

export function olderBoard(
	current: AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>,
	arriving: AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>
) {
	if (!AsyncResult.isSuccess(arriving)) return false
	const before = Option.getOrUndefined(AsyncResult.value(current))?.cut
	const after: ReadBoard['cut'] = arriving.value.cut
	return before !== undefined && after !== undefined && before.epoch === after.epoch && before.revision > after.revision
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

		const ownerAtom = Atom.map(shell.account, result =>
			Option.getOrUndefined(Option.map(AsyncResult.value(result), user => user.id))
		)
		const snapshot = shell.snapshot(SavedTrips)
		const events = pipe(
			Client,
			Effect.map(call => call('flights.events', undefined)),
			Stream.unwrap,
			Stream.scan(
				Function.constant(EMPTY),
				(before: ReadBoard, event: BoardEvent) =>
					({
						cut: event.cut,
						flights: Boolean.match(event.reset || changed(event.flights), {
							onFalse: Function.constant(before.flights),
							onTrue: () => reduceFlights(before.flights, {...event.flights, reset: event.reset})
						}),
						travel: Boolean.match(event.reset || changed(event.travel), {
							onFalse: Function.constant(before.travel),
							onTrue: () => reduceTravel(before.travel, {...event.travel, reset: event.reset})
						})
					}) satisfies ReadBoard
			),
			Stream.drop(1)
		)
		const boardAtoms = Atom.family((account: Account['id']) =>
			Client.runtime.atom(get => {
				if (get(ownerAtom) !== account || get(shell.blocked)) return Stream.never
				const generation = get(shell.credentials)

				return keepValueThroughOutages(
					get,
					events,
					Function.flow(
						Stream.tapCause(
							Function.flow(
								Function.identity<Cause.Cause<FlightsReadFailure>>,
								isDeniedCause,
								Boolean.match({onFalse: () => Effect.void, onTrue: Function.constant(shell.refuseSnapshot(generation))})
							)
						),
						reconnectOnDrop
					)
				)
			})
		)
		const reopen = Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const router = yield* Router.Router
			const start = router.location()
			const generation = registry.get(shell.credentials)
			const copy = yield* Effect.map(snapshot.load, Option.getOrUndefined)
			if (copy === undefined || registry.get(shell.credentials) !== generation) return undefined
			const restored = restoreTrips(copy.value)
			if (
				router.location() === start &&
				start.url === '/' &&
				(yield* device.reopenDefault) &&
				router.location() === start &&
				registry.get(shell.credentials) === generation
			) {
				const route = Option.getOrUndefined(restored.route)
				if (route === undefined) return {board: restored.board, signOut: copy.signOut}
				const target = targetOf(route)
				const board = pipe(
					registry.get(ownerAtom),
					Option.fromUndefinedOr,
					Option.flatMap(owner => AsyncResult.value(registry.get(boardAtoms(owner))))
				)
				if (target === undefined || !Option.exists(board, answer => !hasFlight(answer.flights, target.id))) {
					yield* router.replace(route)
				}
			}
			if (registry.get(shell.credentials) !== generation) return undefined
			return {board: restored.board, signOut: copy.signOut}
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
			if (!active()) return yield* AuthError.make({error: 'access_denied', message: 'The account changed'})
			yield* pipe(
				Effect.flatMap(Client, call => call('push.register', {...phone, kind, token: Redacted.make(token)})),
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
				const accountRecovered = pipe(
					Atom.toStream(shell.account),
					Stream.filter(AsyncResult.isSuccess),
					Stream.changesWith((previous, current) => previous.value === current.value),
					Stream.drop(1),
					Stream.as(undefined)
				)
				const socketRecovered = pipe(
					Atom.toStream(ownerAtom),
					Stream.changes,
					Stream.switchMap(account => {
						if (account === undefined) return Stream.empty
						return pipe(
							Atom.toStream(boardAtoms(account)),
							Stream.scan(
								() => ({dropped: false, recovered: false}),
								(previous, board) => {
									if (AsyncResult.isSuccess(board) && Predicate.hasProperty(board.value, 'cut')) {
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
					})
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
		return {
			account: shell.account,
			boardAtoms,
			check(registry: AtomRegistry.AtomRegistry, id: FlightId) {
				return write(
					registry,
					Effect.flatMap(Client, call => call('tracking.refresh', {id}))
				)
			},
			exclusive,
			generation: shell.credentials,
			owner: ownerAtom,
			refresh(registry: AtomRegistry.AtomRegistry) {
				const account = registry.get(ownerAtom)
				if (account !== undefined) registry.refresh(boardAtoms(account))
			},
			register,
			remember(route: TripsRoute) {
				return Stream.unwrap(
					Effect.gen(function* () {
						const registry = yield* AtomRegistry.AtomRegistry
						const router = yield* Router.Router
						const generation = registry.get(shell.credentials)
						return pipe(
							Atom.toStream(ownerAtom),
							Stream.changes,
							Stream.switchMap(account => {
								if (account === undefined) return Stream.empty
								return Atom.toStream(boardAtoms(account))
							}),
							Stream.filter(AsyncResult.isSuccess),
							Stream.tap(result => {
								if (result.value.cut === undefined || router.location().url !== TripsRoute.print(route)) {
									return Effect.void
								}
								return snapshot.save(generation, savedTrips(result.value, route))
							}),
							Stream.drain
						)
					})
				)
			},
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
							return Effect.fail(FlightsError.make({message: 'Sign in to save a booking.'}))
						}
						return call('flights.save', ticket)
					})
				),
			setTravel: (registry: AtomRegistry.AtomRegistry, row: TravelTime) =>
				write(
					registry,
					Effect.flatMap(Client, call => call('travel.set', row))
				)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

export function reopenBoard<M>(show: (copy?: LocalBoard) => M) {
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

export function keepBoard(route: TripsRoute, ready: boolean) {
	if (!ready || TripsRoute.isAnyOf(['NotFound'])(route)) return undefined
	return Subscription.make('remember', TripsRoute.print(route), () =>
		Stream.unwrap(TripsReads.useSync(reads => reads.remember(route)))
	)
}

export const registering = Stream.unwrap(TripsReads.useSync(reads => Stream.drain(reads.register)))

export const activated = Stream.unwrap(Effect.map(Handset, device => device.activation))

export const tapped = Stream.unwrap(Effect.map(Handset, device => device.notifications))

export function pasted<M>(open: boolean, available: boolean, show: (capture: BookingCapture) => M) {
	return Subscription.make('paste', [open, available] as const, state =>
		Stream.unwrap(Handset.useSync(device => Stream.map(bookingPastes(device, state), show)))
	)
}

export function bookingDrops(available: boolean) {
	return Stream.unwrap(
		Handset.useSync(device => Stream.map(device.drop?.(available) ?? Stream.empty, input => ({dropped: true, input})))
	)
}
