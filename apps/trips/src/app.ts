import {Array, Boolean, DateTime, HashMap, Option, Schema, Stream, pipe, Struct, Function} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import {chooseRow, chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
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
	tapped
} from './board/screen.ts'
import {boardOf, flightIndex, openedFlight} from './connections/shared.ts'
import {boardingPass} from './pass/screen.ts'
import {ImportBooking, OpenDocument, Run, navigation} from './reads.ts'
import {Message, ownerOf, definition, update, toolbarButton} from './workspace/screen.ts'

import {FlightId} from '#flights/contract.ts'
import type {DocumentId} from '#flights/contract.ts'
import {bookingFile, emptyBooking, hasDraft, shownBoard} from '#flights/screen.ts'
import type {TicketSelection} from '#flights/screen.ts'
import {directionsTo, isBooked, nextGateExpiry} from '#flights/shared.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import {itinerary} from '#itinerary/screen.ts'
import {gateCutover} from '#tracking/screen.ts'

const Screen = definition.make({
	init: $ => ({
		account: AsyncResult.initial(),
		board: AsyncResult.initial(),
		copy: Option.none(),
		copyReady: false,
		dialog: Option.none(),
		error: Option.none(),
		paste: emptyBooking,
		reachable: true,
		route: $.props.route,
		woke: Option.none()
	}),
	parts: (p, model) => {
		const pending = Boolean.some([p.isRunning(Run), p.isRunning(ImportBooking), p.isRunning(OpenDocument)])
		const now = DateTime.max(
			p.props.now,
			Option.getOrElse(model.woke, () => p.props.now)
		)
		const read = shownBoard(model)
		const flights = Option.map(read.snapshot, found => found.flights)
		const documents = pipe(
			read.snapshot,
			Option.map(found => found.documents),
			Option.getOrElse(Array.empty)
		)
		const target = targetOf(model.route)
		const id = Option.match(Option.all({flights, target}), {
			onNone: () => Option.map(target, found => found.id),
			onSome: pair => Option.some(openedFlight(pair.flights, pair.target, now))
		})
		const flight = Option.match(id, {
			onNone: () => Option.flatMap(flights, rows => boardOf(rows, now)),
			onSome: found => Option.flatMap(flights, rows => HashMap.get(flightIndex(rows).byId, found))
		})
		const missing = Option.isSome(target) && Option.isSome(flights) && Option.isNone(flight)
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const loaded = Option.isNone(read.problem) && Option.isSome(flights) && !notFound
		const toolbar = Array.getSomes([
			Option.liftPredicate(
				toolbarButton(
					{disabled: pending, id: 'paste', label: 'Add booking', symbol: 'plus'},
					Message.PasteVisibility({open: true})
				),
				() => loaded && !read.local
			)
		])
		const board = pipe(
			Option.all({flight, flights}),
			Option.filter(() => loaded),
			Option.map(found => boardingPass(found.flight, found.flights, now, {documents, privateDetails: !read.local}))
		)
		const detailToolbar = pipe(
			flight,
			Option.filter(found => !read.local && Array.some(found.travellers, isBooked)),
			Option.map(found => {
				const href = directionsTo(found.from)
				return toolbarButton(
					{href, id: 'directions', label: 'Directions', symbol: 'location'},
					Message.OpenUrl({url: href})
				)
			}),
			Option.toArray
		)

		const presses = [
			...Array.flatMap(toolbar, item => item.messages),
			...Array.flatMap(detailToolbar, item => item.messages)
		]

		return {
			board,
			canSignOut: loaded && (Option.exists(AsyncResult.value(model.account), user => user.signOut) || read.signOut),
			cancel: p.part((el, event: string) =>
				el.on(
					event,
					Message.PasteVisibility({open: false}),
					event === 'cancel' ? {preventDefault: true as const} : undefined
				)
			),
			choose: p.part((el, event: string, select: Option.Option<(value: unknown) => Option.Option<TicketSelection>>) =>
				el.on(event, value =>
					pipe(
						select,
						Option.match({
							onNone: () => Option.some(Option.none<TicketSelection>()),
							onSome: chosen => Option.map(chosen(value), Option.some)
						}),
						Option.map(picked => Message.Import({dropped: false, input: Option.some(bookingFile(picked))})),
						Option.getOrUndefined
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
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmedDelete())),
			connect: p.part((el, event: string, flightId: FlightId) => el.on(event, Message.Connect({id: flightId}))),
			defaultId: Option.map(flight, found => found.id),
			detailToolbar: Array.map(detailToolbar, item => item.action),
			dialog: model.dialog,
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			error: model.paste.open ? model.paste.error : model.error,
			failure: pipe(
				read.problem,
				Option.filter(problem => !isDeniedCause(problem)),
				Option.map(() => {
					if (model.copyReady && Option.isNone(model.copy) && !model.reachable) {
						return 'No saved board on this device'
					}
					return 'Couldn’t load Trips'
				})
			),
			itinerary: pipe(
				flights,
				Option.filter(() => loaded),
				Option.map(rows => itinerary(rows, now))
			),
			loading: Option.isNone(read.problem) && Option.isNone(flights) && !notFound,
			local: read.local,
			missing,
			openDocument: p.part((el, event: string, docId: DocumentId) => el.on(event, Message.OpenDocument({id: docId}))),
			pasteOpen: model.paste.open,
			pasteRefused: model.paste.state === 'refused' || model.paste.state === 'retry',
			pending,
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			requestDelete: p.part(chooseToolbar(FlightId, Message.OpenedDelete)),
			retryImport: Boolean.every([Option.isSome(model.paste.error), hasDraft(model.paste)]),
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
												Option.orElse(() => Option.map(flight, found => found.id)),
												Option.getOrElse(Function.constant('board'))
											)
										)
						}),
				open: true,
				select: (rowId: FlightId) => Message.Select({id: rowId})
			}),
			submit: p.part((el, event: string) =>
				el.on(event, Message.Import({dropped: false, input: Option.none()}), {preventDefault: true})
			),
			submitDisabled: pending || !hasDraft(model.paste),
			toolbar: {
				actions: Array.map(toolbar, item => item.action),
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
			}
		}
	},
	subscriptions: $ => {
		const account = ownerOf($.model.account)
		const now = DateTime.max(
			$.props.now,
			Option.getOrElse($.model.woke, () => $.props.now)
		)
		const expires = Option.flatMap(AsyncResult.value($.model.board), board => nextGateExpiry(board.flights, now))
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
			gateCutover(expires, at => Message.GateExpired({now: at})),
			Subscription.make(
				'foreground',
				Stream.map(activated, () => Message.Reread({foreground: true}))
			),
			Subscription.make(
				'notifications',
				Stream.map(tapped, tap => Message.Opened({route: tap.route}))
			),
			Subscription.make('drop', Option.isSome(account), available =>
				Stream.map(bookingDrops({available}), Message.Import)
			),
			pasted(
				{available: Option.isSome(account) && Option.isNone($.model.dialog), open: $.model.paste.open},
				Message.Import
			)
		]
	},
	update
})

export type TripsScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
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
			error: Option.orElse(screen.error, () => accountSignOut.problem),
			reload: (el, event) => screen.retry(screen.reload(el, event), event),
			toolbar: {
				actions: screen.canSignOut
					? [
							{
								disabled: screen.pending || accountSignOut.pending,
								id: 'sign-out',
								label: 'Sign out',
								symbol: 'rectangle.portrait.and.arrow.right'
							},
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
