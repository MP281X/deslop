import './styles.css'

import {Mount, Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {
	Array,
	Boolean,
	Effect,
	Equal,
	Exit,
	Function,
	HashSet,
	Layer,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Schema,
	Stream,
	pipe
} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {colors, hues} from '@deslop/components/styles'
import {Layout, ListDetail, Notice, Search, Toolbar, WatchLayout, styles, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp, coverSettled, imaged, resized, visibleCovers} from '#app'
import type {OpmScreen} from '#app'
import {ChapterTokens, OpmRoute, layerOpm} from '#reads'
import {Workspace, chapterContents} from '#view'
import type {ChapterDrawing, ChapterPane, OpmUi} from '#view'

import {ChapterKey} from '#chapters/contract.ts'
import type {ChapterRow} from '#chapters/shared.ts'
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

const coverOrder = Order.make<Element>((a, b) => {
	if (a === b) return 0
	if ((a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return -1
	return 1
})

function covers(item: Element) {
	const descendants = Array.fromIterable(item.querySelectorAll('[data-opm-cover]'))
	if (item.matches('[data-opm-cover]')) return [item, ...descendants]
	return descendants
}

function coverNodes(nodes: NodeList) {
	return Array.flatMap(Array.fromIterable(nodes), node => {
		if (node instanceof Element) return covers(node)
		return []
	})
}

function mountList(node: HTMLElement, id: string, send: (keys: readonly ChapterKey[]) => void) {
	const key = `opm:list:${id}`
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
	const visible = MutableRef.make(HashSet.empty<Element>())
	function publish() {
		send(
			pipe(
				MutableRef.get(visible),
				Array.sort(coverOrder),
				Array.map(item => Schema.decodeUnknownOption(ChapterKey)(item.getAttribute('data-opm-cover'))),
				Array.getSomes
			)
		)
	}
	const viewport = new IntersectionObserver(
		entries => {
			MutableRef.update(visible, current =>
				Array.reduce(entries, current, (shown, entry) => {
					const target = Equal.byReferenceUnsafe(entry.target)
					if (entry.isIntersecting && entry.intersectionRatio > 0) return HashSet.add(shown, target)
					return HashSet.remove(shown, target)
				})
			)
			publish()
		},
		{root: scroller}
	)
	Array.forEach(covers(node), item => viewport.observe(item))
	const observer = new MutationObserver(records => {
		const removed = Array.flatMap(records, record => coverNodes(record.removedNodes))
		Array.forEach(removed, item => viewport.unobserve(item))
		Array.forEach(records, record => Array.forEach(coverNodes(record.addedNodes), item => viewport.observe(item)))
		if (Array.isReadonlyArrayEmpty(removed)) return
		MutableRef.update(visible, shown =>
			Array.reduce(removed, shown, (keep, item) => HashSet.remove(keep, Equal.byReferenceUnsafe(item)))
		)
		publish()
	})
	observer.observe(node, {childList: true, subtree: true})
	return () => {
		observer.disconnect()
		viewport.disconnect()
		scroller.removeEventListener('scroll', save)
	}
}

const ListPosition = Mount.makeStream(
	'Opm/ListPosition',
	{args: {active: Schema.Boolean, id: Schema.String}},
	(node: unknown, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!(node instanceof HTMLElement) || !state.active) return Stream.empty
			return Stream.callback<readonly ChapterKey[]>(queue =>
				Effect.acquireRelease(
					Effect.andThen(
						nextFrame,
						Effect.sync(() =>
							mountList(node, state.id, keys => {
								Queue.offerUnsafe(queue, keys)
							})
						)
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

const PageShape = Mount.makeStream('Opm/PageShape', {args: {}}, (node: unknown) =>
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

const mark = new URL('./icon.svg', import.meta.url).href

function Page<M>(h: Html.H<M>, screen: OpmScreen, page: OpmScreen['pages'][number]) {
	if (page.failed) {
		return screen
			.retryPage(h.button, 'click', page.src)
			.class('design-control opm-retry-page')
			.attr('type', 'button')
			.style({...webStyle(styles.control), border: '0', color: colors.ink})
			.on('pointerdown', Function.constUndefined)
			.children('Reload page')
	}
	return screen
		.watch(
			h.img,
			Mount.map(PageShape({}), aspect => imaged(page.index, page.src, aspect))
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
		.pointer(screen.pointer(screen.pointer(h.div, 'pointerdown'), 'pointerup'), 'pointercancel')
		.key(reader.id)
		.class('opm-reader design-detail')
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

function Cover<M>(h: Html.H<M>, screen: OpmScreen, row: ChapterRow) {
	return h.span
		.class('opm-cover')
		.attrs({'aria-hidden': 'true', 'data-opm-cover': row.data.id})
		.children(CoverImage(h, screen, row))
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

const components = webComponents<never>({hue: hues.opm})

const chapterDrawing: ChapterDrawing<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...components,
	cover: (h, screen, row) => Cover(h, screen, row),
	grid: (h, _screen, tiles) => h.div.class('opm-grid').children(tiles),
	tile: (h, screen, row) => Tile(h, screen, row)
}

function Chapters(h: Html.H<never>, library: ChapterPane) {
	return library.screen
		.watch(
			h.div,
			Mount.map(ListPosition({active: library.active, id: library.id}), keys => visibleCovers(library.id, keys))
		)
		.children(chapterContents(h, chapterDrawing, library))
}

const drawing: OpmUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...chapterDrawing,
	chapters: (h, library) => h.lazy(Chapters, library),
	mark,
	reader: Reader,
	stage: (h, screen, parts) => {
		function content() {
			if (screen.reader === undefined) return h.div.class('opm-library').children(ListDetail(h, parts.library))
			const listToolbar = Boolean.match(parts.list === undefined, {
				onFalse: () => parts.library.list.toolbar,
				onTrue: Function.constUndefined
			})
			const readerToolbar = {
				...parts.toolbar,
				actions: Array.filter(parts.toolbar.actions, action => listToolbar === undefined || action.repeatsList !== true)
			}
			function catalogueNotice() {
				if (parts.readingNotice.catalogue === undefined) return undefined
				return Notice(h, parts.readingNotice.catalogue.text, parts.readingNotice.catalogue.retry)
			}
			return Layout(h, {
				content: h.div.class('opm-panes').children(
					// Keep the reader reachable before the chapter rows in keyboard order.
					h.section
						.class('opm-reader-pane')
						.attr('aria-label', screen.reader.title)
						.children(
							h.div.class('opm-toolbar').children(Toolbar(h, readerToolbar)),
							((parts.list === undefined && parts.readingNotice.catalogue !== undefined) ||
								parts.readingNotice.save !== undefined) &&
								h.div
									.key('reading-notice')
									.style({paddingTop: '52px'})
									.children(
										parts.list === undefined && catalogueNotice(),
										parts.readingNotice.save !== undefined && Notice(h, parts.readingNotice.save)
									),
							parts.reader
						),
					parts.list !== undefined &&
						h.section
							.key('beside')
							.class('opm-list-pane')
							.attr('aria-label', 'Chapters')
							.style({flexBasis: `${screen.listWidth}px`})
							.children(
								listToolbar !== undefined && h.div.class('opm-toolbar').children(Toolbar(h, listToolbar)),
								h.div.class('opm-list').children(Search(h, parts.library.search), catalogueNotice(), parts.list)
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
	}
}

const App = OpmApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

const layerTokens = Layer.succeed(ChapterTokens, Stream.empty)

mountPage(OpmRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(OpmRoute), root),
		Layer.provideMerge(layerOpm, Layer.merge(layerTokens, layerWebShell('opm', {autoSignIn: false, snapshots: ['/']})))
	)
)
