import {Array, Cause, DateTime, Equal, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {listOf} from '@deslop/components/format'
import {
	NO_DELETIONS,
	deleteAnswered,
	deleteRow,
	deletionsOf,
	rowsRead,
	shownRows,
	undoAnswered,
	undoDelete,
	undoExpired
} from '@deslop/components/undo'
import {DeleteProblem} from '@deslop/runtime/client/deletes'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	ActOnShare,
	Delete,
	FlightsReadFailure,
	OpenDocument,
	OpenUrl,
	Reload,
	ShareAction,
	WriteCause,
	writeProblem
} from '#reads'

import {journeyOf, onBoard} from '#connections/shared.ts'
import {Board, DocumentId, Flight, FlightId, ReadBoard} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'
import {QueuedShare, SettledShares, ShareId, shownBoard} from '#flights/screen.ts'
import {titleOf} from '#flights/shared.ts'
import {
	LocalBoard,
	TripsRoute,
	dayRoute,
	flightDisappeared,
	hasFlight,
	home,
	navigateTo,
	targetOf,
	ticketLinkOf
} from '#itinerary/contract.ts'

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

export type BoardRead = typeof BoardRead.Type
export const BoardRead = AsyncResult.Schema({error: FlightsReadFailure, success: ReadBoard})

// Writes that failed: the legs whose delete did, what failed, such as “Couldn’t delete FR 206 and FR 207”, and why.
export class Failure extends Schema.Class<Failure, {readonly brand: unique symbol}>('trips/Failure')({
	failed: Schema.Array(Schema.String),
	text: Schema.String,
	title: Schema.String
}) {}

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
	// The trains on their way out, or back.
	deletions: deletionsOf(Flight),
	document: Schema.OptionFromUndefinedOr(DocumentId),
	error: Schema.OptionFromUndefinedOr(Schema.String),
	failure: Schema.OptionFromUndefinedOr(Failure),
	// The trips opened where they stand on the line, by any of their trains, besides the one on show.
	opened: Schema.Array(FlightId),
	// Ticket currently being opened, so its menu shows in-flight state.
	openingDocument: Schema.OptionFromUndefinedOr(DocumentId),
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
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
	ClosedFailure: {},
	// The iPhone's way back from a ticket to its leg's page.
	ClosedTicket: {},
	// Deletes a train at the tap, with Undo to take it back.
	DeleteLeg: {id: FlightId},
	Deleted: {attempt: Schema.Int, problem: Schema.Option(DeleteProblem)},
	DocumentOpened: {error: Schema.OptionFromUndefinedOr(WriteCause), id: DocumentId},
	DropShare: {id: ShareId},
	// Folds a trip opened on the line back to its row.
	FoldedTrip: {id: FlightId},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	OpenDocument: {id: DocumentId},
	OpenUrl: {url: Schema.String},
	// Puts a trip on show: where it stands, beside those already open, or `alone`, as a date in the iPhone's sidebar goes from trip to trip.
	OpenedTrip: {alone: Schema.Boolean, id: FlightId},
	Reachable: {reachable: Schema.Boolean},
	Reopened: {copy: Schema.OptionFromUndefinedOr(LocalBoard)},
	Reported: {error: WriteCause},
	Reread: {foreground: Schema.Boolean},
	Restored: {attempt: Schema.Int, problem: Schema.Option(DeleteProblem)},
	RetryShare: {id: ShareId},
	Route: {route: TripsRoute},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	// Opens a ticket over the trip, as it was sent.
	Select: {id: DocumentId},
	Shares: {settled: SettledShares},
	Undo: {attempt: Schema.Int},
	UndoExpired: {attempt: Schema.Int},
	Waited: {}
})

