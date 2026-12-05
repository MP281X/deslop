import {Array, Boolean, Effect, Function, Option, Predicate, Queue, Schema, Stream, pipe} from 'effect'

import {HtmlFiles} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import type {SheetOptions} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'
import {dropTarget, webStyle, workbenchStyles} from '@deslop/components/web'
import {encodeJpeg} from '@deslop/runtime/web/image'

import type {TripsScreen} from '#app'

import {FlightsError, bookingInstructions, readTicketFile} from '#flights/contract.ts'
import {ImportIntent, bookingFile, importButton, offerTicket} from '#flights/screen.ts'
import type {WebHost, WebLeaf} from '#itinerary/web.ts'

const present = Boolean.match({onFalse: Function.constUndefined, onTrue: Function.constant('')})

function control(h: WebHost, disabled: boolean) {
	return Button(h, {props: {disabled}})
		.class('design-control design-boarding-pass-control')
		.style(webStyle(workbenchStyles.control))
}

function imageReadError(cause?: unknown) {
	return FlightsError.make({cause, message: 'The booking image could not be read.'})
}

function offer(file: File) {
	return offerTicket(
		readTicketFile(file, {
			image: pipe(
				encodeJpeg(file, {
					alpha: true,
					canvasError: () => FlightsError.make({message: 'The image canvas is not available.'}),
					maxEdge: 1800,
					quality: 0.88,
					readError: imageReadError
				}),
				Effect.flatMap(HtmlFiles.readAsBytes),
				Effect.mapError(imageReadError)
			),
			imageError: 'The booking image is too large.',
			pdf: Effect.mapError(HtmlFiles.readAsBytes(file), cause =>
				FlightsError.make({cause, message: 'The booking PDF could not be read.'})
			)
		})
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
export function droppedBookings(available: boolean) {
	return Stream.map(dropTarget('Drop an image or PDF to add a booking', colors.accent.trips, available), input => {
		if (Predicate.isString(input)) return ImportIntent.cases.Text.make({text: input})
		return bookingFile(offer(input))
	})
}

// The sheet that takes a booking: pasted text, or an image or PDF chosen.
export function bookingSheet(h: WebHost, screen: TripsScreen): SheetOptions<WebLeaf> {
	const choose = screen.choose(h.input, 'change', (payload: unknown) =>
		pipe(
			Schema.decodeUnknownOption(FileSelection)(payload),
			Option.flatMap(input => Array.head(input.files)),
			Option.map(offer)
		)
	)
	return {
		actions: [
			screen.cancel(control(h, screen.pending), 'click').attr('type', 'button').children('Cancel'),
			screen
				.submit(control(h, screen.submitDisabled), 'click')
				.attr('type', 'button')
				.children(
					importButton(
						screen.retryImport,
						Boolean.match(screen.pending, {
							onFalse: Function.constant('Add booking'),
							onTrue: Function.constant('Adding…')
						})
					)
				)
		],
		body: [
			h.p.style(webStyle(workbenchStyles.body)).children(bookingInstructions),
			screen
				.text(h.textarea, 'input')
				.attrs({
					'aria-label': 'Paste booking text',
					disabled: present(screen.pending),
					placeholder: 'Paste booking text'
				})
				.value(screen.pastedText),
			screen.error !== undefined && h.p.attr('role', 'alert').children(screen.error),
			screen.pasteRefused &&
				h.p
					.attr('role', 'alert')
					.children('A booking was already being added. Paste this file again once it finishes.'),
			h.label
				.class('design-boarding-pass-file-control')
				.style(webStyle(workbenchStyles.control))
				.children(
					'Choose an image or PDF',
					choose
						.attrs({
							accept: 'image/*,application/pdf',
							'aria-label': 'Choose an image or PDF',
							disabled: present(screen.pending),
							type: 'file'
						})
						.value('')
				)
		],
		dismiss: screen.cancel,
		label: 'Add booking',
		open: screen.pasteOpen,
		pending: screen.pending
	} satisfies SheetOptions<WebLeaf>
}
