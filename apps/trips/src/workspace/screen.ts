import {Array, Boolean, Cause, DateTime, Duration, Function, Number, Option, Predicate, Schema, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {deleteItem} from '@deslop/components/components'
import type {ToolbarAction, ToolbarMenuItem} from '@deslop/components/model'
import {slide} from '@deslop/runtime/client/shell'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	CloseFlight,
	FlightsReadFailure,
	ImportBooking,
	ImportOutcome,
	OpenUrl,
	Reload,
	Run,
	WriteCause,
	navigation,
	writeProblem
} from '#reads'

import {applyBooking, olderBoard} from '#board/screen.ts'
import {FlightId, PlaceCode, ReadBoard, TravelTime} from '#flights/contract.ts'
import type {Flight} from '#flights/contract.ts'
import {
	BookingCapture,
	BookingDraft,
	emptyBooking,
	importSummary,
	importing,
	shownBoard,
	staleCopy,
	startBooking
} from '#flights/screen.ts'
import {TRAVEL_CHOICES, bookedOf, directionsTo, rideTo, titleOf, travelLabel, travelTo} from '#flights/shared.ts'
import {When} from '#home/screen.ts'
import {
	LocalBoard,
	TripsRoute,
	flightDisappeared,
	flightRoute,
	hasFlight,
	home,
	isOpen,
	navigateTo,
	targetOf
} from '#itinerary/contract.ts'
import {TravelQuestion, travelQuestion} from '#itinerary/screen.ts'
import {TrackingResult} from '#tracking/contract.ts'
import {CheckTracker, TrackerPull, trackerProblem} from '#tracking/screen.ts'

const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

const BoardRead = AsyncResult.Schema({error: FlightsReadFailure, success: ReadBoard})

type Dialog = typeof Dialog.Type

export const Dialog = Schema.TaggedUnion({
	Delete: {id: FlightId, name: Schema.String, pending: Schema.Boolean},
	Failure: {text: Schema.String}
})

export type Model = typeof Model.Type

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
	when: When,
	// A foreground wake or an exact gate cutover; the shell clock catches up within a minute.
	woke: Schema.UndefinedOr(DateTimeUtcFromFiniteMillis)
})

export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	AirportAnswer: {row: Schema.UndefinedOr(TravelTime)},
	AirportOffer: {airport: PlaceCode},
	Back: {},
	Board: {result: BoardRead},
	Chose: {when: When},
	ClosedDialog: {},
	ConfirmedDelete: {},
	Deleted: {error: Schema.UndefinedOr(WriteCause), saved: Schema.Boolean},
	Flights: {},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	Import: BookingCapture.fields,
	Imported: {outcome: ImportOutcome},
	OpenUrl: {url: Schema.String},
	Opened: {route: TripsRoute},
	OpenedDelete: {id: Schema.String},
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

export type Message = typeof Message.Type

export function ownerOf(account: Model['account']) {
	return Option.getOrUndefined(Option.map(AsyncResult.value(account), user => user.id))
}

export function offerAirport(model: Model, now: DateTime.Utc) {
	if (model.airportQuestion !== undefined || model.dialog !== undefined) return undefined
	if (model.paste.open || TripsRoute.isAnyOf(['NotFound'])(model.route)) return undefined
	if (!AsyncResult.isSuccess(model.board) || model.board.value.cut === undefined) return undefined
	return travelQuestion(model.board.value, now, model.airportAsked)
}

function saveTravel(row: TravelTime) {
	return Command.map(Run.make({action: Action.cases.TripTime.make({row})}), Message.Reported)
}

export const definition = Component.define({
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
})

