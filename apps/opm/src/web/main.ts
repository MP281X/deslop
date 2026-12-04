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

import {Mount, Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import type {PaletteAction, PaneLeaf} from '@deslop/components/model'
import {Layout, Notice, Search, Toolbar, WatchLayout} from '@deslop/components/web'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {OpmApp} from '#app'
import type {OpmScreen} from '#app'
import {layerOpm, ChapterTokens} from '#reads'
import {Workspace} from '#view'
import type {OpmUi} from '#view'

import {ChapterKey} from '#chapters/contract.ts'
import {PORTRAITS, chapterEntry} from '#chapters/view.ts'
import {OpmRoute} from '#library/screen.ts'
import {Chapters, PageShape, chapterDrawing} from '#library/view.ts'
import {imaged, readerSized, resized} from '#navigation/screen.ts'
import {spreadFrame} from '#reader/screen.ts'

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
	queue: Queue.Queue<readonly ChapterKey[], Cause.Done>,
	chapter?: string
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
	if (chapter !== undefined) {
		node.querySelector(`[data-opm-cover="${chapter}"]`)?.scrollIntoView({block: 'nearest', inline: 'nearest'})
	}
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
	{args: {chapter: Schema.optional(Schema.String), id: Schema.String}},
	(node: unknown, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!(node instanceof HTMLElement)) return Stream.empty
			return Stream.callback<readonly ChapterKey[]>(queue => observeCovers(node, state.id, queue, state.chapter))
		})
)

const mark = new URL('./icon.svg', import.meta.url).href
const drawing: OpmUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...chapterDrawing,
	chapters: (h, library) => h.lazy(Chapters, library, ListPosition),
	mark,
	reader: <M>(h: Html.H<M>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) => {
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
	},
	stage: (h, screen, parts) => {
		const back = pipe(
			Option.fromUndefinedOr(screen.reader),
			Option.filter(() => parts.list === undefined),
			Option.map(
				reader =>
					({id: `reader:${reader.id}:back`, label: 'Chapters', press: screen.selection.back}) satisfies PaletteAction
			)
		)
		const editions = Array.map(screen.seriesChoices, choice => ({
			action: {
				id: choice.series,
				label: choice.title,
				press: (el, event) => screen.choose(el, event, () => choice.series)
			} satisfies PaletteAction,
			choice
		}))
		const chapters = Boolean.match(parts.list !== undefined && !screen.waiting, {
			onFalse: Array.empty<PaletteAction>,
			onTrue: () => Array.map(screen.chapters.rows, row => chapterEntry(screen, row))
		})
		return screen
			.watch(
				h.div,
				Mount.map(WatchLayout({}), size => resized(size))
			)
			.class('design-book-reader')
			.children(
				Layout(h, {
					commands: [...Array.map(editions, edition => edition.action), ...Option.toArray(back), ...chapters],
					content: [
						h.header.class('design-book-reader-header design-book-reader-toolbar').children(
							Option.getOrUndefined(
								Option.map(back, action =>
									action.press(h.button, 'click').class('design-control').attr('type', 'button').children(action.label)
								)
							),
							h.h1.children(chapterDrawing.image(h, {pixel: true, size: 20, source: mark}), 'OPM'),
							...Array.map(editions, edition =>
								edition.action
									.press(h.button, 'click')
									.key(edition.action.id)
									.class('design-control design-book-reader-edition')
									.attrs({
										'aria-label': edition.action.label,
										'aria-pressed': `${edition.choice.checked}`,
										title: edition.action.label,
										type: 'button'
									})
									.children(h.img.attrs({alt: '', src: PORTRAITS[edition.choice.series]}))
							),
							screen.signOut &&
								Toolbar(h, {
									...parts.toolbar,
									actions: Array.filter(parts.toolbar.actions, action => action.id === 'sign-out')
								})
						),
						h.div.class('design-book-reader-panes').children(
							parts.reader !== undefined &&
								h.section
									.class('design-book-reader-reader-pane')
									.attr('aria-label', screen.reader?.title)
									.children(
										parts.readingNotice.catalogue !== undefined &&
											parts.list === undefined &&
											Notice(h, parts.readingNotice.catalogue.text, parts.readingNotice.catalogue.retry),
										parts.readingNotice.save !== undefined && Notice(h, parts.readingNotice.save),
										parts.reader
									),
							parts.list !== undefined &&
								h.section
									.class('design-book-reader-list-pane', parts.reader === undefined && 'design-book-reader-list-alone')
									.attr('aria-label', 'Chapters')
									.style({'--list-width': `${screen.listWidth}px`})
									.children(
										h.div
											.class('design-book-reader-list')
											.children(
												parts.readingNotice.catalogue !== undefined &&
													Notice(h, parts.readingNotice.catalogue.text, parts.readingNotice.catalogue.retry),
												parts.list
											),
										h.div.class('design-book-reader-search').children(Search(h, parts.search))
									)
						)
					]
				}),
				parts.notice
			)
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
