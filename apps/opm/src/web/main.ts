import './styles.css'

import {Mount, Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {Array, Boolean, Effect, Function, Layer, Number, Option, Predicate, Schema, Stream, pipe} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {Layout, ListDetail, Toolbar, WatchLayout, ink, styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp, imaged, resized} from '#app'
import type {OpmScreen} from '#app'
import {ChapterTokens, OpmRoute, layerOpm} from '#reads'
import {Workspace} from '#view'
import type {OpmUi} from '#view'

import type {ChapterRow} from '#chapters/screen.ts'
import {pageAspect, pageImage} from '#chapters/shared.ts'

type ImageEvent = typeof ImageEvent.Type
const ImageEvent = Schema.Literals(['load', 'error'])

// The list scrolls in the nearest ancestor that scrolls: the page's list pane, or the pane beside the reader.
function scrollerOf(node: HTMLElement): Option.Option<HTMLElement> {
	if (Predicate.isNull(node.parentElement)) return Option.none()
	if (Array.contains(['auto', 'scroll'], getComputedStyle(node.parentElement).overflowY)) {
		return Option.some(node.parentElement)
	}
	return scrollerOf(node.parentElement)
}

const nextFrame = Effect.callback<void>(resume => {
	const frame = requestAnimationFrame(() => resume(Effect.void))
	return Effect.sync(() => cancelAnimationFrame(frame))
})

const ListPosition = Mount.makeStream(
	'Opm/ListPosition',
	{args: {active: Schema.Boolean, id: Schema.String}},
	(node: HTMLElement, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!state.active) return Stream.never
			return Stream.callback<never>(() =>
				Effect.acquireRelease(
					Effect.andThen(
						nextFrame,
						Effect.sync(() => {
							const key = `opm:list:${state.id}`
							const scroller = Option.getOrElse(scrollerOf(node), Function.constant(node))
							function save() {
								if (scroller.clientHeight > 0) sessionStorage.setItem(key, `${scroller.scrollTop}`)
							}
							scroller.scrollTo({
								top: pipe(
									Option.fromNullOr(sessionStorage.getItem(key)),
									Option.flatMap(Number.parse),
									Option.getOrElse(Function.constant(0))
								)
							})
							scroller.addEventListener('scroll', save, {passive: true})
							return () => scroller.removeEventListener('scroll', save)
						})
					),
					remove => Effect.sync(remove)
				)
			)
		})
)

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

const PageShape = Mount.makeStream('Opm/PageShape', {args: {}}, (node: unknown) => {
	const image = imageOf(node)
	return Stream.fromEffect(
		pipe(
			imageEvents(image, 'load'),
			Stream.merge(imageEvents(image, 'error')),
			Stream.map(() => pageAspect(image.naturalWidth, image.naturalHeight)),
			pageImage,
			Effect.tap(aspect =>
				Effect.sync(() => {
					// Release the stalled request so Reload page can start a fresh one.
					if (aspect <= 0) image.removeAttribute('src')
				})
			)
		)
	)
})

const mark = new URL('./icon.svg', import.meta.url).href

function Page<M>(h: Html.H<M>, screen: OpmScreen, page: OpmScreen['pages'][number]) {
	if (page.failed) {
		return screen
			.retryPage(h.button, 'click', page.src)
			.class('design-control opm-retry-page')
			.attr('type', 'button')
			.style({...webStyle(styles.control), border: '0', color: ink})
			.on('pointerdown', Function.constUndefined)
			.children('Reload page')
	}
	return screen
		.watch(
			h.img,
			Mount.map(PageShape({}), aspect => imaged(page.src, aspect))
		)
		.key(page.src)
		.attrs({alt: `Page ${page.index + 1}`, draggable: 'false', referrerpolicy: 'no-referrer', src: page.src})
}

