import {Array, DateTime, Equal, Function, HashMap, Number, Option, Struct, pipe} from 'effect'

import type {UserId} from '@deslop/runtime/shared/auth'

import {NEVER, Position, ProgressPoint, ReadingSave, readingAt} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'
import {readTime} from '#chapters/shared.ts'
import type {Places, PlannedTurn} from '#chapters/shared.ts'

// The place reached in each chapter that the server has not shown yet.
export type Unsent = HashMap.HashMap<ChapterKey, ReadingSave>

// When a page turned now is read: after every place shown, even where this device's clock says otherwise, so its chapter is always the one read last. Places are told apart by their times, so a clock behind them still adds its own milliseconds: two readers going on from one place then seldom share a time.
export function turnedAt(shown: Places, now: DateTime.Utc) {
	const latest = HashMap.reduce(shown, NEVER, (at, point) => DateTime.max(at, point.readAt))
	if (DateTime.isGreaterThan(now, latest)) return now
	return DateTime.add(latest, {milliseconds: Number.increment(DateTime.getPartUtc(now, 'millisecond'))})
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

// Whose the places read off the tailnet are, and the sign-in they were read under.
export type Left = {
	readonly generation: number
	readonly owner: Option.Option<UserId>
	readonly unsent: Option.Option<Unsent>
}

// A sign-in starts from nothing, so the places read there are given back once the same person is let in, and to nobody else.
export function givenBack(
	left: Left,
	now: {
		readonly generation: number
		readonly outside: boolean
		readonly reader: Option.Option<UserId>
		readonly unsent: Unsent
	}
): readonly [Left, readonly Unsent[]] {
	if (now.outside) return [{generation: now.generation, owner: left.owner, unsent: Option.some(now.unsent)}, []]
	if (Option.isNone(now.reader)) return [left, []]
	// Back on the tailnet the sign-in never changed, so they are still there, and wait for one that is under way.
	if (left.generation === now.generation) {
		return [{...left, owner: now.reader, unsent: Option.map(left.unsent, () => now.unsent)}, []]
	}
	return [
		{generation: now.generation, owner: now.reader, unsent: Option.none()},
		Equal.equals(left.owner, now.reader) ? Option.toArray(left.unsent) : []
	]
}
