import './system.css'

import {
	Array,
	Function,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Queue,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html} from 'effect/ui/html'
import {VirtualList} from 'effect/ui/kit'

import {Icon} from './icon.ts'
import {holdPlace, observeByFrame, scrollerOf, standingOf, watch} from './layout.ts'
import type {Standing} from './layout.ts'
import {RowLink} from './menu.ts'

import {MASONRY_BONES, MASONRY_GAP, masonry, masonryFoot} from '#src/shared/masonry.ts'
import type {MasonryBox} from '#src/shared/masonry.ts'
import type {Press, TileBadgeOptions} from '#src/shared/model.ts'

// Tiles drawn before the browser has measured the pane: a phone's worth, since each asks for its picture at once.
const FIRST_TILES = 12
// How far under the edge a tile fetched from afar lands: the line over it still shows.
const FETCHED_UNDER = 160

// How many lines the first tile stands beside where it leads, two columns wide.
const LEAD_LINES = 3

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
	// How far along it is, from 0 to 1, as a line at the picture's foot.
	readonly progress?: number | undefined
	readonly src: Option.Option<string>
	// What it is, where there is no picture to say so.
	readonly title: string
}

// Where an arrow leads from tile `at`, among `count` in `columns`: the tile beside it, or in the line above or below. With `leads` the first stands two columns wide beside three lines of the others.
export function tileBeside(
	key: string,
	at: number,
	grid: {readonly columns: number; readonly count: number; readonly leads: boolean}
) {
	const beside = grid.columns - 2
	// The cells the leading tile takes past its first.
	const extra = grid.leads ? Number.decrement(2 * LEAD_LINES) : 0
	// The cell a tile starts in, counted along the lines, and the tile a cell holds.
	function cellOf(tile: number) {
		if (!grid.leads || tile === 0) return tile
		if (tile > beside * LEAD_LINES) return tile + extra
		return Number.increment(tile) + 2 * Math.floor(Number.decrement(tile) / beside)
	}
	function tileOf(cell: number) {
		const line = Math.floor(cell / grid.columns)
		if (!grid.leads || line >= LEAD_LINES) return cell - extra
		const column = cell % grid.columns
		return column < 2 ? 0 : line * beside + Number.decrement(column)
	}
	const last = Number.decrement(grid.count)
	const cell = cellOf(at)
	const under = grid.leads && at === 0 ? LEAD_LINES : 1
	return Option.filter(
		Option.fromUndefinedOr(
			{
				// Under the last line's end stands its last tile.
				ArrowDown:
					Math.floor(cellOf(last) / grid.columns) > Math.floor(cell / grid.columns) + Number.decrement(under)
						? Number.min(last, tileOf(cell + under * grid.columns))
						: at,
				ArrowLeft: Number.decrement(at),
				ArrowRight: Number.increment(at),
				ArrowUp: cell >= grid.columns ? tileOf(cell - grid.columns) : at,
				End: last,
				Home: 0
			}[key]
		),
		Number.between({maximum: last, minimum: 0})
	)
}

type Edges = {readonly bottom: number; readonly left: number; readonly right: number; readonly top: number}

// How far an arrow goes from one tile to another, none where it does not lead there.
function wayTo(key: string, from: Edges, to: Edges) {
	const isBeside = to.top < from.bottom && to.bottom > from.top
	const isInColumn = to.left < from.right && to.right > from.left
	return pipe(
		{
			ArrowDown: isInColumn && to.top - from.bottom,
			ArrowLeft: isBeside && from.left - to.right,
			ArrowRight: isBeside && to.left - from.right,
			ArrowUp: isInColumn && from.top - to.bottom
		}[key],
		Option.liftPredicate(Predicate.isNumber),
		Option.filter(Number.isGreaterThanOrEqualTo(0)),
		Option.map(Number.round(0))
	)
}

const byWay = Order.mapInput(Order.Number, (way: {readonly away: number}) => way.away)

