import {Array, Cause, DateTime, Duration, Equal, Number, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {NOWHERE, goBack, leadsNowhere} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	ActOnShare,
	Delete,
	RidesReadFailure,
	OpenDocument,
	OpenUrl,
	Reload,
	ShareAction,
	WriteCause,
	writeProblem
} from '#reads.ts'

import {TripsRoute, dayRoute, hasRide, home, navigateTo, past, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {itinerary, nextRide, travelled} from '#itinerary/screen.ts'
import {DocumentId, RideId, Board} from '#rides/contract.ts'
import {QueuedShare, SettledShares, ShareId, shownBoard} from '#rides/screen.ts'
import {placeAndDay} from '#rides/shared.ts'

// Away for longer than this, the next ride is wanted again, not the one last looked at.
const GLANCED = Duration.minutes(10)

export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

type BoardRead = typeof BoardRead.Type
export const BoardRead = AsyncResult.Schema({error: RidesReadFailure, success: Board})

// A delete that failed, such as “Couldn’t delete Rome, Sun 3 Jan”, and why.
export class Failure extends Schema.Class<Failure, {readonly brand: unique symbol}>('trips/Failure')({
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
	// The train asked about before it goes.
	asking: Schema.OptionFromUndefinedOr(RideId),
	// The pages the browser's Back goes through, the last one first to come.
	behind: Schema.Array(TripsRoute),
	// Nothing is shown until the server names the account again.
	blocked: Schema.Boolean,
	board: BoardRead,
	document: Schema.OptionFromUndefinedOr(DocumentId),
	error: Schema.OptionFromUndefinedOr(Schema.String),
	failure: Schema.OptionFromUndefinedOr(Failure),
	// The browser was asked for the page before and is not there yet.
	goingBack: Schema.Boolean,
	// The next ride, or the one the Live Activity's link is at, as it was when the person last came to the screen: it stays large while the clock runs, so nothing moves under the finger.
	held: Schema.OptionFromUndefinedOr(RideId),
	// When the person left the screen, until they are back.
	left: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	// Ticket currently being opened, so its menu shows in-flight state.
	openingDocument: Schema.OptionFromUndefinedOr(DocumentId),
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
	// The person is back and the board has not answered since.
	returned: Schema.Boolean,
	route: TripsRoute,
	// The tickets this device holds, so trips show which open with no connection.
	savedDocuments: Schema.Array(DocumentId),
	// Whether a sign-out can end the session the saved board was kept under.
	savedSignOut: Schema.Boolean,
	// The bookings shared from other apps that the server has not taken yet.
	shares: Schema.Array(QueuedShare),
	// A foreground wake or an exact gate cutover; the shell clock catches up within a minute.
	woke: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	writes: Writes
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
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
	DocumentOpened: {error: Schema.OptionFromUndefinedOr(WriteCause), id: DocumentId},
	DropShare: {id: ShareId},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	Left: {},
	// Shows the trips travelled, or the ones to come again.
	Looked: {past: Schema.Boolean},
	OpenDocument: {id: DocumentId},
	OpenUrl: {url: Schema.String},
	// Opens a ride where it stands.
	OpenedRide: {id: RideId},
	Reachable: {reachable: Schema.Boolean},
	Reported: {error: WriteCause},
	Reread: {foreground: Schema.Boolean},
	RetryShare: {id: ShareId},
	Route: {route: TripsRoute},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	SavedSignOut: {value: Schema.Boolean},
	// Opens a ticket over the trip, as it was sent.
	Select: {id: DocumentId},
	Shares: {settled: SettledShares}
})

export function ownerOf(account: Model['account']) {
	return Option.map(AsyncResult.value(account), Struct.get('id'))
}

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Trips',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: TripsRoute}),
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
	const read = shownBoard(model)
	return Option.flatMap(read.snapshot, board => {
		const found = itinerary(board.rides, clockOf(model, props.now), {
			current: !read.local && !read.stale,
			target: ticketLinkOf(model.route)
		})
		return pipe(
			found.selected,
			Option.map(Struct.get('active')),
			Option.orElse(() => nextRide(found))
		)
	})
}

// Whether a ride the board had stands with the trips travelled.
function wasTravelled($: Step, id: RideId) {
	return Option.exists(shownRides($.model), rides =>
		travelled(itinerary(rides, clockOf($.model, $.props.now), {target: Option.some(id)}), id)
	)
}

// What the ride at the address goes back to: home, where the next ride stands open, or the trips travelled for one of them.
function listOf($: Step) {
	return Option.exists(targetOf($.model.route), id => wasTravelled($, id)) ? past : home
}

// To the list, through the browser's own Back where the page before is that list, or a ride that stands open on it.
function backTo($: Component.Step<Model, Message, never>, list: TripsRoute) {
	if ($.model.goingBack) return $
	const isBehind = Option.exists(
		Array.last($.model.behind),
		page => TripsRoute.isAnyOf(['Past'])(page) === TripsRoute.isAnyOf(['Past'])(list)
	)
	return $.evolve({goingBack: isBehind}).run(goBack({hasListBehind: isBehind, route: $.model.route}, list, {}))
}

// What is behind a page once it is shown: a ride opened from another takes its place, and a page gone back to has only what was behind it.
function behindOf(model: Model, route: TripsRoute) {
	if (TripsRoute.isAnyOf(['Home'])(route)) return []
	return pipe(
		model.behind,
		Array.appendAll(Option.isSome(targetOf(model.route)) && Option.isSome(targetOf(route)) ? [] : [model.route]),
		Array.takeWhile(page => !Equal.equals(page, route))
	)
}

