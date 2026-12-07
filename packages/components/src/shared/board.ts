import {Array, Number, pipe} from 'effect'

// A moment's bar as bright as it was busy runs from this for an idle moment to full strength at the busiest.
const FAINT = 0.22
// How many slots the time axis names, the last one "now".
const TICKS = 5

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

// A board's time axis: the slot number of its first moment, counted in whole slots from the epoch, and one slot's length in milliseconds.
export type Axis = {readonly first: number; readonly moments: readonly unknown[]; readonly slot: number}

// The time a slot's index stands for: the slot's start, as readings are grouped into whole slots from the epoch.
export function momentLabel(board: Omit<Axis, 'moments'>, range: string, index: number) {
	return momentOf(range, board.slot, (board.first + index) * board.slot)
}

// Labels along the time axis, evenly spread, the last one "now".
export function ticksOf(board: Axis, range: string) {
	const last = board.moments.length - 1
	return pipe(
		Array.makeBy(TICKS, step => Number.round((last * step) / (TICKS - 1), 0)),
		Array.dedupe,
		Array.map(x => ({label: x === last ? 'now' : momentLabel(board, range, x), x}))
	)
}
