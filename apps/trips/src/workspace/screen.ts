import {Array, DateTime, Duration, Equal, HashSet, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {Failure, actionFields, actionMessages, answered, begun, caughtUp} from '@deslop/runtime/client/actions'
import {screenProps} from '@deslop/runtime/client/app-shell'
import {isLive} from '@deslop/runtime/client/live-stream'
import {isSavedRead} from '@deslop/runtime/client/snapshot'
import {NOWHERE, goBack, leadsNowhere, placeFields} from '@deslop/runtime/client/workspace'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Delete, OpenDocument, Rides} from '#reads.ts'

import {TripsRoute, dayRoute, hasRide, home, navigateTo, past, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {activityRide, itinerary, travelled} from '#itinerary/screen.ts'
import {DocumentId, RideId} from '#rides/contract.ts'
import type {Ride} from '#rides/contract.ts'
import {boardOf} from '#rides/screen.ts'
import {placeAndDay, titleOf} from '#rides/shared.ts'

// Away for longer than this, the next ride is wanted again, not the one last looked at.
const GLANCED = Duration.minutes(10)

// How long after coming back the board's answer may still choose the ride that stands open.
const RETURNING = Duration.seconds(5)

const BoardRead = AsyncResult.Schema(Rides)

export type Model = typeof Model.Type
export const Model = Schema.Struct({
	// The rides deleted, by their id.
	...actionFields(RideId),
	...placeFields(TripsRoute),
	// The rides that came in since the board last shown, until one is opened or let go; the iPhone's tray tells its own shares.
	arrived: Schema.Array(RideId),
	board: BoardRead,
	document: Schema.Option(DocumentId),
	// The clock can still show the empty upcoming list until the next visit or booking.
	forceAhead: Schema.Boolean,
	// The next ride, or the one the Live Activity's link is at, as it was when the person last came to the screen: it stays large while the clock runs, so nothing moves under the finger.
	held: Schema.Option(RideId),
	// When the person left the screen, until they are back.
	left: Schema.Option(DateTimeUtcFromFiniteMillis),
	// When the person came back, until the board answers.
	returned: Schema.Option(DateTimeUtcFromFiniteMillis),
	// The tickets this device holds, so trips show which open with no connection.
	savedDocuments: Schema.Option(Schema.HashSet(DocumentId)),
	// A foreground wake; the shell clock catches up within a minute.
	woke: Schema.Option(DateTimeUtcFromFiniteMillis)
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	...actionMessages(RideId),
	// With whether the ride stood open when it was deleted.
	Answered: {...actionMessages(RideId).Answered, open: Schema.Boolean},
	ArrivedSeen: {},
	Back: {},
	Board: {result: BoardRead},
	// The iPhone's way back from a ticket to its leg's page.
	ClosedTicket: {},
	Left: {},
	// Shows the trips travelled, or the ones to come again.
	Looked: {onlyPast: Schema.Boolean, past: Schema.Boolean},
	OpenDocument: {id: DocumentId},
	// Opens a ride where it stands.
	OpenedRide: {id: RideId},
	Place: placeFields(TripsRoute),
	Returned: {},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	// Opens a ticket over the trip, as it was sent.
	Select: {id: DocumentId},
	WalletAnswered: {failure: Schema.Option(Failure)}
})

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Trips',
	props: screenProps(TripsRoute),
	// The browser's history would keep the rides after a sign-out; the saved board opens as fast.
	restore: false
})

type Step = Component.Step<Model, Message, never, Delete | OpenDocument | Router.Push | Router.Replace | Router.Retry>

// The time as the page knows it: the shell's clock, or a wake it has not caught up with.
export function clockOf(model: Pick<Model, 'woke'>, now: DateTime.Utc) {
	return DateTime.max(
		now,
		Option.getOrElse(model.woke, () => now)
	)
}

function itineraryOf(model: Model, now: DateTime.Utc) {
	return Option.map(boardOf(model), board => itinerary(board.rides, clockOf(model, now)))
}

export function rideOf(model: Model, id: RideId) {
	return Option.flatMap(boardOf(model), board => Array.findFirst(board.rides, ride => ride.id === id))
}

// What a ride is called where it is deleted: before, and when it could not be.
export function nameOf(ride: Ride) {
	return `${titleOf(ride)} to ${placeAndDay(ride)}`
}

function idsOf(model: Model) {
	return Option.map(boardOf(model), board => Array.map(board.rides, Struct.get('id')))
}

// To a page, through the history where it is behind this one.
function backTo($: Step, page: TripsRoute) {
	if (Equal.equals($.model.route, page)) return $
	return $.evolve({behind: []}).run(goBack($.model.behind, route => Equal.equals(route, page), page))
}

