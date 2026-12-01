import {Command, Component, Router, Subscription, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'

import {Array, Boolean, Cause, DateTime, Function, HashMap, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import type {ToolbarOptions} from '@deslop/components/model'
import {blockingFailure, isDeniedCause, isDropped} from '@deslop/runtime/client/live-stream'
import {observeRead, selection, shellApp, slide} from '@deslop/runtime/client/shell'
import type {AppScreen} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	CloseFlight,
	FlightsReadFailure,
	ImportBooking,
	ImportIntent,
	ImportOutcome,
	OpenUrl,
	Reload,
	Run,
	TripsReads,
	WriteCause,
	activated,
	applyBooking,
	intentOf,
	keepBoard,
	olderBoard,
	pasted,
	registering,
	reopenBoard,
	tapped,
	writeProblem
} from './reads.ts'

import {FlightId, PlaceCode, ReadBoard, TravelTime} from '#flights/contract.ts'
import {BookingDraft, TicketSelection, emptyBooking, hasDraft, importSummary, importing} from '#flights/screen.ts'
import {nextGateExpiry} from '#flights/shared.ts'
import {LocalBoard, TripsRoute, flightRoute, hasFlight, isOpen, targetOf} from '#itinerary/contract.ts'
import {
	TravelQuestion,
	airportAction,
	boardingPass,
	deleteAction,
	itinerary,
	toolbarButton,
	travelPrompts,
	travelQuestion
} from '#itinerary/screen.ts'
import {boardOf, flightIndex, nextBoardOf, openedFlight} from '#itinerary/shared.ts'
import {TrackingResult} from '#tracking/contract.ts'
import {CheckTracker, TrackerPull, gateCutover, trackerProblem} from '#tracking/screen.ts'

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})
const BoardRead = AsyncResult.Schema({error: FlightsReadFailure, success: ReadBoard})
type Dialog = typeof Dialog.Type
export const Dialog = Schema.TaggedUnion({
	Delete: {id: FlightId, name: Schema.String, pending: Schema.Boolean},
	Failure: {text: Schema.String}
})

type Model = typeof Model.Type
const Model = Schema.Struct({
	account: AccountRead,
	airportAsked: Schema.Array(PlaceCode),
	airportQuestion: Schema.UndefinedOr(TravelQuestion),
	board: BoardRead,
	copy: Schema.UndefinedOr(LocalBoard),
	copyReady: Schema.Boolean,
	dialog: Schema.UndefinedOr(Dialog),
	error: Schema.UndefinedOr(Schema.String),
	importNotice: Schema.UndefinedOr(Schema.String),
	paste: BookingDraft,
	route: TripsRoute,
	trackerNotice: Schema.UndefinedOr(Schema.String),
	// A foreground wake or an exact gate cutover; the shell clock catches up within a minute.
	woke: Schema.UndefinedOr(DateTimeUtcFromFiniteMillis)
})

const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	AirportAnswer: {row: Schema.UndefinedOr(TravelTime)},
	AirportOffer: {airport: PlaceCode},
	Back: {},
	Board: {result: BoardRead},
	ClosedDialog: {},
	ConfirmedDelete: {},
	Deleted: {error: Schema.UndefinedOr(WriteCause), saved: Schema.Boolean},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	Imported: {outcome: ImportOutcome},
	OpenUrl: {url: Schema.String},
	Opened: {route: TripsRoute},
	OpenedDelete: {id: FlightId, name: Schema.String},
	PasteFile: {selection: Schema.UndefinedOr(TicketSelection)},
	PasteSubmit: {},
	PasteText: {text: Schema.String},
	PasteVisibility: {open: Schema.Boolean},
	Reopened: {copy: Schema.UndefinedOr(LocalBoard)},
	Reported: {error: Schema.UndefinedOr(WriteCause), saved: Schema.Boolean},
	Reread: {foreground: Schema.Boolean},
	Route: {route: TripsRoute},
	Select: {id: Schema.String},
	TrackerChecked: {result: TrackingResult},
	TrackerPulled: TrackerPull.fields,
	TripTime: {row: TravelTime}
})
type Message = typeof Message.Type
function ownerOf(account: Model['account']) {
	return Option.getOrUndefined(Option.map(AsyncResult.value(account), user => user.id))
}
// A flight opens as a new page from the list, and in place of the flight it replaces.
function navigateTo(from: TripsRoute, to: TripsRoute) {
	if (!isOpen(from)) return Command.asNoop(Router.push(TripsRoute, to))
	return Command.asNoop(Router.replace(TripsRoute, to))
}

