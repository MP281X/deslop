import {
	Array,
	Cause,
	DateTime,
	Effect,
	HashMap,
	HashSet,
	Layer,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {RECONNECTING} from '@deslop/components/format'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, READY} from '@deslop/components/panes'
import {NO_DELETIONS, offeredUndo} from '@deslop/components/undo'
import type {UndoOptions} from '@deslop/components/undo'
import {Freshness, freshnessOf, headLine} from '@deslop/components/verdict'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {undoEnding, undoText} from '@deslop/runtime/client/deletes'
import {failedPane, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'

import {TripsReads, activated, keepBoard, registering, reopenBoard, savedDocuments} from './board/screen.ts'
import {legActions} from './pass/screen.ts'
import {boardingCodes} from './tickets/shared.ts'
import type {TicketCode} from './tickets/shared.ts'
import {TicketPreview} from './tickets/view.ts'
import {Message, Writes, definition, ownerOf, shownWithout, update} from './workspace/screen.ts'

import {queuedShares} from '#capture/screen.ts'
import type {DocumentId, Flight, FlightDocument, FlightId} from '#flights/contract.ts'
import {ShareId, notCurrent, shownBoard} from '#flights/screen.ts'
import {nextGateExpiry, titleOf} from '#flights/shared.ts'
import {TRIPS_WORDS, lineOf} from '#home/screen.ts'
import type {LineTrip} from '#home/screen.ts'
import {TripsRoute, targetOf, ticketLinkOf} from '#itinerary/contract.ts'
import {dayDocuments, itinerary} from '#itinerary/screen.ts'
import {gateCutover} from '#tracking/screen.ts'

// How long a saved board stands in quietly while the server still answers, so a normal launch never flashes a saved notice.
const SETTLE = '2 seconds'

const Screen = definition.make({
	init: $ => ({
		account: AsyncResult.initial(),
		board: AsyncResult.initial(),
		copy: Option.none(),
		copyReady: false,
		deletions: NO_DELETIONS,
		document: Option.none(),
		error: Option.none(),
		failure: Option.none(),
		opened: [],
		openingDocument: Option.none(),
		reachable: true,
		route: $.props.route,
		savedDocuments: [],
		shares: [],
		waited: false,
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const now = DateTime.max(
			p.props.now,
			Option.getOrElse(model.woke, () => p.props.now)
		)
		const read = shownWithout(model)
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
		// With nothing chosen, or a trip that left, the next one is on show.
		const selected = Option.flatMap(board, found => Option.orElse(found.selected, () => found.next))
		const line = Option.match(board, {
			onNone: Array.empty<LineTrip>,
			onSome: found => lineOf(found, {now, opened: model.opened})
		})
		const open = Array.filter(line, trip => Option.isSome(trip.trip))
		const openDocuments = Array.map(open, trip => ({
			day: trip.day,
			documents: dayDocuments(trip.day, documents, model.savedDocuments)
		}))
		const tickets = Array.flatMap(openDocuments, Struct.get('documents'))
		// A ticket opens only when asked: chosen on an open trip, or by the Live Activity's tap, which opens its train's own, a Wallet pass aside.
		const linked = Option.isSome(ticketLinkOf(model.route))
		const ticket = pipe(
			model.document,
			Option.flatMap(chosen => Array.findFirst(tickets, doc => doc.id === chosen)),
			Option.orElse(() =>
				pipe(
					board,
					Option.flatMap(Struct.get('selected')),
					Option.filter(() => linked),
					Option.flatMap(day =>
						Array.findFirst(tickets, doc => doc.flightId === day.active && doc.mime !== 'application/vnd.apple.pkpass')
					)
				)
			)
		)
		const writable = !read.local && !read.stale
		const actions = Array.flatMap(openDocuments, trip =>
			Array.flatMap(trip.day.legs, (_leg, index) =>
				legActions(trip.day, index, {documents: trip.documents, live: writable, local: read.local})
			)
		)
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
		const standing = pipe(
			open,
			Array.flatMap(trip => trip.day.legs),
			Array.map(Struct.get('id')),
			HashSet.fromIterable
		)
		const previewIds = pipe(
			readable,
			Array.filter(doc => HashSet.has(standing, doc.flightId)),
			Array.map(Struct.get('id')),
			Array.dedupe
		)
		const failure = pipe(
			read.problem,
			Option.filter(problem => !isDeniedCause(problem)),
			Option.map(() => {
				if (Predicate.isNotUndefined(read.failureReason)) return read.failureReason
				if (model.copyReady && Option.isNone(model.copy) && !model.reachable) {
					return 'No trips saved on this device. Trips will load when you reconnect.'
				}
				return RECONNECTING
			})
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
			actions: (leg: FlightId) => Array.filter(actions, action => String.startsWith(action.id, `${leg}:`)),
			closeTicket: p.part((el, event: string) => el.on(event, Message.ClosedTicket())),
			// The codes a leg is boarded with, one per traveller: none while its tickets are still being read.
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
							found => boardingCodes(found, flight, Array.fromIterable(HashMap.values(byId)))
						)
					)
				),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedFailure())),
			error: model.error,
			failure: model.failure,
			// Folds a trip opened on the line, by its id.
			fold: p.part((el, event: string, idOf: (payload: unknown) => Option.Option<FlightId>) =>
				el.on(event, payload =>
					Option.getOrUndefined(Option.map(idOf(payload), chosen => Message.FoldedTrip({id: chosen})))
				)
			),
			// The line under the title only when the board is not current: when it last answered, or offline. Live, the title stands alone.
			headLine: Freshness.isAnyOf(['Live', 'Waiting'])(freshness) ? '' : headLine(freshness, []),
			// Every trip, in the order it is travelled.
			line,
			linked,
			// Waiting for the board, or the board failed with nothing saved to show; a refusal is the shell's.
			listRead: Option.match(failure, {
				onNone: () => (loading ? LOADING : READY),
				onSome: why =>
					failedPane(
						Option.getOrElse(read.problem, () => Cause.empty),
						{app: 'Trips', noun: 'trips', why}
					)
			}),
			local: read.local,
			notice: Option.orElse(Option.fromUndefinedOr(notCurrent(read, Option.flatMap(board, Struct.get('notice')))), () =>
				Option.liftPredicate(
					TRIPS_WORDS.missing,
					() => Option.isSome(id) && Option.exists(board, found => Option.isNone(found.selected))
				)
			),
			// Puts a trip on show, by its id.
			open: p.part((el, event: string, chosenOf: (payload: unknown) => Option.Option<{alone: boolean; id: FlightId}>) =>
				el.on(event, payload => Option.getOrUndefined(Option.map(chosenOf(payload), Message.OpenedTrip)))
			),
			// The trip a link or a tap opened, none while the next one is on show by itself.
			opened: pipe(board, Option.flatMap(Struct.get('selected')), Option.map(Struct.get('id'))),
			openingDocument: model.openingDocument,
			previewIds,
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			routeMissing: notFound,
			// The trip on show.
			selected: Option.map(selected, Struct.get('id')),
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
			// The ticket opened over the line.
			ticket,
			// The trains just deleted, while they can still be brought back.
			undo: Option.map(
				offeredUndo(model.deletions),
				offer =>
					({
						attempt: offer.attempt,
						text: undoText(offer.items, {
							problem: Option.map(model.failure, Struct.get('text')),
							title: titleOf,
							words: ['ride', 'rides']
						}),
						undo: p.part((el, event: string) => el.on(event, Message.Undo({attempt: offer.attempt})))
					}) satisfies UndoOptions
			),
			writes: model.writes
		}
	},
	subscriptions: $ => {
		const account = ownerOf($.model.account)
		const now = DateTime.max(
			$.props.now,
			Option.getOrElse($.model.woke, () => $.props.now)
		)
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
			...undoEnding($.model.deletions, attempt => Message.UndoExpired({attempt})),
			Subscription.make(
				'foreground',
				Stream.map(activated, () => Message.Reread({foreground: true}))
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
			props: {ids: screen.previewIds, local: screen.local},
			view: preview =>
				view(h, {...screen, preview, reload: (el, event) => screen.retry(screen.reload(el, event), event)})
		})
	)
}
