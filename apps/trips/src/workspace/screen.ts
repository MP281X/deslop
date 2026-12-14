import {Array, Cause, DateTime, Equal, Number, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, UiSchema} from 'effect/ui'

import type {ToolbarAction} from '@deslop/components/model'
import {slide} from '@deslop/runtime/client/workspace'
import {AuthError} from '@deslop/runtime/shared/auth'
import {Account} from '@deslop/runtime/shared/schema'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {
	Action,
	ActOnShare,
	CloseFlight,
	FlightsReadFailure,
	ImportBooking,
	ImportOutcome,
	OpenDocument,
	CheckDistance,
	OpenUrl,
	Reload,
	Run,
	ShareAction,
	WriteCause,
	type WriteFailure,
	writeProblem
} from '#reads'

import {withAcknowledgement} from '#board/screen.ts'
import {DocumentId, FlightId, ReadBoard} from '#flights/contract.ts'
import {
	BookingCapture,
	BookingDraft,
	QueuedShare,
	SettledShares,
	ShareId,
	shownBoard,
	startBooking
} from '#flights/screen.ts'
import {titleOf} from '#flights/shared.ts'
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

export type AccountRead = typeof AccountRead.Type
export const AccountRead = AsyncResult.Schema({error: AuthError, success: Account})

export type BoardRead = typeof BoardRead.Type
export const BoardRead = AsyncResult.Schema({error: FlightsReadFailure, success: ReadBoard})

export type Dialog = typeof Dialog.Type
export const Dialog = Schema.TaggedUnion({
	Delete: {id: FlightId, name: Schema.String, pending: Schema.Boolean},
	// A write that failed: what failed, such as “Couldn’t Delete FR 206”, and why.
	Failure: {text: Schema.String, title: Schema.String}
})

// How many writes have finished, a delete or a shared booking taken or refused, and how the last one ended: the iPhone plays one haptic for each.
export class Writes extends Schema.Class<Writes, {readonly brand: unique symbol}>('trips/Writes')({
	count: Schema.Finite,
	feedback: Schema.Literals(['error', 'success'])
}) {
	static readonly none = Writes.make({count: 0, feedback: 'success'})

	static after(writes: Writes, feedback: Writes['feedback']) {
		return Writes.make({count: Number.increment(writes.count), feedback})
	}
}

export type Model = typeof Model.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- Effect UI evolve updates discard the class prototype
export const Model = Schema.Struct({
	account: AccountRead,
	board: BoardRead,
	copy: Schema.OptionFromUndefinedOr(LocalBoard),
	copyReady: Schema.Boolean,
	dialog: Schema.OptionFromUndefinedOr(Dialog),
	error: Schema.OptionFromUndefinedOr(Schema.String),
	paste: BookingDraft,
	// Whether the latest attempt to reach the server got an answer.
	reachable: Schema.Boolean,
	route: TripsRoute,
	// The tickets this device holds, so a pass says which open with no connection.
	savedDocuments: Schema.Array(DocumentId),
	// The bookings shared from other apps that the server has not taken yet.
	shares: Schema.Array(QueuedShare),
	// A foreground wake or an exact gate cutover; the shell clock catches up within a minute.
	// The first moments after launch passed, so a saved board says it is saved even while the server still answers.
	waited: Schema.Boolean,
	woke: Schema.OptionFromUndefinedOr(DateTimeUtcFromFiniteMillis),
	writes: Writes
})

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Account: {result: AccountRead},
	Back: {},
	Board: {result: BoardRead},
	CheckDistance: {latitude: Schema.Finite, longitude: Schema.Finite, name: Schema.String},
	ClosedDialog: {},
	// The delete a row's question confirmed, named by its leg, so it holds whichever of the dialog's close and this arrives first.
	ConfirmedDelete: {id: FlightId},
	Connect: {id: FlightId},
	Deleted: {error: Schema.OptionFromUndefinedOr(WriteCause), saved: Schema.Boolean},
	DropShare: {id: ShareId},
	GateExpired: {now: DateTimeUtcFromFiniteMillis},
	Import: BookingCapture.fields,
	// The reply to the draft's import numbered `attempt`.
	Imported: {attempt: Schema.Int, outcome: ImportOutcome},
	OpenDocument: {id: DocumentId},
	OpenUrl: {url: Schema.String},
	OpenedDelete: {id: FlightId},
	PasteVisibility: {open: Schema.Boolean},
	Reachable: {reachable: Schema.Boolean},
	Reopened: {copy: Schema.OptionFromUndefinedOr(LocalBoard)},
	Reported: {error: WriteCause},
	Reread: {foreground: Schema.Boolean},
	RetryShare: {id: ShareId},
	Route: {route: TripsRoute},
	SavedDocuments: {ids: Schema.Array(DocumentId)},
	Select: {id: FlightId},
	Shares: {settled: SettledShares},
	TypedBooking: {text: Schema.String},
	Waited: {}
})

