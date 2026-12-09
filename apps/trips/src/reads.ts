import {Array, Cause, Effect, Layer, Option, Predicate, Schema, String, pipe} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command} from 'effect/ui'

import {backOrHome} from '@deslop/components/navigation'
import {WriteError} from '@deslop/runtime/client/protocol'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'

import {Handset, TripsReads} from './board/screen.ts'

import {
	BookingImport,
	DocumentId,
	FlightId,
	FlightsError,
	ImportError,
	TicketSource,
	rejectBookingLink
} from '#flights/contract.ts'
import {ImportIntent, TicketSelection} from '#flights/screen.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'

type Action = typeof Action.Type

export const Action = Schema.TaggedUnion({Delete: {id: FlightId}})

export type FlightsReadFailure = typeof FlightsReadFailure.Type

export const FlightsReadFailure = Schema.Union([
	AuthError,
	FlightsError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type WriteFailure = typeof WriteFailure.Type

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

const Written = Schema.Struct({error: Schema.OptionFromUndefinedOr(WriteCause), saved: Schema.Boolean})

// Runs what the person asked: one at a time, and only while someone is signed in.
export class Run extends Command.Service<Run>()('Trips/Run', {args: {action: Action}, success: Written}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			const handset = yield* Handset
			return (request: {readonly action: Action}) =>
				pipe(
					Action.match(request.action, {
						Delete: input =>
							Effect.matchCause(
								Effect.gen(function* () {
									if (Option.isNone(registry.get(reads.owner))) {
										return yield* FlightsError.make({cause: Option.none(), message: 'Sign in to delete a flight.'})
									}
									if (yield* reads.remove(registry, input.id)) {
										yield* Option.getOrElse(handset.committed, () => Effect.void)
									}
								}),
								{
									onFailure: error => ({error: Option.some(error), saved: false}),
									onSuccess: () => ({error: Option.none(), saved: true})
								}
							)
					}),
					reads.exclusive.withPermitsIfAvailable(1),
					Effect.map(Option.getOrElse(() => ({error: Option.none(), saved: false})))
				)
		})
	)
}

export type ImportOutcome = typeof ImportOutcome.Type

export const ImportOutcome = Schema.TaggedUnion({
	Accepted: {booking: BookingImport},
	Cancelled: {},
	Failed: {error: WriteCause, selection: Schema.OptionFromUndefinedOr(TicketSelection)}
})

export class ImportBooking extends Command.Service<ImportBooking>()('Trips/ImportBooking', {
	args: {intent: ImportIntent},
	success: ImportOutcome
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const device = yield* Handset
			const committed = Option.getOrElse(device.committed, () => Effect.void)
			const registry = yield* AtomRegistry.AtomRegistry

			return request =>
				pipe(
					Effect.gen(function* () {
						const generation = registry.get(reads.generation)
						if (Option.isNone(registry.get(reads.owner))) {
							return yield* FlightsError.make({cause: Option.none(), message: 'Sign in to save a booking.'})
						}
						function send(
							read: Effect.Effect<TicketSource, FlightsError | ImportError>,
							selection: Option.Option<TicketSelection>
						) {
							return read.pipe(
								Effect.flatMap(ticket => reads.save(registry, generation, ticket)),
								Effect.timeoutOrElse({
									duration: '44.5 seconds',
									orElse: () =>
										WriteError.make({
											cause: new Cause.TimeoutError(),
											message: 'Trips did not get an import reply. The booking may have been saved.'
										})
								}),
								Effect.tap(booking => {
									if (Array.isReadonlyArrayNonEmpty(booking.upserted) || booking.receipt.removed.count > 0) {
										return committed
									}
									return Effect.void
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
									FlightsError.make({
										cause: Option.some(cause),
										message: 'Paste booking text, up to 60,000 characters.'
									})
								),
								Option.none()
							)
						}

						const picked = yield* Option.isSome(request.intent.selection)
							? Effect.succeed(request.intent.selection)
							: device.pick
						if (Option.isNone(picked)) return ImportOutcome.cases.Cancelled.make({})
						if (Option.exists(picked.value.generation, chosen => chosen !== generation)) {
							return ImportOutcome.cases.Cancelled.make({})
						}
						return yield* send(picked.value.read, picked)
					}),
					effect => {
						if (
							ImportIntent.isAnyOf(['File'])(request.intent) &&
							Option.exists(request.intent.selection, selection => Option.isSome(selection.generation))
						) {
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
									Text: () => Option.none<TicketSelection>()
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

// Opens a saved ticket PDF or image in QuickLook on iPhone or a browser tab on the web.
export class OpenDocument extends Command.Service<OpenDocument>()('Trips/OpenDocument', {
	args: {id: DocumentId},
	error: WriteFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			const handset = yield* Handset
			return request => Effect.flatMap(reads.document(registry, request.id), doc => handset.openDocument(doc))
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

// The home is the top level, the list of every flight and a flight's page below it.
function routeDepth(route: TripsRoute) {
	if (TripsRoute.isAnyOf(['Home'])(route) && Option.isNone(route.search.pane)) return 0
	return 1
}

// Returning from the list to the home goes back in history when the home is the page before it.
export const navigation = workspaceNavigation(
	TripsRoute,
	route => Option.fromUndefinedOr(routeDepth(route)),
	previous => routeDepth(previous) === 0
)

export const layerTrips = Layer.provideMerge(
	Layer.mergeAll(Run.layer, ImportBooking.layer, Reload.layer, OpenDocument.layer, OpenUrl.layer, CloseFlight.layer),
	TripsReads.layer
)
