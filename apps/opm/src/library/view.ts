import {Mount} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Html} from '@effect/ui/html'

import {Boolean, Effect, Exit, Function, HashSet, Schema, Stream, pipe} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {colors, hues} from '@deslop/components/styles'
import {styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'

import type {OpmScreen} from '#app'
import {chapterContents} from '#view'
import type {ChapterDrawing, ChapterPane} from '#view'

import type {ChapterRow} from './screen.ts'

import type {ChapterKey} from '#chapters/contract.ts'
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

const muted = webStyle({color: styles.line.color})

function CoverImage<M>(h: Html.H<M>, screen: OpmScreen, row: ChapterRow) {
	const src = row.cover
	if (src === undefined || !HashSet.has(screen.loadCovers, row.data.id)) return undefined
	return screen
		.watch(
			h.img,
			Mount.map(CoverShape({}), () => coverSettled(row.data.id, src))
		)
		.key(src)
		.attrs({alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src})
}

export const chapterDrawing: ChapterDrawing<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.opm}),
	cover: (h, screen, row) =>
		h.span
			.class('opm-cover')
			.attrs({'aria-hidden': 'true', 'data-opm-cover': row.data.id})
			.children(CoverImage(h, screen, row)),
	grid: (h, _screen, tiles) => h.div.class('opm-grid').children(tiles),
	tile: (h, screen, row) =>
		screen.selection
			.select(h.button, 'click', row.data.id)
			.key(row.data.id)
			.class('opm-tile')
			.attr('type', 'button')
			.children(
				h.span
					.class('opm-poster')
					.attrs({'aria-hidden': 'true', 'data-opm-cover': row.data.id})
					.children(
						CoverImage(h, screen, row),
						row.progress !== undefined &&
							h.span
								.class('opm-progress')
								.children(h.span.style({backgroundColor: colors.accent.opm, width: `${row.progress.ratio * 100}%`}))
					),
				h.span
					.class('opm-tile-title')
					.style(Boolean.match(row.muted, {onFalse: Function.constant({}), onTrue: Function.constant(muted)}))
					.children(row.data.title),
				h.span.class('opm-tile-line').children(row.note),
				row.arc !== '' && h.span.class('opm-tile-line').children(row.arc)
			)
}

export function Chapters(
	h: Html.H<never>,
	library: ChapterPane,
	position: (args: {active: boolean; id: string}) => Mount.Issued<readonly ChapterKey[]>
) {
	return library.screen
		.watch(
			h.div,
			Mount.map(position({active: library.active, id: library.id}), keys => visibleCovers(library.id, keys))
		)
		.children(chapterContents(h, chapterDrawing, library))
}
