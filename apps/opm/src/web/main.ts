import {Mount, Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import type {Cause} from 'effect'
import {
	Array,
	Effect,
	Equal,
	Function,
	HashSet,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Schema,
	Stream,
	pipe,
	Boolean,
	Layer
} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {
	Layout,
	ListDetail,
	Notice,
	Search,
	Toolbar,
	WatchLayout,
	ReadStatus,
	workbenchStyles,
	webStyle
} from '@deslop/components/web'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp} from '#app'
import type {OpmScreen} from '#app'
import {layerOpm, ChapterTokens} from '#reads'
import {Workspace} from '#view'
import type {OpmUi} from '#view'

import {ChapterKey} from '#chapters/contract.ts'
import {OpmRoute} from '#library/screen.ts'
import {Chapters, PageShape, chapterDrawing} from '#library/view.ts'
import {imaged, resized} from '#navigation/screen.ts'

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

const observeCovers = Effect.fnUntraced(function* (
	node: HTMLElement,
	id: string,
	queue: Queue.Queue<readonly ChapterKey[], Cause.Done>
) {
	yield* nextFrame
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
		Queue.offerUnsafe(
			queue,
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
			MutableRef.set(
				visible,
				Array.reduce(entries, MutableRef.get(visible), (shown, entry) => {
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
		for (const record of records) for (const item of coverNodes(record.addedNodes)) viewport.observe(item)
		if (Array.isReadonlyArrayEmpty(removed)) return
		MutableRef.set(
			visible,
			Array.reduce(removed, MutableRef.get(visible), (keep, item) =>
				HashSet.remove(keep, Equal.byReferenceUnsafe(item))
			)
		)
		publish()
	})
	observer.observe(node, {childList: true, subtree: true})
	yield* Effect.addFinalizer(() => {
		observer.disconnect()
		viewport.disconnect()
		scroller.removeEventListener('scroll', save)
		return Effect.void
	})
})

const ListPosition = Mount.makeStream(
	'Opm/ListPosition',
	{args: {active: Schema.Boolean, id: Schema.String}},
	(node: unknown, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!(node instanceof HTMLElement) || !state.active) return Stream.empty
			return Stream.callback<readonly ChapterKey[]>(queue => observeCovers(node, state.id, queue))
		})
)

const mark = new URL('./icon.svg', import.meta.url).href
const drawing: OpmUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...chapterDrawing,
	chapters: (h, library) => h.lazy(Chapters, library, ListPosition),
	mark,
	reader: <M>(h: Html.H<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) =>
		screen
			.pointer(screen.pointer(screen.pointer(h.div, 'pointerdown'), 'pointerup'), 'pointercancel')
			.key(reader.id)
			.class('design-book-reader-reader design-detail')
			.children(
				!reader.ready &&
					Boolean.match(reader.waiting, {
						onFalse: () =>
							h.p.style(webStyle(workbenchStyles.line)).attr('role', 'status').children('Chapter unavailable'),
						onTrue: () =>
							h.div
								.class('design-book-reader-page-placeholder')
								.attrs({'aria-busy': 'true', 'aria-label': 'Loading chapter', role: 'status'})
					}),
				h.div.class('design-book-reader-paper').children(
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
										screen
											.retryPage(h.button, 'click', page.src)
											.class('design-control design-book-reader-retry-page')
											.attr('type', 'button')
											.style(webStyle(workbenchStyles.control))
											.on('pointerdown', Function.constUndefined)
											.children('Retry')
								})
							)
					)
				)
			),
	stage: (h, screen, parts) =>
		screen
			.watch(
				h.div,
				Mount.map(WatchLayout({}), size => resized(size))
			)
			.class('design-book-reader')
			.children(
				Option.match(Option.fromUndefinedOr(screen.reader), {
					onNone: () => h.div.class('design-book-reader-library').children(ListDetail(h, parts.library)),
					onSome: reader => {
						const listToolbar = Boolean.match(parts.list === undefined, {
							onFalse: () => parts.library.list.toolbar,
							onTrue: Function.constUndefined
						})
						const readerToolbar = {
							...parts.toolbar,
							actions: Array.filter(
								parts.toolbar.actions,
								action => listToolbar === undefined || action.repeatsList !== true
							)
						}
						function catalogueNotice() {
							if (parts.readingNotice.catalogue === undefined) return undefined
							return Notice(h, parts.readingNotice.catalogue.text, parts.readingNotice.catalogue.retry)
						}
						return Layout(h, {
							content: h.div.class('design-book-reader-panes').children(
								// Keep the reader reachable before the chapter rows in keyboard order.
								h.section
									.class('design-book-reader-reader-pane')
									.attr('aria-label', reader.title)
									.children(
										h.header
											.class('design-book-reader-toolbar')
											.children(
												h.h1.children(reader.title),
												ReadStatus(h, {props: {stale: screen.stale}}),
												Toolbar(h, readerToolbar)
											),
										((parts.list === undefined && parts.readingNotice.catalogue !== undefined) ||
											parts.readingNotice.save !== undefined) &&
											h.div
												.key('reading-notice')

												.children(
													parts.list === undefined && catalogueNotice(),
													parts.readingNotice.save !== undefined && Notice(h, parts.readingNotice.save)
												),
										parts.reader
									),
								parts.list !== undefined &&
									h.section
										.key('beside')
										.class('design-book-reader-list-pane')
										.attr('aria-label', 'Chapters')
										.style({'--list-width': `${screen.listWidth}px`})
										.children(
											listToolbar !== undefined &&
												h.div.class('design-book-reader-toolbar').children(Toolbar(h, listToolbar)),
											h.div
												.class('design-book-reader-list')
												.children(Search(h, parts.library.search), catalogueNotice(), parts.list)
										)
							)
						})
					}
				}),
				parts.notice
			)
}

const App = OpmApp(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

const layerTokens = Layer.succeed(ChapterTokens, Stream.empty)

mountPage(OpmRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(OpmRoute), root),
		Layer.provideMerge(layerOpm, Layer.merge(layerTokens, layerWebShell('opm', {autoSignIn: false, snapshots: ['/']})))
	)
)
