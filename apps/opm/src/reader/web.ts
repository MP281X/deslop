import {Array, Boolean, Effect, Exit, Function, Option, Predicate, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {WatchLayout} from '@deslop/components/web'

import type {OpmScreen} from '#app'

import {pageAspect, pageImage} from '#downloads/screen.ts'
import {imaged, readerSized} from '#navigation/screen.ts'
import {spreadFrame} from '#reader/screen.ts'

type ImageEvent = typeof ImageEvent.Type
const ImageEvent = Schema.Literals(['load', 'error'])

export function mountedImage(node: unknown) {
	if (!(node instanceof HTMLImageElement)) throw new TypeError('An image mount needs an image element')
	return node
}

function imageEvents(image: HTMLImageElement, type: ImageEvent) {
	return Stream.fromEventListener<Event>(
		{
			addEventListener(event, listener, options) {
				image.addEventListener(event, listener, options)
				// Check after subscribing: a cached response may have already finished before mount.
				if (image.complete && (image.naturalWidth === 0) === (event === 'error')) listener(new Event(event))
			},
			removeEventListener: image.removeEventListener.bind(image)
		},
		type
	)
}

// An image's shape once it loads, or none when it failed; a failed one drops its source.
export function loadedImage(image: HTMLImageElement) {
	return Effect.acquireUseRelease(
		Effect.succeed(image),
		node =>
			pipe(
				imageEvents(node, 'load'),
				Stream.merge(imageEvents(node, 'error')),
				Stream.map(() => pageAspect(node.naturalWidth, node.naturalHeight)),
				pageImage
			),
		(node, exit) =>
			Effect.sync(() => {
				if (!node.complete || (Exit.isSuccess(exit) && exit.value <= 0)) node.removeAttribute('src')
			})
	)
}

const PageShape = Mount.makeStream('Opm/PageShape', {args: {}}, (node: unknown) =>
	Stream.fromEffect(loadedImage(mountedImage(node)))
)

// The chapter's pages one at a time, or two side by side as a book, with the keys and swipes that turn them.
export function WebReader<M>(h: Html.H<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const tracks = Option.map(Option.fromUndefinedOr(spreadFrame(screen.pages, screen.readerSize)), frame => {
		const width = frame.left.width + frame.right.width
		const available = `min(calc(100% - var(--reader-seam)), ${width}px)`
		return `calc(${available} * ${frame.left.width / width}) calc(${available} * ${frame.right.width / width})`
	})
	const pointer = screen.pointer(screen.pointer(screen.pointer(h.div, 'pointerdown'), 'pointerup'), 'pointercancel')
	return screen
		.watch(
			screen.choose(pointer, 'keydown', event => {
				if (!Predicate.hasProperty(event, 'key')) return undefined
				if (event.key === 'ArrowLeft') return 'next-page'
				if (event.key === 'ArrowRight') return 'previous-page'
				return undefined
			}),
			Mount.map(WatchLayout({}), readerSized)
		)
		.key(reader.id)
		.class('design-book-reader-reader design-detail')
		.attrs({'aria-keyshortcuts': 'ArrowLeft ArrowRight', 'aria-label': reader.title, tabindex: '0'})
		.children(
			!reader.ready &&
				Boolean.match(reader.waiting, {
					onFalse: () => h.p.attr('role', 'status').children('Chapter unavailable'),
					onTrue: () =>
						h.div
							.class('design-book-reader-page-placeholder')
							.attrs({'aria-busy': 'true', role: 'status'})
							.children(h.p.class('design-muted').children('Loading chapter'))
				}),
			h.div
				.class('design-book-reader-paper')
				.style({'--spread-columns': Option.getOrUndefined(tracks)})
				.children(
					Array.map(screen.pages, page =>
						h.div
							.key(`${page.index}`)
							.class('design-book-reader-leaf')
							.attrs({
								'data-side': page.side,
								hidden: Boolean.match(page.visible, {onFalse: Function.constant(''), onTrue: Function.constUndefined})
							})
							.children(
								Boolean.match(page.failed, {
									onFalse: () =>
										screen
											.watch(
												h.img,
												Mount.map(PageShape({}), aspect => imaged(page.index, page.src, aspect))
											)
											.key(page.src)
											.attrs({
												alt: `Page ${page.index + 1}`,
												draggable: 'false',
												referrerpolicy: 'no-referrer',
												src: page.src
											}),
									onTrue: () =>
										h.div.children(
											h.p.class('design-muted').children(`Page ${page.index + 1} unavailable`),
											screen
												.retryPage(h.button, 'click', page.src)
												.class('design-control design-book-reader-retry-page')
												.attr('type', 'button')
												.on('pointerdown', Function.constUndefined)
												.children('Retry')
										)
								})
							)
					)
				)
		)
}
