import {Array, Cause, DateTime, Equal, Option, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import {deleteItem} from '@deslop/components/components'
import type {ToolbarActionOptions} from '@deslop/components/model'
import {slide} from '@deslop/runtime/client/workspace'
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
	ReadClipboard,
	Reload,
	Run,
	WriteCause,
	navigation,
	writeProblem
} from '#reads'

import {applyBooking, olderBoard} from '#board/screen.ts'
import {FlightId, ReadBoard, TravelTime} from '#flights/contract.ts'
import type {Flight} from '#flights/contract.ts'
import {
	BookingCapture,
	BookingDraft,
	ImportIntent,
	emptyBooking,
	importSummary,
	importing,
	shownBoard,
	staleCopy,
	startBooking
} from '#flights/screen.ts'
import {titleOf} from '#flights/shared.ts'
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
import {TravelQuestion} from '#itinerary/screen.ts'
import type {airportTime} from '#journey/shared.ts'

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
	airportQuestion: Schema.OptionFromUndefinedOr(TravelQuestion),
	board: BoardRead,
	copy: Schema.OptionFromUndefinedOr(LocalBoard),
	copyReady: Schema.Boolean,
	dialog: Schema.OptionFromUndefinedOr(Dialog),
	error: Schema.OptionFromUndefinedOr(Schema.String),
	importNotice: Schema.OptionFromUndefinedOr(Schema.String),
	paste: BookingDraft,
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
	route: TripsRoute,
	when: When,
	// A foreground wake or an exact gate cutover; the shell clock catches up within a minute.
	woke: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis)
})

export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Back: {},
	Board: {result: BoardRead},
	Chose: {when: When},
	ClosedDialog: {},
	ConfirmedDelete: {},
	Connect: {id: Schema.String},
	CopiedText: {},
	Deleted: {error: Schema.OptionFromUndefinedOr(WriteCause), saved: Schema.Boolean},
	Flights: {},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	Import: BookingCapture.fields,
	Imported: {outcome: ImportOutcome},
	OpenUrl: {url: Schema.String},
	Opened: {route: TripsRoute},
	OpenedDelete: {id: Schema.String},
	OpenedTime: {question: TravelQuestion},
	PasteFailed: {text: Schema.String},
	PasteVisibility: {open: Schema.Boolean},
	Reachable: {reachable: Schema.Boolean},
	Reopened: {copy: Schema.OptionFromUndefinedOr(LocalBoard)},
	Reported: {error: Schema.OptionFromUndefinedOr(WriteCause), saved: Schema.Boolean},
	Reread: {foreground: Schema.Boolean},
	Route: {route: TripsRoute},
	Select: {id: Schema.String},
	TripTime: {row: TravelTime}
})

export type Message = typeof Message.Type

export function ownerOf(account: Model['account']) {
	return Option.map(AsyncResult.value(account), user => user.id)
}

// The delete question on show, if any.
function deleting(dialog: Model['dialog']) {
	return Option.filter(dialog, Dialog.isAnyOf(['Delete']))
}

export const definition = Component.define({
	message: Message,
	model: Model,
	name: 'Trips',
	props: Schema.Struct({now: DateTimeUtcFromFiniteMillis, route: TripsRoute}),
	restore: model =>
		({
			...model,
			airportQuestion: Option.none(),
			copy: Option.none(),
			copyReady: false,
			dialog: Option.none(),
			paste: {...model.paste, selection: Option.none(), state: 'ready'},
			reachable: true
		}) satisfies Model
})

