import {Array, Effect, Option, Predicate, Queue, Schema, Stream, pipe} from 'effect'

import {HtmlFiles} from 'effect/ui/html'

import type {SheetOptions} from '@deslop/components/model'
import {colors, workbenchStyles} from '@deslop/components/styles'
import {webStyle} from '@deslop/components/web'
import {dropTarget} from '@deslop/components/web/drop'
import {encodeJpeg} from '@deslop/runtime/web/image'

import type {TripsScreen} from '#app'

import {FlightsError, bookingInstructions, readTicketFile} from '#flights/contract.ts'
import {ImportIntent, PickedBooking, bookingFile, importButton} from '#flights/screen.ts'
import type {WebHost, WebLeaf, WebUi} from '#itinerary/web.ts'

const BOOKING = 'trips-booking'

function imageReadError(cause: Option.Option<unknown>) {
	return FlightsError.make({cause, message: 'The booking image could not be read.'})
}

function offer(file: File) {
	return new PickedBooking(
		readTicketFile(file, {
			image: encodeJpeg(file, {
				alpha: true,
				canvasError: () => FlightsError.make({cause: Option.none(), message: 'The image canvas is not available.'}),
				maxEdge: 1800,
				quality: 0.88,
				readError: imageReadError
			}).pipe(
				Effect.flatMap(HtmlFiles.readAsBytes),
				Effect.mapError(cause => imageReadError(Option.some(cause)))
			),
			imageError: 'The booking image is too large.',
			pdf: Effect.mapError(HtmlFiles.readAsBytes(file), cause =>
				FlightsError.make({cause: Option.some(cause), message: 'The booking PDF could not be read.'})
			)
		}),
		Option.none()
	)
}

type FileSelection = typeof FileSelection.Type
const FileSelection = Schema.Struct({files: Schema.Array(Schema.instanceOf(File))})

// The files the page was pasted.
export const pastedFiles = Stream.map(
	Stream.callback<File>(queue => {
		function paste(event: ClipboardEvent) {
			const file = event.clipboardData?.files.item(0)
			if (Predicate.isNullish(file)) return
			event.preventDefault()
			Queue.offerUnsafe(queue, file)
		}
		return Effect.acquireRelease(
			Effect.sync(() => document.addEventListener('paste', paste)),
			() => Effect.sync(() => document.removeEventListener('paste', paste))
		)
	}),
	offer
)

// The text or file dropped on the page, as what to add.
export function droppedBookings(options: {available: boolean}) {
	return Stream.map(dropTarget('Drop an image or PDF to add a booking', colors.accent.trips, options), input => {
		if (Predicate.isString(input)) return ImportIntent.cases.Text.make({text: input})
		return bookingFile(Option.some(offer(input)))
	})
}

// The sheet that takes a booking as a form: pasted text, or an image or PDF chosen, then Add booking submits it.
export function bookingSheet(h: WebHost, ui: WebUi, screen: TripsScreen): SheetOptions<WebLeaf> {
	const choose = screen.choose(
		h.input,
		'change',
		Option.some((payload: unknown) =>
			pipe(
				Schema.decodeUnknownOption(FileSelection)(payload),
				Option.flatMap(input => Array.head(input.files)),
				Option.map(offer)
			)
		)
	)
	return {
		actions: [
			ui.button(h, {disabled: screen.pending, label: 'Cancel', press: screen.cancel}),
			ui.button(h, {
				disabled: screen.submitDisabled,
				form: BOOKING,
				label: importButton({retry: screen.retryImport}, screen.pending ? 'Adding…' : 'Add booking'),
				press: screen.submit
			})
		],
		body: ui.form(h, BOOKING, screen.submit, [
			h.p.style(webStyle(workbenchStyles.body)).children(bookingInstructions),
			...Option.toArray(Option.map(screen.error, text => h.p.attr('role', 'alert').children(text))),
			screen.pasteRefused &&
				h.p
					.attr('role', 'alert')
					.children('A booking was already being added. Paste this file again once it finishes.'),
			screen.pending && h.progress.attr('aria-label', 'Adding booking'),
			h.label
				.class('design-boarding-pass-file-control')
				.style(webStyle(workbenchStyles.control))
				.children(
					'Choose an image or PDF',
					choose
						.attrs({
							accept: 'image/*,application/pdf',
							'aria-label': 'Choose an image or PDF',
							disabled: screen.pending ? '' : undefined,
							type: 'file'
						})
						.value('')
				)
		]),
		dismiss: screen.cancel,
		label: 'Add booking',
		open: screen.pasteOpen,
		pending: screen.pending
	} satisfies SheetOptions<WebLeaf>
}
