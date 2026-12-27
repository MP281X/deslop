import {Array, Function, HashSet, Number, Option, Record, Schema, Stream, String, Struct, Tuple, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Head, Router, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {deleteQuestion, failureAlert} from '@deslop/components/components'
import type {ToolbarOptions} from '@deslop/components/model'
import {PaneRead, READY} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {paneRead} from '@deslop/runtime/client/pane'
import {observeRead} from '@deslop/runtime/client/shell'

import {TripsReads, activated, left, registering, savedDocuments} from './board/screen.ts'
import {legActions} from './pass/screen.ts'
import type {LegAction} from './pass/screen.ts'
import {TicketPreview} from './previews/screen.ts'
import {boardingCodes} from './tickets/shared.ts'
import type {TicketCode} from './tickets/shared.ts'
import type {Model} from './workspace/screen.ts'
import {Message, Writes, askedOf, clockOf, definition, ownerOf, update} from './workspace/screen.ts'

import {tripLines} from '#home/screen.ts'
import {TripsRoute, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {dayOf, itinerary, travelled} from '#itinerary/screen.ts'
import type {Itinerary} from '#itinerary/screen.ts'
import type {DocumentId, Ride, RideDocument, RideId} from '#rides/contract.ts'
import {shownBoard} from '#rides/screen.ts'
import {afterArrival, byDeparture, placeAndDay, titleOf} from '#rides/shared.ts'

// How many tickets are read ahead: a few screens of rides.
const LIKELY = 20

// A ride and the day it is on, while the board has it.
function rideIn(board: Itinerary, ride: Option.Option<RideId>) {
	return Option.flatMap(ride, id => Option.map(dayOf(board, id), day => ({day, id})))
}

const isPast = TripsRoute.isAnyOf(['Past'])
function pastOf(model: Model, board: Option.Option<Itinerary>, id: Option.Option<RideId>) {
	// Home follows the board, not a redirect to /past: the first booking ahead takes the lead immediately.
	const any = Option.exists(board, found => Array.isReadonlyArrayNonEmpty(found.behind))
	const onlyPast = any && Option.exists(board, found => Array.isReadonlyArrayEmpty(found.ahead))
	return {
		any,
		onlyPast,
		shown:
			isPast(model.route) ||
			(onlyPast && TripsRoute.isAnyOf(['Home'])(model.route) && !model.forceAhead) ||
			Option.exists(Option.all({board, id}), asked => travelled(asked.board, asked.id))
	}
}

const Screen = definition.make({
	// The ride opened by its address, for the tab and the screen reader.
	head: $ => [
		Head.title(
			pipe(
				Option.all({board: shownBoard($.model).snapshot, id: targetOf($.model.route)}),
				Option.flatMap(asked => Array.findFirst(asked.board.rides, ride => ride.id === asked.id)),
				Option.match({onNone: Function.constant('Trips'), onSome: placeAndDay})
			)
		)
	],
	init: $ => ({
		account: AsyncResult.initial(),
		arrived: [],
		asking: Option.none(),
		behind: [],
		blocked: false,
		board: AsyncResult.initial(),
		bright: false,
		document: Option.none(),
		failure: Option.none(),
		forceAhead: false,
		goingBack: false,
		held: Option.none(),
		index: 0,
		left: Option.none(),
		reachable: true,
		returned: Option.none(),
		route: $.props.route,
		savedDocuments: [],
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const now = clockOf(model, p.props.now)
		const read = shownBoard(model)
		const rides = Option.map(read.snapshot, Struct.get('rides'))
		const documents = Array.flatMap(Option.toArray(read.snapshot), Struct.get('documents'))
		const id = targetOf(model.route)
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const board = pipe(
			rides,
			Option.filter(() => !notFound),
			Option.map(rows => itinerary(rows, now, {current: !read.local && !read.stale}))
		)
		const linked = Option.isSome(ticketLinkOf(model.route))
		const past = pastOf(model, board, id)
		// The day of the ride on show and that ride: the one chosen, here or before looking at the trips travelled, else the one held while the clock runs, until the last one of its trip is over.
		const wanted = isPast(model.route)
			? pipe(
					model.behind,
					Array.findLast(page => !isPast(page)),
					Option.flatMap(targetOf)
				)
			: id
		const open = Option.flatMap(board, found =>
			pipe(
				rideIn(found, linked ? Option.none() : wanted),
				Option.orElse(() =>
					Option.filter(
						rideIn(found, model.held),
						held => linked || !afterArrival(Array.lastNonEmpty(held.day.journey), now)
					)
				),
				Option.orElse(() => rideIn(found, Option.map(found.next, Struct.get('id'))))
			)
		)
		// The one that stands open on the page shown: among the trips travelled only one that was chosen.
		const opened = Option.filter(open, () => !past.shown || Option.isSome(id))
		const kept = HashSet.fromIterable(model.savedDocuments)
		function forOpen(doc: RideDocument) {
			return Option.exists(open, shown => shown.id === doc.rideId)
		}
		const tickets = pipe(
			documents,
			Array.filter(forOpen),
			Array.map(doc => ({id: doc.id, mime: doc.mime, saved: HashSet.has(kept, doc.id)}))
		)
		// A ticket opens only when asked: chosen on the open ride, or by the Live Activity's tap, which opens its train's own, a Wallet pass aside.
		const ticket = pipe(
			model.document,
			Option.flatMap(chosen => Array.findFirst(tickets, doc => doc.id === chosen)),
			Option.orElse(() => Array.findFirst(tickets, doc => linked && doc.mime !== 'application/vnd.apple.pkpass'))
		)
		const awaited = model.blocked ? model.account : model.board
		// The board can answer before the sign-in does.
		const writable = !read.local && !read.stale && Option.isSome(ownerOf(model.account))
		// What the open ride offers.
		const actions: readonly LegAction[] = pipe(
			open,
			Option.flatMap(shown => Array.findFirst(shown.day.legs, leg => leg.id === shown.id)),
			Option.match({
				onNone: Array.empty<LegAction>,
				onSome: leg => legActions(leg, {documents: tickets, live: writable, local: read.local})
			})
		)
		const messages = Record.fromIterableWith(actions, action =>
			Tuple.make<[id: string, message: LegAction['message']]>(action.id, action.message)
		)
		// The tickets a code can be read off: a Wallet pass opens in Wallet, and offline only a kept file is there.
		const readable = Array.filter(
			documents,
			doc => doc.mime !== 'application/vnd.apple.pkpass' && (!read.local || HashSet.has(kept, doc.id))
		)
		const byId = pipe(rides, Option.getOrElse(Array.empty<Ride>), Record.fromIterableBy(Struct.get('id')))
		// The trains each ticket is for, wherever in the board they are.
		const served = pipe(
			documents,
			Array.groupBy(Struct.get('id')),
			Record.map(links => Array.getSomes(Array.map(links, link => Record.get(byId, link.rideId))))
		)
		// The oldest report of a ride still to come that no newer one followed.
		const overdue = Option.flatMap(board, Struct.get('notice'))
		const previewIds = pipe(readable, Array.filter(forOpen), Array.map(Struct.get('id')))
		const lines = Array.flatMap(Option.toArray(board), found => tripLines(found, now, {past: past.shown}))
		// With no trip ahead the last one's tickets are read only once it is opened.
		const previewed =
			Option.isSome(id) ||
			Option.isSome(ticket) ||
			!Option.exists(Option.all({board, open}), found => travelled(found.board, found.open.id))
		// Waiting for the board, or it failed with nothing saved to show.
		const listRead = notFound ? READY : paneRead([awaited], {app: 'Trips', noun: 'trips'})
		const dismissed = p.part((el, event: string) => el.on(event, Message.ClosedFailure()))
		return {
			// Hears one of a leg's actions by its id, from its menu, its swipe or its context menu.
			act: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload =>
					pipe(
						idOf(payload),
						Option.flatMap(chosen => Record.get(messages, chosen)),
						Option.flatten,
						Option.getOrUndefined
					)
				)
			),
			actions,
			// The soonest ride that came in, by its name, and how many more did; one that stands open says so itself.
			arrived: pipe(
				Array.getSomes(Array.map(model.arrived, arrival => Record.get(byId, arrival))),
				Array.filter(ride => !Option.exists(opened, shown => shown.id === ride.id)),
				Array.sort(byDeparture),
				found =>
					Option.map(Array.head(found), ride => ({
						dismiss: p.part((el, event) => el.on(event, Message.ArrivedSeen())),
						open: p.part((el, event) => el.on(event, Message.OpenedRide({id: ride.id}))),
						text: `${titleOf(ride)}, ${placeAndDay(ride)}${found.length === 1 ? '' : ` +${Number.decrement(found.length)}`}`
					}))
			),
			// The ride these actions and codes are of while the trips travelled show with none of them open.
			beside: pipe(
				Option.all({board, open}),
				Option.filter(() => Option.isNone(opened)),
				Option.flatMap(found =>
					pipe(
						[...lines, ...tripLines(found.board, now, {past: false})],
						Array.flatMap(Struct.get('rides')),
						Array.findFirst(ride => ride.id === found.open.id)
					)
				)
			),
			bright: model.bright,
			closeTicket: p.part((el, event: string) => el.on(event, Message.ClosedTicket())),
			// The codes a leg is boarded with, or that no ticket holds any: none while its tickets are still being read.
			codes: (
				leg: RideId,
				scanned: (doc: DocumentId) => Option.Option<readonly TicketCode[]>,
				choose = boardingCodes
			) =>
				pipe(
					byId,
					Record.get(leg),
					Option.flatMap(ride =>
						Option.map(
							pipe(
								readable,
								Array.filter(doc => doc.rideId === leg),
								Array.map(doc => Option.map(scanned(doc.id), codes => ({codes, served: served[doc.id] ?? []}))),
								Option.all
							),
							found => choose(found, ride)
						)
					)
				),
			failure: Option.map(model.failure, failed =>
				failureAlert({cause: failed.cause, dismiss: dismissed, title: Option.getOrUndefined(failed.title)})
			),
			// The tickets this device keeps for the first rides on the page, read before one of them is opened.
			likely: pipe(
				lines,
				Array.flatMap(Struct.get('rides')),
				Array.flatMap(ride => Array.filter(readable, doc => doc.rideId === ride.id && HashSet.has(kept, doc.id))),
				Array.map(Struct.get('id')),
				Array.dedupe,
				Array.take(LIKELY)
			),
			lines,
			listRead,
			// Every ticket of the board.
			listed: Array.map(documents, Struct.get('id')),
			local: read.local,
			// How old the times are says more than when they were saved or that the server is away.
			notice: read.local
				? Option.map(read.notice, saved => Option.getOrElse(overdue, () => saved))
				: pipe(Array.getSomes([overdue, read.notice]), Array.join('. '), Option.liftPredicate(String.isNonEmpty)),
			// Opens a ride where it stands, by its id.
			open: p.part((el, event: string, chosenOf: (payload: unknown) => Option.Option<RideId>) =>
				el.on(event, payload =>
					Option.getOrUndefined(Option.map(chosenOf(payload), ride => Message.OpenedRide({id: ride})))
				)
			),
			opened: Option.map(opened, Struct.get('id')),
			// The page of the trips travelled, whether there is one, and the way there and back.
			past: {
				any: past.any,
				look: p.part((el, event: string) => el.on(event, Message.Looked({onlyPast: past.onlyPast, past: !past.shown}))),
				shown: past.shown
			},
			previewIds,
			previewed,
			// Asked before a train goes.
			question: Option.map(askedOf(model), ride =>
				deleteQuestion(`${titleOf(ride)} to ${placeAndDay(ride)}`, {
					confirm: p.part((el, event) => el.on(event, Message.Confirm())),
					dismiss: p.part((el, event) => el.on(event, Message.DismissQuestion()))
				})
			),
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			routeMissing: notFound,
			// The way out of a link to nothing, and of the ride an address opened.
			selection: {back: p.part((el, event: string) => el.on(event, Message.Back())), open: Option.isSome(id)},
			shown: Option.liftPredicate([model.board], () => PaneRead.is('Ready')(listRead)),
			// The ticket opened over the rides.
			ticket,
			writes: model.writes
		}
	},
	subscriptions: $ => [
		Router.subscription(TripsRoute, $.model.route, (route, location) => Message.Route({index: location.index, route})),
		Subscription.make(
			'account',
			observeRead(
				TripsReads.useSync(reads => reads.account),
				result => Message.Account({result})
			)
		),
		Subscription.make(
			'board',
			observeRead(
				TripsReads.useSync(reads => reads.board),
				result => Message.Board({result})
			)
		),
		Subscription.make(
			'reachable',
			Stream.unwrap(
				TripsReads.useSync(reads =>
					Stream.map(Atom.toStream(reads.reachable), reachable => Message.Reachable({reachable}))
				)
			)
		),
		Subscription.make(
			'blocked',
			Stream.unwrap(
				TripsReads.useSync(reads => Stream.map(Atom.toStream(reads.blocked), blocked => Message.Blocked({blocked})))
			)
		),
		Subscription.make('push', registering),
		Subscription.make(
			'saved-documents',
			Stream.map(savedDocuments, ids => Message.SavedDocuments({ids}))
		),
		Subscription.make(
			'foreground',
			Stream.map(activated, () => Message.Reread({foreground: true}))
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

const app = shellApp({name: 'Trips', props: Schema.Struct({route: TripsRoute}), screen: Screen})

export function TripsApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: TripsScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		TicketPreview(h, {
			key: 'ticket-preview',
			props: {
				ids: screen.previewIds,
				likely: screen.likely,
				listed: screen.listed,
				local: screen.local,
				ride: screen.opened,
				wanted: screen.previewed
			},
			view: preview =>
				view(h, {...screen, preview, reload: (el, event) => screen.retry(screen.reload(el, event), event)})
		})
	)
}
