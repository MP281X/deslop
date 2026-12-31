import './system.css'
import './tiles.css'

import {
	Array,
	Equal,
	Function,
	HashMap,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {Skeleton} from './controls.ts'
import {Icon} from './icon.ts'
import {
	fullyShown,
	hasModifier,
	holdPlace,
	observeByFrame,
	onTake,
	resumeRow,
	scrollerOf,
	standingOf,
	tileToward,
	wallEnd,
	watch
} from './layout.ts'
import type {Standing} from './layout.ts'
import {RowLink} from './menu.ts'
import {rowOf} from './split.ts'

import {MASONRY_GAP, masonry, masonryFoot} from '#src/shared/masonry.ts'
import type {PriorTile} from '#src/shared/masonry.ts'
import type {Press, TileBadgeOptions} from '#src/shared/model.ts'
import {panelPage} from '#src/shared/panels.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

// Drawn at once for each column, more than a screen's worth.
const FIRST_TILES = 20

// Where a picture will be, until it draws.
function waiting<M>(h: Html.H<M>) {
	return h.span.class('ui-tile-wait').attr('aria-hidden', 'true').children(h.span.class('ui-spinner'))
}

// How many columns the pane fits, and how many tiles are drawn: the first screens at once, the rest right after them.
export type Drawn = {readonly columns: number; readonly tiles: number}

// One tile: its picture and nothing under it.
export type TileOptions<M> = {
	readonly badge?: TileBadgeOptions | undefined
	// Done with, such as a chapter read.
	readonly dimmed?: boolean | undefined
	// New to the person: its badge stands in the app's colour.
	readonly fresh?: boolean | undefined
	// Where it leads, which a plain click opens in place through `open`.
	readonly href: string
	// What a screen reader says for the whole tile.
	readonly label: string
	// A picture that failed answers here, so the caller drops its `src` and the title stands in its place.
	readonly lost: Press
	// Over the title where there is no picture, such as a site's icon.
	readonly mark?: View.Input<M>
	readonly open: (link: ReturnType<typeof RowLink<M>>) => ReturnType<typeof RowLink<M>>
	// How far along it is, from 0 to 1, around the picture from its top right.
	readonly progress?: number | undefined
	// The same picture in several widths, as `srcset` lists them, of which the browser takes the one its panel needs.
	readonly sizes?: string | undefined
	readonly src: Option.Option<string>
	// What it is, where there is no picture to say so.
	readonly title?: string | undefined
	// Set where a picture on its way or gone says so; true once it just failed, and is not to be asked for now.
	readonly waits?: boolean | undefined
}

// A mounted wall remembers each fold’s positions until it goes away.
const drawings = new WeakMap<
	Drawn,
	{
		pinned: () => (index: number) => boolean
		places: MutableHashMap.MutableHashMap<number, HashMap.HashMap<string, PriorTile>>
	}
>()

function tileAt(tile: HTMLElement) {
	return pipe(tile.dataset['tile'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

// How many tiles stand there, or shapes of those on their way.
function drawnIn(node: HTMLElement) {
	return node.querySelectorAll('[data-tiles] > *').length
}

// A tile by what it shows, wherever new ones move it, and its place among them.
type Known = {readonly at: number; readonly selector: string}

function knownOf(tile: HTMLElement) {
	return {at: tileAt(tile), selector: `[data-id="${CSS.escape(tile.dataset['id'] ?? '')}"]`}
}

// One Tab stop among all of them: the one with focus, or else the first.
function stopAtOne(node: HTMLElement, options: {readonly entering: boolean}) {
	const links = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile] [data-row-link]'))
	const stop = options.entering
		? Option.flatMap(resumeRow(links, 0), at => Array.get(links, at))
		: Array.findFirst(links, link => link === document.activeElement)
	for (const link of links) {
		const tabIndex = link === Option.getOrElse(stop, () => links[0]) ? 0 : -1
		if (link.tabIndex !== tabIndex) link.tabIndex = tabIndex
	}
}

// The scroller remembers a number per list. Keep the corresponding columns until the pane goes away.
function newLayout() {
	return {
		places: MutableHashMap.empty<number, HashMap.HashMap<string, PriorTile>>(),
		shifts: MutableHashMap.empty<
			number,
			readonly {applied: number; column: string; distance: number; end: number; spare: number}[]
		>()
	}
}
const layouts = new WeakMap<Element, MutableHashMap.MutableHashMap<string, ReturnType<typeof newLayout>>>()

function layoutOf(node: HTMLElement) {
	const key = node.dataset['wallKey']
	const pane = node.closest('[data-pane]')
	if (Predicate.isUndefined(key) || Predicate.isNull(pane)) return newLayout()
	const lists = layouts.get(pane) ?? MutableHashMap.empty<string, ReturnType<typeof newLayout>>()
	layouts.set(pane, lists)
	return pipe(
		lists,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			const layout = newLayout()
			MutableHashMap.set(lists, key, layout)
			return layout
		})
	)
}

// The arrows, Home and End move through every tile, with one Tab stop. Sends the layout whenever the pane fits another number of columns, and until every tile is drawn.
const TilesInput = Mount.makeStream('DeslopTilesInput', {args: {}}, (node: HTMLElement) => {
	const state = {
		columns: 0,
		drawnAt: 0,
		end: false,
		held: Option.none<ReturnType<typeof holdPlace>>(),
		// Focused while a fold still draws its columns.
		landing: Option.none<HTMLElement>(),
		last: Option.none<Known>(),
		own: Option.none<Known & {readonly guess: number; readonly part: number}>(),
		positions: Array.empty<ReturnType<typeof measureTiles>[number]>(),
		stood: scrollerOf(node).scrollTop,
		top: Option.none<Known & {readonly standing: Standing}>()
	}

	// A scroll moves the grid, not the tiles within it. Measure their edges on layout changes only.
	function measureTiles() {
		const origin = node.getBoundingClientRect().top
		return Array.map(Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]')), tile => {
			const box = tile.getBoundingClientRect()
			return {
				bottom: box.bottom - origin,
				column: tile.style.getPropertyValue('--span') === '1' ? tile.style.getPropertyValue('--column') : '',
				tile,
				top: box.top - origin
			}
		})
	}

	function edge() {
		return scrollerOf(node).getBoundingClientRect().top
	}
	function holding() {
		return Option.exists(state.held, hold => hold.holding())
	}
	// The first tile in view, unless the one held is on its line, so folding back and forth never creeps; and the focused one.
	function remember(options: {readonly moved: boolean}) {
		// What a new width itself scrolls says nothing, nor does the way back to the tile held. An arrow does, at any width.
		if (holding() || (!options.moved && node.clientWidth !== state.drawnAt)) return
		const from = edge()
		const scroller = scrollerOf(node)
		const tiles = state.positions
		const before = Option.getOrUndefined(state.top)
		// Where a new width left the page, the place it came from is kept for the way back, until someone scrolls.
		const isKept =
			Option.exists(state.held, hold => Math.abs(scroller.scrollTop - hold.left()) < 1) &&
			Option.exists(state.top, tile => Predicate.isNotNull(node.querySelector(tile.selector)))
		if (!isKept) {
			state.held = Option.none()
			const above = from - node.getBoundingClientRect().top
			// A column sliding back beside the lead can travel as far as the scroll itself.
			// Keep the line by a still column when one is in view.
			const bottom = above + scroller.clientHeight
			const first = pipe(
				tiles,
				Array.findFirst(
					tile => tile.bottom - above >= 8 && tile.top < bottom && String.isEmpty(tile.tile.style.transform)
				),
				Option.orElse(() => Array.findFirst(tiles, tile => tile.bottom - above > 1))
			)
			const line = Option.map(first, Struct.get('top'))
			state.top = pipe(
				tiles,
				Array.findFirst(
					tile =>
						Predicate.isNotUndefined(before) && Option.contains(line, tile.top) && tile.tile.matches(before.selector)
				),
				Option.orElse(() => first),
				Option.map(position => ({
					// At their top the tiles stay there, whichever comes first by then.
					...(scroller.scrollTop <= 0 ? {at: 0, selector: '[data-tile="0"]'} : knownOf(position.tile)),
					standing: standingOf(position.tile, {edge: from, within: node})
				}))
			)
		}
		const to = scroller.getBoundingClientRect().bottom
		const active = Option.filter(
			Option.fromNullishOr(document.activeElement?.closest<HTMLElement>('[data-tile]')),
			tile => node.contains(tile)
		)
		if (isKept && Option.exists(active, tile => Option.exists(state.own, shown => tile.matches(shown.selector)))) {
			return
		}
		state.own = pipe(
			active,
			Option.map(tile => {
				const box = tile.getBoundingClientRect()
				const shows = Number.min(to, box.bottom) - Number.max(from, box.top)
				return {
					...knownOf(tile),
					guess: standingOf(tile, {edge: from, within: node}).guess,
					part: Number.min(1, shows / Number.min(to - from, box.height)),
					shows
				}
			}),
			Option.filter(tile => tile.shows > 1)
		)
	}
	// A fold can come before the browser reports a key scroll or a change of focus.
	function rememberPlace(event: Event) {
		// Enter the wall where it is being read, without changing what Enter activates inside it.
		if (event instanceof KeyboardEvent && event.key === 'Tab' && !node.contains(document.activeElement)) {
			stopAtOne(node, {entering: true})
		}
		remember({moved: false})
	}
	function land(link: HTMLElement) {
		link.focus({preventScroll: true})
		link.scrollIntoView({block: 'nearest'})
		remember({moved: true})
	}
	function onKeyDown(event: KeyboardEvent) {
		if (event.defaultPrevented || hasModifier(event) || event.shiftKey) return
		if (event.key !== 'Home' && !String.startsWith(event.key, 'Arrow')) return
		const tiles = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]'))
		pipe(
			Option.liftPredicate(event.target, target => target instanceof HTMLElement),
			Option.flatMapNullishOr(target => target.closest<HTMLElement>('[data-tile]')),
			Option.map(tileAt),
			Option.flatMap(at =>
				Option.orElse(String.startsWith(event.key, 'Arrow') ? resumeRow(tiles, at) : Option.none<number>(), () =>
					tileToward(event.key, at, tiles)
				)
			),
			Option.flatMapNullishOr(at => tiles[at]?.querySelector<HTMLElement>('[data-row-link]')),
			Option.map(link => {
				event.preventDefault()
				land(link)
			})
		)
	}
	function inView() {
		const scroller = scrollerOf(node)
		const above = state.stood - (node.getBoundingClientRect().top - edge() + scroller.scrollTop)
		const bottom = above + scroller.clientHeight
		return Array.filter(
			state.positions,
			position => position.tile.isConnected && position.bottom - above > 1 && position.top < bottom
		)
	}
	function pins(positions: ReturnType<typeof inView>) {
		// In an uneven wall an offscreen tile can sit between two visible ones in source order.
		// Moving it across would push part of a visible column down.
		return Array.match(positions, {
			onEmpty: () => Function.constFalse,
			onNonEmpty: visible =>
				Number.between({
					maximum: tileAt(Array.lastNonEmpty(visible).tile),
					minimum: tileAt(Array.headNonEmpty(visible).tile)
				})
		})
	}
	return watch<Drawn>(out => {
		// A live change shifts each column by a different amount. Keep its pictures in shape and slide it back into line as the reader returns to the head or foot.
		const layout = layoutOf(node)
		// A custom property on the wall would invalidate every picture on each scroll frame.
		function moveColumn(slide: {applied: number; column: string}, offset: number) {
			if (offset === slide.applied) return offset
			for (const position of state.positions) {
				if (position.column === slide.column) {
					position.tile.style.transform = offset === 0 ? '' : `translateY(${offset}px)`
					position.bottom += offset - slide.applied
					position.top += offset - slide.applied
				}
			}
			return offset
		}
		function clearSlides() {
			for (const slide of pipe(layout.shifts, MutableHashMap.get(state.columns), Option.getOrElse(Array.empty))) {
				slide.applied = moveColumn(slide, 0)
			}
		}
		function align() {
			const scroller = scrollerOf(node)
			const room = scroller.scrollHeight - scroller.clientHeight
			for (const slide of pipe(layout.shifts, MutableHashMap.get(state.columns), Option.getOrElse(Array.empty))) {
				// Even one pixel from the end no column can travel faster than the scroll.
				const limit = pipe(
					scroller.scrollTop - slide.end,
					Number.min(room - scroller.scrollTop + (slide.distance > 0 ? slide.spare : 0)),
					Number.max(0)
				)
				slide.applied = moveColumn(
					slide,
					Number.clamp(slide.distance * state.drawnAt, {maximum: limit, minimum: -limit})
				)
			}
		}
		// Recheck both ends after a fold or live update, never on every scroll.
		function fitSlides() {
			clearSlides()
			state.positions = measureTiles()
			const slides = pipe(layout.shifts, MutableHashMap.get(state.columns), Option.getOrElse(Array.empty))
			if (Array.isReadonlyArrayEmpty(slides)) return
			const lead = pipe(
				node.querySelector('[data-tile="0"]'),
				Option.fromNullOr,
				Option.match({onNone: Function.constant(0), onSome: tile => tile.getBoundingClientRect().height})
			)
			// When a column got shorter, holding it down can use the space it just left below its last picture.
			const ends = pipe(
				node.querySelectorAll<HTMLElement>('[data-tile]'),
				Array.fromIterable,
				Array.map(tile => Tuple.make(tile.style.getPropertyValue('--column'), tile)),
				HashMap.fromIterable
			)
			for (const slide of slides) {
				slide.end = slide.column === '0' || slide.column === '1' ? lead : 0
				slide.spare = pipe(
					ends,
					HashMap.get(slide.column),
					Option.match({
						onNone: Function.constant(0),
						onSome: tile => node.clientHeight - tile.offsetTop - tile.offsetHeight
					})
				)
			}
			align()
		}
		function scrolled(event: Event) {
			// WebKit can clamp the new scroll range before ResizeObserver records the old columns.
			if (!(event.target instanceof Node) || !event.target.contains(node) || node.clientWidth !== state.drawnAt) return
			state.stood = scrollerOf(node).scrollTop
			align()
			remember({moved: false})
		}
		function preserve(
			visible: readonly {column: string; tile: HTMLElement; top: number}[],
			options: {readonly live: boolean}
		) {
			if (Array.isReadonlyArrayEmpty(visible)) return
			const moves = pipe(
				visible,
				Array.map(position => position.tile.offsetTop - position.top),
				Array.sort(Order.Number)
			)
			const delta = pipe(moves, Array.get(Math.floor(moves.length / 2)), Option.getOrElse(Function.constant(0)))
			const scroller = scrollerOf(node)
			// Even writing back the same scroll position can interrupt a wheel step.
			const target = state.stood + delta
			if (options.live && Math.abs(scroller.scrollTop - target) >= 1) scroller.scrollTop = target
			const moved = options.live ? scroller.scrollTop - state.stood : delta
			if (MutableHashMap.has(layout.shifts, state.columns) || Array.some(moves, move => Math.abs(move) >= 1)) {
				const slides = pipe(
					visible,
					Array.filter(
						position =>
							position.column === position.tile.style.getPropertyValue('--column') && tileAt(position.tile) > 0
					),
					Array.dedupeWith((a, b) => a.column === b.column),
					Array.map(position => ({
						applied: 0,
						column: position.column,
						// Two fold widths can share the same column count.
						distance: (moved + position.top - position.tile.offsetTop) / state.drawnAt,
						end: 0,
						spare: 0
					}))
				)
				clearSlides()
				MutableHashMap.set(
					layout.shifts,
					state.columns,
					Array.filter(slides, slide => Math.abs(slide.distance) * state.drawnAt >= 1)
				)
			}
		}
		// Remember only the visible pictures, not detached nodes, while another column count is drawn.
		const folds = MutableHashMap.empty<number, ReturnType<typeof snapshot>>()
		const wall = {
			// Old indices belong to the last drawing at this column count, not the width we are leaving.
			pinned: () => {
				const fold = Option.getOrUndefined(MutableHashMap.get(folds, state.columns))
				return node.dataset['columns'] !== `${state.columns}` && Predicate.isNotUndefined(fold)
					? fold.pinned
					: pins(inView())
			},
			places: layout.places
		}
		const revision = MutableRef.make(0)
		function snapshot() {
			const anchor = Option.getOrUndefined(state.top)?.selector
			const when = MutableRef.get(revision)
			const positions = inView()
			const tiles = Array.map(positions, position => ({
				column: position.column,
				selector: knownOf(position.tile).selector,
				top: position.top / state.drawnAt
			}))
			return {
				pinned: pins(positions),
				restore: () => {
					if (when === MutableRef.get(revision) || anchor !== Option.getOrUndefined(state.top)?.selector) return
					preserve(
						Array.flatMap(tiles, position => {
							const tile = node.querySelector<HTMLElement>(position.selector)
							return Predicate.isNull(tile) ? [] : [{column: position.column, tile, top: position.top * state.drawnAt}]
						}),
						{live: false}
					)
				}
			}
		}
		// Four times as many tiles as stand there now, so all of them are there a few frames after the first screens.
		function draw() {
			const next = {columns: state.columns, tiles: Number.max(FIRST_TILES * state.columns, drawnIn(node) * 4)}
			drawings.set(next, wall)
			Queue.offerUnsafe(out, next)
		}
		function drawing() {
			const count = pipe(node.dataset['count'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
			return state.columns > 0 && drawnIn(node) < count
		}
		function toEnd() {
			state.end = drawing()
			if (!state.end && (document.activeElement === document.body || node.contains(document.activeElement))) {
				Option.map(
					Option.fromNullishOr(node.querySelector<HTMLElement>('[data-tile]:last-child [data-row-link]')),
					land
				)
			}
		}
		function settle() {
			remember({moved: false})
			const on = Option.fromNullishOr(document.activeElement?.closest<HTMLElement>('[data-tile]'))
			if (Option.exists(on, tile => node.contains(tile))) {
				state.last = Option.map(on, knownOf)
			} else if (document.activeElement === document.body) {
				// After a delete the next tile can be below the fold. Keep the wall still and choose a visible neighbour.
				const last = Option.getOrUndefined(state.last)
				if (Predicate.isNotUndefined(last) && Predicate.isNull(node.querySelector(last.selector))) {
					const pane = scrollerOf(node)
					const visible = inView()
					const choices = pipe(
						visible,
						Array.filter(position => fullyShown(pane, position.tile)),
						Array.match({onEmpty: () => visible, onNonEmpty: Function.identity})
					)
					pipe(
						choices,
						Array.findFirst(position => tileAt(position.tile) >= last.at),
						Option.orElse(() => Array.last(choices)),
						Option.map(position => {
							position.tile.querySelector<HTMLElement>('[data-row-link]')?.focus({preventScroll: true})
						})
					)
				}
			}
			stopAtOne(node, {entering: false})
			if (drawing()) draw()
			else if (state.end) toEnd()
		}
		function currentColumns() {
			return node.clientWidth === state.drawnAt && node.dataset['columns'] === `${state.columns}`
		}
		const changed = new MutationObserver(changes => {
			// The first tiles drawn: the page may be on its way to where it was left.
			if (
				Array.some(
					changes,
					change =>
						change.attributeName === 'data-foot' && Option.exists(Option.fromNullOr(change.oldValue), String.isEmpty)
				)
			) {
				fitSlides()
				settle()
				return
			}
			const folded = Array.some(changes, (change: MutationRecord) => change.attributeName === 'data-columns')
			// A live arrival or removal can share the fold's render.
			const countChanged = Array.some(changes, (change: MutationRecord) => change.attributeName === 'data-count')
			MutableRef.update(revision, current => (folded && !countChanged ? current : Number.increment(current)))
			// Other columns: the tile held goes to its line before they are painted.
			if (folded) {
				Option.getOrUndefined(MutableHashMap.get(folds, state.columns))?.restore()
				fitSlides()
				Option.map(state.held, hold => {
					// The old scroll limit may have clipped the returning column, including the anchor itself.
					if (hold.place() || !MutableHashMap.has(layout.shifts, state.columns)) return
					align()
					if (!hold.place()) align()
				})
				Option.map(state.landing, tile => tile.scrollIntoView({block: 'nearest'}))
				state.landing = Option.none()
				state.stood = scrollerOf(node).scrollTop
				settle()
				return
			}
			// A wheel or page key can have moved the wall before its scroll event arrives.
			const scroller = scrollerOf(node)
			state.stood =
				scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight
					? scroller.scrollTop
					: Number.max(state.stood, scroller.scrollTop)
			// At the top, show the newest arrival instead of following the former first tile.
			if (state.stood <= 0) {
				clearSlides()
				MutableHashMap.remove(layout.shifts, state.columns)
				scrollerOf(node).scrollTop = 0
			} else if (node.dataset['foot'] !== '0' && currentColumns()) {
				// One that came or went moves the others, each its own way: the page goes along with the middle one of those in view, so that together they move least.
				// Compare the new unshifted columns with what was visible, so their shared movement goes into scroll rather than accumulating in each offset.
				preserve(inView(), {live: true})
				// A live update can move scroll without moving the picture kept for the fold back.
				Option.map(state.held, hold => hold.compensate(scroller.scrollTop - state.stood))
				state.stood = scroller.scrollTop
			}
			fitSlides()
			settle()
		})
		changed.observe(node, {
			// A picture can get its shape without changing the tallest column. Ignore our own transforms.
			attributeFilter: ['data-columns', 'data-count', 'data-foot', 'data-height', 'data-tile'],
			attributeOldValue: true,
			subtree: true
		})
		function whole(item: HTMLElement) {
			return {...knownOf(item), guess: standingOf(item, {edge: edge(), within: node}).guess, part: 1}
		}
		function focusIn(event: FocusEvent) {
			// Focus that left stays where it went, also once that is gone.
			if (!(event.target instanceof HTMLElement && node.contains(event.target))) {
				state.own = Option.none()
				return
			}
			const tile = Option.fromNullishOr(event.target.closest<HTMLElement>('[data-tile]'))
			// A direct link can close onto a tile that never had focus or a place on screen.
			const first = Option.isNone(state.last) && Predicate.isNull(event.relatedTarget)
			if (!currentColumns()) state.landing = tile
			state.positions = measureTiles()
			settle()
			// Focus that comes back while the page takes its new shape, such as with Back, shows its tile whole.
			if (!holding() && node.clientWidth === state.drawnAt) {
				if (first && Option.isSome(tile) && Option.isNone(state.own)) event.target.scrollIntoView({block: 'nearest'})
				return
			}
			state.own = Option.map(tile, whole)
		}
		const drawn = observeByFrame(() => {
			// Later batches need the same column offsets as the first screen restored on Back.
			fitSlides()
			settle()
		})
		drawn.observe(node, {childList: true, subtree: true})
		function measure() {
			// Hidden, such as under an open chapter, it fits nothing and keeps the tiles it had.
			if (node.clientWidth === 0) return
			// The columns the styles give the tiles, as drawn.
			const grid = node.querySelector('[data-tiles]') ?? node
			const fits = String.split(getComputedStyle(grid).gridTemplateColumns, ' ').length
			if (state.drawnAt === node.clientWidth) return
			if (state.columns !== fits && state.columns > 0) MutableHashMap.set(folds, state.columns, snapshot())
			state.drawnAt = node.clientWidth
			if (state.columns === fits) {
				state.landing = Option.none()
				fitSlides()
			} else {
				clearSlides()
				state.columns = fits
				draw()
			}
			Option.getOrUndefined(state.held)?.stop()
			// A viewer holds focus until it closes. Keep its return tile in view beneath it.
			const returning = pipe(
				Option.fromNullOr(document.querySelector<HTMLElement>('dialog[open][data-opened]')),
				Option.flatMapNullishOr(opened => node.querySelector(rowOf(opened))?.closest<HTMLElement>('[data-tile]')),
				Option.map(whole)
			)
			if (Option.isSome(returning)) state.own = returning
			state.held = Option.map(state.top, tile =>
				holdPlace({
					edge,
					// About half a second: a busy browser draws the new columns late.
					frames: {most: 120, rest: 30},
					selector: tile.selector,
					shown: () => state.own,
					standing: tile.standing,
					within: node
				})
			)
		}
		wallEnd.set(node, toEnd)
		// At once, so the first tiles wait for no other frame.
		measure()
		const resized = new ResizeObserver(measure)
		resized.observe(node)
		// Someone who scrolls before the observer runs scrolls on from the tile held.
		const release = onTake(() => {
			state.end = false
			state.landing = Option.none()
			if (node.clientWidth === state.drawnAt) return
			measure()
			Option.getOrUndefined(state.held)?.stop()
		})
		addEventListener('keydown', rememberPlace)
		node.addEventListener('keydown', onKeyDown)
		document.addEventListener('focusin', focusIn)
		node.addEventListener('focusout', rememberPlace)
		document.addEventListener('scroll', scrolled, {capture: true, passive: true})
		state.positions = measureTiles()
		settle()
		return () => {
			wallEnd.delete(node)
			drawn.disconnect()
			changed.disconnect()
			resized.disconnect()
			release()
			removeEventListener('keydown', rememberPlace)
			node.removeEventListener('keydown', onKeyDown)
			document.removeEventListener('focusin', focusIn)
			node.removeEventListener('focusout', rememberPlace)
			document.removeEventListener('scroll', scrolled, {capture: true})
			Option.getOrUndefined(state.held)?.stop()
		}
	})
})

