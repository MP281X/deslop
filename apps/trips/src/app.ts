import {
	Array,
	Effect,
	Function,
	HashMap,
	HashSet,
	Layer,
	Option,
	Record,
	Schema,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Head, Router, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {deleteQuestion} from '@deslop/components/components'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {Freshness, freshnessOf, headLine} from '@deslop/components/verdict'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {paneRead} from '@deslop/runtime/client/pane'
import {observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'

import {TripsReads, activated, keepBoard, left, registering, reopenBoard, savedDocuments} from './board/screen.ts'
import {legActions} from './pass/screen.ts'
import type {LegAction} from './pass/screen.ts'
import {boardingCodes} from './tickets/shared.ts'
import type {TicketCode} from './tickets/shared.ts'
import {TicketPreview} from './tickets/view.ts'
import {Message, Writes, askedOf, clockOf, definition, ownerOf, update} from './workspace/screen.ts'

import {queuedShares} from '#capture/screen.ts'
import type {DocumentId, Flight, FlightDocument, FlightId} from '#flights/contract.ts'
import {ShareId, notCurrent, shownBoard} from '#flights/screen.ts'
import {nextGateExpiry, placeAndDay} from '#flights/shared.ts'
import {ridesOf} from '#home/screen.ts'
import type {Ride} from '#home/screen.ts'
import {TripsRoute, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {dayDocuments, itinerary, nextRide} from '#itinerary/screen.ts'
import type {Itinerary, TripDocument} from '#itinerary/screen.ts'
import {gateCutover} from '#tracking/screen.ts'

// How long a saved board stands in quietly while the server still answers, so a normal launch never flashes a saved notice.
const SETTLE = '2 seconds'

// A ride and the day it is on, while the board has it.
function rideIn(board: Itinerary, ride: Option.Option<FlightId>) {
	return Option.flatMap(ride, id =>
		pipe(
			board.days,
			Array.findFirst(day => Array.some(day.legs, leg => leg.id === id)),
			Option.map(day => ({day, id}))
		)
	)
}

const Screen = definition.make({
	// The ride opened by its address, for the tab and the screen reader.
	head: $ => [
		Head.title(
			pipe(
				Option.all({board: shownBoard($.model).snapshot, id: targetOf($.model.route)}),
				Option.flatMap(asked => Array.findFirst(asked.board.flights, flight => flight.id === asked.id)),
				Option.match({onNone: Function.constant('Trips'), onSome: placeAndDay})
			)
		)
	],
	init: $ => ({
		account: AsyncResult.initial(),
		asking: Option.none(),
		board: AsyncResult.initial(),
		copy: Option.none(),
		copyReady: false,
		document: Option.none(),
		error: Option.none(),
		failure: Option.none(),
		held: Option.none(),
		left: Option.none(),
		openingDocument: Option.none(),
		reachable: true,
		returned: false,
		route: $.props.route,
		savedDocuments: [],
		shares: [],
		waited: false,
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const now = clockOf(model, p.props.now)
		const read = shownBoard(model)
		const flights = Option.map(read.snapshot, Struct.get('flights'))
		const documents = pipe(
			read.snapshot,
			Option.map(Struct.get('documents')),
			Option.getOrElse(Array.empty<FlightDocument>)
		)
		const id = targetOf(model.route)
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const loaded = Option.isNone(read.problem) && Option.isSome(flights) && !notFound
		const board = pipe(
			flights,
			Option.filter(() => loaded),
			Option.map(rows => itinerary(rows, now, {current: !read.local && !read.stale, target: id}))
		)
		const linked = Option.isSome(ticketLinkOf(model.route))
		// The day of the ride on show and that ride: the one chosen, else the one held while the clock runs.
		const open = Option.flatMap(board, found =>
			pipe(
				rideIn(found, linked ? Option.none() : id),
				Option.orElse(() => rideIn(found, model.held)),
				Option.orElse(() => rideIn(found, nextRide(found)))
			)
		)
		const tickets = Option.match(open, {
			onNone: Array.empty<TripDocument>,
			onSome: shown =>
				Array.filter(dayDocuments(shown.day, documents, model.savedDocuments), doc => doc.flightId === shown.id)
		})
		// A ticket opens only when asked: chosen on the open ride, or by the Live Activity's tap, which opens its train's own, a Wallet pass aside.
		const ticket = pipe(
			model.document,
			Option.flatMap(chosen => Array.findFirst(tickets, doc => doc.id === chosen)),
			Option.orElse(() => Array.findFirst(tickets, doc => linked && doc.mime !== 'application/vnd.apple.pkpass'))
		)
		const writable = !read.local && !read.stale
		// What the open ride offers.
		const actions: readonly LegAction[] = Option.match(open, {
			onNone: Array.empty<LegAction>,
			onSome: shown =>
				pipe(
					shown.day.legs,
					Array.findFirst(leg => leg.id === shown.id),
					Option.match({
						onNone: Array.empty<LegAction>,
						onSome: leg => legActions(leg, {documents: tickets, live: writable, local: read.local})
					})
				)
		})
		const messages = Record.fromIterableWith(actions, action =>
			Tuple.make<[id: string, message: Message]>(action.id, action.message)
		)
		// The tickets a code can be read off: a Wallet pass opens in Wallet, and offline only a kept file is there.
		const kept = HashSet.fromIterable(model.savedDocuments)
		const readable = Array.filter(
			documents,
			doc => doc.mime !== 'application/vnd.apple.pkpass' && (!read.local || HashSet.has(kept, doc.id))
		)
		const byId = HashMap.fromIterable(
			pipe(
				flights,
				Option.getOrElse(Array.empty<Flight>),
				Array.map(flight => Tuple.make(flight.id, flight))
			)
		)
		// The trains each ticket is for, wherever in the board they are.
		const served = pipe(
			documents,
			Array.groupBy(Struct.get('id')),
			Record.map(links => Array.getSomes(Array.map(links, link => HashMap.get(byId, link.flightId))))
		)
		const previewIds = pipe(
			readable,
			Array.filter(doc => Option.exists(open, shown => shown.id === doc.flightId)),
			Array.map(Struct.get('id')),
			Array.dedupe
		)
		const loading = Option.isNone(read.problem) && Option.isNone(flights) && !notFound
		const freshness = freshnessOf({
			live: loaded && !read.local && !read.stale,
			updated: read.updatedAt,
			waiting: loading
		})
		return {
			// Hears one of a leg's actions by its id, from its menu, its swipe or its context menu.
			act: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload =>
					pipe(
						idOf(payload),
						Option.flatMap(chosen => Record.get(messages, chosen)),
						Option.getOrUndefined
					)
				)
			),
			actions,
			closeTicket: p.part((el, event: string) => el.on(event, Message.ClosedTicket())),
			// The codes a leg is boarded with, or that no ticket holds any: none while its tickets are still being read.
			codes: (leg: FlightId, scanned: (doc: DocumentId) => Option.Option<readonly TicketCode[]>) =>
				pipe(
					byId,
					HashMap.get(leg),
					Option.flatMap(flight =>
						Option.map(
							pipe(
								readable,
								Array.filter(doc => doc.flightId === leg),
								Array.map(doc => Option.map(scanned(doc.id), codes => ({codes, served: served[doc.id] ?? []}))),
								Option.all
							),
							found => boardingCodes(found, flight)
						)
					)
				),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedFailure())),
			error: model.error,
			failure: model.failure,
			// The line under the title only when the board is not current: when it last answered, or offline. Live, the title stands alone.
			headLine: Freshness.isAnyOf(['Live', 'Waiting'])(freshness) ? '' : headLine(freshness, []),
			// Waiting for the board, or the board failed with nothing saved to show.
			listRead:
				loading || Option.isSome(read.problem)
					? paneRead([model.account, model.board], {app: 'Trips', noun: 'trips'})
					: READY,
			local: read.local,
			notice: Option.fromUndefinedOr(notCurrent(read, Option.flatMap(board, Struct.get('notice')))),
			// Opens a ride where it stands, by its id.
			open: p.part((el, event: string, chosenOf: (payload: unknown) => Option.Option<FlightId>) =>
				el.on(event, payload =>
					Option.getOrUndefined(Option.map(chosenOf(payload), ride => Message.OpenedRide({id: ride})))
				)
			),
			// The ride on show.
			opened: Option.map(open, Struct.get('id')),
			openingDocument: model.openingDocument,
			previewIds,
			// Asked before a train goes.
			question: Option.map(askedOf(model), flight =>
				deleteQuestion(placeAndDay(flight), {
					confirm: p.part((el, event: string) => el.on(event, Message.Confirm())),
					dismiss: p.part((el, event: string) => el.on(event, Message.DismissQuestion()))
				})
			),
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			// Every ride, in the order it is travelled.
			rides: Option.match(board, {onNone: Array.empty<Ride>, onSome: found => ridesOf(found, now)}),
			routeMissing: notFound,
			// The way out of a link to nothing.
			selection: {back: p.part((el, event: string) => el.on(event, Message.Back()))},
			// What is asked of a share that needs a look: send it again, or let it go.
			settleShare: p.part((el, event: string) =>
				el.on(event, payload =>
					Option.getOrUndefined(
						Option.map(
							Schema.decodeUnknownOption(Schema.Struct({id: ShareId, retry: Schema.Boolean}))(payload),
							chosen => (chosen.retry ? Message.RetryShare({id: chosen.id}) : Message.DropShare({id: chosen.id}))
						)
					)
				)
			),
			// The shares that need a look, each with its cause, apart from the ones on their way.
			shares: {
				answered: Array.filter(model.shares, share => share.state !== 'sending'),
				sending: Array.countBy(model.shares, share => share.state === 'sending')
			},
			signedIn: loaded ? signedIn({account: AsyncResult.value(model.account), saved: read.signOut}) : Option.none(),
			// The ticket opened over the rides.
			ticket,
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const account = ownerOf($.model.account)
		const now = clockOf($.model, $.props.now)
		// The board on show, saved or live, so a gate it shows stops being advertised on time.
		const expires = Option.flatMap(shownBoard($.model).snapshot, board => nextGateExpiry(board.flights, now))
		return [
			reopenBoard(copy => Message.Reopened({copy})),
			keepBoard({ready: $.model.copyReady}),
			Router.subscription(TripsRoute, $.model.route, route => Message.Route({route})),
			Subscription.make(
				'account',
				observeRead(
					TripsReads.useSync(reads => reads.account),
					result => Message.Account({result})
				)
			),
			Option.getOrUndefined(
				Option.map(account, id =>
					Subscription.make('board', id, () =>
						observeRead(
							TripsReads.useSync(reads => reads.boardAtoms(id)),
							result => Message.Board({result})
						)
					)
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
			Subscription.make('push', registering),
			Subscription.make(
				'saved-documents',
				Stream.map(savedDocuments, ids => Message.SavedDocuments({ids}))
			),
			$.model.waited
				? undefined
				: Subscription.make('waited', Stream.fromEffect(Effect.as(Effect.sleep(SETTLE), Message.Waited()))),
			gateCutover(expires, at => Message.GateExpired({now: at})),
			Subscription.make(
				'foreground',
				Stream.map(activated, () => Message.Reread({foreground: true}))
			),
			Subscription.make(
				'left',
				Stream.map(left, () => Message.Left())
			),
			Option.isSome(account)
				? queuedShares({sending: Array.some($.model.shares, share => share.state === 'sending')}, settled =>
						Message.Shares({settled})
					)
				: undefined
		]
	},
	update
})

export type TripsScreen = AppScreen<Component.Headless.Parts<typeof Screen>> & {
	readonly preview: Component.Headless.Parts<typeof TicketPreview>
}

const app = shellApp({
	every: '1 minute',
	name: 'Trips',
	props: Schema.Struct({route: TripsRoute}),
	screen: Screen,
	workspace: Layer.empty
})

export function TripsApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: TripsScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		TicketPreview(h, {
			key: 'ticket-preview',
			props: {ids: screen.previewIds, local: screen.local, ride: screen.opened},
			view: preview =>
				view(h, {...screen, preview, reload: (el, event) => screen.retry(screen.reload(el, event), event)})
		})
	)
}
