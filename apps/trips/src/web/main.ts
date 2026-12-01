import './styles.css'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Button} from '@effect/ui-kit'
import {BrowserHost, Html, HtmlFiles} from '@effect/ui/html'

import {Array, Boolean, Effect, Function, Layer, Option, Predicate, Queue, Schema, Stream, pipe} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {colors, hues} from '@deslop/components/styles'
import {ListDetail, dropTarget, styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {encodeJpeg} from '@deslop/runtime/web/image'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {TripsApp} from '#app'
import {Handset, layerTrips} from '#reads'
import {Workspace, bookingAction, bookingSheet, routeMeasure} from '#view'
import type {TripsUi} from '#view'

import {FlightsError, bookingInstructions, readTicketFile} from '#flights/contract.ts'
import {ImportIntent, bookingFile, importButton, offerTicket} from '#flights/screen.ts'
import {TripsRoute} from '#itinerary/contract.ts'

type H = Html.H<never>
type Content = PaneLeaf<View.Input<never>>

const components = webComponents<never>({hue: hues.trips})

const present = Boolean.match({onFalse: Function.constUndefined, onTrue: Function.constant('')})

function control(h: H, disabled: boolean) {
	return Button(h, {props: {disabled}}).class('design-control trips-control').style(webStyle(styles.control))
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

function selectFile(payload: unknown) {
	return pipe(
		Schema.decodeUnknownOption(FileSelection)(payload),
		Option.flatMap(input => Array.head(input.files)),
		Option.map(offer)
	)
}

const clipboard = Stream.map(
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

function drop(available: boolean) {
	return Stream.map(dropTarget('Drop an image or PDF to add a booking', colors.accent.trips, available), input => {
		if (Predicate.isString(input)) return ImportIntent.cases.Text.make({text: input})
		return bookingFile(offer(input))
	})
}

function measureText(node: HTMLElement) {
	const canvas = node.ownerDocument.createElement('canvas').getContext('2d')
	if (canvas === null) return undefined
	const font = getComputedStyle(node).fontFamily
	return (text: string, size: number) => {
		canvas.font = `${size}px ${font}`
		return canvas.measureText(text).width
	}
}

function watchWidth(body: Element) {
	return pipe(
		Stream.callback<number>(out =>
			Effect.acquireRelease(
				Effect.sync(() => {
					const observer = new ResizeObserver(() => {
						Queue.offerUnsafe(out, body.getBoundingClientRect().width)
					})
					observer.observe(body)
					return observer
				}),
				observer => Effect.sync(() => observer.disconnect())
			)
		),
		Stream.filter(width => width > 0),
		Stream.changes
	)
}

const measureRoute = routeMeasure(node => {
	if (!(node instanceof HTMLElement)) return Option.none()
	const body: Element | null = node.lastElementChild
	const text = measureText(node)
	if (body === null || text === undefined) return Option.none()
	return Option.some({available: watchWidth(body), text})
})

function drawing(notice?: string) {
	return {
		...components,
		booking: (h, screen) => {
			const choose = screen.choose(h.input, 'change', selectFile)
			return bookingSheet<Content>(
				screen,
				[
					h.p.style(webStyle(styles.body)).children(bookingInstructions),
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
						.class('trips-file-control')
						.style(webStyle(styles.control))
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
				[
					screen.cancel(control(h, screen.pending), 'click').attr('type', 'button').children('Cancel'),
					screen
						.submit(control(h, screen.submitDisabled), 'click')
						.attr('type', 'button')
						.children(importButton(screen.retryImport, bookingAction(screen.pending)))
				]
			)
		},
		measureRoute,
		posture: (h, pass, half) => [
			...Option.toArray(Option.map(Option.fromUndefinedOr(half), step => h.div.class('trips-half').children(step))),
			h.div
				.class('trips-pass')
				.attr('data-half-step', present(half !== undefined))
				.children(pass)
		],
		stage: (h, options, report) => {
			const message = report ?? notice
			return h.div.style({height: '100%', overflowWrap: 'anywhere'}).children(
				ListDetail<never, never>(h, options),
				message !== undefined &&
					h.p
						.class('trips-report')
						.attr(
							'role',
							Boolean.match(report === undefined, {
								onFalse: Function.constant('alert'),
								onTrue: Function.constant('status')
							})
						)
						// Import receipts clear the 66 px dock and never take its pointer events.
						.style({bottom: 'calc(66px + env(safe-area-inset-bottom))', pointerEvents: 'none'})
						.children(message)
			)
		}
	} satisfies TripsUi<H, Content, View.Content<never>>
}

const App = TripsApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing(screen.importNotice)))

// The page opens a link by leaving for it and reads the pasted file itself.
const layerActions = Layer.succeed(Handset, {
	activation: Stream.empty,
	drop,
	notifications: Stream.empty,
	openUrl: url => Effect.sync(() => location.assign(url)),
	paste: clipboard,
	pick: Effect.succeedNone,
	push: Option.none(),
	reopenDefault: Effect.succeed(true)
})

mountPage(TripsRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(TripsRoute), root),
		Layer.provideMerge(
			layerTrips,
			Layer.merge(layerWebShell('trips', {autoSignIn: false, snapshots: ['/', '/day/', '/flight/']}), layerActions)
		)
	)
)
