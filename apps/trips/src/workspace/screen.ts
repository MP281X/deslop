import {Array, Cause, DateTime, Duration, Equal, HashSet, Number, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {screenProps} from '@deslop/runtime/client/app-shell'
import {isLive} from '@deslop/runtime/client/live-stream'
import {AccountRead} from '@deslop/runtime/client/shell'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {NOWHERE, leadsNowhere} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Delete, RidesReadFailure, OpenDocument, WriteCause, writeProblem} from '#reads.ts'

import {TripsRoute, dayRoute, hasRide, home, navigateTo, past, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {activityRide, itinerary, travelled} from '#itinerary/screen.ts'
import {DocumentId, RideId, Board} from '#rides/contract.ts'
import {shownBoard} from '#rides/screen.ts'
import {placeAndDay} from '#rides/shared.ts'

// Away for longer than this, the next ride is wanted again, not the one last looked at.
const GLANCED = Duration.minutes(10)

// How long after coming back the board's answer may still choose the ride that stands open.
const RETURNING = Duration.seconds(5)

type BoardRead = typeof BoardRead.Type
export const BoardRead = AsyncResult.Schema({error: RidesReadFailure, success: Board})

// What failed, such as “Couldn’t delete Rome, Sun 3 Jan”, and why.
export class Failure extends Schema.Class<Failure, {readonly brand: unique symbol}>('trips/Failure')({
	cause: Schema.String,
	title: Schema.OptionFromOptionalKey(Schema.String)
}) {}

// How many writes have finished, a delete that went or failed, and how the last one ended: the iPhone plays one haptic for each.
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
export const Model = Schema.Struct({
	account: AccountRead,
	// The rides that came in since the board last shown, until one is opened or let go; the iPhone's tray tells its own shares.
	arrived: Schema.Array(RideId),
	// The train asked about before it goes.
	asking: Schema.OptionFromUndefinedOr(RideId),
	// The pages behind this one, oldest first.
	behind: Schema.Array(TripsRoute),
	// Nothing is shown until the server names the account again.
	blocked: Schema.Boolean,
	board: BoardRead,
	document: Schema.OptionFromUndefinedOr(DocumentId),
	failure: Schema.OptionFromUndefinedOr(Failure),
	// The clock can still show the empty upcoming list until the next visit or booking.
	forceAhead: Schema.Boolean,
	// The page before was asked for and is not here yet.
	goingBack: Schema.Boolean,
	// The next ride, or the one the Live Activity's link is at, as it was when the person last came to the screen: it stays large while the clock runs, so nothing moves under the finger.
	held: Schema.OptionFromUndefinedOr(RideId),
	// Where the page stands in the history.
	index: Schema.Finite,
	// When the person left the screen, until they are back.
	left: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
	// When the person came back, until the board answers.
	returned: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	route: TripsRoute,
	// The tickets this device holds, so trips show which open with no connection.
	savedDocuments: Schema.OptionFromUndefinedOr(Schema.HashSet(DocumentId)),
	// A foreground wake; the shell clock catches up within a minute.
	woke: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	writes: Writes
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	ArrivedSeen: {},
	Back: {},
	Blocked: {blocked: Schema.Boolean},
	Board: {result: BoardRead},
	ClosedFailure: {},
	// The iPhone's way back from a ticket to its leg's page.
	ClosedTicket: {},
	// Deletes the train asked about.
	Confirm: {},
	// Asks before a train goes.
	DeleteLeg: {id: RideId},
	Deleted: {error: Schema.OptionFromUndefinedOr(WriteCause), name: Schema.String},
	DismissQuestion: {},
	Left: {},
	// Shows the trips travelled, or the ones to come again.
	Looked: {onlyPast: Schema.Boolean, past: Schema.Boolean},
	OpenDocument: {id: DocumentId},
	// Opens a ride where it stands.
	OpenedRide: {id: RideId},
	Reachable: {reachable: Schema.Boolean},
	Reported: {error: WriteCause},
	Reread: {foreground: Schema.Boolean},
	Route: {index: Schema.Finite, route: TripsRoute},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	// Opens a ticket over the trip, as it was sent.
	Select: {id: DocumentId}
})

export function ownerOf(account: Model['account']) {
	return Option.map(AsyncResult.value(account), Struct.get('id'))
}

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Trips',
	props: screenProps(TripsRoute),
	// The browser's history would keep the rides after a sign-out; the saved board opens as fast.
	restore: false
})

