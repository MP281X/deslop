import {Array, Cause, DateTime, Equal, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {listOf} from '@deslop/components/format'
import {slide} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	ActOnShare,
	CheckDistance,
	CloseTrip,
	FlightsReadFailure,
	OpenDocument,
	OpenUrl,
	Reload,
	Run,
	ShareAction,
	WriteCause,
	type WriteFailure,
	navigation,
	writeProblem
} from '#reads'

import {Board, DocumentId, FlightId, ReadBoard} from '#flights/contract.ts'
import {QueuedShare, SettledShares, ShareId, changedNumbers, shownBoard} from '#flights/screen.ts'
import {titleOf} from '#flights/shared.ts'
import {
	LocalBoard,
	TripsRoute,
	legRoute,
	flightDisappeared,
	hasFlight,
	home,
	isOpen,
	navigateTo,
	targetOf
} from '#itinerary/contract.ts'

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

export type BoardRead = typeof BoardRead.Type
export const BoardRead = AsyncResult.Schema({error: FlightsReadFailure, success: ReadBoard})

export type Dialog = typeof Dialog.Type
export const Dialog = Schema.TaggedUnion({
	Delete: {id: FlightId, name: Schema.String, pending: Schema.Boolean},
	// Writes that failed: the legs they named, what failed, such as “Couldn’t Delete FR 206 and FR 207”, and why.
	Failure: {failed: Schema.Array(Schema.String), text: Schema.String, title: Schema.String}
})

// How many writes have finished, a delete or a shared booking taken or refused, and how the last one ended: the iPhone plays one haptic for each.
export class Writes extends Schema.Class<Writes, {readonly brand: unique symbol}>('trips/Writes')({
	count: Schema.Finite,
	feedback: Schema.Literals(['error', 'success'])
}) {
	static readonly none = Writes.make({count: 0, feedback: 'success'})

	static after(writes: Writes, feedback: Writes['feedback']) {
		return Writes.make({count: Number.increment(writes.count), feedback})
	}
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Effect UI evolve updates discard the class prototype
export const Model = Schema.Struct({
	account: AccountRead,
	board: BoardRead,
	copy: Schema.OptionFromUndefinedOr(LocalBoard),
	copyReady: Schema.Boolean,
	detailVisible: Schema.Boolean,
	details: Schema.Boolean,
	dialog: Schema.OptionFromUndefinedOr(Dialog),
	document: Schema.OptionFromUndefinedOr(DocumentId),
	error: Schema.OptionFromUndefinedOr(Schema.String),
	// Legs whose intermediate stops are expanded in the timeline; preserved across folds.
	expandedStops: Schema.Array(FlightId),
	// Ticket currently being opened, so the sidebar/toolbar shows in-flight state.
	openingDocument: Schema.OptionFromUndefinedOr(DocumentId),
	// Explicit Past trips disclosure state; None collapses when upcoming trips exist and opens when only past trips exist. Preserved across folds.
	pastOpen: Schema.OptionFromUndefinedOr(Schema.Boolean),
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
	// Legs whose delete is on its way: they leave the board as it is confirmed and come back only if the write fails.
	removing: Schema.Array(FlightId),
	renumbered: Schema.Array(FlightId),
	route: TripsRoute,
	// The tickets this device holds, so trips show which open with no connection.
	savedDocuments: Schema.Array(DocumentId),
	// The bookings shared from other apps that the server has not taken yet.
	shares: Schema.Array(QueuedShare),
	// The first moments after launch passed, so a saved board says it is saved even while the server still answers.
	waited: Schema.Boolean,
	// A foreground wake or an exact gate cutover; the shell clock catches up within a minute.
	woke: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	writes: Writes
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Back: {},
	Board: {result: BoardRead},
	CheckDistance: {latitude: Schema.Finite, longitude: Schema.Finite, name: Schema.String},
	ClosedDialog: {},
	// The iPhone's way back from a ticket to its leg's page.
	ClosedTicket: {},
	// The delete a row's question confirmed, named by its leg, so it holds whichever of the dialog's close and this arrives first.
	ConfirmedDelete: {id: FlightId},
	Deleted: {error: Schema.OptionFromUndefinedOr(WriteCause), id: FlightId, name: Schema.String, saved: Schema.Boolean},
	DetailVisible: {visible: Schema.Boolean},
	Details: {flightId: FlightId},
	DocumentOpened: {error: Schema.OptionFromUndefinedOr(WriteCause), id: DocumentId},
	DropShare: {id: ShareId},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	OpenDocument: {id: DocumentId},
	OpenUrl: {url: Schema.String},
	OpenedDelete: {id: FlightId},
	// The iPhone opens a leg on its page, which lists its tickets; a ticket opens only when chosen there.
	OpenedLeg: {id: FlightId},
	Reachable: {reachable: Schema.Boolean},
	Reopened: {copy: Schema.OptionFromUndefinedOr(LocalBoard)},
	Reported: {error: WriteCause},
	Reread: {foreground: Schema.Boolean},
	RetryShare: {id: ShareId},
	Route: {route: TripsRoute},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	Select: {document: Schema.Option(DocumentId), id: FlightId},
	Shares: {settled: SettledShares},
	ShowList: {},
	TogglePast: {open: Schema.Boolean},
	ToggleStops: {id: FlightId},
	Waited: {}
})

export function ownerOf(account: Model['account']) {
	return Option.map(AsyncResult.value(account), Struct.get('id'))
}

// The delete question on show, if any.
function deleting(dialog: Model['dialog']) {
	return Option.filter(dialog, Dialog.isAnyOf(['Delete']))
}

// The board as it stands once the deletes on their way have landed.
export function shownWithout(model: Parameters<typeof shownBoard>[0] & {readonly removing: readonly FlightId[]}) {
	const read = shownBoard(model)
	if (Array.isReadonlyArrayEmpty(model.removing)) return read
	const removing = HashSet.fromIterable(model.removing)
	return {
		...read,
		snapshot: Option.map(read.snapshot, board =>
			Board.make({
				documents: Array.filter(board.documents, doc => !HashSet.has(removing, doc.flightId)),
				flights: Array.filter(board.flights, flight => !HashSet.has(removing, flight.id))
			})
		)
	}
}

// A failed delete's message: a delete queued behind one that failed can fail too, so one message names every failed leg and each distinct reason.
export function failedDelete(dialog: Model['dialog'], name: string, reason: string) {
	const earlier = Option.filter(dialog, Dialog.isAnyOf(['Failure']))
	const failed = pipe(
		earlier,
		Option.match({onNone: Array.empty<string>, onSome: Struct.get('failed')}),
		Array.append(name)
	)
	return Dialog.cases.Failure.make({
		failed,
		text: Option.match(earlier, {
			onNone: () => reason,
			onSome: found => (String.includes(found.text, reason) ? found.text : `${found.text} ${reason}`)
		}),
		title: `Couldn’t Delete ${listOf(failed)}`
	})
}

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Trips',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: TripsRoute}),
	restore: model =>
		({
			...model,
			copy: Option.none(),
			copyReady: false,
			detailVisible: false,
			details: false,
			dialog: Option.none(),
			document: Option.none(),
			openingDocument: Option.none(),
			reachable: true,
			removing: []
		}) satisfies Model
})

