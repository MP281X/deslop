import './system.css'
import './tiles.css'

import {
	Array,
	Equal,
	Function,
	HashSet,
	MutableHashMap,
	Number,
	Option,
	Predicate,
	Queue,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	flow,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {Skeleton} from './controls.ts'
import {Icon} from './icon.ts'
import {firstIn, fullyShown, keepReading, runsNear, scrollerOf, watch} from './layout.ts'
import type {Reach} from './layout.ts'
import {RowLink} from './menu.ts'

import {MASONRY_GAP, masonry, masonryAfter, masonryFoot} from '#src/shared/masonry.ts'
import type {Placed} from '#src/shared/masonry.ts'
import type {Press, TileBadgeOptions} from '#src/shared/model.ts'
import {panelPage} from '#src/shared/panels.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

// Tiles are drawn and left out in runs of so many.
const RUN = 16
// How many screens above and below the one in view are drawn too, past where a browser starts to load a lazy picture, and how far the page scrolls before they are drawn anew.
const SCREENS = {drawn: 2, step: 0.5}

// Where a picture will be, until it draws.
function waiting<M>(h: Html.H<M>) {
	return h.span.class('ui-tile-wait').attr('aria-hidden', 'true').children(h.span.class('ui-spinner'))
}

// How many columns the pane fits, none until it is measured, and where the page stood when its tiles were drawn.
export type Drawn = {readonly columns: number; readonly top: number}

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

// One by one, as most are the very same.
const isSame = Array.makeEquivalence<unknown>(Equal.equals)

// Where each tile stands among all, by its id.
type Places = Record.ReadonlyRecord<string, number>

// What only a mounted wall knows of what it is drawn with: where each picture stands, and which runs of tiles are near.
type Wall = {
	// Each run's reach is in widths of the page.
	readonly near: (
		runs: readonly Run[],
		count: number,
		places: Places,
		opened: Option.Option<string>
	) => HashSet.HashSet<number>
	readonly place: (columns: number, ids: readonly string[], shapes: Placed['shapes']) => Placed
}
const walls = new WeakMap<Drawn, Wall>()

// One Tab stop among all of them.
function stopAt(links: readonly HTMLElement[], stop: Option.Option<HTMLElement>) {
	const chosen = Option.getOrElse(stop, () => links[0])
	for (const link of links) {
		const tabIndex = link === chosen ? 0 : -1
		if (link.tabIndex !== tabIndex) link.tabIndex = tabIndex
	}
}

// Which tile an element stands in, by its place among all.
function tileAt(element: Element) {
	return pipe(
		Option.fromNullishOr(element.closest<HTMLElement>('[data-tile]')),
		Option.flatMap(tile => Number.parse(tile.dataset['tile'] ?? '')),
		Option.getOrElse(Function.constant(0))
	)
}

function idAt(element: Element) {
	return Option.fromNullishOr(element.closest('[data-id]')?.getAttribute('data-id'))
}

function placeOf(places: Places, element: Element) {
	return Option.flatMap(idAt(element), id => Record.get(places, id))
}

// Keeps the reader's place in the wall and one Tab stop. Sends the layout whenever the pane takes another size or has scrolled on.
const TilesInput = Mount.makeStream('DeslopTilesInput', {args: {}}, (node: HTMLElement) =>
	watch<Drawn>(out => {
		const scroller = scrollerOf(node)
		const viewport = scroller === document.documentElement ? document : scroller
		const state = {
			columns: 0,
			focused: Option.none<HTMLElement>(),
			height: 0,
			layoutVersion: 0,
			observedVersion: 0,
			opened: Option.none<string>(),
			places: Record.empty<string, number>(),
			scrollFrame: 0,
			stop: Option.none<HTMLElement>(),
			top: 0,
			width: 0
		}
		const reading = keepReading(scroller, last => {
			const grid = node.querySelector('[data-tiles]')
			return Predicate.isNull(grid) ? [] : firstIn(scroller, grid, last)
		})
		const layouts = MutableHashMap.empty<number, Placed>()
		const wall: Wall = {
			near: (runs, count, places, opened) => {
				state.places = places
				state.opened = Option.orElse(opened, () => state.opened)
				const top =
					state.layoutVersion === state.observedVersion
						? state.top
						: reading.aim(
								flow(
									element => placeOf(places, element),
									Option.flatMap(at => Array.get(runs[Math.floor(at / RUN)]?.tiles ?? [], at % RUN)),
									Option.map(tile => tile.top * state.width)
								)
							)
				const viewTop = (top - state.height * SCREENS.drawn) / state.width
				const viewBottom = (top + state.height * (1 + SCREENS.drawn)) / state.width
				// The first and the last are where Home and End go. The one with the focus keeps it, and the one opened last, also by its address, takes it back.
				const kept = [
					...(count > 0 ? [0, Math.floor(Number.decrement(count) / RUN)] : []),
					...Option.toArray(
						pipe(
							state.focused,
							Option.filter(Struct.get('isConnected')),
							Option.flatMap(link => placeOf(places, link)),
							Option.map(at => Math.floor(at / RUN))
						)
					),
					...Option.toArray(
						pipe(
							state.opened,
							Option.flatMap(id => Record.get(places, id)),
							Option.map(at => Math.floor(at / RUN))
						)
					)
				]
				return runsNear(runs, {bottom: viewBottom, kept, top: viewTop})
			},
			// A scroll and a fold back take their tiles from one layout. A changed one leaves what is being read where it stands.
			place: (columns, ids, shapes) => {
				const last = Option.getOrUndefined(MutableHashMap.get(layouts, columns))
				if (Predicate.isNotUndefined(last) && isSame(last.ids, ids) && isSame(last.shapes, shapes)) return last
				state.layoutVersion += 1
				// One longer at its foot is the rest of a list shown in part, as on a return: it is dealt as if it were whole at once, under a page that stays where it was left.
				const isRest = pipe(
					last?.ids ?? [],
					Array.last,
					Option.exists(foot => foot !== Option.getOrUndefined(Array.last(ids)) && Array.contains(ids, foot))
				)
				if (isRest) reading.forget()
				const page = {
					columns,
					gap: MASONRY_GAP.square,
					reading: pipe(reading.first(), Option.flatMap(idAt), Option.getOrElse(Function.constant('')))
				}
				const placed = {
					boxes:
						isRest || Predicate.isUndefined(last) ? masonry(shapes, page) : masonryAfter(last, {ids, shapes}, page),
					ids,
					shapes
				}
				MutableHashMap.set(layouts, columns, placed)
				return placed
			}
		}
		function draw() {
			// Hidden, such as under an open chapter, it keeps the tiles it had.
			if (node.clientWidth === 0) return
			state.top = scroller.scrollTop
			const next = {columns: state.columns, top: state.top}
			walls.set(next, wall)
			Queue.offerUnsafe(out, next)
		}
		function scrolled() {
			// Defer run swaps to the next animation frame so sibling scroll listeners never read layout after a DOM mutation.
			if (state.scrollFrame !== 0 || Math.abs(scroller.scrollTop - state.top) <= state.height * SCREENS.step) return
			state.scrollFrame = requestAnimationFrame(() => {
				state.scrollFrame = 0
				draw()
			})
		}
		function linksIn() {
			return Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile] [data-row-link]'))
		}
		function settle() {
			const active =
				document.activeElement instanceof HTMLElement && node.contains(document.activeElement)
					? Option.fromNullishOr(document.activeElement.closest<HTMLElement>('[data-tile] [data-row-link]'))
					: Option.none<HTMLElement>()
			state.focused = active
			const chosen = pipe(
				active,
				Option.orElse(() => Option.filter(state.stop, Struct.get('isConnected'))),
				Option.orElse(() => Option.fromNullishOr(node.querySelector<HTMLElement>('[data-tile] [data-row-link]'))),
				Option.getOrUndefined
			)
			if (Predicate.isUndefined(chosen)) return
			const prev = Option.getOrUndefined(state.stop)
			if (Predicate.isNotUndefined(prev) && prev !== chosen && prev.tabIndex !== -1) prev.tabIndex = -1
			if (chosen.tabIndex !== 0) chosen.tabIndex = 0
			state.stop = Option.some(chosen)
		}
		// Tab enters the wall where it is being read.
		function onKeyDown(event: KeyboardEvent) {
			if (event.key !== 'Tab' || node.contains(document.activeElement)) return
			const links = linksIn()
			const chosen = Array.findFirst(links, link => fullyShown(scroller, link))
			stopAt(links, chosen)
			state.stop = Option.orElse(chosen, () => Array.head(links))
		}
		// Before the change is painted. Only restore scroll position when the layout itself changed (fold or list update); after a jump swaps placeholders for real tiles, re-anchor onto a connected tile.
		const changed = new MutationObserver(() => {
			if (state.layoutVersion !== state.observedVersion) {
				state.observedVersion = state.layoutVersion
				reading.restore()
				if (Option.isNone(reading.first())) reading.remember()
			} else if (
				!Option.exists(reading.first(), element => element.isConnected && element.hasAttribute('data-tile')) &&
				scroller.scrollTop > 0
			) {
				reading.remember()
			}
			// Deleted, a tile leaves its focus to the one after it, or else before it, that shows whole.
			const deleted = pipe(
				state.focused,
				Option.filter(link => Option.isNone(placeOf(state.places, link))),
				Option.getOrUndefined
			)
			if (document.activeElement === document.body && Predicate.isNotUndefined(deleted)) {
				const gone = tileAt(deleted)
				const [before, after] = Array.span(linksIn(), link => tileAt(link) < gone)
				pipe(
					[...after, ...Array.reverse(before)],
					Array.findFirst(link => fullyShown(scroller, link)),
					Option.map(link => link.focus({preventScroll: true}))
				)
			}
			settle()
		})
		changed.observe(node, {attributeFilter: ['style'], childList: true, subtree: true})
		function measure() {
			const [height, width] = [scroller.clientHeight, node.clientWidth]
			if (width === 0 || (height === state.height && width === state.width)) return
			state.height = height
			state.width = width
			// The columns the styles give the tiles, as drawn.
			const grid = node.querySelector('[data-tiles]') ?? node
			const nextColumns = String.split(getComputedStyle(grid).gridTemplateColumns, ' ').length
			if (nextColumns !== state.columns) state.layoutVersion += 1
			state.columns = nextColumns
			draw()
		}
		// At once, so the first tiles wait for no other frame.
		measure()
		const resized = new ResizeObserver(measure)
		resized.observe(node)
		resized.observe(scroller)
		// Heard first, so the reader's new place is looked for among the tiles drawn there.
		viewport.addEventListener('scroll', scrolled, {capture: true, passive: true})
		node.addEventListener('focusin', settle)
		document.addEventListener('keydown', onKeyDown, {capture: true})
		return () => {
			cancelAnimationFrame(state.scrollFrame)
			changed.disconnect()
			resized.disconnect()
			reading.stop()
			viewport.removeEventListener('scroll', scrolled, {capture: true})
			node.removeEventListener('focusin', settle)
			document.removeEventListener('keydown', onKeyDown, {capture: true})
		}
	})
)

