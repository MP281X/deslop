import {Array, Number, Option, Predicate, pipe} from 'effect'

// Aspect ratio bounds (width / height) so extreme banners or long screenshots keep a sensible shape.
const MIN_TILE_SHAPE = 0.56
const MIN_LEAD_SHAPE = 0.65
const MAX_SHAPE = 1.8
const DEFAULT_SHAPE = 1

// Deterministic varied shapes for loading placeholders, matching the real wall's rhythm.
export const MASONRY_BONES: readonly number[] = [
	1.05, 0.72, 1.35, 0.82, 1.18, 0.66, 0.95, 1.48, 0.76, 1.12, 0.85, 1.28, 0.68, 1.0, 1.4, 0.78, 0.92, 1.22, 0.64, 1.15
]

export type MasonryBox = {
	readonly column: number
	readonly height: number
	readonly index: number
	readonly width: number
	readonly x: number
	readonly y: number
}

export type MasonryLayout = {
	readonly columns: number
	readonly gap: number
	readonly height: number
	readonly items: readonly MasonryBox[]
	readonly width: number
}

export type MasonryPlace = {readonly at: number; readonly fraction: number; readonly id: string}

export function clampShape(shape: number | undefined, options?: {readonly leads?: boolean}) {
	if (Predicate.isUndefined(shape) || !globalThis.Number.isFinite(shape) || shape <= 0) return DEFAULT_SHAPE
	return Number.clamp(shape, {maximum: MAX_SHAPE, minimum: options?.leads === true ? MIN_LEAD_SHAPE : MIN_TILE_SHAPE})
}

// Responsive columns matching the approved wall: 3 on a phone, 7 at 1512 px.
export function masonryColumns(width: number, narrow = 3) {
	return Number.max(narrow, Math.round((width + 4) / 216))
}

function shortestIndex(heights: readonly number[], from: number) {
	let best = from
	for (let column = Number.increment(from); column < heights.length; column++) {
		if ((heights[column] ?? 0) < (heights[best] ?? 0)) best = column
	}
	return best
}

// Lays out every tile in its own clamped aspect ratio: the newest spans two columns on the top-left when at least three columns fit, the next newest fill beside it, and the rest are balanced bottom-up so prepending a new save leaves older columns undisturbed.
export function layoutMasonry(
	shapes: readonly (number | undefined)[],
	options: {readonly columns: number; readonly gap: number; readonly leads: boolean; readonly width: number}
): MasonryLayout {
	const count = shapes.length
	const columns = Number.max(1, options.columns)
	const gap = options.gap
	const width = Number.max(0, options.width)
	if (count === 0 || width === 0) return {columns, gap, height: 0, items: [], width}
	const cw = (width - gap * Number.decrement(columns)) / columns
	const items: MasonryBox[] = globalThis.Array.from({length: count})
	const ys: number[] = globalThis.Array.from({length: columns}, () => 0)
	let start = 0
	if (options.leads && columns >= 3 && count > 1) {
		const heroWidth = cw * 2 + gap
		const heroHeight = Math.round(heroWidth / clampShape(shapes[0], {leads: true}))
		items[0] = {column: 0, height: heroHeight, index: 0, width: heroWidth, x: 0, y: 0}
		ys[0] = heroHeight + gap
		ys[1] = heroHeight + gap
		start = 1
		while (start < count) {
			const column = shortestIndex(ys, 2)
			if ((ys[column] ?? 0) >= heroHeight - cw * 0.35) break
			const height = Math.round(cw / clampShape(shapes[start]))
			const y = ys[column] ?? 0
			items[start] = {column, height, index: start, width: cw, x: column * (cw + gap), y}
			ys[column] = y + height + gap
			start = Number.increment(start)
		}
	}
	const bottom: number[] = globalThis.Array.from({length: columns}, () => 0)
	const buckets: {readonly height: number; readonly index: number}[][] = globalThis.Array.from(
		{length: columns},
		() => []
	)
	for (let index = Number.decrement(count); index >= start; index--) {
		const column = shortestIndex(bottom, 0)
		const height = Math.round(cw / clampShape(shapes[index]))
		buckets[column]?.push({height, index})
		bottom[column] = (bottom[column] ?? 0) + height + gap
	}
	for (let column = 0; column < columns; column++) {
		const bucket = buckets[column] ?? []
		const x = column * (cw + gap)
		let y = ys[column] ?? 0
		for (let at = Number.decrement(bucket.length); at >= 0; at--) {
			const entry = bucket[at]
			if (Predicate.isUndefined(entry)) continue
			items[entry.index] = {column, height: entry.height, index: entry.index, width: cw, x, y}
			y += entry.height + gap
		}
		ys[column] = y
	}
	const tallest = Math.max(...ys)
	return {columns, gap, height: Number.max(0, tallest - gap), items, width}
}

