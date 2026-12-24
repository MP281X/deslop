import {Array, DateTime, Function, HashMap, Number, Option, Struct, pipe} from 'effect'

import {Position, ProgressPoint, ReadingSave, readingAt} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'
import {readTime} from '#chapters/shared.ts'
import type {Places, PlannedTurn} from '#chapters/shared.ts'

// The place reached in each chapter that the server has not shown yet.
export type Unsent = HashMap.HashMap<ChapterKey, ReadingSave>

// When a page turned now is read: after every place shown, even where this device's clock says otherwise, so its chapter is always the one read last.
export function turnedAt(shown: Places, now: DateTime.Utc) {
	return Array.reduce(Array.fromIterable(HashMap.values(shown)), now, (at, point) =>
		DateTime.max(at, DateTime.add(point.readAt, {milliseconds: 1}))
	)
}

// Turning back keeps a chapter finished. A page read on from a place not shown by the server yet counts over that one and all it was read over.
export function recorded(unsent: Unsent, shown: Places, turn: PlannedTurn, readAt: DateTime.Utc): Unsent {
	const before = readingAt(shown, turn.key)
	const done = turn.page === Number.decrement(turn.pages) || Option.exists(before, Struct.get('done'))
	const reading = Position.make({done, page: turn.page})
	if (turn.finish && Option.contains(before, reading)) return unsent
	const over = pipe(
		unsent,
		HashMap.get(turn.key),
		Option.match({onNone: () => [turn.over], onSome: kept => [...kept.over, kept.readAt]})
	)
	return HashMap.set(unsent, turn.key, ReadingSave.make({key: turn.key, over, readAt, reading}))
}

// The places that hold after what the server last said. One leaves once the server stands at it, or anywhere else it was not read over.
export function stillUnsent(unsent: Unsent, places: Option.Option<Places>): Unsent {
	return HashMap.filter(unsent, save =>
		Option.match(places, {
			onNone: Function.constTrue,
			onSome: shown => Array.contains(save.over, readTime(shown, save.key))
		})
	)
}

// What is shown: this device's own places over the ones the server last sent.
export function withUnsent(places: Places, unsent: Unsent) {
	return HashMap.isEmpty(unsent)
		? places
		: HashMap.union(
				places,
				HashMap.map(unsent, save => ProgressPoint.make(save))
			)
}
