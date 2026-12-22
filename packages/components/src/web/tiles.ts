import './system.css'

import {Array, Function, MutableRef, Number, Option, Predicate, Queue, Schema, String, Struct, pipe} from 'effect'

import {Mount} from 'effect/ui'
import {Html} from 'effect/ui/html'
import {VirtualList} from 'effect/ui/kit'

import {holdPlace, observeByFrame, scrollerOf, standingOf, watch} from './layout.ts'
import type {Standing} from './layout.ts'
import {RowLink} from './menu.ts'
import type {Target} from './table.ts'

import type {Press} from '#src/shared/model.ts'

// Tiles drawn before the browser has measured the pane: a tall screen's worth.
const FIRST_TILES = 40
// How far under the edge a tile fetched from afar lands: the line over it still shows.
const FETCHED_UNDER = 160

// One tile: its picture over one line, its number, its name and a quiet word at the end, such as its date.
export type TileOptions<M> = Target<M> & {
	// Done with, such as a chapter read.
	readonly dimmed?: boolean | undefined
	readonly end: string
	// What a screen reader says for the whole tile.
	readonly label: string
	readonly lead: string
	// A picture that failed answers here, so the caller drops its `src` and the name stands in its place.
	readonly lost: Press
	// How far along it is, from 0 to 1, as a line at the picture's foot.
	readonly progress?: number | undefined
	readonly src: Option.Option<string>
	readonly title: string
}