// Where an open trip goes once the train it was opened by is gone: to another train of the same trip still on the board, else home, where the next trip stands open.
export function afterLoss(before: FlightList, after: FlightList, id: FlightId, now: DateTime.Utc) {
	return pipe(
		Array.findFirst(before, flight => flight.id === id),
		Option.flatMap(lost => journeyOf(before, lost)),
		Option.flatMap(Array.findFirst(flight => flight.id !== id && onBoard(flight, now) && hasFlight(after, flight.id))),
		Option.match({onNone: () => home, onSome: flight => dayRoute(flight.id)})
	)
}

export function ownerOf(account: Model['account']) {
	return Option.map(AsyncResult.value(account), Struct.get('id'))
}

// The board without the trains just deleted, and with an undone one back in its place before the server lists it again.
export function shownWithout(model: Parameters<typeof shownBoard>[0] & Pick<Model, 'deletions'>) {
	const read = shownBoard(model)
	if (Array.isReadonlyArrayEmpty(model.deletions.items)) return read
	return {
		...read,
		snapshot: Option.map(read.snapshot, board => {
			const flights = shownRows(model.deletions, board.flights)
			const ids = HashSet.fromIterable(Array.map(flights, Struct.get('id')))
			return Board.make({documents: Array.filter(board.documents, doc => HashSet.has(ids, doc.flightId)), flights})
		})
	}
}

// What a failed delete or Undo says: those queued behind one that failed can fail too, so one message names every failed leg and each distinct reason.
export function failedWrite(
	failure: Model['failure'],
	write: {readonly name: string; readonly reason: string; readonly undo: boolean}
) {
	const title = write.undo ? 'Couldn’t bring back ' : 'Couldn’t delete '
	const earlier = Option.filter(
		failure,
		found => Array.isReadonlyArrayNonEmpty(found.failed) && String.startsWith(found.title, title)
	)
	const failed = pipe(
		earlier,
		Option.match({onNone: Array.empty<string>, onSome: Struct.get('failed')}),
		Array.append(write.name)
	)
	return Failure.make({
		failed,
		text: Option.match(earlier, {
			onNone: () => write.reason,
			onSome: found => (String.includes(found.text, write.reason) ? found.text : `${found.text} ${write.reason}`)
		}),
		title: `${title}${listOf(failed)}`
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
			deletions: NO_DELETIONS,
			document: Option.none(),
			failure: Option.none(),
			opened: [],
			openingDocument: Option.none(),
			reachable: true
		}) satisfies Model
})

type Step = Component.Step<Model, Message, never>

function shownFlights(model: Model) {
	return Option.map(shownWithout(model).snapshot, Struct.get('flights'))
}

// Every train of the trip one of them belongs to.
function trainsWith(model: Model, id: FlightId) {
	return pipe(
		shownFlights(model),
		Option.flatMap(flights =>
			pipe(
				flights,
				Array.findFirst(flight => flight.id === id),
				Option.flatMap(flight => journeyOf(flights, flight))
			)
		),
		Option.match({onNone: Array.empty<FlightId>, onSome: Array.map(Struct.get('id'))})
	)
}

// Opens or closes a ticket. The Live Activity's link is used up by it, so its next tap counts again.
function showTicket($: Step, document: Model['document']) {
	const next = $.evolve({document})
	return Option.match(ticketLinkOf($.model.route), {
		onNone: () => next,
		onSome: id => next.run(Command.asNoop(Router.replace(TripsRoute, dayRoute(id))))
	})
}

// Leaves the open trip once its train is no longer shown.
function leaveLost($: Step, now: DateTime.Utc, changed: Partial<Model>) {
	const next = $.evolve(changed)
	const before = shownFlights($.model)
	const after = Option.getOrElse(shownFlights(next.model), Array.empty<Flight>)
	return pipe(
		Option.all({before, id: targetOf($.model.route)}),
		Option.filter(lost => flightDisappeared(after, before, Option.some(lost.id))),
		Option.match({
			onNone: () => next,
			onSome: lost => next.run(Command.asNoop(Router.replace(TripsRoute, afterLoss(lost.before, after, lost.id, now))))
		})
	)
}

