import {Command, Router, Subscription} from '@effect/ui'

import {
	Array,
	Boolean,
	Cause,
	Context,
	Deferred,
	Effect,
	Filter,
	Function,
	Layer,
	Option,
	Order,
	Predicate,
	Redacted,
	Schema,
	Semaphore,
	Stream,
	String,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import type {ClipboardOffers} from '@deslop/components/native/clipboard'
import {backOrHome} from '@deslop/components/navigation'
import {isDeniedCause, isDropped, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {observePushTokens} from '@deslop/runtime/client/push'
import {Shell} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, isDenied} from '@deslop/runtime/shared/auth'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import type {Account} from '@deslop/runtime/shared/schema'

import {RpcContracts} from '#contracts'

import {
	BookingImport,
	FlightId,
	FlightsError,
	ImportError,
	TicketSource,
	TravelTime,
	rejectBookingLink
} from '#flights/contract.ts'
import type {BoardEvent, Flight, ReadBoard} from '#flights/contract.ts'
import type {BookingCapture} from '#flights/screen.ts'
import {ImportIntent, TicketSelection, bookingPastes} from '#flights/screen.ts'
import {byDeparture} from '#flights/shared.ts'
import {SavedTrips, TripsRoute, hasFlight, home, restoreTrips, savedTrips, targetOf} from '#itinerary/contract.ts'
import type {LocalBoard} from '#itinerary/contract.ts'
import {PhoneId, PushBundle} from '#push/contract.ts'
import type {Device} from '#push/contract.ts'
import {trackerLayer} from '#tracking/screen.ts'

const EMPTY: ReadBoard = {flights: [], travel: []}
export type PushPhone = typeof PushPhone.Type
export const PushPhone = Schema.Struct({bundle: PushBundle, phone: PhoneId})

// The phone's bundle is fixed for this mount. Each Auth generation owns two independent token lanes.
// fallow-ignore-next-line unused-export -- Logic tests run the token lanes with only native events and registration answers.
export function registerPhone<E, R, R2>(
	source: {
		readonly alerts: Stream.Stream<{readonly value: unknown}>
		readonly device: Effect.Effect<PushPhone, FlightsError>
		readonly starts: Stream.Stream<{readonly value: unknown}>
	},
	signedIn: Stream.Stream<Option.Option<number>, never, R2>,
	recovered: Stream.Stream<void, never, R2>,
	register: (phone: PushPhone, generation: number, kind: Device['kind'], token: ApnsToken) => Effect.Effect<void, E, R>
) {
	return pipe(
		signedIn,
		Stream.changes,
		Stream.switchMap(
			Option.match({
				onNone: () => Stream.empty,
				onSome: generation =>
					Stream.unwrap(
						Effect.gen(function* () {
							const refused = yield* Deferred.make<void>()
							function registerKind(phone: PushPhone, kind: Device['kind'], token: ApnsToken) {
								return Effect.tapError(register(phone, generation, kind, token), error => {
									if (!isDenied(error)) return Effect.void
									return Deferred.succeed(refused, undefined)
								})
							}
							return pipe(
								Stream.concat(Stream.make(undefined), recovered),
								Stream.mapEffect(() => Effect.option(source.device)),
								Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
								Stream.take(1),
								Stream.flatMap(phone =>
									Stream.merge(
										observePushTokens(source.alerts, recovered, token => registerKind(phone, 'alert', token)),
										observePushTokens(source.starts, recovered, token => registerKind(phone, 'start', token))
									)
								),
								Stream.interruptWhen(Deferred.await(refused))
							)
						})
					)
			})
		)
	)
}

// A flight a notification opens, and the link its action leads to.
export type Tap = {readonly route: TripsRoute; readonly url: Option.Option<string>}

// What each host does on its own: the iPhone keeps the board and registers for push, the web reads pasted files.
export class Handset extends Context.Service<
	Handset,
	{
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
>()('@deslop/trips/reads/Handset') {}

const reduceFlights = listReducer(byDeparture, (flight: Flight) => flight.id)
const reduceTravel = listReducer(
	Order.mapInput(String.Order, (row: TravelTime) => row.airport),
	row => row.airport
)

function changed(patch: {removed: readonly string[]; upserted: readonly unknown[]}) {
	return Array.isReadonlyArrayNonEmpty(patch.removed) || Array.isReadonlyArrayNonEmpty(patch.upserted)
}

function reduceBoard(before: ReadBoard, event: BoardEvent) {
	return {
		cut: event.cut,
		flights: Boolean.match(event.reset || changed(event.flights), {
			onFalse: Function.constant(before.flights),
			onTrue: () => reduceFlights(before.flights, {...event.flights, reset: event.reset})
		}),
		travel: Boolean.match(event.reset || changed(event.travel), {
			onFalse: Function.constant(before.travel),
			onTrue: () => reduceTravel(before.travel, {...event.travel, reset: event.reset})
		})
	} satisfies ReadBoard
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

function makeReads(
	shell: Context.Service.Shape<typeof Shell>,
	device: Context.Service.Shape<typeof Handset>,
	exclusive: Semaphore.Semaphore
) {
	class Client extends AtomRpc.Service<Client>()('Trips/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const ownerAtom = Atom.map(shell.account, result =>
		Option.getOrUndefined(Option.map(AsyncResult.value(result), user => user.id))
	)
	const snapshot = shell.snapshot(SavedTrips)
	const boardAtoms = Atom.family((account: Account['id']) =>
		Client.runtime.atom(get => {
			if (get(ownerAtom) !== account || get(shell.blocked)) return Stream.never
			const generation = get(shell.credentials)

			return keepValueThroughOutages(
				get,
				pipe(
					Client,
					Effect.map(call => call('flights.events', undefined)),
					Stream.unwrap,
					Stream.scan(Function.constant(EMPTY), reduceBoard),
					Stream.drop(1)
				),
				source =>
					pipe(
						source,
						Stream.tapCause(cause => {
							if (!isDeniedCause(cause)) return Effect.void
							return shell.refuseSnapshot(generation)
						}),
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
	function remember(route: TripsRoute) {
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
						if (result.value.cut === undefined || router.location().url !== TripsRoute.print(route)) return Effect.void
						return snapshot.save(generation, savedTrips(result.value, route))
					}),
					Stream.drain
				)
			})
		)
	}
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
			Effect.onError(cause =>
				Effect.sync(() => {
					if (isDeniedCause(cause) && active()) shell.recheck()
				})
			)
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
		remember,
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
			write(registry, Effect.asVoid(Effect.flatMap(Client, call => call('travel.set', row))))
	}
}

export class TripsReads extends Context.Service<TripsReads>()('@deslop/trips/reads/TripsReads', {
	make: Effect.gen(function* () {
		return makeReads(yield* Shell, yield* Handset, yield* Semaphore.make(1))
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

type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({Delete: {id: FlightId}, TripTime: {row: TravelTime}})

type FlightsReadFailure = typeof FlightsReadFailure.Type
export const FlightsReadFailure = Schema.Union([
	AuthError,
	FlightsError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

type WriteFailure = typeof WriteFailure.Type
const WriteFailure = Schema.Union([FlightsReadFailure, ImportError, WriteError])
export type WriteCause = typeof WriteCause.Type
export const WriteCause = Schema.Cause(WriteFailure, Schema.Defect())

export function writeProblem(cause: WriteCause) {
	return Option.match(Cause.findErrorOption(cause), {
		onNone: () => {
			const defect = Cause.squash(cause)
			if (Predicate.isError(defect)) return defect.message
			return Cause.pretty(cause)
		},
		onSome: error => error.message
	})
}

// Neither a failure nor a save when the person left the picker alone.
type Written = typeof Written.Type
const Written = Schema.Struct({error: Schema.UndefinedOr(WriteCause), saved: Schema.Boolean})

// Runs what the person asked: one at a time, and only while someone is signed in.
export class Run extends Command.Service<Run>()('Trips/Run', {args: {action: Action}, success: Written}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			function write(run: Effect.Effect<void, WriteFailure>, signIn: string) {
				return Effect.matchCause(
					Effect.gen(function* () {
						if (registry.get(reads.owner) === undefined) return yield* FlightsError.make({message: signIn})
						yield* run
					}),
					{onFailure: error => ({error, saved: false}), onSuccess: () => ({error: undefined, saved: true})}
				)
			}
			return (request: {readonly action: Action}) =>
				pipe(
					Action.match(request.action, {
						Delete: input => write(reads.remove(registry, input.id), 'Sign in to delete a flight.'),
						TripTime: input => write(reads.setTravel(registry, input.row), 'Sign in to save a booking.')
					}),
					reads.exclusive.withPermitsIfAvailable(1),
					Effect.map(Option.getOrElse(() => ({error: undefined, saved: false})))
				)
		})
	)
}

export type ImportOutcome = typeof ImportOutcome.Type
export const ImportOutcome = Schema.TaggedUnion({
	Accepted: {booking: BookingImport},
	Cancelled: {},
	Failed: {error: WriteCause, selection: Schema.UndefinedOr(TicketSelection)}
})

export class ImportBooking extends Command.Service<ImportBooking>()('Trips/ImportBooking', {
	args: {intent: ImportIntent},
	success: ImportOutcome
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const device = yield* Handset
			const registry = yield* AtomRegistry.AtomRegistry

			return request =>
				pipe(
					Effect.gen(function* () {
						const generation = registry.get(reads.generation)
						if (registry.get(reads.owner) === undefined) {
							return yield* FlightsError.make({message: 'Sign in to save a booking.'})
						}
						function send(read: Effect.Effect<TicketSource, FlightsError | ImportError>, selection?: TicketSelection) {
							return pipe(
								read,
								Effect.flatMap(ticket => reads.save(registry, generation, ticket)),
								Effect.timeoutOrElse({
									duration: '44.5 seconds',
									orElse: () =>
										WriteError.make({
											cause: new Cause.TimeoutError(),
											message: 'Trips did not get an import reply. The booking may have been saved.'
										})
								}),
								Effect.matchCause({
									onFailure: error => ImportOutcome.cases.Failed.make({error, selection}),
									onSuccess: booking => ImportOutcome.cases.Accepted.make({booking})
								})
							)
						}
						if (ImportIntent.isAnyOf(['Text'])(request.intent)) {
							yield* rejectBookingLink(request.intent.text)
							return yield* send(
								Effect.mapError(TicketSource.cases.text.makeEffect({text: String.trim(request.intent.text)}), cause =>
									FlightsError.make({cause, message: 'Paste booking text, up to 60,000 characters.'})
								)
							)
						}
						const picked = yield* Option.match(Option.fromUndefinedOr(request.intent.selection), {
							onNone: () => device.pick,
							onSome: Effect.succeedSome
						})
						return yield* Option.match(picked, {
							onNone: () => Effect.succeed(ImportOutcome.cases.Cancelled.make({})),
							onSome: selection => {
								if (selection.generation !== undefined && selection.generation !== generation) {
									return Effect.succeed(ImportOutcome.cases.Cancelled.make({}))
								}
								return send(selection.read, selection)
							}
						})
					}),
					effect => {
						if (ImportIntent.isAnyOf(['File'])(request.intent) && request.intent.selection?.generation !== undefined) {
							return Effect.asSome(reads.exclusive.withPermit(effect))
						}
						return reads.exclusive.withPermitsIfAvailable(1)(effect)
					},
					Effect.match({
						onFailure: error =>
							ImportOutcome.cases.Failed.make({
								error: Cause.fail(error),
								selection: ImportIntent.match(request.intent, {
									File: intent => intent.selection,
									Text: Function.constUndefined
								})
							}),
						onSuccess: result => Option.getOrElse(result, () => ImportOutcome.cases.Cancelled.make({}))
					})
				)
		})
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

// Opens a link in the host, and says what went wrong, if anything.
export class OpenUrl extends Command.Service<OpenUrl>()('Trips/OpenUrl', {
	args: {url: Schema.String},
	error: FlightsError
}) {
	static readonly layer = this.toLayer(Effect.map(Handset, device => request => device.openUrl(request.url)))
}

// Back from a flight: one step in the history, or the list itself when the flight was the way in.
export class CloseFlight extends Command.Service<CloseFlight>()('Trips/CloseFlight', {args: {}}) {
	static readonly layer = this.toLayer(backOrHome(home))
}

const commands = Layer.mergeAll(Run.layer, ImportBooking.layer, Reload.layer, OpenUrl.layer, CloseFlight.layer)
export const layerTrips = pipe(commands, Layer.merge(trackerLayer(TripsReads)), Layer.provideMerge(TripsReads.layer))
