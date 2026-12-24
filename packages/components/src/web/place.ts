import {
	Array,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {focusStop, rowAfter} from './focus.ts'
import {holdPlace, observeByFrame, scrollerOf, standingOf, watch} from './layout.ts'
import type {Standing} from './layout.ts'
import {addressKey} from './links.ts'
import {DESTRUCTIVE, ROW_OPEN} from './menu.ts'

// What scrolls in a page's two columns, from its shell.
const LIST_SCROLL = ':scope > [data-pane="list"] > [data-scroll]'

// How long focus waits for a pressed row to be drawn again, about ten seconds.
export const ARRIVAL_FRAMES = 600

export type BoneMark = typeof BoneMark.Type
export const BoneMark = Schema.Literals(['large', 'small'])

// The shape of the rows a read will fill, so nothing moves when they land.
export type BonesOptions = {
	// The table's header line over the rows.
	readonly head?: boolean | undefined
	// A mark before each row's name, as rows that lead with a logo or a person draw; `large` for a row's picture, whose name stands over a second line.
	readonly mark?: BoneMark | undefined
	// How many rows stand; a column's default fills a tall screen.
	readonly rows?: number | undefined
	// Tiles in place of rows, as `Tiles` will draw them.
	readonly tiles?: {readonly leads: boolean; readonly shape: number} | undefined
}

// Rows standing where a read's rows will land, at their height and shape: under the table's header line when `head` is set. They invent no header, mark or value, and appear only after 150 ms, so an answer that lands sooner replaces nothing that was drawn; their room is held from the first frame.
export function bones<M>(h: Html.H<M>, key: string, rows: number, options: BonesOptions = {}) {
	const leads = options.tiles?.leads === true ? '' : undefined
	return h.div
		.key(key)
		.class('ui-bones')
		.attrs({role: 'status'})
		.children(
			h.span.key('label').class('ui-hidden').children('Loading'),
			options.head === true && h.span.key('head').class('ui-bone').attrs({'aria-hidden': 'true', 'data-head': ''}),
			Predicate.isUndefined(options.tiles)
				? Array.makeBy(rows, index =>
						h.span
							.key(String.String(index))
							.class('ui-bone')
							.attr('aria-hidden', 'true')
							.children(
								Predicate.isNotUndefined(options.mark) &&
									h.i.class('ui-bone-mark').attr('data-large', options.mark === 'large' ? '' : undefined)
							)
					)
				: h.div
						.key('tiles')
						.class('ui-tiles')
						.attrs({'aria-hidden': 'true', 'data-leads': leads})
						.style({'--shape': `${options.tiles.shape}`})
						.children(
							h.div
								.class('ui-tiles-grid')
								.children(Array.makeBy(rows, index => h.span.key(String.String(index)).class('ui-tile-cover')))
						)
		)
}

// The table's layout a column holds by default while its first read loads: its header line and rows.
export const TABLE_BONES: BonesOptions = {head: true}

// A column waiting for its first answer holds the column's own layout, such as `TABLE_BONES`, rather than a spinner in the middle, so the rows land where the bones stood.
export function loadingPane<M>(h: Html.H<M>, options: BonesOptions) {
	return h.div
		.key('loading')
		.class('ui-pane-body')
		.children(bones(h, 'bones', options.rows ?? 16, options))
}

// How long a list opened far down waits to be tall enough, about half a second.
const OPENING_FRAMES = 30

// Where each keyed list was last scrolled to, for the page's life.
const listOffsets = MutableHashMap.empty<string, number>()

// On a list's scroller drawn for one key, such as a section: it opens where that key was last left, and remembers each scroll.
export const ListPlace = Mount.makeStream('SplitListPlace', {args: {key: Schema.String}}, (node: unknown, args) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The list place needs an HTML element')
		const top = pipe(listOffsets, MutableHashMap.get(args.key), Option.getOrElse(Function.constant(0)))
		const opening = {frame: 0, left: 0}
		// A list far down is short until its rows are measured, so it is taken there as it grows, unless someone scrolls first.
		function open(frames: number) {
			if (!(node instanceof HTMLElement) || node.scrollTop !== opening.left) return
			node.scrollTo({top})
			opening.left = node.scrollTop
			if (opening.left < top && frames > 0) opening.frame = requestAnimationFrame(() => open(Number.decrement(frames)))
		}
		open(OPENING_FRAMES)
		function scrolled() {
			if (node instanceof HTMLElement && node.checkVisibility()) {
				MutableHashMap.set(listOffsets, args.key, node.scrollTop)
			}
		}
		node.addEventListener('scroll', scrolled, {passive: true})
		return () => {
			cancelAnimationFrame(opening.frame)
			node.removeEventListener('scroll', scrolled)
		}
	})
)

