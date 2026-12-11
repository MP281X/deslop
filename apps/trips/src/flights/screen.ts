import {Cause, Effect, Fiber, Filter, Function, Option, Schema, Stream, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import type {ClipboardOffers} from '@deslop/components/native/clipboard'
import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'

import type {FlightsError, ReadBoard, TicketSource} from './contract.ts'

import type {LocalBoard} from '#itinerary/contract.ts'

// Hold the host's read of the picked original, not another stored copy.
export class PickedBooking {
	readonly read: Effect.Effect<TicketSource, FlightsError>
	readonly generation: Option.Option<number>
	constructor(read: Effect.Effect<TicketSource, FlightsError>, generation: Option.Option<number>) {
		this.read = read
		this.generation = generation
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

// A file the clipboard offered under one sign-in, which a later sign-in must not import.
function clipboardFile(read: Effect.Effect<TicketSource, FlightsError>, generation: number) {
	return bookingFile(Option.some(new PickedBooking(read, Option.some(generation))))
}

export function bookingPastes(
	device: {
		readonly clipboard: Option.Option<ClipboardOffers<TicketSource, FlightsError>>
		readonly paste: Stream.Stream<ImportIntent>
	},
	state: readonly [boolean, boolean]
) {
	if (state[0]) {
		return Stream.map(device.paste, input => ({dropped: false, input: Option.some(input)}))
	}
	if (!state[1]) return Stream.empty
	// With the sheet closed, a paste on the page adds its booking as a drop does.
	const pastes = Stream.map(device.paste, input => ({dropped: true, input: Option.some(input)}))
	return Option.match(device.clipboard, {
		onNone: () => pastes,
		onSome: readClipboard =>
			Stream.unwrap(
				Effect.gen(function* () {
					const shell = yield* Shell
					const registry = yield* AtomRegistry.AtomRegistry
					const signedInAtom = Atom.readable(get => {
						if (get(shell.blocked) || !AsyncResult.isSuccess(get(shell.account))) return Option.none()
						return Option.some(get(shell.credentials))
					})
					return Atom.toStream(signedInAtom).pipe(
						Stream.changes,
						Stream.switchMap(
							Option.match({
								onNone: () => Stream.empty,
								onSome: generation =>
									readClipboard(generation, () => Option.contains(registry.get(signedInAtom), generation)).pipe(
										Stream.mapEffect(answer =>
											Effect.match(answer, {
												onFailure: error => Option.some(clipboardFile(Effect.fail(error), generation)),
												onSuccess: Option.map(value => clipboardFile(Effect.succeed(value), generation))
											})
										),
										Stream.filterMap(Filter.fromPredicateOption(Function.identity)),
										Stream.map(input => ({dropped: true, input: Option.some(input)}))
									)
							})
						)
					)
				})
			)
	})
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
		snapshot: pipe(
			local,
			Option.map(copy => copy.board),
			Option.orElse(() => live)
		)
	}
}

// Expo cannot cancel the JPEG save. Stop waiting on interruption, but let its bracket release the file once it arrives.
export function finishBookingImage<A, E>(conversion: Effect.Effect<A, E>) {
	return Effect.acquireUseRelease(Effect.forkDetach(conversion), Fiber.join, fiber =>
		Effect.sync(() => fiber.interruptUnsafe())
	)
}
