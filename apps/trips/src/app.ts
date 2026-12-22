import {
	Array,
	Cause,
	DateTime,
	Effect,
	HashMap,
	HashSet,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	Function,
	pipe
} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {Component, View} from 'effect/ui'

import {RECONNECTING} from '@deslop/components/format'
import {searchEdit} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, READY} from '@deslop/components/panes'
import {NO_DELETIONS, OPEN_SETTLES, offeredUndo} from '@deslop/components/undo'
import type {UndoOptions} from '@deslop/components/undo'
import {Freshness, freshnessOf, headLine} from '@deslop/components/verdict'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {undoEnding, undoText} from '@deslop/runtime/client/deletes'
import {failedPane, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeDetailPane, observeRead} from '@deslop/runtime/client/shell'
import {signedIn} from '@deslop/runtime/client/sign-out'
import {selection} from '@deslop/runtime/client/workspace'

import {TripsReads, activated, keepBoard, registering, reopenBoard, savedDocuments} from './board/screen.ts'
import {legActions} from './pass/screen.ts'
import type {LegAction} from './pass/screen.ts'
import {Delete, navigation} from './reads.ts'
import {boardingCodes} from './tickets/shared.ts'
import type {TicketCode} from './tickets/shared.ts'
import {TicketPreview} from './tickets/view.ts'
import {Message, Writes, definition, ownerOf, shownWithout, update} from './workspace/screen.ts'

