import {DateTime} from 'effect'

import {inZone} from '#src/shared/format.ts'

// Every range of a board draws this many slots, newest last.
export const SLOTS = 60

// A time as a slot of that length names it: ranges of days name dates, the others the time of day, and slots under a minute name their seconds, or neighbours would read alike.
export function momentOf(range: string, slot: number, epochMs: number) {
	const wholeSlot = range === '7d' || range === '30d' ? 'day' : 'minute'
	return inZone(DateTime.makeUnsafe(epochMs), slot < 60_000 ? 'second' : wholeSlot)
}