// No tile is drawn until the pane is measured. Until then the page is as many widths tall as there are tiles, more than it will be, so one opened far down is not cut short.
const TileColumns = Html.component({
	message: Schema.Struct({columns: Schema.Int, tiles: Schema.Int}),
	model: Schema.Struct({columns: Schema.Int, tiles: Schema.Int}),
	name: 'DeslopTiles'
}).make({
	init: () => ({columns: 1, tiles: 0}),
	parts: (p, drawn) => ({drawn, root: p.part(['div'], el => el.onMount(TilesInput({})))}),
	update: ($, drawn) => $.set(drawn)
})

export type TilePlaceOptions = {readonly panel?: ReturnType<typeof panelPage>['panels'][number]; readonly wide: number}

function drawTile<M>(
	h: Html.H<M>,
	tile: TileOptions<M>,
	place: TilePlaceOptions & {readonly id: string; readonly index: number}
) {
	// Measure the actual slants, not a unit square. Start at the top right and read left.
	const panel: TilePlaceOptions['panel'] = place.panel
	const line = Predicate.isNotUndefined(panel) &&
		Predicate.isNotUndefined(tile.progress) && {
			points: pipe(
				panel.corners,
				Array.reverse,
				Array.rotate(2),
				Array.map(p => `${p.x * panel.box.width} ${p.y * panel.box.height}`),
				Array.join(' ')
			),
			share: tile.progress,
			viewBox: `0 0 ${panel.box.width} ${panel.box.height}`
		}
	return h.div
		.class('ui-tile')
		.attrs({
			'data-dimmed': tile.dimmed === true ? '' : undefined,
			'data-fresh': tile.fresh === true ? '' : undefined,
			'data-id': place.id,
			'data-tile': `${place.index}`,
			role: 'listitem'
		})
		.children(
			tile
				.open(RowLink(h, Option.some(tile.href)).attrs({'aria-label': tile.label, 'data-row-link': ''}))
				.children(
					h.span
						.class('ui-tile-cover')
						.children(
							...Option.match(tile.src, {
								onNone: () => [
									h.span
										.class('ui-tile-words')
										.children(
											Predicate.isUndefined(tile.waits) ? tile.mark : Icon(h, STATE_SYMBOLS.picture, 20),
											Predicate.isNotUndefined(tile.title) && h.span.children(tile.title)
										)
								],
								onSome: src => [
									tile.waits !== true &&
										tile.lost(
											h.img
												.key(src)
												.attrs({
													alt: '',
													decoding: 'async',
													loading: 'lazy',
													referrerpolicy: 'no-referrer',
													sizes: Predicate.isUndefined(tile.sizes) ? undefined : `${Math.ceil(place.wide * 100)}vw`,
													src,
													srcset: tile.sizes
												}),
											'error'
										),
									Predicate.isNotUndefined(tile.waits) && waiting(h).key('wait')
								]
							}),
							Predicate.isNotUndefined(tile.badge) &&
								h.b
									.attr('data-tone', tile.badge.tone)
									.children(
										Predicate.isNotUndefined(tile.badge.symbol) && Icon(h, tile.badge.symbol, 16),
										tile.badge.label
									),
							line !== false &&
								h.svg
									.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: line.viewBox})
									.children(
										h.polygon.attr('points', line.points),
										h.polygon.attrs({pathLength: '1', points: line.points, 'stroke-dasharray': `${line.share} 1`})
									)
						)
				)
		)
}