// The event `NextPage` fires as it comes into view.
export const NEXT_PAGE = 'nextpage'

// Fires `NEXT_PAGE` on its node each time it comes into view.
const NextPageSeen = Mount.makeStream('DeslopNextPageSeen', {args: {}}, (node: unknown) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The next page needs an HTML element')
		const observer = new IntersectionObserver(entries => {
			if (Array.some(entries, Struct.get('isIntersecting'))) node.dispatchEvent(new Event(NEXT_PAGE))
		})
		observer.observe(node)
		return () => observer.disconnect()
	})
)

// The place under a list that reads its next page once it comes into view, as the iPhone's last row does: a press on `NEXT_PAGE` reads it. Keyed by the pages read, so a page too short to push it out of view still reads the next.
export function NextPage<M>(h: Html.H<M>, key: string) {
	return h.div.key(key).class('ui-next-page').attr('aria-hidden', 'true').onMount(NextPageSeen({}))
}

// Where focus lands in a pane with no control of its own to return to, the first that shows: its recovery action, the open row's link, then its heading or Back. Selectors in a comma list use document order, so a heading would beat the action below it.
function fallback(pane: HTMLElement) {
	for (const selector of [
		'[data-recovery] button:enabled',
		'a[aria-current="true"]',
		'header > h1[tabindex], [data-back]'
	]) {
		const found = Array.findFirst(Array.fromIterable(pane.querySelectorAll<HTMLElement>(selector)), candidate =>
			candidate.checkVisibility()
		)
		if (Option.isSome(found)) return found
	}
	return Option.none<HTMLElement>()
}

// How far down what scrolls a row is, and its size.
function placeOf(row: HTMLElement) {
	const scroller = scrollerOf(row)
	return {size: `${scroller.clientWidth} ${scroller.clientHeight}`, top: scroller.scrollTop}
}