// When the board last answered. A live board waits for its next change all the time, so only a new moment tells a new answer.
function answeredAt(board: Model['board']) {
	return pipe(board, Option.liftPredicate(AsyncResult.isSuccess), Option.map(Struct.get('timestamp')))
}

function newlyAnswered(before: Model, after: Model) {
	return Option.exists(answeredAt(after.board), at => !Option.contains(answeredAt(before.board), at))
}

// A board read, and the ride held with it where rides came or went, the first live answer replaced a saved copy, or the person is back.
function withBoard($: Step, board: BoardRead) {
	const next = $.evolve({board})
	const answered = next.model.returned && newlyAnswered($.model, next.model)
	const same = Option.exists(
		Option.all({after: shownRides(next.model), before: shownRides($.model)}),
		found =>
			found.before.length === found.after.length && Array.every(found.before, ride => hasRide(found.after, ride.id))
	)
	const live = isSavedRead($.model.board) === isSavedRead(board)
	if (same && live && !answered) return next
	const settled = next.evolve({held: heldRide(next.model, $.props), returned: next.model.returned && !answered})
	// The first rides simply stand there, and so do the same ones.
	return Option.isNone(shownRides($.model)) || (same && Equal.equals(settled.model.held, $.model.held))
		? settled
		: settled.viewTransition(['design-page'])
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

// Sends a queued share again or lets it go, then shows the queue as it is after.
function actOnShare(action: ShareAction) {
	return Command.match(ActOnShare.make({action}), {
		onFailure: error => Message.Reported({error: Cause.fail(error)}),
		onSuccess: settled => Message.Shares({settled})
	})
}

export const update = {
	Account: ($, message) => {
		if (Equal.equals(ownerOf($.model.account), ownerOf(message.result))) {
			return $.evolve({account: message.result})
		}
		return $.evolve({
			account: message.result,
			asking: Option.none(),
			document: Option.none(),
			failure: Option.none(),
			openingDocument: Option.none()
		})
	},
	// Asked twice, as by a double press, it still goes back once.
	Back: $ => backTo($, listOf($)),
	Blocked: ($, message) => $.evolve({blocked: message.blocked}),
	// Goes back once a new answer lacks the ride at the address.
	Board: ($, message) => {
		const next = withBoard($, message.result)
		const board = message.result
		const target = targetOf($.model.route)
		const shown = leadsNowhere(target, {after: board, before: $.model.board}, (found, id) => hasRide(found.rides, id))
			? next.evolve({error: Option.some(NOWHERE)})
			: next
		return AsyncResult.isSuccess(board) &&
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
					failure: Option.some(Failure.make({text: writeProblem(error), title: `Couldn’t delete ${message.name}`})),
					writes: Writes.after($.model.writes, 'error')
				})
		}),
	DismissQuestion: $ => $.evolve({asking: Option.none()}),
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
	Left: $ => $.evolve({left: Option.some(DateTime.nowUnsafe())}),
	Looked: ($, message) => (message.past ? $.run(Command.asNoop(Router.push(TripsRoute, past))) : backTo($, home)),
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
	OpenedRide: ($, message) =>
		$.evolve({document: Option.none()}).run(
			// The next ride is home's own.
			Option.contains($.model.held, message.id) && !wasTravelled($, message.id)
				? goBack(
						{
							hasListBehind: Option.exists(Array.last($.model.behind), TripsRoute.isAnyOf(['Home'])),
							route: $.model.route
						},
						home,
						{}
					)
				: navigateTo($.model.route, dayRoute(message.id))
		),
	Reachable: ($, message) => $.evolve({reachable: message.reachable}),
	Reported: ($, message) => $.evolve({error: Option.some(writeProblem(message.error))}),
	Reread: ($, message) => {
		const now = DateTime.nowUnsafe()
		const step = $.evolve({error: Option.none(), woke: Option.some(now)})
		if (!message.foreground) return step
		const asked = step.run(Command.asNoop(Reload.make({})))
		return Option.match($.model.left, {
			// Control Centre or a call came over the screen: nobody left it.
			onNone: () => asked,
			onSome: left => {
				const settled = asked.evolve({held: heldRide(asked.model, $.props), left: Option.none(), returned: true})
				const back = Equal.equals(settled.model.held, $.model.held) ? settled : settled.viewTransition(['design-page'])
				// The Live Activity's link may be what brought them back.
				return Option.isNone(ticketLinkOf($.model.route)) &&
					pipe(left, DateTime.addDuration(GLANCED), DateTime.isLessThan(now))
					? back.run(Command.asNoop(Router.replace(TripsRoute, home)))
					: back
			}
		})
	},
	RetryShare: ($, message) =>
		$.evolve({
			shares: Array.map($.model.shares, share =>
				share.id === message.id ? QueuedShare.make(Struct.assign(share, {cause: '', state: 'sending' as const})) : share
			)
		}).run(actOnShare(ShareAction.cases.Retry.make({id: message.id}))),
	Route: ($, message) => {
		const next = $.evolve({
			behind: behindOf($.model, message.route),
			failure: Option.none(),
			...((Option.isSome(ticketLinkOf(message.route)) ||
				!Equal.equals(targetOf($.model.route), targetOf(message.route))) && {document: Option.none()}),
			goingBack: false,
			route: message.route
		})
		return (
			Equal.equals(ticketLinkOf($.model.route), ticketLinkOf(message.route))
				? next
				: next.evolve({held: heldRide(next.model, $.props)})
		).viewTransition(['design-page'])
	},
	SavedDocuments: ($, message) => $.evolve({savedDocuments: message.ids}),
	SavedSignOut: ($, message) => $.evolve({savedSignOut: message.value}),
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
	}
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>