// Where an arrow leads from tile `at` where each has its own height: the nearest that way, and of those as near the first.
export function tileToward(key: string, at: number, tiles: readonly Edges[]) {
	if (key === 'Home') return Option.some(0)
	if (key === 'End') return Option.some(Number.decrement(tiles.length))
	return pipe(
		Array.get(tiles, at),
		Option.flatMap(from => {
			const ways = Array.getSomes(
				Array.map(tiles, (to, index) => Option.map(wayTo(key, from, to), away => ({away, index})))
			)
			return Array.isReadonlyArrayNonEmpty(ways) ? Option.some(Array.min(ways, byWay)) : Option.none()
		}),
		Option.map(Struct.get('index'))
	)
}

// The columns the styles give the tiles, as drawn.
function columnsOf(node: HTMLElement) {
	return pipe(
		Option.fromNullishOr(node.querySelector('[data-tiles]')),
		Option.map(grid => String.split(getComputedStyle(grid).gridTemplateColumns, ' ').length),
		Option.getOrElse(Function.constant(1))
	)
}

function footOf(foot: Option.Option<string>) {
	return pipe(foot, Option.flatMap(Number.parse), Option.getOrElse(Function.constant(0)))
}

function countOf(node: HTMLElement) {
	return pipe(node.dataset['count'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

function tileAt(tile: HTMLElement) {
	return pipe(tile.dataset['tile'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

// A tile by what it shows, wherever new ones move it, and by its place while it is not drawn.
type Known = {readonly at: number; readonly selector: string}

function knownOf(tile: HTMLElement) {
	return {at: tileAt(tile), selector: `[data-id="${CSS.escape(tile.dataset['id'] ?? '')}"]`}
}

// The arrows, Home and End move through every tile, drawn yet or not, with one Tab stop. Sends the layout whenever the pane fits another number of columns.
const TilesInput = Mount.makeStream('DeslopTilesInput', {args: {}}, (node: HTMLElement) => {
	// The tile focus is on its way to, until it is drawn.
	const pending = MutableRef.make(Option.none<number>())
	// The focused tile a new width may leave undrawn: the tiles as a whole hold its focus until it is drawn again.
	const focused = MutableRef.make(Option.none<Known>())
	// The tile that had focus last, whose neighbour takes it should it go.
	const last = MutableRef.make(Option.none<Known>())
	const held = MutableRef.make(Option.none<ReturnType<typeof holdPlace>>())
	const drawnAt = MutableRef.make({columns: 0, width: 0})
	// The tile at the top, where it stands, and among how many.
	const top = MutableRef.make(Option.none<Known & {readonly count: number; readonly standing: Standing}>())
	// The focused tile while any of it is in view, and how much of it a new width keeps there: half, or the less that was left of it.
	const own = MutableRef.make(Option.none<Known & {readonly guess: number; readonly part: number}>())

	function linkIn(selector: string) {
		return Option.fromNullishOr(node.querySelector<HTMLElement>(`${selector} [data-row-link]`))
	}
	function edge() {
		return scrollerOf(node).getBoundingClientRect().top
	}
	function holding() {
		return Option.exists(MutableRef.get(held), hold => hold.holding())
	}
	function keep(tile: Known, standing: Standing) {
		Option.map(MutableRef.get(held), before => before.stop())
		MutableRef.set(
			held,
			Option.some(
				holdPlace({
					edge,
					// About half a second: a busy browser draws the new columns late, and the list then moves by a line with nobody left to put it back.
					frames: {most: 120, rest: 30},
					selector: tile.selector,
					shown: () =>
						pipe(
							MutableRef.get(own),
							Option.filter(() => Option.isNone(MutableRef.get(pending))),
							Option.map(other => ({...other, after: other.at > tile.at}))
						),
					standing,
					within: node
				})
			)
		)
	}
	// The first tile in view, unless the one held is on its line, so folding back and forth never creeps; and the focused one.
	function remember(options: {readonly moved: boolean}) {
		// What a new width itself scrolls says nothing, nor does the way back to the tile held. An arrow does, at any width.
		if (holding() || (!options.moved && node.clientWidth !== MutableRef.get(drawnAt).width)) return
		const from = edge()
		const scroller = scrollerOf(node)
		const count = countOf(node)
		const tiles = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]'))
		const before = Option.getOrUndefined(MutableRef.get(top))
		// Where a new width left the page, the place it came from is kept for the way back, until someone scrolls.
		const isKept =
			before?.count === count &&
			Option.exists(MutableRef.get(held), hold => Math.abs(scroller.scrollTop - hold.left()) < 1)
		if (!isKept) {
			MutableRef.set(held, Option.none())
			const first = Array.findFirst(tiles, tile => tile.getBoundingClientRect().bottom - from > 1)
			const line = Option.map(first, tile => tile.getBoundingClientRect().top)
			MutableRef.set(
				top,
				pipe(
					tiles,
					Array.findFirst(
						tile =>
							Predicate.isNotUndefined(before) &&
							tile.matches(before.selector) &&
							Option.contains(line, tile.getBoundingClientRect().top)
					),
					Option.orElse(() => first),
					Option.map(tile => ({
						// At their top the tiles stay there, whichever comes first by then.
						...(scroller.scrollTop <= 0 ? {at: 0, selector: '[data-tile="0"]'} : knownOf(tile)),
						count,
						standing: standingOf(tile, {edge: from, within: node})
					}))
				)
			)
		}
		const to = scroller.getBoundingClientRect().bottom
		const active = Array.findFirst(tiles, tile => tile.contains(document.activeElement))
		if (
			isKept &&
			Option.exists(active, tile => Option.exists(MutableRef.get(own), shown => tile.matches(shown.selector)))
		) {
			return
		}
		MutableRef.set(
			own,
			pipe(
				active,
				Option.map(tile => {
					const box = tile.getBoundingClientRect()
					const shows = Number.min(to, box.bottom) - Number.max(from, box.top)
					return {
						...knownOf(tile),
						guess: standingOf(tile, {edge: from, within: node}).guess,
						part: Number.min(1 / 2, shows / Number.min(to - from, box.height)),
						shows
					}
				}),
				Option.filter(tile => tile.shows > 1)
			)
		)
	}
	function unfocused() {
		remember({moved: false})
	}
	function focus(link: HTMLElement) {
		MutableRef.set(pending, Option.none())
		MutableRef.set(focused, Option.map(Option.fromNullishOr(link.closest<HTMLElement>('[data-tile]')), knownOf))
		link.focus({preventScroll: true})
		link.scrollIntoView({block: 'nearest'})
		remember({moved: true})
	}
	function onKeyDown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
		pipe(
			Option.liftPredicate(event.target, target => target instanceof HTMLElement),
			Option.flatMap(target =>
				target === node
					? Option.map(MutableRef.get(focused), Struct.get('at'))
					: Option.map(Option.fromNullishOr(target.closest<HTMLElement>('[data-tile]')), tileAt)
			),
			Option.flatMap(at =>
				node.hasAttribute('data-masonry')
					? tileToward(
							event.key,
							at,
							Array.map(Array.fromIterable(node.querySelectorAll('[data-tile]')), tile => tile.getBoundingClientRect())
						)
					: tileBeside(event.key, Option.getOrElse(MutableRef.get(pending), Function.constant(at)), {
							columns: columnsOf(node),
							count: countOf(node),
							leads: node.hasAttribute('data-leads')
						})
			),
			Option.map(tile => {
				event.preventDefault()
				if (event.key === 'Home') node.scrollIntoView({behavior: 'instant', block: 'start'})
				const selector = `[data-tile="${tile}"]`
				Option.match(linkIn(selector), {
					// One far off is not drawn: once the page has scrolled there, it is, and takes focus.
					onNone: () => {
						MutableRef.set(pending, Option.some(tile))
						const known = {at: tile, selector}
						MutableRef.set(focused, Option.some(known))
						const guess = tile / countOf(node)
						const standing = {guess, under: FETCHED_UNDER}
						MutableRef.set(top, Option.some({...known, count: countOf(node), standing}))
						MutableRef.set(own, Option.some({...known, guess, part: 1 / 2}))
						if (event.key === 'End') node.scrollIntoView({behavior: 'instant', block: 'end'})
						else if (event.key !== 'Home') keep(known, standing)
					},
					onSome: focus
				})
			})
		)
	}
	return watch<number>(out => {
		// Tiles at their top stay there when the large one comes or goes, or new ones arrive: the list itself would follow the tile that was first, out of view. Its own scroll is heard only later, so this still tells where they stood.
		const stood = MutableRef.make(scrollerOf(node).scrollTop)
		const changed = new MutationObserver(changes => {
			// The first tiles drawn: the page may be on its way to where it was left.
			const feet = pipe(
				changes,
				Array.filter(change => change.attributeName === 'data-masonry'),
				Array.map(change => footOf(Option.fromNullOr(change.oldValue)))
			)
			if (Array.contains(feet, 0)) return
			const from = MutableRef.get(stood)
			if (from <= 0) {
				scrollerOf(node).scrollTop = 0
			} else if (!holding() && node.clientWidth === MutableRef.get(drawnAt).width) {
				// Each in its own shape stands from the foot up, so the page keeps its distance to there.
				const foot = footOf(Option.fromUndefinedOr(node.dataset['masonry']))
				if (foot === 0) return
				// From where it stood, as the browser has already cut it to a shorter page.
				scrollerOf(node).scrollTop =
					from + (Number.sumAll(Array.map(feet, before => foot - before)) * node.offsetHeight) / foot
				MutableRef.set(stood, scrollerOf(node).scrollTop)
			}
		})
		changed.observe(node, {attributeFilter: ['data-count', 'data-leads', 'data-masonry'], attributeOldValue: true})
		function scrolled(event: Event) {
			if (!(event.target instanceof Node) || !event.target.contains(node)) return
			MutableRef.set(stood, scrollerOf(node).scrollTop)
			remember({moved: false})
		}
		function settle() {
			remember({moved: false})
			// Deleted, it leaves its focus to the tile that took its place.
			if (document.activeElement === document.body) {
				pipe(
					MutableRef.get(last),
					Option.filter(tile => Option.isNone(linkIn(tile.selector))),
					Option.flatMap(tile => linkIn(`[data-tile="${Number.min(tile.at, Number.decrement(countOf(node)))}"]`)),
					Option.map(link => {
						link.focus({preventScroll: true})
					})
				)
			}
			// Drawn anew, the tile that had focus takes it back from the page, or from the neighbour the list gave it to.
			pipe(
				MutableRef.get(focused),
				Option.filter(() => holding() || document.activeElement === node),
				Option.map(tile => Option.getOrElse(linkIn(tile.selector), Function.constant(node))),
				Option.filter(target => target !== document.activeElement),
				Option.map(target => {
					if (target === node) target.setAttribute('tabindex', '-1')
					target.focus({preventScroll: true})
				})
			)
			pipe(
				MutableRef.get(pending),
				Option.flatMap(tile => linkIn(`[data-tile="${tile}"]`)),
				Option.map(focus)
			)
			const all = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile] [data-row-link]'))
			const stop = pipe(
				all,
				Array.findFirst(link => link === document.activeElement),
				Option.orElse(() => Array.head(all))
			)
			for (const link of all) {
				const tabIndex = Option.contains(stop, link) ? 0 : -1
				if (link.tabIndex !== tabIndex) link.tabIndex = tabIndex
			}
		}
		function focusIn(event: FocusEvent) {
			// Focus that left stays where it went, also once that is gone.
			if (!(event.target instanceof Node && node.contains(event.target))) {
				MutableRef.set(pending, Option.none())
				MutableRef.set(focused, Option.none())
				MutableRef.set(own, Option.none())
				return
			}
			MutableRef.set(
				last,
				Option.map(Option.fromNullishOr(document.activeElement?.closest<HTMLElement>('[data-tile]')), knownOf)
			)
			settle()
			// Focus that comes back while the page takes its new shape, such as with Back, shows its tile whole.
			if (Option.isSome(MutableRef.get(focused))) return
			if (!holding() && node.clientWidth === MutableRef.get(drawnAt).width) return
			const tile = Option.fromNullishOr(document.activeElement?.closest<HTMLElement>('[data-tile]'))
			MutableRef.set(focused, Option.map(tile, knownOf))
			MutableRef.set(
				own,
				Option.map(tile, item => ({
					...knownOf(item),
					guess: standingOf(item, {edge: edge(), within: node}).guess,
					part: 1
				}))
			)
		}
		const drawn = observeByFrame(settle)
		drawn.observe(node, {childList: true, subtree: true})
		const resized = new ResizeObserver(() => {
			// Hidden, such as under an open chapter, it fits nothing and keeps the tiles it had.
			if (node.clientWidth === 0) return
			const columns = columnsOf(node)
			const before = MutableRef.getAndSet(drawnAt, {columns, width: node.clientWidth})
			if (before.width === node.clientWidth) return
			if (before.columns !== columns) Queue.offerUnsafe(out, columns)
			// A tile moves between the large one's lines and the rest, which draws it anew. While one is held, the neighbour the list gives its focus to is not the one.
			if (!holding() && Option.isNone(MutableRef.get(pending)) && document.activeElement !== node) {
				MutableRef.set(
					focused,
					pipe(
						Option.fromNullishOr(document.activeElement?.closest<HTMLElement>('[data-tile]')),
						Option.filter(tile => node.contains(tile)),
						Option.map(knownOf)
					)
				)
			}
			Option.map(MutableRef.get(top), tile => {
				keep(tile, tile.standing)
			})
		})
		resized.observe(node)
		node.addEventListener('keydown', onKeyDown)
		document.addEventListener('focusin', focusIn)
		node.addEventListener('focusout', unfocused)
		document.addEventListener('scroll', scrolled, {capture: true, passive: true})
		settle()
		return () => {
			drawn.disconnect()
			changed.disconnect()
			resized.disconnect()
			node.removeEventListener('keydown', onKeyDown)
			document.removeEventListener('focusin', focusIn)
			node.removeEventListener('focusout', unfocused)
			document.removeEventListener('scroll', scrolled, {capture: true})
			Option.map(MutableRef.get(held), hold => hold.stop())
		}
	})
})

// How many columns the pane fits, which says how many tiles stand beside the large first one: none are drawn until it is known.
const TileColumns = Html.component({message: Schema.Int, model: Schema.Option(Schema.Int), name: 'DeslopTiles'}).make({
	init: () => Option.liftPredicate(7, () => typeof document === 'undefined'),
	parts: (p, columns) => ({columns, root: p.part(['div'], el => el.onMount(TilesInput({})))}),
	update: ($, columns) => $.set(Option.some(columns))
})

function drawTile<M>(h: Html.H<M>, tile: TileOptions<M>, place: {readonly id: string; readonly index: number}) {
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
							Option.match(tile.src, {
								onNone: () => h.span.class('ui-tile-words').children(tile.mark, h.span.children(tile.title)),
								onSome: src =>
									tile.lost(
										h.img
											.key(src)
											.attrs({alt: '', decoding: 'async', loading: 'lazy', referrerpolicy: 'no-referrer', src}),
										'error'
									)
							}),
							Predicate.isNotUndefined(tile.badge) &&
								h.b
									.attr('data-tone', tile.badge.tone)
									.children(
										Predicate.isNotUndefined(tile.badge.symbol) && Icon(h, tile.badge.symbol, 16),
										tile.badge.label
									),
							Predicate.isNotUndefined(tile.progress) && h.i.style({'--amount': `${tile.progress * 100}%`})
						)
				)
		)
}