// Both keyed columns stay mounted. Restore only the pane that CSS just revealed.
export const KeepPlace = Mount.makeStream('SplitKeepPlace', {args: {}}, (node: unknown) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement)) throw new TypeError('The split needs an HTML element')
		const scrolls = new WeakMap<Element, number>()
		// Opening an item can clamp the list's offset to zero; that must not overwrite the position Back will restore.
		const departures = new WeakMap<Element, number>()
		const hidden = new WeakSet<Element>()
		const focused = new WeakMap<Element, HTMLElement>()
		const state = {frame: 0, pane: node}
		const openers = new WeakMap<Element, HTMLAnchorElement>()
		// Where the list stood as each row was pressed.
		const pressed = new WeakMap<Element, ReturnType<typeof placeOf>>()
		// The link that opened the reader may be a cause under a selected incident.
		function opened(event: Event) {
			if (!(event.target instanceof HTMLAnchorElement)) return
			const list = event.target.closest<HTMLElement>('[data-pane="list"]')
			if (Predicate.isNull(list)) return
			openers.set(list, event.target)
			pressed.set(event.target, placeOf(event.target))
			const scroller = event.target.closest<HTMLElement>('[data-scroll]')
			if (Predicate.isNotNull(scroller) && list.parentElement?.hasAttribute('data-open') === false) {
				departures.set(scroller, scroller.scrollTop)
			}
		}
		function scrolled(event: Event) {
			if (
				event.target instanceof HTMLElement &&
				event.target.matches('[data-scroll]') &&
				event.target.checkVisibility()
			) {
				scrolls.set(event.target, event.target.scrollTop)
			}
		}
		function focusIn(event: FocusEvent) {
			if (!(event.target instanceof HTMLElement)) return
			const pane = event.target.closest<HTMLElement>('[data-pane]')
			if (Predicate.isNull(pane)) return
			// Tabbing through the list on the way to the reader can pass its opener.
			if (pane.getAttribute('data-pane') === 'detail') {
				const list = pane.parentElement?.querySelector<HTMLElement>('[data-pane="list"]')
				if (list instanceof HTMLElement) {
					const prior = openers.get(list)
					const opener = prior?.isConnected === true ? prior : list.querySelector<HTMLElement>('a[aria-current="true"]')
					if (opener instanceof HTMLElement) focused.set(list, opener)
				}
			}
			focused.set(pane, event.target)
			state.pane = pane
		}

		// Returning to a list or the same pane restores its link. A fold can leave it off screen.
		function focusPane(pane: HTMLElement, options: {readonly still?: boolean} = {}) {
			const target = pipe(
				Option.fromNullishOr(
					pane === state.pane || pane.getAttribute('data-pane') === 'list' ? focused.get(pane) : undefined
				),
				// A control the fold hid, such as the folded detail's Back, gives way to the pane's first one.
				Option.filter(found => found.isConnected && found.checkVisibility() && !found.matches(DESTRUCTIVE)),
				Option.orElse(() => fallback(pane))
			)
			Option.map(target, found => {
				const from = pressed.get(found)
				const now = placeOf(found)
				// Back where its row was pressed, the list stays still, even when reading moved the row to another place.
				if (options.still === true || (from?.size === now.size && Math.abs(from.top - now.top) < 1)) {
					found.focus({preventScroll: true})
				} else {
					focusStop(found)
				}
			})
			return Option.isSome(target)
		}
		function restore(
			options: {next?: () => Option.Option<HTMLElement>; removed?: HTMLElement} = {},
			frames = ARRIVAL_FRAMES
		) {
			cancelAnimationFrame(state.frame)
			state.frame = requestAnimationFrame(() => {
				if (
					!(node instanceof HTMLElement) ||
					// A control still showing kept its place; one a fold hid is connected yet gone, and its column's neighbour takes focus.
					(options.removed?.isConnected === true && options.removed.checkVisibility()) ||
					state.pane === node ||
					node.ownerDocument.activeElement !== node.ownerDocument.body
				) {
					return
				}
				// A row whose press drew its own column anew, such as a route under its page: focus waits for the row there, and the page stays at its top.
				const reopened =
					options.removed instanceof HTMLAnchorElement &&
					!options.removed.isConnected &&
					options.removed.matches('[data-row-link]') &&
					addressKey(new URL(options.removed.href)) === addressKey(new URL(node.ownerDocument.URL))
				// A row's own answer, such as Approve, took its button away: the row standing in its place takes focus.
				Option.match(options.next?.() ?? Option.none(), {
					onNone: () => {
						// The pane last used, else the first showing that has somewhere to land.
						if (state.pane.checkVisibility() && focusPane(state.pane, {still: reopened})) return
						if (reopened && frames > 0) {
							restore(options, Number.decrement(frames))
							return
						}
						for (const pane of node.querySelectorAll<HTMLElement>(':scope > [data-pane]')) {
							if (pane.checkVisibility() && focusPane(pane)) return
						}
					},
					onSome: focusStop
				})
			})
		}
		// At desktop widths closing a detail can leave both panes visible. No resize fires.
		const selection = new MutationObserver(() => {
			const list = node.querySelector<HTMLElement>(':scope > [data-pane="list"]')
			if (Predicate.isNull(list)) return
			if (node.hasAttribute('data-open')) {
				// Returning from a nested detail can leave its original link mounted in the list.
				const prior = openers.get(list)
				if (Predicate.isNotUndefined(prior) && prior.href !== node.ownerDocument.URL) {
					openers.delete(list)
					focused.delete(list)
				}
				return
			}
			openers.delete(list)
			const scroller = list.querySelector<HTMLElement>('[data-scroll]')
			if (Predicate.isNotNull(scroller)) {
				const departure = departures.get(scroller)
				departures.delete(scroller)
				if (Predicate.isNotUndefined(departure) && hidden.has(list)) {
					scrolls.set(scroller, departure)
					scroller.scrollTop = departure
				}
			}
			if (state.pane.getAttribute('data-pane') !== 'detail') return
			state.pane = list
			restore()
		})
		selection.observe(node, {attributeFilter: ['data-open']})
		const resized = new ResizeObserver(entries => {
			// A resize within a visible pane leaves focus where the user put it.
			if (
				Array.reduce(entries, false, (found, entry) => {
					// A fold that hides the focused column, such as the list under a pushed detail, drops focus on the page: the column still showing takes it.
					if (!entry.target.checkVisibility()) {
						hidden.add(entry.target)
						return true
					}
					if (!hidden.delete(entry.target)) return found
					const scroller = entry.target.querySelector('[data-scroll]')
					// A parent link can already have restored focus before this resize arrives.
					if (Predicate.isNotNull(scroller) && !scroller.contains(entry.target.ownerDocument.activeElement)) {
						scroller.scrollTop = scrolls.get(scroller) ?? scroller.scrollTop
					}
					return true
				})
			) {
				restore()
			}
		})
		// Removing the focused control leaves focus on the document without resizing a pane: a row's answer takes its button, and a run opened in the detail, such as a Scope trace from its runs, replaces the link that opened it.
		function focusOut(event: FocusEvent) {
			if (!(event.target instanceof HTMLElement) || Predicate.isNotNull(event.relatedTarget)) return
			restore({
				next: Option.match(
					Option.fromNullishOr(
						event.target instanceof HTMLButtonElement ? event.target.closest('[role="listitem"]') : undefined
					),
					{onNone: () => Option.none, onSome: rowAfter}
				),
				removed: event.target
			})
		}
		for (const pane of node.querySelectorAll(':scope > [data-pane]')) resized.observe(pane)
		node.addEventListener('scroll', scrolled, {capture: true, passive: true})
		node.addEventListener(ROW_OPEN, opened, true)
		node.addEventListener('focusin', focusIn)
		node.addEventListener('focusout', focusOut)
		return () => {
			cancelAnimationFrame(state.frame)
			resized.disconnect()
			selection.disconnect()
			node.removeEventListener(ROW_OPEN, opened, true)
			node.removeEventListener('scroll', scrolled, {capture: true})
			node.removeEventListener('focusin', focusIn)
			node.removeEventListener('focusout', focusOut)
		}
	})
)

