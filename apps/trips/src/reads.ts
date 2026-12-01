import {Command, Route} from '@effect/ui'

import {
	Array,
	Boolean,
	Cause,
	Context,
	Deferred,
	Effect,
	Fiber,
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

import {backOrHome} from '@deslop/components/navigation'
import {isDeniedCause, isDropped, keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'
import {WriteError, writeOutcome} from '@deslop/runtime/client/protocol'
import {observePushTokens} from '@deslop/runtime/client/push'
import {Shell} from '@deslop/runtime/client/shell'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, UserId, isDenied} from '@deslop/runtime/shared/auth'
import {listReducer} from '@deslop/runtime/shared/list'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {
	Board,
	BookingImport,
	FlightId,
	FlightsError,
	ImportError,
	TicketSource,
	TravelTime,
	rejectBookingLink
} from '#flights/contract.ts'
import type {BoardEvent, Flight, ReadBoard} from '#flights/contract.ts'
import {TicketSelection} from '#flights/screen.ts'
import type {BookingDraft} from '#flights/screen.ts'
import {byDeparture} from '#flights/shared.ts'
import {PhoneId, PushBundle} from '#push/contract.ts'
import type {Device} from '#push/contract.ts'

const EMPTY: Board = {flights: [], travel: []}

const search = {pane: Schema.optionalKey(Schema.Literals(['list', 'detail']))}
export type TripsRoute = typeof TripsRoute.Type
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {params: {id: FlightId}, search}),
	Flight: Route.make('/flight/:id', {params: {id: FlightId}, search}),
	Home: Route.make('/', {search}),
	NotFound: Route.make('/*')
})

export function flightRoute(id: FlightId) {
	return TripsRoute.Flight({params: {id}, search: {}})
}

// The flight a route opens, and whether it is the day the Live Activity links to.
export function targetOf(route: TripsRoute) {
	if (!TripsRoute.isAnyOf(['Day', 'Flight'])(route)) return undefined
	return {day: TripsRoute.isAnyOf(['Day'])(route), id: route.params.id}
}

export function isOpen(route: TripsRoute) {
	return targetOf(route) !== undefined
}

export function hasFlight(flights: readonly Flight[], id: FlightId) {
	return Array.some(flights, flight => flight.id === id)
}

type Cached = typeof Cached.Type
const Cached = Schema.fromJsonString(Schema.Struct({account: UserId, board: Board, version: Schema.Literal(1)}))

// The board kept on the iPhone for a start without a network.
export type BoardCache = {
	readonly clear: Effect.Effect<void>
	readonly read: Effect.Effect<Option.Option<string>>
	readonly write: (text: string) => Effect.Effect<void>
}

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
		readonly cache: Option.Option<BoardCache>
		readonly notifications: Stream.Stream<Tap>
		readonly openUrl: (url: string) => Effect.Effect<void, FlightsError>
		readonly paste: Stream.Stream<TicketSelection>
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

function foldBoard<E, R>(events: Stream.Stream<BoardEvent, E, R>) {
	return pipe(events, Stream.scan(Function.constant(EMPTY), reduceBoard), Stream.drop(1))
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
	const boardAtoms = Atom.family((account: UserId) =>
		Client.runtime.atom(get => {
			if (get(ownerAtom) !== account || get(shell.blocked)) return Stream.never
			const generation = get(shell.credentials)
			// Fold each connection's deltas before recovering the read, so only a real flight snapshot can lift a refusal.
			const live = foldBoard(Stream.unwrap(Effect.map(Client, call => call('flights.events', undefined))))
			return Option.match(device.cache, {
				onNone: () => keepValueThroughOutages(get, live, reconnectOnDrop),
				onSome: cache => {
					const watched = keepValueThroughOutages(
						get,
						pipe(
							live,
							Stream.tap(board =>
								Effect.ignore(
									shell.commit(
										generation,
										Effect.flatMap(Schema.encodeEffect(Cached)({account, board, version: 1}), cache.write)
									),
									{log: 'Warn', message: 'The offline board could not be saved'}
								)
							),
							Stream.tapCause(cause => {
								if (isDeniedCause(cause)) {
									return Effect.ignore(shell.commit(generation, cache.clear), {
										log: 'Warn',
										message: 'The refused offline board could not be cleared'
									})
								}
								return Effect.void
							})
						),
						reconnectOnDrop
					)
					// Only a cold board reads the disk. In particular Retry must not replay it over a refusal.
					if (
						Option.exists(get.self<AsyncResult.AsyncResult<ReadBoard, FlightsReadFailure>>(), AsyncResult.isNotInitial)
					) {
						return watched
					}
					return pipe(
						cache.read,
						Effect.map(text =>
							pipe(
								text,
								Option.flatMap(Schema.decodeOption(Cached)),
								Option.filter(copy => copy.account === account),
								Option.map(copy => copy.board),
								Option.toArray
							)
						),
						Stream.fromEffect,
						Stream.flattenIterable,
						Stream.concat(watched)
					)
				}
			})
		})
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
	// Reads the board and travel times again when the iPhone comes to the front.
	function refresh(registry: AtomRegistry.AtomRegistry) {
		const account = registry.get(ownerAtom)
		if (account !== undefined) registry.refresh(boardAtoms(account))
	}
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
		exclusive,
		generation: shell.credentials,
		owner: ownerAtom,
		refresh,
		register,
		remove: (registry: AtomRegistry.AtomRegistry, id: FlightId) =>
			write(
				registry,
				Effect.flatMap(Client, call => call('flights.remove', {id}))
			),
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

export class TripsReads extends Context.Service<TripsReads, ReturnType<typeof makeReads>>()(
	'@deslop/trips/reads/TripsReads'
) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			return makeReads(yield* Shell, yield* Handset, yield* Semaphore.make(1))
		})
	)
}

// The registration of this iPhone's tokens, running while someone is signed in.
export const registering = Stream.unwrap(TripsReads.useSync(reads => Stream.drain(reads.register)))

// Each time the app comes to the front.
export const activated = Stream.unwrap(Effect.map(Handset, device => device.activation))
export const tapped = Stream.unwrap(Effect.map(Handset, device => device.notifications))
export const pasted = Stream.unwrap(Effect.map(Handset, device => device.paste))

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

export type ImportIntent = typeof ImportIntent.Type
export const ImportIntent = Schema.TaggedUnion({
	File: {selection: Schema.UndefinedOr(TicketSelection)},
	Text: {text: Schema.String}
})

export function intentOf(paste: BookingDraft) {
	return Option.match(Option.fromUndefinedOr(paste.selection), {
		onNone: () => ImportIntent.cases.Text.make({text: paste.text}),
		onSome: selection => ImportIntent.cases.File.make({selection})
	})
}

// Expo cannot cancel the JPEG save. Stop waiting on interruption, but let its bracket release the file once it arrives.
export function finishBookingImage<A, E>(conversion: Effect.Effect<A, E>) {
	return Effect.acquireUseRelease(Effect.forkDetach(conversion), Fiber.join, fiber =>
		Effect.sync(() => fiber.interruptUnsafe())
	)
}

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
							onSome: selection => send(selection.read, selection)
						})
					}),
					reads.exclusive.withPermitsIfAvailable(1),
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
	static readonly layer = this.toLayer(backOrHome(TripsRoute.Home({search: {}})))
}

// Trips' own part of what a host mounts on: its reads, and the commands that run on them and on the device.
export const layerTrips = Layer.provideMerge(
	Layer.mergeAll(Run.layer, ImportBooking.layer, Reload.layer, OpenUrl.layer, CloseFlight.layer),
	TripsReads.layer
)
