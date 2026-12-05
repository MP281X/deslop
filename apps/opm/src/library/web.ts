import type {Cause} from 'effect'
import {
	Array,
	Boolean,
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
	String,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {colors, hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'

import type {OpmScreen} from '#app'

import type {ChapterRow} from './screen.ts'

import {ChapterKey} from '#chapters/contract.ts'
import {coverFailed, coverSettled, visibleCovers} from '#navigation/screen.ts'
import {loadedImage, mountedImage} from '#reader/web.ts'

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

// Going back from a chapter leaves focus on the logo that was pressed; once the list is drawn again, the chapter's row takes it.
export const BackFocus = Mount.makeStream(
	'Opm/BackFocus',
	{args: {chapter: Schema.UndefinedOr(Schema.String)}},
	(node: unknown, initial, changes) => {
		const previous = MutableRef.make(initial.chapter)
		return Stream.drain(
			Stream.mapEffect(
				changes,
				Effect.fnUntraced(function* (next) {
					const chapter = MutableRef.getAndSet(previous, next.chapter)
					if (chapter === undefined || next.chapter !== undefined) return
					if (!(node instanceof HTMLElement) || node.ownerDocument.activeElement !== node) return
					yield* nextFrame
					const row = node.ownerDocument
						.querySelector(`[data-opm-cover="${CSS.escape(chapter)}"]`)
						?.closest<HTMLElement>('a, button')
					if (Predicate.isNotNullish(row) && node.ownerDocument.activeElement === node) {
						row.focus({preventScroll: true})
					}
				})
			)
		)
	}
)

const CoverShape = Mount.makeStream('Opm/CoverShape', {args: {}}, (node: unknown) => {
	const image = mountedImage(node)
	return Stream.fromEffect(
		Effect.tap(loadedImage(image), aspect =>
			Effect.sync(() => {
				if (aspect <= 0) image.hidden = true
			})
		)
	)
})

const drawing = webComponents<never>({hue: hues.opm})

// The home: each chapter's cover with its number on a glass label, a dot while it is new and a line along its foot for how far in you are; or, in the list of every chapter, a row with a small cover.
function Chapters(
	h: Html.H<never>,
	pane: ChapterPane,
	position: (args: {chapter?: string; id: string}) => Mount.Issued<readonly ChapterKey[]>
) {
	// The open chapter's row, so a link that opens the reader also brings its chapter into view.
	const args = pipe(
		pane.rows,
		Array.findFirst(row => row.active),
		Option.match({onNone: () => ({id: pane.id}), onSome: row => ({chapter: row.data.id, id: pane.id})})
	)
	function cover(row: ChapterRow) {
		const src = row.cover
		// A cover that has not loaded, or never will, shows the plain tile; its chapter number is on it either way.
		if (
			src === undefined ||
			HashSet.has(pane.screen.failedArt, src) ||
			!HashSet.has(pane.screen.loadCovers, row.data.id)
		) {
			return undefined
		}
		return pane.screen
			.watch(
				h.img,
				Mount.map(CoverShape({}), aspect =>
					Boolean.match(aspect <= 0, {
						onFalse: () => coverSettled(row.data.id, src),
						onTrue: () => coverFailed(row.data.id, src)
					})
				)
			)
			.key(src)
			.attrs({alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src})
	}
	// What a cover shows while its art is on the way, or when it will not come.
	function state(row: ChapterRow) {
		if (row.cover === undefined) return undefined
		if (HashSet.has(pane.screen.failedArt, row.cover)) {
			return h.span.attrs({'aria-label': 'Cover unavailable', 'data-opm-state': 'failed', role: 'img'}).children('!')
		}
		if (!HashSet.has(pane.screen.loadCovers, row.data.id)) return undefined
		if (HashSet.has(pane.screen.settledCovers, row.data.id)) return undefined
		return h.progress.attrs({'aria-label': 'Loading cover', 'data-opm-state': 'loading'})
	}
	return pane.screen
		.watch(
			Boolean.match(pane.home, {onFalse: () => h.div, onTrue: () => h.ul.class('design-opm-covers')}),
			Mount.map(position(args), keys => visibleCovers(pane.id, keys))
		)
		.children(
			Boolean.match(pane.home, {
				onFalse: () =>
					h.ol.attr('data-opm-index', '').children(
						Array.map(pane.rows, row => {
							const image = cover(row)
							const thumbnail = h.span
								.class('design-book-reader-cover')
								.attrs({'aria-hidden': 'true', 'data-opm-cover': row.data.id})
							return h.li.key(row.data.id).children(
								drawing.row(h, {
									active: row.active,
									cover: Boolean.match(image === undefined, {
										onFalse: () => thumbnail.children(image, state(row)),
										onTrue: () => thumbnail.children(state(row))
									}),
									href: pane.screen.href(row.data.id),
									// An undated row keeps the date line's height, so its title sits level with dated rows.
									item: {
										id: row.data.id,
										line: Boolean.match(row.date === '', {
											onFalse: () => row.date,
											onTrue: Function.constant('\u00a0')
										}),
										title: row.data.title
									},
									muted: row.muted,
									select: (el, event) => pane.screen.selection.select(el, event, row.data.id),
									trailing: Option.match(Option.fromUndefinedOr(row.progress), {
										onNone: () =>
											Option.getOrUndefined(Option.liftPredicate(drawing.caption(h, 'Read'), () => row.muted)),
										onSome: progress =>
											drawing.text(h, {color: colors.accent.opm, fontSize: 13, lineHeight: 18}, progress.text)
									})
								})
							)
						})
					),
				onTrue: () =>
					Array.map(pane.rows, row =>
						h.li.key(row.data.id).children(
							pane.screen.selection
								.select(RowLink(h, pane.screen.href(row.data.id)), ROW_OPEN, row.data.id)
								.class('design-opm-cover')
								.attrs({
									// The line along the cover's foot is drawn only; the name says how far in the reader is.
									'aria-label': pipe(
										[
											row.data.title,
											Boolean.match(row.fresh, {onFalse: Function.constant(''), onTrue: Function.constant('new')}),
											Boolean.match(row.progress !== undefined || row.muted, {
												onFalse: Function.constant(''),
												onTrue: () => row.state
											})
										],
										Array.filter(String.isNonEmpty),
										Array.join(', ')
									),
									'data-opm-cover': row.data.id
								})
								.children(
									cover(row),
									state(row),
									h.span
										.class('design-opm-number')
										.attr('aria-hidden', 'true')
										.children(row.number, row.fresh && h.i.class('design-opm-dot')),
									h.span
										.class('design-opm-line')
										.attr('aria-hidden', 'true')
										.style({'--ratio': `${row.ratio}`})
								)
						)
					)
			})
		)
}

type ChapterPane = {
	readonly home: boolean
	readonly id: string
	readonly rows: readonly ChapterRow[]
	readonly screen: OpmScreen
}
const cachedPanes = new WeakMap<readonly ChapterRow[], ChapterPane>()

// The covers of every chapter, newest first, or the list of them. A list keeps its scroll position while a chapter is read, so its pane is the same object until the rows, covers or account change.
export function ChapterList(h: Html.H<never>, screen: OpmScreen, rows: readonly ChapterRow[], home: boolean) {
	const id = Boolean.match(home, {onFalse: () => `${screen.series}:library`, onTrue: () => `${screen.series}:home`})
	const previous = cachedPanes.get(rows)
	if (
		previous?.id === id &&
		previous.screen.accountGeneration === screen.accountGeneration &&
		Equal.equals(previous.screen.loadCovers, screen.loadCovers)
	) {
		return h.lazy(Chapters, previous, ListPosition)
	}
	const pane = {home, id, rows, screen}
	cachedPanes.set(rows, pane)
	return h.lazy(Chapters, pane, ListPosition)
}
