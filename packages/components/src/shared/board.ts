import {Array, Boolean, Function, Number} from 'effect'

// A moment's bar as bright as it was busy runs from this for an idle moment to full strength at the busiest.
const FAINT = 0.22
// The slots the time axis names, the last one "now".
const TICKS = [0, 15, 30, 45, 59]

// Every range of a board draws this many slots, newest last.
export const SLOTS = 60
// Each scale stands this far above its highest bar.
export const HEADROOM = 1.06

export type BarPart = {readonly color: string; readonly value: number}

// One slot's bars, stacked outward in the order of the parts, each with the count it stands for; `load` is how busy the slot was, 0...1.
export function bars(x: number, parts: readonly BarPart[], scale: number, load: number) {
	return Array.flatMap(parts, part => {
		if (part.value <= 0) return []
		return [
			{
				color: part.color,
				opacity: FAINT + (1 - FAINT) * Number.min(1, load),
				value: part.value,
				x,
				y: part.value / scale
			}
		]
	})
}

// Ranges of days name dates, the others the time of day.
export function timeFormat(range: string) {
	if (range === '7d' || range === '30d') return new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short'})
	return new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit'})
}

// A time as a slot of that length names it: slots under a minute name their seconds, or neighbours would read alike.
export function momentOf(range: string, slot: number, time: number) {
	if (slot >= 60_000) return timeFormat(range).format(time)
	return new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit', second: '2-digit'}).format(time)
}

// The time a slot's index stands for.
export function momentLabel(board: {readonly end: number; readonly length: number}, range: string, index: number) {
	const spacing = board.length / (SLOTS - 1)
	return momentOf(range, spacing, board.end - board.length + spacing * index)
}

// Labels along the time axis, the last one "now".
export function ticksOf(board: {readonly end: number; readonly length: number}, range: string) {
	return Array.map(TICKS, x => ({
		label: Boolean.match(x === SLOTS - 1, {
			onFalse: () => momentLabel(board, range, x),
			onTrue: Function.constant('now')
		}),
		x
	}))
}
