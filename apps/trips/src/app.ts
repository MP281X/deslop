import {Array, Boolean, DateTime, Effect, HashMap, Option, Schema, Stream, String, pipe, Struct, Function} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import {Control, chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {shellApp} from '@deslop/runtime/client/app-shell'
import type {AppScreen} from '@deslop/runtime/client/app-shell'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeRead} from '@deslop/runtime/client/shell'
import {selection} from '@deslop/runtime/client/workspace'

import {
	TripsReads,
	activated,
	bookingDrops,
	keepBoard,
	pasted,
	registering,
	reopenBoard,
	savedDocuments
} from './board/screen.ts'
import {boardOf, flightIndex, openedFlight} from './connections/shared.ts'
import {boardingPass} from './pass/screen.ts'
import {ImportBooking, OpenDocument, Run, navigation} from './reads.ts'
import {Message, SUBMIT_TYPED, Writes, ownerOf, definition, update, toolbarButton} from './workspace/screen.ts'

import {queuedShares} from '#capture/screen.ts'
import {DocumentId, FlightId} from '#flights/contract.ts'
import {BookingDraft, ImportIntent, bookingFile, shownBoard} from '#flights/screen.ts'
import type {ShareId, TicketSelection} from '#flights/screen.ts'
import {arrived, mapsLink, isBooked, nextGateExpiry} from '#flights/shared.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {itinerary} from '#itinerary/screen.ts'
import {gateCutover} from '#tracking/screen.ts'

// How long a saved board stands in quietly while the server still answers, so a normal launch never flashes a saved notice.
const SETTLE = '2 seconds'

// A leg row's ticket action is named by the ticket it opens.
const TICKET = 'ticket:'

// What a leg row's action asks for: its ticket, else the question before the leg is deleted; nothing for an id it does not know.
function legChoice(chosen: string) {
	if (!String.startsWith(chosen, TICKET)) {
		return Option.getOrUndefined(
			Option.map(Schema.decodeOption(FlightId)(chosen), leg => Message.OpenedDelete({id: leg}))
		)
	}
	return Option.getOrUndefined(
		Option.map(Schema.decodeOption(DocumentId)(String.slice(chosen, TICKET.length)), ticket =>
			Message.OpenDocument({id: ticket})
		)
	)
}

