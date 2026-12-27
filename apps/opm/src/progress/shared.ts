import {Array, Equal, HashSet, Number, Option, Schema} from 'effect'
import type {DateTime} from 'effect'

import {ChapterKey, Position, ProgressPoint} from '#chapters/contract.ts'
import type {PlannedTurn} from '#chapters/shared.ts'

// The same point stays on disk when its acknowledgement arrives. Only the list of chapters to send changes.
export class Ledger extends Schema.Class<Ledger, {readonly brand: unique symbol}>('opm/Ledger')({
	fetched: Schema.Boolean,
	pending: Schema.Array(ChapterKey),
	places: Schema.Array(ProgressPoint)
}) {}

export const empty = Ledger.make({fetched: false, pending: [], places: []})

// A timestamp is for the shelf only. The order of turns is the order in which the device kept them.
export function recorded(ledger: Ledger, turn: PlannedTurn, readAt: DateTime.Utc): Ledger {
	const before = Array.findFirst(ledger.places, point => Equal.equals(point.key, turn.key))
	const done = turn.page === Number.decrement(turn.pages) || Option.exists(before, point => point.reading.done)
	const reading = Position.make({done, page: turn.page})
	if (turn.finish && Option.exists(before, point => Equal.equals(point.reading, reading))) return ledger
	return Ledger.make({
		fetched: ledger.fetched,
		pending: [...Array.filter(ledger.pending, key => !Equal.equals(key, turn.key)), turn.key],
		places: [
			...Array.filter(ledger.places, point => !Equal.equals(point.key, turn.key)),
			ProgressPoint.make({key: turn.key, readAt, reading})
		]
	})
}

// A reply for an earlier turn cannot clear the turn made while it was travelling.
export function sent(ledger: Ledger, point: ProgressPoint): Ledger {
	return Array.some(ledger.places, kept => kept === point)
		? Ledger.make({
				fetched: ledger.fetched,
				pending: Array.filter(ledger.pending, key => !Equal.equals(key, point.key)),
				places: ledger.places
			})
		: ledger
}

export function received(points: readonly ProgressPoint[]) {
	return (ledger: Ledger) => {
		const pending = HashSet.fromIterable(ledger.pending)
		return Ledger.make({
			fetched: true,
			pending: ledger.pending,
			places: [
				...Array.filter(points, point => !HashSet.has(pending, point.key)),
				...Array.filter(ledger.places, point => HashSet.has(pending, point.key))
			]
		})
	}
}