type Step = Component.Step<Model, Message, never> & {readonly props: {readonly now: DateTime.Utc}}

// The time as the page knows it: the shell's clock, or a wake it has not caught up with.
export function clockOf(model: Pick<Model, 'woke'>, now: DateTime.Utc) {
	return DateTime.max(
		now,
		Option.getOrElse(model.woke, () => now)
	)
}

function shownRides(model: Model) {
	return Option.map(shownBoard(model).snapshot, Struct.get('rides'))
}

// The ride that stands large by itself is chosen anew when rides came or went, when the person comes back and when the Live Activity's link comes or goes; never by the clock.
function heldRide(model: Model, props: Step['props']) {
	const now = clockOf(model, props.now)
	const board = Option.map(shownRides(model), rides => itinerary(rides, now))
	const link = ticketLinkOf(model.route)
	return Option.flatMap(board, found =>
		Option.match(link, {onNone: () => Option.map(found.next, Struct.get('id')), onSome: id => activityRide(found, id)})
	)
}

function itineraryOf($: Step) {
	return Option.map(shownRides($.model), rides => itinerary(rides, clockOf($.model, $.props.now)))
}

// What the ride at the address goes back to: home, where the next ride stands open, or the trips travelled for one of them.
function listOf($: Step) {
	return Option.exists(
		Option.all({board: itineraryOf($), id: targetOf($.model.route)}),
		found => Array.isReadonlyArrayNonEmpty(found.board.ahead) && travelled(found.board, found.id)
	)
		? past
		: home
}

// To a page, through the history's own Back where it is the one before.
function backTo($: Component.Step<Model, Message, never>, page: TripsRoute) {
	if ($.model.goingBack) return $
	return Option.exists(Array.last($.model.behind), before => Equal.equals(before, page))
		? $.evolve({goingBack: true}).run(Command.asNoop(Router.Back.make({})))
		: $.run(Command.asNoop(Router.replace(TripsRoute, page)))
}

// When the board last answered. A live board waits for its next change all the time, so only a new moment tells a new answer.
function answeredAt(board: Model['board']) {
	return pipe(
		board,
		Option.liftPredicate(AsyncResult.isSuccess),
		Option.filter(isLive),
		Option.map(Struct.get('timestamp'))
	)
}

function newlyAnswered(before: Model, after: Model) {
	return Option.exists(answeredAt(after.board), at => !Option.contains(answeredAt(before.board), at))
}

// Pin one file when the activity opens. A download finishing beneath it must
// neither change the document nor promote another file's code.
function linkedTicket(model: Model, held: Model['held']) {
	if (Option.isNone(ticketLinkOf(model.route))) return model.document
	if (Equal.equals(held, model.held) && Option.isSome(model.document)) return model.document
	return Option.flatMap(Option.all({board: shownBoard(model).snapshot, held, saved: model.savedDocuments}), found => {
		const files = Array.filter(
			found.board.documents,
			doc => doc.rideId === found.held && doc.mime !== 'application/vnd.apple.pkpass'
		)
		return pipe(
			files,
			Array.findFirst(doc => HashSet.has(found.saved, doc.id)),
			Option.orElse(() => Array.head(files)),
			Option.map(Struct.get('id'))
		)
	})
}

// The ride that stands large by itself; on its own page, one that just came in is told by that.
function holding(model: Model, held: Model['held']) {
	return {
		arrived: Equal.equals(model.route, home)
			? Array.filter(model.arrived, id => !Option.contains(held, id))
			: model.arrived,
		document: linkedTicket(model, held),
		held
	}
}

