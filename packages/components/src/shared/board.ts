import {Array, DateTime, Duration, Number, Option, Schema, pipe} from 'effect'

import {durationOf, inZone} from '#src/shared/format.ts'

// How many slots the time axis names, the last one "now".
const TICKS = 5

// Every range of a board draws this many slots, newest last.
export const SLOTS = 60
// Each scale stands this far above its highest bar.
export const HEADROOM = 1.06

// The native chart sends the slot under the finger, or -1 on release.
export function isScrub(payload: unknown) {
	return Schema.is(Schema.Struct({scrub: Schema.Int}))(payload)
}

export type BarPart = {readonly color: string; readonly value: number}

// One slot's bars, stacked outward in the order of the parts, each with the count it stands for.
export function bars(x: number, parts: readonly BarPart[], scale: number) {
	return Array.flatMap(parts, part => {
		if (part.value <= 0) return []
		return [{color: part.color, value: part.value, x, y: part.value / scale}]
	})
}

// A time as a slot of that length names it: ranges of days name dates, the others the time of day, and slots under a minute name their seconds, or neighbours would read alike.
export function momentOf(range: string, slot: number, epochMs: number) {
	const wholeSlot = range === '7d' || range === '30d' ? 'day' : 'minute'
	return inZone(DateTime.makeUnsafe(epochMs), slot < 60_000 ? 'second' : wholeSlot)
}

// A board's time axis: the slot number of its first moment, counted in whole slots from the epoch, and one slot's length in milliseconds.
export type Axis = {readonly first: number; readonly moments: readonly unknown[]; readonly slot: number}

// The index of a slot number on a board; a slot that has left the window has none.
export function slotIndex(board: Omit<Axis, 'slot'>, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < board.moments.length)
}

// The time a slot's index stands for: the slot's start, as readings are grouped into whole slots from the epoch.
export function momentLabel(board: Omit<Axis, 'moments'>, range: string, index: number) {
	return momentOf(range, board.slot, (board.first + index) * board.slot)
}

// A chart's caption: how long one bar is over the whole range, or the moment of the picked bar, whose figures the pane then shows.
export function slotCaption(board: Omit<Axis, 'moments'>, range: string, at: Option.Option<number>) {
	return Option.match(at, {
		onNone: () => `per ${durationOf(Duration.millis(board.slot))}`,
		onSome: index => momentLabel(board, range, index)
	})
}

// Time labels use the slot start, including in history where the last slot is in the past.
export function ticksOf(board: Axis, range: string) {
	const last = Number.decrement(board.moments.length)
	return pipe(
		Array.makeBy(TICKS, step => Number.round((last * step) / Number.decrement(TICKS), 0)),
		Array.dedupe,
		Array.map(x => ({label: momentLabel(board, range, x), x}))
	)
}