// No tile is drawn until the pane is measured. Until then the page is as many widths tall as there are tiles, more than it will be, so one opened far down is not cut short.
const TileColumns = Html.component({
	message: Schema.Struct({columns: Schema.Int, top: Schema.Finite}),
	model: Schema.Struct({columns: Schema.Int, top: Schema.Finite}),
	name: 'DeslopTiles'
}).make({
	init: () => ({columns: 0, top: 0}),
	parts: (p, drawn) => ({drawn, root: p.part(['div'], el => el.onMount(TilesInput({})))}),
	update: ($, drawn) => $.set(drawn)
})

export type TilePlaceOptions = {readonly panel?: ReturnType<typeof panelPage>['panels'][number]; readonly wide: number}

function drawTile<M>(
	h: Html.H<M>,
	tile: TileOptions<M>,
	place: TilePlaceOptions & {readonly count: number; readonly id: string; readonly index: number}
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
			// Those left out still count.
			'aria-posinset': `${Number.increment(place.index)}`,
			'aria-setsize': `${place.count}`,
			'data-dimmed': tile.dimmed === true ? '' : undefined,
			'data-fresh': tile.fresh === true ? '' : undefined,
			'data-id': place.id,
			'data-tile': `${place.index}`,
			role: 'listitem'
		})
		.children(
			tile
				.open(RowLink(h, Option.some(tile.href)).attrs({'aria-label': tile.label, 'data-row-link': '', tabindex: '-1'}))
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

export type StyledPlace = TilePlaceOptions & {readonly style: Readonly<Record<string, string>>}

// A tile in widths of the page: how far down it reaches, its corners in turn, and how to draw it.
export type Laid = Reach & {
	readonly corners: readonly {readonly x: number; readonly y: number}[]
	// `wide` is the share of the page's width that a picture filling the tile takes.
	readonly place: () => StyledPlace
}
// Tiles drawn or left out together, and the outline of all of them within their box.
export type Run = Reach & {readonly outline: string; readonly tiles: readonly Laid[]}

// Worked out once for each layout, however far it scrolls.
const runs = new WeakMap<object, readonly Run[]>()

function runsOf(layout: object, lay: () => readonly Laid[]) {
	const found =
		runs.get(layout) ??
		pipe(
			lay(),
			Array.chunksOf(RUN),
			Array.map(tiles => {
				const bottom = Array.reduce(tiles, 0, (foot, tile) => Number.max(foot, tile.bottom))
				const top = Array.reduce(tiles, Infinity, (least, tile) => Number.min(least, tile.top))
				return {
					bottom,
					// One line around every tile, from the box's corner and back to it for each.
					outline: pipe(
						tiles,
						Array.flatMap(tile => [
							'0% 0%',
							...Array.map(
								[...tile.corners, ...Array.take(tile.corners, 1)],
								corner =>
									`${Number.round(corner.x * 100, 3)}% ${Number.round(((corner.y - top) / (bottom - top)) * 100, 3)}%`
							),
							'0% 0%'
						]),
						Array.join(', ')
					),
					tiles,
					top
				}
			})
		)
	runs.set(layout, found)
	return found
}

// Where each tile stands in so many columns, by the styles that place it, and the class that reads them.
export type TileLayout = (
	drawn: Drawn,
	ids: readonly string[]
) => {readonly name: string; readonly page: Readonly<Record<string, string>>; readonly runs: readonly Run[]}

// Every picture whole in its own shape, its width over its height, the first one large.
export function masonryLayout(shapes: readonly Option.Option<number>[]): TileLayout {
	return (drawn, ids) => {
		const boxes = walls.get(drawn)?.place(drawn.columns, ids, shapes).boxes ?? []
		const columns = Number.max(1, drawn.columns)
		const across = columns + Number.decrement(columns) * MASONRY_GAP.square
		const foot = Array.isReadonlyArrayEmpty(boxes) ? shapes.length : masonryFoot(boxes)
		return {
			name: 'ui-masonry',
			page: {'--columns': `${columns}`, '--foot': `${foot}`, '--gap': `${MASONRY_GAP.square}`},
			runs: runsOf(boxes, () =>
				Array.map(boxes, box => {
					const [bottom, top] = [(box.top + box.height) / across, box.top / across]
					const left = (box.column * (1 + MASONRY_GAP.square)) / across
					const right = left + (box.span * (1 + MASONRY_GAP.square) - MASONRY_GAP.square) / across
					return {
						bottom,
						corners: [
							{x: left, y: top},
							{x: right, y: top},
							{x: right, y: bottom},
							{x: left, y: bottom}
						],
						place: () => ({
							style: {
								'--column': `${box.column}`,
								'--height': `${box.height}`,
								'--span': `${box.span}`,
								'--top': `${box.top}`
							},
							wide: box.span / columns
						}),
						top
					}
				})
			)
		}
	}
}

// A manga page of slanted panels, read from the right, the first one large.
export function panelLayout(count: number): TileLayout {
	// Cut once for each width, however far it scrolls.
	const pages = MutableHashMap.empty<number, ReturnType<typeof panelPage>>()
	return drawn => {
		const page = pipe(
			pages,
			MutableHashMap.get(drawn.columns),
			Option.getOrElse(() => panelPage(count, drawn.columns))
		)
		MutableHashMap.set(pages, drawn.columns, page)
		return {
			name: 'ui-panels',
			page: {'--height': `${drawn.columns === 0 ? count : page.height}`},
			runs: runsOf(page.panels, () =>
				Array.map(page.panels, panel => ({
					bottom: panel.box.y + panel.box.height,
					corners: Array.map(panel.corners, corner => ({
						x: panel.box.x + corner.x * panel.box.width,
						y: panel.box.y + corner.y * panel.box.height
					})),
					place: () => ({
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
					}),
					top: panel.box.y
				}))
			)
		}
	}
}

// The grid and its runs of tiles, the far ones without the place of any.
function pageOf<M>(
	h: Html.H<M>,
	drawn: Drawn,
	wall: {
		readonly ids: readonly string[]
		readonly layout: TileLayout
		readonly opened: Option.Option<string>
		readonly places: Places
	}
) {
	const page = wall.layout(drawn, wall.ids)
	const near = walls.get(drawn)?.near(page.runs, wall.ids.length, wall.places, wall.opened) ?? HashSet.empty()
	return {
		grid: h.div.class(page.name).attr('data-tiles', '').style(page.page),
		runs: Array.map(page.runs, (run, at) => ({at, isNear: HashSet.has(near, at), run}))
	}
}

function placesOf(run: Run, at: number) {
	return Array.map(run.tiles, (tile, index) => ({...tile.place(), index: at * RUN + index}))
}

const indexedIds = Function.memoize((items: readonly {readonly id: string}[]) => {
	const ids = Array.map(items, Struct.get('id'))
	return {ids, places: Record.fromEntries(Array.map(ids, (id, at) => Tuple.make(id, at)))}
})

const EMPTY_PLACES: Places = Record.empty()

// Pictures side by side, however many: only those near the view are drawn, and a new width moves them and draws none anew.
export function Tiles<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		// Another key is other tiles, such as another series', which open at their own place.
		readonly key: string
		readonly label: string
		readonly layout: TileLayout
		// The id of the one open over them, which is drawn wherever it stands, so it takes the focus back.
		readonly opened: Option.Option<string>
		readonly rows: readonly A[]
		readonly tile: (row: A) => TileOptions<M>
		// What can be read on it, also while it is too far away to be drawn.
		readonly words: (row: A) => readonly string[]
	}
) {
	const indexed = indexedIds(options.rows)
	const ids = indexed.ids
	const places = indexed.places
	const rows = Array.chunksOf(options.rows, RUN)
	function near(run: Run, at: number) {
		return Array.zipWith(rows[at] ?? [], placesOf(run, at), (row, place) =>
			drawTile(h, options.tile(row), {...place, count: ids.length, id: row.id})
				.style(place.style)
				.key(row.id)
		)
	}
	// The ground each stands on, and its words, which a browser's own search and a screen reader come to in turn and scroll to.
	function far(run: Run, at: number) {
		const words = Array.flatMap(rows[at] ?? [], options.words)
		return [
			h.div
				.key(`run ${at}`)
				.class('ui-tiles-far')
				.attrs({
					'aria-label': `${options.label} ${Number.increment(at * RUN)}–${at * RUN + run.tiles.length}`,
					'aria-posinset': `${Number.increment(at * RUN)}`,
					'aria-setsize': `${ids.length}`,
					role: 'listitem'
				})
				.style({
					'--bottom': `${run.bottom}`,
					'--lines': `${Number.max(1, words.length)}`,
					'--outline': run.outline,
					'--top': `${run.top}`
				})
				.children(Array.join(words, '\n'))
		]
	}
	// Each run is made once, however far it scrolls, and one that stays is not looked at again.
	const made = {far: new WeakMap<Run, ReturnType<typeof far>>(), near: new WeakMap<Run, ReturnType<typeof near>>()}
	return TileColumns(h, {
		key: options.key,
		props: {},
		view: tiles => {
			const page = pageOf(h, tiles.drawn, {ids, layout: options.layout, opened: options.opened, places})
			return tiles
				.root(h.div)
				.class('ui-tiles')
				.attrs({'aria-label': options.label, role: 'list'})
				.children(
					page.grid.children(
						Array.flatMap(page.runs, shown => {
							const kept = shown.isNear ? made.near : made.far
							const nodes = kept.get(shown.run) ?? (shown.isNear ? near : far)(shown.run, shown.at)
							kept.set(shown.run, nodes)
							return nodes
						})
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
					const page = pageOf(h, tiles.drawn, {ids: [], layout, opened: Option.none(), places: EMPTY_PLACES})
					return tiles
						.root(h.div)
						.class('ui-tiles')
						.attr('aria-hidden', 'true')
						.children(
							page.grid.children(
								Array.flatMap(page.runs, shown =>
									Array.map(shown.isNear ? placesOf(shown.run, shown.at) : [], place =>
										h.span
											.key(`${place.index}`)
											.class('ui-tile-cover')
											.style(place.style)
											.children(options.pictures === true && waiting(h))
									)
								)
							)
						)
				}
			})
		)
}
