import {Array, Effect, Layer, Option, Predicate, Stream, String, pipe} from 'effect'

import {Base64} from 'effect/encoding'
import {FetchHttpClient, HttpBody, HttpClient} from 'effect/http'
import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {colors} from '@deslop/components/styles'
import {dropTarget} from '@deslop/components/web/drop'
import {mountPage} from '@deslop/components/web/page'
import {encodeJpeg} from '@deslop/runtime/web/image'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {StashApp} from '#app'
import {Device, StashRoute, layerStash} from '#reads'

import {HomePage} from '#home/web.ts'
import {NotesError} from '#notes/contract.ts'
import type {NoteId} from '#notes/contract.ts'
import {CaptureInput, Clipboard, atDevice, copiedLink} from '#notes/shared.ts'
import {TagScreen} from '#rules/web.ts'

const IMAGE_READ_MESSAGE = 'The copied image could not be read.'

const App = StashApp(Html.vocabulary, (h, screen) =>
	Option.match(screen.tag, {onNone: () => HomePage(h, screen), onSome: page => TagScreen(h, screen, page)})
)

function imageReadError(cause: Option.Option<unknown>) {
	return NotesError.make({cause, message: IMAGE_READ_MESSAGE, reason: Option.none()})
}

const readImage = Effect.fnUntraced(function* (image: Blob) {
	const jpeg = yield* encodeJpeg(image, {
		alpha: false,
		canvasError: () => imageReadError(Option.none()),
		quality: 0.9,
		readError: imageReadError
	})
	if (jpeg.size > 20_000_000) {
		return yield* NotesError.make({
			cause: Option.none(),
			message: 'The copied image is larger than 20 MB.',
			reason: Option.none()
		})
	}
	return Clipboard.cases.Photo.make({
		jpeg: Base64.encode(new Uint8Array(yield* atDevice(IMAGE_READ_MESSAGE, () => jpeg.arrayBuffer())))
	})
})

function captureLink(input: string) {
	return Effect.map(copiedLink(input), text => Clipboard.cases.Link.make({text}))
}

const paste = Effect.gen(function* () {
	const image = pipe(
		yield* atDevice('The clipboard could not be read.', () => navigator.clipboard.read()),
		Array.findFirst(item =>
			pipe(
				item.types,
				Array.findFirst(String.startsWith('image/')),
				Option.map(type => ({item, type}))
			)
		),
		Option.getOrUndefined
	)
	if (image !== undefined) {
		return yield* readImage(yield* atDevice(IMAGE_READ_MESSAGE, () => image.item.getType(image.type)))
	}
	return yield* captureLink(yield* atDevice('The copied link could not be read.', () => navigator.clipboard.readText()))
})

const savePhoto = Effect.fnUntraced(
	function* (id: NoteId, jpeg: string) {
		const bytes = yield* Effect.mapError(Effect.fromResult(Base64.decode(jpeg)), cause =>
			imageReadError(Option.some(cause))
		)
		const response = yield* HttpClient.post(`/api/files/${id}`, {body: HttpBody.uint8Array(bytes, 'image/jpeg')})
		if (response.status < 300) return
		const text = yield* response.text
		return yield* NotesError.make({
			cause: Option.none(),
			message: String.isEmpty(text) ? 'The copied image could not be saved.' : text,
			reason: Option.none()
		})
	},
	effect =>
		Effect.catchTag(effect, 'HttpClientError', cause =>
			NotesError.make({
				cause: Option.some(cause),
				message: 'Stash did not confirm the photo was saved.',
				reason: Option.none()
			})
		)
)

// The page reads the clipboard and drops, opens posts in a new tab, and has no share extension whose saves it hands over.
const layerDevice = Layer.provide(
	Layer.effect(
		Device,
		Effect.map(HttpClient.HttpClient, client => ({
			activation: Stream.never,
			clipboard: Option.none(),
			drop: Option.some((available: boolean) =>
				Stream.map(dropTarget('Drop a link or image to save', colors.accent.stash, {available}), input => {
					if (Predicate.isString(input)) return new CaptureInput(captureLink(input))
					return new CaptureInput(readImage(input))
				})
			),
			openLink: (url: string) =>
				Effect.sync(() => {
					open(url, '_blank', 'noreferrer')
				}),
			paste,
			retryShare: () => Effect.void,
			savePhoto: (id: NoteId, jpeg: string) =>
				Effect.provideService(savePhoto(id, jpeg), HttpClient.HttpClient, client),
			saved: Effect.void,
			settleShares: Effect.succeed([])
		}))
	),
	FetchHttpClient.layer
)

mountPage(StashRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(StashRoute), root),
		Layer.provideMerge(
			layerStash,
			Layer.merge(layerDevice, layerWebShell('stash', {signIn: 'manual', snapshots: ['/']}))
		)
	)
)