// A board read, and the ride held with it where rides came or went, the first live answer replaced a saved copy, or the person is back.
function withBoard($: Step, board: BoardRead) {
	const next = $.evolve({
		arrived: pipe(
			Option.all({
				after: Option.filter(AsyncResult.value(board), () => !isSavedRead(board)),
				before: shownRides($.model)
			}),
			Option.map(found =>
				pipe(
					found.after.rides,
					Array.map(Struct.get('id')),
					Array.filter(id => !hasRide(found.before, id)),
					Array.union($.model.arrived)
				)
			),
			Option.getOrElse(() => $.model.arrived)
		),
		board
	})
	// A connection that lived on has no answer to give, and what changes later moves nothing under the finger.
	const answered =
		newlyAnswered($.model, next.model) &&
		Option.exists(next.model.returned, at =>
			pipe(at, DateTime.addDuration(RETURNING), DateTime.isGreaterThan(DateTime.nowUnsafe()))
		)
	const same = Option.exists(
		Option.all({after: shownRides(next.model), before: shownRides($.model)}),
		found =>
			found.before.length === found.after.length && Array.every(found.before, ride => hasRide(found.after, ride.id))
	)
	const live = isSavedRead($.model.board) === isSavedRead(board)
	if (same && live && !answered) return next
	return next.evolve({
		...holding(next.model, heldRide(next.model, $.props)),
		forceAhead: false,
		returned: Option.filter(next.model.returned, () => !answered)
	})
}

// Opens or closes a ticket. The Live Activity's link is used up by it, so its next tap counts again.
function showTicket($: Step, document: Model['document']) {
	const next = $.evolve({document})
	return Option.match(ticketLinkOf($.model.route), {
		onNone: () => next,
		// The link names a trip by one of its rides, and shows the one it was at.
		onSome: id =>
			next.run(Command.asNoop(Router.replace(TripsRoute, dayRoute(Option.getOrElse($.model.held, () => id)))))
	})
}

// The train a question is about, while the board has it.
export function askedOf(model: Model) {
	return Option.flatMap(Option.all({id: model.asking, rides: shownRides(model)}), asked =>
		Array.findFirst(asked.rides, ride => ride.id === asked.id)
	)
}

