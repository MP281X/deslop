import './system.css'

import {
	Array,
	Equal,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import {Html} from 'effect/ui/html'
import {VirtualList, VirtualListScrollTarget} from 'effect/ui/kit'

import {observeByFrame, watch} from './layout.ts'
import {RowLink} from './menu.ts'
import type {Target} from './table.ts'

import type {Press} from '#src/shared/model.ts'

// How long the tiles take to stand in a new number of columns, in milliseconds.
const SETTLES = 300
// A tile's height until one is measured, at seven across a laptop's window.
const TILE = 280
// Tiles drawn before the browser has measured the pane: a tall screen's worth.
const FIRST_TILES = 40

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

export type TileLayout = typeof TileLayout.Type
// The columns a pane fits, how tall a tile is in them, and the tile that stood at its top as they changed.
// oxlint-disable-next-line @deslop/lint/schema-class -- what a mount tells its own list, no named record
export const TileLayout = Schema.Struct({columns: Schema.Int, height: Schema.Finite, top: Schema.Option(Schema.Int)})

// The arrows, Home and End move through every tile, drawn yet or not, with one Tab stop. Sends the layout whenever the pane fits another number of columns.
const TilesInput = Mount.makeStream('DeslopTilesInput', {args: {}}, (node: HTMLElement) => {
	// The tile focus is on its way to, until it is drawn.
	const pending = MutableRef.make(Option.none<number>())

	function linkAt(tile: number) {
		return Option.fromNullishOr(node.querySelector<HTMLElement>(`[data-tile="${tile}"] [data-row-link]`))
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
			Option.flatMapNullishOr(target => target.closest<HTMLElement>('[data-tile]')?.dataset['tile']),
			Option.flatMap(Number.parse),
			Option.flatMap(at =>
				tileBeside(event.key, Option.getOrElse(MutableRef.get(pending), Function.constant(at)), {
					columns: columnsOf(node),
					count: pipe(node.dataset['count'] ?? '', Number.parse, Option.getOrElse(Function.constant(0))),
					leads: node.hasAttribute('data-leads')
				})
			),
			Option.map(tile => {
				event.preventDefault()
				Option.match(linkAt(tile), {
					// One far off is not drawn: once the page has scrolled there, it is, and takes focus.
					onNone: () => {
						MutableRef.set(pending, Option.some(tile))
						node.scrollIntoView({behavior: 'instant', block: event.key === 'Home' ? 'start' : 'end'})
					},
					onSome: focus
				})
			})
		)
	}
	return watch<TileLayout>(out => {
		const scroller = node.closest<HTMLElement>('[data-scroll]')
		const drawnAt = MutableRef.make({columns: 0, until: 0, width: 0})
		const top = MutableRef.make(Option.none<number>())
		// The first tile in view, unless the one held is on its line, so folding back and forth never creeps.
		function scrolled() {
			// What a new width itself scrolls says nothing, nor does the way back to the tile held.
			const now = MutableRef.get(drawnAt)
			if (Predicate.isNull(scroller) || node.clientWidth !== now.width || performance.now() < now.until) return
			const edge = scroller.getBoundingClientRect().top
			const tiles = Array.map(Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]')), tile => ({
				at: Number.parse(tile.dataset['tile'] ?? ''),
				bottom: tile.getBoundingClientRect().bottom,
				line: tile.getBoundingClientRect().top
			}))
			const first = Array.findFirst(tiles, tile => tile.bottom > edge)
			const line = Option.map(first, Struct.get('line'))
			if (Array.some(tiles, tile => Equal.equals(tile.at, MutableRef.get(top)) && Option.contains(line, tile.line))) {
				return
			}
			MutableRef.set(top, Option.flatMap(first, Struct.get('at')))
		}
		function settle() {
			scrolled()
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
			const columns = columnsOf(node)
			const before = MutableRef.get(drawnAt)
			const changed = columns !== before.columns
			MutableRef.set(drawnAt, {
				columns,
				until: changed ? performance.now() + SETTLES : before.until,
				width: node.clientWidth
			})
			if (!changed) return
			Queue.offerUnsafe(out, {
				columns,
				// As the last stands now, since the first can be the large one.
				height: pipe(
					Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]')),
					Array.last,
					Option.map(Struct.get('offsetHeight')),
					Option.getOrElse(Function.constant(TILE))
				),
				top: MutableRef.get(top)
			})
		})
		resized.observe(node)
		node.addEventListener('keydown', onKeyDown)
		node.addEventListener('focusin', settle)
		scroller?.addEventListener('scroll', scrolled, {passive: true})
		settle()
		return () => {
			drawn.disconnect()
			resized.disconnect()
			node.removeEventListener('keydown', onKeyDown)
			node.removeEventListener('focusin', settle)
			scroller?.removeEventListener('scroll', scrolled)
		}
	})
})

// How many columns the pane fits, which says how many tiles stand beside the large first one: none are drawn until it is known.
const TileColumns = Html.component({message: TileLayout, model: Schema.Option(TileLayout), name: 'DeslopTiles'}).make({
	init: () =>
		Option.liftPredicate({columns: 7, height: TILE, top: Option.none()}, () => typeof document === 'undefined'),
	parts: (p, layout) => ({layout, root: p.part(['div'], el => el.onMount(TilesInput({})))}),
	update: ($, layout) => $.set(Option.some(layout))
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
				? Option.match(tiles.layout, {
						onNone: () => [[], []],
						onSome: layout => Array.splitAt(options.rows, Number.increment(2 * (layout.columns - 2)))
					})
				: [[], options.rows]
			// The tile that stood at the top as the columns changed stays there.
			const held = pipe(
				tiles.layout,
				Option.flatMap(Struct.get('top')),
				Option.flatMap(at => Array.get(rest, at - head.length)),
				Option.map(row => ({
					align: 'start' as const,
					id: `${tiles.layout.pipe(Option.map(Struct.get('columns')), Option.getOrElse(Function.constant(0)))}:${row.id}`,
					target: VirtualListScrollTarget.Key({key: row.id})
				}))
			)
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
							itemSize: Option.match(tiles.layout, {onNone: Function.constant(TILE), onSome: Struct.get('height')}),
							keys: Array.map(rest, Struct.get('id')),
							scrollContainer: 'nearest',
							...Option.match(held, {onNone: Function.constant({}), onSome: scrollTo => ({scrollTo})})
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