// Where each tile stands in so many columns, by the styles that place it, and the class that reads them.
export type TileRows = readonly {readonly id: string}[]
export type TileLayout = (
	drawn: Drawn,
	rows: TileRows
) => {
	readonly count: number
	// How far down the page goes where its tiles stand from there up, in column widths; else 0.
	readonly foot: number
	readonly name: string
	readonly page: Readonly<Record<string, string>>
	// `wide` is the share of the page's width that a picture filling the tile takes.
	readonly tiles: readonly (TilePlaceOptions & {readonly style: Readonly<Record<string, string>>})[]
}

// Reuse each width’s layout across batches and folds. Rebalancing unchanged pictures could move a column after a delete.
function byColumns<A>(build: (drawn: Drawn, rows: TileRows) => A) {
	const cached = MutableHashMap.empty<number, A>()
	return (drawn: Drawn, rows: TileRows) =>
		pipe(
			cached,
			MutableHashMap.get(drawn.columns),
			Option.getOrElse(() => {
				const page = build(drawn, rows)
				MutableHashMap.set(cached, drawn.columns, page)
				return page
			})
		)
}

// Every picture whole in its own shape, its width over its height, the first one large.
export function masonryLayout(shapes: readonly Option.Option<number>[]): TileLayout {
	const placed = byColumns((drawn, rows) => {
		const wall = drawings.get(drawn)
		const before = Predicate.isUndefined(wall)
			? Option.none<HashMap.HashMap<string, PriorTile>>()
			: MutableHashMap.get(wall.places, drawn.columns)
		// Opening a picture can rebuild the view even though nothing on the wall changed.
		const prior = Array.map(rows, row => Option.flatMap(before, HashMap.get(row.id)))
		const boxes =
			rows.length === shapes.length &&
			Option.exists(before, places => HashMap.size(places) === rows.length) &&
			Array.every(prior, (tile, index) =>
				Option.exists(tile, box => box.index === index && Equal.equals(box.shape, shapes[index]))
			)
				? Array.getSomes(prior)
				: masonry(shapes, {
						columns: drawn.columns,
						gap: MASONRY_GAP.square,
						pinned: wall?.pinned() ?? Function.constFalse,
						prior
					})
		return {
			boxes,
			foot: masonryFoot(boxes),
			positions: HashMap.fromIterable(
				Array.map(boxes, (box, index) =>
					Tuple.make(rows[index]?.id ?? '', {...box, index, shape: shapes[index] ?? Option.none<number>()})
				)
			)
		}
	})
	return (drawn, rows) => {
		const page = drawn.tiles === 0 ? {boxes: [], foot: shapes.length, positions: undefined} : placed(drawn, rows)
		const wall = drawings.get(drawn)
		if (Predicate.isNotUndefined(wall) && Predicate.isNotUndefined(page.positions)) {
			MutableHashMap.set(wall.places, drawn.columns, page.positions)
		}
		return {
			count: shapes.length,
			foot: page.foot,
			name: 'ui-masonry',
			page: {'--columns': `${drawn.columns}`, '--foot': `${page.foot}`, '--gap': `${MASONRY_GAP.square}`},
			tiles: pipe(
				page.boxes,
				Array.take(drawn.tiles),
				Array.map(box => ({
					style: {
						'--column': `${box.column}`,
						'--height': `${box.height}`,
						'--span': `${box.span}`,
						'--top': `${box.top}`
					},
					wide: box.span / drawn.columns
				}))
			)
		}
	}
}

