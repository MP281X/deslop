import {Effect, Option, Predicate, Queue, Stream, String} from 'effect'

import {HtmlFiles} from 'effect/ui/html'

import {colors} from '@deslop/components/styles'
import {dropTarget} from '@deslop/components/web/drop'
import type {WebHost} from '@deslop/components/web/page'
import type {Sheet} from '@deslop/components/web/split'
import {encodeJpeg} from '@deslop/runtime/web/image'

import type {TripsScreen} from '#app'

import {FlightsError, bookingInstructions, readTicketFile} from '#flights/contract.ts'
import {ImportIntent, PickedBooking, bookingFile, importButton} from '#flights/screen.ts'

const BOOKING = 'trips-booking'

function imageReadError(cause: Option.Option<unknown>) {
	return FlightsError.make({cause, message: 'The booking image could not be read.'})
}

function offer(file: File) {
	return new PickedBooking(
		readTicketFile(file, {
			image: encodeJpeg(file, {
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

// The file, else the booking text, the page was pasted.
export const pastedBookings = Stream.callback<ImportIntent>(queue => {
	function paste(event: ClipboardEvent) {
		const file = event.clipboardData?.files.item(0)
		const text = String.trim(event.clipboardData?.getData('text/plain') ?? '')
		if (Predicate.isNullish(file) && String.isEmpty(text)) return
		event.preventDefault()
		Queue.offerUnsafe(
			queue,
			Predicate.isNullish(file) ? ImportIntent.cases.Text.make({text}) : bookingFile(Option.some(offer(file)))
		)
	}
	return Effect.acquireRelease(
		Effect.sync(() => document.addEventListener('paste', paste)),
		() => Effect.sync(() => document.removeEventListener('paste', paste))
	)
})

// The text or file dropped on the page, as what to add.
export function droppedBookings(options: {available: boolean}) {
	return Stream.map(dropTarget('Drop an image or PDF to add a booking', colors.accent.trips, options), input => {
		if (Predicate.isString(input)) return ImportIntent.cases.Text.make({text: input})
		return bookingFile(Option.some(offer(input)))
	})
}

// The sheet a pasted or dropped booking opens while it is read, where a failed one is tried again.
export function bookingSheet(h: WebHost, screen: TripsScreen) {
	return {
		actions: [
			screen
				.cancel(h.button.class('split-button').attr('type', 'button').disabled(screen.pending), 'click')
				.children('Cancel'),
			h.button
				.class('split-button')
				.attrs({'data-prominent': '', form: BOOKING, type: 'submit'})
				.style({'--split-hue': 'var(--design-accent-trips)'})
				.disabled(screen.submitDisabled)
				.children(importButton({retry: screen.retryImport}, screen.pending ? 'Adding…' : 'Add booking'))
		],
		body: screen
			.submit(h.form, 'submit')
			.attr('id', BOOKING)
			.class('split-form')
			.children(
				h.p.class('split-caption').children(bookingInstructions),
				...Option.toArray(Option.map(screen.error, text => h.p.attr('role', 'alert').children(text))),
				screen.pasteRefused &&
					h.p.attr('role', 'alert').children('A booking was already being added. Paste it again once it finishes.')
			),
		dismiss: screen.cancel,
		dismissible: !screen.pending,
		label: 'Add booking',
		open: screen.pasteOpen
	} satisfies Sheet<never>
}
