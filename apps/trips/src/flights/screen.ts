import {Cause, Option, Schema, Stream, pipe} from 'effect'
import type {Effect} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {AsyncResult} from 'effect/reactivity'

import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import {ImportId} from './contract.ts'
import type {FlightsError, ReadBoard, TicketSource} from './contract.ts'

import type {LocalBoard} from '#itinerary/contract.ts'

// Hold the host's read of the picked original, not another stored copy.
export class PickedBooking {
	readonly id = ImportId.make(SecureRandom.uuidV4Unsafe())
	readonly read: Effect.Effect<TicketSource, FlightsError>
	constructor(read: Effect.Effect<TicketSource, FlightsError>) {
		this.read = read
	}
}

export type TicketSelection = typeof TicketSelection.Type
export const TicketSelection = Schema.instanceOf(PickedBooking)

export type BookingDraft = typeof BookingDraft.Type
export const BookingDraft = Schema.Struct({
	error: Schema.OptionFromUndefinedOr(Schema.String),
	open: Schema.Boolean,
	selection: Schema.OptionFromUndefinedOr(TicketSelection),
	state: Schema.Literals(['ready', 'importing', 'refused', 'retry'])
})

export function importing(paste: BookingDraft) {
	return paste.state === 'importing' || paste.state === 'refused'
}

export const emptyBooking = {
	error: Option.none(),
	open: false,
	selection: Option.none(),
	state: 'ready'
} satisfies BookingDraft

export type ImportIntent = typeof ImportIntent.Type
export const ImportIntent = Schema.TaggedUnion({
	File: {selection: Schema.OptionFromUndefinedOr(TicketSelection)},
	Text: {text: Schema.String}
})

export function bookingFile(selection: Option.Option<TicketSelection>) {
	return ImportIntent.cases.File.make({selection})
}

export type BookingCapture = typeof BookingCapture.Type
export const BookingCapture = Schema.Struct({dropped: Schema.Boolean, input: Schema.OptionFromOptional(ImportIntent)})

// What a page pastes: in the open sheet it fills the sheet, with the sheet closed it adds its booking as a drop does.
export function bookingPastes(
	device: {readonly paste: Stream.Stream<ImportIntent>},
	state: readonly [boolean, boolean]
) {
	if (!state[0] && !state[1]) return Stream.empty
	return Stream.map(device.paste, input => ({dropped: !state[0], input: Option.some(input)}))
}

// The draft a capture leaves, and the import it starts, if any.
export type BookingStart = {readonly draft: BookingDraft; readonly intent: Option.Option<ImportIntent>}

export function startBooking(paste: BookingDraft, request: BookingCapture) {
	if ((!paste.open && !request.dropped) || (Option.isNone(request.input) && Option.isNone(paste.selection))) {
		return Option.none<BookingStart>()
	}
	if (importing(paste)) {
		return Option.as(request.input, {draft: {...paste, state: 'refused' as const}, intent: Option.none<ImportIntent>()})
	}
	return Option.some<BookingStart>({
		draft: {...paste, error: Option.none(), open: true, state: 'importing'},
		intent: Option.orElse(request.input, () =>
			Option.map(paste.selection, selection => bookingFile(Option.some(selection)))
		)
	})
}

export function importButton(options: {retry: boolean}, otherwise: string) {
	return options.retry ? 'Retry import' : otherwise
}

export function staleCopy(board: AsyncResult.AsyncResult<ReadBoard, unknown>, copy: Option.Option<LocalBoard>) {
	if (AsyncResult.isSuccess(board) || (AsyncResult.isFailure(board) && isDeniedCause(board.cause))) return Option.none()
	return copy
}

// What a title says when its board isn't current: a saved copy, or the live one kept through an outage; nothing when it is.
export function notCurrent(screen: {readonly local: boolean; readonly stale: boolean}) {
	if (screen.local) return SAVED_VIEW
	if (screen.stale) return 'Couldn’t refresh Trips'
	return undefined
}

// The local board is readable through a dropped connection, but cannot offer any writes. It stands in only for a read that failed because the server can't be reached, never one still on its way or one that failed while it answers.
export function shownBoard(model: {
	account: AsyncResult.AsyncResult<unknown, unknown>
	board: AsyncResult.AsyncResult<ReadBoard, unknown>
	copy: Option.Option<LocalBoard>
	reachable: boolean
}) {
	const problem = Option.orElse(blockingFailure(model.account), () => blockingFailure(model.board))
	const live = AsyncResult.value(model.board)
	const local = Option.filter(
		model.copy,
		() => Option.isNone(live) && !model.reachable && !isDeniedCause(Option.getOrElse(problem, () => Cause.empty))
	)
	return {
		local: Option.isSome(local),
		problem: Option.filter(problem, () => Option.isNone(local)),
		signOut: Option.exists(local, copy => copy.signOut),
		// The live board kept through an outage: its legs stay, but it may not be current and takes no writes.
		snapshot: pipe(
			local,
			Option.map(copy => copy.board),
			Option.orElse(() => live)
		),
		stale: Option.isSome(live) && AsyncResult.isFailure(model.board) && Option.isNone(problem)
	}
}

export type ShareId = typeof ShareId.Type
export const ShareId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('ShareId'))

// A booking shared to Trips from another app and queued on the iPhone until the server answers: still on its way, refused for good with the server's reason, or failed and worth sending again.
export type QueuedShare = typeof QueuedShare.Type
export const QueuedShare = Schema.Struct({
	cause: Schema.String,
	id: ShareId,
	state: Schema.Literals(['failed', 'refused', 'sending'])
})

// What the queue holds after a look, and how many shares the server took since the last one.
export type SettledShares = typeof SettledShares.Type
export const SettledShares = Schema.Struct({accepted: Schema.Finite, queued: Schema.Array(QueuedShare)})
