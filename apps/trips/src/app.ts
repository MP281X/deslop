import {Array, Boolean, DateTime, HashMap, Option, Schema, Stream, pipe, Struct, Function} from 'effect'

import {AsyncResult, Atom} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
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
import {ImportBooking, Run, navigation} from './reads.ts'
import {
	Dialog,
	Message,
	ownerOf,
	definition,
	update,
	airportActions,
	deleteAction,
	toolbarButton
} from './workspace/screen.ts'

import {TravelTime} from '#flights/contract.ts'
import {bookingFile, emptyBooking, hasDraft, shownBoard} from '#flights/screen.ts'
import type {TicketSelection} from '#flights/screen.ts'
import {nextGateExpiry} from '#flights/shared.ts'
import {FLIGHTS, When, factsOf, homeOf} from '#home/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import type {TravelQuestion} from '#itinerary/screen.ts'
import {itinerary} from '#itinerary/screen.ts'
import {nextBoardOf} from '#itinerary/shared.ts'
import {airportTime, chosenMinutes} from '#journey/shared.ts'
import {gateCutover} from '#tracking/screen.ts'

const travelPress = {
	open: (question: TravelQuestion) => Message.OpenedTime({question}),
	url: (url: string) => Message.OpenUrl({url})
}

const Screen = definition.make({
	init: $ => ({
		account: AsyncResult.initial(),
		airportQuestion: Option.none(),
		board: AsyncResult.initial(),
		copy: Option.none(),
		copyReady: false,
		dialog: Option.none(),
		error: Option.none(),
		importNotice: Option.none(),
		paste: emptyBooking,
		reachable: true,
		route: $.props.route,
		when: 'upcoming',
		woke: Option.none()
	}),
	parts: (p, model) => {
		const pending = Boolean.some([p.isRunning(Run), p.isRunning(ImportBooking)])
		const now = DateTime.max(
			p.props.now,
			Option.getOrElse(model.woke, () => p.props.now)
		)
		const read = shownBoard(model)
		const flights = Option.map(read.snapshot, found => found.flights)
		const travel = pipe(
			read.snapshot,
			Option.map(found => found.travel),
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
			Option.map(found => boardingPass(found.flight, found.flights, now, travel, {privateDetails: !read.local}))
		)
		const time = pipe(
			flight,
			Option.filter(() => !read.local && Option.exists(board, found => found.toAirport)),
			Option.flatMap(found => airportTime(found, travel))
		)
		const askedAirport = pipe(
			model.airportQuestion,
			Option.map(question => question.airport),
			Option.orElse(() => Option.map(time, found => found.airport))
		)
		const detailToolbar = [
			...Array.flatMap(Option.toArray(time), found => airportActions<Message>(found, {pending}, travelPress)),
			...pipe(
				flight,
				Option.filter(() => loaded && !read.local),
				Option.toArray,
				Array.map(found => deleteAction(found, {pending}, row => Message.OpenedDelete({id: row})))
			)
		]

		const presses = Array.flatMap([...toolbar, ...detailToolbar], item => item.messages)

		return {
			airportQuestion: model.airportQuestion,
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
			chooseBooking: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload => {
					const action = idOf(payload)
					if (Option.contains(action, 'close')) return Message.PasteVisibility({open: false})
					if (Option.contains(action, 'import')) return Message.Import({dropped: false, input: Option.none()})
					return undefined
				})
			),
			chooseTime: p.part((el, event: string) =>
				el.on(event, value =>
					pipe(
						Option.all({airport: askedAirport, minutes: chosenMinutes(value)}),
						Option.map(found => Message.TripTime({row: TravelTime.make(found)})),
						Option.getOrUndefined
					)
				)
			),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmedDelete())),
			connect: p.part((el, event: string, flightId: string) => el.on(event, Message.Connect({id: flightId}))),
			copy: p.part((el, event: string) => el.on(event, Message.CopiedText())),
			defaultId: Option.map(flight, found => found.id),
			detailToolbar: Array.map(detailToolbar, item => item.action),
			dialog: model.dialog,
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			error: model.paste.open ? model.paste.error : model.error,
			// The header's facts of the leg on show, or of the next one where none is.
			facts: pipe(
				flight,
				Option.filter(() => loaded),
				Option.map(found => factsOf(found, now, {privateDetails: !read.local}))
			),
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
			halfStep: pipe(
				flights,
				Option.filter(() => loaded && Option.isNone(target)),
				Option.flatMap(rows => nextBoardOf(rows, now))
			),
			home: pipe(
				flights,
				Option.filter(() => loaded),
				Option.map(rows => homeOf(rows, now, {privateDetails: !read.local}, travel))
			),
			homeShown: TripsRoute.isAnyOf(['Home'])(model.route) && Option.isNone(model.route.search.pane),
			importNotice: Option.filter(model.importNotice, () => !model.paste.open),
			itinerary: pipe(
				flights,
				Option.filter(() => loaded),
				Option.map(rows => itinerary(rows, now, travel))
			),
			loading: Option.isNone(read.problem) && Option.isNone(flights) && !notFound,
			local: read.local,
			missing,
			paste: p.part((el, event: string) => el.on(event, Message.PasteVisibility({open: true}))),
			pasteOpen: model.paste.open,
			pasteRefused: model.paste.state === 'refused' || model.paste.state === 'retry',
			pending,
			// A route the page does not answer comes before whatever failed to load.
			reads: notFound ? Array.empty<AsyncResult.AsyncResult<unknown, unknown>>() : [model.account, model.board],
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			requestDelete: p.part(chooseToolbar<Message>(Message.OpenedDelete)),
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
				select: rowId => Message.Select({id: rowId})
			}),
			stale: loaded && AsyncResult.isFailure(model.board),
			submit: p.part((el, event: string) =>
				el.on(event, Message.Import({dropped: false, input: Option.none()}), {preventDefault: true})
			),
			submitDisabled: pending || !hasDraft(model.paste),
			toolbar: {
				actions: Array.map(toolbar, item => item.action),
				choose: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(event, payload => {
						const actionId = idOf(payload)
						if (Option.contains(actionId, FLIGHTS)) return Message.Flights()
						if (
							Option.contains(actionId, 'close') &&
							(Option.isSome(model.airportQuestion) || Option.exists(model.dialog, Dialog.isAnyOf(['Failure'])))
						) {
							return Message.ClosedDialog()
						}
						const pressed = Array.findFirst(presses, item => Option.contains(actionId, item.id))
						return pipe(
							actionId,
							Option.filter(Schema.is(When)),
							Option.map(when => Message.Chose({when})),
							Option.orElse(() => Option.map(pressed, Struct.get('onPress'))),
							Option.getOrUndefined
						)
					})
				)
			},
			travelFailed: AsyncResult.isFailure(model.board),
			when: model.when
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
