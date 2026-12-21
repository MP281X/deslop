import {Array, DateTime, Effect, Option, Predicate, Schema, Stream, String, Struct, Function, pipe} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {RECONNECTING} from '@deslop/components/format'
import {chooseRow, chooseToolbar, searchEdit} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {Freshness, freshnessOf, headLine} from '@deslop/components/verdict'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeDetailPane, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {selection} from '@deslop/runtime/client/workspace'

import {TripsReads, activated, keepBoard, registering, reopenBoard, savedDocuments} from './board/screen.ts'
import {tripDetail} from './pass/screen.ts'
import {Run, navigation} from './reads.ts'
import {TicketPreview} from './tickets/view.ts'
import {Message, Writes, definition, ownerOf, shownWithout, update} from './workspace/screen.ts'

import {queuedShares} from '#capture/screen.ts'
import {DocumentId, FlightId} from '#flights/contract.ts'
import type {FlightDocument} from '#flights/contract.ts'
import {notCurrent, shownBoard} from '#flights/screen.ts'
import type {ShareId} from '#flights/screen.ts'
import {nextGateExpiry} from '#flights/shared.ts'
import {TripsTab, nextTrainOf, sectionLine, ticketOf} from '#home/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {itinerary} from '#itinerary/screen.ts'
import type {TripDocument} from '#itinerary/screen.ts'
import {gateCutover} from '#tracking/screen.ts'

// How long a saved board stands in quietly while the server still answers, so a normal launch never flashes a saved notice.
const SETTLE = '2 seconds'

function legChoice(chosen: string, flightId: FlightId) {
	if (chosen === 'page') return Message.ClosedTicket()
	if (String.startsWith(chosen, 'ticket:')) {
		return Option.getOrUndefined(
			Option.map(Schema.decodeOption(DocumentId)(String.slice(chosen, 'ticket:'.length)), id =>
				Message.Select({document: Option.some(id), id: flightId})
			)
		)
	}
	return Option.getOrUndefined(Option.map(Schema.decodeOption(FlightId)(chosen), id => Message.OpenedDelete({id})))
}

