import {Effect, Layer, Option, Predicate, Queue, Schema, Stream, String} from 'effect'
import type {Cause} from 'effect'

import {FetchHttpClient, HttpBody, HttpClientRequest} from 'effect/http'
import type {HttpClient, HttpClientError} from 'effect/http'
import {Router} from 'effect/ui'

import {colors} from '@deslop/components/styles'
import {dropTarget, editsText} from '@deslop/components/web/drop'
import {mountPage, mountWeb} from '@deslop/components/web/page'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {encodeJpeg} from '@deslop/runtime/web/image'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {StashApp} from '#app'
import {Device, StashRoute, layerStash} from '#reads'

import {Stash} from '#home/web.ts'
import {NotesError, NoteId} from '#notes/contract.ts'
import {CaptureInput, Clipboard, copiedLink} from '#notes/shared.ts'

const IMAGE_READ_MESSAGE = 'The photo could not be read.'

function imageReadError(cause: Option.Option<unknown>) {
	return NotesError.make({cause, message: IMAGE_READ_MESSAGE, reason: Option.none()})
}

const readImage = Effect.fnUntraced(function* (image: Blob) {
	const jpeg = yield* encodeJpeg(image, {
		canvasError: () => imageReadError(Option.none()),
		// The share extension sends photos no larger than this, and a larger canvas only costs memory.
		maxEdge: 4096,
		quality: 0.9,
		readError: imageReadError
	})
	if (jpeg.size > 20_000_000) {
		return yield* NotesError.make({
			cause: Option.none(),
			message: 'The photo is larger than 20 MB.',
			reason: Option.none()
		})
	}
	return Clipboard.cases.Photo.make({jpeg})
})

function unconfirmedPhoto(cause: HttpClientError.HttpClientError | Cause.TimeoutError) {
	return NotesError.make({
		cause: Option.some(cause),
		message: 'Stash did not confirm the photo was saved.',
		reason: Option.none()
	})
}

const savePhoto = Effect.fnUntraced(
	function* (id: NoteId, jpeg: Blob) {
		const answer = yield* fetchDecoded(
			HttpClientRequest.post(`/api/files/${id}`, {
				body: HttpBody.raw(jpeg, {contentLength: jpeg.size, contentType: 'image/jpeg'})
			}),
			response =>
				response.status < 300
					? Effect.succeed({id: Schema.decodeUnknownOption(NoteId)(response.headers['x-stash-id']), reason: ''})
					: Effect.map(response.text, reason => ({id: Option.none<NoteId>(), reason})),
			'60 seconds'
		)
		if (Option.isSome(answer.id)) return answer.id.value
		return yield* NotesError.make({
			cause: Option.none(),
			message: String.isEmpty(answer.reason) ? 'The photo could not be saved.' : answer.reason,
			reason: Option.none()
		})
	},
	effect => Effect.catchTags(effect, {HttpClientError: unconfirmedPhoto, TimeoutError: unconfirmedPhoto})
)

// A dropped link is read as a link, anything else as an image.
function dropped(input: string | Blob) {
	if (Predicate.isString(input)) {
		return new CaptureInput(Effect.map(copiedLink(input), text => Clipboard.cases.Link.make({text})))
	}
	return new CaptureInput(readImage(input))
}

const pastes = Stream.callback<File | string>(queue => {
	function paste(event: ClipboardEvent) {
		if (
			event.defaultPrevented ||
			editsText(event.target) ||
			event.clipboardData === null ||
			event.clipboardData.files.length > 1
		) {
			return
		}
		const file = event.clipboardData.files.item(0)
		const text = String.trim(event.clipboardData.getData('text/plain'))
		if (
			file === null ? Option.isNone(String.match(text, /^https?:\/\/\S+$/iu)) : !String.startsWith(file.type, 'image/')
		) {
			return
		}
		event.preventDefault()
		Queue.offerUnsafe(queue, file ?? text)
	}
	return Effect.acquireRelease(
		Effect.sync(() => document.addEventListener('paste', paste)),
		() => Effect.sync(() => document.removeEventListener('paste', paste))
	)
})

// The page reads drops, opens posts in a new tab, and has no share extension whose saves it hands over.
const layerDevice = Layer.provide(
	Layer.effect(
		Device,
		Effect.map(Effect.context<HttpClient.HttpClient>(), client => ({
			activation: Stream.never,
			discardShare: () => Effect.void,
			drop: Option.some((available: boolean) =>
				dropTarget('Drop a link or image to save', colors.accent.stash, {available}).pipe(
					Stream.merge(available ? pastes : Stream.empty),
					Stream.map(dropped)
				)
			),
			openLink: (url: string) =>
				Effect.sync(() => {
					open(url, '_blank', 'noreferrer')
				}),
			savePhoto: Option.some((id: NoteId, jpeg: Blob) => Effect.provideContext(savePhoto(id, jpeg), client)),
			settleShares: Effect.succeed([]),
			// The browser sends the session with every picture it draws.
			thumbnail: Option.none()
		}))
	),
	FetchHttpClient.layer
)

// Text fields, system shortcuts and open sheets keep their own keyboard behaviour.
function shortcuts(event: KeyboardEvent) {
	if (
		event.defaultPrevented ||
		event.isComposing ||
		event.metaKey ||
		event.ctrlKey ||
		event.altKey ||
		editsText(event.target)
	) {
		return
	}
	if (event.key !== '/' && event.key !== 'Escape') return
	if (document.querySelector('dialog[open], :popover-open') !== null) return
	const target = document.querySelector(event.key === '/' ? '.stash-search' : '[data-stash] .split-back')
	if (!(target instanceof HTMLElement) || !target.checkVisibility()) return
	event.preventDefault()
	if (event.key === '/') target.focus()
	else target.click()
}
const keyboard = Layer.effectDiscard(
	Effect.acquireRelease(
		Effect.sync(() => document.addEventListener('keydown', shortcuts)),
		() => Effect.sync(() => document.removeEventListener('keydown', shortcuts))
	)
)
mountPage(StashRoute, root =>
	Layer.provide(
		mountWeb(elements => StashApp(elements, (h, screen) => Stash(h, screen, dropped)), Router.props(StashRoute), root),
		Layer.provideMerge(
			layerStash,
			Layer.mergeAll(
				keyboard,
				layerDevice,
				layerWebShell('stash', {signIn: 'manual', snapshots: ['/', '/tags/', '/saves/']})
			)
		)
	)
)