export const update = {
	Account: ($, message) => {
		if (Equal.equals(ownerOf($.model.account), ownerOf(message.result))) {
			return $.evolve({account: message.result})
		}
		return $.evolve({
			account: message.result,
			airportQuestion: Option.none(),
			board: AsyncResult.initial(),
			dialog: Option.none(),
			importNotice: Option.none(),
			paste: emptyBooking
		})
	},
	Back: $ => $.run(Command.asNoop(CloseFlight.make({}))),
	Board: ($, message) => {
		if (olderBoard($.model.board, message.result)) return $.model
		const step = $.evolve({board: message.result, copy: staleCopy(message.result, $.model.copy)})
		if (!AsyncResult.isSuccess(message.result)) return step
		const flights = message.result.value.flights
		const next = Option.exists(deleting($.model.dialog), dialog => !dialog.pending && !hasFlight(flights, dialog.id))
			? step.evolve({dialog: Option.none()})
			: step
		if (
			!flightDisappeared(
				flights,
				Option.map(shownBoard($.model).snapshot, board => board.flights),
				Option.map(targetOf($.model.route), target => target.id)
			)
		) {
			return next
		}
		return next.run(Command.asNoop(Router.replace(TripsRoute, home)))
	},
	Chose: ($, message) => $.evolve({when: message.when}),
	ClosedDialog: $ => {
		if (Option.exists(deleting($.model.dialog), dialog => dialog.pending)) return $.model
		return $.evolve({airportQuestion: Option.none(), dialog: Option.none()})
	},
	ConfirmedDelete: $ =>
		pipe(
			deleting($.model.dialog),
			Option.filter(dialog => !dialog.pending),
			Option.match({
				onNone: () => $.model,
				onSome: dialog => {
					if (
						Option.isNone(ownerOf($.model.account)) ||
						!Option.exists(AsyncResult.value($.model.board), board => hasFlight(board.flights, dialog.id))
					) {
						return $.evolve({dialog: Option.none()})
					}
					return $.evolve({dialog: Option.some({...dialog, pending: true})}).run(
						Command.map(Run.make({action: Action.cases.Delete.make({id: dialog.id})}), Message.Deleted)
					)
				}
			})
		),
	Connect: ($, message) => {
		if (!Schema.is(FlightId)(message.id)) return $.model
		return $.run(Command.asNoop(Router.push(TripsRoute, flightRoute(message.id))))
	},
	CopiedText: $ =>
		$.run(
			Command.match(ReadClipboard.make({}), {
				onFailure: error => Message.PasteFailed({text: error.message}),
				onSuccess: text =>
					String.isEmpty(String.trim(text))
						? Message.PasteFailed({text: 'Nothing copied to paste.'})
						: Message.Import({dropped: false, input: Option.some(ImportIntent.cases.Text.make({text}))})
			})
		),
	Deleted: ($, message) =>
		pipe(
			deleting($.model.dialog),
			Option.filter(dialog => dialog.pending),
			Option.match({
				onNone: () => $.model,
				onSome: dialog =>
					Option.match(message.error, {
						onNone: () => $.evolve({dialog: message.saved ? Option.none() : Option.some({...dialog, pending: false})}),
						onSome: error => $.evolve({dialog: Option.some(Dialog.cases.Failure.make({text: writeProblem(error)}))})
					})
			})
		),
	// Every flight opens over the home, so Back returns to the home as it was; asked again, it closes. A flight's own page goes to the list.
	Flights: $ => {
		const list = TripsRoute.Home({search: {pane: Option.some('list' as const)}})
		if (!TripsRoute.isAnyOf(['Home'])($.model.route)) return $.run(navigation.issue('change', $.model.route, list))
		if (Option.contains($.model.route.search.pane, 'list')) return $.run(navigation.issue('back', $.model.route, home))
		return $.run(Command.asNoop(Router.push(TripsRoute, list)))
	},
	GateExpired: ($, message) =>
		$.evolve({
			woke: Option.some(
				DateTime.max(
					message.now,
					Option.getOrElse($.model.woke, () => message.now)
				)
			)
		}),
	Import: ($, message) =>
		Option.match(startBooking($.model.paste, message), {
			onNone: () => $.model,
			onSome: capture =>
				Option.match(capture.intent, {
					onNone: () => $.evolve({paste: capture.draft}),
					onSome: intent =>
						$.evolve({paste: capture.draft}).run(
							Command.map(ImportBooking.make({intent}), (outcome: ImportOutcome) => Message.Imported({outcome}))
						)
				})
		}),
	Imported: ($, message) => {
		const paste = $.model.paste
		if (!importing(paste)) return $.model
		const ignored = paste.state === 'refused'
		const state = ignored ? ('retry' as const) : ('ready' as const)
		return ImportOutcome.match(message.outcome, {
			Accepted: result =>
				$.evolve({
					board: AsyncResult.map($.model.board, board => applyBooking(board, result.booking)),
					importNotice: Option.some(importSummary(result.booking.receipt)),
					paste: {...emptyBooking, open: ignored, state}
				}),
			Cancelled: () => $.evolve({paste: {...paste, state}}),
			Failed: result =>
				$.evolve({
					paste: {
						...paste,
						error: Option.some(writeProblem(result.error)),
						selection: Option.orElse(result.selection, () => paste.selection),
						state
					}
				})
		})
	},
	OpenUrl: ($, message) =>
		$.run(
			Command.match(OpenUrl.make({url: message.url}), {
				onFailure: error => Message.Reported({error: Option.some(Cause.fail(error)), saved: false}),
				onSuccess: () => Component.noop
			})
		),
	Opened: ($, message) => $.run(navigateTo($.model.route, message.route)),
	OpenedDelete: ($, message) => {
		if (Option.isNone(ownerOf($.model.account)) || Option.isSome($.model.dialog) || $.model.paste.open) {
			return $.model
		}
		return pipe(
			AsyncResult.value($.model.board),
			Option.flatMap(board => Array.findFirst(board.flights, item => item.id === message.id)),
			Option.match({
				onNone: () => $.model,
				onSome: found =>
					$.evolve({
						dialog: Option.some(Dialog.cases.Delete.make({id: found.id, name: titleOf(found), pending: false}))
					})
			})
		)
	},
	OpenedTime: ($, message) => {
		if (Option.isSome($.model.airportQuestion) || Option.isSome($.model.dialog) || $.model.paste.open) return $.model
		return $.evolve({airportQuestion: Option.some(message.question)})
	},
	PasteFailed: ($, message) => $.evolve({paste: {...$.model.paste, error: Option.some(message.text)}}),
	PasteVisibility: ($, message) => {
		if (message.open === $.model.paste.open || importing($.model.paste)) return $.model
		return $.evolve({error: Option.none(), importNotice: Option.none(), paste: {...emptyBooking, open: message.open}})
	},
	Reachable: ($, message) => $.evolve({reachable: message.reachable}),
	Reopened: ($, message) => $.evolve({copy: message.copy, copyReady: true}),
	Reported: ($, message) =>
		Option.match(message.error, {
			onNone: () => {
				if (!message.saved) return $.model
				return $.evolve({error: Option.none(), ...(!importing($.model.paste) && {paste: emptyBooking})})
			},
			onSome: error => $.evolve({error: Option.some(writeProblem(error))})
		}),
	Reread: ($, message) => {
		const step = $.evolve({error: Option.none(), woke: Option.some(DateTime.nowUnsafe())})
		if (message.foreground) return step.run(Command.asNoop(Reload.make({})))
		return step
	},
	Route: ($, message) =>
		slide(
			$.evolve({
				...(Option.exists($.model.dialog, Dialog.isAnyOf(['Failure'])) && {dialog: Option.none()}),
				importNotice: Option.none(),
				route: message.route
			}),
			isOpen,
			$.model.route,
			message.route
		),
	Select: ($, message) => {
		if (!Schema.is(FlightId)(message.id)) return $.model
		return $.run(navigateTo($.model.route, flightRoute(message.id)))
	},
	TripTime: ($, message) =>
		$.evolve({airportQuestion: Option.none(), error: Option.none()}).run(
			Command.map(Run.make({action: Action.cases.TripTime.make({row: message.row})}), Message.Reported)
		)
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>

type ToolbarItem<M> = {action: ToolbarActionOptions; messages: readonly {id: string; onPress: M}[]}

export function toolbarButton<M>(action: ToolbarActionOptions, onPress: M) {
	return {action, messages: [{id: action.id, onPress}]} satisfies ToolbarItem<M>
}

// The toolbar: the time sheet, and the way to the airport.
export function airportActions<M>(
	time: Option.Option.Value<ReturnType<typeof airportTime>>,
	options: {pending: boolean},
	press: {open: (question: TravelQuestion) => M; url: (value: string) => M}
) {
	return [
		toolbarButton(
			{disabled: options.pending, id: 'airport', label: time.train ? 'Station time' : 'Airport time', symbol: 'clock'},
			press.open({airport: time.airport, minutes: time.minutes, place: time.place, train: time.train})
		),
		// Links on the web, buttons in the iPhone's toolbar.
		...Array.map(Option.toArray(time.directions), href =>
			toolbarButton({href, id: 'directions', label: 'Directions', symbol: 'location'}, press.url(href))
		)
	]
}

export function deleteAction<M>(flight: Flight, options: {pending: boolean}, press: (id: FlightId) => M) {
	return {
		action: {
			disabled: options.pending,
			id: 'more',
			label: 'More',
			menu: [deleteItem('delete', {disabled: options.pending})],
			symbol: 'ellipsis'
		},
		messages: [{id: 'delete', onPress: press(flight.id)}]
	} satisfies ToolbarItem<M>
}