// Sends a queued share again or lets it go, then shows the queue as it is after.
function actOnShare(action: ShareAction) {
	return Command.match(ActOnShare.make({action}), {
		onFailure: error => Message.Reported({error: Cause.fail(error)}),
		onSuccess: settled => Message.Shares({settled})
	})
}

function openFailure(error: WriteFailure) {
	return Message.Reported({error: Cause.fail(error)})
}

function openWallet(id: DocumentId) {
	return Command.match(OpenDocument.make({id}), {
		onFailure: error => Message.DocumentOpened({error: Option.some(Cause.fail(error)), id}),
		onSuccess: () => Message.DocumentOpened({error: Option.none(), id})
	})
}

export const update = {
	Account: ($, message) => {
		if (Equal.equals(ownerOf($.model.account), ownerOf(message.result))) {
			return $.evolve({account: message.result})
		}
		return $.evolve({
			account: message.result,
			board: AsyncResult.initial(),
			details: false,
			dialog: Option.none(),
			document: Option.none(),
			expandedStops: [],
			openingDocument: Option.none(),
			pastOpen: Option.none(),
			removing: [],
			renumbered: []
		})
	},
	Back: $ => $.run(Command.asNoop(CloseTrip.make({}))),
	Board: ($, message) => {
		const board = message.result
		const before = Option.map(shownWithout($.model).snapshot, Struct.get('flights'))
		const renumbered = AsyncResult.isSuccess(board)
			? Option.match(before, {
					onNone: () => $.model.renumbered,
					onSome: flights => changedNumbers(flights, board.value.flights, $.model.renumbered)
				})
			: $.model.renumbered
		// A deleted leg stays hidden until the board itself drops it.
		const removing = AsyncResult.isSuccess(board)
			? Array.filter($.model.removing, id => hasFlight(board.value.flights, id))
			: $.model.removing
		const step = $.evolve({board, removing, renumbered})
		const next = Option.exists(
			deleting($.model.dialog),
			dialog => !dialog.pending && AsyncResult.isSuccess(board) && !hasFlight(board.value.flights, dialog.id)
		)
			? step.evolve({dialog: Option.none()})
			: step
		if (!AsyncResult.isSuccess(board)) return next
		if (!flightDisappeared(board.value.flights, before, targetOf($.model.route))) {
			return next
		}
		return next.run(Command.asNoop(Router.replace(TripsRoute, home)))
	},
	CheckDistance: ($, message) =>
		$.run(
			Command.match(
				CheckDistance.make({latitude: message.latitude, longitude: message.longitude, name: message.name}),
				{onFailure: openFailure, onSuccess: () => Component.noop}
			)
		),
	ClosedDialog: $ => {
		if (Option.exists(deleting($.model.dialog), Struct.get('pending'))) return $.model
		return $.evolve({dialog: Option.none()})
	},
	ClosedTicket: $ => $.evolve({document: Option.none()}),
	// The leg leaves the board as the delete is confirmed; an open leg closes with it.
	ConfirmedDelete: ($, message) => {
		if (!AsyncResult.isSuccess($.model.board)) return $.model
		const flights = $.model.board.value.flights
		return pipe(
			Array.findFirst(flights, item => item.id === message.id),
			Option.filter(() => Option.isSome(ownerOf($.model.account)) && !Array.contains($.model.removing, message.id)),
			Option.match({
				onNone: () => $.evolve({dialog: Option.none()}),
				onSome: found => {
					const removing = Array.append($.model.removing, found.id)
					const sent = $.evolve({dialog: Option.none(), removing}).run(
						Command.map(Run.make({action: Action.cases.Delete.make({id: found.id})}), result =>
							Message.Deleted({error: result.error, id: found.id, name: titleOf(found), saved: result.saved})
						)
					)
					const after = Array.filter(flights, flight => flight.id !== found.id)
					return flightDisappeared(after, Option.some(flights), targetOf($.model.route))
						? sent.run(Command.asNoop(Router.replace(TripsRoute, home)))
						: sent
				}
			})
		)
	},
	// A failed delete puts the leg back and says why; a saved one stays hidden until the board drops it, so it never flashes back.
	Deleted: ($, message) => {
		const removing = Array.filter($.model.removing, id => id !== message.id)
		// The board as shown, a failed read's last answer included: a saved delete stays hidden while that still lists it.
		const listed = Option.exists(shownBoard($.model).snapshot, board => hasFlight(board.flights, message.id))
		return Option.match(message.error, {
			onNone: () =>
				$.evolve({
					removing: message.saved && listed ? $.model.removing : removing,
					writes: message.saved ? Writes.after($.model.writes, 'success') : $.model.writes
				}),
			onSome: error =>
				$.evolve({
					dialog: Option.some(failedDelete($.model.dialog, message.name, writeProblem(error))),
					removing,
					writes: Writes.after($.model.writes, 'error')
				})
		})
	},
	DetailVisible: ($, message) => $.evolve({detailVisible: message.visible}),
	Details: ($, message) => {
		const step = $.evolve({details: !$.model.details})
		return isOpen($.model.route) ? step : step.run(navigateTo($.model.route, legRoute(message.flightId)))
	},
	DocumentOpened: ($, message) => {
		const cleared = Option.contains($.model.openingDocument, message.id)
			? Option.none<DocumentId>()
			: $.model.openingDocument
		return Option.match(message.error, {
			onNone: () => $.evolve({openingDocument: cleared}),
			onSome: error => $.evolve({error: Option.some(writeProblem(error)), openingDocument: cleared})
		})
	},
	DropShare: ($, message) => $.run(actOnShare(ShareAction.cases.Drop.make({id: message.id}))),
	GateExpired: ($, message) =>
		$.evolve({
			woke: Option.some(
				DateTime.max(
					message.now,
					Option.getOrElse($.model.woke, () => message.now)
				)
			)
		}),
	OpenDocument: ($, message) =>
		$.evolve({error: Option.none(), openingDocument: Option.some(message.id)}).run(openWallet(message.id)),
	OpenUrl: ($, message) =>
		$.run(Command.match(OpenUrl.make({url: message.url}), {onFailure: openFailure, onSuccess: () => Component.noop})),
	OpenedDelete: ($, message) => {
		if (!AsyncResult.isSuccess($.model.board)) return $.model
		if (Option.isNone(ownerOf($.model.account)) || Option.isSome($.model.dialog)) {
			return $.model
		}
		return pipe(
			$.model.board.value.flights,
			Array.findFirst(item => item.id === message.id),
			Option.match({
				onNone: () => $.model,
				onSome: found =>
					$.evolve({
						dialog: Option.some(Dialog.cases.Delete.make({id: found.id, name: titleOf(found), pending: false}))
					})
			})
		)
	},
	OpenedLeg: ($, message) => {
		const page = $.evolve({document: Option.none()})
		return TripsRoute.isAnyOf(['Leg'])($.model.route) && Option.contains(targetOf($.model.route), message.id)
			? page
			: page.run(navigateTo($.model.route, legRoute(message.id)))
	},
	Reachable: ($, message) => $.evolve({reachable: message.reachable}),
	Reopened: ($, message) => $.evolve({copy: message.copy, copyReady: true}),
	Reported: ($, message) => $.evolve({error: Option.some(writeProblem(message.error))}),
	Reread: ($, message) => {
		const step = $.evolve({error: Option.none(), woke: Option.some(DateTime.nowUnsafe())})
		if (message.foreground) return step.run(Command.asNoop(Reload.make({})))
		return step
	},
	RetryShare: ($, message) =>
		$.evolve({
			shares: Array.map($.model.shares, share =>
				share.id === message.id ? QueuedShare.make(Struct.assign(share, {cause: '', state: 'sending' as const})) : share
			)
		}).run(actOnShare(ShareAction.cases.Retry.make({id: message.id}))),
	Route: ($, message) =>
		slide(
			$.evolve({
				...(Option.exists($.model.dialog, Dialog.isAnyOf(['Failure'])) && {dialog: Option.none()}),
				...(isOpen($.model.route) &&
					!Equal.equals(targetOf($.model.route), targetOf(message.route)) && {details: false, document: Option.none()}),
				route: message.route
			}),
			isOpen,
			$.model.route,
			message.route
		),
	SavedDocuments: ($, message) => $.evolve({savedDocuments: message.ids}),
	Select: ($, message) => {
		const selected = $.evolve({details: false, document: message.document})
		const step =
			TripsRoute.isAnyOf(['Leg'])($.model.route) && Option.contains(targetOf($.model.route), message.id)
				? selected
				: selected.run(navigateTo($.model.route, legRoute(message.id)))
		const read = shownWithout($.model)
		return pipe(
			read.snapshot,
			Option.map(board =>
				Array.filter(
					board.documents,
					doc =>
						doc.flightId === message.id &&
						(Option.isNone(message.document) || Option.contains(message.document, doc.id))
				)
			),
			Option.filter(documents => documents.length === 1),
			Option.flatMap(Array.head),
			Option.filter(
				doc =>
					doc.mime === 'application/vnd.apple.pkpass' && (!read.local || Array.contains($.model.savedDocuments, doc.id))
			),
			Option.match({
				onNone: () => step,
				onSome: doc => step.evolve({openingDocument: Option.some(doc.id)}).run(openWallet(doc.id))
			})
		)
	},
	// A share the server took is a finished write, and so is one that newly failed.
	Shares: ($, message) => {
		const failed = Array.filter(
			message.settled.queued,
			share =>
				share.state !== 'sending' &&
				!Array.some($.model.shares, before => before.id === share.id && before.state === share.state)
		)
		if (message.settled.accepted > 0) {
			return $.evolve({shares: message.settled.queued, writes: Writes.after($.model.writes, 'success')})
		}
		if (Array.isReadonlyArrayNonEmpty(failed)) {
			return $.evolve({shares: message.settled.queued, writes: Writes.after($.model.writes, 'error')})
		}
		return $.evolve({shares: message.settled.queued})
	},
	// The web breadcrumb always opens the trips list.
	ShowList: $ => $.run(navigation.issue('back', $.model.route, home)),
	TogglePast: ($, message) => $.evolve({pastOpen: Option.some(message.open)}),
	ToggleStops: ($, message) =>
		$.evolve({
			expandedStops: Array.contains($.model.expandedStops, message.id)
				? Array.filter($.model.expandedStops, id => id !== message.id)
				: Array.append($.model.expandedStops, message.id)
		}),
	Waited: $ => $.evolve({waited: true})
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>