function Reader<M>(h: Html.H<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	function pending() {
		if (reader.ready) return undefined
		if (!reader.waiting) return h.p.style(webStyle(styles.line)).attr('role', 'status').children('Chapter unavailable')
		return h.div
			.class('opm-page-placeholder')
			.attrs({'aria-busy': 'true', 'aria-label': 'Loading chapter', role: 'status'})
	}
	return screen
		.pointer(screen.pointer(screen.pointer(h.section, 'pointerdown'), 'pointerup'), 'pointercancel')
		.key(reader.id)
		.class('opm-reader design-detail')
		.attr('aria-label', reader.title)
		.children(
			pending(),
			h.div.class('opm-paper').children(
				Array.map(screen.pages, page =>
					h.div
						.key(`${page.index}`)
						.class('opm-leaf')
						.attrs({
							'data-side': page.side,
							hidden: Boolean.match(page.visible, {onFalse: Function.constant(''), onTrue: Function.constUndefined})
						})
						.children(Page(h, screen, page))
				)
			)
		)
}

const muted = webStyle({color: styles.line.color})

const HideBrokenCover = Mount.makeStream('Opm/HideBrokenCover', {args: {}}, (node: unknown) => {
	const image = imageOf(node)
	return pipe(
		imageEvents(image, 'error'),
		Stream.tap(() =>
			Effect.sync(() => {
				image.hidden = true
			})
		),
		Stream.drain
	)
})

function CoverImage<M>(h: Html.H<M>, src?: string) {
	if (src === undefined) return undefined
	return h.img
		.key(src)
		.attrs({alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src})
		.onMount(HideBrokenCover({}))
}

function Cover<M>(h: Html.H<M>, row: ChapterRow) {
	return h.span.class('opm-cover').attr('aria-hidden', 'true').children(CoverImage(h, row.cover))
}

function Tile<M>(h: Html.H<M>, screen: OpmScreen, row: ChapterRow) {
	return screen.selection
		.select(h.button, 'click', row.data.id)
		.key(row.data.id)
		.class('opm-tile')
		.attr('type', 'button')
		.children(
			h.span
				.class('opm-poster')
				.attr('aria-hidden', 'true')
				.children(
					CoverImage(h, row.cover),
					row.progress !== undefined &&
						h.span
							.class('opm-progress')
							.children(h.span.style({backgroundColor: hues.opm, width: `${row.progress.ratio * 100}%`}))
				),
			h.span
				.class('opm-tile-title')
				.style(Boolean.match(row.muted, {onFalse: Function.constant({}), onTrue: Function.constant(muted)}))
				.children(row.data.title),
			h.span.class('opm-tile-line').children(row.note),
			row.arc !== '' && h.span.class('opm-tile-line').children(row.arc)
		)
}

const drawing: OpmUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.opm}),
	chapters: (h, _screen, options, content) =>
		h.div.onMount(ListPosition({active: options.active, id: options.id})).children(content),
	cover: (h, _screen, row) => Cover(h, row),
	grid: (h, _screen, tiles) => h.div.class('opm-grid').children(tiles),
	mark,
	reader: Reader,
	stage: (h, screen, parts) => {
		function content() {
			if (screen.reader === undefined) return h.div.class('opm-library').children(ListDetail(h, parts.library))
			return Layout(h, {
				content: h.div.class('opm-reading').children(
					h.div.class('opm-toolbar').children(Toolbar(h, parts.toolbar)),
					h.div.class('opm-panes').children(
						parts.list !== undefined &&
							h.section
								.key('beside')
								.class('opm-list')
								.attr('aria-label', 'Chapters')
								.style({flexBasis: `${screen.listWidth}px`})
								.children(parts.list),
						parts.reader
					)
				)
			})
		}
		return screen
			.watch(
				h.div,
				Mount.map(WatchLayout({}), size => resized(size))
			)
			.class('opm')
			.children(content(), parts.notice)
	},
	tile: (h, screen, row) => Tile(h, screen, row)
}

const App = OpmApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

const layerTokens = Layer.succeed(ChapterTokens, Stream.empty)

mountPage(OpmRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(OpmRoute), root),
		Layer.provideMerge(layerOpm, Layer.merge(layerTokens, layerWebShell('opm', {autoSignIn: false})))
	)
)
