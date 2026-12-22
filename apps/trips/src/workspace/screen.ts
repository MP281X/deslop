import {Array, Cause, DateTime, Equal, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {listOf} from '@deslop/components/format'
import {
	NO_DELETIONS,
	deleteAnswered,
	deleteRow,
	deletionsOf,
	openSettled,
	rowsRead,
	shownRows,
	undoAnswered,
	undoDelete,
	undoExpired
} from '@deslop/components/undo'
import {DeleteProblem} from '@deslop/runtime/client/deletes'
import {slide} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	ActOnShare,
	CheckDistance,
	CloseTrip,
	Delete,
	FlightsReadFailure,
	OpenDocument,
	OpenUrl,
	Reload,
	ShareAction,
	WriteCause,
	type WriteFailure,
	navigation,
	writeProblem
} from '#reads'

import {journeyOf, onBoard} from '#connections/shared.ts'
import {Board, DocumentId, Flight, FlightId, ReadBoard} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'
import {QueuedShare, SettledShares, ShareId, changedNumbers, shownBoard} from '#flights/screen.ts'
import {departureOf, titleOf} from '#flights/shared.ts'
import {
	LocalBoard,
	TripsRoute,
	dayRoute,
	flightDisappeared,
	hasFlight,
	home,
	isOpen,
	navigateTo,
	targetOf
} from '#itinerary/contract.ts'
import {itinerary, nextDayOf} from '#itinerary/screen.ts'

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
	detailVisible: Schema.Boolean,
	document: Schema.OptionFromUndefinedOr(DocumentId),
	error: Schema.OptionFromUndefinedOr(Schema.String),
	failure: Schema.OptionFromUndefinedOr(Failure),
	// Ticket currently being opened, so the sidebar/toolbar shows in-flight state.
	openingDocument: Schema.OptionFromUndefinedOr(DocumentId),
	// What the search narrows the trains to, across upcoming and past trips.
	query: Schema.String,
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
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
	ClosedFailure: {},
	// The iPhone's way back from a ticket to its leg's page.
	ClosedTicket: {},
	// Deletes a train at the tap, with Undo to take it back.
	DeleteLeg: {id: FlightId},
	Deleted: {attempt: Schema.Int, problem: Schema.Option(DeleteProblem)},
	DetailVisible: {visible: Schema.Boolean},
	DocumentOpened: {error: Schema.OptionFromUndefinedOr(WriteCause), id: DocumentId},
	DropShare: {id: ShareId},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	OpenDocument: {id: DocumentId},
	OpenSettled: {},
	OpenUrl: {url: Schema.String},
	// A train's row opens its travel day, which lists its tickets; a ticket opens only when chosen there.
	// The next train's card: its day, or with `ticket` the day's ticket as the Live Activity's tap opens it.
	OpenedCard: {id: FlightId, ticket: Schema.Boolean},
	OpenedLeg: {id: FlightId},
	Reachable: {reachable: Schema.Boolean},
	Reopened: {copy: Schema.OptionFromUndefinedOr(LocalBoard)},
	Reported: {error: WriteCause},
	Reread: {foreground: Schema.Boolean},
	Restored: {attempt: Schema.Int, problem: Schema.Option(DeleteProblem)},
	RetryShare: {id: ShareId},
	Route: {route: TripsRoute},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	Searched: {query: Schema.String},
	Select: {document: Schema.Option(DocumentId), id: FlightId},
	Shares: {settled: SettledShares},
	ShowList: {},
	Undo: {attempt: Schema.Int},
	UndoExpired: {attempt: Schema.Int},
	Waited: {}
})