function importBooking(intent: ImportIntent) {
	return Command.map(ImportBooking.make({intent}), (outcome: ImportOutcome) => Message.Imported({outcome}))
}
const travelPress = {time: (row: TravelTime) => Message.TripTime({row}), url: (url: string) => Message.OpenUrl({url})}
const airportMessage = {
	answer: (row?: TravelTime) => Message.AirportAnswer({row}),
	offer: (question: TravelQuestion) => Message.AirportOffer({airport: question.airport})
}
function offerAirport(model: Model, now: DateTime.Utc) {
	if (model.airportQuestion !== undefined || model.dialog !== undefined) return undefined
	if (model.paste.open || TripsRoute.isAnyOf(['NotFound'])(model.route)) return undefined
	if (!AsyncResult.isSuccess(model.board) || model.board.value.cut === undefined) return undefined
	return travelQuestion(model.board.value, now, model.airportAsked)
}
function saveTravel(row: TravelTime) {
	return Command.map(Run.make({action: Action.cases.TripTime.make({row})}), Message.Reported)
}
function shownBoard(model: Model) {
	const accountFailure = blockingFailure(model.account)
	const problem = Option.getOrUndefined(Option.orElse(accountFailure, () => blockingFailure(model.board)))
	const live = Option.getOrUndefined(AsyncResult.value(model.board))
	if (live === undefined && model.copy !== undefined && !isDeniedCause(problem ?? Cause.empty)) {
		return {accountFailure, local: true, problem: undefined, signOut: model.copy.signOut, snapshot: model.copy.board}
	}
	return {accountFailure, local: false, problem, signOut: false, snapshot: live}
}
const Screen = Component.define({
	message: Message,
	model: Model,
	name: 'Trips',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: TripsRoute}),
	restore: model =>
		({
			...model,
			airportQuestion: undefined,
			copy: undefined,
			copyReady: false,
			dialog: undefined,
			paste: {...model.paste, selection: undefined, state: 'ready'},
			trackerNotice: undefined
		}) satisfies Model
}).make({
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
		function resolvedId() {
			if (flights === undefined || target === undefined) return target?.id
			return openedFlight(flights, target, now)
		}
		const id = resolvedId()
		function findFlight() {
			if (id === undefined) return next
			if (flights === undefined) return undefined
			return Option.getOrUndefined(HashMap.get(flightIndex(flights).byId, id))
		}
		const flight = findFlight()
		const missing = target !== undefined && flights !== undefined && flight === undefined
		const notFound = TripsRoute.isAnyOf(['NotFound'])(model.route)
		const loaded = read.problem === undefined && flights !== undefined && !notFound
		function selectedId() {
			if (notFound) return id
			if (model.route.search.pane === 'list') return undefined
			if (id !== undefined) return id
			if (model.route.search.pane === 'detail') return flight?.id ?? 'board'
			return undefined
		}
		const toolbar = Array.getSomes([
			Option.liftPredicate(
				toolbarButton(
					{disabled: pending, id: 'paste', label: 'Paste booking', symbol: 'document.on.clipboard'},
					Message.PasteVisibility({open: true})
				),
				() => loaded && !read.local
			)
		])
		function readPass() {
			if (!loaded || flight === undefined) return undefined
			return boardingPass(flight, flights, now, travel, !read.local)
		}
		const board = readPass()

		const travelOptions = Option.toArray(
			Option.filter(Option.fromUndefinedOr(flight), () => !read.local && board?.toAirport === true)
		)
		const detailToolbar = [
			...Array.flatMap(travelOptions, found => airportAction<Message>(found, travel, pending, travelPress)),
			...Array.map(
				Array.getSomes([Option.filter(Option.fromUndefinedOr(flight), () => loaded && !read.local)]),
				found => deleteAction(found, pending, (flightId, name) => Message.OpenedDelete({id: flightId, name}))
			)
		]
		// What the page says when the flights did not load for a reason the shell does not answer.
		function failure() {
			if (read.problem === undefined || isDeniedCause(read.problem)) return undefined
			if (model.copyReady && Option.exists(Cause.findErrorOption(read.problem), isDropped)) {
				return 'No saved board on this device'
			}
			if (Option.isSome(read.accountFailure)) return 'Couldn’t load Trips'
			return 'Couldn’t load flights'
		}
		function readHalfStep() {
			if (!loaded || target !== undefined) return undefined
			return Option.getOrUndefined(nextBoardOf(flights, now))
		}
		function readItinerary() {
			if (loaded) return itinerary(flights, now, travel)
			return undefined
		}
		function refresh(pane: TrackerPull['pane'], at?: FlightId) {
			return {
				press: p.part((el, event: string) => el.on(event, Message.TrackerPulled({id: at, pane}))),
				refreshing: p.isRunning(CheckTracker, {pane})
			}
		}

		return {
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
					if (select === undefined) return Message.PasteFile({selection: undefined})
					return Option.getOrUndefined(Option.map(select(value), picked => Message.PasteFile({selection: picked})))
				})
			),
			confirm: p.part((el, event: string) => el.on(event, Message.ConfirmedDelete())),
			defaultId: flight?.id,
			detailToolbar: Array.map(detailToolbar, item => item.action),
			dialog: model.dialog,
			dismiss: p.part((el, event: string) => el.on(event, Message.ClosedDialog())),
			error: Boolean.match(model.paste.open, {onFalse: () => model.error, onTrue: () => model.paste.error}),
			failure: failure(),
			halfStep: readHalfStep(),
			importNotice: Boolean.match(model.paste.open, {
				onFalse: () => model.importNotice,
				onTrue: Function.constUndefined
			}),
			itinerary: readItinerary(),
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
			retryImport: model.paste.error !== undefined,
			routeMissing: notFound,
			selection: selection(p, {
				back: Message.Back(),
				id: selectedId(),
				open: true,
				select: rowId => Message.Select({id: rowId})
			}),
			stale: loaded && AsyncResult.isFailure(model.board),
			submit: p.part((el, event: string) => el.on(event, Message.PasteSubmit(), {preventDefault: true})),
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
						if (actionId === 'close' && model.dialog !== undefined && Dialog.isAnyOf(['Failure'])(model.dialog)) {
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
			travelFailed: AsyncResult.isFailure(model.board)
		}
	},
	subscriptions: $ => {
		const account = ownerOf($.model.account)
		const now = DateTime.max($.props.now, $.model.woke ?? $.props.now)
		const expires = Option.flatMap(AsyncResult.value($.model.board), board => nextGateExpiry(board.flights, now))
		return [
			reopenBoard(copy => Message.Reopened({copy})),
			keepBoard($.model.route, $.model.copyReady),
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
			travelPrompts<Message>(airportMessage, $.model.airportQuestion, offerAirport($.model, now)),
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
			$.model.paste.open &&
				Subscription.make(
					'paste',
					Stream.map(pasted, picked => Message.PasteFile({selection: picked}))
				)
		]
	},
	update: {
		Account: ($, message) => {
			if (ownerOf($.model.account) === ownerOf(message.result)) {
				return $.evolve({account: message.result})
			}
			return $.evolve({
				account: message.result,
				airportQuestion: undefined,
				board: AsyncResult.initial(),
				dialog: undefined,
				importNotice: undefined,
				paste: emptyBooking,
				trackerNotice: undefined
			})
		},
		AirportAnswer: ($, message) => {
			if ($.model.airportQuestion === undefined) return $.model
			const step = $.evolve({airportQuestion: undefined})
			if (message.row === undefined || message.row.airport !== $.model.airportQuestion.airport) return step
			return step.evolve({error: undefined}).run(saveTravel(message.row))
		},
		AirportOffer: ($, message) => {
			const question = offerAirport($.model, DateTime.nowUnsafe())
			if (question?.airport !== message.airport) return $.model
			return $.evolve({airportAsked: [...$.model.airportAsked, question.airport], airportQuestion: question})
		},
		Back: $ => $.run(Command.asNoop(CloseFlight.make({}))),
		Board: ($, message) => {
			if (olderBoard($.model.board, message.result)) return $.model
			const copy = Boolean.match(
				AsyncResult.isSuccess(message.result) ||
					(AsyncResult.isFailure(message.result) && isDeniedCause(message.result.cause)),
				{onFalse: () => $.model.copy, onTrue: Function.constUndefined}
			)
			const step = $.evolve({board: message.result, copy})
			const dialog = $.model.dialog
			if (
				dialog !== undefined &&
				Dialog.isAnyOf(['Delete'])(dialog) &&
				!dialog.pending &&
				Option.exists(AsyncResult.value(message.result), board => !hasFlight(board.flights, dialog.id))
			) {
				return step.evolve({dialog: undefined})
			}
			return step
		},
		ClosedDialog: $ => {
			if ($.model.dialog === undefined || (Dialog.isAnyOf(['Delete'])($.model.dialog) && $.model.dialog.pending)) {
				return $.model
			}
			return $.evolve({dialog: undefined})
		},
		ConfirmedDelete: $ => {
			const dialog = $.model.dialog
			if (dialog === undefined || !Dialog.isAnyOf(['Delete'])(dialog) || dialog.pending) return $.model
			if (
				ownerOf($.model.account) === undefined ||
				!Option.exists(AsyncResult.value($.model.board), board => hasFlight(board.flights, dialog.id))
			) {
				return $.evolve({dialog: undefined})
			}
			return $.evolve({dialog: {...dialog, pending: true}}).run(
				Command.map(Run.make({action: Action.cases.Delete.make({id: dialog.id})}), Message.Deleted)
			)
		},
		Deleted: ($, message) => {
			if ($.model.dialog === undefined || !Dialog.isAnyOf(['Delete'])($.model.dialog) || !$.model.dialog.pending) {
				return $.model
			}
			if (message.error !== undefined) {
				return $.evolve({dialog: Dialog.cases.Failure.make({text: writeProblem(message.error)})})
			}
			// A deleted flight the route names leaves as Back does; the default flight beside the list just gives way.
			if (message.saved && isOpen($.model.route)) {
				return $.evolve({dialog: undefined}).run(Command.asNoop(CloseFlight.make({})))
			}
			if (message.saved) return $.evolve({dialog: undefined})
			return $.evolve({dialog: {...$.model.dialog, pending: false}})
		},
		GateExpired: ($, message) => $.evolve({woke: DateTime.max(message.now, $.model.woke ?? message.now)}),
		Imported: ($, message) => {
			const paste: BookingDraft = $.model.paste
			if (!importing(paste)) return $.model
			const ignored = paste.state === 'refused'
			const state = Boolean.match(ignored, {
				onFalse: Function.constant('ready' as const),
				onTrue: Function.constant('retry' as const)
			})
			return ImportOutcome.match(message.outcome, {
				Accepted: result =>
					$.evolve({
						board: AsyncResult.map($.model.board, board => applyBooking(board, result.booking)),
						importNotice: importSummary(result.booking.receipt),
						paste: {...emptyBooking, open: ignored, state}
					}),
				Cancelled: () => $.evolve({paste: {...paste, state}}),
				Failed: result =>
					$.evolve({
						paste: {...paste, error: writeProblem(result.error), selection: result.selection ?? paste.selection, state}
					})
			})
		},
		OpenUrl: ($, message) =>
			$.run(
				Command.match(OpenUrl.make({url: message.url}), {
					onFailure: error => Message.Reported({error: Cause.fail(error), saved: false}),
					onSuccess: () => Component.noop
				})
			),
		Opened: ($, message) => $.run(navigateTo($.model.route, message.route)),
		OpenedDelete: ($, message) => {
			if (ownerOf($.model.account) === undefined || $.model.dialog !== undefined) return $.model
			return $.evolve({dialog: Dialog.cases.Delete.make({id: message.id, name: message.name, pending: false})})
		},
		PasteFile: ($, message) => {
			const paste: BookingDraft = $.model.paste
			if (!paste.open) return $.model
			if (importing(paste)) return $.evolve({paste: {...paste, state: 'refused'}})
			return $.evolve({paste: {...paste, error: undefined, state: 'importing'}}).run(
				importBooking(ImportIntent.cases.File.make({selection: message.selection}))
			)
		},
		PasteSubmit: $ => {
			const paste: BookingDraft = $.model.paste
			if (importing(paste) || !hasDraft(paste)) return $.model
			return $.evolve({paste: {...paste, error: undefined, state: 'importing'}}).run(importBooking(intentOf(paste)))
		},
		PasteText: ($, message) => {
			if (importing($.model.paste)) return $.model
			return $.evolve({paste: {...$.model.paste, error: undefined, selection: undefined, text: message.text}})
		},
		PasteVisibility: ($, message) => {
			if (message.open === $.model.paste.open || importing($.model.paste)) return $.model
			return $.evolve({error: undefined, importNotice: undefined, paste: {...emptyBooking, open: message.open}})
		},
		Reopened: ($, message) => $.evolve({copy: message.copy, copyReady: true}),
		Reported: ($, message) => {
			if (message.error !== undefined) return $.evolve({error: writeProblem(message.error)})
			if (!message.saved) return $.model
			return $.evolve({error: undefined, paste: emptyBooking})
		},
		Reread: ($, message) => {
			const step = $.evolve({error: undefined, woke: DateTime.nowUnsafe()})
			if (message.foreground) return step.run(Command.asNoop(Reload.make({})))
			return step
		},
		Route: ($, message) =>
			slide(
				$.evolve({dialog: undefined, importNotice: undefined, route: message.route, trackerNotice: undefined}),
				isOpen,
				$.model.route,
				message.route
			),
		Select: ($, message) =>
			Option.match(Schema.decodeOption(FlightId)(message.id), {
				onNone: () => $.model,
				onSome: found => $.run(navigateTo($.model.route, flightRoute(found)))
			}),
		TrackerChecked: ($, message) => {
			const trackerNotice = trackerProblem(message.result)
			if (trackerNotice === undefined) return $.model
			return $.evolve({trackerNotice})
		},
		TrackerPulled: ($, message) =>
			$.evolve({trackerNotice: undefined}).run(
				Command.map(CheckTracker.make({id: message.id, pane: message.pane}), result => Message.TrackerChecked({result}))
			),
		TripTime: ($, message) => $.evolve({error: undefined}).run(saveTravel(message.row))
	}
})
export type TripsScreen = AppScreen<Component.Headless.Parts<typeof Screen>>

const app = shellApp({
	every: '1 minute',
	missing: 'Page not found',
	name: 'Trips',
	props: Schema.Struct({route: TripsRoute}),
	screen: Screen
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