// Pictures of any number side by side, drawing only those in view, as many across as fit; `leads` gives the first, such as the chapter being read, two columns and three lines. `shape` is the pictures' width over their height, held from the first frame.
export function Tiles<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		// Another key is other tiles, such as another series', which open at their own place.
		readonly key: string
		readonly label: string
		readonly leads?: boolean | undefined
		// How many stand side by side on a phone; three by default.
		readonly narrow?: number | undefined
		readonly rows: readonly A[]
		readonly shape: number
		// A tile's own drawing, asked only for those in view.
		readonly tile: (row: A) => TileOptions<M>
	}
) {
	const leads = options.leads === true
	const count = options.rows.length
	return TileColumns(h, {
		key: options.key,
		props: {},
		view: tiles => {
			// The large one and the lines beside it stand before the rest, which the list draws by need.
			const [head, rest] = leads
				? Option.match(tiles.columns, {
						onNone: () => [[], []],
						onSome: columns => Array.splitAt(options.rows, Number.increment(LEAD_LINES * (columns - 2)))
					})
				: [[], options.rows]
			return tiles
				.root(h.div)
				.class('ui-tiles')
				.attrs({
					'aria-label': options.label,
					'data-count': `${count}`,
					'data-leads': leads ? '' : undefined,
					role: 'list'
				})
				.style({'--narrow-columns': `${options.narrow ?? 3}`, '--shape': `${options.shape}`})
				.children(
					leads &&
						h.div
							.key('head')
							.class('ui-tiles-grid')
							.attr('data-tiles', '')
							.children(
								Array.map(head, (row, index) =>
									drawTile(h, options.tile(row), {id: row.id, index})
										.attrs({'aria-posinset': `${Number.increment(index)}`, 'aria-setsize': `${count}`})
										.key(row.id)
								)
							),
					VirtualList(h, {
						key: 'rest',
						props: {
							firstPosition: Number.increment(head.length),
							initialCount: typeof document === 'undefined' ? rest.length : FIRST_TILES,
							itemSize: 208,
							keys: Array.map(rest, Struct.get('id')),
							scrollContainer: 'nearest',
							setSize: count
						},
						view: list =>
							list.list(h.div.class('ui-tiles-grid').attr('data-tiles', '')).children(
								Array.flatMap(list.items, index =>
									Option.toArray(
										pipe(
											rest,
											Array.get(index),
											Option.map(row =>
												list.item({
													element: drawTile(h, options.tile(row), {id: row.id, index: head.length + index}).key(row.id),
													index
												})
											)
										)
									)
								)
							)
					})
				)
		}
	})
}

