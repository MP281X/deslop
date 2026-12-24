import {Array, Function, HashMap, HashSet, Option, Record, Schema, Stream, String, Struct, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Head, Router, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {deleteQuestion} from '@deslop/components/components'
import type {ToolbarOptions} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {observe} from '@deslop/runtime/client/atom'
import {paneRead} from '@deslop/runtime/client/pane'
import {observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'

import {TripsReads, activated, left, registering, savedDocuments} from './board/screen.ts'
import {legActions} from './pass/screen.ts'
import type {LegAction} from './pass/screen.ts'
import {TicketPreview} from './previews/screen.ts'
import {boardingCodes} from './tickets/shared.ts'
import type {TicketCode} from './tickets/shared.ts'
import {Message, Writes, askedOf, clockOf, definition, ownerOf, update} from './workspace/screen.ts'

import {queuedShares} from '#capture/screen.ts'
import {tripLines} from '#home/screen.ts'
import type {TripLine} from '#home/screen.ts'
import {TripsRoute, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {dayDocuments, itinerary, nextRide, travelled} from '#itinerary/screen.ts'
import type {Itinerary, TripDocument} from '#itinerary/screen.ts'
import type {DocumentId, Ride, RideDocument, RideId} from '#rides/contract.ts'
import {ShareId, shownBoard} from '#rides/screen.ts'
import {nextGateExpiry, placeAndDay, titleOf} from '#rides/shared.ts'
import {gateCutover} from '#tracking/screen.ts'

// A ride and the day it is on, while the board has it.
function rideIn(board: Itinerary, ride: Option.Option<RideId>) {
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
				Option.flatMap(asked => Array.findFirst(asked.board.rides, ride => ride.id === asked.id)),
				Option.match({onNone: Function.constant('Trips'), onSome: placeAndDay})
			)
		)
	],
	init: $ => ({
		account: AsyncResult.initial(),
		asking: Option.none(),
		behind: [],
		blocked: false,
		board: AsyncResult.initial(),
		document: Option.none(),
		error: Option.none(),
		failure: Option.none(),
		goingBack: false,
		held: Option.none(),
		index: 0,
		left: Option.none(),
		openingDocument: Option.none(),
		reachable: true,
		returned: false,
		route: $.props.route,
		savedDocuments: [],
		savedSignOut: false,
		shares: [],
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const now = clockOf(model, p.props.now)
		const read = shownBoard(model)
		const rides = Option.map(read.snapshot, Struct.get('rides'))
		const documents = pipe(
			read.snapshot,
			Option.map(Struct.get('documents')),
			Option.getOrElse(Array.empty<RideDocument>)
		)
		const id = targetOf(model.route)
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const loaded = Option.isSome(rides) && !notFound
		const board = pipe(
			rides,
			Option.filter(() => loaded),
			Option.map(rows => itinerary(rows, now, {current: !read.local && !read.stale, target: id}))
		)
		const linked = Option.isSome(ticketLinkOf(model.route))
		// The trips travelled stand on a page of their own, which a link to one of their rides opens too.
		const past =
			TripsRoute.isAnyOf(['Past'])(model.route) ||
			Option.exists(Option.all({board, id}), asked => travelled(asked.board, asked.id))
		// The day of the ride on show and that ride: the one chosen, else the one held while the clock runs, until its trip is over.
		const open = Option.flatMap(board, found =>
			pipe(
				rideIn(found, linked ? Option.none() : id),
				Option.orElse(() => Option.filter(rideIn(found, model.held), held => linked || !travelled(found, held.id))),
				Option.orElse(() => rideIn(found, nextRide(found)))
			)
		)
		const tickets = Option.match(open, {
			onNone: Array.empty<TripDocument>,
			onSome: shown =>
				Array.filter(dayDocuments(shown.day, documents, model.savedDocuments), doc => doc.rideId === shown.id)
		})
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
				rides,
				Option.getOrElse(Array.empty<Ride>),
				Array.map(ride => Tuple.make(ride.id, ride))
			)
		)
		// The trains each ticket is for, wherever in the board they are.
		const served = pipe(
			documents,
			Array.groupBy(Struct.get('id')),
			Record.map(links => Array.getSomes(Array.map(links, link => HashMap.get(byId, link.rideId))))
		)
		// The oldest report of a ride still to come that no newer one followed.
		const overdue = Option.flatMap(board, Struct.get('notice'))
		const previewIds = pipe(
			readable,
			Array.filter(doc => Option.exists(open, shown => shown.id === doc.rideId)),
			Array.map(Struct.get('id')),
			Array.dedupe
		)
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
			codes: (leg: RideId, scanned: (doc: DocumentId) => Option.Option<readonly TicketCode[]>) =>
				pipe(
					byId,
					HashMap.get(leg),
					Option.flatMap(ride =>
						Option.map(
							pipe(
								readable,
								Array.filter(doc => doc.rideId === leg),
								Array.map(doc => Option.map(scanned(doc.id), codes => ({codes, served: served[doc.id] ?? []}))),
								Option.all
							),
							found => boardingCodes(found, ride)
						)
					)
				),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedFailure())),
			error: model.error,
			failure: model.failure,
			lines: Option.match(board, {onNone: Array.empty<TripLine>, onSome: found => tripLines(found, now, {past})}),
			// Waiting for the board, or it failed with nothing saved to show.
			listRead: notFound ? READY : paneRead([awaited], {app: 'Trips', noun: 'trips'}),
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
			// The ride that stands open: among the trips travelled only one that was chosen.
			opened: pipe(
				open,
				Option.filter(() => !past || Option.isSome(id)),
				Option.map(Struct.get('id'))
			),
			openingDocument: model.openingDocument,
			// The lines of the other page, which a search finds too.
			others: Option.match(board, {
				onNone: Array.empty<TripLine>,
				onSome: found => tripLines(found, now, {past: !past})
			}),
			// The page of the trips travelled, whether there is one, and the way there and back.
			past: {
				any: Option.exists(board, found => Array.isReadonlyArrayNonEmpty(found.behind)),
				look: p.part((el, event: string) => el.on(event, Message.Looked({past: !past}))),
				shown: past
			},
			previewIds,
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
			signedIn: loaded
				? signedIn({account: AsyncResult.value(model.account), saved: model.savedSignOut})
				: Option.none(),
			// The ticket opened over the rides.
			ticket,
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const account = ownerOf($.model.account)
		const now = clockOf($.model, $.props.now)
		// The board on show, saved or live, so a gate it shows stops being advertised on time.
		const expires = Option.flatMap(shownBoard($.model).snapshot, board => nextGateExpiry(board.rides, now))
		return [
			Router.subscription(TripsRoute, $.model.route, (route, location) =>
				Message.Route({index: location.index, route})
			),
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
				'savedSignOut',
				Stream.unwrap(TripsReads.useSync(reads => observe(reads.savedSignOut, value => Message.SavedSignOut({value}))))
			),
			Subscription.make(
				'reachable',
				Stream.unwrap(
					TripsReads.useSync(reads => observe(reads.reachable, reachable => Message.Reachable({reachable})))
				)
			),
			Subscription.make(
				'blocked',
				Stream.unwrap(TripsReads.useSync(reads => observe(reads.blocked, blocked => Message.Blocked({blocked}))))
			),
			Subscription.make('push', registering),
			Subscription.make(
				'saved-documents',
				Stream.map(savedDocuments, ids => Message.SavedDocuments({ids}))
			),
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

const app = shellApp({every: '1 minute', name: 'Trips', props: Schema.Struct({route: TripsRoute}), screen: Screen})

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