function selectorOf(key: string) {
	return `[data-key="${CSS.escape(key)}"]`
}

// The page's list of any length, and the rows it draws, without its headings.
const LIST_DRAWN = `${LIST_SCROLL} [data-list]`
const ROWS = `${LIST_DRAWN} [data-key]:not(:has([data-heading])):has([data-row-link])`

// A page scrolls as two columns, or folded as one: the page, then the list under it. On its bar, a fold, an unfold and Back each find the place last looked at in the other shape: the row at the top of the list, or how far down the page.
export const KeepPage = Mount.makeStream('SplitKeepPage', {args: {}}, (node: unknown) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement) || Predicate.isNull(node.parentElement)) {
			throw new TypeError('The page needs its bar on it')
		}
		const bar = node
		const shell = node.parentElement
		function scrollsAsOne() {
			return getComputedStyle(shell).overflowY === 'auto'
		}
		function listOf() {
			return Option.fromNullishOr(shell.querySelector<HTMLElement>(LIST_SCROLL))
		}
		// Folded as one, folded with the list hidden by an open item, or side by side, and how wide the list stands, which says how tall its rows are.
		function shapeOf() {
			return `${scrollsAsOne()} ${Option.match(listOf(), {onNone: Function.constant(0), onSome: list => list.clientWidth})}`
		}
		const place = {inList: 0, inPage: 0, list: false, one: scrollsAsOne(), shape: shapeOf()}
		// How far down a change of shape could take each column, which may be short of the place itself, until the person scrolls it.
		const reached = new WeakMap<Element, number>()
		// The row at the top of the list, and where it stands; none at the list's start.
		const row = MutableRef.make(Option.none<{readonly key: string; readonly standing: Standing}>())
		// The focused row while any of it is in view: a fold keeps it there.
		const focused = MutableRef.make(Option.none<{readonly key: string; readonly standing: Standing}>())
		const held = MutableRef.make(Option.none<ReturnType<typeof holdPlace>>())
		// Where what scrolls starts: under the bar in the one scroll, at the column's top beside it.
		function edge() {
			return bar.getBoundingClientRect().bottom
		}
		// Where the list starts in the one scroll, under the bar.
		function listStart() {
			return Option.match(listOf(), {
				onNone: Function.constant(0),
				onSome: list => shell.scrollTop + list.getBoundingClientRect().top - edge()
			})
		}
		function holding() {
			return Option.exists(MutableRef.get(held), hold => hold.holding())
		}
		function rememberFocused() {
			if (holding() || place.shape !== shapeOf()) return
			const from = edge()
			MutableRef.set(
				focused,
				pipe(
					Option.all({
						active: Array.findFirst(Array.fromIterable(shell.querySelectorAll<HTMLElement>(ROWS)), item =>
							item.contains(document.activeElement)
						),
						within: Option.fromNullishOr(shell.querySelector<HTMLElement>(LIST_DRAWN))
					}),
					Option.filter(found => {
						const box = found.active.getBoundingClientRect()
						return box.bottom - from > 1 && box.top < scrollerOf(found.active).getBoundingClientRect().bottom
					}),
					Option.map(found => ({
						key: found.active.dataset['key'] ?? '',
						standing: standingOf(found.active, {edge: from, within: found.within})
					}))
				)
			)
		}
		// The row at the top now. A long scroll ends before the rows it leads to are drawn, so they say it again once they are.
		function remember() {
			const from = edge()
			const rows = Array.fromIterable(shell.querySelectorAll<HTMLElement>(ROWS))
			const within = Option.fromNullishOr(shell.querySelector<HTMLElement>(LIST_DRAWN))
			MutableRef.set(
				row,
				Option.map(
					Option.all({
						top: Array.findFirst(rows, item => place.inList > 0 && item.getBoundingClientRect().bottom - from > 1),
						within
					}),
					found => ({
						key: found.top.dataset['key'] ?? '',
						standing: standingOf(found.top, {edge: from, within: found.within})
					})
				)
			)
		}
		function scrolled(event: Event) {
			// What a change of shape itself scrolls says nothing, nor does the way back to a row, nor an opened item's own scroll.
			if (
				!(event.target instanceof HTMLElement) ||
				place.shape !== shapeOf() ||
				holding() ||
				reached.get(event.target) === event.target.scrollTop
			) {
				return
			}
			if (place.one && event.target === shell) {
				place.list = shell.scrollTop > listStart()
				if (place.list) place.inList = shell.scrollTop - listStart()
				else place.inPage = shell.scrollTop
			} else if (!place.one && event.target.matches(`[data-pane="list"] > *`)) {
				reached.delete(event.target)
				place.list = true
				place.inList = event.target.scrollTop
			} else if (!place.one && !shell.hasAttribute('data-open') && event.target.matches(`[data-pane="detail"] > *`)) {
				reached.delete(event.target)
				place.list = false
				// Reading the page is where they are now, not the row focus was left on; a page drawn anew stands at its start and says nothing.
				if (event.target.scrollTop > 0) MutableRef.set(focused, Option.none())
				place.inPage = event.target.scrollTop
				return
			} else {
				return
			}
			remember()
			rememberFocused()
		}
		// The list back at its row, or where its rows are not a list's, as far down as it was.
		function holdRow() {
			if (place.one) {
				shell.scrollTop = listStart() + place.inList
			} else {
				const list = shell.querySelector(LIST_SCROLL)
				list?.scrollTo({top: place.inList})
				if (Predicate.isNotNullish(list)) reached.set(list, list.scrollTop)
			}
			const within = Option.fromNullishOr(shell.querySelector<HTMLElement>(LIST_DRAWN))
			// A page that comes in over a list at its start has no row to hold but the focused one.
			const own = MutableRef.get(focused)
			const top = Option.orElse(MutableRef.get(row), Function.constant(own))
			const lead = Option.map(top, Struct.get('key'))
			const shown = Option.map(own, kept => ({
				after: !Option.contains(lead, kept.key),
				guess: kept.standing.guess,
				part: 1 / 2,
				selector: selectorOf(kept.key)
			}))
			MutableRef.set(
				held,
				Option.map(Option.all({top, within}), found =>
					holdPlace({
						edge,
						frames: {most: 45, rest: 6},
						selector: selectorOf(found.top.key),
						shown: Function.constant(shown),
						standing: found.top.standing,
						within: found.within
					})
				)
			)
		}
		function settle() {
			if (place.shape === shapeOf()) return
			place.shape = shapeOf()
			const before = place.one
			place.one = scrollsAsOne()
			Option.map(MutableRef.get(held), hold => hold.stop())
			if (place.one) {
				if (place.list || Option.isSome(MutableRef.get(focused))) holdRow()
				else shell.scrollTop = place.inPage
				return
			}
			if (before) shell.scrollTop = 0
			if (Option.exists(listOf(), list => list.checkVisibility())) holdRow()
			// An item opened starts at its top, however far down the list it was.
			if (before && !shell.hasAttribute('data-open')) {
				const page = shell.querySelector(':scope > [data-pane="detail"] > [data-scroll]')
				page?.scrollTo({top: place.inPage})
				if (Predicate.isNotNullish(page)) reached.set(page, page.scrollTop)
			}
		}
		const resized = new ResizeObserver(settle)
		resized.observe(shell)
		// The rows that land where their bones stood are a shape of the same page, with no place to restore yet.
		const landed = new MutationObserver(() => {
			if (place.one === scrollsAsOne()) place.shape = shapeOf()
			else settle()
		})
		const drawn = observeByFrame(() => {
			if (
				place.list &&
				place.shape === shapeOf() &&
				!holding() &&
				shell.querySelector(LIST_SCROLL)?.checkVisibility() === true
			) {
				remember()
			}
		})
		Option.map(Option.fromNullishOr(shell.querySelector(':scope > [data-pane="list"]')), pane => {
			// Its width changes by itself too, as a scrollbar takes its room.
			resized.observe(pane)
			landed.observe(pane, {childList: true})
			drawn.observe(pane, {childList: true, subtree: true})
		})
		// Opening an item and Back change the shape without a resize.
		const opened = new MutationObserver(settle)
		opened.observe(shell, {attributeFilter: ['data-open']})
		shell.addEventListener('scroll', scrolled, {capture: true, passive: true})
		shell.addEventListener('focusin', rememberFocused)
		shell.addEventListener('focusout', rememberFocused)
		return () => {
			resized.disconnect()
			opened.disconnect()
			landed.disconnect()
			drawn.disconnect()
			Option.map(MutableRef.get(held), hold => hold.stop())
			shell.removeEventListener('scroll', scrolled, {capture: true})
			shell.removeEventListener('focusin', rememberFocused)
			shell.removeEventListener('focusout', rememberFocused)
		}
	})
)