// A manga page of slanted panels, read from the right, the first one large.
export function panelLayout(count: number): TileLayout {
	const placed = byColumns(drawn => panelPage(count, drawn.columns))
	return drawn => {
		const page = drawn.tiles === 0 ? {height: count, panels: []} : placed(drawn, [])
		return {
			count,
			foot: 0,
			name: 'ui-panels',
			page: {'--height': `${page.height}`},
			tiles: pipe(
				page.panels,
				Array.take(drawn.tiles),
				Array.map(panel => ({
					panel,
					style: {
						'--centre-x': `${panel.centre.x * 100}%`,
						'--centre-y': `${panel.centre.y * 100}%`,
						'--height': `${panel.box.height}`,
						'--mark-right': `${panel.mark.x * 100}%`,
						'--mark-top': `${panel.mark.y * 100}%`,
						'--outline': pipe(
							panel.corners,
							Array.appendAll(Array.take(panel.corners, 1)),
							Array.map(p => `${p.x * 100}% ${p.y * 100}%`),
							Array.join(', ')
						),
						'--width': `${panel.box.width}`,
						'--x': `${panel.box.x}`,
						'--y': `${panel.box.y}`
					},
					// Its picture is a page, 5 wide and 7 high, and covers it.
					wide: Number.max(panel.box.width, (panel.box.height * 5) / 7)
				}))
			)
		}
	}
}

