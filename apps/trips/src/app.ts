import {
	Array,
	Boolean,
	Cause,
	DateTime,
	Function,
	HashMap,
	Match,
	Option,
	Predicate,
	Schema,
	Stream,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Router, Subscription} from 'effect/ui'
import type {View, Component} from 'effect/ui'

import {chooseToolbar} from '@deslop/components/model'
import type {ToolbarOptions} from '@deslop/components/model'
import {isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'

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
	offerAirport,
	definition,
	update,
	airportActions,
	deleteAction,
	toolbarButton
} from './workspace/screen.ts'

import {TravelTime} from '#flights/contract.ts'
import type {FlightId} from '#flights/contract.ts'
import {bookingFile, emptyBooking, hasDraft, shownBoard} from '#flights/screen.ts'
import type {TicketSelection} from '#flights/screen.ts'
import {nextGateExpiry} from '#flights/shared.ts'
import {FLIGHTS, When, homeOf} from '#home/screen.ts'
import {TripsRoute, targetOf} from '#itinerary/contract.ts'
import type {TravelQuestion} from '#itinerary/screen.ts'
import {itinerary, travelPrompts} from '#itinerary/screen.ts'
import {nextBoardOf} from '#itinerary/shared.ts'
import {airportTime, chosenMinutes} from '#journey/shared.ts'
import type {TrackerPull} from '#tracking/screen.ts'
import {CheckTracker, gateCutover} from '#tracking/screen.ts'

const travelPress = {
	open: (question: TravelQuestion) => Message.OpenedTime({question}),
	url: (url: string) => Message.OpenUrl({url})
}

