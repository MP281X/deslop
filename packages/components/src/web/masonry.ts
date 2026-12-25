import './system.css'

import {Array, Function, MutableRef, Number, Option, Predicate, Queue, Schema, pipe} from 'effect'

import {Mount} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {holdPlace, observeByFrame, scrollerOf, standingOf, watch} from './layout.ts'
import type {Standing} from './layout.ts'
import {drawTile} from './tiles.ts'
import type {TileOptions} from './tiles.ts'

import {MASONRY_BONES, layoutMasonry, masonryBeside, masonryColumns, visibleMasonry} from '#src/shared/masonry.ts'
import type {MasonryBox, MasonryLayout} from '#src/shared/masonry.ts'

// Scroll band height in pixels: scrolling within one band re-renders nothing.
const BAND = 200

const Viewport = Schema.Struct({band: Schema.Int, height: Schema.Int, width: Schema.Int})
type Viewport = typeof Viewport.Type

function masonryGap(width: number) {
	return width < 480 ? 3 : 4
}

function tileAt(tile: HTMLElement) {
	return pipe(tile.dataset['tile'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

function countOf(node: HTMLElement) {
	return pipe(node.dataset['count'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
}

type Known = {readonly at: number; readonly selector: string}

function knownOf(tile: HTMLElement): Known {
	return {at: tileAt(tile), selector: `[data-id="${CSS.escape(tile.dataset['id'] ?? '')}"]`}
}

// Geometry of the currently mounted tiles, for geometric arrow-key movement.
function mountedLayout(node: HTMLElement): MasonryLayout {
	const tiles = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]'))
	const items: MasonryBox[] = Array.map(tiles, tile => ({
		column: 0,
		height: tile.offsetHeight,
		index: tileAt(tile),
		width: tile.offsetWidth,
		x: tile.offsetLeft,
		y: tile.offsetTop
	}))
	return {columns: 1, gap: 4, height: node.offsetHeight, items, width: node.clientWidth}
}

// Tracks container width, scroll band, reading place across resizes via holdPlace, and geometric keyboard navigation.
const MasonryInput = Mount.makeStream('DeslopMasonryInput', {args: {}}, (node: HTMLElement) =>
	watch<Viewport>(out => {
		const pending = MutableRef.make(Option.none<number>())
		const top = MutableRef.make(Option.none<Known & {readonly count: number; readonly standing: Standing}>())
		const held = MutableRef.make(Option.none<ReturnType<typeof holdPlace>>())
		const last = MutableRef.make<Viewport>({band: -1, height: 0, width: 0})
		const scroller = scrollerOf(node)
		const atTop = MutableRef.make(scroller.scrollTop <= 0)

		function edge() {
			return scroller.getBoundingClientRect().top
		}

		function holding() {
			return Option.exists(MutableRef.get(held), hold => hold.holding())
		}

		function emit() {
			const width = Math.round(node.clientWidth)
			if (width === 0) return
			const height = Math.max(400, Math.round(scroller.clientHeight || window.innerHeight))
			const band = Math.max(0, Math.floor(scroller.scrollTop / BAND))
			const previous = MutableRef.get(last)
			if (previous.width === width && previous.height === height && previous.band === band) return
			const next: Viewport = {band, height, width}
			MutableRef.set(last, next)
			Queue.offerUnsafe(out, next)
		}

		function remember() {
			if (holding()) return
			const from = edge()
			const count = countOf(node)
			const tiles = Array.fromIterable(node.querySelectorAll<HTMLElement>('[data-tile]'))
			const first = Array.findFirst(tiles, tile => tile.getBoundingClientRect().bottom - from > 1)
			MutableRef.set(
				top,
				Option.map(first, tile => ({
					...(scroller.scrollTop <= 0 ? {at: 0, selector: '[data-tile="0"]'} : knownOf(tile)),
					count,
					standing: standingOf(tile, {edge: from, within: node})
				}))
			)
		}

		function linkIn(selector: string) {
			return Option.fromNullishOr(node.querySelector<HTMLElement>(`${selector} [data-row-link]`))
		}

		function focus(link: HTMLElement) {
			MutableRef.set(pending, Option.none())
			link.focus({preventScroll: true})
			link.scrollIntoView({block: 'nearest'})
		}

		function settle() {
			remember()
			pipe(
				MutableRef.get(pending),
				Option.flatMap(index => linkIn(`[data-tile="${index}"]`)),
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

		function onScroll() {
			MutableRef.set(atTop, scroller.scrollTop <= 0)
			remember()
			emit()
		}

		function onKeyDown(event: KeyboardEvent) {
			if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
			if (!(event.target instanceof HTMLElement)) return
			const current = Option.map(Option.fromNullishOr(event.target.closest<HTMLElement>('[data-tile]')), tileAt)
			if (Option.isNone(current)) return
			const count = countOf(node)
			if (event.key === 'Home') {
				event.preventDefault()
				scroller.scrollTop = 0
				MutableRef.set(pending, Option.some(0))
				emit()
				settle()
				return
			}
			if (event.key === 'End' && count > 0) {
				event.preventDefault()
				const end = Number.decrement(count)
				scroller.scrollTop = scroller.scrollHeight
				MutableRef.set(pending, Option.some(end))
				emit()
				settle()
				return
			}
			const layout = mountedLayout(node)
			const at = Array.findFirstIndex(layout.items, item => item.index === current.value)
			if (Option.isNone(at)) return
			const nextLocal = masonryBeside(layout, event.key, at.value)
			if (Option.isNone(nextLocal)) return
			const target = layout.items[nextLocal.value]?.index
			if (Predicate.isUndefined(target)) return
			event.preventDefault()
			Option.map(linkIn(`[data-tile="${target}"]`), focus)
		}

		const drawn = observeByFrame(settle)
		drawn.observe(node, {childList: true, subtree: true})
		const resized = new ResizeObserver(() => {
			if (node.clientWidth === 0) return
			const widthChanged = MutableRef.get(last).width > 0 && MutableRef.get(last).width !== Math.round(node.clientWidth)
			emit()
			if (widthChanged) {
				Option.map(MutableRef.get(top), tile => {
					Option.map(MutableRef.get(held), before => before.stop())
					MutableRef.set(
						held,
						Option.some(
							holdPlace({
								edge,
								frames: {most: 90, rest: 20},
								selector: tile.selector,
								standing: tile.standing,
								within: node
							})
						)
					)
				})
			}
		})
		resized.observe(node)
		const countChanged = new MutationObserver(() => {
			if (MutableRef.get(atTop)) scroller.scrollTop = 0
		})
		countChanged.observe(node, {attributeFilter: ['data-count']})
		scroller.addEventListener('scroll', onScroll, {passive: true})
		node.addEventListener('keydown', onKeyDown)
		emit()
		settle()
		return () => {
			drawn.disconnect()
			resized.disconnect()
			countChanged.disconnect()
			scroller.removeEventListener('scroll', onScroll)
			node.removeEventListener('keydown', onKeyDown)
			Option.map(MutableRef.get(held), hold => hold.stop())
		}
	})
)

const MasonryState = Html.component({message: Viewport, model: Viewport, name: 'DeslopMasonry'}).make({
	init: () => ({band: 0, height: 982, width: typeof document === 'undefined' ? 1512 : 0}),
	parts: (p, viewport) => ({
		root: p.part(['div'], el => el.onMount(MasonryInput({}))),
		viewport
	}),
	update: ($, next) => $.set(next)
})

function layoutFor(
	shapes: readonly (number | undefined)[],
	viewport: Viewport,
	options: {readonly leads: boolean; readonly narrow: number}
): MasonryLayout {
	if (viewport.width <= 0) return {columns: options.narrow, gap: 4, height: 0, items: [], width: 0}
	const gap = masonryGap(viewport.width)
	return layoutMasonry(shapes, {
		columns: masonryColumns(viewport.width, options.narrow),
		gap,
		leads: options.leads,
		width: viewport.width
	})
}

// Variable-shape masonry wall: every picture keeps its own aspect ratio, virtualized to the visible viewport so hundreds of saves scroll smoothly with zero layout shift.
export function MasonryTiles<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		readonly key: string
		readonly label: string
		readonly leads?: boolean | undefined
		readonly narrow?: number | undefined
		readonly rows: readonly A[]
		readonly shape: (row: A) => number | undefined
		readonly tile: (row: A) => TileOptions<M>
	}
) {
	const leads = options.leads === true
	const narrow = options.narrow ?? 3
	const count = options.rows.length
	const shapes = Array.map(options.rows, options.shape)
	return MasonryState(h, {
		key: options.key,
		props: {},
		view: state => {
			const layout = layoutFor(shapes, state.viewport, {leads, narrow})
			const top = state.viewport.band * BAND - state.viewport.height
			const bottom = state.viewport.band * BAND + state.viewport.height * 2
			const shown = visibleMasonry(layout, top, bottom)
			return state
				.root(h.div)
				.class('ui-masonry')
				.attrs({'aria-label': options.label, 'data-count': `${count}`, role: 'list'})
				.style({height: `${layout.height}px`})
				.children(
					Array.flatMap(shown, box =>
						Option.toArray(
							Option.map(Array.get(options.rows, box.index), row =>
								drawTile(h, options.tile(row), {id: row.id, index: box.index})
									.attrs({'aria-posinset': `${Number.increment(box.index)}`, 'aria-setsize': `${count}`})
									.style({height: `${box.height}px`, left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`})
									.key(row.id)
							)
						)
					)
				)
		}
	})
}

// Loading placeholders in the exact same masonry shapes, delayed 150 ms so fast answers never flash them.
export function MasonryBones<M>(
	h: Html.H<M>,
	options: {readonly leads?: boolean | undefined; readonly narrow?: number | undefined; readonly rows?: number | undefined}
) {
	const leads = options.leads === true
	const narrow = options.narrow ?? 3
	const rows = options.rows ?? 36
	const shapes = Array.makeBy(rows, index => MASONRY_BONES[index % MASONRY_BONES.length] ?? 1)
	return h.div
		.key('bones')
		.class('ui-bones')
		.attrs({role: 'status'})
		.children(
			h.span.key('label').class('ui-hidden').children('Loading'),
			MasonryState(h, {
				key: 'masonry-bones',
				props: {},
				view: state => {
					const layout = layoutFor(shapes, state.viewport, {leads, narrow})
					return state
						.root(h.div)
						.class('ui-masonry')
						.attr('aria-hidden', 'true')
						.style({height: `${layout.height}px`})
						.children(
							Array.map(layout.items, box =>
								h.span
									.key(`${box.index}`)
									.class('ui-tile-cover')
									.style({height: `${box.height}px`, left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`})
							)
						)
				}
			})
		)
}