// Where an open day goes once the train it was opened by is gone: to a train of the same day still on the board, else the next trip, else the one before, else home.
export function afterLoss(before: FlightList, after: FlightList, id: FlightId, now: DateTime.Utc) {
	const left = pipe(
		after,
		Array.filter(flight => flight.id !== id && onBoard(flight, now)),
		Array.sortWith(departureOf, DateTime.Order)
	)
	return pipe(
		Array.findFirst(before, flight => flight.id === id),
		Option.flatMap(lost =>
			pipe(
				journeyOf(before, lost),
				Option.flatMap(Array.findFirst(flight => hasFlight(left, flight.id))),
				Option.orElse(() =>
					Array.findFirst(left, flight => DateTime.isGreaterThan(departureOf(flight), departureOf(lost)))
				),
				Option.orElse(() => Array.last(left))
			)
		),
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

// A failed delete's message: a delete queued behind one that failed can fail too, so one message names every failed leg and each distinct reason.
export function failedDelete(failure: Model['failure'], name: string, reason: string) {
	const earlier = Option.filter(failure, found => Array.isReadonlyArrayNonEmpty(found.failed))
	const failed = pipe(
		earlier,
		Option.match({onNone: Array.empty<string>, onSome: Struct.get('failed')}),
		Array.append(name)
	)
	return Failure.make({
		failed,
		text: Option.match(earlier, {
			onNone: () => reason,
			onSome: found => (String.includes(found.text, reason) ? found.text : `${found.text} ${reason}`)
		}),
		title: `Couldn’t delete ${listOf(failed)}`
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
			detailVisible: false,
			document: Option.none(),
			failure: Option.none(),
			openingDocument: Option.none(),
			reachable: true
		}) satisfies Model
})

type Step = Component.Step<Model, Message, never>

function shownFlights(model: Model) {
	return Option.map(shownWithout(model).snapshot, Struct.get('flights'))
}

// The train on show: the one its day was opened by, else, beside the list, the next trip's, which stands open with nothing chosen.
function standing(model: Model, now: DateTime.Utc) {
	return Option.orElse(targetOf(model.route), () =>
		pipe(
			shownFlights(model),
			Option.filter(() => model.detailVisible),
			Option.flatMap(flights => nextDayOf(itinerary(flights, now, []))),
			Option.map(Struct.get('id'))
		)
	)
}

// Leaves the open day once its train is no longer shown, for the trip that takes its place.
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
			deletions: NO_DELETIONS,
			document: Option.none(),
			failure: Option.none(),
			openingDocument: Option.none(),
			renumbered: []
		})
	},
	Back: $ => $.run(Command.asNoop(CloseTrip.make({}))),
	Board: ($, message) => {
		if (!AsyncResult.isSuccess(message.result)) return $.evolve({board: message.result})
		const read = message.result.value
		const flights = read.flights
		return leaveLost($, $.props.now, {
			board: message.result,
			deletions: rowsRead(
				$.model.deletions,
				flights,
				() => Option.getOrUndefined(AsyncResult.value($.model.board)) !== read
			),
			renumbered: Option.match(shownFlights($.model), {
				onNone: () => $.model.renumbered,
				onSome: before => changedNumbers(before, flights, $.model.renumbered)
			})
		})
	},
	CheckDistance: ($, message) =>
		$.run(
			Command.match(
				CheckDistance.make({latitude: message.latitude, longitude: message.longitude, name: message.name}),
				{onFailure: openFailure, onSuccess: () => Component.noop}
			)
		),
	ClosedFailure: $ => $.evolve({failure: Option.none()}),
	// Back from the document to its leg; one the Live Activity opened leaves its link too.
	ClosedTicket: $ => {
		const closed = $.evolve({document: Option.none()})
		if (!TripsRoute.isAnyOf(['Day'])($.model.route) || Option.isNone($.model.route.search.ticket)) return closed
		return closed.run(Command.asNoop(Router.patchSearch(TripsRoute, $.model.route, {ticket: Option.none()})))
	},
	// The train leaves the board at the tap; a day it opened stays open on its other trains, else gives way to the trip after it.
	DeleteLeg: ($, message) => {
		if (!AsyncResult.isSuccess($.model.board) || Option.isNone(ownerOf($.model.account))) return $.model
		const rows = Option.getOrElse(shownFlights($.model), Array.empty<Flight>)
		return Option.match(
			deleteRow($.model.deletions, {
				id: message.id,
				listed: $.model.board.value.flights,
				open: standing($.model, $.props.now),
				rows
			}),
			{
				onNone: () => $.evolve({failure: Option.none()}),
				onSome: gone => {
					const after = Array.filter(rows, flight => flight.id !== message.id)
					const route = isOpen($.model.route) ? afterLoss(rows, after, message.id, $.props.now) : $.model.route
					// The train that takes its place, once it is on show, can be deleted in turn.
					const settling = Option.isSome(gone.opens)
						? standing({...$.model, deletions: gone.deletions, route}, $.props.now)
						: gone.deletions.settling
					return leaveLost($, $.props.now, {deletions: {...gone.deletions, settling}, failure: Option.none()}).run(
						Command.map(Delete.make({id: message.id, undo: false}), problem =>
							Message.Deleted({attempt: gone.attempt, problem})
						)
					)
				}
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
			(name, text) => failedDelete($.model.failure, name, text)
		),
	DetailVisible: ($, message) => $.evolve({detailVisible: message.visible}),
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
	OpenSettled: $ => $.evolve({deletions: openSettled($.model.deletions)}),
	OpenUrl: ($, message) =>
		$.run(Command.match(OpenUrl.make({url: message.url}), {onFailure: openFailure, onSuccess: () => Component.noop})),
	OpenedCard: ($, message) =>
		$.evolve({document: Option.none()}).run(
			navigateTo(
				$.model.route,
				TripsRoute.Day({
					params: {id: message.id},
					search: {ticket: message.ticket ? Option.some('open' as const) : Option.none()}
				})
			)
		),
	OpenedLeg: ($, message) => {
		const page = $.evolve({document: Option.none()})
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
			(name, text) => Failure.make({failed: [], text, title: `Couldn’t bring back ${name}`})
		),
	RetryShare: ($, message) =>
		$.evolve({
			shares: Array.map($.model.shares, share =>
				share.id === message.id ? QueuedShare.make(Struct.assign(share, {cause: '', state: 'sending' as const})) : share
			)
		}).run(actOnShare(ShareAction.cases.Retry.make({id: message.id}))),
	Route: ($, message) =>
		slide(
			$.evolve({
				// What failed stays told when the screen only left a train that is gone, as after an Undo that came too late.
				failure: Option.filter($.model.failure, () =>
					Option.exists(
						Option.all({flights: shownFlights($.model), id: targetOf($.model.route)}),
						open => !hasFlight(open.flights, open.id)
					)
				),
				...(isOpen($.model.route) &&
					!Equal.equals(targetOf($.model.route), targetOf(message.route)) && {document: Option.none()}),
				route: message.route
			}),
			isOpen,
			$.model.route,
			message.route
		),
	SavedDocuments: ($, message) => $.evolve({savedDocuments: message.ids}),
	Searched: ($, message) => $.evolve({query: message.query}),
	Select: ($, message) => {
		const selected = $.evolve({document: message.document})
		const step = Option.contains(targetOf($.model.route), message.id)
			? selected
			: selected.run(navigateTo($.model.route, dayRoute(message.id)))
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
	Undo: ($, message) =>
		Option.match(undoDelete($.model.deletions, message.attempt), {
			onNone: () => $.model,
			onSome: undone => {
				const back = $.evolve({deletions: undone.deletions, failure: Option.none()}).run(
					Command.map(Delete.make({id: undone.row.id, undo: true}), problem =>
						Message.Restored({attempt: undone.attempt, problem})
					)
				)
				return pipe(
					undone.opens,
					// The next trip, back in its place, already stands open.
					Option.filter(flight => !Option.contains(standing(back.model, $.props.now), flight.id)),
					Option.match({
						onNone: () => back,
						onSome: flight => back.run(Command.asNoop(Router.replace(TripsRoute, dayRoute(flight.id))))
					})
				)
			}
		}),
	UndoExpired: ($, message) => leaveLost($, $.props.now, {deletions: undoExpired($.model.deletions, message.attempt)}),
	Waited: $ => $.evolve({waited: true})
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>