import {queuedShares} from '#capture/screen.ts'
import {FlightId} from '#flights/contract.ts'
import type {Flight, FlightDocument, DocumentId} from '#flights/contract.ts'
import {ShareId, notCurrent, shownBoard} from '#flights/screen.ts'
import {nextGateExpiry, titleOf} from '#flights/shared.ts'
import {ticketOf, tripOf} from '#home/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {itinerary, nextDayOf} from '#itinerary/screen.ts'
import type {TripDocument} from '#itinerary/screen.ts'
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
		detailVisible: false,
		document: Option.none(),
		error: Option.none(),
		failure: Option.none(),
		openingDocument: Option.none(),
		query: '',
		reachable: true,
		renumbered: [],
		route: $.props.route,
		savedDocuments: [],

		shares: [],
		waited: false,
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const pending = p.isRunning(Delete)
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
		// With nothing chosen the next trip stands open, on every host: the app is that trip, and the list only changes which.
		const listed = Option.isSome(id)
			? asked
			: pipe(
					asked,
					Option.flatMap(nextDayOf),
					Option.match({onNone: () => asked, onSome: next => listedFor(Option.some(next.id))})
				)
		const selected = Option.flatMap(listed, Struct.get('selected'))
		const missing = Option.isSome(id) && loaded && Option.isNone(selected)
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
		const ticket = Option.orElse(ticketOf(tickets, model.document), () =>
			pipe(
				tickets,
				Array.filter(doc => linked && doc.mime !== 'application/vnd.apple.pkpass'),
				found =>
					pipe(
						found,
						Array.findFirst(doc => Option.contains(active, doc.flightId)),
						Option.orElse(() => Array.head(found))
					)
			)
		)
		// A ticket opens only when asked: chosen, or the Live Activity's tap.
		const ticketOpen = Option.isSome(model.document) || (linked && Option.isSome(ticket))
		const writable = !read.local && !read.stale
		const actions = Option.match(selected, {
			onNone: Array.empty<LegAction>,
			onSome: day =>
				Array.flatMap(day.legs, (_leg, index) =>
					legActions(day, index, {
						documents: Option.match(listed, {onNone: Array.empty<TripDocument>, onSome: Struct.get('documents')}),
						live: writable,
						local: read.local,
						now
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
		const board = HashMap.fromIterable(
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
			Record.map(links => Array.getSomes(Array.map(links, link => HashMap.get(board, link.flightId))))
		)
		const previewIds = pipe(
			readable,
			Array.filter(doc => Option.exists(selected, day => Array.some(day.legs, leg => leg.id === doc.flightId))),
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
		const owner = ownerOf(model.account)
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
					board,
					HashMap.get(leg),
					Option.flatMap(flight =>
						Option.map(
							pipe(
								readable,
								Array.filter(doc => doc.flightId === leg),
								Array.map(doc => Option.map(scanned(doc.id), codes => ({codes, served: served[doc.id] ?? []}))),
								Option.all
							),
							found => boardingCodes(found, flight, Array.fromIterable(HashMap.values(board)))
						)
					)
				),
			defaultId,
			detailPlace: Option.getOrUndefined(
				Option.map(defaultId, dayId => `${Option.getOrElse(owner, Function.constant('local'))}:day:${dayId}`)
			),
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedFailure())),
			error: model.error,
			failure: model.failure,
			// The line under the title only when the board is not current: when it last answered, or offline. Live, the title stands alone.
			headLine: Freshness.isAnyOf(['Live', 'Waiting'])(freshness) ? '' : headLine(freshness, []),
			itinerary: listed,
			listPlace: `${Option.getOrElse(owner, Function.constant('local'))}:trips`,
			// Waiting for the board, or the board failed with nothing saved to show; a refusal is the shell's.
			listRead: Option.match(failure, {
				onNone: () => (loading ? LOADING : READY),
				onSome: why =>
					failedPane(
						Option.getOrElse(read.problem, () => Cause.empty),
						{app: 'Trips', noun: 'trips', why}
					)
			}),
			loading,
			local: read.local,
			missing,
			notice: notCurrent(read, Option.flatMap(listed, Struct.get('notice'))),
			now,
			// The trip an iPhone list or its sidebar opens, by its id.
			openDay: p.part((el, event: string) =>
				el.on(event, payload =>
					Option.getOrUndefined(
						Option.map(Schema.decodeUnknownOption(Schema.Struct({id: FlightId}))(payload), chosen =>
							Message.OpenedLeg({id: chosen.id})
						)
					)
				)
			),
			openingDocument: model.openingDocument,
			pending,
			previewIds,
			// What the search narrows the trains to, in the web's bar and the iPhone's.
			query: model.query,
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			routeMissing: notFound,
			// Each edit of the search, in the web's bar or the iPhone's.
			searchInput: p.part(searchEdit(query => Message.Searched({query}))),
			selection: selection(p, {
				back: Message.Back(),
				id,
				open: true,
				select: (rowId: FlightId) => Message.Select({document: Option.none(), id: rowId})
			}),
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
			showList: p.part((el, event: string) => el.on(event, Message.ShowList())),
			signedIn: loaded ? signedIn({account: AsyncResult.value(model.account), saved: read.signOut}) : Option.none(),
			stale: read.stale,
			ticket,
			// A ticket was opened in the day, so the iPhone shows it in the page's place and the web loads it.
			ticketChosen: ticketOpen,
			tickets,
			// The trip on show.
			trip: Option.map(selected, day => tripOf(day, now)),
			// The train deleted last, while it can still be brought back.
			undo: Option.map(
				offeredUndo(model.deletions),
				item =>
					({
						attempt: item.attempt,
						text: undoText(item, {problem: Option.map(model.failure, Struct.get('text')), title: titleOf(item.row)}),
						undo: p.part((el, event: string) => el.on(event, Message.Undo({attempt: item.attempt})))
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
			...undoEnding($.model.deletions, attempt => Message.UndoExpired({attempt})),
			...Option.toArray(
				Option.map($.model.deletions.settling, opened =>
					Subscription.make('open-settled', opened, () =>
						Stream.fromEffect(Effect.as(Effect.sleep(OPEN_SETTLES), Message.OpenSettled()))
					)
				)
			),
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
			props: {ids: screen.previewIds, local: screen.local},
			view: preview =>
				view(h, {...screen, preview, reload: (el, event) => screen.retry(screen.reload(el, event), event)})
		})
	)
}