// What the ride at the address goes back to: home, where the next ride stands open, or the trips travelled for one of them.
function listOf(model: Model, now: DateTime.Utc) {
	return Option.exists(
		Option.all({board: itineraryOf(model, now), id: targetOf(model.route)}),
		found => Array.isReadonlyArrayNonEmpty(found.board.ahead) && travelled(found.board, found.id)
	)
		? past
		: home
}

// Whether a live board answered anew: it waits for its next change all the time, so only a new moment tells a new answer.
function answeredAnew(before: Model['board'], after: Model['board']) {
	return (
		AsyncResult.isSuccess(after) &&
		isLive(after) &&
		!(AsyncResult.isSuccess(before) && isLive(before) && before.timestamp === after.timestamp)
	)
}

// Pin one file when the activity opens. A download finishing beneath it must
// neither change the document nor promote another file's code.
function linkedTicket(model: Model, held: Model['held']) {
	if (Option.isNone(ticketLinkOf(model.route))) return model.document
	if (Equal.equals(held, model.held) && Option.isSome(model.document)) return model.document
	return Option.flatMap(Option.all({board: boardOf(model), held, saved: model.savedDocuments}), found => {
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

// The ride that stands large by itself is chosen anew when rides came or went, when the person comes back and when the Live Activity's link comes or goes; never by the clock.
function changed($: Step, now: DateTime.Utc, model: Partial<Model>, options: {readonly anew: boolean}) {
	const next = {...$.model, ...model}
	const held = options.anew
		? Option.flatMap(itineraryOf(next, now), board =>
				Option.match(ticketLinkOf(next.route), {
					onNone: () => Option.map(board.next, Struct.get('id')),
					onSome: id => activityRide(board, id)
				})
			)
		: next.held
	return $.set({
		...next,
		// On its own page, one that just came in is told by that.
		arrived: Equal.equals(next.route, home)
			? Array.filter(next.arrived, id => !Option.contains(held, id))
			: next.arrived,
		document: linkedTicket(next, held),
		forceAhead: next.forceAhead && !options.anew,
		held
	})
}

// A board read, with the rides that came in and the ones deleted here that it no longer has. The ride that stands large is chosen anew where rides came or went, the first live answer replaced a saved copy, or the person is back.
function withBoard($: Step, now: DateTime.Utc, board: Model['board']) {
	const shown = caughtUp($.model, item =>
		Option.exists(AsyncResult.value(board), found => hasRide(found.rides, item.action))
	)
	const both = Option.all({after: idsOf({...$.model, board, shown}), before: idsOf($.model)})
	const came = Array.flatMap(Option.toArray(both), rides => Array.difference(rides.after, rides.before))
	const isSame =
		Array.isReadonlyArrayEmpty(came) && Option.exists(both, rides => rides.after.length === rides.before.length)
	// A connection that lived on has no answer to give, and what changes later moves nothing under the finger.
	const isBack =
		answeredAnew($.model.board, board) &&
		Option.exists($.model.returned, at =>
			pipe(at, DateTime.addDuration(RETURNING), DateTime.isGreaterThan(DateTime.nowUnsafe()))
		)
	const isLost = leadsNowhere(targetOf($.model.route), {after: board, before: $.model.board}, (found, id) =>
		hasRide(found.rides, id)
	)
	return changed(
		$,
		now,
		{
			arrived: isSavedRead(board) ? $.model.arrived : Array.union(came, $.model.arrived),
			board,
			...(isLost && {failure: Option.some(Failure.make({cause: NOWHERE}))}),
			...(isBack && {returned: Option.none()}),
			shown
		},
		{anew: !isSame || isBack || isSavedRead($.model.board) !== isSavedRead(board)}
	)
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

// A ride goes at once, and the page it stood open on with it.
function remove($: Step, now: DateTime.Utc, id: RideId) {
	return Option.match(rideOf($.model, id), {
		onNone: () => $,
		onSome: ride => {
			const list = listOf($.model, now)
			const isOpen = Option.contains(targetOf($.model.route), id)
			return changed(
				isOpen ? backTo($, list) : $,
				now,
				{...begun($.model, id), ...(isOpen && {route: list})},
				{anew: true}
			).run(
				Command.match(Delete.make({id}), {
					onFailure: error =>
						Message.Answered({
							action: id,
							failure: Failure.of(error, {app: 'Trips', title: `Couldn’t delete ${nameOf(ride)}`}),
							open: isOpen
						}),
					onSuccess: () => Message.Answered({action: id, failure: Option.none(), open: isOpen})
				})
			)
		}
	})
}

export const update = {
	Act: ($, message) => remove($, $.props.now, message.action),
	// One that failed stands again, as any ride that comes, and open as it was unless another was opened meanwhile.
	Answered: ($, message) => {
		const next = changed($, $.props.now, answered($.model, message), {anew: Option.isSome(message.failure)})
		return Option.isSome(message.failure) && message.open && Option.isNone(targetOf($.model.route))
			? next.run(navigateTo($.model.route, dayRoute(message.action)))
			: next
	},
	ArrivedSeen: $ => $.evolve({arrived: []}),
	Ask: ($, message) => $.evolve({asking: Option.some(message.action), failure: Option.none()}),
	Back: $ => backTo($, listOf($.model, $.props.now)),
	// A missing activity link must not fall through to the next ride on Home.
	// An ordinary ride page goes back once a new answer lacks the ride.
	Board: ($, message) => {
		const next = withBoard($, $.props.now, message.result)
		return answeredAnew($.model.board, message.result) &&
			Option.isNone(ticketLinkOf($.model.route)) &&
			Option.exists(targetOf($.model.route), id => Option.isNone(rideOf(next.model, id)))
			? backTo(next, listOf($.model, $.props.now))
			: next
	},
	// Back from the document to its leg.
	ClosedTicket: $ => showTicket($, Option.none()),
	Confirm: $ => Option.match($.model.asking, {onNone: () => $, onSome: id => remove($, $.props.now, id)}),
	DismissFailure: $ => $.evolve({failure: Option.none()}),
	DismissQuestion: $ => $.evolve({asking: Option.none()}),
	Left: $ => $.evolve({left: Option.some(DateTime.nowUnsafe())}),
	// Back to the trips to come as they were left, with the ride that stood open.
	Looked: ($, message) => {
		if (message.onlyPast) return backTo($.evolve({forceAhead: !message.past}), home)
		return message.past
			? $.run(Command.asNoop(Router.push(TripsRoute, past)))
			: $.evolve({behind: []}).run(goBack($.model.behind, page => !Equal.equals(page, past), home))
	},
	OpenDocument: ($, message) =>
		$.evolve({failure: Option.none()}).run(
			Command.map(OpenDocument.make({id: message.id}), failure => Message.WalletAnswered({failure}))
		),
	OpenedRide: ($, message) => {
		const next = $.evolve({arrived: [], document: Option.none()})
		// The next ride is home's own.
		return Option.contains($.model.held, message.id) &&
			!Option.exists(itineraryOf($.model, $.props.now), board => travelled(board, message.id))
			? backTo(next, home)
			: next.run(navigateTo($.model.route, dayRoute(message.id)))
	},
	// The browser's Forward can lead to a ride deleted since.
	Place: ($, place) => {
		const next = changed(
			$,
			$.props.now,
			{
				...place,
				...((Option.isSome(ticketLinkOf(place.route)) ||
					!Equal.equals(targetOf($.model.route), targetOf(place.route))) && {document: Option.none()})
			},
			{anew: !Equal.equals(ticketLinkOf($.model.route), ticketLinkOf(place.route))}
		)
		return isLive($.model.board) &&
			Option.isNone(ticketLinkOf(place.route)) &&
			Option.exists(targetOf(place.route), id => Option.isNone(rideOf(next.model, id)))
			? backTo(next.evolve({failure: Option.some(Failure.make({cause: NOWHERE}))}), home)
			: next
	},
	Returned: $ => {
		const now = DateTime.nowUnsafe()
		const step = $.evolve({woke: Option.some(now)})
		return Option.match($.model.left, {
			// Control Centre or a call came over the screen: nobody left it.
			onNone: () => step,
			onSome: left => {
				const back = changed(step, now, {left: Option.none(), returned: Option.some(now)}, {anew: true})
				// The Live Activity's link may be what brought them back.
				return Option.isNone(ticketLinkOf($.model.route)) &&
					pipe(left, DateTime.addDuration(GLANCED), DateTime.isLessThan(now))
					? back.run(Command.asNoop(Router.replace(TripsRoute, home)))
					: back
			}
		})
	},
	SavedDocuments: ($, message) =>
		changed($, $.props.now, {savedDocuments: Option.some(HashSet.fromIterable(message.ids))}, {anew: false}),
	Select: ($, message) => showTicket($, Option.some(message.id)),
	WalletAnswered: ($, message) => $.evolve({failure: Option.orElse(message.failure, () => $.model.failure)})
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>
