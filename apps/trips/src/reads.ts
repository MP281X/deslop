import {Cause, Effect, Layer, Option, Predicate, Schema, String, pipe} from 'effect'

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
import {PickedBooking, ImportIntent, SettledShares, ShareId, TicketSelection} from '#flights/screen.ts'
import {TripsRoute, home} from '#itinerary/contract.ts'

export type Action = typeof Action.Type
export const Action = Schema.TaggedUnion({Delete: {id: FlightId}})

export type FlightsReadFailure = typeof FlightsReadFailure.Type
export const FlightsReadFailure = Schema.Union([
	AuthError,
	FlightsError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type WriteFailure = typeof WriteFailure.Type
export const WriteFailure = Schema.Union([FlightsReadFailure, ImportError, WriteError])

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
class Written extends Schema.Class<Written, {readonly brand: unique symbol}>('trips/Written')({
	error: Schema.OptionFromUndefinedOr(WriteCause),
	saved: Schema.Boolean
}) {}

// Runs what the person asked: one at a time, and only while someone is signed in.
export class Run extends Command.Service<Run>()('Trips/Run', {args: {action: Action}, success: Written}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* TripsReads
			const registry = yield* AtomRegistry.AtomRegistry
			return (request: {readonly action: Action}) =>
				pipe(
					Action.match(request.action, {
						Delete: input =>
							Effect.matchCause(
								Effect.gen(function* () {
									if (Option.isNone(registry.get(reads.owner))) {
										return yield* FlightsError.make({message: 'Sign in to delete a flight.'})
									}
									yield* reads.remove(input.id)
								}),
								{
									onFailure: error => Written.make({error: Option.some(error), saved: false}),
									onSuccess: () => Written.make({error: Option.none(), saved: true})
								}
							)
					}),
					reads.exclusive.withPermitsIfAvailable(1),
					Effect.map(Option.getOrElse(() => Written.make({error: Option.none(), saved: false})))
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
			const registry = yield* AtomRegistry.AtomRegistry

			return request =>
				pipe(
					Effect.gen(function* () {
						const generation = registry.get(reads.generation)
						if (Option.isNone(registry.get(reads.owner))) {
							return yield* FlightsError.make({message: 'Sign in to save a booking.'})
						}
						function send(file: PickedBooking) {
							return file.read.pipe(
								Effect.flatMap(ticket => reads.save(registry, generation, {id: file.id, source: ticket})),
								Effect.timeoutOrElse({
									duration: '44.5 seconds',
									orElse: () =>
										WriteError.make({
											cause: new Cause.TimeoutError(),
											message: 'Trips did not get an import reply. The booking may have been saved.',
											outcome: 'uncertain'
										})
								}),
								Effect.matchCause({
									onFailure: error => ImportOutcome.cases.Failed.make({error, selection: Option.some(file)}),
									onSuccess: booking => ImportOutcome.cases.Accepted.make({booking})
								})
							)
						}
						if (ImportIntent.isAnyOf(['Several'])(request.intent)) {
							return yield* FlightsError.make({message: 'Paste one file at a time.'})
						}
						if (ImportIntent.isAnyOf(['Text'])(request.intent)) {
							const text = String.trim(request.intent.text)
							yield* rejectBookingLink(text)
							return yield* send(
								new PickedBooking(
									Effect.mapError(TicketSource.cases.text.makeEffect({text}), cause =>
										FlightsError.make({
											cause: Option.some(cause),
											message: 'Paste booking text, up to 60,000 characters.'
										})
									),
									Option.some(text)
								)
							)
						}

						if (Option.isNone(request.intent.selection)) return ImportOutcome.cases.Cancelled.make({})
						return yield* send(request.intent.selection.value)
					}),
					reads.exclusive.withPermitsIfAvailable(1),
					Effect.match({
						onFailure: error =>
							ImportOutcome.cases.Failed.make({
								error: Cause.fail(error),
								selection: ImportIntent.match(request.intent, {
									File: intent => intent.selection,
									Several: () => Option.none<TicketSelection>(),
									Text: () => Option.none<TicketSelection>()
								})
							}),
						onSuccess: result => Option.getOrElse(result, () => ImportOutcome.cases.Cancelled.make({}))
					})
				)
		})
	)
}

// What is asked of a booking the iPhone queued from another app: send it again now, or let it go.
export type ShareAction = typeof ShareAction.Type
export const ShareAction = Schema.TaggedUnion({Drop: {id: ShareId}, Retry: {id: ShareId}})

// Acts on a queued share, then answers what the queue holds after it.
export class ActOnShare extends Command.Service<ActOnShare>()('Trips/ActOnShare', {
	args: {action: ShareAction},
	error: FlightsError,
	success: SettledShares
}) {
	static readonly layer = this.toLayer(
		Effect.map(
			Handset,
			device => (request: {readonly action: ShareAction}) =>
				Option.match(device.shares, {
					onNone: () => Effect.succeed(SettledShares.make({accepted: 0, queued: []})),
					onSome: queue =>
						Effect.andThen(
							ShareAction.match(request.action, {
								Drop: found => queue.drop(found.id),
								Retry: found => queue.retry(found.id)
							}),
							queue.settle
						)
				})
		)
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
			const handset = yield* Handset
			return request => handset.openDocument(request.id, reads.document(request.id))
		})
	)
}

export class CheckDistance extends Command.Service<CheckDistance>()('Trips/CheckDistance', {
	args: {latitude: Schema.Finite, longitude: Schema.Finite, name: Schema.String},
	error: FlightsError
}) {
	static readonly layer = this.toLayer(Effect.map(Handset, device => request => device.checkDistance(request)))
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
	Layer.mergeAll(
		Run.layer,
		ImportBooking.layer,
		ActOnShare.layer,
		Reload.layer,
		OpenDocument.layer,
		CheckDistance.layer,
		OpenUrl.layer,
		CloseFlight.layer
	),
	TripsReads.layer
)