export function ownerOf(account: Model['account']) {
	return Option.map(AsyncResult.value(account), Struct.get('id'))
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
			copy: Option.none(),
			copyReady: false,
			dialog: Option.none(),
			paste: BookingDraft.make(Struct.assign(model.paste, {selection: Option.none(), state: 'ready' as const})),
			reachable: true
		}) satisfies Model
})

// Sends a queued share again or lets it go, then shows the queue as it is after.
function actOnShare(action: ShareAction) {
	return Command.match(ActOnShare.make({action}), {
		onFailure: error => Message.Reported({error: Cause.fail(error)}),
		onSuccess: settled => Message.Shares({settled})
	})
}

function openFailure(error: WriteFailure) {
	return Message.Reported({error: Cause.fail(error)})
}

export const update = {
	Account: ($, message) => {
		if (Equal.equals(ownerOf($.model.account), ownerOf(message.result))) {
			return $.evolve({account: message.result})
		}
		return $.evolve({
			account: message.result,
			board: AsyncResult.initial(),
			dialog: Option.none(),
			paste: BookingDraft.cleared($.model.paste, {open: false})
		})
	},
	Back: $ => $.run(Command.asNoop(CloseFlight.make({}))),
	Board: ($, message) => {
		const board = withAcknowledgement(message.result, AsyncResult.value($.model.board))
		const step = $.evolve({board})
		const next = Option.exists(
			deleting($.model.dialog),
			dialog => !dialog.pending && (!AsyncResult.isSuccess(board) || !hasFlight(board.value.flights, dialog.id))
		)
			? step.evolve({dialog: Option.none()})
			: step
		if (!AsyncResult.isSuccess(board)) return next
		if (
			!flightDisappeared(
				board.value.flights,
				Option.map(shownBoard($.model).snapshot, Struct.get('flights')),
				Option.map(targetOf($.model.route), Struct.get('id'))
			)
		) {
			return next
		}
		return next.run(Command.asNoop(Router.replace(TripsRoute, home)))
	},
	CheckDistance: ($, message) =>
		$.run(
			Command.match(
				CheckDistance.make({latitude: message.latitude, longitude: message.longitude, name: message.name}),
				{onFailure: openFailure, onSuccess: () => Component.noop}
			)
		),
	ClosedDialog: $ => {
		if (Option.exists(deleting($.model.dialog), Struct.get('pending'))) return $.model
		return $.evolve({dialog: Option.none()})
	},
	ConfirmedDelete: ($, message) => {
		if (!AsyncResult.isSuccess($.model.board)) return $.model
		if (Option.exists(deleting($.model.dialog), Struct.get('pending'))) return $.model
		return pipe(
			Array.findFirst($.model.board.value.flights, item => item.id === message.id),
			Option.filter(() => Option.isSome(ownerOf($.model.account))),
			Option.match({
				onNone: () => $.evolve({dialog: Option.none()}),
				onSome: found =>
					$.evolve({
						dialog: Option.some(Dialog.cases.Delete.make({id: found.id, name: titleOf(found), pending: true}))
					}).run(Command.map(Run.make({action: Action.cases.Delete.make({id: found.id})}), Message.Deleted))
			})
		)
	},
	Connect: ($, message) => $.run(Command.asNoop(Router.push(TripsRoute, flightRoute(message.id)))),
	Deleted: ($, message) =>
		pipe(
			deleting($.model.dialog),
			Option.filter(Struct.get('pending')),
			Option.match({
				onNone: () => $.model,
				onSome: dialog =>
					Option.match(message.error, {
						onNone: () => $.evolve({dialog: message.saved ? Option.none() : Option.some({...dialog, pending: false})}),
						onSome: error =>
							$.evolve({
								dialog: Option.some(
									Dialog.cases.Failure.make({text: writeProblem(error), title: `Couldn’t Delete ${dialog.name}`})
								)
							})
					})
			})
		),
	DropShare: ($, message) => $.run(actOnShare(ShareAction.cases.Drop.make({id: message.id}))),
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
		Option.match(startBooking($.model.paste, BookingCapture.make({dropped: message.dropped, input: message.input})), {
			onNone: () => $.model,
			onSome: capture =>
				Option.match(capture.intent, {
					onNone: () => $.evolve({paste: capture.draft}),
					onSome: intent =>
						$.evolve({paste: capture.draft}).run(
							Command.map(ImportBooking.make({intent}), (outcome: ImportOutcome) =>
								Message.Imported({attempt: capture.draft.attempt, outcome})
							)
						)
				})
		}),
	Imported: ($, message) => {
		const paste = $.model.paste
		if (!BookingDraft.awaits(paste, message.attempt)) return $.model
		const ignored = paste.state === 'refused'
		const state = ignored ? ('retry' as const) : ('ready' as const)
		return ImportOutcome.match(message.outcome, {
			Accepted: () =>
				$.evolve({paste: BookingDraft.make(Struct.assign(BookingDraft.cleared(paste, {open: ignored}), {state}))}),
			Cancelled: () => $.evolve({paste: BookingDraft.make(Struct.assign(paste, {state}))}),
			Failed: result =>
				$.evolve({
					paste: BookingDraft.make(
						Struct.assign(paste, {
							error: Option.some(writeProblem(result.error)),
							// Retry belongs to the input that failed, never one before it.
							selection: result.selection,
							state
						})
					)
				})
		})
	},
	OpenDocument: ($, message) =>
		$.run(
			Command.match(OpenDocument.make({id: message.id}), {onFailure: openFailure, onSuccess: () => Component.noop})
		),
	OpenUrl: ($, message) =>
		$.run(Command.match(OpenUrl.make({url: message.url}), {onFailure: openFailure, onSuccess: () => Component.noop})),
	OpenedDelete: ($, message) => {
		if (!AsyncResult.isSuccess($.model.board)) return $.model
		if (Option.isNone(ownerOf($.model.account)) || Option.isSome($.model.dialog) || $.model.paste.open) {
			return $.model
		}
		return pipe(
			$.model.board.value.flights,
			Array.findFirst(item => item.id === message.id),
			Option.match({
				onNone: () => $.model,
				onSome: found =>
					$.evolve({
						dialog: Option.some(Dialog.cases.Delete.make({id: found.id, name: titleOf(found), pending: false}))
					})
			})
		)
	},
	PasteVisibility: ($, message) => {
		if (message.open === $.model.paste.open || BookingDraft.importing($.model.paste)) return $.model
		return $.evolve({error: Option.none(), paste: BookingDraft.cleared($.model.paste, {open: message.open})})
	},
	Reachable: ($, message) => $.evolve({reachable: message.reachable}),
	Reopened: ($, message) => $.evolve({copy: message.copy, copyReady: true}),
	Reported: ($, message) => $.evolve({error: Option.some(writeProblem(message.error))}),
	Reread: ($, message) => {
		const step = $.evolve({error: Option.none(), woke: Option.some(DateTime.nowUnsafe())})
		if (message.foreground) return step.run(Command.asNoop(Reload.make({})))
		return step
	},
	RetryShare: ($, message) =>
		$.evolve({
			shares: Array.map($.model.shares, share =>
				share.id === message.id ? QueuedShare.make(Struct.assign(share, {cause: '', state: 'sending' as const})) : share
			)
		}).run(actOnShare(ShareAction.cases.Retry.make({id: message.id}))),
	Route: ($, message) =>
		slide(
			$.evolve({
				...(Option.exists($.model.dialog, Dialog.isAnyOf(['Failure'])) && {dialog: Option.none()}),
				route: message.route
			}),
			isOpen,
			$.model.route,
			message.route
		),
	SavedDocuments: ($, message) => $.evolve({savedDocuments: message.ids}),
	Select: ($, message) => $.run(navigateTo($.model.route, flightRoute(message.id))),
	// A share the server took is a finished write, and so is one that newly failed.
	Shares: ($, message) => {
		const failed = Array.filter(
			message.settled.queued,
			share =>
				share.state !== 'sending' &&
				!Array.some($.model.shares, before => before.id === share.id && before.state === share.state)
		)
		if (message.settled.accepted > 0) {
			return $.evolve({shares: message.settled.queued, writes: Writes.after($.model.writes, 'success')})
		}
		if (Array.isReadonlyArrayNonEmpty(failed)) {
			return $.evolve({shares: message.settled.queued, writes: Writes.after($.model.writes, 'error')})
		}
		return $.evolve({shares: message.settled.queued})
	},
	// The sheet's text is kept while the booking it names is read, so a failure leaves it to correct.
	TypedBooking: ($, message) => {
		if (!$.model.paste.open || BookingDraft.importing($.model.paste)) return $.model
		return $.evolve({paste: BookingDraft.make(Struct.assign($.model.paste, {text: message.text}))})
	},
	Waited: $ => $.evolve({waited: true})
} satisfies NonNullable<Parameters<typeof definition.make>[0]['update']>

// The iPhone sheet's ✓, which adds the booking text typed in it.
export const SUBMIT_TYPED = 'submit-booking'

type ToolbarItem<M> = {action: ToolbarAction; messages: readonly {id: string; onPress: M}[]}

export function toolbarButton<M>(action: ToolbarAction, onPress: M) {
	return {action, messages: [{id: action.id, onPress}]} satisfies ToolbarItem<M>
}