// Sends a queued share again or lets it go, then shows the queue as it is after.
function actOnShare(action: ShareAction) {
	return Command.match(ActOnShare.make({action}), {
		onFailure: error => Message.Reported({error: Cause.fail(error)}),
		onSuccess: settled => Message.Shares({settled})
	})
}

// What a delete or its Undo came to, with why it failed when that is news: `say` words it with the train's name.
function told(
	$: Step,
	reply: {
		readonly answered: {readonly deletions: Model['deletions']; readonly failed: boolean}
		readonly attempt: number
		readonly now: DateTime.Utc
		readonly problem: Option.Option<DeleteProblem>
	},
	say: (name: string, text: string) => Failure
) {
	const news = pipe(
		Option.all({
			item: Array.findFirst($.model.deletions.items, item => item.attempt === reply.attempt),
			problem: reply.problem
		}),
		Option.filter(() => reply.answered.failed),
		Option.map(found => say(titleOf(found.item.row), found.problem.text))
	)
	return leaveLost($, reply.now, {
		deletions: reply.answered.deletions,
		failure: Option.orElse(news, () => $.model.failure),
		writes: Option.match(reply.problem, {
			onNone: () => Writes.after($.model.writes, 'success'),
			onSome: () => (Option.isSome(news) ? Writes.after($.model.writes, 'error') : $.model.writes)
		})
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
			deletions: NO_DELETIONS,
			document: Option.none(),
			failure: Option.none(),
			openingDocument: Option.none()
		})
	},
	Back: $ => $.run(Command.asNoop(Router.replace(TripsRoute, home))),
	Board: ($, message) => {
		if (!AsyncResult.isSuccess(message.result)) return $.evolve({board: message.result})
		const read = message.result.value
		return leaveLost($, $.props.now, {
			board: message.result,
			deletions: rowsRead(
				$.model.deletions,
				read.flights,
				() => Option.getOrUndefined(AsyncResult.value($.model.board)) !== read
			)
		})
	},
	ClosedFailure: $ => $.evolve({failure: Option.none()}),
	// Back from the document to its leg.
	ClosedTicket: $ => showTicket($, Option.none()),
	// The train leaves the line at the tap; a trip opened by it stays open on its other trains.
	DeleteLeg: ($, message) => {
		if (!AsyncResult.isSuccess($.model.board) || Option.isNone(ownerOf($.model.account))) return $.model
		return Option.match(
			deleteRow($.model.deletions, {
				id: message.id,
				listed: $.model.board.value.flights,
				open: targetOf($.model.route),
				rows: Option.getOrElse(shownFlights($.model), Array.empty<Flight>)
			}),
			{
				onNone: () => $.evolve({failure: Option.none()}),
				onSome: gone =>
					leaveLost($, $.props.now, {
						// Nothing opens in its place, so nothing there waits to settle.
						deletions: Struct.assign(gone.deletions, {settling: Option.none()}),
						failure: Option.none()
					}).run(
						Command.map(Delete.make({id: message.id, undo: false}), problem =>
							Message.Deleted({attempt: gone.attempt, problem})
						)
					)
			}
		)
	},
	// A failed delete puts the leg back and says why; one that never answered stays away while its Undo is offered.
	Deleted: ($, message) =>
		told(
			$,
			{
				...message,
				answered: deleteAnswered($.model.deletions, {
					attempt: message.attempt,
					failure: Option.map(message.problem, Struct.get('kind'))
				}),
				now: $.props.now
			},
			(name, reason) => failedWrite($.model.failure, {name, reason, undo: false})
		),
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
	FoldedTrip: ($, message) => {
		const legs = trainsWith($.model, message.id)
		const folded = $.evolve({opened: Array.difference($.model.opened, legs)})
		return Option.exists(targetOf($.model.route), id => Array.contains(legs, id))
			? folded.run(Command.asNoop(Router.replace(TripsRoute, home)))
			: folded
	},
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
		$.evolve({error: Option.none(), openingDocument: Option.some(message.id)}).run(
			Command.match(OpenDocument.make({id: message.id}), {
				onFailure: error => Message.DocumentOpened({error: Option.some(Cause.fail(error)), id: message.id}),
				onSuccess: () => Message.DocumentOpened({error: Option.none(), id: message.id})
			})
		),
	OpenUrl: ($, message) =>
		$.run(
			Command.match(OpenUrl.make({url: message.url}), {
				onFailure: error => Message.Reported({error: Cause.fail(error)}),
				onSuccess: () => Component.noop
			})
		),
	OpenedTrip: ($, message) => {
		const page = $.evolve({
			document: Option.none(),
			// By every train of each, so a trip stays open when one of them is deleted.
			opened: message.alone
				? []
				: pipe(
						[...Option.toArray(targetOf($.model.route)), message.id],
						Array.flatMap(id => trainsWith($.model, id)),
						Array.union($.model.opened)
					)
		})
		return Option.contains(targetOf($.model.route), message.id)
			? page
			: page.run(navigateTo($.model.route, dayRoute(message.id)))
	},
	Reachable: ($, message) => $.evolve({reachable: message.reachable}),
	Reopened: ($, message) => $.evolve({copy: message.copy, copyReady: true}),
	Reported: ($, message) => $.evolve({error: Option.some(writeProblem(message.error))}),
	Reread: ($, message) => {
		const step = $.evolve({error: Option.none(), woke: Option.some(DateTime.nowUnsafe())})
		if (message.foreground) return step.run(Command.asNoop(Reload.make({})))
		return step
	},
	Restored: ($, message) =>
		told(
			$,
			{
				...message,
				answered: undoAnswered($.model.deletions, {
					attempt: message.attempt,
					failure: Option.map(message.problem, Struct.get('kind')),
					listed: Option.match(shownBoard($.model).snapshot, {
						onNone: Array.empty<Flight>,
						onSome: Struct.get('flights')
					})
				}),
				now: $.props.now
			},
			(name, reason) => failedWrite($.model.failure, {name, reason, undo: true})
		),
	RetryShare: ($, message) =>
		$.evolve({
			shares: Array.map($.model.shares, share =>
				share.id === message.id ? QueuedShare.make(Struct.assign(share, {cause: '', state: 'sending' as const})) : share
			)
		}).run(actOnShare(ShareAction.cases.Retry.make({id: message.id}))),
	Route: ($, message) =>
		$.evolve({
			// What failed stays told when the screen only left a train that is gone, as after an Undo that came too late.
			failure: Option.filter($.model.failure, () =>
				Option.exists(
					Option.all({flights: shownFlights($.model), id: targetOf($.model.route)}),
					open => !hasFlight(open.flights, open.id)
				)
			),
			...((Option.isSome(ticketLinkOf(message.route)) ||
				!Equal.equals(targetOf($.model.route), targetOf(message.route))) && {document: Option.none()}),
			route: message.route
		}),
	SavedDocuments: ($, message) => $.evolve({savedDocuments: message.ids}),
	Select: ($, message) => showTicket($, Option.some(message.id)),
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
	Undo: ($, message) =>
		Option.match(undoDelete($.model.deletions, message.attempt), {
			onNone: () => $.model,
			onSome: undone => {
				const back = $.evolve({deletions: undone.deletions, failure: Option.none()}).run(
					...Array.map(undone.undone, item =>
						Command.map(Delete.make({id: item.row.id, undo: true}), problem =>
							Message.Restored({attempt: item.attempt, problem})
						)
					)
				)
				return Option.match(undone.opens, {
					onNone: () => back,
					onSome: flight => back.run(Command.asNoop(Router.replace(TripsRoute, dayRoute(flight.id))))
				})
			}
		}),
	UndoExpired: ($, message) => leaveLost($, $.props.now, {deletions: undoExpired($.model.deletions, message.attempt)}),
	Waited: $ => $.evolve({waited: true})
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>