function boxStyle(box: MasonryBox) {
	return {'--column': `${box.column}`, '--height': `${box.height}`, '--span': `${box.span}`, '--top': `${box.top}`}
}

// Where such tiles stand, none before the browser has measured the pane. Until then the wall is `tall`: taller than it will be, so a page opened far down is not cut short.
function masonryGrid<M>(
	h: Html.H<M>,
	columns: Option.Option<number>,
	shapes: readonly Option.Option<number>[],
	tall: number
) {
	const boxes = Option.match(columns, {onNone: Array.empty<MasonryBox>, onSome: count => masonry(shapes, count)})
	const foot = masonryFoot(boxes)
	return {
		boxes: Array.map(boxes, (box, index) => ({...box, index})),
		foot: Option.isNone(columns) ? '' : `${foot}`,
		grid: h.div
			.class('ui-masonry')
			.attr('data-tiles', '')
			.style({
				'--columns': `${Option.getOrElse(columns, Function.constant(1))}`,
				'--foot': `${Option.isNone(columns) ? tall : foot}`,
				'--gap': `${MASONRY_GAP}`
			})
	}
}

// Pictures each in its own shape, the first one large: a new width moves them, and draws none anew.
export function Masonry<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		readonly key: string
		readonly label: string
		readonly rows: readonly A[]
		// A picture's width over its height, none without one.
		readonly shape: (row: A) => Option.Option<number>
		readonly tile: (row: A) => TileOptions<M>
	}
) {
	return TileColumns(h, {
		key: options.key,
		props: {},
		view: tiles => {
			const wall = masonryGrid(h, tiles.columns, Array.map(options.rows, options.shape), options.rows.length)
			return tiles
				.root(h.div)
				.class('ui-tiles')
				.attrs({
					'aria-label': options.label,
					'data-count': `${options.rows.length}`,
					'data-masonry': wall.foot,
					role: 'list'
				})
				.children(
					wall.grid.children(
						Array.zipWith(options.rows, wall.boxes, (row, box) =>
							drawTile(h, options.tile(row), {id: row.id, index: box.index}).style(boxStyle(box)).key(row.id)
						)
					)
				)
		}
	})
}

// The same wall while its pictures are on their way.
export function MasonryBones<M>(h: Html.H<M>) {
	return h.div
		.key('bones')
		.class('ui-bones')
		.attrs({role: 'status'})
		.children(
			h.span.key('label').class('ui-hidden').children('Loading'),
			TileColumns(h, {
				key: 'tiles',
				props: {},
				view: tiles => {
					const wall = masonryGrid(h, tiles.columns, MASONRY_BONES, 0)
					return tiles
						.root(h.div)
						.class('ui-tiles')
						.attrs({'aria-hidden': 'true', 'data-masonry': ''})
						.children(
							wall.grid.children(
								Array.map(wall.boxes, (box, index) =>
									h.span.key(`${index}`).class('ui-tile-cover').style(boxStyle(box))
								)
							)
						)
				}
			})
		)
}