// Where an arrow leads from tile `at`, among `count` in `columns`: the tile beside it, or in the line above or below. With `leads` the first is as large as two by two, so the first two lines hold it once each.
export function tileBeside(
	key: string,
	at: number,
	grid: {readonly columns: number; readonly count: number; readonly leads: boolean}
) {
	const extra = grid.leads ? 3 : 0
	// The cell a tile starts in, counted along the lines, and the tile a cell holds.
	function cellOf(tile: number) {
		if (!grid.leads || tile === 0) return tile
		return tile <= grid.columns - 2 ? Number.increment(tile) : tile + extra
	}
	function tileOf(cell: number) {
		if (!grid.leads) return cell
		if (cell < grid.columns) return Number.max(0, Number.decrement(cell))
		return cell <= Number.increment(grid.columns) ? 0 : cell - extra
	}
	const last = Number.decrement(grid.count)
	const cell = cellOf(at)
	const under = grid.leads && at === 0 ? 2 : 1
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

// The columns the styles give the tiles, as drawn.
function columnsOf(node: HTMLElement) {
	return pipe(
		Option.fromNullishOr(node.querySelector('[data-tiles]')),
		Option.map(grid => String.split(getComputedStyle(grid).gridTemplateColumns, ' ').length),
		Option.getOrElse(Function.constant(1))
	)
}

function countOf(node: HTMLElement) {
	return pipe(node.dataset['count'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

function tileAt(tile: HTMLElement) {
	return pipe(tile.dataset['tile'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

// The arrows, Home and End move through every tile, drawn yet or not, with one Tab stop. Sends the layout whenever the pane fits another number of columns.
const TilesInput = Mount.makeStream('DeslopTilesInput', {args: {}}, (node: HTMLElement) => {
	// The tile focus is on its way to, until it is drawn.
	const pending = MutableRef.make(Option.none<number>())
	// The focused tile a new width may leave undrawn: the tiles as a whole hold its focus until it is drawn again.
	const focused = MutableRef.make(Option.none<number>())
	const held = MutableRef.make(Option.none<ReturnType<typeof holdPlace>>())

	function linkAt(tile: number) {
		return Option.fromNullishOr(node.querySelector<HTMLElement>(`[data-tile="${tile}"] [data-row-link]`))
	}
	function edge() {
		return scrollerOf(node).getBoundingClientRect().top
	}
	function holding() {
		return Option.exists(MutableRef.get(held), hold => hold.holding())
	}
	function keep(tile: number, standing: Standing) {
		Option.map(MutableRef.get(held), before => before.stop())
		MutableRef.set(held, Option.some(holdPlace({edge, selector: `[data-tile="${tile}"]`, standing, within: node})))
	}
	function focus(link: HTMLElement) {
		MutableRef.set(pending, Option.none())
		link.focus({preventScroll: true})
		link.scrollIntoView({block: 'nearest'})
	}
	function onKeyDown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
		pipe(
			Option.liftPredicate(event.target, (target): target is HTMLElement => target instanceof HTMLElement),
			Option.flatMap(target =>
				target === node
					? MutableRef.get(focused)
					: Option.map(Option.fromNullishOr(target.closest<HTMLElement>('[data-tile]')), tileAt)
			),
			Option.flatMap(at =>
				tileBeside(event.key, Option.getOrElse(MutableRef.get(pending), Function.constant(at)), {
					columns: columnsOf(node),
					count: countOf(node),
					leads: node.hasAttribute('data-leads')
				})
			),
			Option.map(tile => {
				event.preventDefault()
				if (event.key === 'Home') node.scrollIntoView({behavior: 'instant', block: 'start'})
				Option.match(linkAt(tile), {
					// One far off is not drawn: once the page has scrolled there, it is, and takes focus.
					onNone: () => {
						MutableRef.set(pending, Option.some(tile))
						MutableRef.set(focused, Option.some(tile))
						if (event.key === 'End') node.scrollIntoView({behavior: 'instant', block: 'end'})
						else if (event.key !== 'Home') keep(tile, {guess: tile / countOf(node), under: FETCHED_UNDER})
					},
					onSome: focus
				})
			})
		)
	}
	return watch<number>(out => {
		const drawnAt = MutableRef.make({columns: 0, width: 0})
		// The tile at the top, and where it stands.
		const top = MutableRef.make(Option.none<{readonly at: number; readonly standing: Standing}>())
		// The first tile in view, unless the one held is on its line, so folding back and forth never creeps.
		function remember() {
			// What a new width itself scrolls says nothing, nor does the way back to the tile held.
			if (node.clientWidth !== MutableRef.get(drawnAt).width || holding()) return
			const from = edge()
			const tiles = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]'))
			const first = Array.findFirst(tiles, tile => tile.getBoundingClientRect().bottom - from > 1)
			const line = Option.map(first, tile => tile.getBoundingClientRect().top)
			const before = Option.map(MutableRef.get(top), Struct.get('at'))
			MutableRef.set(
				top,
				pipe(
					tiles,
					Array.findFirst(
						tile => Option.contains(before, tileAt(tile)) && Option.contains(line, tile.getBoundingClientRect().top)
					),
					Option.orElse(() => first),
					Option.map(tile => ({at: tileAt(tile), standing: standingOf(tile, {edge: from, within: node})}))
				)
			)
		}
		// Tiles at their top stay there when the large one comes or goes, or new ones arrive: the list itself would follow the tile that was first, out of view. Its own scroll is heard only later, so this still tells where they stood.
		const atTop = MutableRef.make(scrollerOf(node).scrollTop <= 0)
		const changed = new MutationObserver(() => {
			if (MutableRef.get(atTop)) scrollerOf(node).scrollTop = 0
		})
		changed.observe(node, {attributeFilter: ['data-count', 'data-leads']})
		function scrolled(event: Event) {
			if (!(event.target instanceof Node) || !event.target.contains(node)) return
			MutableRef.set(atTop, scrollerOf(node).scrollTop <= 0)
			remember()
		}
		function settle() {
			remember()
			// Drawn anew, the tile that had focus takes it back from the page, or from the neighbour the list gave it to.
			pipe(
				MutableRef.get(focused),
				Option.filter(() => holding() || document.activeElement === node),
				Option.map(tile => Option.getOrElse(linkAt(tile), Function.constant(node))),
				Option.filter(target => target !== document.activeElement),
				Option.map(target => {
					if (target === node) target.setAttribute('tabindex', '-1')
					target.focus({preventScroll: true})
				})
			)
			pipe(MutableRef.get(pending), Option.flatMap(linkAt), Option.map(focus))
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
		const drawn = observeByFrame(settle)
		drawn.observe(node, {childList: true, subtree: true})
		const resized = new ResizeObserver(() => {
			// Hidden, such as under an open chapter, it fits nothing and keeps the tiles it had.
			if (node.clientWidth === 0) return
			const columns = columnsOf(node)
			if (columns === MutableRef.getAndSet(drawnAt, {columns, width: node.clientWidth}).columns) return
			Queue.offerUnsafe(out, columns)
			// A tile moves between the large one's lines and the rest, which draws it anew.
			if (document.activeElement !== node) {
				MutableRef.set(
					focused,
					pipe(
						Option.fromNullishOr(document.activeElement?.closest<HTMLElement>('[data-tile]')),
						Option.filter(tile => node.contains(tile)),
						Option.map(tileAt)
					)
				)
			}
			Option.map(MutableRef.get(top), tile => keep(tile.at, tile.standing))
		})
		resized.observe(node)
		node.addEventListener('keydown', onKeyDown)
		node.addEventListener('focusin', settle)
		document.addEventListener('scroll', scrolled, {capture: true, passive: true})
		settle()
		return () => {
			drawn.disconnect()
			changed.disconnect()
			resized.disconnect()
			node.removeEventListener('keydown', onKeyDown)
			node.removeEventListener('focusin', settle)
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

function drawTile<M>(h: Html.H<M>, tile: TileOptions<M>, index: number) {
	return h.div
		.class('ui-tile')
		.attrs({'data-dimmed': tile.dimmed === true ? '' : undefined, 'data-tile': `${index}`, role: 'listitem'})
		.children(
			tile
				.open(RowLink(h, Option.some(tile.href)).attrs({'aria-label': tile.label, 'data-row-link': ''}))
				.children(
					h.span
						.class('ui-tile-cover')
						.children(
							Option.match(tile.src, {
								onNone: () => h.span.children(tile.title),
								onSome: src =>
									tile.lost(
										h.img.key(src).attrs({alt: '', decoding: 'async', referrerpolicy: 'no-referrer', src}),
										'error'
									)
							}),
							Predicate.isNotUndefined(tile.progress) && h.i.style({'--amount': `${tile.progress * 100}%`})
						),
					h.span
						.class('ui-tile-line')
						.children(
							h.b.children(tile.lead),
							h.span.attr('title', tile.title).children(tile.title),
							h.span.children(tile.end)
						)
				)
		)
}

// Pictures of any number side by side, drawing only those in view, as many across as fit; `leads` gives the first, such as the chapter being read, the room of four. `shape` is the pictures' width over their height, held from the first frame.
export function Tiles<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		// Another key is other tiles, such as another series', which open at their own place.
		readonly key: string
		readonly label: string
		readonly leads?: boolean | undefined
		readonly rows: readonly A[]
		readonly shape: number
		// A tile's own drawing, asked only for those in view.
		readonly tile: (row: A) => TileOptions<M>
	}
) {
	const leads = options.leads === true
	return TileColumns(h, {
		key: options.key,
		props: {},
		view: tiles => {
			// The large one and the two lines beside it stand before the rest, which the list draws by need.
			const [head, rest] = leads
				? Option.match(tiles.columns, {
						onNone: () => [[], []],
						onSome: columns => Array.splitAt(options.rows, Number.increment(2 * (columns - 2)))
					})
				: [[], options.rows]
			return tiles
				.root(h.div)
				.class('ui-tiles')
				.attrs({
					'aria-label': options.label,
					'data-count': `${options.rows.length}`,
					'data-leads': leads ? '' : undefined,
					role: 'list'
				})
				.style({'--shape': `${options.shape}`})
				.children(
					leads &&
						h.div
							.key('head')
							.class('ui-tiles-grid')
							.attr('data-tiles', '')
							.children(Array.map(head, (row, index) => drawTile(h, options.tile(row), index).key(row.id))),
					VirtualList(h, {
						key: 'rest',
						props: {
							initialCount: typeof document === 'undefined' ? rest.length : FIRST_TILES,
							itemSize: 280,
							keys: Array.map(rest, Struct.get('id')),
							scrollContainer: 'nearest'
						},
						view: list =>
							list.list(h.div.class('ui-tiles-grid').attr('data-tiles', '')).children(
								Array.flatMap(list.items, index =>
									Option.toArray(
										pipe(
											rest,
											Array.get(index),
											Option.map(row =>
												list.item({element: drawTile(h, options.tile(row), head.length + index).key(row.id), index})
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