export const update = {
	Account: ($, message) => {
		if (Equal.equals(ownerOf($.model.account), ownerOf(message.result))) {
			return $.evolve({account: message.result})
		}
		return $.evolve({
			account: message.result,
			arrived: [],
			asking: Option.none(),
			document: Option.filter($.model.document, () => Option.isSome(ticketLinkOf($.model.route))),
			// The board can answer before the account does, and may have found nothing at the link.
			failure: Option.filter($.model.failure, () => Option.isNone(ownerOf($.model.account)))
		})
	},
	ArrivedSeen: $ => $.evolve({arrived: []}),
	// Asked twice, as by a double press, it still goes back once.
	Back: $ => backTo($, listOf($)),
	Blocked: ($, message) => $.evolve({blocked: message.blocked}),
	// A missing activity link must not fall through to the next ride on Home.
	// An ordinary ride page goes back once a new answer lacks the ride.
	Board: ($, message) => {
		const next = withBoard($, message.result)
		const board = message.result
		const target = targetOf($.model.route)
		const shown = leadsNowhere(target, {after: board, before: $.model.board}, (found, id) => hasRide(found.rides, id))
			? next.evolve({failure: Option.some(Failure.make({cause: NOWHERE, title: Option.none()}))})
			: next
		return Option.isNone(ticketLinkOf($.model.route)) &&
			AsyncResult.isSuccess(board) &&
			newlyAnswered($.model, next.model) &&
			Option.exists(target, id => !hasRide(board.value.rides, id))
			? backTo(shown, listOf($))
			: shown
	},
	ClosedFailure: $ => $.evolve({failure: Option.none()}),
	// Back from the document to its leg.
	ClosedTicket: $ => showTicket($, Option.none()),
	Confirm: $ => {
		const answered = $.evolve({asking: Option.none()})
		return Option.match(askedOf($.model), {
			onNone: () => answered,
			onSome: ride => {
				const name = placeAndDay(ride)
				return answered.run(
					Command.match(Delete.make({id: ride.id}), {
						onFailure: error => Message.Deleted({error: Option.some(Cause.fail(error)), name}),
						onSuccess: () => Message.Deleted({error: Option.none(), name})
					})
				)
			}
		})
	},
	DeleteLeg: ($, message) => $.evolve({asking: Option.some(message.id), failure: Option.none()}),
	// The train stays until the board drops it, so one that failed is still there.
	Deleted: ($, message) =>
		Option.match(message.error, {
			onNone: () => $.evolve({writes: Writes.after($.model.writes, 'success')}),
			onSome: error =>
				$.evolve({
					failure: Option.some(
						Failure.make({cause: writeProblem(error), title: Option.some(`Couldn’t delete ${message.name}`)})
					),
					writes: Writes.after($.model.writes, 'error')
				})
		}),
	DismissQuestion: $ => $.evolve({asking: Option.none()}),
	Left: $ => $.evolve({left: Option.some(DateTime.nowUnsafe())}),
	// Back to the trips to come as they were left, with the ride that stood open.
	Looked: ($, message) => {
		if (message.onlyPast) {
			const next = $.evolve({forceAhead: !message.past})
			return Equal.equals($.model.route, home) ? next : backTo(next, home)
		}
		return message.past
			? $.run(Command.asNoop(Router.push(TripsRoute, past)))
			: backTo(
					$,
					pipe(
						$.model.behind,
						Array.findLast(page => !Equal.equals(page, past)),
						Option.getOrElse(() => home)
					)
				)
	},
	OpenDocument: ($, message) =>
		$.evolve({failure: Option.none()}).run(
			Command.match(OpenDocument.make({id: message.id}), {
				onFailure: error => Message.Reported({error: Cause.fail(error)}),
				onSuccess: () => Component.noop
			})
		),
	OpenedRide: ($, message) => {
		const next = $.evolve({arrived: [], document: Option.none()})
		// The next ride is home's own.
		return Option.contains($.model.held, message.id) &&
			!Option.exists(itineraryOf($), board => travelled(board, message.id))
			? backTo(next, home)
			: next.run(navigateTo($.model.route, dayRoute(message.id)))
	},
	Reachable: ($, message) => $.evolve({reachable: message.reachable}),
	Reported: ($, message) =>
		$.evolve({failure: Option.some(Failure.make({cause: writeProblem(message.error), title: Option.none()}))}),
	Reread: ($, message) => {
		const now = DateTime.nowUnsafe()
		const step = $.evolve({woke: Option.some(now)})
		if (!message.foreground) return step
		return Option.match($.model.left, {
			// Control Centre or a call came over the screen: nobody left it.
			onNone: () => step,
			onSome: left => {
				const back = step.evolve({
					...holding(step.model, heldRide(step.model, $.props)),
					forceAhead: false,
					left: Option.none(),
					returned: Option.some(now)
				})
				// The Live Activity's link may be what brought them back.
				return Option.isNone(ticketLinkOf($.model.route)) &&
					pipe(left, DateTime.addDuration(GLANCED), DateTime.isLessThan(now))
					? back.run(Command.asNoop(Router.replace(TripsRoute, home)))
					: back
			}
		})
	},
	Route: ($, message) => {
		const next = $.evolve({
			behind:
				message.index > $.model.index
					? Array.append($.model.behind, $.model.route)
					: Array.dropRight($.model.behind, $.model.index - message.index),
			// A link to nothing says so on the page it goes back to.
			failure: Option.filter($.model.failure, failed => failed.cause === NOWHERE),
			...((Option.isSome(ticketLinkOf(message.route)) ||
				!Equal.equals(targetOf($.model.route), targetOf(message.route))) && {document: Option.none()}),
			goingBack: false,
			index: message.index,
			route: message.route
		})
		const held = Equal.equals(ticketLinkOf($.model.route), ticketLinkOf(message.route))
			? next.model.held
			: heldRide(next.model, $.props)
		return next.evolve(holding(next.model, held))
	},
	SavedDocuments: ($, message) => {
		const next = $.evolve({savedDocuments: Option.some(HashSet.fromIterable(message.ids))})
		return next.evolve({document: linkedTicket(next.model, next.model.held)})
	},
	Select: ($, message) => showTicket($, Option.some(message.id))
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>