export const update = {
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
		const step = $.evolve({board: message.result, copy: staleCopy(message.result, $.model.copy)})
		if (!AsyncResult.isSuccess(message.result)) return step
		const next = Boolean.match(
			$.model.dialog?._tag === 'Delete' &&
				!$.model.dialog.pending &&
				!hasFlight(message.result.value.flights, $.model.dialog.id),
			{onFalse: () => step, onTrue: () => step.evolve({dialog: undefined})}
		)
		if (
			!flightDisappeared(
				message.result.value.flights,
				shownBoard($.model).snapshot?.flights,
				targetOf($.model.route)?.id
			)
		) {
			return next
		}
		return next.run(Command.asNoop(Router.replace(TripsRoute, home)))
	},
	Chose: ($, message) => $.evolve({when: message.when}),
	ClosedDialog: $ => {
		if ($.model.dialog?._tag === 'Delete' && $.model.dialog.pending) return $.model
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
		if ($.model.dialog?._tag !== 'Delete' || !$.model.dialog.pending) return $.model
		if (message.error !== undefined) {
			return $.evolve({dialog: Dialog.cases.Failure.make({text: writeProblem(message.error)})})
		}
		if (message.saved) return $.evolve({dialog: undefined})
		return $.evolve({dialog: {...$.model.dialog, pending: false}})
	},
	// Every flight opens over the home, so Back returns to the home as it was; asked again, it closes. A flight's own page goes to the list.
	Flights: $ => {
		const list = TripsRoute.Home({search: {pane: 'list'}})
		if (!TripsRoute.isAnyOf(['Home'])($.model.route)) return $.run(navigation.issue('change', $.model.route, list))
		if ($.model.route.search.pane === 'list') return $.run(navigation.issue('back', $.model.route, home))
		return $.run(Command.asNoop(Router.push(TripsRoute, list)))
	},
	GateExpired: ($, message) => $.evolve({woke: DateTime.max(message.now, $.model.woke ?? message.now)}),
	Import: ($, message) => {
		const capture = startBooking($.model.paste, message)
		if (capture === undefined) return $.model
		if (capture.intent === undefined) return $.evolve({paste: capture.draft})
		return $.evolve({paste: capture.draft}).run(
			Command.map(ImportBooking.make({intent: capture.intent}), (outcome: ImportOutcome) => Message.Imported({outcome}))
		)
	},
	Imported: ($, message) => {
		const paste = $.model.paste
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
		if (ownerOf($.model.account) === undefined || $.model.dialog !== undefined || $.model.paste.open) return $.model
		const board = Option.getOrUndefined(AsyncResult.value($.model.board))
		const found = Option.getOrUndefined(Array.findFirst(board?.flights ?? [], item => item.id === message.id))
		if (found === undefined) return $.model
		return $.evolve({dialog: Dialog.cases.Delete.make({id: found.id, name: titleOf(found), pending: false})})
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
		return $.evolve({error: undefined, ...(!importing($.model.paste) && {paste: emptyBooking})})
	},
	Reread: ($, message) => {
		const step = $.evolve({error: undefined, woke: DateTime.nowUnsafe()})
		if (message.foreground) return step.run(Command.asNoop(Reload.make({})))
		return step
	},
	Route: ($, message) =>
		slide(
			$.evolve({
				...($.model.dialog?._tag === 'Failure' && {dialog: undefined}),
				importNotice: undefined,
				route: message.route,
				trackerNotice: undefined
			}),
			isOpen,
			$.model.route,
			message.route
		),
	Select: ($, message) => {
		if (!Schema.is(FlightId)(message.id)) return $.model
		return $.run(navigateTo($.model.route, flightRoute(message.id)))
	},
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
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>

function airportMenu<M>(
	flight: Flight,
	travel: readonly TravelTime[],
	pending: boolean,
	press: {time: (row: TravelTime) => M; url: (value: string) => M}
) {
	const saved = Option.map(travelTo(flight, travel), Duration.toMinutes)
	const times = pipe(
		flight.from.code,
		Option.map(airport =>
			pipe(
				Array.dedupe([...TRAVEL_CHOICES, ...Option.toArray(saved)]),
				Array.sort(Number.Order),
				Array.map(minutes => ({
					checked: Option.contains(saved, minutes),
					disabled: pending,
					id: `airport-${minutes}`,
					label: travelLabel(minutes),
					onPress: press.time(TravelTime.make({airport, minutes}))
				}))
			)
		),
		Option.getOrElse(Array.empty<ToolbarMenuItem & {onPress: M}>)
	)
	if (!bookedOf(flight)) return times
	return [
		...times,
		{id: 'directions', label: 'Directions', onPress: press.url(directionsTo(flight.from))},
		...Option.toArray(Option.map(rideTo(flight.from), url => ({id: 'ride', label: 'Ride', onPress: press.url(url)})))
	] satisfies readonly (ToolbarMenuItem & {onPress: M})[]
}

type ToolbarItem<M> = {action: ToolbarAction; messages: readonly {id: string; onPress: M}[]}

export function toolbarButton<M>(action: ToolbarAction, onPress: M) {
	return {action, messages: [{id: action.id, onPress}]} satisfies ToolbarItem<M>
}

export function airportAction<M>(
	flight: Flight,
	travel: readonly TravelTime[],
	pending: boolean,
	press: Parameters<typeof airportMenu<M>>[3]
) {
	const menu = airportMenu(flight, travel, pending, press)
	if (Array.isReadonlyArrayEmpty(menu)) return []
	return [
		{
			action: {
				id: 'airport',
				label: 'Airport travel',
				menu: Array.map(menu, item => ({
					...(Predicate.hasProperty(item, 'checked') && {checked: item.checked}),
					...(Predicate.hasProperty(item, 'disabled') && {disabled: item.disabled}),
					id: item.id,
					label: item.label
				})),
				symbol: 'location'
			},
			messages: menu
		} satisfies ToolbarItem<M>
	]
}

export function deleteAction<M>(flight: Flight, pending: boolean, press: (id: FlightId) => M) {
	return {
		action: {disabled: pending, id: 'more', label: 'More', menu: [deleteItem('delete', pending)], symbol: 'ellipsis'},
		messages: [{id: 'delete', onPress: press(flight.id)}]
	} satisfies ToolbarItem<M>
}