// Every tile overlapping the vertical band [top, bottom], in newest-first order.
export function visibleMasonry(layout: MasonryLayout, top: number, bottom: number) {
	return Array.filter(layout.items, item => item.y + item.height >= top && item.y <= bottom)
}

// The earliest-index tile still visible at scroll offset `y`, and how far down into it `y` falls.
export function masonryPlace(layout: MasonryLayout, ids: readonly string[], y: number): Option.Option<MasonryPlace> {
	if (y <= 1 || layout.items.length === 0) return Option.none()
	return pipe(
		layout.items,
		Array.findFirst(item => item.y + item.height > y + 1),
		Option.flatMap(item =>
			Option.map(Array.get(ids, item.index), id => ({
				at: item.index,
				fraction: Number.clamp((y - item.y) / Number.max(1, item.height), {maximum: 1, minimum: 0}),
				id
			}))
		)
	)
}

export function masonryTop(layout: MasonryLayout, ids: readonly string[], place: MasonryPlace) {
	const index = Option.getOrElse(
		Array.findFirstIndex(ids, id => id === place.id),
		() => Number.min(place.at, Number.decrement(layout.items.length))
	)
	const item = layout.items[index]
	return Predicate.isUndefined(item) ? 0 : item.y + item.height * place.fraction
}

function overlap(a0: number, a1: number, b0: number, b1: number) {
	return Number.max(0, Number.min(a1, b1) - Number.max(a0, b0))
}

// Geometric keyboard movement across variable-height columns.
export function masonryBeside(layout: MasonryLayout, key: string, at: number): Option.Option<number> {
	const count = layout.items.length
	const from = layout.items[at]
	if (count === 0 || Predicate.isUndefined(from)) return Option.none()
	if (key === 'Home') return Option.some(0)
	if (key === 'End') return Option.some(Number.decrement(count))
	if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'ArrowLeft' && key !== 'ArrowRight') return Option.none()
	const cx = from.x + from.width / 2
	const cy = from.y + from.height / 2
	let best = at
	let bestScore = Infinity
	for (const candidate of layout.items) {
		if (candidate.index === at) continue
		const tx = candidate.x + candidate.width / 2
		const ty = candidate.y + candidate.height / 2
		const dx = tx - cx
		const dy = ty - cy
		if (key === 'ArrowLeft' && candidate.x + candidate.width > from.x + 1) continue
		if (key === 'ArrowRight' && candidate.x < from.x + from.width - 1) continue
		if (key === 'ArrowUp' && candidate.y + candidate.height > from.y + 1) continue
		if (key === 'ArrowDown' && candidate.y < from.y + from.height - 1) continue
		const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
		const shared = horizontal
			? overlap(from.y, from.y + from.height, candidate.y, candidate.y + candidate.height)
			: overlap(from.x, from.x + from.width, candidate.x, candidate.x + candidate.width)
		const primary = horizontal ? Math.abs(dx) : Math.abs(dy)
		const secondary = horizontal ? Math.abs(dy) : Math.abs(dx)
		const score = primary + secondary * (shared > 1 ? 0.5 : 4)
		if (score < bestScore) {
			bestScore = score
			best = candidate.index
		}
	}
	return Option.some(best)
}
