import {Array, Boolean, Effect, Equal, Function, Layer, Option, Predicate, Queue, Stream, String, pipe} from 'effect'

import {Base64} from 'effect/encoding'
import {FetchHttpClient, HttpBody, HttpClient} from 'effect/http'
import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {colors} from '@deslop/components/styles'
import {dropTarget} from '@deslop/components/web'
import {mountPage} from '@deslop/components/web/page'
import {encodeJpeg} from '@deslop/runtime/web/image'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {StashApp} from '#app'
import {Device, StashRoute, layerStash} from '#reads'

import {StashPage} from '#listing/web.ts'
import {NotesError, PdfBytes} from '#notes/contract.ts'
import type {FileType, NoteId} from '#notes/contract.ts'
import {Clipboard, atDevice, copiedLink, offerCapture} from '#notes/shared.ts'

const IMAGE_READ_MESSAGE = 'The copied image could not be read.'
const PDF_TYPE = 'application/pdf'
const PDF_READ_MESSAGE = 'The PDF could not be read.'

const App = StashApp(Html.vocabulary, StashPage)

function imageReadError(cause?: unknown) {
	return NotesError.make({cause, message: IMAGE_READ_MESSAGE})
}

const readImage = Effect.fnUntraced(function* (image: Blob) {
	const jpegImage = yield* encodeJpeg(image, {
		alpha: false,
		canvasError: imageReadError,
		quality: 0.9,
		readError: imageReadError
	})
	if (jpegImage.size > 20_000_000) {
		return yield* NotesError.make({message: 'The copied image is larger than 20 MB.'})
	}
	return Clipboard.cases.Photo.make({
		jpeg: Base64.encode(new Uint8Array(yield* atDevice(IMAGE_READ_MESSAGE, () => jpegImage.arrayBuffer())))
	})
})

function captureLink(input: string) {
	return Effect.map(copiedLink(input), text => Clipboard.cases.Link.make({text}))
}

const captureFile = Effect.fnUntraced(function* (file: Blob) {
	if (String.startsWith(file.type, 'image/')) return yield* readImage(file)
	if (file.type !== PDF_TYPE) return yield* NotesError.make({message: 'Choose an image or PDF.'})
	if (file.size === 0) return yield* NotesError.make({message: PDF_READ_MESSAGE})
	if (file.size > PdfBytes) return yield* NotesError.make({message: 'The PDF is larger than 20 MB.'})
	return Clipboard.cases.Pdf.make({bytes: new Uint8Array(yield* atDevice(PDF_READ_MESSAGE, () => file.arrayBuffer()))})
})

const saveFile = Effect.fnUntraced(
	function* (id: NoteId, bytes: Uint8Array, type: FileType) {
		const response = yield* HttpClient.post(`/api/files/${id}`, {body: HttpBody.uint8Array(bytes, type)})
		if (response.status < 300) return
		return yield* NotesError.make({
			message:
				(yield* response.text) ||
				Boolean.match(type === PDF_TYPE, {
					onFalse: Function.constant('The copied image could not be saved.'),
					onTrue: Function.constant('The PDF could not be saved.')
				})
		})
	},
	(effect, _id, _bytes, type) =>
		Effect.catchTag(effect, 'HttpClientError', cause =>
			NotesError.make({
				cause,
				message: Boolean.match(type === PDF_TYPE, {
					onFalse: Function.constant('Stash did not confirm the photo was saved.'),
					onTrue: Function.constant('Stash did not confirm the PDF was saved.')
				})
			})
		)
)

const paste = Effect.gen(function* () {
	const file = pipe(
		yield* atDevice('The clipboard could not be read.', () => navigator.clipboard.read()),
		Array.findFirst(item =>
			pipe(
				item.types,
				Array.findFirst(String.startsWith('image/')),
				Option.orElse(() => Array.findFirst(item.types, Equal.equals(PDF_TYPE))),
				Option.map(type => ({item, type}))
			)
		),
		Option.getOrUndefined
	)
	if (file !== undefined) {
		return yield* captureFile(
			yield* atDevice(
				Boolean.match(file.type === PDF_TYPE, {
					onFalse: Function.constant(IMAGE_READ_MESSAGE),
					onTrue: Function.constant(PDF_READ_MESSAGE)
				}),
				() => file.item.getType(file.type)
			)
		)
	}
	return yield* captureLink(yield* atDevice('The copied link could not be read.', () => navigator.clipboard.readText()))
})

// A system Paste event can expose a file even if the async clipboard omits that type.
const pastedPdf = Stream.callback<File>(queue => {
	function pasted(event: ClipboardEvent) {
		const file = event.clipboardData?.files.item(0)
		if (Predicate.isNullish(file) || file.type !== PDF_TYPE) return
		event.preventDefault()
		Queue.offerUnsafe(queue, file)
	}
	return Effect.acquireRelease(
		Effect.sync(() => document.addEventListener('paste', pasted)),
		() => Effect.sync(() => document.removeEventListener('paste', pasted))
	)
})

// The page reads the clipboard and shares through the browser, keeps the draft in its storage, and has no queued shares to hand over.
const layerDevice = Layer.provide(
	Layer.effect(
		Device,
		Effect.map(HttpClient.HttpClient, client => ({
			activation: Stream.never,
			drop: (available: boolean) => {
				const drops = dropTarget('Drop a link, image or PDF to save', colors.accent.stash, available)
				return pipe(
					available,
					Boolean.match({onFalse: () => drops, onTrue: () => Stream.merge(drops, pastedPdf)}),
					Stream.map(input => {
						if (Predicate.isString(input)) return offerCapture(captureLink(input))
						return offerCapture(captureFile(input))
					})
				)
			},
			narrow: () => matchMedia('(width < 640px), (640px <= width < 800px) and (height < 600px)').matches,
			openLink: (url: string) =>
				Effect.sync(() => {
					open(url, '_blank', 'noreferrer')
				}),
			paste,
			readDraft: () => localStorage.getItem('stash.draft') ?? '',
			savePdf: Effect.fnUntraced(function* (id, bytes) {
				return yield* Effect.provideService(saveFile(id, bytes, PDF_TYPE), HttpClient.HttpClient, client)
			}),
			savePhoto: Effect.fnUntraced(function* (id, jpeg) {
				return yield* Effect.provideService(
					saveFile(id, yield* Effect.mapError(Effect.fromResult(Base64.decode(jpeg)), imageReadError), 'image/jpeg'),
					HttpClient.HttpClient,
					client
				)
			}),
			settleShares: Effect.succeed([]),
			share: (text: string) => {
				if (Predicate.hasProperty(navigator, 'share')) {
					return Effect.catchIf(
						Effect.tryPromise({
							catch: cause => NotesError.make({cause, message: 'The share sheet could not open.'}),
							try: () => navigator.share({text})
						}),
						error => error.cause instanceof DOMException && error.cause.name === 'AbortError',
						() => Effect.void
					)
				}
				return Effect.tryPromise({
					catch: cause => NotesError.make({cause, message: 'The note could not be copied.'}),
					try: () => navigator.clipboard.writeText(text)
				})
			},
			writeDraft: (text: string) => {
				localStorage.setItem('stash.draft', text)
			}
		}))
	),
	FetchHttpClient.layer
)

mountPage(StashRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(StashRoute), root),
		Layer.provideMerge(
			layerStash,
			Layer.merge(layerDevice, layerWebShell('stash', {autoSignIn: false, snapshots: ['/']}))
		)
	)
)
