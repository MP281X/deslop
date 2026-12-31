import './system.css'
import './tiles.css'

import {
	Array,
	Equal,
	Function,
	MutableHashMap,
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
import type {View} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {Skeleton} from './controls.ts'
import {Icon} from './icon.ts'
import {firstIn, fullyShown, keepReading, scrollerOf, watch} from './layout.ts'
import {RowLink} from './menu.ts'

import {MASONRY_GAP, masonry, masonryAfter, masonryFoot} from '#src/shared/masonry.ts'
import type {Placed} from '#src/shared/masonry.ts'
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

// How a mounted wall places what it is drawn with now.
const placings = new WeakMap<Drawn, (ids: readonly string[], shapes: Placed['shapes']) => Placed>()

// One Tab stop among all of them.
function stopAt(links: readonly HTMLElement[], stop: Option.Option<HTMLElement>) {
	for (const link of links) {
		const tabIndex = link === Option.getOrElse(stop, () => links[0]) ? 0 : -1
		if (link.tabIndex !== tabIndex) link.tabIndex = tabIndex
	}
}

// Keeps the reader's place in the wall and one Tab stop. Sends the layout whenever the pane fits another number of columns, and until every tile is drawn.
const TilesInput = Mount.makeStream('DeslopTilesInput', {args: {}}, (node: HTMLElement) =>
	watch<Drawn>(out => {
		const scroller = scrollerOf(node)
		const state = {columns: 0, focused: Option.none<number>(), width: 0}
		const reading = keepReading(scroller, last => {
			const grid = node.querySelector('[data-tiles]')
			return Predicate.isNull(grid) ? [] : firstIn(scroller, grid, last)
		})
		const layouts = MutableHashMap.empty<number, Placed>()
		function tilesIn() {
			return node.querySelectorAll('[data-tiles] > *').length
		}
		// Four times as many tiles as stand there now, so all of them are there a few frames after the first screens.
		function draw() {
			const next = {columns: state.columns, tiles: Number.max(FIRST_TILES * state.columns, tilesIn() * 4)}
			// The first screens, the batches that follow and a fold back all take their tiles from one layout. A changed one leaves what is being read where it stands.
			placings.set(next, (ids, shapes) => {
				const last = Option.getOrUndefined(MutableHashMap.get(layouts, next.columns))
				if (Equal.equals([last?.ids, last?.shapes], [ids, shapes]) && Predicate.isNotUndefined(last)) return last
				const line = Option.getOrUndefined(reading.first())?.getAttribute('data-id') ?? ''
				const wall = {columns: next.columns, gap: MASONRY_GAP.square, reading: line}
				const placed = {
					boxes: Predicate.isUndefined(last) ? masonry(shapes, wall) : masonryAfter(last, {ids, shapes}, wall),
					ids,
					shapes
				}
				MutableHashMap.set(layouts, next.columns, placed)
				return placed
			})
			Queue.offerUnsafe(out, next)
		}
		function linksIn() {
			return Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile] [data-row-link]'))
		}
		function settle() {
			const links = linksIn()
			state.focused = Array.findFirstIndex(links, link => link === document.activeElement)
			stopAt(
				links,
				Option.flatMap(state.focused, at => Array.get(links, at))
			)
		}
		// Tab enters the wall where it is being read.
		function onKeyDown(event: KeyboardEvent) {
			if (event.key !== 'Tab' || node.contains(document.activeElement)) return
			const links = linksIn()
			stopAt(
				links,
				Array.findFirst(links, link => fullyShown(scroller, link))
			)
		}
		// Before the change is painted.
		const changed = new MutationObserver(() => {
			reading.restore()
			// Deleted, it leaves its focus to the one after it, or else before it, that shows whole.
			if (document.activeElement === document.body) {
				const [before, after] = Array.splitAt(linksIn(), Option.getOrElse(state.focused, Function.constant(0)))
				const next = Array.findFirst([...after, ...Array.reverse(before)], link => fullyShown(scroller, link))
				if (Option.isSome(state.focused)) Option.map(next, link => link.focus({preventScroll: true}))
			}
			settle()
			const drawn = tilesIn()
			if (drawn > 0 && `${drawn}` !== node.dataset['count']) draw()
		})
		changed.observe(node, {attributeFilter: ['style'], childList: true, subtree: true})
		function measure() {
			// Hidden, such as under an open chapter, it fits nothing and keeps the tiles it had.
			if (node.clientWidth === 0 || node.clientWidth === state.width) return
			state.width = node.clientWidth
			// The columns the styles give the tiles, as drawn.
			const grid = node.querySelector('[data-tiles]') ?? node
			const fits = String.split(getComputedStyle(grid).gridTemplateColumns, ' ').length
			if (state.columns === fits) return
			state.columns = fits
			draw()
		}
		// At once, so the first tiles wait for no other frame.
		measure()
		const resized = new ResizeObserver(measure)
		resized.observe(node)
		node.addEventListener('focusin', settle)
		document.addEventListener('keydown', onKeyDown, {capture: true})
		return () => {
			changed.disconnect()
			resized.disconnect()
			reading.stop()
			node.removeEventListener('focusin', settle)
			document.removeEventListener('keydown', onKeyDown, {capture: true})
		}
	})
)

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
export type TileLayout = (
	drawn: Drawn,
	ids: readonly string[]
) => {
	readonly count: number
	readonly name: string
	readonly page: Readonly<Record<string, string>>
	// `wide` is the share of the page's width that a picture filling the tile takes.
	readonly tiles: readonly (TilePlaceOptions & {readonly style: Readonly<Record<string, string>>})[]
}

// Every picture whole in its own shape, its width over its height, the first one large.
export function masonryLayout(shapes: readonly Option.Option<number>[]): TileLayout {
	return (drawn, ids) => {
		const boxes = placings.get(drawn)?.(ids, shapes).boxes ?? []
		const foot = Array.isReadonlyArrayEmpty(boxes) ? shapes.length : masonryFoot(boxes)
		return {
			count: shapes.length,
			name: 'ui-masonry',
			page: {'--columns': `${drawn.columns}`, '--foot': `${foot}`, '--gap': `${MASONRY_GAP.square}`},
			tiles: pipe(
				boxes,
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
	return drawn => {
		const page = drawn.tiles === 0 ? {height: count, panels: []} : panelPage(count, drawn.columns)
		return {
			count,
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

function pageOf<M>(h: Html.H<M>, drawn: Drawn, layout: TileLayout, ids: readonly string[] = []) {
	const page = layout(drawn, ids)
	return {
		count: `${page.count}`,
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
			const page = pageOf(h, tiles.drawn, options.layout, Array.map(options.rows, Struct.get('id')))
			return tiles
				.root(h.div)
				.class('ui-tiles')
				.attrs({'aria-label': options.label, 'data-count': page.count, role: 'list'})
				.children(
					page.grid.children(
						Array.zipWith(options.rows, page.tiles, (row, tile) =>
							drawTile(h, options.tile(row), {...tile, id: row.id})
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
					const page = pageOf(h, tiles.drawn, layout)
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
