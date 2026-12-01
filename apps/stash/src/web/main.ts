import './stash.css'

import {Router, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html, Markdown} from '@effect/ui/html'

import {
	Array,
	Boolean,
	Effect,
	Function,
	Layer,
	Option,
	Predicate,
	Queue,
	Result,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import {Base64} from 'effect/encoding'
import {FetchHttpClient, HttpBody, HttpClient} from 'effect/http'

import type {PaneLeaf} from '@deslop/components/model'
import {colors, hues} from '@deslop/components/styles'
import {ListDetail, dropTarget, styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {encodeJpeg} from '@deslop/runtime/web/image'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {StashApp} from '#app'
import type {Reader, StashScreen} from '#app'
import {Device, StashRoute, layerStash} from '#reads'
import {Workspace} from '#view'
import type {StashUi} from '#view'

import {NotesError, PdfBytes} from '#notes/contract.ts'
import type {FileType, NoteId, TagName} from '#notes/contract.ts'
import {parseBody} from '#notes/screen.ts'
import {Clipboard, atDevice, copiedLink, isWebLink, offerCapture} from '#notes/shared.ts'
import {reportActions} from '#notes/view.ts'

const IMAGE_READ_MESSAGE = 'The copied image could not be read.'
const PDF_TYPE = 'application/pdf'
const PDF_READ_MESSAGE = 'The PDF could not be read.'

const components = webComponents<never>({hue: hues.stash})

function TagButton<M>(h: Html.H<M>, screen: StashScreen, tag: TagName, count?: number) {
	return screen
		.filter(h.button, 'click', tag)
		.key(tag)
		.attr('type', 'button')
		.attr('aria-pressed', `${screen.tag === tag}`)
		.children(tag, count !== undefined && h.small.children(`${count}`))
}

function report(h: Html.H<never>, screen: StashScreen) {
	if (screen.report === undefined) return undefined
	return h.div
		.class('stash-report')
		.attr('role', 'alert')
		.style({
			boxSizing: 'border-box',
			marginBottom: '16px',
			maxHeight: '40dvh',
			overflowWrap: 'anywhere',
			overflowY: 'auto',
			position: 'static',
			width: 'calc(100% - 32px)'
		})
		.children(h.p.children(screen.report), reportActions(h, screen, components))
}

function body<M>(h: Html.H<M>, raw: string) {
	return Result.match(parseBody(raw), {
		onFailure: () => h.p.class('stash-plaintext').children(raw),
		onSuccess: document =>
			Markdown.view(h, document, {
				views: {
					Heading: (node, _, content) => node.h2.children(content),
					Image: (node, image) => node.span.children(image.alt),
					Link: (node, link, content) => {
						if (!isWebLink(link.url)) return node.span.children(content)
						return node.a.attrs({href: link.url, rel: 'noreferrer', target: '_blank'}).children(content)
					}
				}
			}).class('stash-prose')
	})
}

const PictureMessage = UiSchema.TaggedEnum({Failed: {}, Retry: {}})

// A note's picture, which offers a retry when it cannot load: the attempt keys the image, so a retry asks again.
const Picture = Html.component({
	message: PictureMessage,
	model: Schema.Struct({attempt: Schema.Int, failed: Schema.Boolean}),
	name: 'StashPicture',
	props: Schema.Struct({label: Schema.String, path: Schema.String})
}).make({
	init: () => ({attempt: 0, failed: false}),
	update: {Failed: $ => $.evolve({failed: true}), Retry: $ => $.evolve({attempt: $.model.attempt + 1, failed: false})},
	view: (h, model) => {
		if (model.failed) {
			return h.button
				.attr('type', 'button')
				.style({...webStyle(styles.line), background: 'none', border: '0'})
				.on('click', PictureMessage.Retry())
				.children('Picture unavailable. Tap to retry.')
		}
		return h.img
			.key(`${model.attempt}`)
			.attrs({alt: h.props.label, loading: 'lazy', src: h.props.path})
			.on('error', PictureMessage.Failed())
	}
})

const logos = {
	tiktok: new URL('./assets/tiktok.svg', import.meta.url).href,
	youtube: new URL('./assets/youtube.svg', import.meta.url).href
}

function sourceIcon<M>(h: Html.H<M>, note: Reader) {
	if (note.kind === 'file' || note.kind === 'note' || note.kind === 'web') return undefined
	if (note.kind === 'x') return h.span.class('stash-source-logo stash-x-logo').attr('aria-hidden', 'true')
	return h.img.class('stash-source-logo').attrs({alt: '', src: logos[note.kind]})
}

function Skeleton<M>(h: Html.H<M>) {
	return h.div
		.class('stash-body-skeleton')
		.attrs({'aria-label': 'Loading note', role: 'status'})
		.children(h.div, h.div, h.div, h.div)
}

function status<M>(h: Html.H<M>, text: string, failed: boolean) {
	return h.p
		.class('stash-status')
		.attr('role', 'status')
		.children(failed && h.span.class('stash-error-dot'), text)
}

const drawing: StashUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...components,
	body: (h, _screen, raw) => body(h, raw),
	denied: h => h.p.style(webStyle(styles.line)).children('Access denied'),
	header: (h, screen) =>
		h.div.key('tags').children(
			Array.isReadonlyArrayNonEmpty(screen.tags) &&
				h.div
					.class('stash-tags stash-queue-tags')
					.attr('aria-label', 'Filter by tag')
					.children(
						screen
							.filter(h.button, 'click', undefined)
							.attr('type', 'button')
							.attr('aria-pressed', `${screen.tag === undefined}`)
							.children('All'),
						Array.map(screen.tags, entry => TagButton(h, screen, entry.tag))
					)
		),
	list: (h, _screen, rows, note) => h.div.key('notes').children(rows, note),
	listBar: Function.constUndefined,
	loadingNote: Skeleton,
	meta: (h, note) =>
		h.div
			.class('stash-meta')
			.children(
				h.span.style({minWidth: '0', overflowWrap: 'anywhere'}).children(sourceIcon(h, note), note.source),
				h.time.style({flexShrink: '0', whiteSpace: 'nowrap'}).children(note.saved)
			),
	noteStatus: status,
	pictures: (h, note) =>
		h.div
			.class('stash-gallery')
			.attr('aria-label', 'Note pictures')
			.children(
				Array.map(note.pictures, (path, index) =>
					h.div
						.key(path)
						.children(Picture(h, {key: path, props: {label: `Picture ${index + 1} of ${note.pictures.length}`, path}}))
				)
			),
	retry: (h, screen, text) =>
		h.p
			.class('stash-status')
			.children(h.span.class('stash-error-dot'), text, components.button(h, {label: 'Retry', press: screen.retry})),
	sheet: (h, screen) => ({
		body: screen
			.draftInput(h.textarea, 'input')
			.class('stash-draft')
			.attrs({'aria-label': 'Write a note', autofocus: '', maxlength: '20000', placeholder: 'Write a note'})
			.value(screen.draft)
	}),
	stage: (h, screen, options, notice) =>
		h.div
			.class('stash-workspace')
			.style({display: 'grid', gridTemplateRows: 'minmax(0, 1fr) auto'})
			.children(
				ListDetail<never, never>(h, {
					...options,
					sheet: pipe(
						Option.fromUndefinedOr(options.sheet),
						Option.map(sheet => ({
							...sheet,
							actions: sheet.actions ?? [
								components.button(h, {label: 'Cancel', press: screen.dismiss}),
								components.button(h, {disabled: screen.saveDisabled, label: screen.saveLabel, press: screen.save})
							]
						})),
						Option.getOrUndefined
					)
				}),
				notice,
				report(h, screen)
			),
	summary: (h, text) => h.p.class('stash-summary').children(text),
	tags: (h, screen, tags) =>
		h.div
			.class('stash-tags')
			.attr('aria-label', 'Note tags')
			.children(Array.map(tags, entry => TagButton(h, screen, entry.tag, entry.count))),
	thumbnail: (h, path) => h.img.class('stash-thumb').attrs({alt: '', loading: 'lazy', src: path})
}

const App = StashApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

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
	if (String.startsWith('image/')(file.type)) return yield* readImage(file)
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
				Option.orElse(() => Option.liftPredicate(PDF_TYPE, type => Array.contains(item.types, type))),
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

function drop(available: boolean) {
	const drops = dropTarget('Drop a link, image or PDF to save', colors.accent.stash, available)
	return pipe(
		available,
		Boolean.match({onFalse: () => drops, onTrue: () => Stream.merge(drops, pastedPdf)}),
		Stream.map(input => {
			if (Predicate.isString(input)) return offerCapture(captureLink(input))
			return offerCapture(captureFile(input))
		})
	)
}

function share(text: string) {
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
}

// The page reads the clipboard and shares through the browser, keeps the draft in its storage, and has no queued shares to hand over.
const layerDevice = Layer.provide(
	Layer.effect(
		Device,
		Effect.map(HttpClient.HttpClient, client => ({
			activation: Stream.never,
			drop,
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
			share,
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
