import {
	Array,
	Boolean,
	Effect,
	Equal,
	Function,
	Layer,
	Number,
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
import {Component, Mount, Router, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html, Markdown} from 'effect/ui/html'

import type {PaneLeaf} from '@deslop/components/model'
import {colors, hues} from '@deslop/components/styles'
import {ControlButton, Icon, ListDetail, Search, dropTarget, workbenchStyles, webStyle} from '@deslop/components/web'
import {ArticleActions, Picture, webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {encodeJpeg} from '@deslop/runtime/web/image'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {StashApp} from '#app'
import {Device, StashRoute, layerStash} from '#reads'
import {Workspace} from '#view'
import type {StashUi} from '#view'

import {parseBody} from '#markdown/screen.ts'
import {NotesError, PdfBytes} from '#notes/contract.ts'
import type {FileType, NoteId} from '#notes/contract.ts'
import {Clipboard, atDevice, copiedLink, isWebLink, offerCapture} from '#notes/shared.ts'
import {reportActions, noteCommands} from '#notes/view.ts'
import {sourcePicker, queueToolbar} from '#sources/view.ts'

const IMAGE_READ_MESSAGE = 'The copied image could not be read.'
const PDF_TYPE = 'application/pdf'
const PDF_READ_MESSAGE = 'The PDF could not be read.'

const components = webComponents<never>({hue: hues.stash})

const FocusDraft = Mount.make('FocusStashDraft', {}, (editor: HTMLTextAreaElement) =>
	Effect.sync(() => {
		editor.focus({preventScroll: true})
		return Component.noop
	})
)

const GalleryMessage = UiSchema.TaggedEnum({Next: {}, Previous: {}})

// A note's pictures, one at a time with their count and arrows; the picture opens at full size in its own tab.
const Gallery = Html.component({
	message: GalleryMessage,
	model: Schema.Struct({index: Schema.Int}),
	name: 'ArticleGallery',
	props: Schema.Struct({paths: Schema.Array(Schema.String)})
}).make({
	init: () => ({index: 0}),
	update: {
		Next: $ => $.evolve({index: Number.min($.model.index + 1, $.props.paths.length - 1)}),
		Previous: $ => $.evolve({index: Number.max($.model.index - 1, 0)})
	},
	view: (h, model) => {
		const index = Number.min(model.index, h.props.paths.length - 1)
		const path = h.props.paths[index]
		const label = `Picture ${index + 1} of ${h.props.paths.length}`
		return h.div.children(
			h.props.paths.length > 1 &&
				h.div.class('design-article-meta').children(
					ControlButton(h, index === 0)
						.attr('aria-label', 'Previous picture')
						.on('click', GalleryMessage.Previous())
						.children('‹'),
					h.span.children(`${index + 1} / ${h.props.paths.length}`),
					ControlButton(h, index === h.props.paths.length - 1)
						.attr('aria-label', 'Next picture')
						.on('click', GalleryMessage.Next())
						.children('›')
				),
			path !== undefined &&
				h.a
					.attrs({'aria-label': `Open ${label}`, href: path, rel: 'noreferrer', target: '_blank'})
					.children(
						h.div
							.class('design-article-gallery design-article-clipping')
							.children(h.div.children(Picture(h, {key: path, props: {label, path}})))
					)
		)
	}
})

const drawing: StashUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...components,
	article: (h, note, body, clipping) =>
		h.article
			.class('design-article-column')
			.children(clipping, drawing.meta(h, note), h.h1.class('design-detail-title').children(note.title), body),
	body: (h, _screen, raw) =>
		Result.match(parseBody(raw), {
			onFailure: () => h.p.class('design-article-plaintext').children(raw),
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
				}).class('design-article-prose')
		}),
	denied: h => h.p.style(webStyle(workbenchStyles.line)).children('Access denied'),
	listBar: sourcePicker,
	loadingNote: h =>
		h.div
			.class('design-article-body-skeleton')
			.attrs({'aria-label': 'Loading note', role: 'status'})
			.children(h.div, h.div, h.div, h.div),
	meta: (h, note) =>
		h.div.class('design-article-meta').children(h.span.children(note.source, h.time.children(note.saved))),
	noMatch: (h, screen) =>
		h.div
			.class('design-directory-empty')
			.children(
				h.p.attr('role', 'status').children('No notes match'),
				components.button(h, {label: 'Clear filter', press: screen.clearFilters})
			),
	noteStatus: (h, text, failed) =>
		h.p
			.class('design-article-status')
			.attr('role', 'status')
			.children(failed && h.span.class('design-article-error-dot'), text),
	pictures: (h, note) => Gallery(h, {key: note.id, props: {paths: note.pictures}}),
	retry: (h, screen, text) =>
		h.p
			.class('design-article-status')
			.children(
				h.span.class('design-article-error-dot'),
				text,
				components.button(h, {label: 'Retry', press: screen.retry})
			),
	sheet: (h, screen) => ({
		body: screen
			.draftInput(h.textarea.class('design-field'), 'input')
			.attrs({'aria-label': 'Write a note', maxlength: '20000', placeholder: 'Write a note', rows: '8'})
			.onMount(FocusDraft({}))
			.value(screen.draft),
		toolbar: {actions: screen.composeActions, choose: screen.choose}
	}),
	stage: (h, screen, options, notice) =>
		h.div.class('design-stash-workspace').children(
			ListDetail<never, never>(h, {
				backInWorkspaceBar: 'compact',
				defaultId: options.defaultId,
				detail: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(options.detail), note => ({
						...note,
						commands: noteCommands(screen),
						heading: undefined,
						toolbar: undefined
					}))
				),
				detailFooter: Boolean.match(screen.composing || screen.detail === undefined || screen.detail.denied, {
					onFalse: () => ArticleActions(h, screen.detailActions, screen.choose),
					onTrue: Function.constUndefined
				}),
				list: {...options.list, bottom: undefined, toolbar: queueToolbar(screen)},
				listActionIcons: true,
				listFooter: h.div
					.class('design-directory-foot')
					.children(
						options.list.bottom,
						Option.getOrUndefined(Option.map(Option.fromUndefinedOr(options.search), search => Search(h, search)))
					),
				selection: options.selection,
				sheet: options.sheet,
				stale: screen.savedQueue || screen.stale || screen.detail?.retry === SAVED_VIEW,
				workspaceBar: 'always'
			}),
			notice,
			Boolean.match(screen.report === undefined, {
				onFalse: () =>
					h.div
						.class('design-article-report')
						.attr('role', 'alert')
						.children(h.p.children(screen.report), reportActions(h, screen, components)),
				onTrue: Function.constUndefined
			})
		),
	summary: (h, text) => h.p.class('design-article-summary').children(text),
	tags: (h, screen, tags) =>
		h.div
			.class('design-article-tags design-reader-tags')
			.attr('aria-label', 'Note tags')
			.children(
				Array.map(tags, tag =>
					screen
						.filter(h.button, 'click', tag)
						.key(tag)
						.attrs({'aria-pressed': `${screen.tag === tag}`, type: 'button'})
						.children(tag)
				)
			),
	thumbnail: (h, path) =>
		Boolean.match(path === undefined, {
			onFalse: () => h.img.class('design-article-thumb').attrs({alt: '', loading: 'lazy', src: path}),
			onTrue: () =>
				h.span
					.class('design-article-thumb design-note-thumb')
					.attr('aria-hidden', 'true')
					.children(Icon(h, 'doc.text', 15))
		})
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
