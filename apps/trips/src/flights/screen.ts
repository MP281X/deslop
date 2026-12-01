import {Array, Boolean, Function, Option, Schema, String, pipe} from 'effect'
import type {Effect} from 'effect'

import type {FlightsError, ImportReceipt, TicketSource} from './contract.ts'

// Hold the host's read of the picked original, not another stored copy.
class PickedBooking {
	readonly read: Effect.Effect<TicketSource, FlightsError>
	constructor(read: Effect.Effect<TicketSource, FlightsError>) {
		this.read = read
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
	const draft = {...paste, error: undefined, open: true, state: 'importing' as const}
	if (request.dropped === true && ImportIntent.isAnyOf(['Text'])(intent)) {
		draft.selection = undefined
		draft.text = intent.text
	}
	return {draft, intent}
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
