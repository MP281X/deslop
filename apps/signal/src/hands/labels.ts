// Friends' names over their heads: how big, in which ink, and where none touches another or a life.
import {Array, Number} from 'effect'

import type {Dot, Strokes} from './strokes.ts'

import {letters, textWidth} from '#menu/glyphs.ts'
import {clamp, forRange, larger, lerp, smaller} from '#rules/math.ts'

// Scale the lettering and both ink passes together, independently of the life bars.
const NAME_SCALE = 0.75
// Padding around a placed name box so crowded labels never touch.
const LABEL_PAD_X = 6
const LABEL_PAD_Y = 5
// Metres past which a friend's name is no longer drawn.
export const FAR = 25

export type LabelBox = {readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number}

export type LabelRequest = {
	readonly down: boolean
	readonly far: number
	readonly name: string
	readonly x: number
	readonly y: number
}

function overlaps(a: LabelBox, b: LabelBox) {
	return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
}

// Keep dark cloak dyes (petrol, violet) readable on dark walls and night while staying in the same colour.
function nameInk(dye: number) {
	const r = Math.floor(dye / 65_536) % 256
	const g = Math.floor(dye / 256) % 256
	const b = dye % 256
	const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
	if (lum >= 0.52) return dye
	const lift = clamp((0.52 - lum) / 0.52, 0, 0.42)
	const nr = Number.round(lerp(r, 246, lift), 0)
	const ng = Number.round(lerp(g, 237, lift), 0)
	const nb = Number.round(lerp(b, 224, lift), 0)
	return nr * 65_536 + ng * 256 + nb
}

export function nameMetrics(far: number, options: {readonly down: boolean}) {
	const near = clamp((FAR - far) / (FAR - 3))
	const fade = clamp((FAR - far) / 4)
	return {
		alpha: (options.down ? 0.96 : 0.85) * fade,
		half: NAME_SCALE * (options.down ? lerp(1.4, 1.6, near) : lerp(0.98, 1.24, near)),
		rim: NAME_SCALE * (options.down ? 1.15 : lerp(0.9, 1.04, near)),
		unit: NAME_SCALE * (options.down ? lerp(2.55, 2.95, near) : lerp(1.9, 2.28, near))
	}
}

export type LabelSize = {readonly h: number; readonly w: number}

// `x` is its middle, `y` its top.
function boxOf(at: LabelSize & {readonly x: number; readonly y: number}) {
	return {
		x0: at.x - at.w / 2 - LABEL_PAD_X,
		x1: at.x + at.w / 2 + LABEL_PAD_X,
		y0: at.y - LABEL_PAD_Y,
		y1: at.y + at.h + LABEL_PAD_Y
	} satisfies LabelBox
}

// Off everything that is taken, up or down.
export function nudge(
	from: LabelSize & {readonly x: number; readonly y: number},
	taken: readonly LabelBox[],
	options: {readonly up: boolean}
): number {
	const box = boxOf(from)
	const hits = Array.filter(taken, other => overlaps(box, other))
	if (Array.isReadonlyArrayEmpty(hits)) return from.y
	// Each move clears at least one box permanently.
	const y = options.up
		? Array.reduce(hits, Infinity, (low, other) => smaller(low, other.y0)) - from.h - (LABEL_PAD_Y + 0.5)
		: Array.reduce(hits, -Infinity, (high, other) => larger(high, other.y1)) + (LABEL_PAD_Y + 0.5)
	return nudge({...from, y}, taken, options)
}

// Keep seat order: even tiny changes in depth can cross a sorting boundary and swap whole rows.
export function placeLabels<T extends LabelRequest>(
	items: readonly T[],
	bars: readonly LabelBox[],
	bounds: {
		readonly high: number
		readonly left: number
		readonly right: number
		readonly top: number
		readonly wide: number
	}
) {
	const occupied = Array.copy(bars)
	return Array.map(items, item => {
		const metrics = nameMetrics(item.far, {down: item.down})
		const w = textWidth(item.name, metrics.unit)
		const h = 6 * metrics.unit
		const least = bounds.left + w / 2 + LABEL_PAD_X
		const x = clamp(item.x, least, larger(least, bounds.wide - bounds.right - w / 2 - LABEL_PAD_X))
		const top = bounds.top + 6
		const above = nudge({h, w, x, y: item.y - (item.down ? 18 : 15) - h}, occupied, {up: true})
		const y =
			above >= top
				? above
				: smaller(nudge({h, w, x, y: larger(item.y + 8, top)}, occupied, {up: false}), larger(top, bounds.high - h - 6))
		const box = boxOf({h, w, x, y})
		occupied[occupied.length] = box
		return {box, item, metrics, x: x - w / 2, y}
	})
}

// The name in the hand of the menu, its letters as strokes.
export function writeName(
	strokes: Strokes,
	name: {readonly dye: number; readonly nth: number; readonly text: string},
	at: Dot,
	metrics: ReturnType<typeof nameMetrics>
) {
	const ink = nameInk(name.dye)
	letters(name.text, metrics.unit, (path, left, nth) => {
		const seed = name.nth * 19 + nth * 7
		function point(i: number) {
			return {x: at.x + left + (path[i] ?? 0) * metrics.unit, y: at.y + (path[Number.increment(i)] ?? 0) * metrics.unit}
		}
		forRange(0, Number.decrement(path.length / 2), index => {
			const from = point(index * 2)
			const to = point(index * 2 + 2)
			const bend = ((seed + index * 13) % 5) - 2
			strokes.add({
				alpha: metrics.alpha,
				by: {
					x: (from.x + to.x) * 0.5 + bend * 0.1 * metrics.unit,
					y: (from.y + to.y) * 0.5 - bend * 0.08 * metrics.unit
				},
				end: 1,
				from,
				half: metrics.half,
				ink,
				rim: metrics.rim,
				seed: seed + index,
				start: 0,
				tear: 0,
				to
			})
		})
	})
}
