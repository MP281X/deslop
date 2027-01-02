import {Array, Function, HashSet, Number, Option, Record, Stream, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Head, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {RETRY} from '@deslop/components/panes'
import {NO_ACTIONS, actionParts} from '@deslop/runtime/client/actions'
import {Session, shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {screenReads} from '@deslop/runtime/client/pane'
import {hear, press} from '@deslop/runtime/client/parts'
import {watchRead} from '@deslop/runtime/client/shell'
import {watchPlace} from '@deslop/runtime/client/workspace'

import {legActions} from './pass/screen.ts'
import {TicketPreview} from './previews/screen.ts'
import {TripsReads, activated, left, registering, savedDocuments} from './reads.ts'
import {boardingCodes} from './tickets/shared.ts'
import type {TicketCode} from './tickets/shared.ts'
import {Message, clockOf, definition, nameOf, rideOf, update} from './workspace/screen.ts'

import {tripLines} from '#home/screen.ts'
import {TripsRoute, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {itinerary} from '#itinerary/screen.ts'
import type {DocumentId, RideId} from '#rides/contract.ts'
import {boardOf, boardState} from '#rides/screen.ts'
import {afterArrival, byDeparture, placeAndDay, titleOf} from '#rides/shared.ts'

// How many tickets are read ahead: a few screens of rides.
const LIKELY = 20

const isHome = TripsRoute.isAnyOf(['Home'])
const isPast = TripsRoute.isAnyOf(['Past'])

const Screen = definition.make({
	// The ride opened by its address, for the tab and the screen reader.
	head: $ => [
		Head.title(
			pipe(
				targetOf($.model.route),
				Option.flatMap(id => rideOf($.model, id)),
				Option.match({onNone: Function.constant('Trips'), onSome: placeAndDay})
			)
		)
	],
	init: $ => ({
		...NO_ACTIONS,
		arrived: [],
		behind: [],
		board: AsyncResult.initial(),
		document: Option.none(),
		forceAhead: false,
		held: Option.none(),
		left: Option.none(),
		returned: Option.none(),
		route: $.props.route,
		savedDocuments: Option.none(),
		woke: Option.none()
	}),
	parts: (p, model) => {
		const now = clockOf(model, p.props.now)
		const reads = screenReads([model.board], {app: 'Trips', noun: 'trips', session: p.props.session})
		const state = boardState(model, p.props.session)
		const content = boardOf(model)
		const rides = Array.flatMap(Option.toArray(content), Struct.get('rides'))
		const documents = Array.flatMap(Option.toArray(content), Struct.get('documents'))
		const board = Option.map(content, found => itinerary(found.rides, now, {current: state.current}))
		const id = targetOf(model.route)
		const linked = Option.isSome(ticketLinkOf(model.route))
		// A ride and the day it is on, while the board has it.
		function find(ride: Option.Option<RideId>) {
			return pipe(
				Array.flatMap(Option.toArray(board), Struct.get('days')),
				Array.flatMap(day => Array.map(day.legs, leg => ({day, leg}))),
				Array.findFirst(found => Option.contains(ride, found.leg.id))
			)
		}
		// Home follows the board, not a redirect to /past: the first booking ahead takes the lead immediately.
		const anyPast = Option.exists(board, days => Array.isReadonlyArrayNonEmpty(days.behind))
		const onlyPast = anyPast && Option.exists(board, days => Array.isReadonlyArrayEmpty(days.ahead))
		const past =
			isPast(model.route) ||
			(onlyPast && isHome(model.route) && !model.forceAhead) ||
			Option.exists(find(id), chosen => !chosen.day.coming)
		// The ride on show: the one chosen, here or before looking at the trips travelled, else the one held while the clock runs, until the last one of its trip is over.
		const wanted = isPast(model.route)
			? pipe(
					model.behind,
					Array.findLast(page => !isPast(page.route)),
					Option.flatMap(page => targetOf(page.route))
				)
			: id
		const open = linked
			? find(model.held)
			: Option.firstSomeOf([
					find(wanted),
					Option.filter(find(model.held), held => !afterArrival(Array.lastNonEmpty(held.day.journey), now)),
					find(pipe(board, Option.flatMap(Struct.get('next')), Option.map(Struct.get('id'))))
				])
		// The one that stands open on the page shown: among the trips travelled only one that was chosen.
		const opened = pipe(
			open,
			Option.filter(() => !past || Option.isSome(id)),
			Option.map(ride => ride.leg.id)
		)
		const kept = Option.getOrElse(model.savedDocuments, HashSet.empty<DocumentId>)
		const tickets = pipe(
			documents,
			Array.filter(doc => Option.exists(open, ride => ride.leg.id === doc.rideId)),
			Array.map(doc => ({id: doc.id, mime: doc.mime, saved: HashSet.has(kept, doc.id)}))
		)
		// A ticket opens only when asked: chosen on the open ride, or by the Live Activity's tap, which opens its train's own, a Wallet pass aside.
		const ticket = Option.flatMap(model.document, chosen => Array.findFirst(tickets, doc => doc.id === chosen))
		// What the open ride offers. The board can answer before the sign-in does, and takes a delete only after it.
		const actions = Array.flatMap(Option.toArray(open), ride =>
			legActions(ride.leg, {
				documents: tickets,
				live: state.current && Session.admitted(p.props.session),
				local: state.local
			})
		)
		// The tickets a code can be read off: a Wallet pass opens in Wallet, and offline only a kept file is there. While the first answer is on its way they keep their place.
		const readable = pipe(
			documents,
			Array.filter(
				doc =>
					doc.mime !== 'application/vnd.apple.pkpass' &&
					(!state.local || model.board.waiting || HashSet.has(kept, doc.id))
			),
			Array.groupBy(Struct.get('rideId'))
		)
		const byId = Record.fromIterableBy(rides, Struct.get('id'))
		// The trains each ticket is for, wherever in the board they are.
		const served = pipe(
			documents,
			Array.groupBy(Struct.get('id')),
			Record.map(links => Array.getSomes(Array.map(links, link => Record.get(byId, link.rideId))))
		)
		const lines = Array.flatMap(Option.toArray(board), days => tripLines(days, now, {past}))
		return {
			...reads,
			...actionParts(p, model, {message: Message, nameOf: ride => Option.map(rideOf(model, ride), nameOf)}),
			// Hears one of a leg's actions by its id, from its menu, its swipe or its context menu.
			act: hear(p, (chosen: string) =>
				pipe(
					actions,
					Array.findFirst(action => action.id === chosen),
					Option.flatMap(Struct.get('message'))
				)
			),
			actions,
			// The soonest ride that came in, by its name, and how many more did; one that stands open says so itself.
			arrived: pipe(
				Array.getSomes(Array.map(model.arrived, arrival => Record.get(byId, arrival))),
				Array.filter(ride => !Option.contains(opened, ride.id)),
				Array.sort(byDeparture),
				came =>
					Option.map(Array.head(came), ride => ({
						dismiss: press(p, Message.ArrivedSeen()),
						open: press(p, Message.OpenedRide({id: ride.id})),
						text: `${titleOf(ride)}, ${placeAndDay(ride)}${came.length === 1 ? '' : ` +${Number.decrement(came.length)}`}`
					}))
			),
			// The ride these actions and codes are of while the trips travelled show with none of them open.
			beside: pipe(
				Option.all({board, open}),
				Option.filter(() => Option.isNone(opened)),
				Option.flatMap(shown =>
					pipe(
						[...lines, ...tripLines(shown.board, now, {past: false})],
						Array.flatMap(Struct.get('rides')),
						Array.findFirst(ride => ride.id === shown.open.leg.id)
					)
				)
			),
			bright: linked,
			closeTicket: press(p, Message.ClosedTicket()),
			// The codes a leg is boarded with, or that no ticket holds any: none while its tickets are still being read.
			codes: (
				leg: RideId,
				scanned: (doc: DocumentId) => Option.Option<readonly TicketCode[]>,
				choose = boardingCodes
			) =>
				pipe(
					byId,
					Record.get(leg),
					Option.flatMap(ride => {
						const files = readable[leg] ?? []
						// Don't let an older file replace a newer code still being read. Later
						// downloads need not block the first file with a code, or any document.
						const ready = pipe(
							files,
							Array.map(doc => Option.map(scanned(doc.id), codes => ({codes, served: served[doc.id] ?? []}))),
							Array.takeWhile(Option.isSome),
							Array.getSomes
						)
						if (ready.length === files.length) return Option.some(choose(ready, ride))
						if (choose !== boardingCodes) return Option.none()
						return Option.liftPredicate(boardingCodes(ready, ride), Array.isArrayNonEmpty)
					})
				),
			lines,
			// Whether the board is the copy this device kept.
			local: state.local,
			// A stale timetable must not hide why a saved ticket cannot refresh.
			notice: pipe(
				board,
				Option.flatMap(Struct.get('notice')),
				Option.map(stale =>
					Option.match(state.notice, {
						onNone: () => ({act: Option.some(RETRY), text: stale}),
						onSome: told => ({act: told.act, text: `${stale}. ${told.text}`})
					})
				),
				Option.orElse(() => state.notice)
			),
			// Opens a ride where it stands, by its id.
			open: hear(p, (ride: RideId) => Option.some(Message.OpenedRide({id: ride}))),
			opened,
			// The page of the trips travelled, whether there is one, and the way there and back.
			past: {any: anyPast, look: press(p, Message.Looked({onlyPast, past: !past})), shown: past},
			// The tickets read for the ride on show, and ahead of it.
			reading: {
				current: state.current,
				ids: Array.flatMap(Option.toArray(open), ride => Array.map(readable[ride.leg.id] ?? [], Struct.get('id'))),
				// The tickets this device keeps for the first rides on the page, read before one of them is opened.
				likely: pipe(
					lines,
					Array.flatMap(Struct.get('rides')),
					Array.flatMap(ride => Array.filter(readable[ride.id] ?? [], doc => HashSet.has(kept, doc.id))),
					Array.map(Struct.get('id')),
					Array.dedupe,
					Array.take(LIKELY)
				),
				listed: Array.map(documents, Struct.get('id')),
				ride: opened,
				// With no trip ahead the last one's tickets are read only once it is opened.
				wanted: Option.isSome(id) || Option.isSome(ticket) || Option.exists(open, ride => ride.day.coming)
			},
			routeMissing: TripsRoute.isAnyOf(['NotFound'])(model.route),
			// The way out of a link to nothing, and of the ride an address opened.
			selection: {back: press(p, Message.Back()), open: Option.isSome(id)},
			// The ticket opened over the rides.
			ticket
		}
	},
	subscriptions: () => [
		watchPlace(TripsRoute, Message.Place),
		watchRead('board', TripsReads, reads => reads.board, Message.Board),
		Subscription.make('push', registering),
		Subscription.make(
			'saved-documents',
			Stream.map(savedDocuments, ids => Message.SavedDocuments({ids}))
		),
		Subscription.make(
			'returned',
			Stream.map(activated, () => Message.Returned())
		),
		Subscription.make(
			'left',
			Stream.map(left, () => Message.Left())
		)
	],
	update
})

export type TripsScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {
	readonly preview: Component.Headless.Parts<typeof TicketPreview>
}

const app = shellApp({name: 'Trips', route: TripsRoute, screen: Screen})

export function TripsApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: TripsScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		TicketPreview(h, {key: 'ticket-preview', props: screen.reading, view: preview => view(h, {...screen, preview})})
	)
}