const Screen = definition.make({
	init: $ => ({
		account: AsyncResult.initial(),
		board: AsyncResult.initial(),
		copy: Option.none(),
		copyReady: false,
		dialog: Option.none(),
		error: Option.none(),
		paste: BookingDraft.empty,
		reachable: true,
		route: $.props.route,
		savedDocuments: [],
		shares: [],
		waited: false,
		woke: Option.none(),
		writes: Writes.none
	}),
	parts: (p, model) => {
		const pending = Boolean.some([p.isRunning(Run), p.isRunning(ImportBooking), p.isRunning(OpenDocument)])
		const now = DateTime.max(
			p.props.now,
			Option.getOrElse(model.woke, () => p.props.now)
		)
		const read = shownBoard(model)
		const flights = Option.map(read.snapshot, Struct.get('flights'))
		const documents = pipe(read.snapshot, Option.map(Struct.get('documents')), Option.getOrElse(Array.empty))
		const target = targetOf(model.route)
		const id = Option.match(Option.all({flights, target}), {
			onNone: () => Option.map(target, Struct.get('id')),
			onSome: pair => Option.some(openedFlight(pair.flights, pair.target, now))
		})
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const loaded = Option.isNone(read.problem) && Option.isSome(flights) && !notFound
		const listed = pipe(
			flights,
			Option.filter(() => loaded),
			Option.map(rows => itinerary(rows, now, documents, {current: !read.local && !read.stale}))
		)
		const flight = Option.match(id, {
			// A past-only list still has a pass to show in the other pane. Never substitute it for a missing link.
			onNone: () =>
				pipe(
					flights,
					Option.flatMap(rows => boardOf(rows, now)),
					Option.orElse(() => Option.flatMap(listed, Struct.get('latest')))
				),
			onSome: found => Option.flatMap(flights, rows => HashMap.get(flightIndex(rows).byId, found))
		})
		const missing = Option.isSome(target) && Option.isSome(flights) && Option.isNone(flight)
		const board = pipe(
			Option.all({flight, flights}),
			Option.filter(() => loaded),
			Option.map(found =>
				boardingPass(found.flight, found.flights, now, {
					current: !read.local && !read.stale,
					documents,
					saved: model.savedDocuments
				})
			)
		)
		const detailToolbar = pipe(
			flight,
			// Directions to the departure only while the leg is still ahead of someone booked on it.
			Option.filter(found => Array.some(found.travellers, isBooked) && !arrived(found, now)),
			Option.map(found => {
				const href = mapsLink(found.from, 'directions')
				return toolbarButton(
					Control.cases.Link.make({href, id: 'directions', label: 'Directions', symbol: Option.some('location')}),
					Message.OpenUrl({url: href})
				)
			}),
			Option.toArray
		)

		// Add opens the booking sheet from a full list too; the iPhone's sheet adds what was typed in it.
		const add = toolbarButton(
			Control.cases.Command.make({
				disabled: pending || read.local || !loaded,
				id: 'add',
				label: 'Add booking',
				primary: true,
				symbol: Option.some('plus')
			}),
			Message.PasteVisibility({open: true})
		)
		const typedText = String.trim(model.paste.text)
		const failure = pipe(
			read.problem,
			Option.filter(problem => !isDeniedCause(problem)),
			Option.map(() => {
				if (model.copyReady && Option.isNone(model.copy) && !model.reachable) {
					return 'No saved board on this device'
				}
				return 'Couldn’t load Trips'
			})
		)
		const loading = Option.isNone(read.problem) && Option.isNone(flights) && !notFound
		const presses = [
			...Array.flatMap(detailToolbar, Struct.get('messages')),
			...add.messages,
			{
				id: SUBMIT_TYPED,
				onPress: Message.Import({
					dropped: false,
					input: pipe(
						typedText,
						Option.liftPredicate(String.isNonEmpty),
						Option.map(text => ImportIntent.cases.Text.make({text}))
					)
				})
			}
		]

		return {
			// The first booking's way in from the empty list: the sheet with its picker and text field.
			addBooking: p.part((el, event: string) => el.on(event, Message.PasteVisibility({open: true}))),
			board,
			canSignOut: loaded && (Option.exists(AsyncResult.value(model.account), Struct.get('signOut')) || read.signOut),
			cancel: p.part((el, event: string) =>
				el.on(
					event,
					Message.PasteVisibility({open: false}),
					event === 'cancel' ? {preventDefault: true as const} : undefined
				)
			),
			checkDistance: p.part((el, event: string, point: {latitude: number; longitude: number; name: string}) =>
				el.on(event, Message.CheckDistance(point))
			),
			// The one file chosen in the sheet, added as a dropped one is.
			choose: p.part((el, event: string, picked: (payload: unknown) => Option.Option<TicketSelection>) =>
				el.on(event, payload =>
					Option.getOrUndefined(
						Option.map(picked(payload), file =>
							Message.Import({dropped: false, input: Option.some(bookingFile(Option.some(file)))})
						)
					)
				)
			),
			// The row a native list's selection opens, or none after Back.
			chosen: p.part(
				chooseRow<Message>({
					back: Message.Back(),
					open: row => Option.map(Schema.decodeOption(FlightId)(row), chosen => Message.Select({id: chosen}))
				})
			),
			confirm: p.part((el, event: string, flightId: FlightId) => el.on(event, Message.ConfirmedDelete({id: flightId}))),
			connect: p.part((el, event: string, flightId: FlightId) => el.on(event, Message.Connect({id: flightId}))),
			defaultId: Option.map(flight, Struct.get('id')),
			detailToolbar: Array.map(detailToolbar, Struct.get('action')),
			dialog: model.dialog,
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			dropShare: p.part((el, event: string, shareId: ShareId) => el.on(event, Message.DropShare({id: shareId}))),
			error: model.paste.open ? model.paste.error : model.error,
			itinerary: listed,
			// A leg row's swipe or long press: its ticket, else the question before it is deleted.
			legAction: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload => Option.match(idOf(payload), {onNone: Function.constUndefined, onSome: legChoice}))
			),
			// Waiting for the board, or the board failed with nothing saved to show; a refusal is the shell's.
			listRead: Option.match(failure, {
				onNone: () => (loading ? LOADING : READY),
				onSome: message => PaneRead.Failed({message, retry: true})
			}),
			loading,
			local: read.local,
			missing,
			openDocument: p.part((el, event: string, docId: DocumentId) => el.on(event, Message.OpenDocument({id: docId}))),
			openUrl: p.part((el, event: string, url: string) => el.on(event, Message.OpenUrl({url}))),
			pasteOpen: model.paste.open,
			pasteRefused: model.paste.state === 'refused' || model.paste.state === 'retry',
			pending,
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			requestDelete: p.part(chooseToolbar(FlightId, Message.OpenedDelete)),
			retryImport: Boolean.every([Option.isSome(model.paste.error), Option.isSome(model.paste.selection)]),
			retryShare: p.part((el, event: string, shareId: ShareId) => el.on(event, Message.RetryShare({id: shareId}))),
			routeMissing: notFound,
			selection: selection(p, {
				back: Message.Back(),
				id: TripsRoute.isAnyOf(['NotFound'])(model.route)
					? id
					: Option.match(model.route.search.pane, {
							onNone: () => id,
							onSome: pane =>
								pane === 'list'
									? Option.none()
									: Option.some(
											pipe(
												id,
												Option.orElse(() => Option.map(flight, Struct.get('id'))),
												Option.getOrElse(Function.constant('board'))
											)
										)
						}),
				open: true,
				select: (rowId: FlightId) => Message.Select({id: rowId})
			}),
			// The share the list's status speaks for: a failure first, since it asks for a tap, else the ones on their way.
			settling: read.settling,
			shares: {
				failed: Array.findFirst(model.shares, share => share.state !== 'sending'),
				sending: Array.countBy(model.shares, share => share.state === 'sending')
			},
			stale: read.stale,
			// The text typed in the sheet, else the failed booking tried again.
			submit: p.part((el, event: string, typed: (payload: unknown) => Option.Option<string>) =>
				el.on(
					event,
					payload =>
						Message.Import({
							dropped: false,
							input: Option.map(typed(payload), text => ImportIntent.cases.Text.make({text}))
						}),
					{preventDefault: true}
				)
			),
			submitDisabled: pending,
			// Bookings arrive by share, paste or drop, and by Add, which opens the sheet that takes a file or text.
			toolbar: {
				actions: [add.action],
				choose: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(event, payload => {
						const actionId = idOf(payload)
						return pipe(
							Array.findFirst(presses, item => Option.contains(actionId, item.id)),
							Option.map(Struct.get('onPress')),
							Option.getOrUndefined
						)
					})
				)
			},
			// The iPhone sheet's text as typed, and each edit of it.
			typeBooking: p.part((el, event: string, text: (payload: unknown) => Option.Option<string>) =>
				el.on(event, payload =>
					Option.getOrUndefined(Option.map(text(payload), found => Message.TypedBooking({text: found})))
				)
			),
			typed: model.paste.text,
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
			Subscription.make(
				'foreground',
				Stream.map(activated, () => Message.Reread({foreground: true}))
			),
			Subscription.make('drop', Option.isSome(account), available =>
				Stream.map(bookingDrops({available}), Message.Import)
			),
			pasted(
				{available: Option.isSome(account) && Option.isNone($.model.dialog), open: $.model.paste.open},
				Message.Import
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

export type TripsScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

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
	return app(elements, (h, screen) => {
		const accountSignOut = screen.accountSignOut
		const toolbar = screen.toolbar
		return view(h, {
			...screen,
			reload: (el, event) => screen.retry(screen.reload(el, event), event),
			toolbar: {
				actions: screen.canSignOut
					? [
							Control.cases.Command.make({
								disabled: screen.pending || accountSignOut.pending,
								id: 'sign-out',
								label: 'Sign out',
								symbol: Option.some('rectangle.portrait.and.arrow.right')
							}),
							...toolbar.actions
						]
					: toolbar.actions,
				choose: (el, event, idOf) =>
					accountSignOut.pressWhen(toolbar.choose(el, event, idOf), event, payload =>
						Option.contains(idOf(payload), 'sign-out')
					)
			}
		})
	})
}
