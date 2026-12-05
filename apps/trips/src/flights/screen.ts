import {Array, Boolean, Cause, Effect, Fiber, Filter, Function, Option, Schema, Stream, String, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import type {Absent} from '@deslop/components/model'
import type {ClipboardOffers} from '@deslop/components/native/clipboard'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {isUnreachable} from '@deslop/runtime/client/snapshot'

import type {FlightsError, ImportReceipt, ReadBoard, TicketSource} from './contract.ts'

import type {LocalBoard} from '#itinerary/contract.ts'

// Hold the host's read of the picked original, not another stored copy.
class PickedBooking {
	readonly read: Effect.Effect<TicketSource, FlightsError>
	readonly generation?: number
	constructor(read: Effect.Effect<TicketSource, FlightsError>, generation?: number) {
		this.read = read
		if (generation !== undefined) this.generation = generation
	}
}

export type TicketSelection = typeof TicketSelection.Type
export const TicketSelection = Schema.instanceOf(PickedBooking)

export function offerTicket(read: Effect.Effect<TicketSource, FlightsError>) {
	return new PickedBooking(read)
}

export type BookingDraft = typeof BookingDraft.Type
export const BookingDraft = Schema.Struct({
	error: Schema.UndefinedOr(Schema.String),
	open: Schema.Boolean,
	selection: Schema.UndefinedOr(TicketSelection),
	state: Schema.Literals(['ready', 'importing', 'refused', 'retry']),
	text: Schema.String
})

export function importing(paste: BookingDraft) {
	return paste.state === 'importing' || paste.state === 'refused'
}

export function hasDraft(draft: BookingDraft) {
	return draft.selection !== undefined || String.isNonEmpty(String.trim(draft.text))
}

export const emptyBooking = {error: undefined, open: false, selection: undefined, state: 'ready', text: ''} as const

export type ImportIntent = typeof ImportIntent.Type
export const ImportIntent = Schema.TaggedUnion({
	File: {selection: Schema.UndefinedOr(TicketSelection)},
	Text: {text: Schema.String}
})

export function bookingFile(selection?: TicketSelection) {
	return ImportIntent.cases.File.make({selection})
}

export type BookingCapture = typeof BookingCapture.Type
export const BookingCapture = Schema.Struct({
	dropped: Schema.optional(Schema.Boolean),
	input: Schema.optional(ImportIntent)
})

export function bookingPastes(
	device: {
		readonly paste: Stream.Stream<TicketSelection>
		readonly clipboard?: ClipboardOffers<TicketSource, FlightsError>
	},
	state: readonly [boolean, boolean]
) {
	if (state[0]) return Stream.map(device.paste, picked => ({input: bookingFile(picked)}))
	if (!state[1]) return Stream.empty
	const readClipboard = device.clipboard
	if (readClipboard === undefined) return Stream.empty
	return Stream.unwrap(
		Effect.gen(function* () {
			const shell = yield* Shell
			const registry = yield* AtomRegistry.AtomRegistry
			const signedInAtom = Atom.readable(get => {
				if (get(shell.blocked) || !AsyncResult.isSuccess(get(shell.account))) return undefined
				return get(shell.credentials)
			})
			return pipe(
				Atom.toStream(signedInAtom),
				Stream.changes,
				Stream.switchMap(generation => {
					if (generation === undefined) return Stream.empty
					return pipe(
						readClipboard(generation, () => registry.get(signedInAtom) === generation),
						Stream.mapEffect(answer =>
							Effect.match(answer, {
								onFailure: error => Option.some(bookingFile(new PickedBooking(Effect.fail(error), generation))),
								onSuccess: ticket => {
									const value = Option.getOrUndefined(ticket)
									if (value === undefined) return Option.none<ImportIntent>()
									return Option.some(bookingFile(new PickedBooking(Effect.succeed(value), generation)))
								}
							})
						),
						Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
						Stream.map(input => ({dropped: true, input}))
					)
				})
			)
		})
	)
}

export function startBooking(paste: BookingDraft, request: BookingCapture) {
	if ((!paste.open && request.dropped !== true) || (request.input === undefined && !hasDraft(paste))) return undefined
	if (importing(paste)) {
		if (request.input === undefined) return undefined
		return {draft: {...paste, state: 'refused' as const}}
	}
	const intent =
		request.input ??
		Option.match(Option.fromUndefinedOr(paste.selection), {
			onNone: () => ImportIntent.cases.Text.make({text: paste.text}),
			onSome: bookingFile
		})
	return {draft: {...paste, error: undefined, open: true, state: 'importing' as const}, intent}
}

function changes(count: number, label: string) {
	return pipe(
		count,
		Option.liftPredicate(total => total > 0),
		Option.map(total => `${total} ${label}`)
	)
}

export function importSummary(receipt: ImportReceipt) {
	const lines = Array.getSomes([
		changes(receipt.inserted.count, 'added'),
		changes(receipt.updated.count, 'updated'),
		changes(receipt.removed.count, 'removed'),
		changes(receipt.unchanged.count, 'unchanged'),
		Option.liftPredicate('Cancellation matched', () => Array.isReadonlyArrayNonEmpty(receipt.cancelled)),
		Option.liftPredicate('No matching reservation for a cancellation', () => receipt.unmatchedCancellations > 0)
	])
	if (Array.isArrayNonEmpty(lines)) return Array.join(lines, ' · ')
	return 'No changes'
}

export function importButton(retry: boolean, otherwise: string) {
	return Boolean.match(retry, {onFalse: Function.constant(otherwise), onTrue: Function.constant('Retry import')})
}

export function staleCopy(board: AsyncResult.AsyncResult<ReadBoard, unknown>, copy?: LocalBoard) {
	if (AsyncResult.isSuccess(board) || (AsyncResult.isFailure(board) && isDeniedCause(board.cause))) return undefined
	return copy
}

// The local board is readable through a dropped connection, but cannot offer any writes. It stands in only for a read that failed because the server can't be reached, never one still on its way or one that failed while it answers.
export function shownBoard(model: {
	account: AsyncResult.AsyncResult<unknown, unknown>
	board: AsyncResult.AsyncResult<ReadBoard, unknown>
	copy?: LocalBoard | Absent
}) {
	const accountFailure = blockingFailure(model.account)
	const problem = Option.getOrUndefined(Option.orElse(accountFailure, () => blockingFailure(model.board)))
	const live = Option.getOrUndefined(AsyncResult.value(model.board))
	const unreachable = isUnreachable(model.account) || isUnreachable(model.board)
	if (live === undefined && unreachable && model.copy !== undefined && !isDeniedCause(problem ?? Cause.empty)) {
		return {accountFailure, local: true, problem: undefined, signOut: model.copy.signOut, snapshot: model.copy.board}
	}
	return {accountFailure, local: false, problem, signOut: false, snapshot: live}
}
// Expo cannot cancel the JPEG save. Stop waiting on interruption, but let its bracket release the file once it arrives.
export function finishBookingImage<A, E>(conversion: Effect.Effect<A, E>) {
	return Effect.acquireUseRelease(Effect.forkDetach(conversion), Fiber.join, fiber =>
		Effect.sync(() => fiber.interruptUnsafe())
	)
}