function pageOf<M>(h: Html.H<M>, drawn: Drawn, layout: TileLayout, rows: TileRows) {
	const page = layout(drawn, rows)
	return {
		columns: `${drawn.columns}`,
		count: `${page.count}`,
		foot: drawn.tiles === 0 ? '' : `${page.foot}`,
		grid: h.div.class(page.name).attr('data-tiles', '').style(page.page),
		tiles: Array.map(page.tiles, (tile, index) => ({...tile, index}))
	}
}

// Pictures side by side, however many: a new width moves them, and draws none anew.
export function Tiles<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		// Another key is other tiles, such as another series', which open at their own place.
		readonly key: string
		readonly label: string
		readonly layout: TileLayout
		readonly rows: readonly A[]
		readonly tile: (row: A) => TileOptions<M>
	}
) {
	return TileColumns(h, {
		key: options.key,
		props: {},
		view: tiles => {
			const page = pageOf(h, tiles.drawn, options.layout, options.rows)
			return tiles
				.root(h.div)
				.class('ui-tiles')
				.attrs({
					'aria-label': options.label,
					'data-columns': page.columns,
					'data-count': page.count,
					'data-foot': page.foot,
					'data-wall-key': options.key,
					role: 'list'
				})
				.children(
					page.grid.children(
						Array.zipWith(options.rows, page.tiles, (row, tile) =>
							drawTile(h, options.tile(row), {...tile, id: row.id})
								.attr('data-height', tile.style['--height'])
								.style(tile.style)
								.key(row.id)
						)
					)
				)
		}
	})
}

// The same page until it is known what it holds; `pictures` where that is a picture each.
export function TileBones<M>(
	h: Html.H<M>,
	layout: TileLayout,
	options: {readonly key?: string; readonly pictures?: boolean} = {}
) {
	return Skeleton(h)
		.key('bones')
		.attr('aria-busy', 'true')
		.children(
			TileColumns(h, {
				key: options.key ?? 'tiles',
				props: {},
				view: tiles => {
					const page = pageOf(h, tiles.drawn, layout, [])
					return tiles
						.root(h.div)
						.class('ui-tiles')
						.attrs({'aria-hidden': 'true', 'data-count': page.count})
						.children(
							page.grid.children(
								Array.map(page.tiles, tile =>
									h.span
										.key(`${tile.index}`)
										.class('ui-tile-cover')
										.style(tile.style)
										.children(options.pictures === true && waiting(h))
								)
							)
						)
				}
			})
		)
}
