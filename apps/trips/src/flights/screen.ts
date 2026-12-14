import {Number, Cause, Effect, Option, Schema, Stream, String, Struct, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {AsyncResult} from 'effect/reactivity'

import {blockingFailure, isDeniedCause} from '@deslop/runtime/client/live-stream'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import {FlightsError, IMAGE_BYTES, ImportId, TicketSource, WalletUpload} from './contract.ts'
import type {BookingUpload, ReadBoard} from './contract.ts'

import type {LocalBoard} from '#itinerary/contract.ts'

// Hold the host's read of the picked original, not another stored copy.
export class PickedBooking {
	readonly id = ImportId.make(SecureRandom.uuidV4Unsafe())
	readonly read: Effect.Effect<BookingUpload, FlightsError>
	readonly text: Option.Option<string>
	constructor(read: Effect.Effect<BookingUpload, FlightsError>, text: Option.Option<string> = Option.none()) {
		this.text = text
		this.read = read
	}
}

// Browsers often give a pass no type, so its extension names it too.
function isWalletPass(file: {readonly name: string; readonly type: string}) {
	return file.type === 'application/vnd.apple.pkpass' || String.endsWith(String.toLowerCase(file.name), '.pkpass')
}

// The picker's metadata rejects an empty file or an oversized PDF or pass early; an image is shrunk before it is sent, so only the bytes read from it must fit.
export const readTicketFile = Effect.fn('Flights.readTicketFile')(function* (
	file: {readonly name: string; readonly size: number; readonly type: string},
	read: {
		readonly image: Effect.Effect<Uint8Array, FlightsError>
		readonly imageError: string
		readonly pass: Effect.Effect<Uint8Array, FlightsError>
		readonly pdf: Effect.Effect<Uint8Array, FlightsError>
	}
) {
	const pass = isWalletPass(file)
	if (file.size === 0 || ((pass || file.type === 'application/pdf') && file.size > IMAGE_BYTES)) {
		return yield* FlightsError.make({message: 'Choose an image, PDF or Wallet pass up to 4 MB.'})
	}
	if (pass) {
		return yield* Effect.mapError(WalletUpload.makeEffect({pass: yield* read.pass}), cause =>
			FlightsError.make({cause: Option.some(cause), message: 'The Wallet pass could not be read.'})
		)
	}
	if (file.type === 'application/pdf') {
		return yield* Effect.mapError(TicketSource.cases.pdf.makeEffect({pdf: yield* read.pdf}), cause =>
			FlightsError.make({cause: Option.some(cause), message: 'The booking PDF could not be read.'})
		)
	}
	return yield* Effect.mapError(TicketSource.cases.image.makeEffect({image: yield* read.image}), cause =>
		FlightsError.make({cause: Option.some(cause), message: read.imageError})
	)
})

export type TicketSelection = typeof TicketSelection.Type
export const TicketSelection = Schema.instanceOf(PickedBooking)

// `attempt` counts the imports the draft started and never goes back, so a reply names the one it answers.
export class BookingDraft extends Schema.Class<BookingDraft, {readonly brand: unique symbol}>('trips/BookingDraft')({
	attempt: Schema.Int,
	error: Schema.OptionFromUndefinedOr(Schema.String),
	open: Schema.Boolean,
	selection: Schema.OptionFromUndefinedOr(TicketSelection),
	state: Schema.Literals(['ready', 'importing', 'refused', 'retry']),
	// The booking text typed in the iPhone's sheet; the page's form keeps its own.
	text: Schema.String
}) {
	static readonly empty = BookingDraft.make({
		attempt: 0,
		error: Option.none(),
		open: false,
		selection: Option.none(),
		state: 'ready' as const,
		text: ''
	})

	static importing(paste: BookingDraft) {
		return paste.state === 'importing' || paste.state === 'refused'
	}

	// Whether a reply is to the import the draft waits on, never one a reset or a later import left behind.
	static awaits(paste: BookingDraft, attempt: number) {
		return BookingDraft.importing(paste) && paste.attempt === attempt
	}

	// An empty draft that still counts the imports before it.
	static cleared(paste: BookingDraft, options: {readonly open: boolean}) {
		return BookingDraft.make(Struct.assign(BookingDraft.empty, {attempt: paste.attempt, open: options.open}))
	}
}

export type ImportIntent = typeof ImportIntent.Type
export const ImportIntent = Schema.TaggedUnion({
	File: {selection: Schema.OptionFromUndefinedOr(TicketSelection)},
	// Several files pasted at once, refused before any is read.
	Several: {},
	Text: {text: Schema.String}
})

export function bookingFile(selection: Option.Option<TicketSelection>) {
	return ImportIntent.cases.File.make({selection})
}

export class BookingCapture extends Schema.Class<BookingCapture, {readonly brand: unique symbol}>(
	'trips/BookingCapture'
)({dropped: Schema.Boolean, input: Schema.OptionFromOptional(ImportIntent)}) {}

// What a page pastes: in the open sheet it fills the sheet, with the sheet closed it adds its booking as a drop does.
export function bookingPastes(
	device: {readonly paste: Stream.Stream<ImportIntent>},
	state: readonly [boolean, boolean]
) {
	if (!state[0] && !state[1]) return Stream.empty
	return Stream.map(device.paste, input => BookingCapture.make({dropped: !state[0], input: Option.some(input)}))
}

// The draft a capture leaves, and the import it starts, if any.
export type BookingStart = {readonly draft: BookingDraft; readonly intent: Option.Option<ImportIntent>}

export function startBooking(paste: BookingDraft, request: BookingCapture) {
	if ((!paste.open && !request.dropped) || (Option.isNone(request.input) && Option.isNone(paste.selection))) {
		return Option.none<BookingStart>()
	}
	if (BookingDraft.importing(paste)) {
		return Option.as(request.input, {
			draft: BookingDraft.make(Struct.assign(paste, {state: 'refused' as const})),
			intent: Option.none<ImportIntent>()
		})
	}
	// A submitted form repeats its text on Retry. Reuse its original receipt unless the text changed.
	const input = Option.filter(
		request.input,
		next =>
			!ImportIntent.isAnyOf(['Text'])(next) ||
			!Option.exists(paste.selection, picked => Option.contains(picked.text, String.trim(next.text)))
	)
	const replaced = Option.match(input, {
		onNone: () => paste.selection,
		onSome: ImportIntent.match({
			File: file => file.selection,
			Several: () => Option.none<TicketSelection>(),
			Text: () => Option.none<TicketSelection>()
		})
	})
	return Option.some<BookingStart>({
		draft: BookingDraft.make(
			Struct.assign(paste, {
				attempt: Number.increment(paste.attempt),
				error: Option.none(),
				open: true,
				selection: replaced,
				state: 'importing' as const
			})
		),
		intent: Option.orElse(input, () => Option.map(paste.selection, selection => bookingFile(Option.some(selection))))
	})
}

export function importButton(options: {retry: boolean}, otherwise: string) {
	return options.retry ? 'Retry import' : otherwise
}

// What a title says when its board isn't current: a saved copy, or the live one kept through an outage; nothing when it is, or while a saved copy waits a moment for the live one.
export function notCurrent(screen: {readonly local: boolean; readonly settling: boolean; readonly stale: boolean}) {
	if (screen.local) return screen.settling ? undefined : SAVED_VIEW
	if (screen.stale) return 'Couldn’t refresh Trips'
	return undefined
}

// The saved board shows at once in place of a live one not yet read, through a pending sign-in, a stall and an outage, but never after a refusal; the reads layer withholds the copy once credentials change or the account is blocked. It takes no writes, and it says it is saved only once the live read failed, the server is out of reach or the first moments passed.
export function shownBoard(model: {
	account: AsyncResult.AsyncResult<unknown, unknown>
	board: AsyncResult.AsyncResult<ReadBoard, unknown>
	copy: Option.Option<LocalBoard>
	reachable: boolean
	waited: boolean
}) {
	const problem = Option.orElse(blockingFailure(model.account), () => blockingFailure(model.board))
	const live = AsyncResult.value(model.board)
	const local = Option.filter(
		model.copy,
		() => Option.isNone(live) && !isDeniedCause(Option.getOrElse(problem, () => Cause.empty))
	)
	return {
		local: Option.isSome(local),
		problem: Option.filter(problem, () => Option.isNone(local)),
		settling: Option.isSome(local) && model.reachable && !model.waited && Option.isNone(problem),
		signOut: Option.exists(local, Struct.get('signOut')),
		// The live board kept through an outage: its legs stay, but it may not be current and takes no writes.
		snapshot: pipe(
			local,
			Option.map(Struct.get('board')),
			Option.orElse(() => live)
		),
		stale: Option.isSome(live) && AsyncResult.isFailure(model.board) && Option.isNone(problem)
	}
}

export type ShareId = typeof ShareId.Type
export const ShareId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('ShareId'))

// A booking shared to Trips from another app and queued on the iPhone until the server answers: still on its way, refused for good with the server's reason, or failed and worth sending again.
export class QueuedShare extends Schema.Class<QueuedShare, {readonly brand: unique symbol}>('trips/QueuedShare')({
	cause: Schema.String,
	id: ShareId,
	state: Schema.Literals(['failed', 'refused', 'sending'])
}) {}

// What the queue holds after a look, and how many shares the server took since the last one.
export class SettledShares extends Schema.Class<SettledShares, {readonly brand: unique symbol}>('trips/SettledShares')({
	accepted: Schema.Finite,
	queued: Schema.Array(QueuedShare)
}) {}