const Screen = definition.make({
	init: $ => ({
		account: AsyncResult.initial(),
		airportAsked: [],
		airportQuestion: undefined,
		board: AsyncResult.initial(),
		copy: undefined,
		copyReady: false,
		dialog: undefined,
		error: undefined,
		importNotice: undefined,
		paste: emptyBooking,
		route: $.props.route,
		trackerNotice: undefined,
		when: 'upcoming',
		woke: undefined
	}),
	parts: (p, model) => {
		const pending = Boolean.some([p.isRunning(Run), p.isRunning(ImportBooking)])
		const now = DateTime.max(p.props.now, model.woke ?? p.props.now)
		const read = shownBoard(model)
		const flights = read.snapshot?.flights
		const travel = read.snapshot?.travel ?? []
		const next = Option.getOrUndefined(Option.flatMap(Option.fromUndefinedOr(flights), rows => boardOf(rows, now)))
		const target = targetOf(model.route)
		const id = Option.match(
			Option.all({flights: Option.fromUndefinedOr(flights), target: Option.fromUndefinedOr(target)}),
			{onNone: () => target?.id, onSome: pair => openedFlight(pair.flights, pair.target, now)}
		)
		const flight = Option.getOrUndefined(
			Option.match(Option.fromUndefinedOr(id), {
				onNone: () => Option.fromUndefinedOr(next),
				onSome: found =>
					Option.flatMap(Option.fromUndefinedOr(flights), rows => HashMap.get(flightIndex(rows).byId, found))
			})
		)
		const missing = target !== undefined && flights !== undefined && flight === undefined
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const loaded = read.problem === undefined && flights !== undefined && !notFound
		const toolbar = Array.getSomes([
			Option.liftPredicate(
				toolbarButton(
					{disabled: pending, id: 'paste', label: 'Add booking', palette: true, symbol: 'plus'},
					Message.PasteVisibility({open: true})
				),
				() => loaded && !read.local
			)
		])
		const board = Option.getOrUndefined(
			pipe(
				Option.all({flight: Option.fromUndefinedOr(flight), flights: Option.fromUndefinedOr(flights)}),
				Option.filter(() => loaded),
				Option.map(found => boardingPass(found.flight, found.flights, now, travel, !read.local))
			)
		)
		const time = Option.getOrUndefined(
			pipe(
				Option.fromUndefinedOr(flight),
				Option.filter(() => !read.local && board?.toAirport === true),
				Option.flatMap(found => Option.fromUndefinedOr(airportTime(found, travel)))
			)
		)
		const detailToolbar = [
			...Array.flatMap(Option.toArray(Option.fromUndefinedOr(time)), found =>
				airportActions<Message>(found, pending, travelPress)
			),
			...Array.map(Option.toArray(Option.filter(Option.fromUndefinedOr(flight), () => loaded && !read.local)), found =>
				deleteAction(found, pending, row => Message.OpenedDelete({id: row}))
			)
		]
		function refresh(pane: TrackerPull['pane'], at?: FlightId) {
			return {
				press: p.part((el, event: string) => el.on(event, Message.TrackerPulled({id: at, pane}))),
				refreshing: p.isRunning(CheckTracker, {pane})
			}
		}

		return {
			airportQuestion: model.airportQuestion,
			airportTime: time,
			board,
			canSignOut: loaded && (Option.exists(AsyncResult.value(model.account), user => user.signOut) || read.signOut),
			cancel: p.part((el, event: string) =>
				el.on(
					event,
					Message.PasteVisibility({open: false}),
					Boolean.match(event === 'cancel', {
						onFalse: Function.constUndefined,
						onTrue: () => ({preventDefault: true as const})
					})
				)
			),
			choose: p.part((el, event: string, select?: (value: unknown) => Option.Option<TicketSelection>) =>
				el.on(event, value => {
					if (select === undefined) return Message.Import({input: bookingFile()})
					return Option.getOrUndefined(
						Option.map(select(value), picked => Message.Import({input: bookingFile(picked)}))
					)
				})
			),
			chooseBooking: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload => {
					const action = idOf(payload)
					if (action === 'close') return Message.PasteVisibility({open: false})
					if (action === 'import') return Message.Import({})
					return undefined
				})
			),
			chooseTime: p.part((el, event: string) =>
				el.on(event, value =>
					Option.getOrUndefined(
						Option.map(
							Option.all({
								airport: Option.fromUndefinedOr(model.airportQuestion?.airport ?? time?.airport),
								minutes: chosenMinutes(value)
							}),
							found => Message.TripTime({row: TravelTime.make(found)})
						)
					)
				)
			),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmedDelete())),
			connect: p.part((el, event: string, flightId: string) => el.on(event, Message.Connect({id: flightId}))),
			copy: p.part((el, event: string) => el.on(event, Message.CopiedText())),
			defaultId: flight?.id,
			detailToolbar: Array.map(detailToolbar, item => item.action),
			dialog: model.dialog,
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			error: Boolean.match(model.paste.open, {onFalse: () => model.error, onTrue: () => model.paste.error}),
			failure: Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(read.problem),
					Option.filter(problem => !isDeniedCause(problem)),
					Option.map(problem => {
						if (model.copyReady && Option.exists(Cause.findErrorOption(problem), isDropped)) {
							return 'No saved board on this device'
						}
						if (Option.isSome(read.accountFailure)) return 'Couldn’t load Trips'
						return 'Couldn’t load flights'
					})
				)
			),
			follow: p.part((el, event: string, row: string) =>
				el.on(event, Message.Select({id: row}), {preventDefault: true})
			),
			halfStep: Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(flights),
					Option.filter(() => loaded && target === undefined),
					Option.flatMap(rows => nextBoardOf(rows, now))
				)
			),
			home: Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(flights),
					Option.filter(() => loaded),
					Option.map(rows => homeOf(rows, now, !read.local, travel))
				)
			),
			homeShown: TripsRoute.isAnyOf(['Home'])(model.route) && model.route.search.pane === undefined,
			importNotice: Boolean.match(model.paste.open, {
				onFalse: () => model.importNotice,
				onTrue: Function.constUndefined
			}),
			itinerary: Option.getOrUndefined(
				pipe(
					Option.fromUndefinedOr(flights),
					Option.filter(() => loaded),
					Option.map(rows => itinerary(rows, now, travel))
				)
			),
			loading: read.problem === undefined && flights === undefined && !notFound,
			local: read.local,
			missing,
			paste: p.part((el, event: string) => el.on(event, Message.PasteVisibility({open: true}))),
			pasteOpen: model.paste.open,
			pasteRefused: model.paste.state === 'refused' || model.paste.state === 'retry',
			pastedText: model.paste.text,
			pending,
			// A route the page does not answer comes before whatever failed to load.
			reads: Boolean.match(notFound, {
				onFalse: () => [model.account, model.board],
				onTrue: () => Array.empty<AsyncResult.AsyncResult<unknown, unknown>>()
			}),
			reload: p.part((el, event: string) => el.on(event, Message.Reread({foreground: false}))),
			requestDelete: p.part(chooseToolbar<Message>(Message.OpenedDelete)),
			retryImport: Boolean.every([model.paste.error !== undefined, hasDraft(model.paste)]),
			routeMissing: notFound,
			selection: selection(p, {
				back: Message.Back(),
				id: pipe(
					Match.value(model.route),
					Match.tag('NotFound', () => id),
					Match.when({search: {pane: 'list'}}, Function.constUndefined),
					Match.when({search: {pane: 'detail'}}, () => id ?? flight?.id ?? 'board'),
					Match.orElse(() => id)
				),
				open: true,
				select: rowId => Message.Select({id: rowId})
			}),
			stale: loaded && AsyncResult.isFailure(model.board),
			submit: p.part((el, event: string) => el.on(event, Message.Import({}), {preventDefault: true})),
			submitDisabled: pending || !hasDraft(model.paste),
			text: p.part((el, event: string) =>
				el.on(event, value => {
					if (!Predicate.hasProperty(value, 'value') || !Predicate.isString(value.value)) return undefined
					return Message.PasteText({text: value.value})
				})
			),
			toolbar: {
				actions: Array.map(toolbar, item => item.action),
				choose: p.part((el, event: string, idOf: Parameters<ToolbarOptions['choose']>[2]) =>
					el.on(event, payload => {
						const actionId = idOf(payload)
						if (actionId === FLIGHTS) return Message.Flights()
						if (Schema.is(When)(actionId)) return Message.Chose({when: actionId})
						if (
							actionId === 'close' &&
							(model.airportQuestion !== undefined ||
								(model.dialog !== undefined && Dialog.isAnyOf(['Failure'])(model.dialog)))
						) {
							return Message.ClosedDialog()
						}
						return pipe(
							[...toolbar, ...detailToolbar],
							Array.flatMap(item => item.messages),
							Array.findFirst(item => item.id === actionId),
							Option.map(item => item.onPress),
							Option.getOrUndefined
						)
					})
				)
			},
			tracker: {
				detail: refresh('detail', flight?.id),
				enabled: !read.local,
				list: refresh('list', next?.id),
				notice: model.trackerNotice
			},
			travelFailed: AsyncResult.isFailure(model.board),
			when: model.when
		}
	},
	subscriptions: $ => {
		const account = ownerOf($.model.account)
		const now = DateTime.max($.props.now, $.model.woke ?? $.props.now)
		const expires = Option.flatMap(AsyncResult.value($.model.board), board => nextGateExpiry(board.flights, now))
		return [
			reopenBoard(copy => Message.Reopened({copy})),
			keepBoard($.model.copyReady),
			Router.subscription(TripsRoute, $.model.route, route => Message.Route({route})),
			Subscription.make(
				'account',
				observeRead(
					TripsReads.useSync(reads => reads.account),
					result => Message.Account({result})
				)
			),
			account !== undefined &&
				Subscription.make('board', account, () =>
					observeRead(
						TripsReads.useSync(reads => reads.boardAtoms(account)),
						result => Message.Board({result})
					)
				),
			Subscription.make('push', registering),
			travelPrompts<Message>(question => Message.AirportOffer({airport: question.airport}), offerAirport($.model, now)),
			gateCutover(expires, at => Message.GateExpired({now: at})),
			Subscription.make(
				'foreground',
				Stream.map(activated, () => Message.Reread({foreground: true}))
			),
			Subscription.make(
				'notifications',
				Stream.flatMap(tapped, tap =>
					Stream.make(
						Message.Opened({route: tap.route}),
						...Option.toArray(Option.map(tap.url, url => Message.OpenUrl({url})))
					)
				)
			),
			Subscription.make('drop', ownerOf($.model.account) !== undefined, available =>
				Stream.map(bookingDrops(available), Message.Import)
			),
			pasted($.model.paste.open, account !== undefined && $.model.dialog === undefined, Message.Import)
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
			error: screen.error ?? accountSignOut.problem,
			reload: (el, event) => screen.retry(screen.reload(el, event), event),
			toolbar: {
				actions: Boolean.match(screen.canSignOut, {
					onFalse: () => toolbar.actions,
					onTrue: () => [
						{
							disabled: screen.pending || accountSignOut.pending,
							id: 'sign-out',
							label: 'Sign out',
							symbol: 'rectangle.portrait.and.arrow.right'
						},
						...toolbar.actions
					]
				}),
				choose: (el, event, idOf) =>
					accountSignOut.press(toolbar.choose(el, event, idOf), event, payload => idOf(payload) === 'sign-out')
			}
		})
	})
}