const Screen = definition.make({
	init: $ => ({
		account: AsyncResult.initial(),
		board: AsyncResult.initial(),
		copy: Option.none(),
		copyReady: false,
		dayDocument: Option.none(),
		detailVisible: false,
		dialog: Option.none(),
		document: Option.none(),
		error: Option.none(),
		openingDocument: Option.none(),
		query: '',
		reachable: true,
		removing: [],
		renumbered: [],
		route: $.props.route,
		savedDocuments: [],
		section: 'upcoming',
		shares: [],
		waited: false,
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const pending = p.isRunning(Run)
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
		function listedFor(target: typeof id) {
			return pipe(
				flights,
				Option.filter(() => loaded),
				Option.map(rows =>
					itinerary(rows, now, documents, {
						current: !read.local && !read.stale,
						renumbered: model.renumbered,
						saved: model.savedDocuments,
						target
					})
				)
			)
		}
		const asked = listedFor(id)
		// With nothing chosen the day of the next train stands open, so the open Duo and a wide window show its journey and ticket beside the list without a tap; folded, the list still leads.
		const listed =
			Option.isSome(id) || model.section !== 'upcoming'
				? asked
				: pipe(
						asked,
						Option.flatMap(found => nextTrainOf(found, now)),
						Option.match({onNone: () => asked, onSome: next => listedFor(Option.some(next.id))})
					)
		const selected = Option.flatMap(listed, Struct.get('selected'))
		const missing = Option.isSome(id) && loaded && Option.isNone(selected)
		const board = Option.map(selected, day => tripDetail(day, now))
		const defaultId = Option.flatMap(listed, Struct.get('focus'))
		// One document that covers several trains, such as a through ticket, is one ticket.
		const tickets = pipe(
			listed,
			Option.map(Struct.get('documents')),
			Option.getOrElse(Array.empty<TripDocument>),
			Array.dedupeWith((one, other) => one.id === other.id)
		)
		// A ticket chosen in the open day, or the one the Live Activity's tap opens: the first of its train under way that is not a Wallet pass.
		const linked = TripsRoute.isAnyOf(['Day'])(model.route) && Option.isSome(model.route.search.ticket)
		const active = Option.map(selected, Struct.get('active'))
		// The first ticket `keep` allows: its train under way first, else the day's first.
		function activeFirst(keep: (doc: TripDocument) => boolean) {
			return pipe(tickets, Array.filter(keep), found =>
				pipe(
					found,
					Array.findFirst(doc => Option.contains(active, doc.flightId)),
					Option.orElse(() => Array.head(found))
				)
			)
		}
		const ticket = Option.orElse(ticketOf(tickets, model.document), () =>
			activeFirst(doc => linked && doc.mime !== 'application/vnd.apple.pkpass')
		)
		// A ticket opens only when asked: chosen, or the Live Activity's tap.
		const ticketOpen = Option.isSome(model.document) || (linked && Option.isSome(ticket))
		// The open day's own tickets, shown on its card under the journey without a tap: never a Wallet pass, and only one this device can reach. The card shows the one switched to, else its train under way first.
		function onCard(doc: TripDocument) {
			return doc.mime !== 'application/vnd.apple.pkpass' && (!read.local || doc.saved)
		}
		const dayTickets = Array.filter(tickets, onCard)
		const dayTicket = pipe(
			dayTickets,
			Array.findFirst(doc => Option.contains(model.dayDocument, doc.id)),
			Option.orElse(() => activeFirst(onCard))
		)
		const previewId = ticketOpen
			? pipe(
					ticket,
					Option.filter(doc => doc.mime !== 'application/vnd.apple.pkpass' && (!read.local || doc.saved)),
					Option.map(Struct.get('id'))
				)
			: Option.map(dayTicket, Struct.get('id'))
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
		const owner = ownerOf(model.account)
		const freshness = freshnessOf({
			live: loaded && !read.local && !read.stale,
			updated: read.updatedAt,
			waiting: loading
		})
		const nextTrain = Option.flatMap(listed, found => nextTrainOf(found, now))
		return {
			board,
			checkDistance: p.part((el, event: string, point: {latitude: number; longitude: number; name: string}) =>
				el.on(event, Message.CheckDistance(point))
			),
			// Another ticket on the day's card, switched in place by its id.
			chooseDayTicket: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload =>
					Option.getOrUndefined(
						pipe(
							idOf(payload),
							Option.flatMap(Schema.decodeOption(DocumentId)),
							Option.map(docId => Message.ShowDayTicket({id: docId}))
						)
					)
				)
			),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(
				chooseRow<Message>({
					back: Message.Back(),
					open: row => Option.map(Schema.decodeOption(FlightId)(row), chosen => Message.OpenedLeg({id: chosen}))
				})
			),
			confirm: p.part((el, event: string, flightId: FlightId) => el.on(event, Message.ConfirmedDelete({id: flightId}))),
			dayTicket,
			dayTickets,
			defaultId,
			detailPlace: Option.getOrUndefined(
				Option.map(defaultId, dayId => `${Option.getOrElse(owner, Function.constant('local'))}:day:${dayId}`)
			),
			dialog: model.dialog,
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			dropShare: p.part((el, event: string, shareId: ShareId) => el.on(event, Message.DropShare({id: shareId}))),
			error: model.error,
			// The line under the title only when the board is not current: when it last answered, or offline. Live, the title stands alone.
			headLine: Freshness.isAnyOf(['Live', 'Waiting'])(freshness) ? '' : headLine(freshness, []),
			itinerary: listed,
			// Actions in the selected leg and its journey.
			legAction: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload =>
					Option.match(Option.all([idOf(payload), defaultId]), {
						onNone: Function.constUndefined,
						onSome: choice => legChoice(choice[0], choice[1])
					})
				)
			),
			listPlace: `${Option.getOrElse(owner, Function.constant('local'))}:trips`,
			// Waiting for the board, or the board failed with nothing saved to show; a refusal is the shell's.
			listRead: Option.match(failure, {
				onNone: () => (loading ? LOADING : READY),
				onSome: cause => PaneRead.Failed({cause, noun: 'trips'})
			}),
			loading,
			local: read.local,
			missing,
			nextTrain,
			notice: notCurrent(read, Option.flatMap(listed, Struct.get('notice'))),
			now,
			openDocument: p.part((el, event: string, docId: DocumentId) => el.on(event, Message.OpenDocument({id: docId}))),
			// The next train's card opens its ticket in place, as a chosen ticket opens.
			openTicket: p.part((el, event: string, flightId: FlightId, docId: DocumentId) =>
				el.on(event, Message.Select({document: Option.some(docId), id: flightId}))
			),
			openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenUrl({url}))),
			openingDocument: model.openingDocument,
			pending,
			previewId,
			// What the search narrows the trains to, in the web's bar and the iPhone's.
			query: model.query,
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			retryShare: p.part((el, event: string, shareId: ShareId) => el.on(event, Message.RetryShare({id: shareId}))),
			routeMissing: notFound,
			// Each edit of the search, in the web's bar or the iPhone's.
			searchInput: p.part(searchEdit(query => Message.Searched({query}))),
			section: model.section,
			sectionLine: sectionLine(listed, now),
			selection: selection(p, {
				back: Message.Back(),
				id,
				open: true,
				select: (rowId: FlightId) => Message.Select({document: Option.none(), id: rowId})
			}),
			// The shares that need a look, each with its cause, apart from the ones on their way.
			shares: {
				answered: Array.filter(model.shares, share => share.state !== 'sending'),
				sending: Array.countBy(model.shares, share => share.state === 'sending')
			},
			showList: p.part((el, event: string) => el.on(event, Message.ShowList())),
			signedIn: loaded ? signedIn({account: AsyncResult.value(model.account), saved: read.signOut}) : Option.none(),
			stale: read.stale,
			ticket,
			// A ticket was opened in the day, so the iPhone shows it in the page's place and the web loads it.
			ticketChosen: ticketOpen,
			// A train's own ticket, so the next train's card offers it: never a Wallet pass, which opens in Wallet.
			ticketOf: (flightId: FlightId) =>
				pipe(
					documents,
					Array.findFirst(doc => doc.flightId === flightId && doc.mime !== 'application/vnd.apple.pkpass'),
					Option.map(Struct.get('id'))
				),
			tickets,
			// Upcoming or past trips, chosen in the section menu or the sidebar by its id.
			tripsTab: p.part(chooseToolbar(TripsTab, input => Message.ShowSection({section: input.id}))),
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
			Subscription.make(
				'detail-pane',
				observeDetailPane(visible => Message.DetailVisible({visible}))
			),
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
	workspace: navigation.layer
})

export function TripsApp<V extends View.Elements, R>(
	elements: View.Vocabulary<V>,
	view: (h: View.WithTags<never, unknown, V>, screen: TripsScreen) => View.Content<never, R>
) {
	return app(elements, (h, screen) =>
		TicketPreview(h, {
			key: 'ticket-preview',
			props: {chosen: screen.ticketChosen, id: screen.previewId, local: screen.local},
			view: preview =>
				view(h, {...screen, preview, reload: (el, event) => screen.retry(screen.reload(el, event), event)})
		})
	)
}
