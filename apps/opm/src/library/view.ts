import {Effect, Exit, HashSet, Schema, Stream, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'

import type {ChapterDrawing, ChapterPane} from '#view'

import type {ChapterKey} from '#chapters/contract.ts'
import {chapterRows} from '#chapters/view.ts'
import {pageAspect, pageImage} from '#downloads/screen.ts'
import {coverSettled, visibleCovers} from '#navigation/screen.ts'

type ImageEvent = typeof ImageEvent.Type
const ImageEvent = Schema.Literals(['load', 'error'])

function imageOf(node: unknown) {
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

function loadedImage(image: HTMLImageElement) {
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

export const PageShape = Mount.makeStream('Opm/PageShape', {args: {}}, (node: unknown) =>
	Stream.fromEffect(loadedImage(imageOf(node)))
)

const CoverShape = Mount.makeStream('Opm/CoverShape', {args: {}}, (node: unknown) => {
	const image = imageOf(node)
	return Stream.fromEffect(
		Effect.tap(loadedImage(image), aspect =>
			Effect.sync(() => {
				if (aspect <= 0) image.hidden = true
			})
		)
	)
})

export const chapterDrawing: ChapterDrawing<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.opm}),
	cover: (h, screen, row) => {
		const placeholder = h.span
			.class('design-book-reader-cover')
			.attrs({'aria-hidden': 'true', 'data-opm-cover': row.data.id})
		const src = row.cover
		if (src === undefined || !HashSet.has(screen.loadCovers, row.data.id)) return placeholder
		return placeholder.children(
			screen
				.watch(
					h.img,
					Mount.map(CoverShape({}), () => coverSettled(row.data.id, src))
				)
				.key(src)
				.attrs({alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src})
		)
	}
}

export function Chapters(
	h: Html.H<never>,
	library: ChapterPane,
	position: (args: {id: string}) => Mount.Issued<readonly ChapterKey[]>
) {
	return library.screen
		.watch(
			h.div,
			Mount.map(position({id: library.id}), keys => visibleCovers(library.id, keys))
		)
		.children(chapterRows(h, library.screen, chapterDrawing))
}
